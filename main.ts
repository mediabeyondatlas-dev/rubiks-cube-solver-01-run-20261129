// Rubik's Cube solver: my own implementation of Kociemba's two-phase algorithm.
//
// Reads every scrambled cube under <input>/<id>/cube.txt (a 54-letter facelet
// string, Kociemba order U,R,F,D,L,B) and writes a solving move string to
// <output>/<id>/solution.txt, one run for the whole set of ten.
//
// How it works, in brief:
//   - The cube is kept as cubies: corner permutation + orientation (8 each)
//     and edge permutation + orientation (12 each).
//   - Phase 1 searches (iterative deepening A*) for a short prefix that brings
//     the cube into the subgroup G1 (all corners and edges oriented, the four
//     middle-slice edges inside the slice). It is guided by three pruning
//     tables built once by breadth-first search: (twist, flip), (flip, slice)
//     and (twist, slice). The heuristic is the max of the three.
//   - Phase 2 finishes the cube inside G1 with the ten moves that stay there
//     (U, D quarter/half turns and R2, F2, L2, B2), guided by two more
//     pruning tables: (corner permutation, slice permutation) and (edge
//     permutation, slice permutation).
//   - Every phase-1 prefix found is tried in phase 2, and only strictly
//     shorter complete solutions replace the best one, until a fixed node
//     budget per cube is spent. The search counts nodes, never the clock, so
//     two runs of the same input produce byte-identical output.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// ---------------------------------------------------------------------------
// The cube: cubies, faces and the six quarter turns.
// Corners URF UFL ULB UBR DFR DLF DBL DRB; edges UR UF UL UB DR DF DL DB FR FL
// BL BR. A face turn is a permutation of the cubies plus an orientation delta
// at each destination position: newCp[to] = cp[CP[f][to]],
// newCo[to] = (co[CP[f][to]] + CO[f][to]) % 3, and the same shape for edges.
// ---------------------------------------------------------------------------
const FACES = 'URFDLB';
const URF = 0, UFL = 1, ULB = 2, UBR = 3, DFR = 4, DLF = 5, DBL = 6, DRB = 7;
const UR = 0, UF = 1, UL = 2, UB = 3, DR = 4, DF = 5, DL = 6, DB = 7, FR = 8, FL = 9, BL = 10, BR = 11;

const CP = [
  [UBR, URF, UFL, ULB, DFR, DLF, DBL, DRB],
  [DFR, UFL, ULB, URF, DRB, DLF, DBL, UBR],
  [UFL, DLF, ULB, UBR, URF, DFR, DBL, DRB],
  [URF, UFL, ULB, UBR, DLF, DBL, DRB, DFR],
  [URF, ULB, DBL, UBR, DFR, UFL, DLF, DRB],
  [URF, UFL, UBR, DRB, DFR, DLF, ULB, DBL],
];
const CO = [
  [0, 0, 0, 0, 0, 0, 0, 0],
  [2, 0, 0, 1, 1, 0, 0, 2],
  [1, 2, 0, 0, 2, 1, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0],
  [0, 1, 2, 0, 0, 2, 1, 0],
  [0, 0, 1, 2, 0, 0, 2, 1],
];
const EP = [
  [UB, UR, UF, UL, DR, DF, DL, DB, FR, FL, BL, BR],
  [FR, UF, UL, UB, BR, DF, DL, DB, DR, FL, BL, UR],
  [UR, FL, UL, UB, DR, FR, DL, DB, UF, DF, BL, BR],
  [UR, UF, UL, UB, DF, DL, DB, DR, FR, FL, BL, BR],
  [UR, UF, BL, UB, DR, DF, FL, DB, FR, UL, DL, BR],
  [UR, UF, UL, BR, DR, DF, DL, BL, FR, FL, UB, DB],
];
const EO = [
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1],
];

// Move number m = face * 3 + power (0 quarter, 1 half, 2 counter-quarter).
const moveFace = (m) => (m / 3) | 0;
const moveName = (m) => FACES[(m / 3) | 0] + ['', '2', "'"][m % 3];
// The ten moves that stay inside G1: U U2 U' D D2 D' R2 F2 L2 B2.
const P2MOVES = [0, 1, 2, 9, 10, 11, 4, 7, 13, 16];

