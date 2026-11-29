// Rubik's Cube solver — Kociemba two-phase, written from scratch.
//
// A cube is held as cubies: cp[8]/co[8] corners, ep[12]/eo[12] edges, with
// the six BASIC face turns as the ground truth (the competition kit's
// generator/subject/cube.mjs defines them; the tables below are that
// definition, transcribed). The 18 moves are the faces x 3 powers, built by
// composing the BASIC turns.
//
// Phase 1 (IDA*) drives the cube into G1 (all corners/edges oriented, slice
// edges in their slice) with coords twist 2187 / flip 2048 / slice 495 and
// combined pruning tables. Phase 2 (IDA*, the 10 G1 moves) finishes it with
// coords corner-perm 40320 / UD-edge-perm 40320 / slice-perm 24. For every
// phase-1 solution found we run phase 2 and keep the BEST total — the house
// baseline stops at the first solution, which is why it averages 21.8 moves.
//
// Everything is budgeted by node count, never by the wall clock, so two runs
// write identical bytes. No Date, no Math.random, no environment variation.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const FACES = 'URFDLB';
const MOVE_NAMES = ['U', 'U2', "U'", 'R', 'R2', "R'", 'F', 'F2', "F'", 'D', 'D2', "D'", 'L', 'L2', "L'", 'B', 'B2', "B'"];
// The 10 moves that stay inside G1: U/D quarter+half, R/L/F/B half only.
const P2_MOVES = [0, 1, 2, 9, 10, 11, 4, 13, 7, 16];

// ---- The six BASIC face turns (cube.mjs's Cube.moves, U R F D L B) ----
// cp/co index corners URF UFL ULB UBR DFR DLF DBL DRB (0..7);
// ep/eo index edges UR UF UL UB DR DF DL DB FR FL BL BR (0..11).
const BASIC_CP: number[][] = [
  [3, 0, 1, 2, 4, 5, 6, 7],
  [4, 1, 2, 0, 7, 5, 6, 3],
  [1, 5, 2, 3, 0, 4, 6, 7],
  [0, 1, 2, 3, 5, 6, 7, 4],
  [0, 2, 6, 3, 4, 1, 5, 7],
  [0, 1, 3, 7, 4, 5, 2, 6],
];
const BASIC_CO: number[][] = [
  [0, 0, 0, 0, 0, 0, 0, 0],
  [2, 0, 0, 1, 1, 0, 0, 2],
  [1, 2, 0, 0, 2, 1, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0],
  [0, 1, 2, 0, 0, 2, 1, 0],
  [0, 0, 1, 2, 0, 0, 2, 1],
];
const BASIC_EP: number[][] = [
  [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11],
  [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0],
  [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11],
  [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11],
  [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11],
  [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7],
];
const BASIC_EO: number[][] = [
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1],
];

// Compose two moves: apply a, then b. (c*f).cp[to] = c.cp[f.cp[to]] etc.
function composeMove(aCp: number[], aCo: number[], aEp: number[], aEo: number[], bCp: number[], bCo: number[], bEp: number[], bEo: number[]): number[][] {
  const cp = new Array<number>(8);
  const co = new Array<number>(8);
  const ep = new Array<number>(12);
  const eo = new Array<number>(12);
  for (let to = 0; to < 8; to++) {
    cp[to] = aCp[bCp[to]];
    co[to] = (aCo[bCp[to]] + bCo[to]) % 3;
  }
  for (let to = 0; to < 12; to++) {
    ep[to] = aEp[bEp[to]];
    eo[to] = (aEo[bEp[to]] + bEo[to]) % 2;
  }
  return [cp, co, ep, eo];
}

// The 18 moves: face f, power p (0 quarter, 1 half, 2 counter-quarter).
const MOVE_CP: number[][] = [];
const MOVE_CO: number[][] = [];
const MOVE_EP: number[][] = [];
const MOVE_EO: number[][] = [];
for (let f = 0; f < 6; f++) {
  let cur = [BASIC_CP[f].slice(), BASIC_CO[f].slice(), BASIC_EP[f].slice(), BASIC_EO[f].slice()];
  for (let p = 0; p < 3; p++) {
    MOVE_CP.push(cur[0]);
    MOVE_CO.push(cur[1]);
    MOVE_EP.push(cur[2]);
    MOVE_EO.push(cur[3]);
    cur = composeMove(cur[0], cur[1], cur[2], cur[3], BASIC_CP[f], BASIC_CO[f], BASIC_EP[f], BASIC_EO[f]);
  }
}

