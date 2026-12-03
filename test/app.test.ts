// 集成测试：覆盖需求 AC-1 ~ AC-14

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildApp } from '../src/main.js';
import { InMemoryDatabase } from '../src/db.js';
import { buildCards } from '../src/game.js';

interface AppHandle {
  db: InMemoryDatabase;
  app: Awaited<ReturnType<typeof buildApp>>;
}

async function makeApp(options: { disableRateLimit?: boolean } = {}): Promise<AppHandle> {
  const db = new InMemoryDatabase();
  const app = buildApp({ db, logger: false, disableRateLimit: options.disableRateLimit ?? true });
  await app.ready();
  return { db, app };
}

// 附带 remoteAddress 的轻量注入：使 req.ip 可解析（用于覆盖默认配置下限流路径）
async function makeAppWithRateLimit(): Promise<AppHandle> {
  const db = new InMemoryDatabase();
  const app = buildApp({ db, logger: false, disableRateLimit: false });
  await app.ready();
  return { db, app };
}

interface CardDTO {
  id: string;
  value: string;
  faceUp: boolean;
  matched: boolean;
}

interface CreateGameBody {
  gameId: string;
  difficulty: string;
  pairCount: number;
  cards: CardDTO[];
  moves: number;
  status: string;
  seed: number;
}

async function createGame(app: AppHandle['app'], overrides: Record<string, unknown> = {}) {
  const res = await app.inject({
    method: 'POST',
    url: '/api/v1/games',
    payload: { playerId: 'p1', difficulty: 'easy', seed: 1, ...overrides },
  });
  return res;
}

function flipCard(app: AppHandle['app'], gameId: string, cardId: string) {
  return app.inject({
    method: 'POST',
    url: `/api/v1/games/${gameId}/flip`,
    payload: { cardId },
  });
}

// 建局响应不再返回未翻开的 value，测试侧用 seed 确定性重放牌面来还原配对关系
// （buildCards 以 seed 洗牌，故用相同 seed 生成的卡组与后端牌面顺序一致）
function valueMap(body: CreateGameBody): Map<string, string[]> {
  const cards = buildCards(body.pairCount, body.seed, (v, i) => `${body.gameId}:${v}:${i}`);
  const map = new Map<string, string[]>();
  for (const c of cards) {
    const list = map.get(c.value) ?? [];
    list.push(c.id);
    map.set(c.value, list);
  }
  return map;
}

// 状态查询返回的卡数组（value 已翻开的才非 null）
interface StateDTO {
  cards: CardDTO[];
  status: string;
  moves: number;
  flippedCardId: string | null;
}

async function getState(app: AppHandle['app'], gameId: string): Promise<StateDTO> {
  const res = await app.inject({ method: 'GET', url: `/api/v1/games/${gameId}` });
  assert.equal(res.statusCode, 200);
  return res.json() as StateDTO;
}

test('AC-1 健康检查返回 200', async () => {
  const { app } = await makeApp();
  const res = await app.inject({ method: 'GET', url: '/healthz' });
  assert.equal(res.statusCode, 200);
  assert.equal(res.json().status, 'ok');
});

test('AC-2 创建牌局返回合法卡组', async () => {
  const { app } = await makeApp();
  const res = await createGame(app, { difficulty: 'easy' });
  assert.equal(res.statusCode, 201);
  const body = res.json() as CreateGameBody;
  assert.ok(body.gameId);
  assert.equal(body.difficulty, 'easy');
  assert.equal(body.pairCount, 6);
  assert.equal(body.cards.length, 12);
  // 建局响应不应泄露未翻开卡的 value（防作弊）
  assert.ok(body.cards.every((c) => c.value === null));
  assert.ok(body.cards.every((c) => c.faceUp === false && c.matched === false));
  // 卡 id 全局唯一
  assert.equal(new Set(body.cards.map((c) => c.id)).size, 12);
});

test('AC-2 中/难档位卡数正确', async () => {
  const { app } = await makeApp();
  const m = await createGame(app, { difficulty: 'medium' });
  assert.equal((m.json() as CreateGameBody).cards.length, 16);
  const h = await createGame(app, { difficulty: 'hard' });
  assert.equal((h.json() as CreateGameBody).cards.length, 24);
});

test('AC-2 非法难度被拒绝', async () => {
  const { app } = await makeApp();
  const res = await createGame(app, { difficulty: 'impossible' });
  assert.equal(res.statusCode, 400);
  assert.ok(res.json().error.startsWith('INVALID_'));
});