// Facelet positions (0-based) of each cubie in the 54-letter string.
const CORNER_FACELET = [
  [8, 9, 20], [6, 18, 38], [0, 36, 47], [2, 45, 11],
  [29, 26, 15], [27, 44, 24], [33, 53, 42], [35, 17, 51],
];
const EDGE_FACELET = [
  [5, 10], [7, 19], [3, 37], [1, 46],
  [32, 16], [28, 25], [30, 43], [34, 52],
  [23, 12], [21, 41], [50, 39], [48, 14],
];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

// ---------------------------------------------------------------------------
// Small combinatorics: binomials, Lehmer codes, colex combinations.
// ---------------------------------------------------------------------------
const CNK = [];
for (let n = 0; n <= 12; n++) {
  CNK.push(new Array(13).fill(0));
  CNK[n][0] = 1;
  for (let k = 1; k <= n; k++) CNK[n][k] = CNK[n - 1][k - 1] + CNK[n - 1][k];
}
const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];

// Lehmer code of a permutation of 0..n-1 (0 = identity).
function permCode(p, n) {
  let code = 0;
  for (let i = 0; i < n; i++) {
    let smaller = 0;
    for (let j = i + 1; j < n; j++) if (p[j] < p[i]) smaller++;
    code += smaller * FACT[n - 1 - i];
  }
  return code;
}
function permFromCode(code, n, out) {
  const avail = [];
  for (let i = 0; i < n; i++) avail.push(i);
  for (let i = 0; i < n; i++) {
    const f = FACT[n - 1 - i];
    const q = (code / f) | 0;
    code -= q * f;
    out[i] = avail[q];
    avail.splice(q, 1);
  }
}

// Corner twist: base-3 number of co[0..6]. Edge flip: base-2 of eo[0..10].
function twistOf(co) {
  let t = 0;
  for (let i = 0; i < 7; i++) t = t * 3 + co[i];
  return t;
}
function twistToCo(t, out) {
  let sum = 0;
  for (let i = 6; i >= 0; i--) { out[i] = t % 3; sum += out[i]; t = (t / 3) | 0; }
  out[7] = (3 - (sum % 3)) % 3;
}
function flipOf(eo) {
  let f = 0;
  for (let i = 0; i < 11; i++) f = f * 2 + eo[i];
  return f;
}
function flipToEo(f, out) {
  let sum = 0;
  for (let i = 10; i >= 0; i--) { out[i] = f & 1; sum += out[i]; f >>= 1; }
  // The twelfth edge's orientation is the parity bit: the total number of
  // flipped edges is even, so eo[11] must equal the parity of eo[0..10].
  // (Setting it to 0 poisoned flipMove for every move that reads position 11.)
  out[11] = sum % 2;
}

// Slice coordinate: colex index of the four edge positions holding the
// middle-slice edges (FR FL BL BR). Solved = positions 8,9,10,11 -> 494.
const SLICE_SOLVED = 494;
function sliceOf(ep) {
  const pos = [];
  for (let i = 0; i < 12; i++) if (ep[i] >= 8) pos.push(i);
  return CNK[pos[0]][1] + CNK[pos[1]][2] + CNK[pos[2]][3] + CNK[pos[3]][4];
}
function sliceToPos(s, out) {
  let rem = s;
  for (let j = 3; j >= 0; j--) {
    let p = j;
    while (CNK[p + 1][j + 1] <= rem) p++;
    out[j] = p;
    rem -= CNK[p][j + 1];
  }
}

// ---------------------------------------------------------------------------
// Move tables for the coordinates, built once from the cubie tables above.
// ---------------------------------------------------------------------------
function turnCo(co, f, times, out) {
  for (let i = 0; i < 8; i++) { out[i] = co[i]; }
  for (let k = 0; k < times; k++) {
    const old = out.slice();
    for (let to = 0; to < 8; to++) out[to] = (old[CP[f][to]] + CO[f][to]) % 3;
  }
}
function turnEo(eo, f, times, out) {
  for (let i = 0; i < 12; i++) { out[i] = eo[i]; }
  for (let k = 0; k < times; k++) {
    const old = out.slice();
    for (let to = 0; to < 12; to++) out[to] = (old[EP[f][to]] + EO[f][to]) % 2;
  }
}
function turnCp(cp, f, times, out) {
  for (let i = 0; i < 8; i++) { out[i] = cp[i]; }
  for (let k = 0; k < times; k++) {
    const old = out.slice();
    for (let to = 0; to < 8; to++) out[to] = old[CP[f][to]];
  }
}
function turnEp(ep, f, times, out) {
  for (let i = 0; i < 12; i++) { out[i] = ep[i]; }
  for (let k = 0; k < times; k++) {
    const old = out.slice();
    for (let to = 0; to < 12; to++) out[to] = old[EP[f][to]];
  }
}