// Apply move m to cubie arrays in place (via scratch arrays).
const _cp = new Array<number>(8);
const _co = new Array<number>(8);
const _ep = new Array<number>(12);
const _eo = new Array<number>(12);
function applyMove(cp: number[], co: number[], ep: number[], eo: number[], m: number): void {
  const mCp = MOVE_CP[m];
  const mCo = MOVE_CO[m];
  const mEp = MOVE_EP[m];
  const mEo = MOVE_EO[m];
  for (let to = 0; to < 8; to++) {
    _cp[to] = cp[mCp[to]];
    _co[to] = (co[mCp[to]] + mCo[to]) % 3;
  }
  for (let to = 0; to < 12; to++) {
    _ep[to] = ep[mEp[to]];
    _eo[to] = (eo[mEp[to]] + mEo[to]) % 2;
  }
  for (let i = 0; i < 8; i++) { cp[i] = _cp[i]; co[i] = _co[i]; }
  for (let i = 0; i < 12; i++) { ep[i] = _ep[i]; eo[i] = _eo[i]; }
}

// ---- Combinatorics helpers ----
const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];
const POW3 = [1, 3, 9, 27, 81, 243, 729];
const CNK: number[][] = [];
for (let n = 0; n <= 12; n++) {
  CNK.push([]);
  for (let k = 0; k <= 4; k++) {
    if (k === 0) CNK[n][k] = 1;
    else if (n < k) CNK[n][k] = 0;
    else if (k === 1) CNK[n][k] = n;
    else CNK[n][k] = (CNK[n - 1][k - 1] + CNK[n - 1][k]);
  }
}
// Slice coord of the solved cube (slice edges in slots 8,9,10,11).
const SOLVED_SLICE = CNK[8][1] + CNK[9][2] + CNK[10][3] + CNK[11][4]; // 494

// ---- Coordinate encode / decode ----
// Twist: corner orientation, base 3 over the first 7 corners.
function encodeTwist(co: number[]): number {
  let t = 0;
  for (let i = 0; i < 7; i++) t += co[i] * POW3[6 - i];
  return t;
}
function decodeTwist(t: number, co: number[]): void {
  let s = 0;
  for (let i = 0; i < 7; i++) {
    co[i] = Math.floor(t / POW3[6 - i]) % 3;
    s += co[i];
  }
  co[7] = (3 - (s % 3)) % 3;
}
// Flip: edge orientation, base 2 over the first 11 edges.
function encodeFlip(eo: number[]): number {
  let f = 0;
  for (let i = 0; i < 11; i++) f += eo[i] * (1 << (10 - i));
  return f;
}
function decodeFlip(f: number, eo: number[]): void {
  let s = 0;
  for (let i = 0; i < 11; i++) {
    eo[i] = (f >> (10 - i)) & 1;
    s += eo[i];
  }
  eo[11] = s % 2;
}
// Slice: combination index of the 4 slice-edge (ep >= 8) positions.
function encodeSlice(ep: number[]): number {
  let a = -1;
  let idx = 0;
  let k = 1;
  for (let i = 0; i < 12; i++) {
    if (ep[i] >= 8) {
      idx += CNK[i][k];
      k++;
      a = i;
    }
  }
  void a;
  return idx;
}
function decodeSlice(idx: number, pos: number[]): void {
  let rem = idx;
  // largest d with C(d,4) <= rem, then C(c,3), C(b,2), a = rest.
  let d = 11;
  while (CNK[d][4] > rem) d--;
  rem -= CNK[d][4];
  let c = 10;
  while (CNK[c][3] > rem) c--;
  rem -= CNK[c][3];
  let b = 9;
  while (CNK[b][2] > rem) b--;
  rem -= CNK[b][2];
  pos[0] = rem;
  pos[1] = b;
  pos[2] = c;
  pos[3] = d;
}
// Permutation coords: factorial number system.
function encodePerm(arr: number[], n: number): number {
  let idx = 0;
  for (let i = 0; i < n; i++) {
    let c = 0;
    for (let j = i + 1; j < n; j++) if (arr[j] < arr[i]) c++;
    idx += c * FACT[n - 1 - i];
  }
  return idx;
}
function decodePerm(idx: number, n: number, arr: number[]): void {
  const avail: number[] = [];
  for (let i = 0; i < n; i++) avail.push(i);
  for (let i = 0; i < n; i++) {
    const f = FACT[n - 1 - i];
    const d = Math.floor(idx / f);
    idx %= f;
    arr[i] = avail[d];
    avail.splice(d, 1);
  }
}
function encodeCornerPerm(cp: number[]): number {
  return encodePerm(cp, 8);
}
// UD-edge perm: the 8 non-slice edges in slot order (slice slots skipped).
function encodeUDEdgePerm(ep: number[]): number {
  const arr = new Array<number>(8);
  let k = 0;
  for (let i = 0; i < 12; i++) if (ep[i] < 8) arr[k++] = ep[i];
  return encodePerm(arr, 8);
}
// Slice perm: the 4 slice edges in slots 8..11, minus 8.
function encodeSlicePerm(ep: number[]): number {
  const arr = new Array<number>(4);
  for (let i = 0; i < 4; i++) arr[i] = ep[8 + i] - 8;
  return encodePerm(arr, 4);
}

