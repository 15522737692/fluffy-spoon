// 服务入口：记忆卡片（翻牌配对）后端，6 个 REST 端点 + 健康检查

import Fastify, { FastifyInstance } from 'fastify';
import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { InMemoryDatabase } from './db.js';
import {
  buildCards,
  PAIR_COUNTS,
  applyFlip,
  settleGame,
  durationMs,
} from './game.js';
import {
  assertBoard,
  assertCardId,
  assertDifficulty,
  assertGameId,
  assertPlayerId,
  parseLimit,
  parseSeed,
} from './validation.js';
import { generatePuzzle, validate } from './sudoku.js';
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

  // 数独：生成题目（无状态，不落库）
  app.post('/api/v1/sudoku/puzzles', async (req, reply) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    assertDifficulty(body.difficulty);
    const difficulty = body.difficulty as 'easy' | 'medium' | 'hard';
    const seed = parseSeed(body.seed) ?? Math.floor(Math.random() * 0x7fffffff);

    const puzzle = generatePuzzle(difficulty, seed);
    return reply.status(201).send({
      puzzleId: randomUUID(),
      difficulty,
      seed: puzzle.seed,
      clues: puzzle.clues,
      board: puzzle.board,
      solution: puzzle.solution,
    });
  });

  // 数独：校验完整盘面（是否为合法完整数独解）
  app.post('/api/v1/sudoku/validate', async (req, reply) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    assertBoard(body.board);

    const result = validate(body.board);
    return reply.send(result);
  });

  registerStatic(app);

  return app;
}

// 内置前端页面：根路径返回游戏页面，其余静态资源从 public/ 读取
// 编译后 dist/src/main.js 的目录为 dist/src/，public/ 与 dist/ 同级
const __dirname = dirname(fileURLToPath(import.meta.url));
function resolvePublicDir(): string {
  // 运行产物在 dist/src/，则 public 在 ../public（即 dist/public 不存在时回退到仓库根 public）
  const candidates = [
    join(__dirname, '..', 'public'),      // dist/src/.. = dist/，dist/public（构建时不会生成）
    join(__dirname, '..', '..', 'public'), // dist/src/../.. = 仓库根，public/
  ];
  for (const p of candidates) {
    if (existsSync(join(p, 'index.html'))) return p;
  }
  return candidates[0];
}
const PUBLIC_DIR = resolvePublicDir();
const INDEX_HTML = readFileSync(join(PUBLIC_DIR, 'index.html'), 'utf-8');

function registerStatic(app: FastifyInstance): void {
  // 根路径：前端页面（同源部署，前端以相对路径调用本服务 API）
  app.get('/', async (_req, reply) => {
    return reply.type('text/html; charset=utf-8').send(INDEX_HTML);
  });

  // 其余静态资源（如 /app.js、/style.css），带路径穿越防护
  app.get('/*', async (req, reply) => {
    const url = req.url.split('?')[0];
    const rel = url === '/' ? 'index.html' : url.replace(/^\/+/, '');
    const filePath = join(PUBLIC_DIR, rel);
    if (!filePath.startsWith(PUBLIC_DIR) || !existsSync(filePath)) {
      return reply.status(404).send({ error: 'NOT_FOUND', requestId: req.headers['x-request-id'] });
    }
    const mime = rel.endsWith('.html') ? 'text/html; charset=utf-8'
      : rel.endsWith('.css') ? 'text/css; charset=utf-8'
      : rel.endsWith('.js') ? 'text/javascript; charset=utf-8'
      : 'application/octet-stream';
    return reply.type(mime).send(readFileSync(filePath));
  });
}

// 直接运行时的启动入口
if (process.argv[1] && process.argv[1].endsWith('main.js')) {
  const port = Number(process.env.PORT ?? 3000);
  const app = buildApp();
  app.listen({ port, host: '0.0.0.0' }).then(() => {
    app.log.info(`memory-card backend listening on :${port}`);
  });
}
