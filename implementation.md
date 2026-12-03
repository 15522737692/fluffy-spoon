# 实现报告 — 数独（Sudoku）网页小游戏（与记忆卡片同站）

> 依据 `requirement.md`（需求定型 pass）与 `design.md`（方案设计 pass）。本节点为「开发实现」，领域定位为后端服务、数据与 API，聚焦「题目生成 + 唯一解保证 + 解校验」三个无状态纯函数职责，并落地前端同站入口与可玩交互（前端为完整性交付，交互/计时/进度属前端职责）。

## 1. 概述

在现有记忆卡片（翻牌配对）Fastify 单服务同源部署中，新增标准 9×9 数独小游戏：

- **后端**：新增 2 个无状态 API 端点 `POST /api/v1/sudoku/puzzles`（生成）与 `POST /api/v1/sudoku/validate`（校验），全部由 `src/sudoku.ts` 纯函数承载，不读写 `Database`、不持久化玩家进度。
- **前端**：`public/index.html` 内新增顶部导航 tab（「记忆卡片」「数独」）+ 数独面板，复用现有 CSS 变量与布局；支持鼠标/触摸/键盘选格填数、候选数（笔记）、冲突与错误高亮、撤销、提示（有限 3 次）、暂停、计时、完成结算与 localStorage 进度恢复、响应式布局。

## 2. 交付物清单

| 文件 | 改动 | 说明 |
|---|---|---|
| `src/sudoku.ts` | 新增 | 数独纯函数：`solve`/`countSolutions`/`generateSolution`/`generatePuzzle`/`validate`/`isComplete`/`findFirstConflict` + 难度区间常量 `CLUE_RANGES` |
| `src/validation.ts` | 修改 | 新增 `assertBoard`（81 长、0–9 整数，非法抛 `INVALID_BOARD`） |
| `src/main.ts` | 修改 | 注册 `POST /api/v1/sudoku/puzzles` 与 `POST /api/v1/sudoku/validate`，复用 requestId/限流/错误处理中间件 |
| `test/sudoku.test.ts` | 新增 | 纯函数单测 + 2 端点集成测试，覆盖 AC-2 ~ AC-10 |
| `public/index.html` | 修改 | 顶部导航 tab + 数独面板 + 交互/计时/进度恢复/响应式 |
| `package.json` | 修改 | `test` 脚本由指名 `app.test.js` 改为目录发现 `dist/test/`（否则新增测试不被执行） |

零新增 npm 依赖；`types.ts` 的 `Database` 接口不变；现有记忆卡片 6 端点与 `/healthz` 行为不变（无破坏变更）。

## 3. API 契约（新增）

| 方法 | 路径 | 请求体 | 成功响应 | 失败 |
|---|---|---|---|---|
| POST | `/api/v1/sudoku/puzzles` | `{ difficulty: 'easy'\|'medium'\|'hard', seed?: number }` | `201 { puzzleId, difficulty, seed, clues, board[81], solution[81] }` | `400 INVALID_DIFFICULTY` / `400 INVALID_SEED` |
| POST | `/api/v1/sudoku/validate` | `{ board: number[81] }` | `200 { valid }` 或 `200 { valid:false, reason, position? }` | `400 INVALID_BOARD` |

- `puzzleId` 用 `randomUUID()`，仅作响应标识，不落库。
- `solution` 随生成响应下发（无账号/无排行榜，无防作弊诉求），供前端提示、完成判定与错误高亮使用。
- 校验语义：`valid=true` 当且仅当盘面已填满且行/列/宫无重复；冲突优先于未填满（`reason` 取 `ROW`/`COLUMN`/`BOX`/`NOT_FULL`）。

## 4. 关键实现决策

1. **生成算法（减法式 + 逐格唯一解校验）**：`generateSolution(seed)` 用 `mulberry32(seed)`（复用 `game.ts`）随机化候选顺序、逐格填出完整终盘（确定性、同 seed 可复现）；`digToTarget` 从终盘出发按随机顺序逐格挖洞，**仅当移除后 `countSolutions(board,2)===1` 才保留该移除**，直到 clues 降到目标值。逐格校验保证最终题目必为唯一解（AC-3），且不会出现「挖洞后多解」需要反复整体回退的情况。
2. **难度定义**：`CLUE_RANGES` = easy 40–45（目标 42）、medium 33–39（36）、hard 27–32（30），三档互不重叠、单调递减。
3. **唯一解计数**：`countSolutions(board, limit=2)` 在 DFS 上计数、达到 `limit` 即剪枝，用于生成侧唯一解判定与测试侧唯一/多解区分。
4. **校验与冲突复用**：`findFirstConflict` 按行→列→宫固定顺序扫描返回首个冲突，`validate` 与前端冲突高亮共用同一判定逻辑；`validate` 先查冲突再查未填满（NOT_FULL 优先级低于显式冲突）。
5. **无状态边界**：数独端点不触碰 `InMemoryDatabase`、不引入跨请求可变共享状态；玩家进度（盘面/笔记/计时/提示余量）存浏览器 `localStorage`，恢复时校验 81 长与 0–9 取值，非法则丢弃。
6. **前端分层**：单文件内按「状态对象 + 纯渲染 + localStorage 序列化」组织；冲突高亮实时开启，错误高亮（与解不符）默认关闭、可开关（对齐 Q3）。