test('AC-2 相同 seed 生成相同牌面（value 序列可复现）', () => {
  // 建局响应不再暴露未翻开卡的 value，seed 复现性在核心纯函数层直接验证
  const a = buildCards(6, 42, (v, i) => `${v}-${i}`);
  const b = buildCards(6, 42, (v, i) => `${v}-${i}`);
  const c = buildCards(6, 43, (v, i) => `${v}-${i}`);
  assert.deepEqual(a.map((x) => x.value), b.map((x) => x.value));
  assert.notDeepEqual(a.map((x) => x.value), c.map((x) => x.value));
});

test('AC-3 首次翻牌翻开卡片', async () => {
  const { app } = await makeApp();
  const g = await createGame(app);
  const body = g.json() as CreateGameBody;
  const first = body.cards[0];
  const res = await flipCard(app, body.gameId, first.id);
  assert.equal(res.statusCode, 200);
  assert.equal(res.json().matched, false);
  assert.equal(res.json().flippedCardId, first.id);
  const flipped = (res.json().cards as CardDTO[]).find((c) => c.id === first.id);
  assert.equal(flipped?.faceUp, true);
});

test('AC-4 翻两张相同卡配对成功', async () => {
  const { app } = await makeApp();
  const g = await createGame(app);
  const body = g.json() as CreateGameBody;
  const ids = valueMap(body).get('v0')!;
  await flipCard(app, body.gameId, ids[0]);
  const res = await flipCard(app, body.gameId, ids[1]);
  assert.equal(res.statusCode, 200);
  assert.equal(res.json().matched, true);
  assert.equal(res.json().moves, 1);
  const matched = (res.json().cards as CardDTO[]).filter((c) => ids.includes(c.id));
  assert.ok(matched.every((c) => c.matched === true));
});

test('AC-5 翻两张不同卡均翻回', async () => {
  const { app } = await makeApp();
  const g = await createGame(app);
  const body = g.json() as CreateGameBody;
  const a = valueMap(body).get('v0')!;
  const b = valueMap(body).get('v1')!;
  await flipCard(app, body.gameId, a[0]);
  const res = await flipCard(app, body.gameId, b[0]);
  assert.equal(res.json().matched, false);
  assert.equal(res.json().moves, 1);
  const involved = (res.json().cards as CardDTO[]).filter((c) => c.id === a[0] || c.id === b[0]);
  assert.ok(involved.every((c) => c.faceUp === false));
  assert.equal(res.json().flippedCardId, null);
});

test('AC-6 翻同一张卡为无效操作', async () => {
  const { app } = await makeApp();
  const g = await createGame(app);
  const body = g.json() as CreateGameBody;
  const first = body.cards[0];
  await flipCard(app, body.gameId, first.id);
  const res = await flipCard(app, body.gameId, first.id);
  assert.equal(res.statusCode, 200);
  assert.equal(res.json().moves, 0);
  assert.equal(res.json().flippedCardId, first.id);
});

test('AC-7 翻不属于本局的卡被拒绝', async () => {
  const { app } = await makeApp();
  const g = await createGame(app);
  const res = await flipCard(app, g.json().gameId, 'other-game:card');
  assert.equal(res.statusCode, 400);
  assert.equal(res.json().error, 'CARD_NOT_IN_GAME');
});

// 辅助：完整走完一局 easy（6 对），返回最终状态
async function playThrough(app: AppHandle['app'], body: CreateGameBody) {
  for (let i = 0; i < 6; i++) {
    const ids = valueMap(body).get(`v${i}`)!;
    const r1 = await flipCard(app, body.gameId, ids[0]);
    assert.equal(r1.json().matched, false, `first flip v${i} should not match`);
    const r2 = await flipCard(app, body.gameId, ids[1]);
    assert.equal(r2.json().matched, true, `second flip v${i} should match`);
  }
  return app.inject({ method: 'GET', url: `/api/v1/games/${body.gameId}` });
}

test('AC-8 全部配对完成后游戏结束', async () => {
  const { app } = await makeApp();
  const g = await createGame(app, { difficulty: 'easy' });
  const body = g.json() as CreateGameBody;
  const state = await playThrough(app, body);
  assert.equal(state.json().status, 'completed');
  assert.ok(state.json().completedAt);
  assert.ok(state.json().moves >= 6);
});

test('AC-9 完成后翻牌被拒绝', async () => {
  const { app } = await makeApp();
  const g = await createGame(app, { difficulty: 'easy' });
  const body = g.json() as CreateGameBody;
  await playThrough(app, body);
  const ids = valueMap(body).get('v0')!;
  const res = await flipCard(app, body.gameId, ids[0]);
  assert.equal(res.statusCode, 400);
  assert.equal(res.json().error, 'GAME_ALREADY_COMPLETED');
});

