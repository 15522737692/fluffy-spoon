# 方案设计 — 数独（Sudoku）网页小游戏（与记忆卡片同站）

> 依据 `requirement.md`（需求定型终态 pass）。本节点为「方案设计」，只产出设计、不开始编码。
> 领域定位：后端服务、数据与 API。后端聚焦「题目生成 + 唯一解保证 + 解校验」三个无状态纯函数职责；前端负责交互、计时、进度与响应式。

## 1. 最小实现方案

### 1.1 技术栈与架构（复用现有，零新增依赖）

沿用现有 Node 20 + TypeScript + Fastify 单服务同源部署，**不新增任何 npm 依赖**。新增数独逻辑全部为纯函数，可被现有 `node --test` 测试直接覆盖。

| 关注点 | 决策 |
|---|---|
| 生成 / 校验 | 新增纯函数模块 `src/sudoku.ts`，无状态、不读写 `Database` |
| 服务入口 | 在 `src/main.ts` 注册 2 个新端点，复用现有 `requestIdHook` / `rateLimit` / `setErrorHandler` / `registerStatic` |
| 输入校验 | 在 `src/validation.ts` 新增 `assertBoard`（盘面 81 长 / 0–9 取值）；`assertDifficulty` / `parseSeed` 已存在，直接复用 |
| 数据层 | **不新增**表/接口。数独题目后端不持久化（`requirement.md` A2/A3），玩家进度存浏览器 `localStorage` |
| 前端 | 单页内切换（`public/index.html` 内新增数独面板 + 顶部导航 tab），复用现有 CSS 变量与 `.panel/.row/button` 样式 |

### 1.2 项目结构（增量）

```
src/
  sudoku.ts       # 新增：数独纯函数（随机数、求解器、生成器、校验器、盘面工具）
  validation.ts   # 修改：新增 assertBoard 等（assertDifficulty/parseSeed 已存在，直接复用）
  main.ts         # 修改：注册 2 个新端点
public/
  index.html      # 修改：顶部导航 tab + 数独面板 + 游戏脚本（交互/计时/localStorage）
test/
  sudoku.test.ts  # 新增：数独纯函数单测 + 2 端点集成测试
package.json      # 修改：test 脚本由「指名 app.test.js」改为发现 dist/test 下全部用例（否则新增测试不被执行）
```

### 1.3 数独核心算法（纯函数，`src/sudoku.ts`）

**盘面表示**：长度 81 的 `number[]`，行优先（row-major），取值 `0`（空格）或 `1–9`。`cell(r,c) = board[r*9+c]`。

**随机数**：复用现有 `mulberry32(seed)`（`src/game.ts` 已实现，导出复用），保证同 `seed` 可复现（AC-5）。

**核心函数清单**：

| 函数 | 签名（语义） | 说明 |
|---|---|---|
| `solve(board)` | `number[] \| null` | 确定性回溯求解器：每步选取**空格中候选数最少**的格（MRV），候选按 `1..9` 固定升序尝试；无解返回 `null`。遍历顺序不依赖随机数 → 同输入必同输出，是「合法解」与「唯一解计数」的公共底层 |
| `countSolutions(board, limit=2)` | `number` | 在 `solve` 的 DFS 上计数，计数达到 `limit` 即提前剪枝返回（不深搜到第 3 个解）。生成器用它保证「解数恰为 1」；测试用它区分唯一 / 多解 |
| `generateSolution(seed)` | `number[]`（81 格全填） | 用 `mulberry32(seed)` **逐格填出一个完整解**（见生成策略步骤 2），必为合法终盘；不依赖任何「基盘 + 同构变换」的未定义概念 |
| `generatePuzzle(difficulty, seed?)` | `{ board, solution, clues, seed }` | 见下方「生成策略」 |
| `validate(board)` | `{ valid, reason?, position? }` | 见下方「校验策略」；纯判定，不求解多解 |
| `isComplete(board)` | `boolean` | 81 格全非 0（供 `NOT_FULL` 判定） |
| `findFirstConflict(board)` | `{ reason, position } \| null` | 行→列→宫的固定顺序扫描，返回首个重复（`ROW`/`COLUMN`/`BOX`）与位置，供 `validate` 与错误高亮复用 |

**生成策略（保证唯一解，AC-3）**：

