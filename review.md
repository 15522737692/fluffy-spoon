# 独立评审报告 — 西蒙说（Simon Says）专注力训练小游戏

## 评审结论：PASS（附 1 项 MEDIUM 缺陷，非阻断）

`public/simon.html`、`src/main.ts`、`public/index.html`、`test/app.test.ts` 的改动经独立核验，构建、测试与路由冒烟均真实通过；AC-1~AC-12 所要求的能力在代码层均可追溯。发现 1 项 MEDIUM 缺陷（开始按钮无重入防护，双击可并发触发多路播放循环），属健壮性/交互完整度问题，不违反验收标准硬性要求，故不判 REJECT，判 **PASS**，缺陷与修复建议如下。

---

## 一、核验结果（本轮真实执行）

| 项 | 结果 |
|---|---|
| 交付物 | `public/simon.html`（新增）、`src/main.ts`（+6）、`public/index.html`（+32）、`test/app.test.ts`（+33）均存在且内容与实现报告一致 |
| `npm run build`（tsc 严格模式） | 通过，exit 0，无类型错误 |
| `npm test` | **28/28 通过**（25 条既有记忆卡片测试 + 新增 T1/T2/T3），0 失败 |
| 路由冒烟（`PORT=3999 node dist/src/main.js`） | `GET /simon` → 200，`GET /` → 200，`GET /healthz` → 200 |

新增测试核对：
- **T1** `/simon` 200 + `text/html` + 含「西蒙说」、≥4 个 `data-color`、`startBtn`、`score`/`bestScore`。
- **T2** `/` 仍 200 且含「记忆卡片」与 `href="/simon"`（导航不破坏根页）。
- **T3** `/simon` 不被通配 `/*` 吞掉；`/simon-nonexistent` 仍走通配返回 404（`NOT_FOUND`）。

后端改动核对：
- `src/main.ts:220` 并列读取 `SIMON_HTML`；`src/main.ts:229-231` 在通配 `/*`（`main.ts:234`）**之前**注册精确路由 `GET /simon`，路由优先级正确，无被吞风险。
- 未新增 API/数据表，符合「纯前端判定」边界。

前端逻辑核对（对应 AC）：
- 4 色块（红/绿/蓝/黄 + ●/▲/■/★ 形状符号色弱增强），2×2 网格 `minmax(96px,150px)` 适配 375px 视口（AC-9/AC-10）。
- 状态机 `idle → playing（播放锁）→ replaying → over`；播放期间 `setPadsEnabled(false)` 禁用色块，`onPadClick` 以 `status !== 'replaying'` 拦截（AC-3）。
- 得分口径：复现正确 `score = round`（=序列长度）；第 N 轮错 = N−1（`score` 未在本轮 +1，`gameOver` 直接用当前 `score`）（AC-4/AC-6）。
- localStorage `simon.bestScore` 读写均 try/catch 降级，首次显示「—」（AC-7）。
- 无任何音频资源引用（AC-11）；判定为前端 `sequence` 数组比对，不触碰 `/api/v1/*`（AC-12）。

---

## 二、缺陷（按严重程度）

### MEDIUM-1 开始按钮无重入防护：播放/复现阶段重复点击「开始/游戏中…」会并发触发多路播放循环

- **位置**：`public/simon.html:284-293`（`start()` 无状态守卫）、`:296`（`startBtn` 监听器始终可用）、`:244-249`（`nextRound()` 未 await 即被 `start()` 调用）、`:280`（正确后 `setTimeout(() => nextRound(), 600)` 未保存句柄）
- **现象（代码可复现）**：`startBtn` 全程未 `disabled`，`start()` 也无 `if (status === 'playing') return` 之类的守卫。双击「开始」（或播放中/复现中点击文本为「游戏中…」的按钮）时，第一次调用尚未结束即触发第二次 `start()` → `nextRound()`，两个 `playSequence()` 异步循环并发运行：`round` 与 `sequence` 被二次推进，`.lit` 亮起互相叠加，最终两个循环各自把 `status` 置为 `replaying`，玩家看到与实际判定的 `sequence` 不一致的亮起，可导致「按看到的顺序点却判错」的困惑状态。
- **影响**：主路径（单击开始、正常游玩）不受影响，全部 AC 可过；但双击这一自然交互即可进入错乱态，属健壮性/交互完整度缺陷，非崩溃。
- **修复建议**（择一或组合）：
  1. `start()` 开头加守卫：`if (status === 'playing') return;`，并在 `playing`/`replaying` 期间对 `startBtn` 设 `disabled`，`gameOver()` 后再启用；
  2. `start()` 改为 async 并保存/取消进行中的 `playSequence` 与 `nextRound` 定时器句柄，重启时先 `clearTimeout`；
  3. 至少保证 `nextRound()` 在 `start()` 中被 `await`，并引入「当前局代次」（generation id）使旧播放循环在结束时自弃，避免跨局写 `status`。

---

## 三、已确认无问题的要点

1. 路由顺序正确，`/simon` 精确路由先于 `/*` 通配（T3 已验证）。
2. 导航条在两页重复内联约 5 行，属站点无构建/模板下的最小成本实现，视觉复用 `:root` 变量，两页风格统一（AC-1）。
3. 纯前端判定、localStorage 本地最佳成绩、无声音依赖，均符合需求范围（Out of Scope 已排除排行榜/账号/多人/声音合成/权威后端判定）。
4. 数独无实现代码（A2），未纳入导航，已如实声明，不阻塞。

## 四、结论

**PASS**。构建（exit 0）、测试（28/28）、路由冒烟（`/simon`/`/`/`/healthz` 均 200）均真实通过；AC-1~AC-12 在代码与测试层面可追溯，无破坏既有记忆卡片功能的证据。唯一缺陷 MEDIUM-1（开始按钮重入）不违反验收硬性要求，不构成阻断，建议在后续迭代按上述建议加固。
