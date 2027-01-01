(() => {
  "use strict";

  /**
   * Rights-cleared synthetic 16x16 grid route-search benchmark module.
   * Compares:
   *   1. baselineRouteJS  — naive JS BFS allocating per-node objects & Set string keys
   *   2. optimizedRouteJS — flat Int32Array queue & preallocated distance table (no per-call allocations)
   *   3. createWasmSolver        — genuine self-contained WebAssembly MVP binary over linear memory
   *
   * All three enforce identical input validation (returning -1 on out-of-range inputs)
   * and return the exact deterministic weighted reachability checksum for any synthetic grid.
   */

  const MAX_CELLS = 256; // 16x16 synthetic grid

  function createSyntheticGrid(seed, width = 16, height = 16) {
    const n = width * height;
    if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0 || n > MAX_CELLS) {
      throw new RangeError("grid dimensions out of bounds");
    }
    const grid = new Uint8Array(n);
    let state = (seed >>> 0) || 1;
    for (let i = 0; i < n; i++) {
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
      // ~22% synthetic walls (0), otherwise passable (1)
      grid[i] = (state >>> 24) < 56 ? 0 : 1;
    }
    grid[0] = 1;
    return grid;
  }

  function validRouteInput(grid, width, height, startIdx, maxSteps) {
    if (!(grid instanceof Uint8Array) ||
        !Number.isInteger(width) || width <= 0 ||
        !Number.isInteger(height) || height <= 0) return false;
    const cells = width * height;
    return cells <= MAX_CELLS && grid.length >= cells &&
      Number.isInteger(startIdx) && startIdx >= 0 && startIdx < cells &&
      Number.isInteger(maxSteps) && maxSteps >= 0;
  }

  /**
   * 1) Baseline JS: idiomatic naive BFS with per-node objects, Set string keys, and Array.shift().
   */
  function baselineRouteJS(grid, width, height, startIdx, maxSteps) {
    if (!validRouteInput(grid, width, height, startIdx, maxSteps)) return -1;
    if (grid[startIdx] === 0) return 0;

    const sx = startIdx % width;
    const sy = (startIdx - sx) / width;
    const visited = new Set([`${sx},${sy}`]);
    const queue = [{ x: sx, y: sy, d: 0 }];
    let checksum = 0;

    while (queue.length > 0) {
      const cur = queue.shift();
      const idx = cur.y * width + cur.x;
      checksum = (checksum + Math.imul(idx + 1, cur.d + 1)) | 0;
      if (cur.d >= maxSteps) continue;

      const neighbors = [
        { x: cur.x - 1, y: cur.y },
        { x: cur.x + 1, y: cur.y },
        { x: cur.x, y: cur.y - 1 },
        { x: cur.x, y: cur.y + 1 },
      ];
      for (const nb of neighbors) {
        if (nb.x < 0 || nb.x >= width || nb.y < 0 || nb.y >= height) continue;
        const nIdx = nb.y * width + nb.x;
        if (grid[nIdx] === 0) continue;
        const key = `${nb.x},${nb.y}`;
        if (!visited.has(key)) {
          visited.add(key);
          queue.push({ x: nb.x, y: nb.y, d: cur.d + 1 });
        }
      }
    }
    return checksum | 0;
  }

  /**
   * 2) Optimized JS: preallocated typed arrays, integer index arithmetic, zero per-call allocations.
   */
  function createOptimizedScratch() {
    return {
      dist: new Int32Array(MAX_CELLS),
      queue: new Int32Array(MAX_CELLS),
    };
  }

  function optimizedRouteJS(grid, width, height, startIdx, maxSteps, scratch) {
    if (!validRouteInput(grid, width, height, startIdx, maxSteps)) return -1;
    if (grid[startIdx] === 0) return 0;

    const n = width * height;
    const dist = scratch.dist;
    const queue = scratch.queue;
    dist.fill(-1, 0, n);

    let head = 0;
    let tail = 0;
    dist[startIdx] = 0;
    queue[tail++] = startIdx;
    let checksum = 0;

    while (head < tail) {
      const idx = queue[head++];
      const d = dist[idx];
      checksum = (checksum + Math.imul(idx + 1, d + 1)) | 0;
      if (d >= maxSteps) continue;

      const x = idx % width;
      const nd = d + 1;
      // left
      if (x > 0) {
        const ni = idx - 1;
        if (grid[ni] !== 0 && dist[ni] < 0) {
          dist[ni] = nd;
          queue[tail++] = ni;
        }
      }
      // right
      if (x + 1 < width) {
        const ni = idx + 1;
        if (grid[ni] !== 0 && dist[ni] < 0) {
          dist[ni] = nd;
          queue[tail++] = ni;
        }
      }
      // up
      if (idx >= width) {
        const ni = idx - width;
        if (grid[ni] !== 0 && dist[ni] < 0) {
          dist[ni] = nd;
          queue[tail++] = ni;
        }
      }
      // down
      const down = idx + width;
      if (down < n) {
        if (grid[down] !== 0 && dist[down] < 0) {
          dist[down] = nd;
          queue[tail++] = down;
        }
      }
    }
    return checksum | 0;
  }

  /**
   * 3) Self-contained WebAssembly MVP binary implementing the exact same bounded BFS.
   * Linear memory layout (1 page = 65536 bytes):
   *   0..255      : Uint8 grid (0 = blocked, nonzero = passable)
   *   1024..2047  : Int32 dist[256]
   *   4096..5119  : Int32 queue[256]
   * Exported function: route_bfs(width: i32, height: i32, startIdx: i32, maxSteps: i32) -> i32
   */
  function uleb(v) {
    const out = [];
    let n = v >>> 0;
    do {
      let b = n & 0x7f;
      n >>>= 7;
      if (n !== 0) b |= 0x80;
      out.push(b);
    } while (n !== 0);
    return out;
  }

  function sleb(v) {
    const out = [];
    let n = v | 0;
    let more = true;
    while (more) {
      let b = n & 0x7f;
      n >>= 7;
      if ((n === 0 && (b & 0x40) === 0) || (n === -1 && (b & 0x40) !== 0)) {
        more = false;
      } else {
        b |= 0x80;
      }
      out.push(b);
    }
    return out;
  }

  function section(id, payload) {
    return [id, ...uleb(payload.length), ...payload];
  }

  function strBytes(s) {
    const b = Array.from(s, (ch) => ch.charCodeAt(0));
    return [...uleb(b.length), ...b];
  }

  function buildSyntheticWasmBytes() {
    const I32 = 0x7f;
    const VOID = 0x40;

    // Type section: (i32, i32, i32, i32) -> (i32)
    const typeSec = section(1, [1, 0x60, 4, I32, I32, I32, I32, 1, I32]);
    // Function section: 1 func of type 0
    const funcSec = section(3, [1, 0]);
    // Memory section: 1 memory, min 1 page
    const memSec = section(5, [1, 0x00, 1]);
    // Export section: "memory" (mem 0), "route_bfs" (func 0)
    const expSec = section(7, [
      2,
      ...strBytes("memory"), 0x02, 0,
      ...strBytes("route_bfs"), 0x00, 0,
    ]);

    // Locals:
    // params: 0=w, 1=h, 2=start, 3=maxSteps
    // locals: 4=n, 5=i, 6=head, 7=tail, 8=checksum, 9=idx, 10=d, 11=x, 12=nd, 13=ni
    const lg = (i) => [0x20, i]; // local.get
    const ls = (i) => [0x21, i]; // local.set
    const lt = (i) => [0x22, i]; // local.tee
    const c = (v) => [0x41, ...sleb(v)]; // i32.const
    const load8u = (off) => [0x2d, 0x00, ...uleb(off)];
    const load32 = (off) => [0x28, 0x02, ...uleb(off)];
    const store32 = (off) => [0x36, 0x02, ...uleb(off)];

    // Helper to emit neighbor relaxation when ni is already stored in local 13
    // if (grid[ni] != 0 && dist[ni] < 0) { dist[ni] = nd; queue[tail++] = ni; }
    const relaxNeighbor = [
      ...lg(13), ...load8u(0),
      0x04, VOID, // if grid[ni] != 0
        ...lg(13), ...c(2), 0x74, ...load32(1024), ...c(0), 0x48, // dist[ni] < 0
        0x04, VOID,
          ...lg(13), ...c(2), 0x74, ...lg(12), ...store32(1024), // dist[ni] = nd
          ...lg(7), ...c(2), 0x74, ...lg(13), ...store32(4096),  // queue[tail] = ni
          ...lg(7), ...c(1), 0x6a, ...ls(7),                     // tail++
        0x0b,
      0x0b,
    ];

    const body = [
      1, 10, I32, // 10 extra i32 locals (indices 4..13)

      // Bounds check: w <= 0 || h <= 0 || maxSteps < 0 -> return -1
      ...lg(0), ...c(0), 0x4c, // w <= 0
      ...lg(1), ...c(0), 0x4c, 0x72, // || h <= 0
      ...lg(3), ...c(0), 0x48, 0x72, // || maxSteps < 0
      0x04, VOID,
        ...c(-1), 0x0f,
      0x0b,

      // n = w * h; if (n > 256 || start < 0 || start >= n) return -1
      ...lg(0), ...lg(1), 0x6c, ...lt(4), ...c(MAX_CELLS), 0x4a, // n > 256
      ...lg(2), ...c(0), 0x48, 0x72, // || start < 0
      ...lg(2), ...lg(4), 0x4e, 0x72, // || start >= n
      0x04, VOID,
        ...c(-1), 0x0f,
      0x0b,

      // if (grid[start] == 0) return 0
      ...lg(2), ...load8u(0), 0x45,
      0x04, VOID,
        ...c(0), 0x0f,
      0x0b,

      // for (i = 0; i < n; i++) dist[i] = -1
      ...c(0), ...ls(5),
      0x02, VOID,
        0x03, VOID,
          ...lg(5), ...lg(4), 0x4e, 0x0d, 1, // br_if 1 when i >= n
          ...lg(5), ...c(2), 0x74, ...c(-1), ...store32(1024),
          ...lg(5), ...c(1), 0x6a, ...ls(5),
          0x0c, 0,
        0x0b,
      0x0b,

      // dist[start] = 0; queue[0] = start; head = 0; tail = 1; checksum = 0
      ...lg(2), ...c(2), 0x74, ...c(0), ...store32(1024),
      ...c(0), ...lg(2), ...store32(4096),
      ...c(0), ...ls(6),
      ...c(1), ...ls(7),
      ...c(0), ...ls(8),

      // while (head < tail)
      0x02, VOID,
        0x03, VOID,
          ...lg(6), ...lg(7), 0x4e, 0x0d, 1, // br_if 1 when head >= tail
          // idx = queue[head]; head++
          ...lg(6), ...c(2), 0x74, ...load32(4096), ...ls(9),
          ...lg(6), ...c(1), 0x6a, ...ls(6),
          // d = dist[idx]
          ...lg(9), ...c(2), 0x74, ...load32(1024), ...ls(10),
          // checksum += (idx + 1) * (d + 1)
          ...lg(8),
          ...lg(9), ...c(1), 0x6a,
          ...lg(10), ...c(1), 0x6a,
          0x6c, 0x6a, ...ls(8),

          // if (d < maxSteps)
          ...lg(10), ...lg(3), 0x48,
          0x04, VOID,
            // x = idx % w; nd = d + 1
            ...lg(9), ...lg(0), 0x6f, ...ls(11),
            ...lg(10), ...c(1), 0x6a, ...ls(12),

            // left: if (x > 0)
            ...lg(11), ...c(0), 0x4a,
            0x04, VOID,
              ...lg(9), ...c(1), 0x6b, ...ls(13),
              ...relaxNeighbor,
            0x0b,

            // right: if (x + 1 < w)
            ...lg(11), ...c(1), 0x6a, ...lg(0), 0x48,
            0x04, VOID,
              ...lg(9), ...c(1), 0x6a, ...ls(13),
              ...relaxNeighbor,
            0x0b,

            // up: if (idx >= w)
            ...lg(9), ...lg(0), 0x4e,
            0x04, VOID,
              ...lg(9), ...lg(0), 0x6b, ...ls(13),
              ...relaxNeighbor,
            0x0b,

            // down: ni = idx + w; if (ni < n)
            ...lg(9), ...lg(0), 0x6a, ...lt(13), ...lg(4), 0x48,
            0x04, VOID,
              ...relaxNeighbor,
            0x0b,
          0x0b,

          0x0c, 0, // continue while
        0x0b,
      0x0b,

      ...lg(8),
      0x0b, // end func
    ];

    const codeSec = section(10, [1, ...uleb(body.length), ...body]);
    return new Uint8Array([
      0x00, 0x61, 0x73, 0x6d, // \0asm
      0x01, 0x00, 0x00, 0x00, // version 1
      ...typeSec,
      ...funcSec,
      ...memSec,
      ...expSec,
      ...codeSec,
    ]);
  }

  async function createWasmSolver() {
    const bytes = buildSyntheticWasmBytes();
    const { instance } = await WebAssembly.instantiate(bytes);
    const memory = new Uint8Array(instance.exports.memory.buffer);
    const routeBfs = instance.exports.route_bfs;
    return {
      bytesLength: bytes.byteLength,
      memoryBytes: instance.exports.memory.buffer.byteLength,
      solve(grid, width, height, startIdx, maxSteps) {
        if (!validRouteInput(grid, width, height, startIdx, maxSteps)) return -1;
        memory.set(grid.subarray(0, width * height), 0);
        return routeBfs(width, height, startIdx, Math.min(maxSteps, MAX_CELLS - 1)) | 0;
      },
    };
  }

  function median(values) {
    const s = [...values].sort((a, b) => a - b);
    const mid = Math.floor(s.length / 2);
    return s.length % 2 === 0 ? (s[mid - 1] + s[mid]) / 2 : s[mid];
  }

  globalThis.syntheticGrid = Object.freeze({
    MAX_CELLS,
    createSyntheticGrid,
    baselineRouteJS,
    createOptimizedScratch,
    optimizedRouteJS,
    buildSyntheticWasmBytes,
    createWasmSolver,
    median,
  });
})();