1. 取 `seed = parseSeed(body.seed) ?? 缺省随机种子`（`Math.floor(Math.random()*0x7fffffff)`，与现有建局一致）。
2. `solution = generateSolution(seed)`：从全 `0` 空盘出发，复用 `solve` 的「MRV 选格」选择下一格，但候选顺序由 `mulberry32(seed)` 洗牌（Fisher–Yates）而不是固定 `1..9`，从而以确定、可复现的方式随机填出一个完整终盘（同 seed 必同终盘，AC-5）。因 `solve` 保证「无解返回 null」、而空盘必有解，故恒返回合法完整解。
3. 按目标 `clues` 区间（见 1.4）决定要移除的格数 `removals = 81 - clues`；用 `mulberry32(seed)` 随机挑格移除，得到候选 `board`。
4. **唯一解约束**：对每个候选盘面调用 `countSolutions(board, 2)`，若 `≠1` 则回退（换一组移除方案或换 seed 重试，重试有界，见风险 R2）。目标难度的 `clues` 区间本身处于「唯一解高概率带」（27–45 clues），回退次数极少。
5. 返回 `board`（给定格保留原数字、移除格为 `0`）、`solution`、实际 `clues`、`seed`。

> 说明：采用「完整解 → 挖洞 → 唯一解校验」的减法式生成。步骤 2 用 `solve` 的确定性搜索 + 随机化候选顺序来产生随机终盘（而非依赖任何「基盘 + 同构变换」的未定义概念）；唯一解验证只针对挖洞后的题目做一次回溯计数，复杂度可控。

**校验策略（AC-7/8/9/10）**：

1. 入参格式：`board` 必须为长度 81 的数组、每项为 `0–9` 的整数，否则 400 `INVALID_BOARD`（在 validation 层抛错）。
2. 行 / 列 / 宫各有 1–9 至多一次，出现重复 → `valid=false`，返回**首个**冲突的 `reason`（`ROW` / `COLUMN` / `BOX`）与位置。
3. 存在 `0`（空格）→ `valid=false, reason=NOT_FULL`（优先级低于显式冲突：先查冲突再查未填满）。
4. 全部通过 → `valid=true`（盘面为合法完整数独解）。

### 1.4 难度定义（对齐 A1/Q2，取值可调）

| difficulty | clues 目标区间 | 期望 clues（默认） |
|---|---|---|
| easy | 40–45 | 42 |
| medium | 33–39 | 36 |
| hard | 27–32 | 30 |

三档区间互不重叠、单调递减；每一档生成结果都必须通过唯一解校验。区间与期望值定义为常量，便于实现节点微调（Q2 已标注不阻塞，默认采用 A1）。

### 1.5 API 契约（2 个新增端点 + 复用 `/healthz`）

| 方法 | 路径 | 请求体 | 成功响应 | 失败 |
|---|---|---|---|---|
| GET | `/healthz` | — | `{ status, time }` | 复用现有 |
| POST | `/api/v1/sudoku/puzzles` | `{ difficulty: 'easy'\|'medium'\|'hard', seed?: number }` | `201 { puzzleId, difficulty, seed, clues, board[81], solution[81] }` | `400 INVALID_DIFFICULTY` / `400 INVALID_SEED` |
| POST | `/api/v1/sudoku/validate` | `{ board: number[81] }` | `200 { valid: boolean, reason?, position? }` | `400 INVALID_BOARD` |

- `puzzleId`：`randomUUID()`（复用现有导入），仅作响应标识，不落库。
- `solution` 随生成响应直接下发（A3：无账号 / 无排行榜，无防作弊诉求），供前端提示、完成判定与错误高亮使用。
- 生成与校验均为**无状态纯函数**，不读写 `Database`，不改动 `types.ts` 的 `Database` 接口。

## 2. 接口影响

| 维度 | 结论 |
|---|---|
| 新增端点 | `POST /api/v1/sudoku/puzzles`、`POST /api/v1/sudoku/validate` |
| 破坏变更 | 无。现有记忆卡片 6 个端点与 `/healthz` 行为、响应结构、错误码全部不变 |
| 数据模型 | `Database` 接口不变，无新增表/持久化；`types.ts` 不新增持久化实体 |
| 中间件 | 复用 `requestId` / 限流 / 错误处理，不新增全局钩子 |
| 静态资源 | 根路径 `/` 与 `/*` 静态托管不变，`public/index.html` 内新增数独面板与入口 |
| 依赖 | 零新增 |

## 3. 风险与应对

