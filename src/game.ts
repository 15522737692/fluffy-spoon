// 游戏核心纯函数：难度配置、洗牌、翻牌状态机、分数

import { Card, Difficulty, Game, Score } from './types.js';

export type { Difficulty } from './types.js';

// 各难度对应的配对数（6/8/12 对，即 12/16/24 张卡）
export const PAIR_COUNTS: Record<Difficulty, number> = {
  easy: 6,
  medium: 8,
  hard: 12,
};

// 伪随机数发生器（mulberry32），seed 固定时洗牌结果可复现
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// 依据 seed 生成洗牌后的卡组（Fisher-Yates）
export function buildCards(
  pairCount: number,
  seed: number,
  makeId: (value: string, index: number) => string,
): Card[] {
  const values: string[] = [];
  for (let i = 0; i < pairCount; i++) {
    values.push(`v${i}`, `v${i}`);
  }

  const rnd = mulberry32(seed);
  for (let i = values.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [values[i], values[j]] = [values[j], values[i]];
  }

  return values.map((value, index) => ({
    id: makeId(value, index),
    value,
    faceUp: false,
    matched: false,
  }));
}

export interface FlipOutcome {
  matched: boolean;
  completed: boolean;
}

// 翻牌状态机（就地更新传入的 game，非纯函数）：
// - 无已翻开卡 → 翻开当前卡，等待第二张
// - 已有一张翻开卡且当前卡不是同一张 → 配对判定，步数 +1
// - 翻同一张卡 → 视为无效操作，状态不变
export function applyFlip(game: Game, cardId: string): FlipOutcome {
  const card = game.cards.find((c) => c.id === cardId);
  if (!card) {
    throw new Error('CARD_NOT_FOUND');
  }
  if (card.matched) {
    throw new Error('CARD_ALREADY_MATCHED');
  }

  const flipped = game.flippedCardId ? game.cards.find((c) => c.id === game.flippedCardId) : undefined;

  if (!flipped) {
    // 第一次翻牌
    card.faceUp = true;
    game.flippedCardId = card.id;
    return { matched: false, completed: false };
  }

  if (flipped.id === card.id) {
    // 翻同一张卡：无效操作
    return { matched: false, completed: false };
  }

  // 第二次翻牌：配对判定
  game.moves += 1;
  card.faceUp = true;
  const matched = flipped.value === card.value;
  if (matched) {
    flipped.matched = true;
    card.matched = true;
    flipped.faceUp = true;
    card.faceUp = true;
    game.flippedCardId = null;
  } else {
    // 不匹配：两张卡均翻回
    flipped.faceUp = false;
    card.faceUp = false;
    game.flippedCardId = null;
  }

  const completed = game.cards.every((c) => c.matched);
  if (completed) {
    game.status = 'completed';
    game.endTime = Date.now();
  }

  return { matched, completed };
}

// 结算：生成成绩（步数、用时毫秒）
export function settleGame(game: Game, completedAt: number): Score {
  if (game.status !== 'completed') {
    throw new Error('GAME_NOT_COMPLETED');
  }
  return {
    gameId: game.id,
    playerId: game.playerId,
    difficulty: game.difficulty,
    moves: game.moves,
    durationMs: completedAt - game.startTime,
    completedAt,
  };
}

export function durationMs(game: Game): number {
  const end = game.endTime ?? Date.now();
  return end - game.startTime;
}
