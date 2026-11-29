# 更新日志

## 未发布

### 生物二级结论速查（内容扩展）
- 「物化二级结论速查」升级为「物化生二级结论速查」：新增生物标签 **7 分类 34 条**
  （细胞结构与功能 / 细胞代谢 / 细胞分裂与遗传规律 / 分子遗传与变异 / 生命活动调节与稳态 /
  种群群落与生态系统 / 生物进化与生物多样性），每条含**适用场景、常见考法、易错提示、典型例题**四个扩展字段。
- 分类与 `data/biology/knowledge.json` 的 26 个知识点主题 100% 建立关联映射（卡片底部「关联知识点」行）。
- 入口打通：生物区新增「生物二级结论速查」按钮，经 `data-sc-tab` 直达对应标签；
  首页工具卡与全局搜索索引同步更名（物化生二级结论）。
- 渲染器升级：`renderSecondaryConclusions(initialTab)` 三标签统一渲染，扩展字段按存在性可选展示，
  物理/化学原有条目行为不变；CACHE_NAME hspcb-v31 → **hspcb-v32**。
- 验证：新增 e2e 3 用例（入口直达/标签切换不串台/搜索命中）；全量 26 用例通过；
  runtime 117 / csp 12 / render-safety / lint / content / anchors 全绿。

## v1.9.0

> 依据《物化生大礼包深度优化方案》v1.8.1 审计报告逐项落地：P0 更新链、
> 性能减重、首页信息架构、交互修复、数据许可与投稿、架构抽象、可维护性文档。
> 版本号 1.8.1 → 1.9.0；CACHE_NAME hspcb-v29 → hspcb-v30。

### 安全（§2.1，P0）

- **更新链三修**：Release 附件新增 `checksums.sha256`（CI `sha256sum` 生成并断言
  「每个 APK 恰好一行」）；`UpdateManager` 下载后强制校验 SHA-256，**缺期望值直接拒绝**、
  不匹配即删文件并提示，安装只发生在校验通过之后（常量时间比较）。
- **Gitee 降级为实验项**：默认只走 GitHub（API → raw 清单 → jsDelivr 镜像），
  设置中心新增「允许 Gitee 回退（实验）」开关，默认关闭。
- **门禁**：新增 `check:update-security`（17 项静态断言，锁住校验顺序与默认值）；
  `test-update-check` 扩到 21 项。

### 数据许可与投稿（§2.3）

- `1.2/data/DATA-LICENSE`：数据库采用 **ODbL 1.0**，题目原文版权归原命题机构，
  其余内容 CC BY-NC-SA 4.0（README 许可段落同步拆分）。
- 社区投稿通道：`contrib/`（JSON Schema + 示例）、`check:contrib`（Schema 子集校验 +
  id/题干去重 + 答案域）、`merge-contrib.mjs`（并入题库并同步题量与 meta）。

### 性能（§3.2-A / §5）

- **字体子集化**：MiSans TTF 7.82MB → woff2 **0.87MB**（GB2312 + ASCII + 仓库实用字
  共 7354 字，`scripts/build-font.py` 可复现），head 加 `preload`。
- **脚本按需加载**：首屏 defer 61 → **20**（工具脚本 3.33MB → **0.22MB**），
  其余 42 个工具脚本由 `js/lazy-loader.js` 空闲分片 / 首次点击按原序注入并重放点击。
- **SW**：演示页移出预缓存（12 条），CACHE_NAME 发布期由核心资产哈希自动生成；
  新增 `build:pages` 压缩（esbuild，JS −30.2% / CSS −28.1%）。

### 首页信息架构与界面（§4.2）

- 金刚区 **9 入口**（3 个高频：真题练习 / 错题本 / 今日计划 + 6 张学科卡），
  工具分组默认折叠（`home-collapse.js`，`tools-min`）。
- **SVG 图标系统**：`ui-icons.js` 22 个 24×24 stroke 图标 + `icons.css`；
  剥离 101 处按钮/标题前置 emoji。
- `content-visibility: auto` 控制知识卡渲染成本，打印时恢复。

### 交互修复（§4.3）

- 快捷键：`/` 搜索、`E` 错题本、`J/K` 换题、`1-4` 选答案、`Enter` 打开，
  且 `1-6` 切学科仅在题目详情未展开时生效（上下文感知，互不抢键）。
- **清除 e2e `force: true`**：根因是 `mock-exam` 选科卡误用 `data-subject`
  触发全局导航，改为 `data-mock-subject` 后按真实事件点击。
- **修复全局搜索覆盖层空白**：section 与 overlay 重复 id 导致 `getElementById`
  命中隐藏节点，改为 `activeRoot/rootById` 取覆盖层；内联 `<style>` 外置为
  `css/global-search.css`，消除 CSP 违规。

### 架构（§3.2-B / §3.3）

- `HSPCBStore` 增加 Backend 抽象（`setBackend/listKeys/dump/restore`），
  localStorage 行为不变。
- 数据同步 MVP：`HSPCBDatasync`（快照 bundle 打包/合并替换/文件导入导出/WebDAV），
  设置中心新增「数据同步（实验）」卡；17 项单测。
- **ESM 渐进迁移**：外部 `js/importmap.json`（`@hspcb/` → `js/modules/`）+
  首个模块 `modules/time-format.js`（设置中心动态 `import()` 使用，失败回退）。

### 修复

- **化学配平器**：重写线性方程组求解（RREF → 零空间 → 连分数有理逼近），
  修正 `Fe+O2→Fe2O3`、`Al+HCl` 等多处系数错误（17 项单测覆盖）。
- `demo-mode` 用 `_hasAllQuestions()` 判定，注入后去掉 `?demo=1` 参数。

### 测试与文档（§7）

- **E2E 扩容**：5 spec / 27 断言 → **17 用例 / 102 断言**，覆盖六科判分、
  错题本 SM-2、快照往返、键盘、模考计时、搜索、筛选。
- 新增 `ARCHITECTURE.md`（脚本三层、全局命名空间、数据流、ESM 约定）与
  `SECURITY.md`（更新链、签名、CSP、WebDAV、插件与已知风险）。
- `1.1/` 移出主仓（归档于 tag `v1.1`），相关门禁断言同步退休。
- 单测链新增：`test-datasync`（17）、`test-chemistry-balancer`（17）、
  `test-esm-module`（7）。

### 学习闭环与数据可靠（v1.10 规划转正，T15–T20）

- **T15 同步可靠性**：bundle 升到 v2，补上此前遗漏的 `hspcb.v2.progress` 全量学习数据
  + `deviceId`；`HSPCBStore` 增加键级 `updatedAt`（保留键 `__meta__`，不污染导出）；
  合并时「远端更新才覆盖、本机更新跳过并标记 stale、两端 5 分钟内都改过列为冲突」，
  冲突默认保留本机，设置页可一键「用远端覆盖」。单测扩到 **39 项**，E2E 新增 2 条。
- **T16 掌握度与统一复习队列**：新增 ESM `modules/mastery.js`（正确率 ×0.6 + SM-2 质量 ×0.4，
  14 天半衰）；`mastery-tracker.js` 订阅 `exam:answered` 与新增的 `sm2:reviewed`，
  按「学科::知识点」持久化并记每日快照；仪表盘复习卡改为「到期 + 薄弱」统一队列 +
  近 30 天掌握度 SVG 曲线。单测 14 项。
- **T17 题库覆盖度与投稿**：新增 `npm run coverage`（知识点 × 题量报告，含未覆盖/薄弱清单）；
  合入首批 20 题社区投稿（六科基础题），题库 **1198 → 1218**；
  `merge-contrib` 自动跳过 `example-*` 模板，避免示例题混入正式题库。
- **T18 渲染安全**：错题重做反馈改为 `createElement + textContent`；
  新增 `check:render-safety` 门禁（扫描 79 个 JS / 6.3 万行，反向注入验证会红）。
- **T19 ESM 第二批**：`modules/text.js`（escapeHtml/debounce 等）与 `modules/sm2.js`
  成为单一来源，IIFE 保留同实现并在模块就绪后覆盖；`test-esm-batch2` 27 项对拍。
- **T20 无障碍**：axe-core 接入 Playwright，首页/题库/错题本 critical=0；
  题库与错题本筛选项补 `aria-label`；新增 `prefers-reduced-motion` 降级与
  200% 字体缩放无横向溢出 e2e。
- 缓存 hspcb-v30 → **v31**；Android versionCode 11 → 12；`npm run verify` 增至 15 道门禁。

## v1.8.1（2026-11-20，MD3 迁移期）

### 迁移收尾：index.html 评估 + 孤儿 CSS 清理
> 前三刀（showcase / promo / presentation）已完成；本轮收尾，给主应用一个明确结论。

