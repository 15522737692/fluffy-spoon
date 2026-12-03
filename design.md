# 方案设计 — 西蒙说（Simon Says）专注力训练小游戏

## 0. 结论摘要

- **纯前端游戏**：序列生成、亮起播放、复现判定、得分与最佳成绩全部在浏览器内完成；后端不新增 API、不新增数据表。
- **后端仅新增 1 个静态路由** `GET /simon`，复用现有 `registerStatic` 模式。
- **站点新增最小统一导航**（记忆卡片 ↔ 西蒙说），补齐任务书 AC-1 要求（仓库现状无导航，见 A2）。
- 交付物：新增 `public/simon.html`；修改 `src/main.ts`、`public/index.html`、`test/app.test.ts`。

## 1. 最小实现方案

### 1.1 文件变更清单

| 文件 | 变更 | 说明 |
|---|---|---|
| `public/simon.html` | 新增 | 西蒙说单页（内联 CSS/JS，镜像 `index.html` 单文件模式） |
| `src/main.ts` | 修改 | 读取 `simon.html` 并在 `registerStatic` 内注册 `GET /simon` |
| `public/index.html` | 修改 | 顶部新增最小统一导航条（记忆卡片 / 西蒙说） |
| `test/app.test.ts` | 修改 | 新增 `/simon` 路由集成测试 + 根路由回归 |

### 1.2 后端改动（`src/main.ts`）

1. 在顶部与 `INDEX_HTML` 并列新增：
   ```ts
   const SIMON_HTML = readFileSync(join(PUBLIC_DIR, 'simon.html'), 'utf-8');
   ```
   （`simon.html` 必须与代码同批提交，否则模块加载期 `readFileSync` 抛错，与现有 `INDEX_HTML` 一致。）
2. 在 `registerStatic` 内、`app.get('/*')` 通配路由**之前**注册精确路由：
   ```ts
   app.get('/simon', async (_req, reply) => {
     return reply.type('text/html; charset=utf-8').send(SIMON_HTML);
   });
   ```
   理由：`/*` 通配会把 `/simon` 当作 `public/simon` 文件读取而 404；精确路由须先注册（find-my-way 静态路由优先级本高于通配，显式先注册消除歧义）。
3. `resolvePublicDir` 与 `/*` 的路径穿越防护逻辑不变；`/simon` 读固定文件，无穿越风险。

### 1.3 统一导航（最小实现，响应 A2）

- 现状仓库仅 `index.html` 单页、无导航。在**两个页面各自顶部**内联同一段最小导航条（站点无前端构建/模板，重复约 3–5 行片段为最小成本）：
  ```html
  <nav class="site-nav" aria-label="游戏导航">
    <a href="/" class="nav-link">记忆卡片</a>
    <a href="/simon" class="nav-link">西蒙说</a>
  </nav>
  ```
- 导航条复用 `:root` 设计变量（色板/字体/阴影），保证两页视觉统一。
- 数独无实现代码（A2），不入导航、不阻塞。

### 1.4 前端游戏（`public/simon.html`）

#### 视觉与布局

- 4 个颜色块（经典 Simon 配色）：红 `#ef4444`、绿 `#22c55e`、蓝 `#3b82f6`、黄 `#f59e0b`。
- 布局：桌面与移动端统一 2×2 网格 `display:grid; grid-template-columns: repeat(2, minmax(96px, 140px))`，块为方形可点击按钮，适配 375px 视口（AC-10）。
- 三态视觉（AC-9）：
  - 普通：基础色偏暗（`filter: brightness(.85)`）。
  - 亮起（播放）：基础色加亮 + 外发光（`filter: brightness(1.25)` + `box-shadow`），使用独立样式类而非 `:hover`。
  - 按下（复现）：`:active` 短暂反馈。
- 色弱可选增强（不纳入验收）：每块内加形状符号 ●/▲/■/★。

#### DOM 标记（实现与测试统一契约）

| 元素 | 标记 |
|---|---|
| 棋盘容器 | `id="simon-board"` |
| 颜色块 | `<button class="pad" data-color="red|green|blue|yellow">` |
| 开始/重开按钮 | `id="startBtn"` |
| 本轮得分 | `id="score"` |
| 最佳成绩 | `id="bestScore"` |
| 状态提示 | `id="hint"` |

#### 状态机（浏览器内 JS）

```ts
status: 'idle' | 'playing' | 'replaying' | 'over'
sequence: number[]   // 颜色索引序列，长度 = 当前轮次
round: number        // 当前轮次 = 序列长度
score: number        // 局得分 = 成功复现的最大序列长度
inputIndex: number   // 复现阶段已正确输入的个数
bestScore: number    // localStorage 持久化
```

#### 回合循环

1. `idle`：点击「开始」→ 重置 `sequence=[]`、`round=0`、`score=0`，调用 `nextRound()`。
2. `nextRound()`：`round += 1`，用 `Math.random()` 随机追加一个颜色到 `sequence`，进入 `playing`。
3. 播放（`playing`）：用 `setTimeout`/`async sleep` 依次点亮 `sequence` 每个块（亮起约 500ms，间隔约 300ms）；期间置播放锁，点击一律忽略（AC-3）。
4. 播放结束进入 `replaying`，`inputIndex=0`，解锁点击。
5. 复现（`replaying`）：点击块与 `sequence[inputIndex]` 比对：
   - 相同 → `inputIndex += 1`；当 `inputIndex === round` → `score = round`，短暂提示后 `nextRound()`（AC-4，序列长度 +1）。
   - 不同 → `status='over'`，`bestScore = max(bestScore, score)` 写 localStorage，展示「本轮得分 / 最佳成绩」（AC-5）。