// ---- Facelet string -> cubie state (Kociemba order U,R,F,D,L,B) ----
// Facelet indices (0-based, face = 9*faceIndex + position 0..8, row-major).
const CORNER_FACELET: number[][] = [
  [8, 9, 20], [6, 18, 38], [0, 36, 47], [2, 45, 11],
  [29, 26, 15], [27, 44, 24], [33, 53, 42], [35, 17, 51],
];
const EDGE_FACELET: number[][] = [
  [5, 10], [7, 19], [3, 37], [1, 46],
  [32, 16], [28, 25], [30, 43], [34, 52],
  [23, 12], [21, 41], [50, 39], [48, 14],
];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

interface Cubie {
  cp: number[];
  co: number[];
  ep: number[];
  eo: number[];
}

function parseFacelets(s: string): Cubie | null {
  if (!/^[URFDLB]{54}$/.test(s)) return null;
  for (let i = 0; i < 6; i++) if (s[9 * i + 4] !== FACES[i]) return null;
  const c: Cubie = {
    cp: [0, 1, 2, 3, 4, 5, 6, 7],
    co: [0, 0, 0, 0, 0, 0, 0, 0],
    ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
    eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  };
  const seenC = new Set<number>();
  for (let i = 0; i < 8; i++) {
    let ori = 0;
    while (ori < 3 && s[CORNER_FACELET[i][ori]] !== 'U' && s[CORNER_FACELET[i][ori]] !== 'D') ori++;
    if (ori === 3) return null;
    const col1 = s[CORNER_FACELET[i][(ori + 1) % 3]];
    const col2 = s[CORNER_FACELET[i][(ori + 2) % 3]];
    const first = s[CORNER_FACELET[i][ori]];
    const j = CORNER_COLOR.findIndex((cc) => cc[0] === first && cc[1] === col1 && cc[2] === col2);
    if (j < 0 || seenC.has(j)) return null;
    seenC.add(j);
    c.cp[i] = j;
    c.co[i] = ori;
  }
  const seenE = new Set<number>();
  for (let i = 0; i < 12; i++) {
    const a = s[EDGE_FACELET[i][0]];
    const b = s[EDGE_FACELET[i][1]];
    let j = EDGE_COLOR.findIndex((ec) => ec[0] === a && ec[1] === b);
    let o = 0;
    if (j < 0) {
      j = EDGE_COLOR.findIndex((ec) => ec[0] === b && ec[1] === a);
      o = 1;
    }
    if (j < 0 || seenE.has(j)) return null;
    seenE.add(j);
    c.ep[i] = j;
    c.eo[i] = o;
  }
  return c;
}

// ---- Move tables (built at startup by decode -> apply move -> encode) ----
let twistMove: Int16Array;
let flipMove: Int16Array;
let sliceMove: Int16Array;
let cpMove: Int32Array; // perm coords run to 40319, past Int16's 32767
let epMove: Int32Array;
let spMove: Int16Array;

