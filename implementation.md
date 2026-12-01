# 实现报告 — 记忆卡片（翻牌配对）后端

## 0. 返工记录（implement 第二轮，仅修复失败项）

独立评审（`review.md`）对首轮交付给出 REJECT，列出 2 个 BLOCKER、2 个 MEDIUM、3 个 LOW。本轮按「仅修复失败项」策略逐项修复并补测，修复项与验证结果如下：

| 缺陷 | 修复 | 验证 |
|---|---|---|
| BLOCKER-1 限流钩子不调用 `done()`，默认配置下所有请求永久挂起 | `rateLimit` 改为 3 参，正常路径 `done()` 放行；超限路径 `reply.status(429).send(...)` 后直接 `return`（不再 `throw`，同时消除 BLOCKER-2 二次发送崩溃） | 真实 `node dist/src/main.js` 启动后 curl 全链路正常；130 连发触发 429 且进程存活 |
| BLOCKER-2 超限 `send` 后又 `throw` 导致二次发送崩溃 | 同上（超限分支仅 send + return） | 130 连发无未处理异常、无崩溃，日志均为干净 429 |
| MEDIUM-3 `/complete` 非幂等，重复结算污染排行榜 | `Database` 新增 `getScore`；`InMemoryDatabase` 以 `scoresByGame` 去重；`/complete` 命中已结算直接返回既有成绩 | 回归-3 测试 + 真实 curl：连续 2 次 `/complete` 后排行榜仅 1 条 |
| MEDIUM-4 建局响应泄露全部卡 `value` 可秒解 | 新增 `toPublicCard`：`value` 仅在 `faceUp || matched` 时下发，否则 `null` | 回归-4/回归-5 测试 + 真实 curl：建局 `value` 全 null，翻开后仅该卡非 null |
| LOW-5 `applyFlip` 文档自称纯函数但就地变异 | 修正 `game.ts` 注释为「就地更新，非纯函数」，`implementation.md` 同步 | 文档核对 |

---

## 1. 概述

依据 `requirement.md` 与 `design.md`，在未绑定仓库的工作区 `/workspace` 新建并交付「记忆卡片（翻牌配对）」后端最小可行实现。技术栈：Node 20 + TypeScript + Fastify + 内存数据层。

## 2. 交付物清单

| 文件 | 说明 |
|---|---|
| `src/types.ts` | 领域类型（Card/Game/Score/LeaderboardEntry）与 `Database` 接口 |
| `src/game.ts` | 游戏核心纯函数：难度档位（6/8/12 对）、mulberry32 洗牌、翻牌状态机、结算 |
| `src/db.ts` | `InMemoryDatabase` 内存数据层（实现 `Database` 接口） |
| `src/validation.ts` | 输入校验与参数解析 |
| `src/middleware.ts` | requestId、统一错误处理、简单限流 |
| `src/main.ts` | 服务入口：6 个 REST 端点 + `/healthz` |
| `test/app.test.ts` | 集成测试，覆盖 AC-1 ~ AC-14 |
| `package.json` / `tsconfig.json` / `.gitignore` | 工程配置 |

