# 实现报告 — 西蒙说（Simon Says）专注力训练小游戏

## 0. 结论摘要

依据 `requirement.md` 与 `design.md`，在现有 Fastify + TypeScript 单服务站点内新增「西蒙说」小游戏，作为专注力训练模块，与已有的记忆卡片（翻牌配对）区分。采用**纯前端游戏**方案：序列生成、亮起播放、复现判定、得分与最佳成绩全部在浏览器内完成；后端不新增 API、不新增数据表，仅新增 1 个静态路由 `GET /simon`。

- 交付物：新增 `public/simon.html`；修改 `src/main.ts`、`public/index.html`、`test/app.test.ts`。
- 后端自动化测试 28/28 通过；前端 AC-3~AC-12 经真实浏览器（agentflow-browser）逐条验证通过。
- 破坏性变更：无。既有记忆卡片功能与既有测试全部保留通过。

## 1. 交付物清单

| 文件 | 变更 | 说明 |
|---|---|---|
| `public/simon.html` | 新增 | 西蒙说单页（内联 CSS/JS，镜像 `index.html` 单文件模式） |
| `src/main.ts` | 修改 | 读取 `simon.html` 并在 `registerStatic` 内、通配 `/*` 之前注册精确路由 `GET /simon` |
| `public/index.html` | 修改 | 顶部新增统一导航条（记忆卡片 ↔ 西蒙说） |
| `test/app.test.ts` | 修改 | 新增 3 条集成测试（T1/T2/T3） |

## 2. 关键实现细节

### 2.1 后端（`src/main.ts`）

- 在 `INDEX_HTML` 旁并列新增 `const SIMON_HTML = readFileSync(join(PUBLIC_DIR, 'simon.html'), 'utf-8');`。
- 在 `registerStatic` 内、`app.get('/*')` 通配路由**之前**注册：
  ```ts
  app.get('/simon', async (_req, reply) => {
    return reply.type('text/html; charset=utf-8').send(SIMON_HTML);
  });
  ```
- 理由：`/*` 通配会把 `/simon` 当作 `public/simon` 文件读取而 404；精确路由先注册消除歧义（T3 已验证）。

### 2.2 统一导航（`public/index.html` + `public/simon.html`）

- 两页顶部内联同一段最小导航条（站点无前端构建/模板，重复约 5 行片段为最小成本）：
  ```html
  <nav class="site-nav" aria-label="游戏导航">
    <a href="/" class="nav-link">记忆卡片</a>
    <a href="/simon" class="nav-link">西蒙说</a>
  </nav>
  ```
- 导航条复用 `:root` 设计变量（色板/字体/阴影），保证两页视觉统一。数独无实现代码（A2），不入导航、不阻塞。

### 2.3 前端游戏（`public/simon.html`）

- **4 色块**：红 `#ef4444`、绿 `#22c55e`、蓝 `#3b82f6`、黄 `#f59e0b`，每块内加形状符号（●/▲/■/★）作为色弱可选增强。
- **布局**：桌面/移动端统一 2×2 网格 `grid-template-columns: repeat(2, minmax(96px, 150px))`，适配 375px 视口（AC-10 已验证）。
- **三态视觉**（AC-9）：普通（`filter: brightness(.82)`）→ 亮起（`.lit`：加亮 + 外发光）→ 按下（`.pressed`：缩放 + 高亮），使用独立样式类而非 `:hover`。
- **状态机**：`idle → playing（播放锁）→ replaying → over`。
- **回合循环**：
  1. 点「开始」→ 重置 `sequence=[]`、`round=0`、`score=0`，`nextRound()`。
  2. `nextRound()`：`round += 1`，随机追加一个颜色，进入 `playing`。
  3. 播放：每个块亮起 500ms、间隔 300ms；期间按钮 `disabled`（播放锁），点击一律不判定（AC-3）。
  4. 播放结束进入 `replaying`，解锁点击，`inputIndex=0`。
  5. 复现：点击与 `sequence[inputIndex]` 比对；全部正确 → `score = round`，进入下一轮（AC-4）；任一错误 → `gameOver()`，更新最佳成绩（AC-5）。
  6. `over`：「重新开始」按钮重置并开始新局（AC-8）。
