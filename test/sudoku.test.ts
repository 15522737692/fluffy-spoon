// 数独集成测试与纯函数单测：覆盖 requirement AC-2 ~ AC-10

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildApp } from '../src/main.js';
import { InMemoryDatabase } from '../src/db.js';
import {
  CLUE_RANGES,
  countSolutions,
  findFirstConflict,
  generatePuzzle,
  generateSolution,
  isComplete,
  solve,
  validate,
} from '../src/sudoku.js';

async function makeApp() {
  const db = new InMemoryDatabase();
  const app = buildApp({ db, logger: false, disableRateLimit: true });
  await app.ready();
  return { db, app };
}

function postPuzzles(app: Awaited<ReturnType<typeof buildApp>>, payload: Record<string, unknown>) {
  return app.inject({
    method: 'POST',
    url: '/api/v1/sudoku/puzzles',
    payload,
  });
}

function postValidate(app: Awaited<ReturnType<typeof buildApp>>, payload: Record<string, unknown>) {
  return app.inject({
    method: 'POST',
    url: '/api/v1/sudoku/validate',
    payload,
  });
}

// 断言盘面为合法完整数独（每行/列/宫恰含 1–9 各一次）
function assertValidSolution(solution: number[]): void {
  assert.equal(solution.length, 81);
  const rows = Array.from({ length: 9 }, () => new Set<number>());
  const cols = Array.from({ length: 9 }, () => new Set<number>());
  const boxes = Array.from({ length: 9 }, () => new Set<number>());
  for (let i = 0; i < 81; i++) {
    const v = solution[i];
    assert.ok(v >= 1 && v <= 9, `cell ${i} out of range: ${v}`);
    const r = Math.floor(i / 9);
    const c = i % 9;
    const b = Math.floor(r / 3) * 3 + Math.floor(c / 3);
    rows[r].add(v);
    cols[c].add(v);
    boxes[b].add(v);
  }
  for (let k = 0; k < 9; k++) {
    assert.equal(rows[k].size, 9, `row ${k} not unique`);
    assert.equal(cols[k].size, 9, `col ${k} not unique`);
    assert.equal(boxes[k].size, 9, `box ${k} not unique`);
  }
}

// ---- 纯函数：求解器 / 唯一解计数基准 ----

test('solve 对已知唯一解题返回正确完整解', () => {
  // 一个已知完整解，挖掉若干格后应能唯一恢复
  const solution = [
    5, 3, 4, 6, 7, 8, 9, 1, 2,
    6, 7, 2, 1, 9, 5, 3, 4, 8,
    1, 9, 8, 3, 4, 2, 5, 6, 7,
    8, 5, 9, 7, 6, 1, 4, 2, 3,
    4, 2, 6, 8, 5, 3, 7, 9, 1,
    7, 1, 3, 9, 2, 4, 8, 5, 6,
    9, 6, 1, 5, 3, 7, 2, 8, 4,
    2, 8, 7, 4, 1, 9, 6, 3, 5,
    3, 4, 5, 2, 8, 6, 1, 7, 9,
  ];
  const board = solution.slice();
  for (const i of [0, 3, 5, 10, 20, 27, 33, 45, 51, 60, 72, 80]) {
    board[i] = 0;
  }
  assert.equal(countSolutions(board, 2), 1);
  assert.deepEqual(solve(board), solution);
});

test('countSolutions 正确区分唯一解 / 多解 / 无解', () => {
  const empty = new Array<number>(81).fill(0);
  // 空盘解数远大于 1，但 limit=2 时计数封顶为 2
  assert.equal(countSolutions(empty, 2), 2);

  // 唯一解样本
  const unique = [
    5, 3, 4, 6, 7, 8, 9, 1, 2,
    6, 7, 2, 1, 9, 5, 3, 4, 8,
    1, 9, 8, 3, 4, 2, 5, 6, 7,
    8, 5, 9, 7, 6, 1, 4, 2, 3,
    4, 2, 6, 8, 5, 3, 7, 9, 1,
    7, 1, 3, 9, 2, 4, 8, 5, 6,
    9, 6, 1, 5, 3, 7, 2, 8, 4,
    2, 8, 7, 4, 1, 9, 6, 3, 5,
    3, 4, 5, 2, 8, 6, 1, 7, 9,
  ];
  assert.equal(countSolutions(unique, 2), 1);

  // 无解：同行两个 5 冲突
  const conflict = unique.slice();
  conflict[1] = 5;
  assert.equal(countSolutions(conflict, 2), 0);
});

