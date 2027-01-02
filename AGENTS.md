# AGENTS.md — 给 AI 代理（以及接手的人）的入口

这份文件是「改这个仓库之前必须先读什么、改完必须跑什么」的唯一入口。
其余的 `.github/`、工具目录配置只做镜像，口径以本文件为准。

## 1. 技术栈与承诺（不要打破）

- 纯静态：原生 HTML/CSS/JS + ES Module，**无后端、无构建步骤**（线上直接发布目录）。
- 默认本地：数据一律从 `1.12/data/` 读；**AI 功能可选、默认关闭**（自带 Key、设备端加密）。
- 离线可用：PWA + Service Worker；改资源必须同步 `sw.js` 的 `CORE_ASSETS` 并递增 `CACHE_NAME`。
- 前台目录跟随版本号：`1.<主>.<次>/`（当前 `1.12/`），单一事实源 `scripts/lib/app-dir.mjs`。

## 2. 目录结构

| 路径 | 说明 |
| --- | --- |
| `1.12/` | 站点根（index.html、css/、js/、data/、sw.js） |
| `1.12/js/modules/` | 新代码：ESM 纯函数，Node 可直接单测 |
| `1.12/data/exam/{subject}.json` | 六科题库 |
| `1.12/data/{subject}/knowledge.json` | 知识点树 + **先修边** |
| `scripts/` | 门禁、单测、构建/发布工具 |
| `e2e/` | Playwright 用例 |
| `docs/` | 截图与临时材料（诊断规则、真机清单、内容来源与授权清单随发布物单独维护） |
| `android/` | 原生壳（资产从 `1.12/` 同步，不单独维护） |

## 3. 数据契约（改数据前必读）

先读 `DATA-SCHEMA.md`，重点：

- 题库字段是硬契约，写错键名会静默丢数据（`check:data` 有未知字段守卫）。
- `type`（中文标签）不要改成英文枚举；新题型走 `qType`。
- 知识点新增 `prerequisites[]`（`id/strength/reason/source`），**不得有环**。
- 题库分级/来源是规则预筛（`gradeSource: rule-v1`、`source.kind: unverified`），
  不要把「有 grade」说成「已审校」。
- 改完题库必须重跑 `node scripts/grade-questions.mjs`（重算 contentHash 与分级）。

## 4. 门禁（`npm run verify`，共 41 道 + 33 组单测 + 冒烟）

| 门禁 | 守什么 |
| --- | --- |
| `check:version` | 版本号五处一致 + `CACHE_NAME` 与头注释一致 |
| `check:data` | 题库/知识点结构、答案域、**先修边无环**、治理字段合法性 |
| `check:graph` | 物化生先修覆盖率 ≥60%、hard ≥30、最长链 ≥2 层 |
| `check:governance` | 每题有 grade/source/contentHash，且 hash 与内容一致 |
| `check:claims` | README 宣称值（题量/自动判分/先修边/分级/带图）与数据对账 |
| `check:csp` / `check:md3` / `check:theme` | 无内联事件/样式；设计令牌闭环 |
| `check:render-safety` | 用户数据不得拼进 innerHTML |
| `check:runtime` | 脚本加载顺序的浏览器语义复现 |
| `check:asset-sync` | 安卓资产与站点一致（演练比对） |

单测里与本轮骨架相关的：`test-prereq-graph` / `test-diagnosis` / `test-fsrs` /
`test-error-loop` / `test-verify-expr`。

## 5. 同提交更新规则（漏一条就会红）

- 新增 `js/modules/*.js` → 同步 `sw.js` 的 `CORE_ASSETS`。
- 改任何前台资源 → `CACHE_NAME` 递增（当前值见 sw.js 头部，不在此手写防漂移）。
- 改版本号 → `package.json` 是唯一事实源，`1.12/manifest.json`、`index.html` 的
  `data-app-version`、安卓两处由 `check:version` 强制。
- 改 README 里的数据宣称 → 必须与 `check:claims` 算出的数字一致（**不许改数字凑绿**）。
- 新增`工具页`脚本 → `js/lazy-loader.js` 的 `LIST` + `scripts/runtime-defer-check.mjs` 双清单。

## 6. AI 代理边界

- **不要批量正则替换数据文件**：`data/` 下是人工编排的内容，批量替换会静默破坏字段。
- 改动前先读 `DATA-SCHEMA.md` 与目标文件的现有结构；改动后跑 `npm run verify`。
- 不擅自引入新的运行时依赖或 CDN；离线与 CSP 是硬约束。
- 不确定「科学正确性」的内容不要自己判：留给人工审计，并在字段里如实标注待核。
