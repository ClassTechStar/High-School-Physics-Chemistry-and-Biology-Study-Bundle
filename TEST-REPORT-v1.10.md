# v1.10.0 测试报告（TEST REPORT）

> 版本：1.10.0 · 基线：v1.9.0 后继（main）· 日期：2026-11-30
> 环境：Windows 11 · Node 26 · Chromium（Playwright）· Android SDK 34 / build-tools 36.0.0

## 一、执行命令与结果

| 项 | 命令 | 结果 |
|---|---|---|
| 全量门禁 | `npm run verify` | ✅ 通过（19 道门禁 + 12 组单测 + 冒烟 77 项） |
| 端到端 | `npx playwright test` | ✅ **35 passed**（26 既有 + 9 内容中心） |
| 发布期压缩 | `npm run build:pages` | ✅ JS −30.8%（3,993,806 → 2,763,912 B）；CSS −28.2%；151 文件 |
| 安卓打包 | `android/build-apk.sh` | ✅ HSPCB-v1.10.0-debug.apk（versionCode 13 / minSdk 24，签名校验通过） |
| 覆盖度报告 | `npm run coverage` | ✅ 维度齐全（题量 1218 / 知识点 180 / 内容条目见下） |

## 二、分门禁明细

| 门禁 | 结果 |
|---|---|
| `check:version` | ✅ v1.10.0 五处一致；CACHE_NAME=hspcb-v33 |
| `check:data` | ✅ PASS（0 warnings，1218 题三处交叉一致） |
| `check:vocab` | ✅ 100 词 / 803 断言 / 0 失败 |
| `check:formulas` | ✅ 30 条 / 212 断言 / 0 失败 |
| `check:cards` | ✅ 18 卡 + 15 组 / 269 断言 / 0 失败 |
| `check:coverage-scan` | ✅ 1147 断言 / 0 失败（tags、grade 100% 覆盖） |
| `check:collisions` | ✅ 全局命名无碰撞（新增 HSPCBContentHub） |
| `check:theme` / `check:md3` | ✅ 令牌与 MD3 迁移页无回归 |
| `check:csp` | ✅ 12/12（无内联脚本/事件/样式） |
| `check:render-safety` | ✅ 82 文件 / 64,302 行，无「用户数据 + innerHTML」 |
| `check:lint` | ✅ L1–L4 全通过（新增 JS 无裸 localStorage） |
| `check:content` / `check:anchors` | ✅ 内容完整性 / 锚点与 manifest 审计 0 失效 |
| `check:update-security` | ✅ 17 项（更新链未回退） |
| `check:contrib` | ✅ 6 项（示例投稿未被误合入） |
| `check:runtime` | ✅ 117 项（新增 defer 脚本时序正确） |
| `check:asset-sync` | ✅ 安卓资产演练通过 |
| `test`（12 组） | ✅ 进度/跨科/作息/SM-2/更新链/导入事务/数据同步/配平器/ESM×2/掌握度/内容数据（20 项） |
| `test:smoke` | ✅ 77 项 |

## 三、E2E 覆盖（35 用例）

- 既有：六科判分、题库筛选、错题本 SM-2、快照往返与冲突、键盘快捷键、模考计时、全局搜索、无障碍（axe ×3 + 200% 缩放）、学科切换。
- 新增 `content-hub.spec.js`（9）：
  1. 目录树三级结构 + 讲义四段 + 关联真题
  2. 位置与展开态记忆（刷新恢复）
  3. 收藏与笔记绑定
  4. 选中高亮 mark 重现
  5. 遮罩填空/答案切换 + 闪卡翻面评分
  6. 模型卡翻面 + 易混「我分清过」
  7. 六科图谱节点渲染 + 点击开讲义
  8. 专注模式按钮 / `R` 键
  9. 错题本与组卷 A4 打印文档生成

## 四、边界与回归

- **边界**：空知识点（无 formulas / 无关联题）不渲染空块；无 recite 学科给出切换提示；
  收藏去重、高亮去重、笔记长度上限 200；打印无错题时提示而不空白弹窗；图谱 0 掌握度不着色。
- **回归**：v1.9 全部 E2E 用例保持通过；首屏脚本由 21 → 22 个（内容中心不预取数据），
  verify 运行时门禁确认时序无解析期捕获。
