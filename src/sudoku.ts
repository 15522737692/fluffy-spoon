// 数独核心纯函数：求解器、唯一解计数、题目生成、盘面校验
// 无状态、不读写 Database；复用 game.ts 的 mulberry32 保证同 seed 可复现。

import { mulberry32 } from './game.js';
import type { Difficulty } from './types.js';

// ---- 盘面表示 ----
// 长度 81 的 number[]，行优先（row-major），取值 0（空格）或 1–9。
// cell(r,c) = board[r*9+c]。

export type ConflictReason = 'ROW' | 'COLUMN' | 'BOX';

export type ValidateResult =
  | { valid: true }
  | { valid: false; reason: ConflictReason; position: number }
  | { valid: false; reason: 'NOT_FULL' };

export interface Puzzle {
  board: number[];
  solution: number[];
  clues: number;
  seed: number;
}

export interface ClueRange {
  min: number;
  max: number;
  target: number;
}

// 难度定义（对齐 requirement A1 / design 1.4）
export const CLUE_RANGES: Record<Difficulty, ClueRange> = {
  easy: { min: 40, max:45, target: 42 },
  medium: { min: 33, max: 39, target: 36 },
  hard: { min: 27, max: 32, target: 30 },
};

// ---- 基础工具 ----

function rowOf(i: number): number {
  return Math.floor(i / 9);
}

function colOf(i: number): number {
  return i % 9;
}

// 返回格 (r,c) 当前可填的候选数（升序 1..9）
function candidates(board: number[], r: number, c: number): number[] {
  const used = new Set<number>();
  for (let i = 0; i < 9; i++) {
    used.add(board[r * 9 + i]);
    used.add(board[i * 9 + c]);
  }
  const br = Math.floor(r / 3) * 3;
  const bc = Math.floor(c / 3) * 3;
  for (let i = br; i < br + 3; i++) {
    for (let j = bc; j < bc + 3; j++) {
      used.add(board[i * 9 + j]);
    }
  }
  const out: number[] = [];
  for (let n = 1; n <= 9; n++) {
    if (!used.has(n)) out.push(n);
  }
  return out;
}

// MRV 选格：返回空格中候选数最少的下标；-1 表示已填满
function nextCell(board: number[]): number {
  let best = -1;
  let bestCount = 10;
  for (let i = 0; i < 81; i++) {
    if (board[i] !== 0) continue;
    const count = candidates(board, rowOf(i), colOf(i)).length;
    if (count < bestCount) {
      best = i;
      bestCount = count;
      if (count === 0) break;
    }
  }
  return best;
}

// 候选排序器：入参为升序候选数组，返回实际尝试顺序
type CandidateOrder = (cells: number[]) => number[];

// 回溯搜索（确定性）：找到解返回 true；order 决定候选尝试顺序
function search(board: number[], order: CandidateOrder): boolean {
  const cell = nextCell(board);
  if (cell === -1) return true;
  const r = rowOf(cell);
  const c = colOf(cell);
  for (const n of order(candidates(board, r, c))) {
    board[cell] = n;
    if (search(board, order)) return true;
    board[cell] = 0;
  }
  return false;
}