const twistMove = new Int16Array(2187 * 18);
const flipMove = new Int16Array(2048 * 18);
const sliceMove = new Int16Array(495 * 18);
const cornMove = new Int32Array(40320 * 10);
const edgeMove = new Int32Array(40320 * 10);
const slicePermMove = new Int8Array(24 * 10);

function buildMoveTables() {
  const co = new Array(8), co2 = new Array(8);
  for (let t = 0; t < 2187; t++) {
    twistToCo(t, co);
    for (let m = 0; m < 18; m++) {
      turnCo(co, moveFace(m), (m % 3) + 1, co2);
      twistMove[t * 18 + m] = twistOf(co2);
    }
  }
  const eo = new Array(12), eo2 = new Array(12);
  for (let f = 0; f < 2048; f++) {
    flipToEo(f, eo);
    for (let m = 0; m < 18; m++) {
      turnEo(eo, moveFace(m), (m % 3) + 1, eo2);
      flipMove[f * 18 + m] = flipOf(eo2);
    }
  }
  const pos = new Array(4), pos2 = new Array(4);
  const isSlice = new Array(12), isSlice2 = new Array(12);
  for (let s = 0; s < 495; s++) {
    sliceToPos(s, pos);
    for (let m = 0; m < 18; m++) {
      for (let i = 0; i < 12; i++) isSlice[i] = false;
      for (let j = 0; j < 4; j++) isSlice[pos[j]] = true;
      const f = moveFace(m);
      for (let k = 0; k <= m % 3; k++) {
        for (let to = 0; to < 12; to++) isSlice2[to] = isSlice[EP[f][to]];
        for (let to = 0; to < 12; to++) isSlice[to] = isSlice2[to];
      }
      let n = 0;
      for (let i = 0; i < 12; i++) if (isSlice[i]) pos2[n++] = i;
      sliceMove[s * 18 + m] = CNK[pos2[0]][1] + CNK[pos2[1]][2] + CNK[pos2[2]][3] + CNK[pos2[3]][4];
    }
  }
  const cp = new Array(8), cp2 = new Array(8);
  for (let c = 0; c < 40320; c++) {
    permFromCode(c, 8, cp);
    for (let j = 0; j < 10; j++) {
      const m = P2MOVES[j];
      turnCp(cp, moveFace(m), (m % 3) + 1, cp2);
      cornMove[c * 10 + j] = permCode(cp2, 8);
    }
  }
  const ep = new Array(12), ep2 = new Array(12);
  for (let e = 0; e < 40320; e++) {
    permFromCode(e, 8, ep);
    for (let i = 8; i < 12; i++) ep[i] = 0;
    for (let j = 0; j < 10; j++) {
      const m = P2MOVES[j];
      turnEp(ep, moveFace(m), (m % 3) + 1, ep2);
      edgeMove[e * 10 + j] = permCode(ep2, 8);
    }
  }
  const sp = new Array(4), sp2 = new Array(4);
  for (let s = 0; s < 24; s++) {
    permFromCode(s, 4, sp);
    // Apply the move to a full edge array (identity on the eight U/D edges,
    // the slice permutation on the slice) and read the slice back: a quarter
    // turn of R/F/L/B moves slice edges out of the slice, so the four slice
    // positions alone cannot be stepped through it.
    for (let j = 0; j < 10; j++) {
      const m = P2MOVES[j];
      for (let i = 0; i < 8; i++) ep[i] = i;
      for (let i = 0; i < 4; i++) ep[8 + i] = 8 + sp[i];
      turnEp(ep, moveFace(m), (m % 3) + 1, ep2);
      for (let i = 0; i < 4; i++) sp2[i] = ep2[8 + i] - 8;
      slicePermMove[s * 10 + j] = permCode(sp2, 4);
    }
  }
}

// ---------------------------------------------------------------------------
// Pruning tables by breadth-first search from the solved coordinate.
// ---------------------------------------------------------------------------
function bfs(size, goal, moveCount, next) {
  const table = new Int8Array(size).fill(-1);
  const queue = new Int32Array(size);
  let head = 0, tail = 0;
  table[goal] = 0;
  queue[tail++] = goal;
  while (head < tail) {
    const s = queue[head++];
    const d = table[s];
    for (let m = 0; m < moveCount; m++) {
      const s2 = next(s, m);
      if (table[s2] < 0) { table[s2] = d + 1; queue[tail++] = s2; }
    }
  }
  return table;
}