- **`index.html` 结论：不迁移视觉层**。做了依赖面量化后确认这不是工作量问题而是**契约问题**——
  19 个 class 是 HTML 与 JS 的契约类（`section` `nav-btn` `active` `show` `tool-card` 等），
  其中 `style.css:229` 的 `.section.active { display: block !important; }` 由 JS 切换来控制区块显隐，
  是功能状态不是视觉状态；`theme-dark.css` 也覆盖了这些状态。主应用保留自研设计体系
  （tokens/style/theme-dark/craft 四件套），MD3 层只服务新建页面，两者并存。
  完整量化数据与「将来若要迁」的四步路线图见 [DESIGN-MD3.md](DESIGN-MD3.md) 附三。
- **清理孤儿 CSS**：迁移后 `css/showcase.css` 与 `promo.css` 无任何页面引用，予以删除。
  清理需三步同步，缺一步都会留坑：① `sw.js` 预缓存清单移除（否则 SW 安装遇到 404 失败）；
  ② 删除文件；③ `scripts/smoke-app.mjs` 的关键资产清单同步（本轮第一次清理时漏了这一步，
  冒烟立即报 `存在 css/showcase.css` 失败，补上后 77 项全过）。
  `css/craft.css` 与 `css/tokens.css` 仍被 `index.html` 使用，未动。
- **缓存**：CACHE_NAME hspcb-v28 → **hspcb-v29**。
- **验证**：SW 实测正常安装与激活（`hspcb-v29` 缓存建立，105 条目无 404）；
  `npm run verify` 14 道门禁全绿；Playwright E2E 5/5。

### 第三个页面迁移：presentation.html → MD3（含内联样式清零）
> 95KB / 1631 行 / 12 页幻灯片。本轮重点是「内联样式转 class」，这是它加 CSP 的前置条件。

- **内联样式清零（16 → 0）**：按四类分别外置，全部落在 `presentation.css` 新增的工具类里——
  - `margin-top:20px` ×2 → `.spaced-top`
  - 条形图 `width:N%` ×8 → `.bar-w-92/88/85/82/78/75/70/68`
  - 绿色强调标签 ×4 → `.tl-details span.tag-vivid`
  - SVG 渐变 `style="stop-color:..."` ×2 → 改用 SVG 表现属性 `stop-color` / `stop-opacity`（style 属性在 CSP 下同样会被拦，SVG 属性不会）
  - 剩余 1 处 `[style]` 是幻灯片进度条，由 `presentation.html:1375` 的 CSSOM 赋值（`el.style.width = ...`）动态生成，CSP 不拦，合理保留。
- **迁移方式**：仍是转接层，但工作量比 promo 大——这个文件原本只有 `--pres-primary` 一个变量，其余颜色散落在 1460 行里。先把高频裸值提升为具名变量（`--pres-bg` / `--pres-on-bg` / `--pres-muted` / `--pres-outline` / `--pres-surface`）并指向 MD3，再批量替换：`#e6e3dc`×31、`#888`×18、`#aaa`×9、`#999`×8、`#bbb`×4、`#ccc`×2、`#171b1d`×2，加上三个学科色，**共 97 处**。
- **固定深色**：`data-md3-theme="dark"`（演示页原本就是 `#171b1d` 深色）。
- **保留的语义色**：remaining 18 种颜色全部有明确视觉语义，不做 MD3 映射——macOS 交通灯（`#ff5f56`/`#ffbd2e`/`#27c93f`）、终端窗口底色（`#1e1e2e`/`#2d2d3d`）、成功绿（`#27ae60`）、警告红（`#e74c3c`）、强调紫（`#a5b4fc`）、深蓝卡片（`#0a1525`）。
- **依赖清理**：`presentation.css` 原本从 `tokens.css` 取 `--radius-sm/md/lg`，现改为在自身 `:root` 内转接到 MD3 形状令牌（4/8/12 同值），因此 `tokens.css` 与 `craft.css` 引用一并移除。
- **缓存**：CACHE_NAME hspcb-v27 → **hspcb-v28**。
- **验证**：`npm run verify` 14 道门禁全绿；Playwright E2E 5/5；浏览器实测 `--pres-primary` 解析为 `#86d6be`、`--radius-md` 为 8px、12 页幻灯片正常、零 console 错误、零水平溢出、`.tag-vivid` 与 `.spaced-top` 均生效。

### 第二个页面迁移：promo.html → MD3
> 比 showcase 复杂一个量级（743 行 / 172 个选择器 / 11 个区块 / 7 个锚点 + 3 个跨页深链）。结论：**不冲突**，7 道门禁全过。

- **迁移方式**：改用「转接层」而非重写——`css/promo-md3.css` 保留全部 172 个选择器的布局与定位，只把旧变量名映射到 MD3 令牌（`--primary → var(--md3-primary)`、`--dark-bg → background` 等 6 条），170+ 个选择器一行不改即完成 MD3 化。圆角梯度 `--radius-sm/md/lg` 与 MD3 形状体系完全同值（4/8/12），直接转接，视觉零变化。
- **固定深色**：promo 原本就是深色宣传页（`--dark-bg:#0f0f23` 深紫蓝），故 HTML 上加 `data-md3-theme="dark"` 锁定 MD3 深色套，不随系统切浅色。
- **业务扩展色命名化**：学科色（physics/chemistry/biology）、学科沉浸区底色（`--physics-deep` / `--biology-deep`）、高亮徽标（`--promo-highlight`）、遗传系谱图标记（`--pedigree-female` / `--pedigree-affected`）全部从裸色值提升为具名 token。**系谱图的红/粉是生物学语义（患病/女性），不是 MD3 的 error 色**，独立命名防止被误改。迁移后全文件只在 `:root` 出现 3 个学科色裸值。
- **顺手修一处既有 bug**：`.footer-subjects` 缺 `flex-wrap`，390px 视口下 6 个学科标签挤一行、右侧溢出 6px。加上换行后 390/768/1280 三档零溢出。
- **内容同步**：「技术架构 → 文件结构」卡片里展示的 `promo.css` 已弃用，改为 `md3-tokens.css`，避免文档与事实不符。
- **门禁修正**：`check:md3` 的已迁移页面校验原来用 `html.includes('promo.css')` 扫全文，被正文那棵文件树误伤（它写着 `promo.css` 几个字）。改为只匹配 `<link href>`，并补登记 `promo.html`。反向验证：把 `href` 改回 `promo.css` 立即报错。
- **未动**：页面内的内联 `<script>`（移动菜单 + canvas 抛体模拟）保持原样，因此**未给 promo 加 CSP meta**——加 `script-src 'self'` 会拦掉它。promo 目前无 CSP，与主应用安全基线不一致，记为遗留项。
- **缓存**：CACHE_NAME hspcb-v26 → **hspcb-v27**；SW 清单加 `css/promo-md3.css`。
- **验证**：`npm run verify` 14 道门禁全绿；Playwright E2E 5/5；浏览器实测 `--primary` 解析为 `#86d6be` 与 `--md3-primary` 一致、区块背景层次正确（hero 深 / features 亮一档）、零 console 错误、三档视口零水平溢出。

### 首个页面迁移试跑：showcase.html → MD3
> 目的：用最小页面验证「MD3 层」与「项目既有门禁/设计」是否会冲突。结论：**不冲突**，7 道相关门禁全过。

- **迁移方式**：只换样式层，不动内容与语义——`showcase.css` + `craft.css` 换成 `md3-tokens.css` + `md3-components.css` + 新的 `css/showcase-md3.css`（只做版面骨架）；两个 CTA 从自研 `.sc-btn` 换成 `.md3-btn--filled` / `--outlined`；**全部文案、5 个锚点 id、ol/ul/article 语义原样保留**。
- **顺带修正两处迁移中自己引入的回归**：h1 从 `clamp(26px,5vw,44px)` 被改成固定 32px（大屏缩水）→ 改为 `clamp(headline-medium 28px, 5vw, display-medium 45px)`，两端都落在 MD3 字阶上；副标题同理收在 body-medium↔body-large。断点从 600px 对齐回原版的 640px。
- **门禁扩展**：`check:md3` 新增「已迁移页面不得回退」校验——登记表里的页面必须继续引用 MD3 令牌与组件层、不得再引旧的专属样式、不得有内联 `<style>`/`style` 属性。`showcase.html` 为首个登记项。反向验证：把 `craft.css` 加回去，门禁立即报错。
- **视觉变化（可接受）**：主色 `#2d5a63` → MD3 `primary #0e6b58`（同色系，更亮一档）；卡片圆角 8px → 12px（`--md3-shape-medium`）；阴影改为 MD3 双层 elevation-low；统计块由实底改描边卡片。
- **保留项**：暗色模式原版已有（`--sc-bg:#171b1d`），迁移后沿用 MD3 明暗两套角色；`craft.css` 仍被 index/presentation/promo 使用，未删除；`showcase.css` 迁移后无页面引用，成孤儿文件，本轮保留未删（避免误伤动态引用）。
- **缓存**：CACHE_NAME hspcb-v25 → **hspcb-v26**；SW 清单加 `css/showcase-md3.css`。
- **验证**：`npm run verify` 14 道门禁全绿；Playwright E2E 5/5；浏览器实测浅/深色零 CSP 违规、零 console 错误、5 个锚点俱在；响应式实测桌面 h1=45px、移动 h1=28px、390px 视口零水平溢出。

