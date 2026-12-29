# 数据契约（DATA-SCHEMA）

改 `1.12/data/` 下任何 JSON 之前先读这一页。字段名拼错不会让 JSON 失效，
却会让对应功能**静默丢数据**，而页面不会报错——这类问题靠肉眼 diff 很难发现。

## 1. 数据文件地图

| 路径 | 作用 | 体量 |
| --- | --- | --- |
| `1.12/data/exam/index.json` | 题库清单：总题数、六科分类、年份范围 | ~1.7 KB |
| `1.12/data/exam/{subject}.json` | 六科分文件题库（按科懒加载） | 单科 180–220 题 |
| `1.12/data/{subject}/knowledge.json` | 知识点树：章节 → 专题 | 单科 160–200 专题 |
| `1.12/data/english/vocab.json` | 高考 3500 词汇（音标/词性/短语/例句/场景） | 3500 词 |
| `1.12/data/math/formulas.json` | 高中数学公式（推导/适用/易错） | 120 条 |
| `1.12/data/shared/model-cards.json` | 题型模型卡（特征/步骤/陷阱/真题） | 60 张 |
| `1.12/data/shared/confusions.json` | 易混概念对照（维度表/提示/例题） | 60 组 |
| `1.12/data/chinese/virtual-words.json` | 文言虚词与用法 | 18 词 / 108 用法 |
| `1.12/data/chinese/topics.json` | 语文专题（成语/仿写/压缩/95 实词） | 4 板块 / 165 条 |
| `1.12/data/english/sentence-patterns.json` | 英语高分句型（用法/双例句/场景） | 60 条 |
| `1.12/data/english/listening-scenes.json` | 听力高频场景词（音标/短语/陷阱） | 8 场景 / 121 词 |
| `1.12/data/chemistry/equations.json` | 化学方程式大全（类型/条件/现象） | 186 条 |
| `1.12/data/cross-subject.json` | 跨学科关联 | — |
| `1.12/data/knowledgePoints-thesaurus.json` | 考点同义词表（搜索/归因用） | — |
| `1.12/data/tag-vocabulary.json` | **第三轮 S4**：闭集检索标签词表（带语义版本，60 词） | — |
| `1.12/prompts/*.txt` | **第三轮 S3**：外置提示词模板与 `PROMPT_VERSION`（主/简/纠错/打标） | 4 份 + README |
| `1.12/data/schedules/*.json` | 作息表（受 `check:schedule` 校验） | — |

## 2. 题库字段契约

`exam/{subject}.json` 的 `questions[]` 每项：

| 字段 | 必填 | 类型 | 说明 |
| --- | --- | --- | --- |
| `id` | ✅ | string | 全局唯一，形如 `PHY_2018_01` |
| `year` | ✅ | number | 2018–2026 |
| `type` | ✅ | string | 选择题 / 填空题 / 解答题 等（中文标签，**保持不动**） |
| `difficulty` | ✅ | string | `easy` / `medium` / `hard` |
| `points` | ✅ | number | 分值 |
| `category` | ✅ | string | 必须属于该科 `categories` 数组 |
| `question` | ✅ | string | 题干，可含 `\n` |
| `answer` | ✅ | string | string[] | boolean | 选择题为选项字母；答案域受校验 |
| `analysis` | ✅ | string | 解析。含选项字母引用时会校验是否与 answer 冲突 |
| `knowledgePoints` | ⭕ | string[] | 考点名数组，用于错题归因与搜索 |
| `options` | ⭕ | string[] | 选择题必填，2–6 项 |
| `passage` | ⭕ | string | 语文/英语的阅读材料 |
| `qType` | ⭕ | string | **v2 字段**：可交互题型，取值见 §2.1 |
| `grade` | ⭕ | string | **v1.13 字段**：`S/A/B/C/D`，分级依据见 `gradeSource` / `gradeBasis`（§2.3） |
| `gradeSource` | ⭕ | string | **v1.13 字段**：分级来源，当前统一 `rule-v1`（规则预筛，非人工审校） |
| `gradeBasis` | ⭕ | string[] | **v1.13 字段**：逐维打分说明，含 `science:未核` / `citation:未核` 两项 |
| `source` | ⭕ | object | **v1.13 字段**：`{ kind: original\|adapted\|verbatim\|unverified, note? }` |
| `contentHash` | ⭕ | string | **v1.13 字段**：`sha256:<hex>`，题干+选项集合+答案的内容寻址指纹 |
| `verify` | ⭕ | string | **v1.13 字段**：可选验算表达式（答案审计用），见 §2.4 |
| `audits` | ⭕ | Array | **v1.13 字段**：`{ by, at, verdict }` 审计记录 |
| `image` | ⭕ | object | **v1.13 字段**：`{ file, caption?, source?, license?, credit? }` |
| `pairs` | ⭕ | Array | **v2 字段**：匹配题的 `[左,右]` 配对数组 |
| `items` | ⭕ | string[] | **v2 字段**：排序题的可排序条目 |
| `judgeMode` | ⭕ | string | **v2 字段**：填空判分模式，`exact`（默认）/ `corrections` |
| `shuffle` | ⭕ | boolean | **v2 字段**：匹配题右列是否打乱显示 |
| `tags` | ⭕ | string[] | **第三轮 S4**：闭集检索标签（须全部在 `data/tag-vocabulary.json` 内，仅作检索入口） |