function buildMoveTables(): void {
  twistMove = new Int16Array(2187 * 18);
  flipMove = new Int16Array(2048 * 18);
  sliceMove = new Int16Array(495 * 18);
  cpMove = new Int32Array(40320 * 18);
  epMove = new Int32Array(40320 * 18);
  spMove = new Int16Array(24 * 18);
  const cp = [0, 1, 2, 3, 4, 5, 6, 7];
  const co = [0, 0, 0, 0, 0, 0, 0, 0];
  const ep = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
  const eo = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
  const pos = [0, 0, 0, 0];
  const perm = [0, 0, 0, 0, 0, 0, 0, 0];
  // Twist table.
  for (let t = 0; t < 2187; t++) {
    decodeTwist(t, co);
    for (let i = 0; i < 8; i++) cp[i] = i;
    for (let i = 0; i < 12; i++) { ep[i] = i; eo[i] = 0; }
    for (let m = 0; m < 18; m++) {
      const oc0 = co[0]; const oc1 = co[1]; const oc2 = co[2]; const oc3 = co[3];
      const oc4 = co[4]; const oc5 = co[5]; const oc6 = co[6]; const oc7 = co[7];
      applyMove(cp, co, ep, eo, m);
      twistMove[t * 18 + m] = encodeTwist(co);
      co[0] = oc0; co[1] = oc1; co[2] = oc2; co[3] = oc3;
      co[4] = oc4; co[5] = oc5; co[6] = oc6; co[7] = oc7;
    }
  }
  // Flip table.
  for (let f = 0; f < 2048; f++) {
    decodeFlip(f, eo);
    for (let i = 0; i < 8; i++) { cp[i] = i; co[i] = 0; }
    for (let i = 0; i < 12; i++) ep[i] = i;
    for (let m = 0; m < 18; m++) {
      const oe = eo.slice();
      applyMove(cp, co, ep, eo, m);
      flipMove[f * 18 + m] = encodeFlip(eo);
      for (let i = 0; i < 12; i++) eo[i] = oe[i];
    }
  }
  // Slice table: representative state has slice edges 8..11 in the decoded
  // positions (in increasing position order) and 0..7 elsewhere, in order.
  for (let s = 0; s < 495; s++) {
    decodeSlice(s, pos);
    for (let m = 0; m < 18; m++) {
      let si = 0;
      let ui = 0;
      for (let i = 0; i < 12; i++) {
        if (si < 4 && pos[si] === i) { ep[i] = 8 + si; si++; }
        else { ep[i] = ui; ui++; }
      }
      for (let i = 0; i < 8; i++) { cp[i] = i; co[i] = 0; }
      for (let i = 0; i < 12; i++) eo[i] = 0;
      applyMove(cp, co, ep, eo, m);
      sliceMove[s * 18 + m] = encodeSlice(ep);
    }
  }
  // Corner-perm table.
  for (let c = 0; c < 40320; c++) {
    decodePerm(c, 8, perm);
    for (let i = 0; i < 8; i++) { cp[i] = perm[i]; co[i] = 0; }
    for (let i = 0; i < 12; i++) { ep[i] = i; eo[i] = 0; }
    for (let m = 0; m < 18; m++) {
      const ocp = cp.slice();
      applyMove(cp, co, ep, eo, m);
      cpMove[c * 18 + m] = encodeCornerPerm(cp);
      for (let i = 0; i < 8; i++) cp[i] = ocp[i];
    }
  }
  // UD-edge-perm table: representative state has the 8 UD edges permuted in
  // the non-slice slots (in slot order) and slice edges fixed 8..11.
  for (let e = 0; e < 40320; e++) {
    decodePerm(e, 8, perm);
    for (let m = 0; m < 18; m++) {
      let k = 0;
      for (let i = 0; i < 12; i++) ep[i] = i < 8 ? perm[k++] : i;
      for (let i = 0; i < 8; i++) { cp[i] = i; co[i] = 0; }
      for (let i = 0; i < 12; i++) eo[i] = 0;
      applyMove(cp, co, ep, eo, m);
      epMove[e * 18 + m] = encodeUDEdgePerm(ep);
    }
  }
  // Slice-perm table: UD edges fixed, slice edges permuted in slots 8..11.
  for (let s = 0; s < 24; s++) {
    decodePerm(s, 4, perm);
    for (let m = 0; m < 18; m++) {
      for (let i = 0; i < 8; i++) ep[i] = i;
      for (let i = 0; i < 4; i++) ep[8 + i] = 8 + perm[i];
      for (let i = 0; i < 8; i++) { cp[i] = i; co[i] = 0; }
      for (let i = 0; i < 12; i++) eo[i] = 0;
      applyMove(cp, co, ep, eo, m);
      spMove[s * 18 + m] = encodeSlicePerm(ep);
    }
  }
}

