# 独立评审报告 — 数独（Sudoku）网页小游戏（与记忆卡片同站）

## 评审结论：PASS（无阻断缺陷，附 2 项低严重度残留）

上一轮评审 REJECT 的 **1 项阻断级前端缺陷（触摸 / 纯鼠标无法填数）** 已修复，连带修复的暂停遮罩 `display:flex` 覆盖 `hidden` 属性问题一并消除；S2/S3/S4 三项加固亦属实落地。本轮对本节点（独立评审）真实执行了构建、测试、2000 种子规模生成回归与真实 Chromium 前端走查，未发现新的阻断或中等严重度缺陷，判 **PASS**。

---

## 一、核验结果（本轮真实执行，非采信上游）

| 项 | 命令 / 方式 | 结果 |
|---|---|---|
| 构建 | `npm run build`（tsc 严格模式） | 通过，exit 0，0 类型错误 |
| 测试 | `npm test`（`build` + `node --test dist/test/`） | **42/42 通过，0 失败**（25 记忆卡片 + 17 数独） |
| 生成唯一解回归 | 额外探针：easy/medium/hard 各 2000 个 seed 调 `generatePuzzle` | **fallback=0，outOfRange=0，nonUnique=0，单次最慢 73ms** |
| 端点 smoke | `node dist/src/main.js` + curl | `/healthz` 200；`POST /sudoku/puzzles` 201 clues=42；非法难度 400 `INVALID_DIFFICULTY`；`POST /sudoku/validate` 非法盘面 400 `INVALID_BOARD` |
| 前端实测 | 真实 Chromium（Playwright MCP） | 见下「前端实测实录」 |

### 1.1 前端实测实录（真实浏览器，PORT=3998）

| AC | 实测结果 |
|---|---|
| AC-11 站点入口 | 根路径标题「小游戏合集 · 记忆卡片 / 数独」，导航含「记忆卡片」「数独」tab，切换正常、共享主题 |
| AC-12 选格与填数 | 鼠标点选格 → 点屏幕数字键盘「5」填入 cell0=5（选中高亮）；方向键右移选中 cell1；键盘「7」填入 cell1=7 |
| AC-13 候选数（笔记） | `N` 切换「笔记：开」；点 numpad「3」在空格记笔记，3×3 小格渲染，仅「3」可见 |
| AC-14 冲突高亮 | 向空格填入同行给定数字（copy 8）→ `.conflict` 共 3 格被高亮 |
| AC-15 错误高亮 | 「错误高亮」开关后 `.error` 命中 1 格（与解不符），默认关闭 |
| AC-16 撤销 | 填 7 后按 `U`，cell1 恢复为空 |
| AC-17 提示 | `H` 后选中格填入正确值 2，提示 3→2 |
| AC-18 暂停/继续 | 暂停后遮罩「已暂停」`display:flex` 覆盖棋盘、状态「已暂停」、按钮变「继续」；未暂停时遮罩 `display:none`（**S1 连带修复已生效**） |
| AC-20 进度恢复 | 刷新后「已恢复上次进度」，board/notes/hintsLeft(2)/selected(首个空格)/history(3 条) 均恢复 |
| 损坏存档 | 注入 `solution[0]=0` 后刷新 → localStorage 被清空（`null`），状态回「—」，提示回 3（**S2 生效**） |
| AC-21 响应式 | 375px 视口 `scrollWidth===clientWidth`，无横向溢出，可正常选格填数 |

---

## 二、上轮 REJECT 修复核验

| 上轮缺陷 | 本轮结论 | 证据 |
|---|---|---|
| **S1（阻断）触摸/纯鼠标无法填数** | **已修复** | 屏幕数字键盘 `#sudokuNumpad`（1–9 + 擦除）点击调 `setValue`/`erase`；真实鼠标点击填数、键盘填数均通过 |
| S1 连带：`.sudoku-mask` 始终覆盖棋盘拦截点击 | **已修复** | CSS 补 `.sudoku-mask[hidden]{display:none}`；实测未暂停时 `maskHidden=true`/`display:none`，暂停时 `flex` |
| S2（中）存档恢复未校验 solution/givens/notes | **已修复** | `loadProgress` 校验 solution(1–9)/givens(boolean+给定格必有值)/notes(1–9)/难度三档；损坏存档注入后 `clearProgress()` 丢弃并回初始态 |
| S3（低）恢复后 selected 空 / 历史不持久化 | **已修复** | `history` 纳入 `saveProgress`（限 200）+ `loadProgress` 恢复；恢复后 `selected` 取第一个空格 |
| S4（信息）计时漂移 | **已修复** | 绝对时间差 `frozenMs + (Date.now() - runStartAt)`，暂停冻结/继续恢复 |