### 2.6 公开题包门面字段（第三轮 S5）与图谱布局（S6）

- 分享导出题包格式 `hspcb-pack-v1` 支持可选 `public_title`（≤20 字，缺失时自动回退首题干前 20 字）、`public_description`（≤60 字）、`public_tags`（≤3 个，闭集词表）。接收侧先渲染门面卡再由用户决定是否载入预览页。
- 图谱拖拽坐标按 `{ graphId, scale, nodes: { [nodeId]: { x, y } } }` 独立存在 `HSPCBStore` 的 `graph.layout.<graphId>` 键下，**不改写** `knowledge.json` 本体；导出图谱 JSON 时附加可选 `layout` 块；删题包时通过 `deletePackLayouts` 级联清理。
- **迁移不可变纪律**：IndexedDB 与存储迁移版本只追加、不原地改写历史迁移；前台资源变动同步递增 `sw.js` 的 `CACHE_NAME`。

**字段名是硬契约**。写中文键（如 `知识要点`）不会被 JSON 拒绝，但
`knowledgePoints` 就变成 undefined：该题的考点关联、错题归因、搜索索引
全部落空。`scripts/validate-data.mjs` 现在会对白名单外的字段报 `未知字段` 警告。

### 2.1 v2 可交互题型（`qType`）

> 优化方案 §5「数据契约 v2」。**旧字段 `type` 不动**——它仍是中文题型标签，
> 负责展示与筛选；`qType` 只描述「这道题能不能自动判分、怎么交互」。
> 缺省时按形状推断：有 ≥2 个选项 → `single_choice`，其余 → `subjective`。

| qType | 需要的字段 | answer 形态 | 判分方式 |
| --- | --- | --- | --- |
| `single_choice` | `options` | `"A"` | 选项字母相等 |
| `multiple_choice` | `options` | `["A","C"]` | 字母集合相等（漏选/多选均错） |
| `true_false` | — | `true` / `false` | 布尔等价（兼容「正确/错误/T/F」） |
| `matching` | `pairs` | 由 `pairs` 给出 | 逐对左→右全对 |
| `ordering` | `items` | `[2,0,1,3]`（items 下标的全排列） | 排列完全一致 |
| `fill` | — | 字符串或同义数组 | 规范化后精确匹配 |
| `subjective` | — | 参考答案文本 | **不自评**，由学生自评 |

判题内核在 `1.12/js/modules/judge.js`（ESM 纯函数，Node 与浏览器共用一份）。
校验规则在 `scripts/validate-data.mjs`：

- `qType` 必须在上述枚举内；
- `multiple_choice`：`answer` 是 ≥2 个字母的数组，且每个字母都落在 `options` 域内；
- `true_false`：`answer` 是布尔值或「正确/错误」；
- `matching`：`pairs` ≥2 对，左右列各自不得重复，且左右各 ≥2 项；
- `ordering`：`answer` 必须是 `items` 的**完整排列**（不重不漏）；
- `fill`：`answer` 非空；`judgeMode=corrections` 时用于短文改错题。

### 2.2 填空题判分模式

| judgeMode | 适用 | 判分 |
| --- | --- | --- |
| `exact`（默认） | 数学填空、语法填空 | 规范化（全半角/LaTeX 分数/上下标/空白/标点）后精确匹配 |
| `corrections` | 英语短文改错 | 参考答案形如 `them -> it; that -> what`，取箭头右侧为「应改成的词」，学生作答切词元后必须**全部命中** |

规范化实现见 `judge.js` 的 `normalizeAnswer()`；改错判分见 `judgeCorrections()`。

### 2.3 题库分级与来源（v1.13，方案 §14）

分级是**规则预筛**，不是人工审校。`scripts/grade-questions.mjs` 只机检四维
（格式合规 / 解析完备 / 干扰项 / 难度标定），因此：

- 只会产出 **B（待人工复核）** 与 **C（应重修）**；**S/A 需要双人复核，当前为 0**；
- `source.kind` 统一写 `unverified`，表示「字段已就位、出处与许可待逐题登记」，
  不假装已核过版权；登记表随发布物单独维护（仓库内不再保留清单文件）；
- `contentHash` 用来做「同内容多 ID」核算，`check:governance` 会重算并与落库值比对。

```bash
npm run check:governance   # 门禁：每题都有 grade/source/contentHash，且 hash 与内容一致
node scripts/grade-questions.mjs   # 重算并写回（改了题干/答案后必须重跑）
```

### 2.4 答案审计（方案 §14.2）

