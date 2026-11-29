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