| # | 风险 | 应对 |
|---|---|---|
| R1 | **生成性能**：唯一解回溯计数在极端盘面下耗时长 | 减法式生成 + `countSolutions` 上限 2 提前剪枝；clues 区间落在唯一解高概率带，回退有界。实现节点用「easy/medium/hard 各 N 次生成、单次耗时上界」验证 |
| R2 | **生成可能进入重试循环**（个别 seed 难以挖出目标 clues 的唯一解） | 固定重试次数上限（如 20 次），超限换 seed 或放宽 clues 容差（±2）并记录日志；保证接口始终返回合法且唯一解题目 |
| R3 | **`solution` 下发可被作弊**（客户端直接比对答案） | 已确认无排行榜 / 账号，无防作弊诉求（A3）；风险接受。错误高亮默认关闭（Q3），避免实时泄答案 |
| R4 | **校验语义歧义**：`validate` 是否应判「唯一解」 | 明确为「是否为合法完整数独解」（行/列/宫唯一性 + 填满），不判多解；多解判定是生成侧职责。契约文档与测试据此断言 |
| R5 | **随机种子缺省**导致的题目雷同 | 缺省用 `Math.random()` 派生种子（与现有建局一致）；显式 `seed` 保证可复现（AC-5）。实现节点用「同 seed 结果一致、异 seed 结果不同」测试验证 |
| R6 | **前端复杂度**（选格/键盘/触摸/笔记/计时/恢复/暂停）集中在 `index.html` 单文件，易失维护性 | 前端脚本内按「状态机 + 纯渲染 + localStorage 序列化」分层，不引入构建工具；设计节点仅约定结构，实现节点用浏览器实测 AC-11~AC-21 |
| R7 | **进度恢复**与「题目已过期/损坏」冲突 | localStorage 保存完整上下文（puzzleId、board、solution、notes、elapsedMs、hintsLeft）；恢复时校验 81 长与取值，非法则丢弃并开新局（前端职责，验证计划含刷新恢复场景） |
| R8 | 内存 / 状态污染 | 数独端点无状态，不触碰现有 `InMemoryDatabase`，不引入跨请求可变共享状态 |

## 4. 验证计划

### 4.1 自动化测试（`test/sudoku.test.ts`，映射 AC-1 ~ AC-10）

| AC | 断言要点 |
|---|---|
| AC-1 | `GET /healthz` 200（沿用现有测试，回归确认） |
| AC-2 | 生成响应 81 格 `board` + 81 格 `solution`；`board` 非 0 格与 `solution` 同位置一致；`solution` 每行/列/宫恰含 1–9 各一次 |
| AC-3 | 对任意生成题目 `countSolutions(board, 2) === 1`（唯一解核心验收） |
| AC-4 | `difficulty` 非三档 → 400 `INVALID_DIFFICULTY` |
| AC-5 | 相同 `seed` → 相同 `board`/`solution`；不同 `seed` → 结果不同；缺省 `seed` 返回合法结果 |
| AC-6 | easy/medium/hard 的 `clues` 落在各自区间且三档互不重叠 |
| AC-7 | `validate(合法完整解) → valid=true` |
| AC-8 | 含行/列/宫冲突的盘面 → `valid=false` + 对应 `reason` 与位置 |
| AC-9 | 含空格盘面 → `valid=false, reason=NOT_FULL` |
| AC-10 | `board` 非 81 长或含 0–9 外值 → 400 `INVALID_BOARD` |

> 生成侧验证建议：easy/medium/hard 各跑 ≥20 次生成，断言「必合法、必唯一解、clues 落区间、耗时上界（如单次 < 200ms）」。唯一解计数函数本身先用「已知唯一解题、已知多解题、已知无解题」三组固定样本做正确性基准测试，再用于生成器的随机回归。

### 4.2 验证命令（沿用项目现有脚本）

```bash
npm install
npm run build      # tsc 严格模式
npm test           # 前置：test 脚本改为 node --test dist/test/（发现全部用例）；预期现有 25 项 + 新增数独项全部通过
PORT=3000 node dist/src/main.js   # smoke：curl 两端点 + 浏览器实测前端
```

> 实现约束：现有 `package.json` 的 `test` 脚本为 `node --test dist/test/app.test.js`（仅指名一个文件），若按原样不改，新增 `dist/test/sudoku.test.js` 不会被 `npm test` 执行。实现节点必须同步将 `test` 脚本改为 `node --test dist/test/`（目录发现），否则验证计划 4.1 的自动化测试不会真正跑起来。

### 4.3 前端验证（AC-11 ~ AC-21，实现/评审节点以真实浏览器实测）

- 入口与导航：根路径出现「记忆卡片」「数独」tab，切换后共享主题变量与布局。
- 交互：鼠标 / 触摸 / 键盘（方向键 + 1–9 + 退格/删除）选格填数；笔记模式切换；冲突/错误高亮；撤销；提示（默认 3 次，Q1）；暂停/继续。
- 状态：计时、完成结算、刷新后从 localStorage 恢复（盘面/笔记/计时/提示余量）。
- 响应式：375px 宽无横向溢出、可正常选格填数。

### 4.4 交付与流转约束

- 本节点仅产出 `design.md`（工作区相对 `main` 仅 `design.md` 为设计节点改动；`requirement.md` 为上游节点改动），**不开始编码**、不提交、不建 PR（与上游「以工作区为事实来源」约定一致）。
- 实现节点按本设计落地 `src/sudoku.ts`、`validation.ts`、`main.ts`、`public/index.html`、`test/sudoku.test.ts`、`package.json`（test 脚本），并以 4.1/4.2/4.3 为依据验证。
