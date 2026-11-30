# 独立评审报告 — 记忆卡片（翻牌配对）后端实现（第二轮）

## 评审结论：PASS（附 1 项 MEDIUM 残留缺陷，非阻断）

上一轮 REJECT 的两项 BLOCKER（默认配置下全请求挂起、限流触发二次发送崩溃）与 MEDIUM-3（结算非幂等）**均已真实修复并验证通过**；MEDIUM-4（`value` 泄露）的 `value` 字段泄露已消除，但**修复不彻底**——配对信息仍可通过 `cardId` 内嵌的 `value` 片段与建局响应回显的 `seed` 完全还原（详见 MEDIUM-1）。该残留属游戏完整度/防作弊加固问题，且设计文档对「刷分」明确标注「本期接受」，故不构成阻断，判 **PASS**，并如实列出缺陷与修复建议。

---

## 一、核验结果（本轮真实执行）

| 项 | 结果 |
|---|---|
| 交付物存在性 | `src/`（6 文件）、`test/`、`package.json`、`tsconfig.json`、`package-lock.json`、`dist/`、`implementation.md`、`review.md` 均存在 |
| `npm run build`（tsc 严格模式） | 通过，exit 0，无类型错误 |
| `npm test` | **25/25 通过**（含回归-1~回归-5），0 失败 |
| `node dist/src/main.js`（默认配置，PORT=3999）+ curl | 见下「smoke 实录」 |

### smoke 实录（默认配置，限流开启）

| 步骤 | 实测结果 |
|---|---|
| `GET /healthz` | **200**（上轮挂起缺陷已消除） |
| `POST /api/v1/games`（easy, seed=7） | 201，12 卡，`value` 字段全 `null` |
| 按 seed 重放翻完 6 对 | `status=completed`，`moves=6`，`completedAt` 已置 |
| `POST /complete` × 2 | 两次均 200 且响应完全一致（幂等生效） |
| `GET /leaderboard?difficulty=easy` | 仅 1 条（未重复入榜） |
| 完成后 `POST /flip` | 400（`GAME_ALREADY_COMPLETED`） |
| 130 次连发 `/healthz`（同 IP） | 101×200 + 29×429，进程存活，日志干净无异常/无 FST_ERR |

---

## 二、上轮缺陷修复核验

| 上轮缺陷 | 本轮结论 | 证据 |
|---|---|---|
| BLOCKER-1 限流钩子不调 `done()` 致全请求挂起 | **已修复** | `middleware.ts:48-68` 改为 3 参，正常路径 `done()` 放行；smoke healthz 200 |
| BLOCKER-2 超限 `send` 后 `throw` 二次发送崩溃 | **已修复** | 超限路径仅 `send` + `return`（`middleware.ts:63-66`）；130 连发后进程存活、日志无异常 |
| MEDIUM-3 `/complete` 非幂等污染排行榜 | **已修复** | `db.ts:11,25-38` 新增 `scoresByGame` 去重；smoke 重复 complete 后榜单仅 1 条 |
| MEDIUM-4 建局泄露全部卡 `value` | **部分修复** | `main.ts:31-38` `toPublicCard` 使未翻开卡 `value=null`（已生效）；但配对信息仍经 `cardId`+`seed` 泄露，见 MEDIUM-1 |
| LOW-5 `applyFlip` 文档自称纯函数 | **已修复** | `game.ts:56` 注释更正为「就地更新，非纯函数」；`implementation.md:49` 同步 |

---

## 三、本轮残留缺陷（按严重程度）

### MEDIUM-1 「防作弊」修复不彻底：配对信息仍可经 `cardId` 与 `seed` 完全还原

- **位置**：`src/main.ts:65`（`cardId = ${gameId}:${value}:${index}`）+ `src/main.ts:80-88`（建局响应回显 `seed`）；对照 `src/main.ts:31-38`（`toPublicCard` 仅隐藏 `value` 字段）
- **现象（实测复现）**：建局响应 12 张卡的 `id` 形如 `38ab…:v3:0`、`38ab…:v5:1`、`38ab…:v1:2`……`value` 字段虽为 `null`，但**配对标识直接内嵌在 `id` 的 `:vN:` 片段里**，且响应同时回显 `seed=7`。客户端据此可 1:1 还原全部配对关系，无需翻牌即可「秒解」并以最少步数（6 步）刷榜。
- **根因**：`toPublicCard` 只隐藏了 `value` 字段，未意识到 `cardId` 的命名把同一信息透传给了客户端；`seed` 回显进一步使洗牌结果可离线重放（`mulberry32` 为公开确定算法）。
- **影响**：上轮 MEDIUM-4 意在阻止「秒解刷榜」，但当前实现下该目标未达成，排行榜可被脚本稳定刷分。设计风险表（`design.md:46`）对「刷分」标注「本期接受；后续加限流/防重」，故不判阻断；但实现报告第 5 条「防作弊：value 仅对已翻开/已匹配的卡下发」的表述**言过其实**，应如实修正。
- **修复建议**（择一或组合）：
  1. `cardId` 改为不透明标识（如 `randomUUID` 或 `:${index}` 不含 value 片段），配对判定改由后端按 `id → value` 内部查表完成，客户端永不接触 value 编码；
  2. 建局响应**不再回显 `seed`**（seed 只作服务端可复现牌局用，不下发）；
  3. 若需向客户端暴露卡身份用于前端渲染，改为对每张卡下发独立的随机 `face` 标识，`value` 与 `face` 的映射仅存于服务端内存。

### LOW-2 数据层为内存实现，进程重启即丢数据

- **位置**：`src/db.ts`（`InMemoryDatabase`）
- **说明**：设计指定 SQLite，实现改用内存 Map（已由 `implementation.md:48` 与 `design.md:5` 如实声明为 low-severity 偏差，`Database` 接口已隔离，后续可平滑换库）。MVP 可接受。

### LOW-3 依赖审计 2 个 high 漏洞（fastify 4.x / find-my-way）

- **位置**：`package.json:16`（`fastify: ^4.28.1`）
- **说明**：`implementation.md:93` 已如实标注；生产化前应升级 fastify 5 并重跑审计与回归。本期记为已知接受项。

---

## 四、结论

**PASS**。上一轮两项 BLOCKER 已彻底修复并经真实构建、25 项测试与端到端 smoke 验证；幂等结算、`value` 字段隐藏、文档一致性等修复项均核实到位。残留 MEDIUM-1（`cardId`/`seed` 泄露配对）属防作弊加固不彻底，鉴于设计已将「刷分」列为本期接受项，不构成阻断；但实现报告关于防作弊的表述应如实更正，并在后续迭代落地 MEDIUM-1 的修复建议。LOW-2/LOW-3 为已知接受的低优先级项。

### 建议 implement 后续（不阻塞本次流转）
1. 修正 `implementation.md` 中「防作弊」表述，避免对「已完全防止秒解」的过度声称。
2. 按 MEDIUM-1 建议改造 `cardId`/`seed` 下发方式，真正消除秒解与刷榜路径。
