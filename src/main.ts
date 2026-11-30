// 服务入口：记忆卡片（翻牌配对）后端，6 个 REST 端点 + 健康检查

import Fastify, { FastifyInstance } from 'fastify';
import { randomUUID } from 'node:crypto';
import { InMemoryDatabase } from './db.js';
import {
  buildCards,
  PAIR_COUNTS,
  applyFlip,
  settleGame,
  durationMs,
} from './game.js';
import {
  assertCardId,
  assertDifficulty,
  assertGameId,
  assertPlayerId,
  parseLimit,
  parseSeed,
} from './validation.js';
import { requestIdHook, setErrorHandler, rateLimit } from './middleware.js';
import { Card, Database } from './types.js';

export interface AppOptions {
  db?: Database;
  logger?: boolean;
  disableRateLimit?: boolean;
}

// 对外可见卡：已翻开或已匹配的卡才暴露 value（否则 value=null，防作弊泄露配对身份）
function toPublicCard(c: Card): { id: string; value: string | null; faceUp: boolean; matched: boolean } {
  return {
    id: c.id,
    value: c.faceUp || c.matched ? c.value : null,
    faceUp: c.faceUp,
    matched: c.matched,
  };
}

export function buildApp(options: AppOptions = {}): FastifyInstance {
  const db = options.db ?? new InMemoryDatabase();
  const app = Fastify({ logger: options.logger ?? true });

  app.addHook('onRequest', requestIdHook);
  if (!options.disableRateLimit) {
    app.addHook('onRequest', rateLimit);
  }
  setErrorHandler(app);

  // 健康检查
  app.get('/healthz', async () => ({ status: 'ok', time: Date.now() }));

  // 创建牌局
  app.post('/api/v1/games', async (req, reply) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    assertPlayerId(body.playerId);
    assertDifficulty(body.difficulty);

    const difficulty = body.difficulty as 'easy' | 'medium' | 'hard';
    const pairCount = PAIR_COUNTS[difficulty];
    const seed = parseSeed(body.seed) ?? Math.floor(Math.random() * 0x7fffffff);
    const gameId = randomUUID();
    const now = Date.now();

    const cards = buildCards(pairCount, seed, (value, index) => `${gameId}:${value}:${index}`);

    const game = {
      id: gameId,
      playerId: body.playerId,
      difficulty,
      cards,
      flippedCardId: null,
      moves: 0,
      startTime: now,
      endTime: null,
      status: 'in_progress' as const,
    };
    db.createGame(game);

    return reply.status(201).send({
      gameId,
      difficulty,
      pairCount,
      cards: cards.map(toPublicCard),
      moves: 0,
      status: 'in_progress',
      seed,
    });
  });

  // 翻牌
  app.post('/api/v1/games/:gameId/flip', async (req, reply) => {
    const { gameId } = req.params as { gameId: string };
    assertGameId(gameId);
    const body = (req.body ?? {}) as Record<string, unknown>;
    assertCardId(body.cardId);

    const game = db.getGame(gameId);
    if (!game) {
      return reply.status(404).send({ error: 'GAME_NOT_FOUND', requestId: req.headers['x-request-id'] });
    }
    if (game.status === 'completed') {
      return reply.status(400).send({ error: 'GAME_ALREADY_COMPLETED', requestId: req.headers['x-request-id'] });
    }

    // 越权卡校验（AC-7）：卡必须属于本局
    if (!game.cards.some((c) => c.id === body.cardId)) {
      return reply.status(400).send({ error: 'CARD_NOT_IN_GAME', requestId: req.headers['x-request-id'] });
    }

    const outcome = applyFlip(game, body.cardId as string);
    db.saveGame(game);

    return reply.send({
      matched: outcome.matched,
      gameCompleted: outcome.completed,
      moves: game.moves,
      status: game.status,
      flippedCardId: game.flippedCardId,
      cards: game.cards.map(toPublicCard),
    });
  });

  // 状态查询
  app.get('/api/v1/games/:gameId', async (req, reply) => {
    const { gameId } = req.params as { gameId: string };
    assertGameId(gameId);

    const game = db.getGame(gameId);
    if (!game) {
      return reply.status(404).send({ error: 'GAME_NOT_FOUND', requestId: req.headers['x-request-id'] });
    }
    return reply.send({
      gameId: game.id,
      playerId: game.playerId,
      difficulty: game.difficulty,
      moves: game.moves,
      status: game.status,
      flippedCardId: game.flippedCardId,
      startedAt: game.startTime,
      completedAt: game.endTime,
      durationMs: durationMs(game),
      cards: game.cards.map(toPublicCard),
    });
  });

  // 结算
  app.post('/api/v1/games/:gameId/complete', async (req, reply) => {
    const { gameId } = req.params as { gameId: string };
    assertGameId(gameId);

    const game = db.getGame(gameId);
    if (!game) {
      return reply.status(404).send({ error: 'GAME_NOT_FOUND', requestId: req.headers['x-request-id'] });
    }
    if (game.status !== 'completed') {
      return reply.status(400).send({ error: 'GAME_NOT_COMPLETED', requestId: req.headers['x-request-id'] });
    }

    // 幂等：同一牌局重复结算返回既有成绩，不重复入榜（对齐设计 game_id 唯一约束语义）
    const existing = db.getScore(gameId);
    if (existing) {
      return reply.send({
        gameId: existing.gameId,
        playerId: existing.playerId,
        difficulty: existing.difficulty,
        moves: existing.moves,
        durationMs: existing.durationMs,
        completedAt: existing.completedAt,
      });
    }

    const score = settleGame(game, game.endTime ?? Date.now());
    db.addScore(score);

    return reply.send({
      gameId: score.gameId,
      playerId: score.playerId,
      difficulty: score.difficulty,
      moves: score.moves,
      durationMs: score.durationMs,
      completedAt: score.completedAt,
    });
  });

  // 排行榜
  app.get('/api/v1/leaderboard', async (req, reply) => {
    const query = (req.query ?? {}) as Record<string, unknown>;
    assertDifficulty(query.difficulty);
    const limit = parseLimit(query.limit);

    const entries = db.getLeaderboard(query.difficulty, limit);
    return reply.send({ difficulty: query.difficulty, entries });
  });

  return app;
}

// 直接运行时的启动入口
if (process.argv[1] && process.argv[1].endsWith('main.js')) {
  const port = Number(process.env.PORT ?? 3000);
  const app = buildApp();
  app.listen({ port, host: '0.0.0.0' }).then(() => {
    app.log.info(`memory-card backend listening on :${port}`);
  });
}
