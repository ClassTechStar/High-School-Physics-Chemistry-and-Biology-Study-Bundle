# v1.10.0 变更说明（CHANGES）

> 对应任务清单：`TASKS-v1.10.md`。方案来源：《大礼包六科学习系统深度优化方案（内容工程版）》。
> 版本：1.10.0 · CACHE_NAME 源码 hspcb-v33 · Android versionCode 13。

## 一、按任务逐项对照

| 任务 | 方案章节 | 交付内容 | 验收证据 |
|---|---|---|---|
| E1 数据 Schema | §3 | topics 扩展 tags/grade/relatedQuestions/recite；新增 5 个内容 JSON | `check:coverage-scan` 1147 项通过 |
| E2 四道门禁 | §3.2/§6 | check:vocab / formulas / cards / coverage-scan 接入 verify | 15 → 19 道门禁全绿 |
| E3 三级目录树 | §5.1 | 学习内容中心 tree 标签：科目→章节→知识点 + 面包屑 + 位置记忆 | e2e「目录树三级结构」「位置记忆」 |
| E4 讲义升级 | §5.2 | 四段式 + 关联真题直达 + 选中高亮 mark 重现 | e2e「讲义四段」「高亮回看」 |
| E5 收藏与笔记 | §5.3 | favorites 分片 + notes.targetId 绑定 | e2e「收藏与笔记绑定」+ 单测 |
| E6 遮罩+闪卡 | §5.5 | 填空/答案切换；四类 deck；SM-2 评分持久化 | e2e「遮罩引擎」「闪卡翻面评分」 |
| E7 模型卡 | §5.6 | 18 张正反面卡，examples 指向真题 | `check:cards` 269 项 + e2e 翻面 |
| E8 易混对照 | §5.6 | 15 组左右表 + 例题 + 我分清过 | `check:cards` + e2e |
| E9 六科图谱 | §5.7 | SVG 环形图，薄弱红标、点击开讲义 | e2e「知识图谱节点渲染」 |
| E10 专注模式 | §5.8 | 按钮 + R 键，状态持久化 | e2e「专注阅读模式」 |
| E11 打印覆盖 | §5.4 | 错题本/组卷 A4 + 两份打印 CSS | e2e「打印生成 A4 文档」 |
| E12 三维覆盖 | §4.1 | coverage 报告加内容条目维度 | `npm run coverage` 输出 |
| C1 词汇首批 | §4.2 | 100 词（音标/短语/例句） | `check:vocab` 803 项 |
| C2 公式首批 | §4.2 | 30 条含推导 | `check:formulas` 212 项 |
| C3 知识点首批 | §4.2 | +12 条（168→180） | `test-content-data` |
| C4 模型卡首批 | §4.2 | 18 张 | `check:cards` |
| C5 易混首批 | §4.2 | 15 组 | `check:cards` |
| C6 文言虚词 | §4.2 | 18 虚词 / 108 用法 | `test-content-data` |
| P1 性能复核 | §6 | 首屏 defer 22 个（新增内容中心 1 个）；字体 0.87MB 不变 | 下方「三、指标」 |
| P2 联调 | §6 | verify + E2E + build:pages + APK | `TEST-REPORT-v1.10.md` |
| D1 交付物 | §6 | 任务清单 / 变更说明 / 测试报告 / Release Notes | 本文件等 |

## 二、代码与数据清单

- 新增脚本：`1.2/js/content-hub.js`（学习内容中心，约 900 行）、`1.2/css/content-hub.css`、
  `1.2/css/print-notebook.css`、`1.2/css/print-exam-paper.css`。
- 新增数据：`data/english/vocab.json`、`data/math/formulas.json`、`data/shared/model-cards.json`、
  `data/shared/confusions.json`、`data/chinese/virtual-words.json`；六科 `knowledge.json` 扩展。
- 新增门禁：`scripts/check-vocab.mjs`、`check-formulas.mjs`、`check-cards.mjs`、`check-coverage-scan.mjs`。
- 新增测试：`scripts/test-content-data.mjs`、`e2e/content-hub.spec.js`。
- 接入点：`index.html`（section/工具卡/defer/CSS）、`main-nav.js`（路由 case）、
  `global-search.js`（检索条目）、`sw.js`（CORE/DEFERRED/DATA_ASSETS）、`package.json`（19 道门禁 + 测试链）。

## 三、关键指标

| 指标 | 结果 |
|---|---|
| 知识点 | 168 → 180 条（tags/grade 100% 覆盖） |
| 关联真题 | 101 个知识点自动挂题 |
| 遮罩条目 | 生物 28 个主题声明 recite |
| 词汇 / 公式 / 模型卡 / 易混 / 虚词 | 100 / 30 / 18 / 15 / 18（108 用法） |
| 首屏 defer 脚本 | 21 → 22（内容中心为按需渲染，不 fetch 数据） |
| 门禁 | 15 → 19 道 |
| 单测 | 11 组 → 12 组（+ content-data 20 项） |
| E2E | 26 → 35 用例（+9 内容中心） |
| 第三方依赖 | 0 新增 |