6. `over`：「重新开始」按钮 → 回到步骤 1（AC-8）。

#### 得分与持久化

- 得分口径：第 N 轮出错时局得分 = N − 1（成功复现的最大序列长度）；第 1 轮即错得分为 0（AC-6）。
- 最佳成绩：历史各局最高局得分，localStorage key 建议 `simon.bestScore`；首次游玩显示 0 或「—」（AC-7）。
- localStorage 读写均 `try/catch` 包裹：隐私模式/禁用存储时优雅降级（仅不持久化，不崩溃）。

#### 技术要点

- 播放锁：`isPlaying` 布尔 + 点击处理器首行判空，保证播放期间点击不判定。
- 随机：`Math.random()` 即可（前端游戏无 seed 可复现需求，与记忆卡片后端 seed 洗牌场景不同）。
- 无声音依赖（AC-11）：不引入音频；「声音合成」明确排除。
- 玩法区分（AC-12）：为顺序记忆（亮起序列复现），完全独立于记忆卡片后端翻牌判定逻辑。

## 2. 接口影响

| 项 | 变更 | 说明 |
|---|---|---|
| `GET /simon` | 新增 | 返回 200 `text/html` 西蒙说页面，无鉴权 |
| `GET /` | 不变（内容微调） | 记忆卡片页仅新增导航条，无契约变化 |
| 现有 REST API（`/api/v1/*`） | 无变化 | 不新增、不修改、不删除 |
| 数据层 / 表结构 | 无变化 | 不新增数据库表或字段 |
| 传输格式 | 无变化 | 仍为 REST/JSON；游戏逻辑纯前端，无新传输 |

- **破坏性变更：无**。全部为新增/微调，不影响记忆卡片既有功能与既有测试。
- 路径兼容：`/simon` 与 `/healthz`、`/api/v1/*`、`/` 无冲突。

## 3. 风险与应对

| 风险 | 影响 | 应对 |
|---|---|---|
| A2 统一导航不存在（仅 memory-card 单页，数独无实现） | AC-1「复用统一导航」无法直接满足 | 新增最小导航条（记忆卡片 + 西蒙说）；数独无代码不入导航，记 A2 不阻塞 |
| 通配路由 `/*` 吞掉 `/simon` | `/simon` 返回 404 | 精确路由先于通配注册 + 集成测试断言 200 |
| 播放期间误触发判定（时序/双击） | 破坏 AC-3 | 播放锁 + 点击处理器首行判空；亮起用独立样式类 |
| localStorage 不可用（隐私模式/禁用存储） | 最佳成绩无法持久化 | 读写 try/catch，降级为「仅本局展示」，不崩溃 |
| 纯颜色区分对色弱不友好 | 可用性 | 可选增强：每块加形状符号；AC 未要求，不纳入验收 |
| `setTimeout` 时序在移动端漂移 | 亮起节奏轻微不准 | 亮起/间隔留余量（500ms/300ms），不追求精确 |
| 前端判定逻辑无后端自动化覆盖 | 回归风险 | 后端只测路由；前端 AC-3~AC-12 用浏览器（agentflow-browser / `verify` 技能）逐条验证，见第 4 节 |
| PRD 不可达（A1） | 需求可能不完整 | 以任务书文字为准，已记 A1；若 PRD 含额外约束需人工确认 |

## 4. 验证计划

验证命令：

```bash
npm install
npm run build
npm test
```

### 4.1 自动化集成测试（`test/app.test.ts` 新增）

- **T1** `GET /simon` 返回 200，`content-type` 为 `text/html`，body 含「西蒙说」、含 ≥4 个 `data-color` 标记、含 `id="startBtn"`。
- **T2** `GET /` 仍返回 200 且 body 含「记忆卡片」（回归：导航条新增不破坏根页）。
- **T3** `GET /simon` 不被通配吞掉（返回 200 而非 404）；`GET /simon-nonexistent` 仍走通配返回 404（静态兜底/穿越防护回归）。

### 4.2 AC 映射与验证方式

| 验收标准 | 验证方式 |
|---|---|
| AC-1 入口与导航 | T1/T2 + 浏览器点导航互跳 |
| AC-2 页面加载（`/simon` 200 + 4 色块 + 开始 + 得分展示） | T1（后端）+ 浏览器加载断言 |
| AC-3 开始与播放（亮起 400–600ms、播放期点击不判定） | 浏览器验证 |
| AC-4 复现正确（全部正确 → 序列 +1） | 浏览器验证 |
| AC-5 复现错误（结束 + 展示得分 + 更新最佳） | 浏览器验证 |
| AC-6 得分口径（第 N 轮错 = N−1） | 浏览器验证 |
| AC-7 最佳成绩持久化（刷新保留 / 首次显示 0 或「—」） | 浏览器验证 |
| AC-8 重新开始 | 浏览器验证 |
| AC-9 颜色块可用性（≥4 块、三态可区分） | 浏览器验证 |
| AC-10 响应式（375×667 下 2×2 可点） | 浏览器视口验证 |
| AC-11 无声音依赖（静音可玩） | 浏览器静音验证 |
| AC-12 玩法区分（顺序复现，非翻牌） | 浏览器验证 + 代码审查（不依赖后端判定） |

- 前端 AC-3~AC-12 依赖浏览器环境，由下游实现节点用浏览器（agentflow-browser / `verify` 技能）逐条人工或脚本验证；本节点在设计层明确验证口径与 DOM 契约。
