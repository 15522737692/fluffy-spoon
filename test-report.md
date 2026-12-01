# 测试验证报告 — 记忆卡片（翻牌配对）后端

## 1. 节点与范围

- **执行角色**：测试验证（后端服务、数据与 API）
- **验证对象**：`/workspace` 工作区交付物（未绑定仓库，实现节点就地新建交付）
- **验证依据**：`requirement.md` 的 AC-1~AC-14 验收标准、`design.md` 验证计划、`review.md` 独立评审结论
- **验证方式**：真实执行构建、测试套件、以及端到端（启动真实服务 + curl/fetch）场景，非采信自述

## 2. 环境

| 项 | 值 |
|---|---|
| Node | v20.20.2 |
| npm | 10.8.2 |
| TypeScript | tsc（tsconfig 严格模式） |
| 框架 | Fastify 4.x + 内存数据层（InMemoryDatabase） |

## 3. 构建与测试结果（真实执行）

| 命令 | 退出码 | 结果 |
|---|---|---|
| `npm run build`（`tsc -p tsconfig.json`） | 0 | 通过，无类型错误 |
| `npm test`（`npm run build && node --test dist/test/app.test.js`） | 0 | **25/25 通过，0 失败**（AC-1~AC-14 + buildCards + 回归-1~回归-5） |

测试明细（TAP）：`# tests 25 / # pass 25 / # fail 0`，覆盖需求 AC-1~AC-14 逐条映射。

## 4. 端到端验证（`node dist/src/main.js`，PORT=3999，默认配置限流开启）

真实启动服务，逐项 curl/fetch，结果如下：

| # | 场景 | 预期 | 实测 |
|---|---|---|---|
| 1 | `GET /healthz` | 200 | ✅ 200 `{"status":"ok"}` |
| 2 | `POST /api/v1/games`（easy, seed=7） | 201，12 卡，value 全 null | ✅ 201，12 卡，`value` 全 `null` |
| 3 | 中/难档位卡数 | 16 / 24 | ✅（见测试 AC-2 中/难档位） |
| 4 | 非法难度 | 400 | ✅ 400 `INVALID_DIFFICULTY` |
| 5 | 相同 seed 牌面可复现 | 相同 | ✅（测试 AC-2 核心函数层验证） |
| 6 | 翻 6 对至完成 | `matched=true` 逐对，`moves` 1→6，末态 `completed` | ✅ `moves=6`，`status=completed`，`completedAt` 已置 |
| 7 | 状态查询 | 200，含 cards/status/moves/completedAt | ✅ 200，`status=completed` |
| 8 | `POST /complete` ×2（幂等） | 两次 200 且响应一致，榜单仅 1 条 | ✅ 两次 200，响应字节级一致（`moves=6, durationMs=25`） |
| 9 | `GET /leaderboard?difficulty=easy` | 仅 1 条，rank 排序正确 | ✅ 1 条 `{rank:1, moves:6, ...}` |
| 10 | 完成后翻牌 | 400 | ✅ 400 `GAME_ALREADY_COMPLETED` |
| 11 | 翻不属于本局的卡（进行中局） | 400 | ✅ 400 `CARD_NOT_IN_GAME` |
| 12 | 不存在的牌局查询 | 404 | ✅ 404 `GAME_NOT_FOUND` |
| 13 | 未完成结算 | 400 | ✅ 400 `GAME_NOT_COMPLETED` |
| 14 | 非法 limit | 400 | ✅ 400 `INVALID_LIMIT` |
| 15 | 排行榜缺 difficulty | 400 | ✅ 400 `INVALID_DIFFICULTY` |
| 16 | 130 次同 IP 连发 `/healthz` | 触发 429 且进程存活 | ✅ 91×200 + 39×429（窗口计数含此前请求，无 other 状态码），进程存活 |

**日志核验**：全链路仅 `level:40` 的 `bad request` 告警（INVALID_DIFFICULTY / INVALID_LIMIT，属预期 400 路径）；无 `FST_ERR`、无未处理异常、无崩溃。

## 5. 上轮评审残留缺陷核验

| 残留项 | 结论 |
|---|---|
| MEDIUM-1 `cardId` 内嵌 `:vN:` 片段 + 建局回显 `seed`，配对关系可离线还原刷榜 | **确认存在**。实测建局响应 `id` 形如 `<gameId>:v3:0`、`<gameId>:v5:1`… 且响应回显 `seed`，客户端可不翻牌还原全部配对。评审已判定「设计风险表将刷分列为本期接受项」，**不阻断**。 |
| LOW-2 内存存储，进程重启丢数据 | 已知接受项（设计偏差已声明）。 |
| LOW-3 fastify 4.x 传递依赖 2 个 high 漏洞 | 已知接受项（`implementation.md` 已如实标注）。 |

## 6. 未验证范围 / 限制

- 未验证多实例水平扩展下限流行为（内存桶，单进程内有效，为已声明限制）。
- 未验证真实 SQLite 数据层（实现改用内存适配器，属已声明设计偏差）。
- 未验证浏览器前端（本期交付为后端服务与 API，无前端产物）。
- 未执行 `npm audit fix --force`（会引入 fastify 5 破坏性升级，超出「仅修复失败项」策略）。

## 7. 结论

构建（exit 0）、测试（25/25）与端到端全链路（16 项场景）均真实通过；上游评审列出的残留缺陷 MEDIUM-1 / LOW-2 / LOW-3 均已确认且不构成阻断（设计已接受「刷分」风险，LOW 项已声明）。未发现新的失败项，无需返工。

**终态：pass**。
