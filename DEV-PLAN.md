# DEV-PLAN — 深度优化方案落地任务清单

> 依据：《高考六科学习礼包-深度优化方案.md》（2026-12-21 审读版）
> 目标：把方案的 S0–S5 六个阶段拆成可执行、可验收、可追溯的任务点。
> 每个任务点 = 一次代码提交（提交信息直接引用任务编号）。
> 本文件是任务索引；验收标准与方案的「实施路线与验收」表一一对应。

## 0. 通用约束（继承方案 §4 原则）

| 编号 | 约束 | 落地防线 |
| --- | --- | --- |
| P1 | 纯静态、不收数据不变 | CSP 白名单；AI 通道默认关且自带 Key |
| P2 | 判题只信确定性 | `js/modules/judge.js` 纯函数；AI 判定不写掌握度/错题本 |
| P3 | 题型扩展不破坏旧契约 | 旧 `type` 字段不动；新类型走 v2 字段 `qType` |
| P4 | 门禁只增不减 | 每个任务点至少带一条 `check:*` 或一条 e2e |
| P5 | 不引入惩罚性激励 | 不做 XP 排行、不做心数 |

## 1. 任务清单

### S0 契约 v2 与判题内核（P0，无前置）

| 任务 | 内容 | 依赖 | 验收 |
| --- | --- | --- | --- |
| T0.1 | `1.2/js/modules/judge.js` 纯函数判题内核（7 类题型） | — | 六类判题函数各 ≥5 例单测绿 |
| T0.2 | `DATA-SCHEMA.md` §2 增补 v2 契约（qType 枚举 + 各类字段） | T0.1 | 文档字段名与代码一致，`check:data` 未知字段守卫放行 qType |
| T0.3 | `scripts/validate-data.mjs` 扩展 v2 校验 | T0.1 | 多选 answer ⊆ options；matching 左右各 ≥2 且无重复；ordering 为排列 |
| T0.4 | `scripts/test-judge.mjs` 单测 | T0.1 | `npm test` 链路内通过 |
| T0.5 | `scripts/analyze-question-types.mjs` 可判占比统计 | T0.1 | 输出占比与分型明细 |
| T0.6 | `1.2/js/judge-runtime.js` 浏览器桥（window.HSPCBJudge） | T0.1 | 运行期与 Node 同一份实现 |

### S1 题型转换与填空规范化（依赖 S0）

| 任务 | 内容 | 依赖 | 验收 |
| --- | --- | --- | --- |
| T1.1 | 填空答案规范化判分（全半角/分数/根号/上下标） | T0.1 | `judgeFill` 单测绿 |
| T1.2 | `scripts/convert-question-types.mjs` 转换器（只增 `qType`，不改旧字段） | T0.1, T0.3 | 幂等；转换前后旧字段逐字节一致 |
| T1.3 | 转换结果质检与占比复核 | T1.2 | 可判占比 ≥85%（未达标须列明剩余题型与原因） |

### S2 学习循环：随机挑战、即时反馈、每日目标（依赖 S1）

| 任务 | 内容 | 依赖 | 验收 |
| --- | --- | --- | --- |
| T2.1 | 随机挑战抽题（10 题一局，薄弱加权，曝光上限，离线可用） | S1 | e2e `random-challenge.spec.js` |
| T2.2 | 即时反馈面板（对/错 + 解析 + 继续） | T2.1 | e2e 断言面板出现且可继续 |
| T2.3 | 每日目标设置与仪表盘进度条 | T2.1 | 设置项落盘；进度条随作答变化 |
| T2.4 | 学习路径视图（推荐序列画成节点） | T2.1 | 路径视图可点进练习，列表视图保留 |

### S3 我的题包（依赖 S0）

| 任务 | 内容 | 依赖 | 验收 |
| --- | --- | --- | --- |
| T3.1 | IndexedDB 存储层 + localStorage 兜底（同步 API） | T0.1 | 单测 + e2e `storage-migration.spec.js` |
| T3.2 | 手建题表单（字段与 `check:data` 同款校验） | T3.1 | 校验错误可定位到字段 |
| T3.3 | 粘贴 / 文件（CSV·JSON）导入 | T3.1 | 解析失败有明确提示 |
| T3.4 | 预览页（必经，逐题编辑/删除，确认后才入库） | T3.2, T3.3 | 不点「全部收录」不入库 |
| T3.5 | 导出贡献包（与 `contrib/` 格式一致，可被 merge-contrib 合并） | T3.4 | `check:contrib` 绿 |
| T3.6 | 与官方题同流水线练习，来源标「我的题包」 | T3.4 | e2e `user-pack.spec.js` |

### S4 分享：Web Share 出/入 + 安卓 SEND（依赖 S3）

| 任务 | 内容 | 依赖 | 验收 |
| --- | --- | --- | --- |
| T4.1 | `navigator.share()` 分享出（降级复制链接） | — | 无 Web Share 时降级不报错 |
| T4.2 | `manifest.json` 加 `share_target`（入） | T3.3 | `check:share-target` 绿 |
| T4.3 | 安卓 `ACTION_SEND`（text/plain、image/*、application/pdf） | T4.2 | 冷/热双路径都能进导入页 |
| T4.4 | 冷启动参数 + 热启动事件双路径 | T4.3 | 热启动（App 已开）分享不丢 |

### S5 存储迁移、CSP 收紧、AI 拆题（依赖 S0/S3）

| 任务 | 内容 | 依赖 | 验收 |
| --- | --- | --- | --- |
| T5.1 | IndexedDB 迁移（错题本 / SM-2 队列 / 词汇进度优先） | T3.1 | e2e `storage-migration.spec.js`；旧数据可回退 |
| T5.2 | 备份快照导出/导入与旧快照兼容 | T5.1 | 旧快照可导入 |
| T5.3 | CSP `connect-src` 收紧到白名单 | — | `check:csp` 绿；更新源与厂商域同步维护 |
| T5.4 | AI 拆题（可选、默认关、用户自带 Key、严格 JSON 协议） | T3.4 | 失败不写入；结果必经预览 |
| T5.5 | 厂商预设 + Key 本地加密（WebCrypto AES-GCM） | T5.4 | 关闭后不发起任何外部请求 |

### S6 工程卫生与收口（依赖全部）

| 任务 | 内容 | 依赖 | 验收 |
| --- | --- | --- | --- |
| T6.1 | 成就改声明式阈值表 | — | 成就文案无「学霸/天才」类词 |
| T6.2 | `button.primary.hard` 令牌（硬底边、50ms 按压、尊重 reduced-motion） | — | `check:md3`/`check:theme` 放行 |
| T6.3 | README 六段式导航 + 版本与 SW 缓存号递增 | 全部 | `check:version` 绿 |

## 2. 全局验收（方案 §14）

- `npm run verify` 全绿（含 22 道既有门禁 + 新增门禁 + 单测 + 冒烟）
- `npm run test:e2e` 三内核（Chromium/Firefox/WebKit）全绿
- `npm run build:pages` 构建通过，产物可正常启动
- 可判题占比 ≥85%（未达标须在交付说明里列明剩余题型与原因）