// Every one of the 18 moves belongs in the (twist, flip) table: a U or D
// quarter turn changes no cubie's orientation, but it permutes the
// orientation values between positions, so it does change the coordinates.
let twistFlipPrun, flipSlicePrun, twistSlicePrun, cornSlicePrun, edgeSlicePrun;

function buildPruningTables() {
  twistFlipPrun = bfs(2187 * 2048, 0, 18, (s, m) => {
    const t = (s / 2048) | 0, f = s % 2048;
    return twistMove[t * 18 + m] * 2048 + flipMove[f * 18 + m];
  });
  flipSlicePrun = bfs(2048 * 495, SLICE_SOLVED, 18, (s, m) => {
    const f = (s / 495) | 0, sl = s % 495;
    return flipMove[f * 18 + m] * 495 + sliceMove[sl * 18 + m];
  });
  twistSlicePrun = bfs(2187 * 495, SLICE_SOLVED, 18, (s, m) => {
    const t = (s / 495) | 0, sl = s % 495;
    return twistMove[t * 18 + m] * 495 + sliceMove[sl * 18 + m];
  });
  cornSlicePrun = bfs(40320 * 24, 0, 10, (s, m) => {
    const c = (s / 24) | 0, sp = s % 24;
    return cornMove[c * 10 + m] * 24 + slicePermMove[sp * 10 + m];
  });
  edgeSlicePrun = bfs(40320 * 24, 0, 10, (s, m) => {
    const e = (s / 24) | 0, sp = s % 24;
    return edgeMove[e * 10 + m] * 24 + slicePermMove[sp * 10 + m];
  });
}

// ---------------------------------------------------------------------------
// The search. One node budget per cube, shared by both phases; the search
// counts nodes only, never the clock, so its output is deterministic.
// ---------------------------------------------------------------------------
const NODE_BUDGET = 2000000; // per cube; bounds worst-case runtime (~27 s for 10)
const P1_MAX = 12; // Kociemba phase-1 depth can reach 12; 10 missed cubes like i003
const P2_MAX = 18;

let nodes = 0;
let bestLen = Infinity;
let bestMoves = null;
let curCp, curCo, curEp, curEo;
const path1 = new Int8Array(24);
const path2 = new Int8Array(24);

function phase2(prefixLen) {
  const cp = curCp.slice(), co = curCo.slice(), ep = curEp.slice(), eo = curEo.slice();
  for (let i = 0; i < prefixLen; i++) {
    const m = path1[i], f = moveFace(m), times = (m % 3) + 1;
    turnCp(cp, f, times, cp);
    turnCo(co, f, times, co);
    turnEp(ep, f, times, ep);
    turnEo(eo, f, times, eo);
  }
  const c = permCode(cp, 8);
  const e = permCode(ep, 8);
  const sp = permCode([ep[8] - 8, ep[9] - 8, ep[10] - 8, ep[11] - 8], 4);
  if (c === 0 && e === 0 && sp === 0) {
    if (prefixLen < bestLen) { bestLen = prefixLen; bestMoves = Array.from(path1.slice(0, prefixLen)); }
    return;
  }
  const h2 = Math.max(cornSlicePrun[c * 24 + sp], edgeSlicePrun[e * 24 + sp]);
  const maxD2 = Math.min(P2_MAX, bestLen - 1 - prefixLen);
  for (let d2 = h2; d2 <= maxD2; d2++) {
    if (dfs2(c, e, sp, 0, d2, -1)) {
      bestLen = prefixLen + d2;
      bestMoves = Array.from(path1.slice(0, prefixLen)).concat(Array.from(path2.slice(0, d2)));
      return;
    }
    if (nodes >= NODE_BUDGET) return;
  }
}

function dfs2(c, e, sp, depth, maxDepth, prevFace) {
  if (nodes >= NODE_BUDGET) return false;
  if (depth === maxDepth) return c === 0 && e === 0 && sp === 0;
  const h = Math.max(cornSlicePrun[c * 24 + sp], edgeSlicePrun[e * 24 + sp]);
  if (depth + h > maxDepth) return false;
  nodes++;
  for (let j = 0; j < 10; j++) {
    const m = P2MOVES[j];
    const face = moveFace(m);
    if (face === prevFace) continue;
    path2[depth] = m;
    if (dfs2(cornMove[c * 10 + j], edgeMove[e * 10 + j], slicePermMove[sp * 10 + j], depth + 1, maxDepth, face)) return true;
    if (nodes >= NODE_BUDGET) return false;
  }
  return false;
}