test('AC-10 结算返回成绩（步数/用时）', async () => {
  const { app } = await makeApp();
  const g = await createGame(app, { difficulty: 'easy' });
  const body = g.json() as CreateGameBody;
  await playThrough(app, body);
  const res = await app.inject({ method: 'POST', url: `/api/v1/games/${body.gameId}/complete` });
  assert.equal(res.statusCode, 200);
  const score = res.json();
  assert.equal(score.gameId, body.gameId);
  assert.equal(score.difficulty, 'easy');
  assert.equal(score.moves, 6);
  assert.ok(score.durationMs >= 0);
});

test('AC-11 未完成结算被拒绝', async () => {
  const { app } = await makeApp();
  const g = await createGame(app);
  const res = await app.inject({ method: 'POST', url: `/api/v1/games/${g.json().gameId}/complete` });
  assert.equal(res.statusCode, 400);
  assert.equal(res.json().error, 'GAME_NOT_COMPLETED');
});

test('AC-12 排行榜按步数升序', async () => {
  const { db, app } = await makeApp();
  const now = Date.now();
  db.addScore({ gameId: 'g1', playerId: 'fast', difficulty: 'easy', moves: 8, durationMs: 5000, completedAt: now });
  db.addScore({ gameId: 'g2', playerId: 'slow', difficulty: 'easy', moves: 12, durationMs: 3000, completedAt: now });
  const res = await app.inject({ method: 'GET', url: '/api/v1/leaderboard?difficulty=easy' });
  assert.equal(res.statusCode, 200);
  const entries = res.json().entries;
  assert.equal(entries[0].playerId, 'fast');
  assert.equal(entries[0].rank, 1);
  assert.equal(entries[1].playerId, 'slow');
});

test('AC-12 步数相同时按用时升序', async () => {
  const { db, app } = await makeApp();
  const now = Date.now();
  db.addScore({ gameId: 'g1', playerId: 'quick', difficulty: 'easy', moves: 8, durationMs: 2000, completedAt: now });
  db.addScore({ gameId: 'g2', playerId: 'leisurely', difficulty: 'easy', moves: 8, durationMs: 9000, completedAt: now });
  const res = await app.inject({ method: 'GET', url: '/api/v1/leaderboard?difficulty=easy' });
  const entries = res.json().entries;
  assert.equal(entries[0].playerId, 'quick');
  assert.equal(entries[1].playerId, 'leisurely');
});

test('AC-13 排行榜 limit 生效且非法值被拒', async () => {
  const { db, app } = await makeApp();
  const now = Date.now();
  for (let i = 0; i < 5; i++) {
    db.addScore({ gameId: `g${i}`, playerId: `p${i}`, difficulty: 'easy', moves: i + 1, durationMs: 1000, completedAt: now + i });
  }
  const res = await app.inject({ method: 'GET', url: '/api/v1/leaderboard?difficulty=easy&limit=3' });
  assert.equal(res.json().entries.length, 3);
  const bad = await app.inject({ method: 'GET', url: '/api/v1/leaderboard?difficulty=easy&limit=999' });
  assert.equal(bad.statusCode, 400);
});

test('AC-14 不存在的牌局查询返回 404', async () => {
  const { app } = await makeApp();
  const res = await app.inject({ method: 'GET', url: '/api/v1/games/does-not-exist' });
  assert.equal(res.statusCode, 404);
  assert.equal(res.json().error, 'GAME_NOT_FOUND');
});

test('错误响应携带 requestId', async () => {
  const { app } = await makeApp();
  const res = await createGame(app, { difficulty: 'bad' });
  assert.ok(res.json().requestId);
});

test('buildCards 生成 12 张且两两配对', () => {
  const cards = buildCards(6, 1, (v, i) => `${v}-${i}`);
  assert.equal(cards.length, 12);
  const counts = new Map<string, number>();
  for (const c of cards) counts.set(c.value, (counts.get(c.value) ?? 0) + 1);
  for (const [, n] of counts) assert.equal(n, 2);
});

// ---- 返工新增测试：默认配置（限流开启）、幂等结算、value 防泄露 ----

test('回归-1 默认配置（限流开启）下 healthz 返回 200', async () => {
  const { app } = await makeAppWithRateLimit();
  const res = await app.inject({ method: 'GET', url: '/healthz' });
  assert.equal(res.statusCode, 200);
  assert.equal(res.json().status, 'ok');
});