## 四、明确未做（留给后续批次）

- 内容全量：词汇 3500 / 公式 120 / 知识点 1200+ / 模型卡 60 / 易混 60，按 `TASKS-v1.10.md`
  的 C1-B2…C6-B2 批次推进，管线与门槛已就绪。
- 英语高分句型库、听力场景词、化学方程式大全、生物填空全册（C7–C10）未在本迭代交付。
- 未新增第三方依赖、未改变目录结构（仅新增根目录三份交付文档与 1.2 下的数据/样式文件）。

## 五、v1.10.1 增量：内容批次 2

| 任务 | 方案章节 | 交付内容 | 验收证据 |
|---|---|---|---|
| C1-B2 词汇扩容 | §4.2 | +400 词（100→500），音标/词性/中文/短语/例句/场景六要素齐全，五类场景各 80 词 | `check:vocab` 4003 项 |
| C2-B2 公式扩容 | §4.2 | +30 条（30→60），MATH-F-031..060，覆盖导数/积分/三角/数列/概率统计/向量复数/立体几何/解析几何 | `check:formulas` 422 项 |
| C3-B2 知识点扩容 | §4.2 | 六科各 +5（180→210），keyPoints/commonMistakes/examTips/tags/grade 全补齐 | `test-content-data` 20 项 + `check:coverage-scan` 1337 项 |
| C4-B2 模型卡扩容 | §4.2 | +20 张（18→38）：物理 11 / 化学 10 / 生物 9 / 数学 8，examples 全命中真题 | `check:cards` 589 项 |
| C5-B2 易混扩容 | §4.2 | +20 组（15→35）：生物 14 / 化学 11 / 物理 10，table 5 行对照 | `check:cards` |
| E2 门禁阈值 | §3.2 | vocab≥500 / formulas≥60 / cards≥38 / confusions≥35 同步上调 | `npm run verify` 19 道全绿 |

### 批次 2 指标

| 指标 | 结果 |
|---|---|
| 词汇 / 公式 / 模型卡 / 易混 / 虚词 | 500 / 60 / 38 / 35 / 18（108 用法） |
| 知识点 | 180 → 210 条（tags/grade 210/210 覆盖） |
| 关联真题 | 101 → 131 个知识点自动挂题 |
| 遮罩条目 | 生物 28 → 33 个主题声明 recite |
| 版本 / 缓存 / versionCode | 1.10.1 / hspcb-v34 / 14 |
| 第三方依赖 | 0 新增 |

> 内容全量目标（词汇 3500 / 公式 120 / 知识点 1200+ / 模型卡 60 / 易混 60）仍按
> `TASKS-v1.10.md` 的 C1-B3…C5-B3 批次推进，Schema 与门禁已锁定不回退。

## 六、v1.10.2 增量：内容批次 3

| 任务 | 方案章节 | 交付内容 | 验收证据 |
|---|---|---|---|
| C1-B3 词汇扩容 | §4.2 | +500 词（500→1000），五类场景各 +100，首字母覆盖 26 个 | `check:vocab` 8003 项 |
| C2-B3 公式扩容 | §4.2 | +30 条（60→90），MATH-F-061..090，补集合/不等式/函数/指对/导数应用/计数/统计/圆锥曲线/外接球/参数方程 | `check:formulas` 632 项 |
| C3-B3 知识点扩容 | §4.2 | 六科各 +5（210→240），新增主题全部含 tags/grade/commonMistakes/examTips | `check:coverage-scan` 1527 项 |
| C4-B3 模型卡扩容 | §4.2 | +22 张（38→60）：物理 16 / 化学 15 / 生物 14 / 数学 15 | `check:cards` 962 项 |
| C5-B3 易混扩容 | §4.2 | +25 组（35→60）：生物 24 / 化学 18 / 物理 18 | `check:cards` |
| E2 门禁阈值 | §3.2 | vocab≥1000 / formulas≥90 / cards≥60 / confusions≥60 同步上调 | `npm run verify` 19 道全绿 |

### 批次 3 指标

| 指标 | 结果 |
|---|---|
| 词汇 / 公式 / 模型卡 / 易混 / 虚词 | 1000 / 90 / 60 / 60 / 18（108 用法） |
| 知识点 | 210 → 240 条（tags/grade 240/240 覆盖） |
| 关联真题 | 131 → 153 个知识点自动挂题 |
| 遮罩条目 | 生物 33 → 38 个主题声明 recite（全册覆盖） |
| 版本 / 缓存 / versionCode | 1.10.2 / hspcb-v35 / 15 |
| 第三方依赖 | 0 新增 |

> 模型卡与易混对照已达成方案目标 60/60；剩余批次为词汇 C1-B4..B6（→3500）、
> 公式 C2-B4（→120）、知识点 C3-B4..B30（→1000+），以及 C6 语文专题与 C7–C10。