### Material Design 3 设计层（对齐 mochi-compose）
> 规范见 [DESIGN-MD3.md](DESIGN-MD3.md)。新页面/新组件一律走 MD3 层；现有页面保留原生设计，两套令牌命名空间隔离、互不覆盖。

- **【设计体系】新增 MD3 令牌层** `1.2/css/md3-tokens.css`（267 个变量）：37 个色彩角色（明暗双套）+ 20 级字阶 + 9 档形状 + 6 档阴影 + 10 档动效 + 7 级间距 + 组件尺寸 + 状态层透明度。**全部数值可追溯**——色彩用 material-color-utilities 官方算法以种子色 `#2B6A5A`（mochi `DefaultKeyColor`）生成，字阶/形状/阴影/动效逐项取自 mochi-compose 源码（`MochiTextStyles.kt` / `MochiShapes.kt` / `MochiShadows.kt` / `MochiMotionTokens.kt`），无自定义数值。
- **【设计体系】动效参数转换为 CSS 可执行形式**：mochi 的 8 档弹簧 `(response, damping)` 按阻尼振荡公式采样 32 点，转成 CSS `linear()`；`prefers-reduced-motion` 全档退化为瞬时。
- **【组件库】新增 19 个 MD3 组件** `1.2/css/md3-components.css` + `1.2/js/md3.js`（ES5/IIFE/零依赖）：按钮（filled/tonal/elevated/outlined/text × 三尺寸）、图标按钮、FAB、卡片（elevated/filled/outlined）、输入框（outlined/filled/多行）、芯片、开关、复选/单选、列表、对话框（含遮罩/Esc/焦点管理）、Snackbar、进度条、标签栏、徽标、头像、分隔线。状态层用 `::before` 叠色（hover 8% / focus 12% / pressed 12%），符合 MD3 而非 iOS 缩放。
- **【页面】新增 MD3 组件目录** `1.2/md3.html`（可交互、深浅色可切）—— 全部组件与令牌的活文档，也是后续新页面的参考实现。
- **【门禁】新增 `check:md3`**（第 14 道）：① 令牌完整性（37 角色明暗各一份、20 字阶、9 形状、阴影/动效齐全）；② 组件层禁硬编码颜色；③ 圆角只能取形状令牌；④ 19 个组件族必须存在；⑤ `md3.html` 禁内联 `<style>`/`style` 属性（CSP 会拦）。CI 增步骤 ④-c。
- **【合规】CSP 适配**：MD3 层不使用 `<style>` 元素或 `style` 属性，色板/圆角等动态值走 CSSOM（`el.style.x = 'var(--md3-*)'`），实测浏览器零 CSP 违规。`md3.js` 不直接碰 `localStorage`，主题持久化经 `HSPCBStore`（可选注入，未引入时仅本会话生效）。
- **缓存**：CACHE_NAME hspcb-v24 → **hspcb-v25**；SW 清单加入 md3.html 与 5 个新资源。
- **验证**：`npm run verify` 全绿（14 道门禁，含新增 check:md3）；Playwright E2E 5/5；真实浏览器实测 MD3 页面零 CSP 违规、零 console 错误、主题切换 `#0e6b58 ↔ #86d6be` 生效、`style.background='var(...)'` 正确解析为 `rgb(14,107,88)`。


### 跨项目优秀实践迁移（源：high-school-chemical-notes / cn-math-taxonomy / whk-wiki）
> 详见 [MIGRATION-REPORT.md](MIGRATION-REPORT.md)。原则：只补本项目真正缺的，不机械复制。

- **【数据安全】备份/导入事务回滚**（参考 cn-math `children.js` 的补偿事务）：`progress.js` 的 `importData` 此前忽略 `saveAll()` 返回值，配额满时返回 `ok:true` 但实际没写入，`replace` 模式还会留下内存/磁盘不一致。现在进入时做 `clone(_cache)` 快照，merge/replace 两条路径写入失败均回滚并返回 `{ok:false, error:'storage-full'}`；`settings-center.js` 恢复失败时按错误类型提示"原记录未被改动"。新增 `scripts/test-import-transaction.mjs`（17 项，含 QuotaExceeded 精确注入），接入 npm test。
- **【门禁】新增链接完整性门禁**（参考 whk `onBrokenLinks: 'throw'`）：`scripts/check-anchors.mjs` 校验页内 `#锚点` 有对应 id、跨页 `?goto=` 的值在 `deep-link.js` 路由表内（直接解析源码，不维护副本）。**首次运行即抓到 5 处失效链接**并已修复：index 的 `#m1-s3`/`#m4-s4`（内容早已合并但导航没跟）、promo 的 `#english`/`#math`/`#chinese`（该页无对应 section，改走 `?goto=` 深链）。CI 增步骤 ④-b + 自检 D（注入坏锚点断言门禁失败）。
- **【数据契约】未知字段守卫 + 字段文档**（参考 cn-math `validate.py` 逐字段校验与 README 字段表）：`validate-data.mjs` 新增 12 字段白名单，白名单外报"未知字段（拼写错误会让该字段静默失效）"。**实际修了两处脏数据**：`BIO_2024_07` 的 `知识要点` 改正为 `knowledgePoints`（该题考点关联此前一直无效）、`ENG_2022_08` 删空废弃字段 `解析_ignored`。新增 `DATA-SCHEMA.md` 记录字段契约与 6 条已知陷阱。
- **【体验】PWA 安装入口**（参考 cn-math `pwa.js` 分平台引导）：新增 `js/pwa-install.js`（ES5/零依赖），监听 `beforeinstallprompt`/`appinstalled`，处理 iOS `navigator.standalone` 与 iPadOS 的 UA 伪装。设置中心通用页新增"安装到桌面"卡片，**复用现有卡片与按钮、零新增样式**；条件不满足时整卡不渲染。
- **【安全】CI 最小权限**（参考 whk deploy.yml）：`verify.yml` / `e2e.yml` 补 `permissions: contents: read`（此前未声明，走仓库默认权限）。`apk-release.yml` 的 `contents: write` 为发布必需，保留。
- **【规范】新增 `.editorconfig`**：统一 charset/final newline/尾空格与缩进（JS/CSS/HTML 4 空格、JSON/YAML 2 空格，与现状一致）；`*.md` 保留行尾两空格（硬换行语义）。刻意不声明 `end_of_line`，行尾交给 git 的 autocrlf。
- **缓存**：CACHE_NAME hspcb-v23 → **hspcb-v24**（本轮 JS/CSS/数据均有变更）；SW 清单加入 pwa-install.js。
- **验证**：`npm run verify` 全绿（13 道门禁，含新增 check:anchors；运行时 121 项、单测 61+14+29+15+14+17、冒烟 77 项、资产同步 124 文件一致）；Playwright E2E 5/5；`build:pages` JS −30.1% / CSS −28.8%；两条新门禁均做反向验证（注入缺陷确认会失败）。