// ---- 纯函数：校验 ----

test('validate 对合法完整解返回 valid=true', () => {
  const solution = generateSolution(12345);
  assert.deepEqual(validate(solution), { valid: true });
});

test('validate 对含行/列/宫冲突的盘面返回对应 reason 与位置', () => {
  // 用显式构造的盘面精确控制冲突类型（行→列→宫固定扫描顺序）

  // 行冲突：index 0 与 1 同行（不同列、不同宫）
  const rowConflict = new Array<number>(81).fill(0);
  rowConflict[0] = 5;
  rowConflict[1] = 5;
  assert.deepEqual(validate(rowConflict), { valid: false, reason: 'ROW', position: 1 });

  // 列冲突：index 0 与 27 同列（不同行、不同宫）
  const colConflict = new Array<number>(81).fill(0);
  colConflict[0] = 5;
  colConflict[27] = 5;
  assert.deepEqual(validate(colConflict), { valid: false, reason: 'COLUMN', position: 27 });

  // 宫冲突：index 0 与 10 同宫（不同行、不同列）
  const boxConflict = new Array<number>(81).fill(0);
  boxConflict[0] = 5;
  boxConflict[10] = 5;
  assert.deepEqual(validate(boxConflict), { valid: false, reason: 'BOX', position: 10 });
});

test('validate 对含空格盘面返回 NOT_FULL', () => {
  const solution = generateSolution(2);
  const board = solution.slice();
  board[0] = 0;
  const r = validate(board);
  assert.equal(r.valid, false);
  if (!r.valid) assert.equal(r.reason, 'NOT_FULL');
});

// ---- 纯函数：题目生成 ----

test('generatePuzzle 三档难度生成合法、唯一解、clues 落区间', () => {
  for (const difficulty of ['easy', 'medium', 'hard'] as const) {
    for (let seed = 1; seed <= 20; seed++) {
      const p = generatePuzzle(difficulty, seed);
      assertValidSolution(p.solution);
      assert.equal(p.board.length, 81);
      // board 非 0 格与 solution 同位置一致
      for (let i = 0; i < 81; i++) {
        if (p.board[i] !== 0) assert.equal(p.board[i], p.solution[i]);
      }
      // clues 与实际非 0 格数一致
      const clues = p.board.filter((v) => v !== 0).length;
      assert.equal(p.clues, clues);
      assert.ok(p.clues >= CLUE_RANGES[difficulty].min, `${difficulty} clues ${p.clues} < min`);
      assert.ok(p.clues <= CLUE_RANGES[difficulty].max, `${difficulty} clues ${p.clues} > max`);
      // 唯一解
      assert.equal(countSolutions(p.board, 2), 1, `${difficulty} seed ${seed} not unique`);
    }
  }
});

test('generatePuzzle 相同 seed 结果可复现，不同 seed 结果不同', () => {
  const a = generatePuzzle('easy', 42);
  const b = generatePuzzle('easy', 42);
  const c = generatePuzzle('easy', 43);
  assert.deepEqual(a.board, b.board);
  assert.deepEqual(a.solution, b.solution);
  assert.notDeepEqual(a.board, c.board);
});

// ---- 端点：生成 ----

test('AC-2 POST /sudoku/puzzles 返回合法题目', async () => {
  const { app } = await makeApp();
  const res = await postPuzzles(app, { difficulty: 'easy', seed: 7 });
  assert.equal(res.statusCode, 201);
  const body = res.json();
  assert.ok(body.puzzleId);
  assert.equal(body.difficulty, 'easy');
  assert.equal(body.board.length, 81);
  assert.equal(body.solution.length, 81);
  assertValidSolution(body.solution);
  for (let i = 0; i < 81; i++) {
    if (body.board[i] !== 0) assert.equal(body.board[i], body.solution[i]);
  }
});