`verify` 是可选的验算表达式，例如 `"F=ma;10-0.2*2*10=2*a"` 这类「算式两边相等」的写法。
`scripts/lib/verify-expr.mjs` 提供受限求值器（只允许数字、四则运算、括号与比较），
`check:data` 对带 `verify` 的题会算一遍并核对。**当前 0 题带 verify**（需要逐题人工写算式），
这一项是基础设施先到位、内容后补。

### 2.5 四类结构化题型（v1.13，方案 §10.2）

| qType | 判分内核 | 必填字段 | 说明 |
| --- | --- | --- | --- |
| `numeric` | `modules/judge-numeric.js` | `answer`（数字）+ `tolerance` | 容差 `{type: percent|absolute, value}`；`unit` 可选，`unitRequired` 默认 false |
| `expression` | `modules/judge-expression.js` | `answer` + `accept`（≥2 个等价形式） | 6 个固定代入点比较，不做 CAS；单变量 `x` |
| `number_line` | `modules/judge-numberline.js` | `answer`（不等式串或区间数组） | 开闭必须一致；`x>2` 与 `x≥2` 不是同一集合 |
| `coordinate_graph` | `modules/judge-graph.js` | `answer`（元素数组） | `point{x,y}` / `line{a,b,c}` / `function{expr}`；点容差默认 0.08 |

共同约束：判分只信确定性；`lint:qtype` 会检查「数值题有 tolerance / 表达式 accept ≥2 / 数轴端点合法 / 坐标图元素合法」；
作答区都是文本输入（坐标图按 `(x,y)` / `a,b,c` / `y=expr` 逐行填），移动端数学键盘未做。
## 3. 知识点结构

```jsonc
// data/{subject}/knowledge.json
{
  "subject": "physics",
  "chapters": [
    { "id": "mechanics", "name": "力学", "topics": [ /* 专题 */ ] }
  ],
  "experiments": [],
  "testPapers": []
}
```

### 3.1 先修边（v1.13，方案 §6.1）

```jsonc
// data/{subject}/knowledge.json → chapters[].topics[] 新增：
{
  "id": "kinetic-theorem",
  "prerequisites": [
    { "id": "work-power", "strength": "hard", "reason": "学习「动能定理」需要先掌握「功与功率」", "source": "teacher" }
  ]
}
```

| 字段 | 取值 | 说明 |
| --- | --- | --- |
| `id` | 本科专题 id | 必须存在、不得指向自身 |
| `strength` | `hard` / `soft` | hard = 不会就学不了；soft = 有帮助 |
| `reason` | 非空 | 诊断回溯时展示「为什么先学这个」 |
| `source` | `teacher` / `textbook` / `inferred` | 只有 teacher 可直接进图谱；inferred 只作建议 |

约束（`check:data` 硬校验）：

- `prerequisites[].id` 必须是本科真实专题，**不得自环**；
- 全图必须**无环**（DFS 检测），有环直接红；
- `strength` 越界、`reason` 为空都会报错。

`check:graph` 另查覆盖率：物理/化学/生物三科「有先修的专题占比 ≥ 60%、hard 边 ≥ 30 条、
最长先修链 ≥ 2 层」；数学/语文/英语当前为报告项（方案 §20：先做物化生必修部分）。

覆盖情况（v1.12.2）：物理 92%（hard 129）、化学 90%（hard 126）、生物 94%（hard 133），
合计 479 条边。

## 4. 改完数据必须跑

```bash
npm run check:data      # 题库/知识点结构与质检（含未知字段守卫 + v2 题型校验）
npm run verify          # 全套门禁 + 单测 + 冒烟
npm run analyze:types   # 题型分布与「可自动判分」占比
```

改完还要注意两件事：

1. **`1.12/sw.js` 的 `CACHE_NAME` 必须递增**，否则存量用户读到的是旧缓存。
   `check:version` 会校验格式与头注释一致。
2. **安卓资产副本**：仓库不再入库存副本，`build-apk.sh` 第 0 步从 `1.12/` 同步；
   `check:asset-sync` 会做同步演练比对，防止 APK 内容陈旧。

## 5. 已知陷阱

| 陷阱 | 后果 | 防线 |
| --- | --- | --- |
| 中文/错拼字段名 | 字段静默失效，功能缺数据 | `check:data` 未知字段守卫 |
| 选择题 answer 不在选项域 | 判分永远错 | `check:data` 答案域校验 |
| 改数据不升 `CACHE_NAME` | 用户看到旧题 | `check:version` |
| 改 `1.12/` 忘了同步安卓 | APK 内容陈旧 | `check:asset-sync` 演练 |
| 页内锚点指向已合并的 section | 点击不滚动、控制台无报错 | `check:anchors` |
| 跨页 `?goto=` 用了已改名的路由 | 打开停在首页 | `check:anchors` |
| 给老题直接改 `type` 成英文枚举 | 列表筛选与展示全乱 | `type` 保持中文标签，新题型走 `qType` |
| 多选题 answer 写了不在 options 的字母 | 永远判错 | `check:data` v2 校验 |
| 匹配题左右列出现重复项 | 判分出现二义 | `check:data` v2 校验 |