### 检查更新与自动更新（v1.8.1，更新源默认 GitHub Release）
- **双端统一入口** `1.2/js/update-check.js`（`HSPCBUpdate`）：多源按序回退 —— GitHub Releases API → Gitee Releases API → GitHub raw 清单 → Gitee raw 清单（`1.2/update-manifest.json`）；24h 频控存 settings.update.lastCheck，手动检查跳过。设置 → 通用 新增「检查更新」卡片（当前版本 / 检查状态 / 「打开发布页」或「下载并安装」）。
- **浏览器 / PWA**：发现新版经通知中心提示并可打开发布页；GitHub Pages 部署即最新代码，刷新即得。
- **安卓端真自动更新**：`UpdateManager`（Java，零依赖 org.json）拉 GitHub Release → 版本比较（isNewer）→ 发现新版弹原生 AlertDialog → 确认后后台下载 APK（进度 toast）→ `MiniFileProvider`（手写最小 content:// 提供器，零 androidx）以 `FLAG_GRANT_READ_URI_PERMISSION` 唤起系统安装器；`REQUEST_INSTALL_PACKAGES` 权限声明。启动静默检查 24h 频控（SharedPreferences）。
- **原生桥**：`HSPCBNative`（addJavascriptInterface，仅本资产域页面可调）暴露 getVersion/checkUpdate/downloadUpdate，结果经 `window.__hspcbUpdateResult` 回调由 update-check.js 统一消费。
- **CSP**：`connect-src` 精确放行四个更新源域（api.github.com / raw.githubusercontent.com / gitee.com / raw.giteeusercontent.com），其余保持 'self'。
- **修复（自测发现）**：启动自动检查（autoCheck）与用户手动检查并发时，`checking` 守卫把手动请求短路成空对象——改为共享进行中的 Promise（同一检查只跑一次、结果人人可得）。
- **修复（自测发现）**：多附件 Release 的 APK 选择改为「文件名含 tag 版本串且最后上传者优先」——beta 验证附件（人工签名）与 CI 构建附件（一次性密钥）并存时选中可覆盖安装的那个；JS/Java 双端实现。
- **新增测试** `scripts/test-update-check.mjs`（14 项，入 npm test 链）：stub XHR 覆盖多源回退顺序 / asset 选择 / isNewer 边界 / 并发共享。
- **修复（悬浮按钮重叠）**：v1.8.0 把 🌙 移到 `right:80px` 而设置 ⚙️ 仍是旧布局的 `right:62px`，桌面端两钮重叠（用户报告）。结构级修复：两钮包进 `.hspcb-fab-stack` 固定容器，纵向 flex + 10px 间距——间距由结构保证，后续任何定位调整都不可能再重叠；移动端断点同步收拢（36px 尺寸 + 12px 边距）。
- **修复（布局崩坏）**：`craft.css` 的 `.subject-cards/.tool-grid { minmax(0,1fr) }` 抹掉最小列宽，`auto-fill` 按内容 min-content 塞满几十列——首页「常用工具快速入口」整排卡片被压成竖条（用户报告）。改 `minmax(min(280px/300px, 100%), 1fr)`：宽屏保最小列宽、窄容器退化为单列防溢出；Edge headless 截图前后对比确认。
- **门禁**：`check:version` 新增 `index.html data-app-version` 断言（本轮发现的版本漂移缺口：该属性是 update-check 的本地版本依据，此前停留在 1.6.0 无人校验）。
- **发布工程**：新增 `scripts/publish-release.py`（创建 Release / 上传 APK 附件 / 删除，指数退避重试，token 经 git credential）；`apk-release.yml` 的 CI 构建修复（`set -u` 下 Windows 变量 unbound，runner 实测失败后修复并已推送）。
- **验证**：逻辑单测 14 项全绿；真网数据链验证通过（GH API latest=v1.8.1、asset 选择避让、APK 下载地址 HEAD 200/7.3MB、beta release 发现新版→删除回退 latest）；真机/模拟器安装器端到端因设备断开与镜像故障未跑完，待真机重连补验。
- 版本 1.8.0 → **1.8.1**（四处字面量 + data-app-version）。

### 结构治理与真移动适配（v1.8.0）
> 主轴：把「人工记得做」变成「结构上不可能错」——资产单一事实源、版本一致性门禁、Release 流水线；题库按科拆分实现懒加载；撤掉安卓桌面视口 hack，Web 与安卓共用真移动布局。

- **【结构】安卓资产副本移出 git**：`android/app/assets/web/`（112 文件副本）不再入库，`1.2/` 成为唯一事实源，`build-apk.sh` 第 0 步构建时同步——「Web 更新后忘记同步副本」这类漂移从根源上不可能发生，仓库同时瘦身。
- **【结构】APK 与签名密钥移出 git**：`android/releases/*.apk` 与 `debug.keystore` 不再入库，`.gitignore` 拦截 `*.apk`/`*.keystore`；新增 `apk-release.yml`（发布 Release 时自动构建 APK 挂附件，签名密钥走 `APK_KEYSTORE_BASE64` Secrets 注入）。android/README 新增「签名与分发」明示风险：历史里曾公开提交过旧 debug 密钥（git 历史不可抹除），正式分发必须换独立 release keystore。
- **【结构】新增 `check:version` 版本一致性门禁**：以 `package.json` 为单一事实源，锁死 `1.2/manifest.json`（新增 version 字段）、`AndroidManifest` versionName/versionCode、`build.gradle.kts` 两处版本字面量，并要求 CHANGELOG 含当前版本条目、`sw.js` CACHE_NAME 符合 `hspcb-v<N>` 且与头注释一致；接入 verify 链与 CI。
- **【结构】`check:asset-sync` 改造为同步演练**：按 build-apk.sh 第 0 步语义把 `1.2/` 拷到临时目录再逐文件哈希比对（CI 无需 Android SDK）；本地存在 `assets/web/` 副本时仅告警不拦截（副本是构建产物，陈旧属正常）。
- **【结构】CI 门禁差集修复**：`verify.yml` 此前漏跑 `check:asset-sync`（v1.7.1 新增的门禁恰恰没进 CI）——补入「⑤-b 安卓资产同步演练」与「⓪ 版本一致性门禁」，本地与 CI 门禁集重新对齐。
- **【性能】题库按学科拆分（P2）**：`data/exam-bank.json`（1001 KB 六科合一，进题库必拉全量）拆为 `data/exam/index.json`（1.7 KB 清单）+ `data/exam/{subject}.json`（六科分文件）；`app-exam.js` 改按科懒加载（`ensureIndex`/`ensureSubject`/`ensureLoaded` 三级），选了哪科拉哪科，六科外的题零成本延迟，SW 按文件缓存天然衔接。拆分后 1198 题 id 与内容逐题一致；mock-exam / 全局搜索 / 学习路径推荐同步适配（搜索索引未齐时后台补载并自动重搜）。
- **【体验】移动端真适配（P2）**：撤掉 `AssetResponder.java` 的 `width=1280` 视口改写 hack（此前手机上靠捏合缩放看桌面排版），`responsive.css` 补齐题库仪表盘 768px 断点收拢规则（grid 子项 `min-width:0`、筛选栏全宽、卡片换行、进度条弹性）；浏览器 390px 实测首页与题库页零水平溢出。
- **【工具】一次性修复脚本归位**：`dedupe-by-content.mjs`、`fix-answer-analysis-mismatch.mjs` 迁入 `scripts/legacy/`（面向拆分前布局的历史脚本，legacy/README 补录说明）；`scripts/lib/exam-bank.mjs` 提供拆分后题库的整库读取视图，供质检/冒烟门禁共用。
- **【结构】main-inline.js 按路由/导航/初始化拆分（P3）**：约 2460 行的单体 IIFE 拆为 `main-init.js`（初始化/defer 回填枢纽）/ `main-nav.js`（路由导航/事件委托）/ `main-views.js`（内容渲染器）/ `main-tools.js`（语文工具/计算器）四件套；跨文件共享状态收敛到 `window.HSPCBMain`（CD/PS/CE 缓存 + views 渲染器注册表），window 导出面与拆分前完全一致；门禁锚点（自检 C 的 syncModules 注入点）与 handler-integrity/runtime-defer-check/smoke 的引用同步迁移。
- **【结构】content-\* 三代归一（P3）**：`content-enhancement.js` + `content-enhanced-v2.js` + `content-deep-v3.js`（共 431 KB 代际累加的三个模块）字节级合并为 `js/content.js` 单一模块，执行序与拆分前加载序一致，index.html/sw.js/门禁引用同步更新（逻辑层内容去重留待后续内容治理）。
- **【学习科学】错题本接入简化 SM-2 间隔重复（P3）**：新增纯计算模块 `spaced-repetition.js`（记住 1→3→×ease 递增间隔；忘了 ease −0.2 下限 1.3、10 分钟重试）；错题卡片带复习排期徽标与「✓ 记住了 / ✗ 忘了」自评按钮（连对 3 次自动标记已掌握）；仪表盘新增「今日应复习」迷你组件（新布局默认启用，老布局可在「添加组件」中手动添加）。
- **【工程】Pages 发布期压缩（P2）**：新增 `scripts/build-pages.mjs`（esbuild 仅压缩 gh-pages 产物，仓库保持源码形态；压缩后逐文件语法校验 + 关键标识符抽查防改名破坏），pages.yml 发布前先构建 `dist-pages/` 再上传。
- **【工程】零依赖本地服务脚本**：`scripts/serve.mjs`（node:http 静态服务）接替 `npm run serve` 的 python 实现，无 python 的机器也能本地起服务。
- **【工程】真实浏览器 E2E 入 CI（P2）**：Playwright（devDependencies，不破坏「运行时零依赖」）覆盖五条主路径——六科导航切换、题库筛选与判分、错题本（`?demo=1` 演示数据）、全局搜索、模拟考试组卷；`e2e.yml` 每次 push/PR 自动跑（node 20 + chromium），失败上传 trace 报告。
- **【修复】演示数据空池缺陷（E2E 发现）**：v1.8 懒加载下 `demo-mode.js` 的 `inject()` 就绪判断（`!eps.examData`）会漏过「清单已载、题目未载」状态，`?demo=1` 自动注入拿到空题池——改为 `_hasAllQuestions()` 判定并单次补载防死循环。
- **【缓存】CACHE_NAME hspcb-v21 → hspcb-v22**：本轮 CSS/JS/数据均有变更，递增缓存版本使存量用户自动换新。
- 版本 1.7.1 → **1.8.0**（package.json / PWA manifest / AndroidManifest / Gradle 四处同步，versionCode 8 → 9，`check:version` 门禁把关）；补打 v1.5.0–v1.7.1 六个历史 tag 并随首个 v1.8 提交推送。
- **验证**：`npm run verify` 十二阶段全绿（含 121 项运行时检查、61+14+29+15 四组单测、77 项冒烟、同步演练 120 文件一致）；Playwright E2E 五条主路径多轮全绿；`build:pages` 发布压缩实测 JS −29.9%（3.80→2.66 MB）/ CSS −28.7%，产物逐文件语法校验 + 关键标识符抽查通过；真实浏览器全链路（题库懒加载 → 答题 → 判分 → 解析）通过；`build-apk.sh` 端到端构建通过；390px 移动视口布局复验通过。