- **未覆盖**：真实打印预览的像素级分页（仅断言文档结构与样式引用）；IE/旧 WebView 未实测（沿用 minSdk 24 矩阵）。

## 五、结论

方案中工程侧 E1–E12 全部落地并通过上述验证；内容侧完成首批（C1–C6-B1）且管线、Schema、
门禁可支撑后续批次。项目可构建（pages + APK）、可启动（npm run serve）、无阻塞性报错。

## 六、v1.10.1 复测（内容批次 2）

> 版本：1.10.1 · 日期：2026-11-30 · 环境同前（Windows 11 / Node 26 / Chromium / Android SDK 34）

| 项 | 命令 | 结果 |
|---|---|---|
| 全量门禁 | `npm run verify` | ✅ 通过（19 道门禁 + 12 组单测 + 冒烟 77 项） |
| 端到端 | `npx playwright test` | ✅ **35 passed**（58.6s，无回归） |
| 发布期压缩 | `npm run build:pages` | ✅ JS 3,993,806 → 2,763,912 B（−30.8%）；CSS −28.2%；151 文件 |
| 安卓打包 | `android/build-apk.sh` | ✅ HSPCB-v1.10.1-debug.apk（3.0M / versionCode 14 / minSdk 24，签名校验通过） |
| 版本一致性 | `npm run check:version` | ✅ v1.10.1 五处一致；CACHE_NAME=hspcb-v34 |
| 数据校验 | `npm run check:data` | ✅ PASS（0 warnings，1218 题交叉一致；知识点 210） |
| 词汇门禁 | `npm run check:vocab` | ✅ 500 词 / 重复 0 / 4003 断言 / 0 失败 |
| 公式门禁 | `npm run check:formulas` | ✅ 60 条 / 422 断言 / 0 失败 |
| 卡片门禁 | `npm run check:cards` | ✅ 38 卡 + 35 组 / 589 断言 / 0 失败（109 处真题引用全命中） |
| 覆盖扫描 | `npm run check:coverage-scan` | ✅ 1337 断言 / 0 失败（tags、grade 210/210） |
| 内容数据单测 | `node scripts/test-content-data.mjs` | ✅ 20 passed / 0 failed |
| 内容体检 | `npm run check:content` | ✅ 13 passed / 4 项基线内技术债 / 0 failed |

- **回归**：既有 26 个 E2E 用例与内容中心 9 个用例全部保持通过；题库 1218 题未改动。
- **边界**：`check:coverage --strict` 仍报告 81 个主题未覆盖、54 个薄弱，属内容存量基线
  （非 verify 门禁项，方案要求逐批补题而非一次性清零）。
- **结论**：批次 2 五项内容扩容全部达标，门禁阈值同步上调后无一回退；项目可构建、
  可打包、可启动，无阻塞性问题。

## 七、v1.10.2 复测（内容批次 3）

> 版本：1.10.2 · 日期：2026-11-30 · 环境同前

| 项 | 命令 | 结果 |
|---|---|---|
| 全量门禁 | `npm run verify` | ✅ 通过（19 道门禁 + 12 组单测 + 冒烟 77 项） |
| 端到端 | `npx playwright test` | ✅ **35 passed**（58.1s，无回归） |
| 发布期压缩 | `npm run build:pages` | ✅ JS 3,993,806 → 2,763,912 B（−30.8%）；CSS −28.2%；151 文件 |
| 安卓打包 | `android/build-apk.sh` | ✅ HSPCB-v1.10.2-debug.apk（3.1M / versionCode 15 / minSdk 24，签名校验通过） |
| 版本一致性 | `npm run check:version` | ✅ v1.10.2 五处一致；CACHE_NAME=hspcb-v35 |
| 数据校验 | `npm run check:data` | ✅ PASS（0 warnings，1218 题交叉一致；知识点 240） |
| 词汇门禁 | `npm run check:vocab` | ✅ 1000 词 / 重复 0 / 8003 断言 / 0 失败 |
| 公式门禁 | `npm run check:formulas` | ✅ 90 条 / 632 断言 / 0 失败 |
| 卡片门禁 | `npm run check:cards` | ✅ 60 卡 + 60 组 / 962 断言 / 0 失败（200 处真题引用全命中） |
| 覆盖扫描 | `npm run check:coverage-scan` | ✅ 1527 断言 / 0 失败（tags、grade 240/240） |
| 内容数据单测 | `node scripts/test-content-data.mjs` | ✅ 20 passed / 0 failed |
| 内容体检 | `npm run check:content` | ✅ 13 passed / 4 项基线内技术债 / 0 failed |