test('AC-4 POST /sudoku/puzzles 非法难度返回 400', async () => {
  const { app } = await makeApp();
  const res = await postPuzzles(app, { difficulty: 'impossible' });
  assert.equal(res.statusCode, 400);
  assert.equal(res.json().error, 'INVALID_DIFFICULTY');
});

test('AC-5 POST /sudoku/puzzles 相同 seed 可复现', async () => {
  const { app } = await makeApp();
  const a = await postPuzzles(app, { difficulty: 'medium', seed: 99 });
  const b = await postPuzzles(app, { difficulty: 'medium', seed: 99 });
  const c = await postPuzzles(app, { difficulty: 'medium', seed: 100 });
  assert.deepEqual(a.json().board, b.json().board);
  assert.deepEqual(a.json().solution, b.json().solution);
  assert.notDeepEqual(a.json().board, c.json().board);
});

test('AC-6 POST /sudoku/puzzles 三档 clues 落区间且互不重叠', async () => {
  const { app } = await makeApp();
  const ranges: Record<string, [number, number]> = {};
  for (const difficulty of ['easy', 'medium', 'hard'] as const) {
    let min = 81;
    let max = 0;
    for (let seed = 1; seed <= 10; seed++) {
      const res = await postPuzzles(app, { difficulty, seed });
      assert.equal(res.statusCode, 201);
      const clues = res.json().clues as number;
      min = Math.min(min, clues);
      max = Math.max(max, clues);
    }
    ranges[difficulty] = [min, max];
  }
  // 三档区间互不重叠、随难度递减
  assert.ok(ranges.easy[1] > ranges.medium[1]);
  assert.ok(ranges.medium[1] > ranges.hard[1]);
  assert.ok(ranges.easy[0] >= CLUE_RANGES.easy.min);
  assert.ok(ranges.hard[1] <= CLUE_RANGES.hard.max);
});

// ---- 端点：校验 ----

test('AC-7 POST /sudoku/validate 合法完整解返回 valid=true', async () => {
  const { app } = await makeApp();
  const solution = generateSolution(5);
  const res = await postValidate(app, { board: solution });
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.json(), { valid: true });
});

test('AC-8 POST /sudoku/validate 冲突盘面返回 reason 与位置', async () => {
  const { app } = await makeApp();
  const solution = generateSolution(6);
  const board = solution.slice();
  board[1] = board[0]; // 行冲突
  const res = await postValidate(app, { board });
  assert.equal(res.statusCode, 200);
  const body = res.json();
  assert.equal(body.valid, false);
  assert.equal(body.reason, 'ROW');
  assert.ok(typeof body.position === 'number');
});

test('AC-9 POST /sudoku/validate 未填满返回 NOT_FULL', async () => {
  const { app } = await makeApp();
  const solution = generateSolution(8);
  const board = solution.slice();
  board[40] = 0;
  const res = await postValidate(app, { board });
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.json(), { valid: false, reason: 'NOT_FULL' });
});

test('AC-10 POST /sudoku/validate 非法盘面返回 400 INVALID_BOARD', async () => {
  const { app } = await makeApp();
  // 非 81 长
  const short = await postValidate(app, { board: [1, 2, 3] });
  assert.equal(short.statusCode, 400);
  assert.equal(short.json().error, 'INVALID_BOARD');
  // 含 0–9 外值
  const bad = new Array<number>(81).fill(0);
  bad[0] = 10;
  const outOfRange = await postValidate(app, { board: bad });
  assert.equal(outOfRange.statusCode, 400);
  assert.equal(outOfRange.json().error, 'INVALID_BOARD');
  // 含非整数
  const nonInt = new Array<number>(81).fill(0);
  nonInt[0] = 1.5;
  const nonIntRes = await postValidate(app, { board: nonInt });
  assert.equal(nonIntRes.statusCode, 400);
});

// ---- 工具 ----

test('isComplete 正确判定盘面是否填满', () => {
  assert.equal(isComplete(generateSolution(3)), true);
  const board = generateSolution(4);
  board[0] = 0;
  assert.equal(isComplete(board), false);
});

test('findFirstConflict 返回 null 对无冲突盘面', () => {
  const solution = generateSolution(9);
  assert.equal(findFirstConflict(solution), null);
});