### 第二轮全量 bug 排查修复（v1.7.1，聚焦 v1.5.2–v1.7.0 三批新文件）
> 门禁基线全绿后，深度代理逐文件复查液态玻璃 / 参赛包 / 安卓端三批新增文件与既有代码集成点，确认并修复 6 处缺陷，另新增 1 道防漂移门禁。

- **【高】首页「学习仪表盘」按钮打开空白 section**：`showSection('study-dashboard-section')` 只切区不渲染（studyDashboard.render 的触发点在 navigateToolPage('study-dashboard')）——按钮改走 `navigateToolPage`，点击即见完整仪表盘。
- **【中】「清除演示数据」清不掉打卡连击**：demo 打卡写在 HSPCBStore 轨，`resetAll()` 只清 v2 主档——`clear()` 补 `purgeAll()` 两轨成对清（对齐 learning-tools 清除流程），兑现 confirm 文案承诺。
- **【低中】演示数据与错题本页脱节**：错题本页读独立存储 `hspcb_error_notebook`，demo 此前只写 `wrongQuestions`（仅仪表盘计数可见）且「笔记」是死数据——现在按 `addError` schema 组装五科各 2 道示例错题写入错题本（其渲染器无英语，跳过英语），删除死笔记注入，toast 文案与实际落点精确对齐；`hasDemoData` 双轨检测。
- **【低】demo 双触发竞态**：`?demo=1` 与手点按钮并发可双份执行（重复快照消耗槽位）——加 `injecting` 标志。
- **【低】build-apk.sh 工具链探测健壮性**：WindowsApps python 存根「存在但执行失败」导致构建中断——逐候选执行校验（python3/python/pythoncore 直径）；java/keytool 探测失败给出明确报错；删除无意义的 java 探测残留行。
- **【低】Android Studio 工程文件可构建化**：AGP 8.5 不兼容 manifest 的 `package=` 属性（aapt2 脚本路径依赖它）——gradle 改用 AGP 7.4.2 + Gradle 7.6.4，并显式挂载扁平布局（java/res/assets/manifest）与 1.2/ 资产刷新任务；仍标注「未本机验证，以脚本为准」。
- **新增门禁 `check:asset-sync`**：比对 `1.2/` ↔ `android/app/assets/web/` 的文件清单与内容哈希（111 文件），防止 Web 更新后忘记同步安卓拷贝导致 APK 内容陈旧；纳入 verify 链。
- **验证**：全量 verify 十一阶段全绿（121+61+14+29+75 + 资产同步 111 文件一致）；v1.7.1 APK 真机（Redmi / Android 16）重装启动零 crash。
- 版本 1.7.0 → **1.7.1**（Web、Manifest、Gradle 三处同步）。

### 原生安卓端（v1.7.0）
> Kotlin/Java 原生壳 + 内嵌 Web 应用的混合架构：`android/` 目录新增原生工程（零第三方依赖），完整保留 Web 端全部核心功能与界面风格。

- **原生壳**：`MainActivity`（Java，无 androidx/第三方库）以 WebView 加载虚构资产域 `https://appassets.local/`，`shouldInterceptRequest` 将请求映射到 APK 内 `assets/web/**`（仓库 `1.2/` 同源拷贝）——不创建 socket、不走网络，离线完整可用；https 语义下 localStorage / fetch / Web Speech 正常。
- **架构决策记录**：初版本地 HTTP 服务器方案在 Android 16 真机（Redmi 23117RK66C）上实测绑定 loopback 报 `EPERM`，改为拦截式资产域（androidx.webkit AssetLoader 同原理的最小手写实现，保持零依赖）。
- **原生能力**：系统返回键映射 WebView 后退、外部链接移交系统浏览器、随系统明暗切换原生主题（values-night）、启动器图标复用 PWA 图标。
- **构建**：`android/build-apk.sh` 一键免 Gradle 构建（aapt2 → javac → d8 → zipalign → apksigner，零 Maven 依赖）；同时提供 Android Studio 工程文件（gradle 路径未在本机验证）。debug.keystore 入库保证升级签名一致（仅测试分发）。
- **验证**：真机（Redmi 23117RK66C / Android 16）安装、启动、玻璃 UI 渲染、随机出题全链路（data-call 委托 + 题库资产拦截 + 题目详情）通过，零 crash；截图见 `android/screenshots/`。
- **产物**：`android/releases/HSPCB-v1.7.0-debug.apk`（versionName 跟随根 package.json，当前 1.7.0）。Web 端零改动。
- 版本 1.6.0 → **1.7.0**。

### 参赛级打磨（v1.6.0）
> 按大型赛事通用评审维度（创新性 / 技术性 / 艺术性 / 完成度）系统补强，配套答辩材料 `COMPETITION.md`（评审维度映射、三分钟演示脚本、答辩 Q&A 预案与诚实边界声明）。

- **参赛展示页** `showcase.html` + `css/showcase.css`：一屏数据带（1198 题 / 六科 / 168 考点 / 122 工具 / 10 门禁 / 0 上传）、六大功能矩阵、十阶段门禁与安全隐私设计（评委可复现验证）、三分钟体验路线；纯静态零 JS，与主应用同款 CSP，响应式 + 自动暗色。
- **首页 Hero CTA**：welcome 卡新增「🎲 随机挑战一题」（`startHeroQuiz`：题库未就绪时先惰性预热再随机出题并导航到题库模块）与「📊 学习仪表盘」直达、作品展示入口。
- **评委演示模式** `js/demo-mode.js`：一键注入示例错题（六科各 4 道真题改写）/ 打卡连击 12 天 / 笔记，注入前自动快照可恢复；设置 → 通用 提供注入与清除入口，`?demo=1` 每会话自动一次；题库未就绪时异步等待。
- **无障碍基线**：skip-link（跳到主要内容）+ 全局 `:focus-visible` 键盘焦点环 + home-section `tabindex`，页脚新增作品展示页链接。
- **接线**：index.html 增 meta description；`sw.js` `hspcb-v20 → hspcb-v21`（showcase / demo-mode 入册）；版本 1.6.0。

### 液态玻璃主题包（v1.5.2）
> 参考三个液态玻璃实现提炼共享材质语言，用 Web 原生能力等价落地：liquid-glass-js（Apple Liquid Glass 的 WebGL 复刻，提供折射/模糊/色调参数）、kyant0/AndroidLiquidGlass（Compose「backdrop 层 + 前景玻璃」架构）、liquid-glass（iOS/RN 原生材质）。未引入任何参考项目代码或依赖。

- **主题包** `css/themes/liquid-glass.css`：主要卡片（学科卡/工具卡/知识卡/题库项/弹窗/通知/迷你组件）、导航条与悬浮按钮统一为磨砂玻璃材质——`backdrop-filter: blur+saturate`、上缘反光高光条、内描边、弹性 hover 形变（尊重 `prefers-reduced-motion`）。
- **液态折射增强** `js/liquid-glass.js`：注入 `feTurbulence + feGaussianBlur + feDisplacementMap` SVG 折射滤镜，Chromium 下经 `backdrop-filter: url(#…)` 产生背景折射形变；门控条件不满足（Firefox/Safari、`prefers-reduced-transparency`、deviceMemory<4、省流/2G）时自动回退纯磨砂，CSS 另有实底兜底。经 tick 轮询感知主题切换（≤1s 生效），与 theme-loader 零耦合。
- **背景色斑**：Chromium 增强模式下 body 增加三处柔和径向渐变色斑，让折射有可感知的「液」感；暗色模式独立配色。
- **接线**：theme-loader PACKS 注册「液态玻璃」（设置 → 通用 → 外观主题包 动态出现）；index.html 登记 defer 脚本；`sw.js` `hspcb-v19 → hspcb-v20`。
- 版本 1.5.1 → **1.5.2**。

### 全量 bug 排查修复（v1.5.1，含 v1.5 新模块回归）
> 对 main 全量跑九道门禁 + deep/static/handler 三扫描 + 浏览器端到端；修复 12 处真实缺陷（3 高 / 5 中 / 4 低），并修正 1 处检查器误报。基线门禁全绿后方可发布。

