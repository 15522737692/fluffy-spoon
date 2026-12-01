# 需求说明书 — 记忆卡片（翻牌配对）网页小游戏后端

## 1. 目标

「记忆卡片」释义为**翻牌配对记忆游戏**（假设 A1）：浏览器可直接游玩，后端权威管理牌局、翻牌判定、成绩与排行榜。

## 2. 用户

- **游客玩家**：匿名 `playerId`，无需登录。
- **运维**（后续，不在本期范围）。

## 3. 范围（In Scope）

- 牌局创建（难度档位 6/8/12 对）
- 翻牌配对判定
- 牌局状态查询
- 成绩结算
- 排行榜
- 健康检查
- 输入校验与可观测性

## 4. 排除（Out of Scope）

注册登录、多人/联机、社交、付费、图片上传、原生 App。

## 5. 数据模型草案

| 实体 | 关键字段 |
|---|---|
| Player | playerId（匿名标识） |
| Game | id, playerId, difficulty, cards, flippedCardId, moves, startTime, endTime, status |
| Card | id（全局唯一）, value, faceUp, matched |
| Move | gameId, cardId, timestamp, result |
| LeaderboardEntry | rank, playerId, moves, durationMs, completedAt |

## 6. API 契约（6 端点 + 健康检查）

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/healthz` | 健康检查 |
| POST | `/api/v1/games` | 创建牌局 |
| POST | `/api/v1/games/:gameId/flip` | 翻牌 |
| GET | `/api/v1/games/:gameId` | 状态查询 |
| POST | `/api/v1/games/:gameId/complete` | 成绩结算 |
| GET | `/api/v1/leaderboard` | 排行榜 |

## 7. 验收标准（Given/When/Then）

- **AC-1** 健康检查：GET /healthz 返回 200。
- **AC-2** 创建牌局：给定 playerId 与 difficulty，返回合法卡组（两两配对、张数正确）；非法难度被拒绝；相同 seed 生成相同牌局。
- **AC-3** 首次翻牌：翻开该卡。
- **AC-4** 翻两张相同卡：配对成功，matched=true，步数 +1。
- **AC-5** 翻两张不同卡：均翻回，步数 +1。
- **AC-6** 翻同一张卡：无效操作，状态不变。
- **AC-7** 翻不属于本局的卡：被拒绝。
- **AC-8** 全部配对完成：游戏结束。
- **AC-9** 完成后翻牌：被拒绝。
- **AC-10** 结算：返回步数与用时。
- **AC-11** 未完成结算：被拒绝。
- **AC-12** 排行榜：步数升序 → 用时升序。
- **AC-13** 排行榜 limit 生效，非法值被拒。
- **AC-14** 不存在的牌局查询：返回 404。

## 8. 假设与待确认项

- **A1**：`记忆卡片` 被释义为翻牌配对游戏；若实为闪卡/背诵类应用，需求需整体改写（不阻塞流转）。