test('回归-2 超过限流阈值返回 429 且服务仍存活', async () => {
  const { app } = await makeAppWithRateLimit();
  const ip = '198.51.100.7';
  let limited: number | undefined;
  // 首次请求建立窗口；超过 MAX_PER_WINDOW(120) 后应返回 429
  for (let i = 0; i < 130; i++) {
    const res = await app.inject({ method: 'GET', url: '/healthz', remoteAddress: ip });
    if (res.statusCode === 429) {
      limited = res.statusCode;
      break;
    }
    assert.equal(res.statusCode, 200);
  }
  assert.equal(limited, 429);
  // 服务未崩溃：换一个 IP 仍可正常服务
  const ok = await app.inject({ method: 'GET', url: '/healthz', remoteAddress: '203.0.113.9' });
  assert.equal(ok.statusCode, 200);
});

test('回归-3 重复结算不重复入榜（/complete 幂等）', async () => {
  const { app } = await makeApp();
  const g = await createGame(app, { difficulty: 'easy' });
  const body = g.json() as CreateGameBody;
  await playThrough(app, body);

  const first = await app.inject({ method: 'POST', url: `/api/v1/games/${body.gameId}/complete` });
  const second = await app.inject({ method: 'POST', url: `/api/v1/games/${body.gameId}/complete` });
  assert.equal(first.statusCode, 200);
  assert.equal(second.statusCode, 200);
  assert.deepEqual(first.json(), second.json());

  const lb = await app.inject({ method: 'GET', url: '/api/v1/leaderboard?difficulty=easy' });
  const entries = lb.json().entries as Array<{ gameId?: string; playerId: string }>;
  assert.equal(entries.length, 1);
  assert.equal(entries[0].playerId, 'p1');
});

test('回归-4 建局响应不泄露未翻开卡的 value', async () => {
  const { app } = await makeApp();
  const g = await createGame(app, { difficulty: 'easy' });
  const body = g.json() as CreateGameBody;
  assert.ok(body.cards.every((c) => c.value === null));
});

test('回归-5 状态查询只对已翻开/已匹配的卡暴露 value', async () => {
  const { app } = await makeApp();
  const g = await createGame(app, { difficulty: 'easy' });
  const body = g.json() as CreateGameBody;
  const first = body.cards[0];

  // 初始：全部 value 为 null
  const s0 = await getState(app, body.gameId);
  assert.ok(s0.cards.every((c) => c.value === null));

  // 翻开一张后：仅该卡 value 非 null，且与 seed 重放的真实配对值一致
  const expectedValue = buildCards(body.pairCount, body.seed, (v, i) => `${body.gameId}:${v}:${i}`)
    .find((c) => c.id === first.id)?.value;
  assert.ok(expectedValue);
  await flipCard(app, body.gameId, first.id);
  const s1 = await getState(app, body.gameId);
  assert.equal(s1.cards.find((c) => c.id === first.id)?.value, expectedValue);
  assert.equal(s1.cards.filter((c) => c.value !== null).length, 1);
});

// ---- 西蒙说（Simon Says）新增测试 ----

test('西蒙说 T1 GET /simon 返回 200 且包含游戏契约标记', async () => {
  const { app } = await makeApp();
  const res = await app.inject({ method: 'GET', url: '/simon' });
  assert.equal(res.statusCode, 200);
  assert.match(String(res.headers['content-type'] ?? ''), /text\/html/);
  const html = res.body as string;
  assert.ok(html.includes('西蒙说'), '页面应包含标题「西蒙说」');
  const dataColors = (html.match(/data-color=/g) ?? []).length;
  assert.ok(dataColors >= 4, '应包含至少 4 个 data-color 颜色块标记');
  assert.ok(html.includes('id="startBtn"'), '应包含开始按钮');
  assert.ok(html.includes('id="score"') && html.includes('id="bestScore"'), '应包含得分与最佳成绩展示');
});

test('西蒙说 T2 GET / 仍返回 200 且包含记忆卡片（导航条新增不破坏根页）', async () => {
  const { app } = await makeApp();
  const res = await app.inject({ method: 'GET', url: '/' });
  assert.equal(res.statusCode, 200);
  const html = res.body as string;
  assert.ok(html.includes('记忆卡片'), '根页应包含「记忆卡片」');
  assert.ok(html.includes('href="/simon"'), '根页导航应包含西蒙说入口');
});

test('西蒙说 T3 /simon 不被通配吞掉，未知静态仍走通配返回 404', async () => {
  const { app } = await makeApp();
  const ok = await app.inject({ method: 'GET', url: '/simon' });
  assert.equal(ok.statusCode, 200);
  const missing = await app.inject({ method: 'GET', url: '/simon-nonexistent' });
  assert.equal(missing.statusCode, 404);
  assert.equal(missing.json().error, 'NOT_FOUND');
});
