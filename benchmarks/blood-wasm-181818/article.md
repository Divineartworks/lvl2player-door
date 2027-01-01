# 181,818 route checks later: what Blood WASM gained over optimized JavaScript

**Short answer: optimize JavaScript first.**
Across 181,818 movement and world-state parity checks, two clean WebAssembly builds of [Blood 0.0.24](https://github.com/anomalyco/blood/releases/tag/v0.0.24) compiled down to an identical **4,535-byte** module—and still finished essentially tied with optimized JavaScript in the browser (`0.985×` to `1.054×`). Meanwhile, rewriting the hot route search inside JavaScript delivered **2.19× to 2.63×** throughput on every host we tested, with faster cold start and zero extra toolchain or linear-memory overhead.

---

## Why we tested Blood WASM at all

When a turn-based tactics or grid-routing engine feels slow in the browser, the tempting engineering move is to port the hot loop to a compiled language targeting WebAssembly.

Before committing to a compiler, build pipeline, and WASM boundary maintenance cost, we set up a pre-registered qualification screen:

1. **Reproducible binary parity**: two independent clean builds of Blood 0.0.24 (Linux x86-64, release checksum matched; Clang and LLD 19.1.7) must emit byte-identical `.wasm` output.
2. **Exhaustive behavioral equivalence**: the original JavaScript solver, the optimized JavaScript solver, and the Blood WASM module must agree identically across:
   - 2 native unit checks,
   - 5,000 generated oracle cases,
   - **181,818** movement and world-state comparisons (plus 181,818 previews),
   - 128 scripted wins and 32 forced-retreat recovery scenarios (**14,613** commands and **4,041** reloads), and
   - **1,975** hidden invalid-input checks at each of two maintenance hardening stages.
3. **Clear speed win against already-optimized JavaScript**: in the same benchmark run (3 warmups + 18 rotated measured rounds × 512 rides per version per round = 32,256 compiled calls), Blood WASM had to beat optimized JavaScript by **at least 1.25×** in median throughput **and** win **at least 14 of 18** measured rounds.

Comparing a compiled language against *naive* JavaScript only measures how much allocation noise you left in the JS baseline. Comparing it against *optimized* JavaScript measures what WebAssembly actually buys you.

---

## What we measured

Every run timed the same three-move route sequence (excluding drawing, DOM updates, and player input latency). Compare implementations **within** a row—browsers, machines, and background load differ across rows.

| Runtime & build | Original JS (µs) | Optimized JS (µs) | Blood WASM (µs) | Opt JS vs Original | Blood vs Opt JS | Faster Blood rounds | Gate (`>=1.25×` & `>=14/18`) |
|---|---:|---:|---:|---:|---:|---:|---|
| Node 22 · Linux build 1 | 77.76 | 31.06 | 29.25 | **2.50×** | 1.062× | 8 / 18 | Missed |
| Node 22 · Linux build 2 | 77.06 | 29.30 | 28.21 | **2.63×** | 1.039× | 11 / 18 | Missed |
| Chrome 151 · Linux build 1 | 42.19 | 19.24 | 19.53 | **2.19×** | 0.985× | 10 / 18 | Missed |
| Chrome 151 · Linux build 2 | 42.58 | 19.24 | 19.34 | **2.21×** | 0.995× | 9 / 18 | Missed |
| Chromium 161 · macOS arm64 run 1\* | 17.48 | 7.62 | 7.42 | **2.29×** | 1.026× | 13 / 18 | Missed |
| Chromium 161 · macOS arm64 run 2\* | 17.58 | 7.62 | 7.23 | **2.31×** | 1.054× | 14 / 18 | Missed |

*\*The two macOS arm64 browser sessions reused the same verified 4,535-byte module (`SHA-256 2e3fac5af20567cfc6c83bf03da3cffbcb6ab98d24c42cf6a75c8fe66373a5ea`) rather than representing new compiler builds.*

### Three numbers that settled the decision

1. **Algorithmic JS optimization did the real work (`2.19×`–`2.63×`).**
   Flattening data structures, eliminating per-step allocations, and tightening the hot loop inside JavaScript cut per-ride time in half across V8 in both Node and Chrome/Chromium.
2. **Blood WASM was essentially flat against optimized JS (`0.985×`–`1.062×`).**
   Even at the single highest relative browser advantage (`1.054×`), executing **one million serial rides** would save roughly **0.39 seconds** over optimized JavaScript (or **1.1–1.8 seconds** per million in Node). None of the six runs came close to the `1.25×` threshold.
3. **Cold start and memory favored JavaScript.**
   Across 18 pairs of fresh Node processes, median startup through first play was **7.44 ms** for optimized JavaScript versus **7.97 ms** for Blood WASM, and the WASM instance initialized **1,114,112 bytes** of linear memory before its first route call.

---

## The hidden maintenance lesson: validate inputs at the boundary

During the maintenance hardening exercise, passing malformed/invalid inputs exposed bugs in **both** raw solvers:
- the raw JavaScript variant timed out on pathological inputs, and
- the raw Blood solver disagreed on **281** edge cases.

After explicit boundary validation was added, both repaired versions passed all **1,975** hidden checks in each of two stages. A tiny 4.5 KB WASM binary does not eliminate input validation or maintenance burden—you still need strict bounds checking at every call boundary.

---

## Decision rule & synthetic reproduction kit

**Decision:** keep optimized JavaScript in production. Re-open a WebAssembly port only when a real measured workload reaches the volume where microseconds matter *and* the compiled port clears both `>= 1.25×` median speedup and `>= 14/18` round wins against the optimized JavaScript baseline under identical conditions.

This directory includes a **100% synthetic, rights-cleared reproduction kit** (zero proprietary game maps, zero internal telemetry, zero external requests):

- [`synthetic-grid.mjs`](synthetic-grid.mjs): Three implementations of a bounded synthetic 16×16 grid route search—naive object-allocating JS, zero-allocation typed-array JS, and a self-contained WebAssembly kernel—with strict input validation and exact parity checks.
- [`reproduce.mjs`](reproduce.mjs): Runs `SHA256SUMS` verification, 512-board synthetic parity + invalid-input checks, and 3 warmups + 18 rotated rounds × 512 calls in Node.
- [`demo.html`](demo.html): Offline browser page with an interactive **Run comparison** button, cancel/background-tab abort guard, parity badge, and recorded lab chart.
- [`verify.mjs`](verify.mjs): Verifies `SHA256SUMS`, zero-leak checks, and synthetic parity end to end.

```sh
node verify.mjs
node reproduce.mjs
```
