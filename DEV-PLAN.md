# DEV-PLAN — 深度优化方案落地任务清单

> 依据：《高考六科学习礼包-深度优化方案.md》（2026-12-21 审读版）
> 本文件是任务索引与**完成状态**；每个任务点 = 一次代码提交（提交信息引用任务编号）。
> 验收标准与方案的「实施路线与验收」表一一对应。
> 优先级沿用方案 §14 的工时/阶段口径：**P0** 阻断后续阶段 / **P1** 阶段内必做 / **P2** 可选或受限。

## 0. 通用约束（继承方案 §4 原则）

| 编号 | 约束 | 落地防线 |
| --- | --- | --- |
| P1 | 纯静态、不收数据不变 | CSP connect-src 白名单 10 域；AI 通道默认关且自带 Key |
| P2 | 判题只信确定性 | `js/modules/judge.js` 纯函数；AI 判定不写掌握度/错题本 |
| P3 | 题型扩展不破坏旧契约 | 旧 `type` 字段不动；新类型走 v2 字段 `qType` |
| P4 | 门禁只增不减 | 每个任务点至少带一条 `check:*` 或一条 e2e |
| P5 | 不引入惩罚性激励 | 不做 XP 排行、不做心数 |

## 1. 任务清单与完成状态

### S0 契约 v2 与判题内核（P0）— ✅ 完成

| 任务 | 优先级 | 依赖 | 内容 | 状态 | 验收证据 |
| --- | --- | --- | --- | --- | --- |
| T0.1 | P0 | — | `1.12/js/modules/judge.js` 纯函数判题内核（7 类题型） | ✅ | `scripts/test-judge.mjs` 86 例绿 |
| T0.2 | P0 | T0.1 | `DATA-SCHEMA.md` §2 增补 v2 契约 | ✅ | 文档字段名与代码一致 |
| T0.3 | P0 | T0.1 | `scripts/validate-data.mjs` 扩展 v2 校验 | ✅ | `check:data` PASS |
| T0.4 | P0 | T0.1 | `scripts/test-judge.mjs` 单测 | ✅ | 每类题型 ≥5 例 |
| T0.5 | P1 | T0.1 | `scripts/analyze-question-types.mjs` 可判占比统计 | ✅ | 改造前基线 973/1218 = 79.9% |
| T0.6 | P0 | T0.1 | `1.12/js/judge-runtime.js` 浏览器桥 | ✅ | 运行期与 Node 同一份实现 |

### S1 题型转换与填空规范化（P0）— ✅ 完成

| 任务 | 优先级 | 依赖 | 内容 | 状态 | 验收证据 |
| --- | --- | --- | --- | --- | --- |
| T1.1 | P0 | T0.1 | 填空答案规范化判分 | ✅ | `judgeFill` 单测绿 |
| T1.2 | P0 | T0.1, T0.3 | `scripts/convert-question-types.mjs` 转换器（只增 `qType`） | ✅ | 111 处新增，既有字段零改动 |
| T1.3 | P0 | T1.2 | `scripts/generate-interactive-questions.mjs` 生成 200 道四类新题型题 | ✅ | `check:qtypes` 绿 |
| T1.4 | P0 | T1.2, T1.3 | `scripts/check-question-types.mjs` 门禁 | ✅ | 占比 88.9% ≥85%，每类新题型 ≥20 |
| T1.5 | P0 | T1.3, T0.6 | `app-exam.js` 接入 v2 题型渲染与判分 | ✅ | e2e 全绿 |

### S2 学习循环（P1）— ✅ 完成

| 任务 | 优先级 | 依赖 | 内容 | 状态 | 验收证据 |
| --- | --- | --- | --- | --- | --- |
| T2.1 | P1 | S1 | 随机挑战（10 题一局、薄弱加权、曝光上限、离线） | ✅ | `e2e/random-challenge.spec.js` |
| T2.2 | P1 | T2.1 | 即时反馈面板（对/错 + 解析 + 继续） | ✅ | 同上 |
| T2.3 | P1 | T2.1 | 每日目标设置与仪表盘进度条 | ✅ | 同上（第二例） |
| T2.4 | P2 | T2.1 | 学习路径视图（推荐序列画成节点） | ✅ | `e2e/learning-path-nodes.spec.js` |

### S3 我的题包（P0）— ✅ 完成

| 任务 | 优先级 | 依赖 | 内容 | 状态 | 验收证据 |
| --- | --- | --- | --- | --- | --- |
| T3.1 | P0 | T0.1 | IndexedDB 存储层 + localStorage 兜底 | ✅ | `e2e/user-pack.spec.js` |
| T3.2 | P0 | T3.1, T0.3 | 手建题表单（与 `check:data` 同款校验） | ✅ | `scripts/test-user-pack.mjs` 72 例 |
| T3.3 | P0 | T3.1 | 粘贴 / 文件（CSV·JSON）导入 | ✅ | 同上 |
| T3.4 | P0 | T3.2, T3.3 | 预览页（必经，点「全部收录」才入库） | ✅ | e2e |
| T3.5 | P1 | T3.4 | 导出贡献包（`check:contrib` 可合并） | ✅ | 同上 |
| T3.6 | P1 | T3.4 | 与官方题同流水线练习，来源标「我的题包」 | ✅ | e2e 断言不污染官方掌握度 |