function shuffle(arr: number[], rnd: () => number): number[] {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

// ---- 冲突检测（供 validate 与前端冲突高亮复用）----
// 行 → 列 → 宫的固定顺序扫描，返回首个重复及其位置。
export function findFirstConflict(board: number[]): { reason: ConflictReason; position: number } | null {
  // 行
  for (let r = 0; r < 9; r++) {
    const seen = new Map<number, number>();
    for (let c = 0; c < 9; c++) {
      const v = board[r * 9 + c];
      if (v === 0) continue;
      if (seen.has(v)) return { reason: 'ROW', position: r * 9 + c };
      seen.set(v, r * 9 + c);
    }
  }
  // 列
  for (let c = 0; c < 9; c++) {
    const seen = new Map<number, number>();
    for (let r = 0; r < 9; r++) {
      const v = board[r * 9 + c];
      if (v === 0) continue;
      if (seen.has(v)) return { reason: 'COLUMN', position: r * 9 + c };
      seen.set(v, r * 9 + c);
    }
  }
  // 宫
  for (let br = 0; br < 9; br += 3) {
    for (let bc = 0; bc < 9; bc += 3) {
      const seen = new Map<number, number>();
      for (let r = br; r < br + 3; r++) {
        for (let c = bc; c < bc + 3; c++) {
          const v = board[r * 9 + c];
          if (v === 0) continue;
          if (seen.has(v)) return { reason: 'BOX', position: r * 9 + c };
          seen.set(v, r * 9 + c);
        }
      }
    }
  }
  return null;
}

export function isComplete(board: number[]): boolean {
  return board.length === 81 && board.every((v) => v !== 0);
}

// ---- 求解器 ----

// 确定性回溯求解：MRV 选格 + 候选按固定升序尝试。无解或输入含冲突返回 null。
export function solve(board: number[]): number[] | null {
  if (board.length !== 81) return null;
  if (findFirstConflict(board)) return null;
  const b = board.slice();
  return search(b, (cells) => cells.slice()) ? b : null;
}

// 解数计数：达到 limit 即提前剪枝返回（用于唯一解判定，limit 通常为 2）。
export function countSolutions(board: number[], limit = 2): number {
  if (board.length !== 81) return 0;
  if (findFirstConflict(board)) return 0;
  const b = board.slice();
  let count = 0;

  function dfs(): void {
    if (count >= limit) return;
    const cell = nextCell(b);
    if (cell === -1) {
      count += 1;
      return;
    }
    const r = rowOf(cell);
    const c = colOf(cell);
    for (const n of candidates(b, r, c)) {
      b[cell] = n;
      dfs();
      b[cell] = 0;
      if (count >= limit) return;
    }
  }

  dfs();
  return count;
}

// 依据 seed 生成一个完整合法终盘（确定性、同 seed 可复现）。
// 复用 solve 的 MRV 选格，但候选顺序由 mulberry32(seed) 洗牌。
export function generateSolution(seed: number): number[] {
  const rnd = mulberry32(seed);
  const board = new Array<number>(81).fill(0);
  // 空盘必有解，search 必返回 true
  search(board, (cells) => shuffle(cells, rnd));
  return board;
}

// ---- 题目生成（减法式：完整解 → 逐格挖洞 → 唯一解校验）----
// 从完整解出发，按随机顺序逐格尝试移除；仅当移除后仍保持唯一解时才保留该移除，
// 直到 clues 降到目标值。逐格校验保证最终题目必为唯一解（AC-3）。

function digToTarget(solution: number[], target: number, rnd: () => number): { board: number[]; clues: number } {
  const board = solution.slice();
  const indices = Array.from({ length: 81 }, (_, i) => i);
  for (let i = indices.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [indices[i], indices[j]] = [indices[j], indices[i]];
  }

  let clues = 81;
  for (const i of indices) {
    if (clues <= target) break;
    const backup = board[i];
    board[i] = 0;
    if (countSolutions(board, 2) === 1) {
      clues -= 1;
    } else {
      board[i] = backup; // 移除会破坏唯一解，恢复
    }
  }
  return { board, clues };
}

const MAX_ATTEMPTS = 20;

export function generatePuzzle(difficulty: Difficulty, seed?: number): Puzzle {
  const baseSeed = seed ?? Math.floor(Math.random() * 0x7fffffff);
  const range = CLUE_RANGES[difficulty];

  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    // 每次尝试换一个新终盘与挖洞顺序；同 seed 复现性由 baseSeed 保证
    const solution = generateSolution((baseSeed + attempt * 7919) | 0);
    const rnd = mulberry32(((baseSeed + attempt * 104729) ^ 0x9e3779b9) | 0);
    const { board, clues } = digToTarget(solution, range.target, rnd);
    if (clues >= range.min && clues <= range.max) {
      return { board, solution, clues, seed: baseSeed };
    }
  }

  // 理论不可达：兜底返回完整解（81 clues，平凡唯一），保证接口始终返回合法且唯一解题目
  const fallback = generateSolution(baseSeed);
  return { board: fallback.slice(), solution: fallback, clues: 81, seed: baseSeed };
}

// ---- 盘面校验 ----
// 先查冲突（行/列/宫重复），再查未填满；全部通过为合法完整数独解。
export function validate(board: number[]): ValidateResult {
  const conflict = findFirstConflict(board);
  if (conflict) {
    return { valid: false, reason: conflict.reason, position: conflict.position };
  }
  if (!isComplete(board)) {
    return { valid: false, reason: 'NOT_FULL' };
  }
  return { valid: true };
}