- **得分口径**：第 N 轮出错时局得分 = N − 1；第 1 轮即错得分为 0（AC-6）。
- **持久化**：localStorage key `simon.bestScore`，读写均 try/catch 包裹（隐私模式降级不崩溃）；首次游玩显示「—」（AC-7）。

## 3. 验证结果（真实执行）

### 3.1 构建与自动化测试

| 命令 | 结果 |
|---|---|
| `npm install` | 成功 |
| `npm run build`（tsc） | 通过，无类型错误 |
| `npm test` | **28/28 通过，0 失败**（node --test） |

新增 3 条集成测试：
- **T1** `GET /simon` 返回 200 + `content-type: text/html` + body 含「西蒙说」、≥4 个 `data-color` 标记、`id="startBtn"`、`id="score"`、`id="bestScore"`。
- **T2** `GET /` 仍返回 200 且 body 含「记忆卡片」与 `href="/simon"`（导航条新增不破坏根页）。
- **T3** `/simon` 返回 200（不被通配吞掉）；`/simon-nonexistent` 仍走通配返回 404（静态兜底/穿越防护回归）。

既有 25 条测试（记忆卡片 AC-1~AC-14 + 回归-1~5）全部保留通过，确认无破坏性变更。

### 3.2 浏览器验证（agentflow-browser，真实 Chromium）

服务以 `PORT=3123 node dist/src/main.js` 启动，curl 冒烟确认 `/simon`、`/`、`/healthz` 均 200。

| 验收标准 | 验证结果 |
|---|---|
| AC-1 入口与导航 | `/simon` 页导航条含「记忆卡片」「西蒙说」两链接；点击互跳均成功（`/` ↔ `/simon`），两页共享色板/字体/布局 |
| AC-2 页面加载 | `/simon` 200，渲染 4 个颜色块 + 开始按钮 + 本轮得分/最佳成绩展示（截图 `simon-page.png`） |
| AC-3 开始与播放 | 点击开始后按钮进入 `disabled` 播放锁，亮起日志正确记录序列；播放期间点击被忽略（验证脚本中过早点击未产生判定） |
| AC-4 复现正确 | 第 1 轮正确复现后得分 0→1，进入第 2 轮，序列长度 1→2（亮起日志 `[blue]` → `[blue, red]`） |
| AC-5 复现错误 | 第 2 轮点击错误色 → 游戏结束，提示「顺序错了，游戏结束」，展示得分并更新最佳成绩 |
| AC-6 得分口径 | 第 2 轮错 → 局得分 = 1（= N−1）；第 1 轮错 → 局得分 = 0 |
| AC-7 最佳成绩持久化 | 得分 1 后刷新页面，最佳成绩仍显示 1（localStorage 生效） |
| AC-8 重新开始 | 游戏结束后按钮变「重新开始」，点击后得分归 0、进入新一轮播放 |
| AC-9 颜色块可用性 | 4 个可点击块 + 形状符号；三态样式类 `.lit`/`.pressed` 已定义并生效 |
| AC-10 响应式 | 375×667 视口下 2×2 网格（两列 141px、两行），四个块 bounding box 可点 |
| AC-11 无声音依赖 | 页面未引入任何音频资源，静音可完整游玩 |
| AC-12 玩法区分 | 纯前端顺序记忆判定（`sequence` 数组比对），不调用记忆卡片后端 `/api/v1/*` 翻牌逻辑 |

## 4. 范围与限制

1. 后端仅新增 `/simon` 静态路由，不新增 API/数据表/鉴权；游戏判定在浏览器内，无权威后端判定（符合范围外「作弊防护」）。
2. 最佳成绩为本地个人最佳（localStorage），区别于范围外的「排行榜」（多用户排名）。
3. 数独在当前仓库无实现代码（A2），未纳入导航、未阻塞。
4. 未推送、未建 PR、未合并；代码改动全部位于 `./fluffy-spoon` 工作区。

## 5. 复跑方式

```bash
cd fluffy-spoon
npm install
npm run build
npm test
PORT=3000 node dist/src/main.js   # 浏览器访问 http://localhost:3000/simon
```