### S4 分享（P1）— ✅ 完成（SW 侧 POST 未做）

| 任务 | 优先级 | 依赖 | 内容 | 状态 | 验收证据 |
| --- | --- | --- | --- | --- | --- |
| T4.1 | P1 | — | `navigator.share()` 分享出（降级复制） | ✅ | `e2e/share.spec.js` |
| T4.2 | P1 | T3.3 | `manifest.json` 加 `share_target` | ✅ | `check:share-target` 绿 |
| T4.3 | P1 | T4.2 | 安卓 `ACTION_SEND`（text/plain、image/*、application/pdf） | ⚠️ | 清单已声明；**MainActivity 未接线**，extras 会被丢弃 |
| T4.4 | P1 | T4.2 | 冷启动参数 + 热启动事件双路径 | ✅ | e2e（web-share 事件；SW 侧 `share` 事件未实现） |

### S5 存储迁移、CSP、AI 拆题（P2）— ✅ 完成

| 任务 | 优先级 | 依赖 | 内容 | 状态 | 验收证据 |
| --- | --- | --- | --- | --- | --- |
| T5.1 | P1 | T3.1 | IndexedDB 迁移（错题本 / SM-2 / 词汇进度） | ✅ | `e2e/storage-migration.spec.js`；只搬不删可回退 |
| T5.2 | P2 | T5.1 | 备份快照导出/导入与旧快照兼容 | ✅ | 既有 `check:contrib` / datasync 单测覆盖 |
| T5.3 | P2 | — | CSP `connect-src` 收紧到白名单 | ✅ | `check:csp-allowlist` 绿（裸 `https:` 已移除） |
| T5.4 | P2 | T3.4 | AI 拆题（可选、默认关、用户自带 Key、严格 JSON 协议） | ✅ | `check:ai-ingest` 绿；`test-ai-ingest` 90 例 |
| T5.5 | P2 | T5.4 | 厂商预设 + Key 本地加密（WebCrypto AES-GCM） | ✅ | 同上 |

### S6 工程卫生与收口（P1）— ✅ 完成

| 任务 | 优先级 | 依赖 | 内容 | 状态 | 验收证据 |
| --- | --- | --- | --- | --- | --- |
| T6.1 | P2 | — | 成就改声明式阈值表 + 文案去标签化 | ✅ | `check:achievements` 绿 |
| T6.2 | P2 | — | `button.primary.hard` 令牌（硬底边、50ms 按压、尊重 reduced-motion） | ✅ | `--btn-hard-*` 令牌 + `.btn-hard`；`check:md3`/`check:theme` 放行 |
| T6.3 | P1 | 全部 | README 六段式导航 + 版本与 SW 缓存号递增 | ✅ | v1.12.0 / `hspcb-v39`；`check:version` 绿 |

## 2. 全局验收（方案 §14）

| 项 | 结果 |
| --- | --- |
| `npm run verify`（25 道门禁 + 18 组单测 + 冒烟 77 项） | ✅ 全绿，exit 0 |
| `npm run test:e2e`（Chromium / Firefox / WebKit） | ✅ 171 用例通过（5.9 分钟） |
| `npm run build:pages` 构建 | ✅ 174 个产物文件 |
| 可自动判分题占比 | ✅ 88.9%（1261/1418，改造前 79.9%） |
| 四类新题型题量 | ✅ 多选 60 / 判断 60 / 匹配 20 / 排序 60 |

## 3. 未完成项（诚实清单）

| 项 | 原因 | 影响 |
| --- | --- | --- |
| T4.3 安卓 Intent extras 接线 | `MainActivity.java` 不在本轮改动范围 | 安卓「分享到本应用」拿不到 extras；可用路径是「分享 → 打开网页 → URL 带参」 |
| T4.4 SW 侧 `share` 事件 | `manifest` 用 GET share_target，未实现 SW 的 POST/文件接收 | 分享图片 / PDF 进不来，只能收文本与链接 |
| 短文改错题转判断题 | 方案 §5.2 设想转成 true/false 集合，但题库答案只有「错误词 -> 正确词」，缺句子级定位 | 改为 `fill` + `judgeMode=corrections`（token 包含判分），确定性等价、判据不同 |
| 默写题 / 作文 / 书面表达自动判分 | 参考答案主观且多空，无确定性判据 | 保持自评（方案 §5.2 亦如此） |
| AI 拆题的厂商真实调用 | 无真实 API Key，未发起真实请求 | e2e 全部用页内 fetch 桩伪造响应 |
| 200 道派生题的学科审校 | 机械派生，需学科教师抽查（方案 §15 风险项） | 答案唯一可判，但未人工审校 |
| GitHub Release / APK 发布 | 需授权推 tag 与发版 | 版本号与产物已就绪，待发布动作 |