**高**
- **deep-link**：`?goto=settings` 深链 100% 失效——defer 批执行时 `readyState` 已是 `interactive` 而同批后面的 settings-center 尚未装载，路由立即扑空且 URL 被抹掉。改为等 `DOMContentLoaded`（defer 全部就绪）再路由。
- **schedule-engine**：作息源 404/校验失败后每秒 tick 触发无限 refetch（请求风暴）。新增本会话失败标记，换源（`configure`）时解除。
- **CI（verify.yml）**：手工步骤缺 `check:csp` / `check:theme` / `check:schedule` 三个门禁，v1.5 的 CSP 与作息门禁在 CI 形同虚设——补齐；孤儿测试 `test-schedule.mjs` 挂入 `npm test` 链（29 项随 CI 执行）。

**中**
- **progress.updateSettings** 浅合并导致旧档/导入数据缺 `notifications.providers` 等子键时，通知开关/插件启停/锁定 PIN/布局持久化五条链路静默失败——新增 `fillSettingsDefaults` 按 DEFAULTS 深补齐后再交给 mutator。
- **notification-center** 去重判定发生在全局限流窗口更新之后，周期性重试同一 id 会持续压制其它模块通知——调整顺序并用时间推进法回归（deduped 不刷新 lastGlobal）。
- **automation.fire** 冷却在通知被接受前落盘，一次限流冲突即吞掉当天打卡提醒——改为 `notify` 返回 `ok` 才写冷却；打卡读取改走 `HSPCBStore.getCheckin()` 归一化（旧数组形态数据此前被恒判「未打卡」）；冷却表自动清理 7 天前条目。
- **settings-center 锁定模式**：选择器匹配不到真实清除入口（`#clear-data-btn`）且盖不住后渲染按钮——改为主体 `body.hspcb-locked` + platform.css 类选择器规则（CSS 天然覆盖动态 DOM），补 `#clear-data-btn` 与 `.btn-reset-stats`。
- **dashboard-widgets / automation 打卡读取**：绕过 `getCheckin()` 归一化，旧档连击恒 0、19 点后每天误报——统一改走归一化读取器。

**低**
- 仪表盘「学习次数」NaN：`gameScores` v2 默认为对象形态无 `.length`——gatherData 读取后归一化为数组。
- dashboard `add()` 允许重复添加同一组件（clock 单例 tick 会被顶掉冻结）——同组件去重；插件迟到 `register()` 时刷新「添加组件」下拉。
- 插件 5s 超时判失败后迟到注册成功，`list()` 出现双重条目——成功注册撤回同 id 失败记录。
- `theme-toggle` 切换不同步 `settings.theme`（设置下拉显示旧值）——apply 内同步；设置中心「关于」版本号读 `data-app-version`（index.html 根标签，随版本更新）。
- schedule `validate` 放开引擎本就支持的数字型 `weeks`；deep-link `tool:` 对无六科前缀工具（如 `chem-equilibrium`）回退为触发页面上的 `data-tool` 入口按钮。
- **检查器修正**：`handler-integrity.mjs` 只扫 index.html 导致 4 个 data-tool 误报 unrouted（case 已迁至 main-inline.js）——扫描范围并入 main-inline.js，误报清零（122 tool / 127 case / 0 unrouted）。
- `study-dashboard` 清理重复声明的 `readProgress/readStore` 死代码；「近期活动」改一次性拼接（孤立 `</div>` 会被 innerHTML 解析器丢弃）。
- 版本号 1.5.0 → **1.5.1**。

### 平台化（v1.5 T1–T14，借鉴 ClassIsland / Class-Widgets-2 渐进式迭代方案）
> 依据 `ITERATION-PLAN.md`（对两个参考项目的九维度架构调研与迁移筛选）执行；待确认项按约定跳过。

- **T1 tick 总线** `js/tick-bus.js`：以系统秒变化触发的 1Hz 全局心跳（250ms 轮询检测，页面隐藏降频 5s），订阅者异常隔离。存量 17 处 setInterval 的迁移留待第二批（涉及番茄钟调用关系，待确认项跳过）。
- **T2 通知中心** `js/notification-center.js`：Provider 注册表 + payload 规范（id/level/title/message/duration/closable）+ 队列（并发≤3、同 id 60s 去重、全局限流 1 条/10s、error 豁免）+ 应用内 toast（暗色令牌适配）+ PWA 系统通知桥接（用户手势授权，仅页面后台时投递）。
- **T3 题库分页**：`app-exam.js updateExamList` 每页 50 条 + 「加载更多」，不再一次性渲染全量 1198 题。
- **T4 设置中心** `progress.js` 新增 `settings` 段（通知/插件/仪表盘布局/作息/安全/外观）+ `getSettings/updateSettings` API；`importData` 净化器对 settings 实施子键白名单；页角 ⚙️ 打开 `js/settings-center.js` 弹窗（通用/通知/作息表/备份/安全与插件五个页签）。
- **T5 启动自检** `js/boot-guard.js`：DOMContentLoaded 后 5s 体检 8 个关键模块，缺失计数并通知；连续 2 次失败写入隔离名单供注册表型模块跳过；`?safe=1` 安全模式（跳过插件）。
- **T6 作息时间轴** `js/schedule-engine.js` + `data/schedules/study-example.json`：Entry 三类时段 + preparation 预备态；周规则 all/odd/even/cycle/list；调休与整日覆写；多规则按特异性合并。纯计算导出 `_pure`，配套 `check:schedule` 数据门禁与 `test-schedule.mjs` 29 项单测。不支持跨午夜时段（文档明示）。
- **T7 仪表盘组件化** `js/dashboard-widgets.js`：定义/实例/预设三层模型，挂载于 `#study-dashboard-app` 末尾并自动补挂；内置时钟/当前时段/错题概览/打卡连击四卡，可增删排序（布局存 `settings.dashboard.layout`）。番茄钟组件待确认项跳过，以打卡连击替代。
- **T8 备份快照** `progress.js`：每日首启自动快照 3 槽位轮转（含日期与记录数），设置 → 备份可恢复；超配额静默跳过并告警。
- **T9 语音朗读** `js/speech-service.js`：Web Speech API 封装 + `[data-speak]` 全局委托；接入英语题目详情朗读按钮与单词卡朗读按钮（音色缺失自动隐藏；语文朗读入口属待确认项跳过）。
- **T10 事件总线** `common-utils.js` 增 `HSPCBBus`：已发布 `exam:answered`（app-exam）与 `checkin:done`（learning-tools）；游戏化积分链路迁移涉及重复计奖风险，属待确认项跳过（示例插件作为首个订阅方验证链路）。
- **T11 轻插件** `js/plugin-loader.js` + `plugins/example/`：清单校验（id/name/version/apiVersion/entry）、apiVersion 主版本门槛、同源 script 注入（CSP 友好）、5s 装载看门狗、失败自动停载、`?safe=1`/设置开关跳过；示例插件演示事件订阅 + 仪表盘卡片注册；README 新增「写一个插件」。
- **T12 作息编辑器**：设置 → 作息表 → 新建/编辑我的作息；规则/时段行表单（一期不做拖拽），保存前经引擎校验，存 `HSPCBStore('schedule.custom')` 并以 `store:` 源启用。
- **T13 自动化规则** `js/automation.js`：打卡提醒（19:00 后每自然日一次）、错题积压 ≥50（冷却 24h）、作息时段开始提醒（每时段一次，默认关）；全部本地判定，可在通知设置按 Provider 关闭。
- **T14 生态三件套**：主题覆盖包 `css/themes/sepia.css`（加载失败自动回退）+ `?goto=` 深链路由（`js/deep-link.js`，含 tool: 前缀）+ 锁定模式（PIN 防误触隐藏清数据入口，明示非加密）。
- **接线**：`index.html` 新增 11 个 defer 模块与 platform.css；`sw.js` CACHE_NAME `hspcb-v18` → `hspcb-v19`（新模块与插件资产入册）；`package.json` 1.5.0，verify 链插入 `check:schedule`。
- **门禁**：smoke 53 → 68（新增 13 个模块装载与 API 断言）；test-progress 49 → 61（设置净化/快照恢复 12 项）；test-schedule 新增 29 项；`npm run verify` 十阶段全绿。