---

## 三、后端算法核验（本轮新增 2000 种子规模验证）

- `generatePuzzle` 采用「完整解 → 逐格挖洞 → 唯一解校验」减法式生成，`digToTarget` 逐格以 `countSolutions(board, 2)===1` 才保留移除，保证唯一解；`MAX_ATTEMPTS=20` 超限兜底返回 81 clues 完整解（理论不可达）。
- 三档难度 6000 次生成零 fallback、零越界、零多解，`CLUE_RANGES`（easy 40–45 / medium 33–39 / hard 27–32）互不重叠、单调递减，符合 A1/AC-6。
- `validate` 先查冲突（行→列→宫固定顺序，返回首个 `ROW`/`COLUMN`/`BOX` 及位置）再查未填满（`NOT_FULL`），语义与 requirement AC-7~AC-10 一致。
- `assertBoard` 校验 81 长 + 0–9 整数（拒绝非整数/越界/非数组），非法抛 `INVALID_BOARD` 经 `setErrorHandler` 映射为 400。
- 端点无状态、不触碰 `InMemoryDatabase`，`Database` 接口与记忆卡片既有端点零变更（无破坏变更）。

---

## 四、残留缺陷（低严重度，均不阻断）

### LOW-1 `loadProgress` 恢复 `history` 时未校验 `prevValue`

- **位置**：`public/index.html` `loadProgress()`（`state.history` 过滤逻辑，约 511–516 行）
- **现象**：恢复存档时对历史项校验了 `index`（0–80 整数）与 `prevNotes`（1–9 整数数组），但**未校验 `prevValue`**。若 localStorage 被手工篡改写入 `prevValue=1.5`/`-5`/非数字字符串，撤销时会将其写回 `state.board[index]`，渲染异常值并随 `saveProgress` 落库。
- **影响**：仅限手工篡改 localStorage 的本地场景；下次刷新时 `loadProgress` 对 `board` 的整体 0–9 校验会丢弃该存档（自愈），故无数据持久污染。属 S3 加固的不彻底。
- **修复建议**：历史项过滤补 `Number.isInteger(h.prevValue) && h.prevValue >= 0 && h.prevValue <= 9`（`prevValue` 为 0 表示空格，合法）。

### LOW-2 暂停时屏幕数字键盘仍可点击（空操作）

- **位置**：`public/index.html` 暂停遮罩仅覆盖 `.sudoku-wrap`（棋盘），numpad 在遮罩外
- **现象**：暂停状态下数字键盘按钮仍可点击，但 `setValue`/`erase` 开头有 `state.paused` 守卫直接返回，**无功能影响**，仅视觉上未禁用（缺 `disabled` 态）。
- **影响**：纯 UX 观感问题，不影响正确性。
- **修复建议**：`renderStats` 或暂停切换时同步设置 numpad 按钮 `disabled` 状态（可选）。

---

## 五、结论与建议

**PASS**。上轮 REJECT 的阻断级缺陷（触摸/鼠标无法填数）及连带遮罩问题已真实修复并经真实浏览器验证；后端题目生成「唯一解保证」经 6000 次规模回归确认零异常；构建与 42 项测试全绿。残留仅 LOW-1/LOW-2 两项低严重度项（一处存档历史校验不彻底、一处暂停态观感），均不构成阻断。

### 建议 implement 后续（不阻塞本次流转）

1. 按 LOW-1 补 `prevValue` 校验，使撤销历史恢复与 S3 校验口径一致。
2. 可选：按 LOW-2 在暂停态禁用 numpad 按钮。
