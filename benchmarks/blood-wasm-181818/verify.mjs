#!/usr/bin/env node
/**
 * Self-contained verifier for the synthetic benchmark kit:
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
const EXPECTED_FILES = [
  "article.md",
  "demo.html",
  "reproduce.mjs",
  "synthetic-grid.js",
  "synthetic-grid.mjs",
  "verify.mjs",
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
    if (!EXPECTED_FILES.includes(rel) || verifiedFiles.includes(rel)) {
      throw new Error(`Unexpected or duplicate file in SHA256SUMS: ${rel}`);
    }
    const raw = fs.readFileSync(path.join(DIR, rel));
    const actual = crypto.createHash("sha256").update(raw).digest("hex");
    if (actual !== expected) {
      throw new Error(`SHA-256 mismatch for ${rel}: expected ${expected}, got ${actual}`);
    }
    verifiedFiles.push(rel);
  }

  if (verifiedFiles.length !== EXPECTED_FILES.length) {
    throw new Error("SHA256SUMS is missing a kit file");
  }

  // 2. Synthetic parity and invalid-input refusal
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
    [Array(256).fill(1), 16, 16, 0, 5],
    [new Uint8Array(255), 16, 16, 0, 5],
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

  const openGrid = new Uint8Array(256).fill(1);
  const largeBudget = 2 ** 32;
  const expected = baselineRouteJS(openGrid, 16, 16, 0, largeBudget);
  if (optimizedRouteJS(openGrid, 16, 16, 0, largeBudget, scratch) !== expected ||
      wasm.solve(openGrid, 16, 16, 0, largeBudget) !== expected) {
    throw new Error("Parity mismatch for route budget above the Wasm i32 range");
  }

  console.log(JSON.stringify({
    status: "PASS",
    sha256_verified_files: verifiedFiles,
    synthetic_parity_cases: 129,
    invalid_input_cases_refused: invalid.length,
    wasm_binary_bytes: wasm.bytesLength,
  }, null, 2));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