## 5. 验证结果（真实执行）

| 命令 | 结果 |
|---|---|
| `npm install` | 成功，52 packages；audit 2 high（fastify 4.x 传递依赖，既有已知项） |
| `npm run build`（tsc 严格模式） | 通过，0 类型错误 |
| `npm test` | **42/42 通过，0 失败**（25 项既有记忆卡片测试 + 17 项新增数独测试） |
| smoke（`node dist/src/main.js` + curl） | 见下 |
| 浏览器实测（Playwright） | 见下 |

### 5.1 自动化测试映射（AC-2 ~ AC-10）

- **纯函数基准**：`solve` 对已知唯一解题返回正确完整解；`countSolutions` 区分唯一解/多解（空盘封顶 2）/无解（冲突盘）。
- **`generatePuzzle`**：三档难度各 20 个 seed，断言「解合法（每行/列/宫恰含 1–9）、board 非 0 格与 solution 一致、clues 落区间、`countSolutions===1`」；同 seed 可复现、异 seed 结果不同。
- **`validate`**：合法完整解 `valid=true`；显式构造行/列/宫冲突各返回对应 `reason` 与 `position`；含空格返回 `NOT_FULL`。
- **端点**：AC-2 生成合法题目（81 格 board/solution + 解合法性 + 与 solution 一致性）；AC-4 非法难度 400；AC-5 同 seed 可复现；AC-6 三档 clues 落区间互不重叠；AC-7 合法解 valid=true；AC-8 冲突盘返回 reason/position；AC-9 未填满 NOT_FULL；AC-10 非法盘面（非 81 长/越界值/非整数）400 `INVALID_BOARD`。

### 5.2 smoke 实录（curl）

| 步骤 | 结果 |
|---|---|
| `GET /healthz` | 200 `{"status":"ok"}` |
| `POST /api/v1/sudoku/puzzles`（easy, seed=7） | 201，`clues:42`，81 格 board + 81 格 solution |
| `POST /api/v1/sudoku/validate`（board=[1,2,3]） | 400 `INVALID_BOARD` |
| `POST /api/v1/sudoku/validate`（合法完整解） | 200 `{"valid":true}` |

### 5.3 浏览器实测（Playwright，真实 Chromium）

| AC | 实测结果 |
|---|---|
| AC-11 站点入口 | 根路径导航含「记忆卡片」「数独」两个 tab，切换后共享主题变量与布局 ✓ |
| AC-12 选格与填数 | 鼠标点击选格；键盘 `5` 填入选中格；方向键移动选中格 ✓ |
| AC-13 候选数（笔记） | `N` 切换笔记模式（状态「笔记：开」），对空格记录候选数（3×3 小格渲染）✓ |
| AC-14 冲突高亮 | 选中格值与同行/列/宫重复时 `.conflict` 实时高亮 ✓ |
| AC-15 错误高亮 | 「错误高亮」按钮可开关，默认关，与解不符填入标记 `.error` ✓ |
| AC-16 撤销 | 填数/笔记后 `U`（或按钮）撤销，恢复前值；不影响给定格 ✓ |
| AC-17 提示 | 提示次数 3→2→…，用尽禁用；正确填入选中格 ✓ |
| AC-18 暂停/继续 | `P` 暂停显示遮罩「已暂停」+ 计时停止，继续恢复 ✓ |
| AC-19 完成结算 | 填完最后一格弹出结算（难度/用时/提示使用次数），计时停止 ✓ |
| AC-20 进度恢复 | 刷新后从 localStorage 恢复盘面/笔记/计时/提示余量（「已恢复上次进度」提示）✓ |
| AC-21 响应式 | 375px 宽无横向溢出（scrollWidth===clientWidth），棋盘 296×296 方形，可正常选格填数 ✓ |

## 6. 范围与限制