### 数据（P1-6 数据层去重）
- **题库二轮内容去重**：1301 → **1198**（本轮归档 103 条，累计 520/1718 = 30.3%）。`exam-bank.json` 1,090,210 → 1,000,678 B（gzip 256,399 → 234,210 B）；归档写入 `1.2/data/_archive/duplicates-2026-10-25.json`（含补删的 `chemistry_2021_103` 与 2026-10-25 前一轮 102 条）。
- **内容去重门禁**：`validate-data.mjs` 新增「题干 + 选项集合 + 正确选项内容」指纹（选项按内容排序，识别仅选项顺序不同的副本；无选项英语填空题排除），命中即失败。当前内容重复 0；重复题反向注入按预期熔断。
- **分科答案均衡**：去重后物理 D 占比 34.8% 触发 C3 红线，按 T1-3 流程重跑 `balance-answers.mjs`（7 题换位，内容守恒、解析字母同步），六科最大字母占比回到 25.0%–31.5%。
- **文案计数同步**：README / `index.html` / `promo.html` / `presentation.html` 的 1301 → 1198；README 答案分布更新为 A236 / B224 / C225 / D265（950 道四选项单选题）。
- 新增 [P1-6 数据层去重量化 + 懒加载评估](P1-6-DATA-DEDUP-AND-LAZY-LOADING-AUDIT.md)：剩余重复 0；首访 54 脚本 / 3.47 MiB JS、约 1.29 MB 数据请求、SW 预缓存 5.68 MiB（141 次请求 / 9.12 MB）；建议先做隐藏容器数据按需 + 题库预热分级，JS 逐模块懒加载暂缓。

### 性能（P1-6 A+B 懒加载）
- **A-1 框架题/变式题按需加载**：删除 `content-enhanced-v2.js` 首屏两个自动 init 轮询；`render()` / `renderVariationRecommender()` 在首次导航进入工具时才请求 `framework-questions.json` / `variation-bank.json`（1 次/工具），加载中与失败重试 UI 保留。首屏三个隐藏容器不再提前渲染。
- **A-2 学习路径首次进入再初始化**：`learning-path-recommender.js` 取消 `DOMContentLoaded` 初始化；`render()` 首次进入时 `ensureInit()`，才加载 `answer-templates.json`、词表、`knowledge.json` 并分析错题本。
- **B 题库预热分级**：`app-exam.js` 在 `saveData`、`effectiveType` 为 slow-2g/2g/3g、`deviceMemory < 2` 时跳过空闲预热；其余网络保持 `requestIdleCallback` 预热 + 6 s 超时，进入题库仍由 `ensureLoaded()` 按需加载。
- **实测（Edge headless，本地 no-cache）**：首屏数据请求 6 个 / 1.29 MB → **1 个题库 / 977 KB**（3G 模拟下 **0 个 / 0**）；DCL 495→337 ms、FCP 444→312 ms（同机单次，绝对值乐观）。按需打开：框架题 30 张题卡、变式题 6 个分组、学习路径 3,043 字符，均只发对应数据请求。
- `npm run verify` 九阶段全绿（exit 0）；smoke 46 → 50（新增 4 条懒加载静态断言）。
- `sw.js` CACHE_NAME `hspcb-v17` → `hspcb-v18`（3 个模块脚本行为变更，已装 SW 需更新缓存）。

### 性能（P1-6 E+F 预缓存分层 / DOM 瘦身）
- **E-1 SW 预缓存分层**：安装阶段 `CORE_ASSETS` 只保留应用壳 **22 个 / 0.83 MiB**（原 83 个 / 5.68 MiB）；新增 `DEFERRED_ASSETS` **50 个 / 3.30 MiB**（工具脚本、演示页、打印样式）；`DATA_ASSETS` **12 个 / 1.54 MiB 不再预缓存**，继续由运行时网络优先缓存。
- **E-2 空闲后台补齐**：`sw-register.js` 在 SW ready 后、网络允许（非 saveData / 非 2G·3G / deviceMemory ≥ 2）时经 `requestIdleCallback` 发 `{action:'warm'}`；SW 每批 6 个补齐 `DEFERRED_ASSETS`，已缓存则跳过。3G/省流设备跳过，未使用工具首次打开需联网。
- **F 语文知识库惰性实例化**：`index.html` 中 `#chinese-section` 的 20 张大表包进 `<template data-lazy-content="chinese-table">`，首次进入语文时由 `materializeSection()` 展开；`showSection()` 与 `app.js navigateTo()` 双路径接线。标题与 `.key-point` 保留，不影响全局搜索。
- **实测（Edge headless，本地 no-cache）**：首屏 DOM 3,864 → **2,824（-26.9%）**，进入语文后 20 张表展开、节点回到 3,864；SW 12 s 缓存默认网络 72 条（无题库）/ 3G 22 条；请求 137（默认）/ 86（3G），重复请求 63 / 20。
- `npm run verify` 全绿（exit 0）；smoke 50 → 53（新增 3 条 E/F 静态断言）。

## v1.4 (2026-10-25)

「开前门」版本：分发可访问、安全边界闭环、工程债务继续清偿。

### 分发（P0）
- **GitHub Pages 上线**：`.github/workflows/pages.yml` 在 push 到 `main` 时自动把 `1.2/` 目录发布为静态站点（`actions/upload-pages-artifact` + `deploy-pages`），纯静态仓库无构建步骤；README 顶部加入在线使用入口。
- **仓库清污**：`.uploads/`（372 KB）与 `.trae-html-share-packages/`（5.6 MB）移出工作区并写入 `.gitignore`（连同 `*.zip`），阻断后续误提交；README 指向已删除 `docs/` 的悬空引用同步清理。

### 安全（P0/P2）
- **备份导入 schema 校验**：进度导入不再直接信任外部 JSON，按白名单重建对象（键名/类型/长度逐项校验），非法字段丢弃而非合并；配套 12 项单测覆盖原型污染、超长字段、类型错位等用例。
- **SECURITY.md**：新增漏洞报告渠道与响应预期。
- **CSP 闭环**（见下）：`script-src` 与 `style-src` 双双收紧为 `'self'`。

### 安全（CSP 收紧 T12，DEV-PLAN T3-4）
- **A 类清零**（T3-4c）：`index.html` 静态内联事件属性（`onclick="toggleTheme()"` / `onkeyup="chineseSearch()"`）改为 `data-action` 委托，标签上不再有任何 `on*` 属性；`window.toggleTheme` 保留导出。
- **C 类清零**（T3-4d）：`js/*.js` 371 处 + `index.html` 内联脚本内 25 处 JS 生成的内联事件属性全部改为 `data-call` / `data-hook` 声明式委托，新增委托中枢 `1.2/js/csp-delegation.js`（参数编码集 `@el`/`@ev`/`@val`/`@s:`/`@n:` 等）。
- **B 类清零**（T3-4e）：6 个内联 `<script>` 块（2512 行）全部外置为外部脚本——`js/error-fallback.js` / `js/theme-bootstrap.js`（head，非 defer）/ `js/main-inline.js`（body 原位，非 defer，2290 行主逻辑）/ `js/home-collapse.js` / `js/theme-toggle.js` / `js/sw-register.js`（defer，置于 `app.js` 之前），内容字节级保真，执行序经 `check:runtime` 复验与外置前一致。
- **meta CSP 收紧**：`script-src` 移除 `'unsafe-inline'`（现为 `'self'`）；`style-src` 的 `'unsafe-inline'` 已于 D3 完成后一并移除（见下条）。
- **D3 模板内联样式清零 + `style-src` 去 `unsafe-inline`**：js/ 侧 **3620 处**模板 `style` 属性改写为 `data-style`，由新增 `js/cssom-style-bridge.js`（MutationObserver 监听新增节点后 `el.style.setProperty` 写入）落地；`theme-dark.css` 第 6 节 **344 条** `[style*="..."]` 覆盖选择器同步改写为 `[data-style*="..."]`（data-* 保留模板原文、不参与 CSSOM 序列化归一，暗色匹配语义不变）。**弹窗样式外置**（D4）：分析报告 / 复习计划表 / 知识点卡片打印三个 `window.open` 文档的内联 `<style>` 抽为 `css/print-report.css`、`css/study-plan-print.css`、`css/knowledge-card-print.css`，加载指示器 `@keyframes ll-spin` 迁入 `css/style.css`。门禁 9 → 12 条断言（新增 B3 `style-src` 无 `unsafe-inline` / D3 模板 `style` 属性 = 0 / D4 模板内联 `<style>` = 0），反向注入验证按预期熔断。**`computed-style` 回归 18/18 组合零差异在 `style-src 'self'` 下取得。**
  > 一并否决的方案：`style="..." → data-st="st-<hash>"` + 生成 `[data-st][data-st]` 属性选择器规则。因内联样式击败一切非 `!important` 选择器，(0,2,0) 的属性选择器无法等价复现优先级，实测光态每科 186 处、暗态每科 338 处回归（共 4716 处），已回滚。