- **存量保护**：批次 1/2 的 500 词、60 公式、38 卡、35 组易混、210 知识点与 HEAD 逐条深比对
  100% 一致，无改写或重排。
- **回归**：35 个 E2E 用例全部通过；题库 1218 题未改动。
- **边界**：`check:coverage --strict` 仍报告未覆盖/薄弱主题，属内容存量基线（非 verify 门禁项）。
- **结论**：批次 3 五项扩容达标；模型卡与易混对照已达成 60/60 方案目标，项目可构建、
  可打包、可启动，无阻塞性问题。

## 八、v1.11.0 全量复测（内容工程收尾 + 专题库）

> 版本：1.11.0 · 日期：2026-11-30 · 环境同前

| 项 | 命令 | 结果 |
|---|---|---|
| 全量门禁 | `npm run verify` | ✅ 通过（20 道门禁 + 12 组单测 + 冒烟 77 项） |
| 端到端 | `npx playwright test` | ✅ **36 passed**（1.3m，含专题库新用例） |
| 发布期压缩 | `npm run build:pages` | ✅ JS 4,003,685 → 2,770,459 B（−30.8%）；CSS −28.2%；155 文件 |
| 安卓打包 | `android/build-apk.sh` | ✅ HSPCB-v1.11.0-debug.apk（3.8M / versionCode 16 / minSdk 24，签名校验通过） |
| 版本一致性 | `npm run check:version` | ✅ v1.11.0 五处一致；CACHE_NAME=hspcb-v36 |
| 数据校验 | `npm run check:data` | ✅ PASS（0 warnings；SW 清单 132 资源 0 缺失） |
| 词汇门禁 | `npm run check:vocab` | ✅ 3500 词 / 重复 0 / 28003 断言 / 0 失败 |
| 公式门禁 | `npm run check:formulas` | ✅ 120 条 / 842 断言 / 0 失败 |
| 卡片门禁 | `npm run check:cards` | ✅ 60 卡 + 60 组 / 962 断言 / 0 失败 |
| 覆盖扫描 | `npm run check:coverage-scan` | ✅ 6395 断言 / 0 失败（tags、grade 1000/1000） |
| 专题库门禁 | `npm run check:library` | ✅ 2456 断言 / 0 失败（4 板块 / 60 句型 / 8 场景 / 186 方程式） |
| 内容数据单测 | `node scripts/test-content-data.mjs` | ✅ 27 passed / 0 failed |
| 内容体检 | `npm run check:content` | ✅ 13 passed / 4 项基线内技术债 / 0 failed |

### 缺陷排查与修复

| 检查项 | 结果 |
|---|---|
| 知识点 ID/名称重复 | ✅ 六科 1000 条零重复 |
| 知识点关联真题悬空 | ✅ 1782 处引用全部命中 1218 题题库 |
| 专题库条目重复 | ✅ 165 条语文专题 / 186 方程式 / 60 句型 / 121 听力词零重复 |
| 方程式配平 | ✅ 186 条经原子/电荷守恒脚本校验（通式与电子项人工复核） |
| 存量数据回归 | ✅ v1.10.2 的 1000 词、90 公式、60 卡、60 易混、240 知识点逐条深比对 100% 一致 |
| CSP/渲染安全 | ✅ 12/12 无内联；82 文件 64,456 行无「用户数据 + innerHTML」 |
| 运行时时序 | ✅ 117 项（专题库按需 fetch，不改变首屏 defer 顺序） |

- **边界**：`npm run coverage` 显示 489 个知识点暂无对应真题、267 个薄弱（题库 1218 题未扩容），
  属内容「补题」债，不是本次功能缺陷；verify 门禁不以此为红。
- **结论**：内容方案目标全部达成，专题库四类内容可渲染、可离线缓存；全链路构建、
  打包、启动无阻塞性问题，未发现已知功能 bug。
