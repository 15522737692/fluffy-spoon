# 测试验证报告 — 数独（Sudoku）网页小游戏（与记忆卡片同站）

## 1. 节点与范围

- **执行角色**：测试验证（后端服务、数据与 API）
- **验证对象**：`./fluffy-spoon` 仓库（工作区为事实来源）
- **验证依据**：`requirement.md` 的 AC-1~AC-21 验收标准、`design.md` 验证计划、`review.md` 独立评审结论
- **验证方式**：真实执行构建、测试套件、端到端（启动真实服务 + curl/Node 探针），以及真实 Chromium（Playwright MCP）前端走查，**非采信上游自述**

## 2. 环境

| 项 | 值 |
|---|---|
| Node | v20.20.2 |
| npm | 10.8.2 |
| TypeScript | tsc 5.5（tsconfig 严格模式） |
| 框架 | Fastify 4.x + 内存数据层（InMemoryDatabase） |
| 浏览器 | 真实 Chromium（agentflow-browser，Playwright MCP） |

## 3. 构建与测试结果（真实执行）

| 命令 | 退出码 | 结果 |
|---|---|---|
| `npm run build`（`tsc -p tsconfig.json`） | 0 | 通过，无类型错误 |
| `npm test`（`build` + `node --test dist/test/`） | 0 | **42/42 通过，0 失败**（25 记忆卡片 + 17 数独） |

测试明细（TAP）：`# tests 42 / # pass 42 / # fail 0 / # cancelled 0 / # skipped 0`。数独 17 项覆盖 AC-2~AC-10 及纯函数（solve / countSolutions / validate / generatePuzzle / isComplete / findFirstConflict）。

## 4. 端到端验证（`node dist/src/main.js`，PORT=3999）

### 4.1 端点 smoke

| # | 场景 | 预期 | 实测 |
|---|---|---|---|
| 1 | `GET /healthz` | 200 | ✅ 200 `{"status":"ok"}` |
| 2 | `POST /sudoku/puzzles`（easy, seed=7） | 201，clues 落 40–45 | ✅ 201，`clues=42`，board/solution 各 81 长，puzzleId 存在 |
| 3 | `POST /sudoku/puzzles`（hard，无 seed） | 201，clues 落 27–32 | ✅ 201，`clues=30` |
| 4 | 非法难度 | 400 `INVALID_DIFFICULTY` | ✅ 400 |
| 5 | `POST /sudoku/validate` 合法完整解 | 200 `valid:true` | ✅ `{"valid":true}` |
| 6 | `POST /sudoku/validate` 挖一格 | 200 `NOT_FULL` | ✅ `{"valid":false,"reason":"NOT_FULL"}` |
| 7 | `POST /sudoku/validate` 非法盘面（3 长） | 400 `INVALID_BOARD` | ✅ 400 |

### 4.2 唯一解回归（额外探针，非采信）

对 easy/medium/hard 三档各 2000 个 seed 调 `generatePuzzle` + `countSolutions`：

```
{ fallback: 0, outOfRange: 0, nonUnique: 0, maxMs: 78 }
```

- fallback=0（从未触发 81-clue 兜底）、outOfRange=0（clues 全部落各自区间）、nonUnique=0（所有题目唯一解）。
- 单次生成最慢 78ms，无性能问题。

## 5. 前端实测（真实 Chromium，PORT=3999）

| AC | 实测结果 |
|---|---|
| AC-11 站点入口 | 根路径标题「小游戏合集 · 记忆卡片 / 数独」；导航含「记忆卡片」「数独」两个 tab，切换正常、共享主题（CSS 变量） |
| AC-12 选格与填数 | 鼠标点选格 → 点 numpad「7」填 cell1=7（与 solution 一致）；方向键右移 cell1→cell2；键盘「9」填 cell2；退格/擦除正常 |
| AC-13 候选数（笔记） | `N` 切换「笔记：开」；点 numpad「3」在 cell2 记笔记 `notes[2]=[3]`；填入正式数字后候选自动清空 |
| AC-14 冲突高亮 | cell3 填 7（与 cell1 同行重复）→ `.conflict` 命中 4 格（1/3/23/75） |
| AC-15 错误高亮 | 默认关；开启「错误高亮」后 `.error` 命中 cell3（与解 9 不符） |
| AC-16 撤销 | 填 9 后按 `U`，cell2 恢复空，history 计数回退 |
| AC-17 提示 | `H` 后 cell2 填入正确值 1，提示 3→2 |
| AC-18 暂停/继续 | 暂停后遮罩 `display:flex`、状态「已暂停」、按钮变「继续」、计时冻结（elapsedMs 停止增长）；继续后遮罩 `display:none`、状态「进行中」 |
| AC-19 完成结算 | 补齐盘面后状态「已完成 🎉」，结算层显示「难度：简单 · 用时：0:58 · 提示使用：0 次」，localStorage 清空 |
| AC-20 进度恢复 | 刷新后恢复 board（cell3=7）、hintsLeft=2、history=4 条、mistakesOn=true、selected=首个空格（cell6） |
| 损坏存档 | 暂停态注入 `solution[0]=0` 后刷新 → localStorage 清空（`null`）、状态回「—」、提示回 3（**S2 生效**） |
| AC-21 响应式 | 375px 视口 `scrollWidth===clientWidth`（360），无横向溢出，numpad 触摸填数正常 |

## 6. 上轮评审残留核验

| 残留项 | 结论 |
|---|---|
| LOW-1 `loadProgress` 恢复 `history` 未校验 `prevValue` | **确认仍存在**（`public/index.html` 512–515 行仅校验 `index`/`prevNotes`，未校验 `prevValue`）。影响仅限手工篡改 localStorage 的本地场景，下次刷新由 `board` 整体 0–9 校验丢弃自愈，**不阻断** |
| LOW-2 暂停态数字键盘未禁用 | **确认仍存在**（`setValue`/`erase` 有 `state.paused` 守卫，点击为空操作，无功能影响）。纯 UX 观感，**不阻断** |

## 7. 未验证范围 / 限制

- 未验证多实例水平扩展下限流行为（内存桶单进程内有效，既有已声明限制）。
- 未验证真实 SQLite 数据层（记忆卡片既有实现用内存适配器，属已声明设计偏差；数独为无状态纯函数，不落库）。
- 未执行 `npm audit fix --force`（会引入 fastify 5 破坏性升级，超出「仅修复失败项」策略）。
- 数独后端端点无状态、不触碰 `InMemoryDatabase`；`Database` 接口与记忆卡片既有端点零变更，无破坏变更。

## 8. 结论

构建（exit 0）、测试（42/42）、端点 smoke（7 项）、唯一解回归（6000 次 seed，零 fallback/越界/多解）与真实浏览器前端走查（AC-11~AC-21）均真实通过；上游评审列出的 2 项残留 LOW-1/LOW-2 均已确认存在且不构成阻断。未发现新的失败项，无需返工。

**终态：pass**。