- **D 类静态侧清零**（T3-4f）：2 个 `<style>` 块外置为 `css/responsive.css`（1159 B）与 `css/chinese-knowledge.css`（8894 B，逐字节保真，层叠地位不变）；37 处静态 `style` 属性类化——工具徽标 ×16 → `.tool-tag.math/.chinese/.english`、区块间距 ×11 → `.tools-section.mt-16/20/24`、知识面板 ×4 → `.knowledge-panel--math/--english`、tab-pane ×6 → `.tab-pane/.is-hidden`，令牌补入 `tokens.css`；`theme-dark.css` 原「属性内容匹配」型暗色专则（`[style*="..."]` + `!important`）随 style 属性移除而静默失效，已按类选择器重建 7 条对等规则（不加 `!important`，靠特异性 (0,2,0)/(0,3,0) 胜出，补丁层 `!important` 158 → 21）。**computed-style 回归 harness**（Edge headless，9 学科 × light/dark = 18 组合逐元素逐属性比对）验证外观零变化。
- **style-src 口径精确化**（T3-4f）：`style-src 'unsafe-inline'` 只管辖产生 `style="..."` 属性字符串的三种来源（静态属性 / `<style>` 块 / JS 字符串模板）；`el.style.prop=` / `el.style.cssText=` 属 CSSOM 写入，**不受管辖**。据此纠正旧口径把 3624（模板属性，受管辖）+ 328（CSSOM，不受管辖）= 3952 混计为「JS 样式写入」的错误；`ctx.fillStyle`/`ctx.strokeStyle` 等 Canvas API 亦不算样式写入（曾致 3929 之误）。实测 **js/ 侧模板 style 属性 3624 处 / 42 文件 = 20 动态（`${}` 插值）+ 3604 静态**，为 D3 立项的准确基数。
- **门禁加严**：`check:csp`（`scripts/check-csp-inline.mjs`）由 3 条断言增至 7 条（A1/A2/A3/B1/B2/C1/C2），A/B/C 三类任一残留或 `script-src` 回退 `unsafe-inline` 即失败；7 项注入熔断自检全部按预期触发。
- **门禁再加严**（T3-4f）：`check:csp` 7 → 9 条断言（新增 D1 `<style>` 块 = 0 / D2 静态 `style` 属性 = 0），D 类计数拆分为受管辖/不受管辖两项；9 项注入熔断自检（含 D1/D2 临时注入）全部按预期失败后复原（备份还原，SHA-256 字节一致）。
- **修复 CSS 注释 `*/` 陷阱导致的规则静默丢失**（T3-4f）：`css/style.css` 注释中 `--tag-*/--panel-*` 的 `*/` 提前闭合注释，后续文字连同 `.tools-section.mt-16` 规则被吞成非法选择器遭解析器整体丢弃（CSSOM 584 条中 mt-16 缺失而 mt-20/24 均在），该类化区块实算值一度偏离 16px；改为 `--tag-* 与 --panel-*` 后恢复。
- **外置暴露并修复的存量缺陷**：`runtime-defer-check` T2-4 正则把 `typeof window.loadModuleContent === 'function'` 误判为赋值（`(?!=)` 修复）；其第 2 节静态检查面扩展至全部解析期脚本；`smoke-app` 三条接线断言改为「html 引用外链 + 外链含符号」双重断言；`sw.js` 补入遗漏的 `csp-delegation.js` 与 6 个新外置文件，CACHE_NAME `hspcb-v14` → `hspcb-v15`（53 个引用 js 全部预缓存）；`theme-bootstrap.js` / `theme-toggle.js` 的裸 `localStorage`（v1.3 T4 既有白名单例外）登记进 lint 基线。
- **顺带修复透镜计算器两个存量缺陷**（ERRATA P0-20）：5 个三元字符串缺 opening quote，浏览器模拟实证该按钮自上线起编译失败、从未可用；`m=v/u` 缺负号，实像/虚像场景正倒立输出与页面自有参考文本相反。
- `npm run verify` 九阶段全绿（data PASS / collisions OK / theme 6（T2 补丁层 `!important` 158 → 21、T3 承重墙 99 完整）/ **csp 12/12** / lint 9+1 基线 / content 13+6 基线 / runtime 121 / **test 49+14** / smoke 46）；computed-style 回归 18/18 组合零差异（`style-src 'self'` 下）。
- `sw.js` CACHE_NAME `hspcb-v16` → `hspcb-v17`，`cssom-style-bridge.js` 与 3 个弹窗样式表纳入预缓存。

## v1.3 (2026-09-30)

工程化与体验优化版本。全部改动基于 [docs/OPTIMIZATION-TASKLIST.md](docs/OPTIMIZATION-TASKLIST.md) 的深度优化任务清单（T1–T14）。

### 性能
- **T2**：45 个模块脚本 `defer` 加载（common-utils/progress 保持同步）；1.4MB 题库首屏不再拉取，改为浏览器空闲预热 + 进入题库模块按需加载；learning-path 复用已加载题库，避免二次 fetch；mock-exam 修复 `window.examBank` 从未挂载的问题（此前永远只使用内置 20 题）。
- **T6**：theme-dark.css 高频硬编码色值收敛为 `--dm-*` 令牌引用（39 处，外观零变化）。
- **T10**：SW 版本注释同步（v7→v13），CACHE_NAME 递增至 `hspcb-v13`。

### 健壮性
- **T3**：head 内联错误兜底（`window error` / `unhandledrejection` 捕获 + 节流 toast）；app-exam 渲染路径统一 `escapeHtml`；`subjectStats` 补齐六科。
- **修复 3 个 v1.2 静默失效 bug**（由新错误兜底首次暴露）：
  1. `missing-tools.js` 与 `app-chemistry.js` 三处顶层 `const` 重名（chemistrySafetySystem / electrochemistryViewer / organicConverter），导致 missing-tools.js 整文件解析失败、自 v1.2 从未执行——重命名为 `chemistrySafetyQuiz` / `electrochemistryViewerLite` / `organicConverterLite` 并暴露到 window；
  2. `showSection` / `setActiveNav` 困于 IIFE，3 个首页快捷按钮 onclick 必抛 ReferenceError——已暴露到 window；
  3. 新增 `scripts/check-global-collisions.mjs` 扫描同类问题并纳入 `npm run verify`。
- **T1**：70 道无选项的英语听力/阅读/完形题补齐 options（此前点击作答直接 TypeError）。
- **T4**：新增 `HSPCBStore` 门面（`hspcb.st.*` 命名空间、旧 key 透明搬迁、统一 try/catch）；27 个模块的 `localStorage` 调用全部收敛（主题引导/主题应用/数据导出枚举按白名单保留原生读写）。

### 题库与数据
- **T5**：exam-bank schema v2——各科 `exams` 字段更名为 `questions`，全部消费方同步并保留旧字段兼容读取。
- **T8**：选择题答案分布由 A502/B434/C285/D249 均衡至 **368/368/366/368**（200 道题在安全规则下整体互换选项位置，正确性不变）。
- **T13（部分）**：真题练习系统修复为六科全部可见可选（此前数学/语文/英语的题不进列表、筛选器缺失三科选项）；年份筛选扩展至 2018–2026。

### 安全与可访问性
- **T12**：CSP meta（`object-src 'none'`、`base-uri 'self'`、`form-action 'self'` 等；因大量 innerHTML 生成的内联事件处理器暂保留 `unsafe-inline`，后续结合事件委托逐步收紧）+ `referrer` 策略。
- **T7**：导航/目录 landmark `aria-label`，主题切换按钮静态 `aria-label`/`aria-pressed`。

### 工程化
- **T14**：GitHub Actions `verify` 工作流（push/PR 自动跑数据质检 + 声明碰撞扫描 + 单测 + 冒烟）。
- **T9**：删除死文件 `1.2/check-syntax.js`（硬编码仓库外路径）与 `1.2/expand-exam-bank-unified.py`（2 字节空文件）；修正 `handler-integrity.mjs` 误报（补扫内联脚本、更新 critical 清单）。
- **T11（审计结论）**：47 个 JS 文件全部被 index.html 引用（无死文件），冗余为同族多版本并行；实际合并需要逐模块回归，列为后续迭代项。

### 已知遗留（后续版本）
- T11 同族模块合并与按需拆包（需逐模块回归测试）。
- T13 数学/语文题量扩充（200 → 约 340，需内容贡献）。
- CSP 收紧（需先把 innerHTML 生成的内联 onclick 改为事件委托）。
- 新增题请遵循 schema v2 与「无内部备注」规则，`npm run verify` 全绿后提交。

## v1.2 (2026-09-12)

- 六科全覆盖 + PWA + 游戏化学习平台（新增数语英三科 / 3D 分子 / 互动模拟 / 全局搜索 / 学习路径 / 暗色模式 / 扩展题库）。
- Phase A 稳定化：语法错误修复、首页卡片嵌套修复、165 个重复题 id 去重、`progress.js` 统一进度存储（v1 迁移）、validate-data / smoke / progress 三套门禁、统一暗色主题。
- 内容补全：256 条短解析扩写、312 条占位解析清零。

## v1.1

- 物化生三科初版（只读归档于 `1.1/`）。