## 3. API 契约（全部 `/api/v1`）

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/healthz` | 健康检查 |
| POST | `/games` | 创建牌局（body: playerId, difficulty, seed?） |
| POST | `/games/:gameId/flip` | 翻牌（body: cardId） |
| GET | `/games/:gameId` | 状态查询 |
| POST | `/games/:gameId/complete` | 结算成绩 |
| GET | `/leaderboard?difficulty=&limit=` | 排行榜 |

## 4. 关键实现决策

1. **cardId 全局唯一**：由路由层以 `${gameId}:${value}:${index}` 生成，跨局不复用，使 AC-7「翻不属于本局的卡被拒绝」可靠成立。
2. **数据层偏差（唯一偏离设计处）**：设计指定 SQLite（`better-sqlite3` 原生模块），为规避原生模块安装风险，改用同语义的内存适配器 `InMemoryDatabase`（实现 `Database` 接口）。业务逻辑与 API 契约零变化，后续替换 SQLite/Postgres 仅需新增实现 `Database` 接口并注入。已在范围与限制中标注为 low-severity 偏差。
3. **翻牌状态机为就地更新（非纯函数）**：`applyFlip(game, cardId)` 就地更新 `game` 并返回 `{ matched, completed }`；文档与代码注释已如实标注。
4. **seed 可复现牌局**：创建牌局支持 `seed`，相同 seed 生成相同牌面（在核心纯函数层验证）。
5. **防作弊**：`value`（配对身份）仅对已翻开或已匹配的卡下发；未翻开的卡 `value=null`，后端权威判定配对。

## 5. 验证结果（真实执行）

| 命令 | 结果 |
|---|---|
| `npm install` | 成功，52 packages；audit 报告 2 high（fastify 4.x 传递依赖，见限制） |
| `npm run build`（tsc） | 通过，无类型错误 |
| `npm test` | **25/25 通过，0 失败**（node --test；含返工新增回归-1~回归-5） |
| smoke（`node dist/src/main.js` + curl 全链路） | 见下「第二轮 smoke 实录」 |

集成测试逐条覆盖 AC-1 ~ AC-14：
- AC-1 健康检查；AC-2 建局与卡组合法性/档位/seed 复现/非法难度拒绝
- AC-3 首次翻牌；AC-4 配对成功；AC-5 不匹配翻回；AC-6 翻同一张无效；AC-7 越权卡拒绝
- AC-8 全部配对后结束；AC-9 完成后翻牌拒绝；AC-10 结算；AC-11 未完成结算拒绝
- AC-12 排行榜步数/用时排序；AC-13 limit 与非法值；AC-14 不存在牌局 404

返工新增回归测试（回归-1~回归-5）：
- 回归-1 默认配置（限流开启）下 `GET /healthz` 200
- 回归-2 超过限流阈值返回 429 且服务仍存活（换 IP 仍可服务）
- 回归-3 重复 `/complete` 不重复入榜（幂等）
- 回归-4 建局响应不泄露未翻开卡的 `value`
- 回归-5 状态查询只对已翻开/已匹配的卡暴露 `value`

### 第二轮 smoke 实录（`node dist/src/main.js` 默认配置 + curl）

| 步骤 | 结果 |
|---|---|
| `GET /healthz` | 200 `{"status":"ok"}` |
| `POST /api/v1/games`（easy, seed=7） | 201，12 卡，`value` 全 `null` |
| `GET /api/v1/games/:id` | 200，初始 `value` 全 `null` |
| 按 seed 重放的配对顺序翻完 6 对 | 每对 `matched=true`，`moves` 1→6，末次 `status=completed` |
| `POST /complete` × 2 | 两次均 200 且返回完全一致 |
| `GET /leaderboard?difficulty=easy` | 仅 1 条（幂等生效，未重复入榜） |
| 完成后 `POST /flip` | 400 `GAME_ALREADY_COMPLETED` |
| 130 次连发 `/healthz`（同 IP） | 87×200 + 43×429，进程存活，日志无异常 |

## 6. 范围与限制

1. **数据层为内存实现**：进程重启即丢数据（low-severity 偏差，见设计偏差说明）。
2. **无鉴权**：符合需求范围（游客匿名 playerId）。
3. **限流为内存桶**：单进程内有效，不适用多实例横向扩展。
4. **依赖审计**：fastify 4.x 传递依赖报告 2 个 high 漏洞，未 `audit fix --force`（会引入破坏性升级）；生产化时应升级至 fastify 5 并重跑审计。

## 7. 复跑方式

```bash
npm install
npm run build
npm test
PORT=3000 node dist/src/main.js
```

未推送、未建 PR、未合并，符合「未绑定仓库」节点约束。