// ---- Pruning tables (BFS over a combined coordinate space) ----
// BFS from startIdx over the given move list, on a two-coordinate product
// space: index = a*stride + b. Returns depths as Int8Array (-1 = unseen).
function buildPrune(size: number, startIdx: number, tableA: Int16Array | Int32Array, tableB: Int16Array | Int32Array, moves: number[], stride: number): Int8Array {
  const depth = new Int8Array(size);
  depth.fill(-1);
  const queue = new Int32Array(size);
  let head = 0;
  let tail = 0;
  depth[startIdx] = 0;
  queue[tail++] = startIdx;
  while (head < tail) {
    const idx = queue[head++];
    const d = depth[idx];
    const a = (idx / stride) | 0;
    const b = idx % stride;
    for (let k = 0; k < moves.length; k++) {
      const m = moves[k];
      const nidx = tableA[a * 18 + m] * stride + tableB[b * 18 + m];
      if (depth[nidx] < 0) {
        depth[nidx] = d + 1;
        queue[tail++] = nidx;
      }
    }
  }
  return depth;
}

let prunTF: Int8Array; // twist*2048+flip -> phase-1 depth (ignores slice)
let prunST: Int8Array; // slice*2187+twist -> phase-1 depth (ignores flip)
let prunCP: Int8Array; // cornerPerm*24+slicePerm -> phase-2 depth (ignores UD edges)
let prunEP: Int8Array; // udEdgePerm*24+slicePerm -> phase-2 depth (ignores corners)

function buildPruneTables(): void {
  const all18: number[] = [];
  for (let m = 0; m < 18; m++) all18.push(m);
  prunTF = buildPrune(2187 * 2048, 0, twistMove, flipMove, all18, 2048);
  prunST = buildPrune(495 * 2187, SOLVED_SLICE * 2187, sliceMove, twistMove, all18, 2187);
  prunCP = buildPrune(40320 * 24, 0, cpMove, spMove, P2_MOVES, 24);
  prunEP = buildPrune(40320 * 24, 0, epMove, spMove, P2_MOVES, 24);
}

// ---- Search ----
// Fixed node budgets per cube (deterministic: never the wall clock).
// Tuned so the whole 10-cube set grades well inside the 60s wall.
// The budget is per-cube (a solveCube closure variable), so one cube's
// fallback never changes another cube's budget.
const NODE_BUDGET = 20000000; // phase-1 + phase-2 nodes per cube
const P2_CALL_BUDGET = 1000000; // nodes one phase-2 call may spend
const P1_MAX_DEPTH = 12; // no phase-1 prefix longer than this is needed

