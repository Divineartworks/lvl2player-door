#!/usr/bin/env node
/**
 * Self-contained verifier for the BLUD Play 1 synthetic benchmark kit:
 *  1. Verifies SHA256SUMS byte-for-byte.
 *  2. Enforces zero-leak guard against private game assets or internal CI logs.
 *  3. Runs synthetic parity + invalid-input refusal across baseline JS, optimized JS, and WASM.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  baselineRouteJS,
  createOptimizedScratch,
  createSyntheticGrid,
  createWasmSolver,
  optimizedRouteJS,
} from "./synthetic-grid.mjs";

const DIR = path.dirname(fileURLToPath(import.meta.url));
const FORBIDDEN_PATTERNS = [
  /\barsha\b/i,
  /\bwildwake\b/i,
  /\breavers\b/i,
  /\bthundrillium\b/i,
  /\bdivineartworks\b/i,
  /\bbyggvakta\b/i,
  /\bevakt\b/i,
  /51630772247/,
  /51653435370/,
  /51927849095/,
  /51924653507/,
  /357ff836c499f72ce0845673e7b5dc6b50b84f5f/i,
  /fraunces/i,
];

async function main() {
  // 1. Check SHA256SUMS
  const manifestLines = fs
    .readFileSync(path.join(DIR, "SHA256SUMS"), "utf8")
    .trim()
    .split(/\r?\n/)
    .filter(Boolean);

  const verifiedFiles = [];
  for (const line of manifestLines) {
    const match = /^([0-9a-f]{64})  (.+)$/.exec(line);
    if (!match) throw new Error(`Malformed SHA256SUMS line: ${line}`);
    const [, expected, rel] = match;
    const raw = fs.readFileSync(path.join(DIR, rel));
    const actual = crypto.createHash("sha256").update(raw).digest("hex");
    if (actual !== expected) {
      throw new Error(`SHA-256 mismatch for ${rel}: expected ${expected}, got ${actual}`);
    }
    verifiedFiles.push(rel);
  }

  // 2. Zero-leak check across all kit files (excluding this verifier's own regex table)
  for (const rel of verifiedFiles) {
    const txt = fs.readFileSync(path.join(DIR, rel), "utf8");
    for (const pat of FORBIDDEN_PATTERNS) {
      if (pat.test(txt)) {
        throw new Error(`Leak guard triggered in ${rel}: matched ${pat}`);
      }
    }
  }

  // 3. Synthetic parity + invalid-input refusal
  const wasm = await createWasmSolver();
  const scratch = createOptimizedScratch();
  for (let i = 0; i < 128; i++) {
    const g = createSyntheticGrid(2027 + i, 16, 16);
    const start = (i * 19) & 255;
    const steps = 4 + (i % 9);
    const a = baselineRouteJS(g, 16, 16, start, steps);
    const b = optimizedRouteJS(g, 16, 16, start, steps, scratch);
    const c = wasm.solve(g, 16, 16, start, steps);
    if (a !== b || b !== c) {
      throw new Error(`Parity mismatch at seed ${2027 + i}: ${a} vs ${b} vs ${c}`);
    }
  }
  const invalid = [
    [null, 16, 16, 0, 5],
    [new Uint8Array(256), 0, 16, 0, 5],
    [new Uint8Array(256), 16, 16, -1, 5],
    [new Uint8Array(256), 16, 16, 256, 5],
    [new Uint8Array(256), 16, 16, 0, -1],
  ];
  for (const args of invalid) {
    if (baselineRouteJS(...args) !== -1 || optimizedRouteJS(...args, scratch) !== -1 || wasm.solve(...args) !== -1) {
      throw new Error("Invalid input refusal failed");
    }
  }

  console.log(JSON.stringify({
    status: "PASS",
    sha256_verified_files: verifiedFiles,
    leak_guard_findings: 0,
    synthetic_parity_cases: 128,
    invalid_input_cases_refused: invalid.length,
    wasm_binary_bytes: wasm.bytesLength,
  }, null, 2));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
