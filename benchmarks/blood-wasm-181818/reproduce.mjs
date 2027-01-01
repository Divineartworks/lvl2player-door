#!/usr/bin/env node
/**
 * Synthetic reproduction runner mirroring the Blood WASM qualification protocol:
 * - Parity check across 64 synthetic 16x16 grids and seven invalid-input refusal checks
 * - 3 warmups + 18 rotated measured rounds x 512 route checks per solver
 * - Evaluates the pre-registered >=1.25x & >=14/18 round-win qualification gate
 */
import { performance } from "node:perf_hooks";
import {
  baselineRouteJS,
  createOptimizedScratch,
  createSyntheticGrid,
  createWasmSolver,
  median,
  optimizedRouteJS,
} from "./synthetic-grid.mjs";

const WARMUP_ROUNDS = 3;
const MEASURED_ROUNDS = 18;
const CALLS_PER_ROUND = 512;

async function main() {
  const wasm = await createWasmSolver();
  const scratch = createOptimizedScratch();

  // 1. Parity & invalid-input checks
  const boards = [];
  for (let i = 0; i < 64; i++) {
    boards.push(createSyntheticGrid(1000 + i, 16, 16));
  }
  for (let i = 0; i < boards.length; i++) {
    const g = boards[i];
    const start = (i * 17) % 256;
    const steps = 6 + (i % 7);
    const a = baselineRouteJS(g, 16, 16, start, steps);
    const b = optimizedRouteJS(g, 16, 16, start, steps, scratch);
    const c = wasm.solve(g, 16, 16, start, steps);
    if (a !== b || b !== c) {
      throw new Error(`Parity mismatch on board ${i}: baseline=${a} opt=${b} wasm=${c}`);
    }
  }

  const badInputs = [
    [boards[0], 0, 16, 0, 5],
    [boards[0], 16, -1, 0, 5],
    [boards[0], 32, 32, 0, 5],
    [boards[0], 16, 16, -1, 5],
    [boards[0], 16, 16, 256, 5],
    [boards[0], 16, 16, 0, -2],
    [null, 16, 16, 0, 5],
  ];
  for (const args of badInputs) {
    const rA = baselineRouteJS(...args);
    const rB = optimizedRouteJS(...args, scratch);
    const rC = wasm.solve(...args);
    if (rA !== -1 || rB !== -1 || rC !== -1) {
      throw new Error(`Invalid input was not refused cleanly: ${JSON.stringify([rA, rB, rC])}`);
    }
  }

  // 2. Rotated benchmark rounds
  const runners = {
    baseline: () => {
      let acc = 0;
      for (let i = 0; i < CALLS_PER_ROUND; i++) {
        acc = (acc + baselineRouteJS(boards[i & 63], 16, 16, (i * 7) & 255, 8)) | 0;
      }
      return acc;
    },
    optimized: () => {
      let acc = 0;
      for (let i = 0; i < CALLS_PER_ROUND; i++) {
        acc = (acc + optimizedRouteJS(boards[i & 63], 16, 16, (i * 7) & 255, 8, scratch)) | 0;
      }
      return acc;
    },
    wasm: () => {
      let acc = 0;
      for (let i = 0; i < CALLS_PER_ROUND; i++) {
        acc = (acc + wasm.solve(boards[i & 63], 16, 16, (i * 7) & 255, 8)) | 0;
      }
      return acc;
    },
  };

  const orders = [
    ["baseline", "optimized", "wasm"],
    ["optimized", "wasm", "baseline"],
    ["wasm", "baseline", "optimized"],
  ];

  const baseUs = [];
  const optUs = [];
  const wasmUs = [];
  let wasmWins = 0;

  for (let r = 0; r < WARMUP_ROUNDS + MEASURED_ROUNDS; r++) {
    const order = orders[r % orders.length];
    const times = {};
    const sums = {};
    for (const key of order) {
      const t0 = performance.now();
      sums[key] = runners[key]();
      times[key] = ((performance.now() - t0) * 1000) / CALLS_PER_ROUND;
    }
    if (sums.baseline !== sums.optimized || sums.optimized !== sums.wasm) {
      throw new Error(`Round ${r} checksum mismatch: ${JSON.stringify(sums)}`);
    }
    if (r >= WARMUP_ROUNDS) {
      baseUs.push(times.baseline);
      optUs.push(times.optimized);
      wasmUs.push(times.wasm);
      if (times.wasm < times.optimized) wasmWins++;
    }
  }

  const medBase = median(baseUs);
  const medOpt = median(optUs);
  const medWasm = median(wasmUs);
  const jsGain = medBase / medOpt;
  const wasmVsOpt = medOpt / medWasm;
  const passesGate = wasmVsOpt >= 1.25 && wasmWins >= 14;

  console.log(JSON.stringify({
    protocol: "synthetic-16x16-bfs",
    wasm_bytes: wasm.bytesLength,
    wasm_linear_memory_bytes: wasm.memoryBytes,
    parity_boards_checked: boards.length,
    invalid_inputs_refused: badInputs.length,
    warmup_rounds: WARMUP_ROUNDS,
    measured_rounds: MEASURED_ROUNDS,
    calls_per_round: CALLS_PER_ROUND,
    median_us: {
      baseline_js: Number(medBase.toFixed(2)),
      optimized_js: Number(medOpt.toFixed(2)),
      synthetic_wasm: Number(medWasm.toFixed(2)),
    },
    ratios: {
      optimized_js_vs_baseline: Number(jsGain.toFixed(3)),
      wasm_vs_optimized_js: Number(wasmVsOpt.toFixed(3)),
    },
    wasm_faster_rounds: `${wasmWins}/${MEASURED_ROUNDS}`,
    clears_blood_gate_1_25x_and_14_of_18: passesGate,
  }, null, 2));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
