# 方案设计 — 记忆卡片（翻牌配对）后端

## 1. 最小实现方案

**技术栈**：Node + TypeScript + Fastify + 数据层（设计指定 SQLite，实现层因原生模块风险改用同语义内存适配器，见实现报告）。

**项目结构**：

```
src/
  types.ts        # 领域类型与 Database 接口
  game.ts         # 纯函数：难度/洗牌/翻牌状态机/分数
  db.ts           # 数据层实现
  validation.ts   # 输入校验
  middleware.ts   # requestId/错误/限流
  main.ts         # 路由与启动
test/
  app.test.ts     # 集成测试
```

**SQLite Schema（6 张表）**：Player / Game / Card / Move / Score / LeaderboardEntry（实现层以内存 Map 同构承载）。

**端点契约（P0，6 个）**：见 `requirement.md` 第 6 节。

**纯函数设计**：
- 洗牌：Fisher-Yates + mulberry32（seed 可复现）。
- 翻牌状态机：`applyFlip(game, cardId)` → `{ matched, completed }`，处理首次翻牌/配对/不匹配翻回/翻同张无效四态。
- 分数：`settleGame` 计算步数与用时。
- 排行榜：步数升序 → 用时升序 → 完成时间升序。

## 2. 接口影响

- 全部为**新增端点**，无存量仓库故无破坏变更。
- 传输格式 REST/JSON。
- 无鉴权（游客匿名 playerId）。

## 3. 风险与应对

| 风险 | 应对 |
|---|---|
| A1 释义（翻牌 vs 闪卡） | 标记为假设，需求定型时确认 |
| 翻回时序（不匹配卡的可见窗口） | 后端即时翻回并返回最终状态，前端按响应渲染 |
| 防作弊 | 后端权威判定，前端仅展示 |
| SQLite 并发 | 单写入者；实现层用内存实现规避，后续换库时评估 |
| Schema 演进 | Database 接口隔离，业务逻辑不变 |
| 刷分 | playerId 匿名，本期接受；后续加限流/防重 |

## 4. 验证计划

AC-1 ~ AC-14 逐条映射到集成测试断言（见 `test/app.test.ts`），验证命令：

```bash
npm install
npm run build
npm test
```