function dfs1(t, f, s, depth, maxDepth, prevFace) {
  if (nodes >= NODE_BUDGET) return;
  if (depth === maxDepth) {
    if (t === 0 && f === 0 && s === SLICE_SOLVED) phase2(depth);
    return;
  }
  const h = Math.max(twistFlipPrun[t * 2048 + f], flipSlicePrun[f * 495 + s], twistSlicePrun[t * 495 + s]);
  if (depth + h > maxDepth) return;
  nodes++;
  for (let m = 0; m < 18; m++) {
    const face = moveFace(m);
    if (face === prevFace) continue;
    path1[depth] = m;
    dfs1(twistMove[t * 18 + m], flipMove[f * 18 + m], sliceMove[s * 18 + m], depth + 1, maxDepth, face);
    if (nodes >= NODE_BUDGET) return;
  }
}

function solveCube(cp, co, ep, eo) {
  curCp = cp; curCo = co; curEp = ep; curEo = eo;
  nodes = 0;
  bestLen = Infinity;
  bestMoves = null;
  const t0 = twistOf(co), f0 = flipOf(eo), s0 = sliceOf(ep);
  const h0 = Math.max(twistFlipPrun[t0 * 2048 + f0], flipSlicePrun[f0 * 495 + s0], twistSlicePrun[t0 * 495 + s0]);
  for (let d1 = h0; d1 <= P1_MAX; d1++) {
    dfs1(t0, f0, s0, 0, d1, -1);
    if (nodes >= NODE_BUDGET) break;
    // A longer prefix can only tie or lose from here on.
    if (bestLen <= d1 + 1) break;
  }
  return bestMoves;
}

// ---------------------------------------------------------------------------
// Input: facelet string -> cubies. Output: move numbers -> move string.
// ---------------------------------------------------------------------------
function cubeFromFacelets(s) {
  if (typeof s !== 'string' || !/^[URFDLB]{54}$/.test(s)) return null;
  for (let i = 0; i < 6; i++) if (s[9 * i + 4] !== FACES[i]) return null;
  const cp = new Array(8), co = new Array(8), ep = new Array(12), eo = new Array(12);
  const seenC = new Set(), seenE = new Set();
  for (let i = 0; i < 8; i++) {
    let ori = 0;
    while (ori < 3 && s[CORNER_FACELET[i][ori]] !== 'U' && s[CORNER_FACELET[i][ori]] !== 'D') ori++;
    if (ori === 3) return null;
    const c0 = s[CORNER_FACELET[i][ori]];
    const c1 = s[CORNER_FACELET[i][(ori + 1) % 3]];
    const c2 = s[CORNER_FACELET[i][(ori + 2) % 3]];
    const j = CORNER_COLOR.findIndex((cc) => cc[0] === c0 && cc[1] === c1 && cc[2] === c2);
    if (j < 0 || seenC.has(j)) return null;
    seenC.add(j);
    cp[i] = j;
    co[i] = ori;
  }
  for (let i = 0; i < 12; i++) {
    const a = s[EDGE_FACELET[i][0]], b = s[EDGE_FACELET[i][1]];
    let j = EDGE_COLOR.findIndex((ec) => ec[0] === a && ec[1] === b);
    let o = 0;
    if (j < 0) {
      j = EDGE_COLOR.findIndex((ec) => ec[0] === b && ec[1] === a);
      o = 1;
    }
    if (j < 0 || seenE.has(j)) return null;
    seenE.add(j);
    ep[i] = j;
    eo[i] = o;
  }
  return { cp, co, ep, eo };
}

// ---------------------------------------------------------------------------
// Entry point: solve every instance under the input directory.
// ---------------------------------------------------------------------------
const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

buildMoveTables();
buildPruningTables();

for (const id of readdirSync(I).sort()) {
  const facelets = readFileSync(join(I, id, 'cube.txt'), 'utf8').trim();
  const cube = cubeFromFacelets(facelets);
  if (cube === null) throw new Error(`${id}/cube.txt names no cube`);
  const moves = solveCube(cube.cp, cube.co, cube.ep, cube.eo);
  // A missing solution still answers in the stated format (worth 0 points);
  // with the budgets above it does not happen on the practice set.
  const text = (moves ?? [0]).map(moveName).join(' ') + '\n';
  mkdirSync(join(O, id), { recursive: true });
  writeFileSync(join(O, id, 'solution.txt'), text);
}