function solveCube(facelets: string): string {
  const start = parseFacelets(facelets);
  if (start === null) return '';
  const tw0 = encodeTwist(start.co);
  const fl0 = encodeFlip(start.eo);
  const sl0 = encodeSlice(start.ep);
  if (tw0 === 0 && fl0 === 0 && sl0 === SOLVED_SLICE &&
      encodeCornerPerm(start.cp) === 0 && encodeUDEdgePerm(start.ep) === 0 && encodeSlicePerm(start.ep) === 0) {
    return '';
  }

  let best = 100;
  let bestPath: number[] = [];
  let nodes = 0;
  let budget = NODE_BUDGET;
  let aborted = false;
  const p1Path: number[] = [];
  const p2Path: number[] = [];
  let p2Cut = false;
  let p2Start = 0;

  // Phase-2 IDA* from a G1 state (coords cp/ep/sp), depth limit `limit`.
  // Fills p2Path on success. Returns true when a solution within limit is found.
  function p2DFS(cp: number, ep: number, sp: number, depth: number, limit: number, prevFace: number): boolean {
    nodes++;
    if (nodes > budget) { aborted = true; return false; }
    if (nodes - p2Start > P2_CALL_BUDGET) { p2Cut = true; return false; }
    const h = prunCP[cp * 24 + sp] > prunEP[ep * 24 + sp] ? prunCP[cp * 24 + sp] : prunEP[ep * 24 + sp];
    if (depth + h > limit) return false;
    if (cp === 0 && ep === 0 && sp === 0) return true;
    for (let k = 0; k < P2_MOVES.length; k++) {
      const m = P2_MOVES[k];
      const f = (m / 3) | 0;
      if (f === prevFace) continue;
      p2Path.push(m);
      if (p2DFS(cpMove[cp * 18 + m], epMove[ep * 18 + m], spMove[sp * 18 + m], depth + 1, limit, f)) return true;
      p2Path.pop();
      if (aborted || p2Cut) return false;
    }
    return false;
  }

  // Phase 2 from the G1 state reached by p1Path (length d1). Tries to beat
  // the current best total; updates best/bestPath on success.
  function tryPhase2(d1: number): void {
    if (d1 >= best) return;
    const cp = start.cp.slice();
    const co = start.co.slice();
    const ep = start.ep.slice();
    const eo = start.eo.slice();
    for (const m of p1Path) applyMove(cp, co, ep, eo, m);
    const cpC = encodeCornerPerm(cp);
    const epC = encodeUDEdgePerm(ep);
    const spC = encodeSlicePerm(ep);
    const h2 = prunCP[cpC * 24 + spC] > prunEP[epC * 24 + spC] ? prunCP[cpC * 24 + spC] : prunEP[epC * 24 + spC];
    const maxLimit = best - 1 - d1;
    if (d1 + h2 >= best || h2 > maxLimit) return;
    for (let lim = h2; lim <= maxLimit; lim++) {
      p2Path.length = 0;
      p2Cut = false;
      p2Start = nodes;
      if (p2DFS(cpC, epC, spC, 0, lim, -1)) {
        best = d1 + lim;
        bestPath = p1Path.concat(p2Path);
        return;
      }
      if (aborted || p2Cut) return;
    }
  }

  // Phase-1 IDA* enumerating G1 states at exactly maxDepth. A G1 node at a
  // shallower depth was already handled in an earlier iteration, so it is
  // skipped here (and never extended: a phase-1 prefix that passes through
  // G1 early is never part of a best two-phase solution).
  function p1DFS(tw: number, fl: number, sl: number, depth: number, maxDepth: number, prevFace: number): void {
    nodes++;
    if (nodes > budget) { aborted = true; return; }
    const hTF = prunTF[tw * 2048 + fl];
    const hST = prunST[sl * 2187 + tw];
    const h = hTF > hST ? hTF : hST;
    if (depth + h > maxDepth || depth + h >= best) return;
    if (tw === 0 && fl === 0 && sl === SOLVED_SLICE) {
      if (depth === maxDepth) tryPhase2(depth);
      return;
    }
    if (depth === maxDepth) return;
    for (let m = 0; m < 18; m++) {
      const f = (m / 3) | 0;
      if (f === prevFace) continue;
      p1Path.push(m);
      p1DFS(twistMove[tw * 18 + m], flipMove[fl * 18 + m], sliceMove[sl * 18 + m], depth + 1, maxDepth, f);
      p1Path.pop();
      if (aborted) return;
    }
  }

  const h0TF = prunTF[tw0 * 2048 + fl0];
  const h0ST = prunST[sl0 * 2187 + tw0];
  const h0 = h0TF > h0ST ? h0TF : h0ST;
  for (let L1 = h0; L1 <= P1_MAX_DEPTH && L1 < best && !aborted; L1++) {
    p1DFS(tw0, fl0, sl0, 0, L1, -1);
  }
  // Safety net: a valid solution must always be produced. If the budget ran
  // out before any was found, retry once with a much larger budget.
  if (best === 100) {
    budget = 30000000;
    aborted = false;
    nodes = 0;
    for (let L1 = h0; L1 <= P1_MAX_DEPTH && best === 100; L1++) {
      p1DFS(tw0, fl0, sl0, 0, L1, -1);
      if (aborted) break;
    }
  }
  if (best === 100) return '';
  return bestPath.map((m) => MOVE_NAMES[m]).join(' ');
}

// ---- Driver ----
const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

buildMoveTables();
buildPruneTables();
for (const id of readdirSync(I).sort()) {
  const facelets = readFileSync(join(I, id, 'cube.txt'), 'utf8').trim();
  const sol = solveCube(facelets);
  mkdirSync(join(O, id), { recursive: true });
  writeFileSync(join(O, id, 'solution.txt'), sol + '\n');
}