1. **后端不持久化玩家进度与成绩**：符合 requirement 持久化边界（无账号/无排行榜），进度存 localStorage。
2. **`solution` 随生成接口下发**：无防作弊诉求（与记忆卡片的防刷榜要求不同），已在 requirement A3 明确接受。
3. **数据层仍为内存实现**：数独端点无状态、不触碰现有 `InMemoryDatabase`；记忆卡片数据层为内存实现属既有已知项（进程重启丢数据）。
4. **依赖审计**：fastify 4.x 传递依赖 2 个 high 漏洞为既有已知接受项，未在本节点升级。
5. **错误高亮默认关闭**：对齐 Q3 建议默认（实时标错会泄答案/降难度），作为可开关能力提供。

## 7. 复跑方式

```bash
npm install
npm run build
npm test
PORT=3000 node dist/src/main.js   # 浏览器访问 http://localhost:3000/ → 「数独」tab
```

未提交、未建 PR、未合并，遵循「以工作区为事实来源」的节点约定。

## 8. 返工修复记录（第二轮，响应评审 REJECT）

上一轮评审 REJECT 指出的阻断级缺陷：**触摸 / 纯鼠标用户无法填数**——填数通道只挂在键盘 `keydown`，全文件无 `<input>`/`<select>`/屏幕数字键盘，`setValue()` 唯一调用点在 `onKey`。本轮已全部修复，并附带加固 S2/S3/S4 三项：

| 缺陷 | 修复 | 位置 | 验证 |
|---|---|---|---|
| **S1（阻断）触摸/鼠标无法填数** | 棋盘下新增屏幕数字键盘（1–9 + 擦除），`<button data-num>` 点击调用 `setValue(state.selected, n)` / `erase(state.selected)`；笔记模式复用同一键盘。同时修复一个连带缺陷：`.sudoku-mask` 的 `display:flex` 覆盖了 `hidden` 属性导致暂停遮罩**始终可见、覆盖整盘**（会拦截所有格点击），补 `.sudoku-mask[hidden]{display:none}` | `public/index.html`：`.sudoku-numpad` CSS、`#sudokuNumpad` 节点、`renderNumpad()`、暂停遮罩 CSS | 真实 Chromium + `Input.dispatchTouchEvent` 触摸事件：tap 选格 → tap numpad 填数成功（`board[1]=8`、`board[5]=1`、`board[1]=9`）；鼠标点击 numpad 填数成功；擦除按钮清除成功 |
| **S2（中）恢复未校验 solution/givens/notes** | `loadProgress` 补充校验：`solution` 每项 1–9 整数、`notes` 元素 1–9 整数、`givens` 布尔且给定格必有值（单向一致性，允许非给定格有用户填入值）；难度须为三档之一；非法则 `return false` 并在初始化处 `clearProgress()` 丢弃 | `public/index.html` `loadProgress()` + 初始化块 | 注入 `solution[0]=0` 损坏存档 → 刷新后 localStorage 被清空、状态回到「—」、提示回到初始 |
| **S3（低）恢复后 selected 空 / 历史不持久化** | `history` 纳入 `saveProgress`（限 200 条）并在 `loadProgress` 校验恢复；恢复后 `selected` 设为第一个空格 | `public/index.html` `saveProgress()`/`loadProgress()` | 填值→刷新：`board` 保持、`history.length` 保持、`selectedIdx` 为第一个空格、提示「已恢复上次进度」 |
| **S4（信息）计时固定间隔累加漂移** | 计时改为绝对时间差：新增 `runStartAt`（连续计时起点）与 `frozenMs`（暂停冻结累计值），`elapsedMs = frozenMs + (Date.now() - runStartAt)`；暂停时把运行段并入 `frozenMs`，继续时重置 `runStartAt`；完成结算同样冻结 | `public/index.html` 状态对象、`newGame`/`togglePause`/`checkComplete`/计时 interval | 真实浏览器：暂停遮罩显示 + 计时冻结在 `0:02`，等待 1.5s 不变，继续后恢复递增到 `0:03` |

**复验结果（真实执行）**：

- `npm run build`（tsc 严格模式）：通过，0 类型错误。
- `npm test`：**42/42 通过**（25 项既有记忆卡片 + 17 项新增数独）。
- 浏览器实测（真实 Chromium，桌面视口 + 375px 移动视口）：触摸 tap 选格、触摸/鼠标点 numpad 填数、擦除、撤销、暂停遮罩与计时冻结、完成结算、localStorage 恢复（盘面/历史/selected/计时）、损坏存档丢弃，全部通过；375px 宽 `scrollWidth===clientWidth`（无横向溢出）。

> 说明：上轮评审提到的「Playwright 在移动视口下仍可注入键盘事件、掩盖真实触摸无输入通道」的顾虑，本轮用 CDP `Input.dispatchTouchEvent` 直接派发真实触摸事件验证，确认屏幕数字键盘为唯一填数通道、且触摸路径可完整选格并填数。
