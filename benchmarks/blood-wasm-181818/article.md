# 181,818 route checks later: what Blood WASM gained over optimized JavaScript

**Short answer: optimize JavaScript first.**
In the tested scenario, each of two clean WebAssembly builds passed 181,818 movement and world-state comparisons. Both builds of [Blood 0.0.24](https://github.com/anomalyco/blood/releases/tag/v0.0.24) produced the same **4,535-byte** module, which finished essentially tied with optimized JavaScript in the browser (`0.985×` to `1.054×`). Meanwhile, rewriting the hot route search inside JavaScript delivered **2.19× to 2.63×** throughput across all six runs. Optimized JavaScript also reached first play sooner in the separate Node startup test.

---

## Why we tested Blood WASM at all

When a turn-based tactics or grid-routing engine feels slow in the browser, the tempting engineering move is to port the hot loop to a compiled language targeting WebAssembly.

Before committing to a compiler, build pipeline, and WASM boundary maintenance cost, we set up a pre-registered qualification screen:

1. **Reproducible binary parity**: two independent clean builds of Blood 0.0.24 (Linux x86-64, release checksum matched; Clang and LLD 19.1.7) must emit byte-identical `.wasm` output.
2. **Behavioral parity**: the three implementations must agree on the pinned board and scripted scenarios. The benchmark and separate maintenance exercise covered:
   - 2 native unit checks,
   - 5,000 generated oracle cases,
   - **181,818** movement and world-state comparisons, seven additional cases, and 181,818 previews per build,
   - 128 scripted wins and 32 forced-retreat recovery scenarios (**14,613** commands and **4,041** reloads), and
   - **1,975** hidden invalid-input checks at each of two maintenance hardening stages.
3. **Clear speed win against already-optimized JavaScript**: in the same benchmark run (3 warmups + 18 rotated measured rounds × 512 rides per version per round = 10,752 timed and warmup scenario invocations per version), Blood WASM had to beat optimized JavaScript by **at least 1.25×** in median throughput **and** win **at least 14 of 18** measured rounds.

Comparing a compiled language against *naive* JavaScript only measures how much allocation noise you left in the JS baseline. Comparing it against *optimized* JavaScript measures what WebAssembly actually buys you.

---

## What we measured

Every run timed the same three-move scenario through the opening encounter, excluding rendering, input latency and initial module setup. Each value is time per scenario in the median batch. Compare implementations within a row because browsers, machines and background load differ across rows.

| Runtime & build | Original JS (µs) | Optimized JS (µs) | Blood WASM (µs) | Opt JS vs Original | Blood vs Opt JS | Faster Blood rounds | Gate (`>=1.25×` & `>=14/18`) |
|---|---:|---:|---:|---:|---:|---:|---|
| Node 22 · Linux build 1 | 77.76 | 31.06 | 29.25 | **2.50×** | 1.062× | 8 / 18 | Missed |
| Node 22 · Linux build 2 | 77.06 | 29.30 | 28.21 | **2.63×** | 1.039× | 11 / 18 | Missed |
| Chrome 151 · Linux build 1 | 42.19 | 19.24 | 19.53 | **2.19×** | 0.985× | 10 / 18 | Missed |
| Chrome 151 · Linux build 2 | 42.58 | 19.24 | 19.34 | **2.21×** | 0.995× | 9 / 18 | Missed |
| Chromium 161 · macOS arm64 run 1\* | 17.48 | 7.62 | 7.42 | **2.29×** | 1.026× | 13 / 18 | Missed |
| Chromium 161 · macOS arm64 run 2\* | 17.58 | 7.62 | 7.23 | **2.31×** | 1.054× | 14 / 18 | Missed |

*\*The two macOS arm64 browser sessions reused the same verified 4,535-byte module from the two Linux builds.*

### Three numbers that settled the decision

1. **Algorithmic JS optimization did the real work (`2.19×`–`2.63×`).**
   Flattening data structures, eliminating per-step allocations, and tightening the hot loop inside JavaScript more than halved per-scenario time across Node and Chrome/Chromium.
2. **Blood WASM was essentially flat against optimized JS (`0.985×`–`1.062×`).**
   Even at the single highest relative browser advantage (`1.054×`), executing **one million serial rides** would save roughly **0.39 seconds** over optimized JavaScript (or **1.1–1.8 seconds** per million in Node). None of the six runs came close to the `1.25×` threshold.
3. **Cold start and memory favored JavaScript.**
   Across 18 pairs of fresh Node processes, median startup through first play was **7.44 ms** for optimized JavaScript versus **7.97 ms** for Blood WASM, and the WASM instance initialized **1,114,112 bytes** of linear memory before its first route call.

---

## The hidden maintenance lesson: validate inputs at the boundary

During the maintenance hardening exercise, passing malformed/invalid inputs exposed bugs in **both** raw solvers:
- the raw JavaScript variant timed out on pathological inputs, and
- the raw Blood solver disagreed on **281** edge cases.

After explicit boundary validation was added, both repaired versions passed all **1,975** hidden checks in each of two stages. The maintenance exercise used separate builds. The benchmark called the original WASM module through a JavaScript wrapper that validated the inputs.

---

## Blood v0.0.25 through v0.0.30

- [v0.0.25](https://github.com/anomalyco/blood/releases/tag/v0.0.25) patched regressions from v0.0.24.
- [v0.0.26](https://github.com/anomalyco/blood/releases/tag/v0.0.26) changed how shorthand struct patterns bind names. [v0.0.27](https://github.com/anomalyco/blood/releases/tag/v0.0.27) expanded explicit TLS and crypto capabilities.
- [v0.0.28](https://github.com/anomalyco/blood/releases/tag/v0.0.28) skipped the full standard library catalog walk during test selection. [v0.0.29](https://github.com/anomalyco/blood/releases/tag/v0.0.29) scoped check, test and incremental build work to the target package and its dependencies.
- [v0.0.30](https://github.com/anomalyco/blood/releases/tag/v0.0.30) fixed compiler and toolchain issues and raised Clang minimums for non-Windows Arm64 targets.

**Blood v0.0.30 performance is unmeasured for this workload.** Every recorded Blood timing above used v0.0.24.

## Decision rule & synthetic reproduction kit

The benchmark favored keeping the optimized JavaScript candidate for review. Revisit the WebAssembly port when measured workload volume makes the time saving meaningful and the port clears both `>= 1.25×` median speedup and `>= 14/18` round wins against the optimized JavaScript baseline under identical conditions.

The synthetic kit demonstrates the comparison method on generated grids with a hand-authored WebAssembly kernel. The historical Blood compiler, game workload and raw results are outside this kit.

- [`synthetic-grid.js`](synthetic-grid.js) and [`synthetic-grid.mjs`](synthetic-grid.mjs) contain the shared solvers and Node exports. Each solver returns a checksum over reachable cells and their shortest distances.
- [`reproduce.mjs`](reproduce.mjs) checks parity on 64 boards and refuses seven invalid cases, then checks matching round checksums across 3 warmups and 18 measured rounds of 512 calls per solver.
- Open [`demo.html`](demo.html) directly in your browser with `synthetic-grid.js` beside it. The demo runs without internet access and displays the original timing table separately from the synthetic results.
- [`verify.mjs`](verify.mjs) checks the file hashes, 128 generated parity cases, and boundary cases.

```sh
node verify.mjs
node reproduce.mjs
```
