// 输入校验

import { Difficulty, PAIR_COUNTS } from './game.js';

export function isDifficulty(value: unknown): value is Difficulty {
  return value === 'easy' || value === 'medium' || value === 'hard';
}

export function assertNonEmptyString(value: unknown, field: string): asserts value is string {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new Error(`INVALID_${field.toUpperCase()}`);
  }
}

export function assertPlayerId(value: unknown): asserts value is string {
  assertNonEmptyString(value, 'player_id');
  if (value.length > 64) {
    throw new Error('INVALID_PLAYER_ID');
  }
}

export function assertDifficulty(value: unknown): asserts value is Difficulty {
  if (!isDifficulty(value)) {
    throw new Error('INVALID_DIFFICULTY');
  }
}

export function assertGameId(value: unknown): asserts value is string {
  assertNonEmptyString(value, 'game_id');
  if (value.length > 64) {
    throw new Error('INVALID_GAME_ID');
  }
}

export function assertCardId(value: unknown): asserts value is string {
  assertNonEmptyString(value, 'card_id');
}

// 数独盘面：长度 81 的数组，每项为 0–9 的整数
export function assertBoard(value: unknown): asserts value is number[] {
  if (!Array.isArray(value) || value.length !== 81) {
    throw new Error('INVALID_BOARD');
  }
  for (const cell of value) {
    if (typeof cell !== 'number' || !Number.isInteger(cell) || cell < 0 || cell > 9) {
      throw new Error('INVALID_BOARD');
    }
  }
}

// 排行榜条数上限（设计约定）
export const LEADERBOARD_LIMIT_MAX = 50;
export const LEADERBOARD_LIMIT_DEFAULT = 10;

export function parseLimit(value: unknown): number {
  if (value === undefined || value === null || value === '') {
    return LEADERBOARD_LIMIT_DEFAULT;
  }
  const n = Number(value);
  if (!Number.isInteger(n) || n < 1 || n > LEADERBOARD_LIMIT_MAX) {
    throw new Error('INVALID_LIMIT');
  }
  return n;
}

// seed 解析：可缺省；非法时抛错
export function parseSeed(value: unknown): number | undefined {
  if (value === undefined || value === null || value === '') {
    return undefined;
  }
  const n = Number(value);
  if (!Number.isInteger(n) || n < 0) {
    throw new Error('INVALID_SEED');
  }
  return n;
}

export { PAIR_COUNTS };
