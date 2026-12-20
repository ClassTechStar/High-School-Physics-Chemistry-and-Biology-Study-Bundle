# 1.12/ — 旧版本目录的**兼容桩**（不是前台代码）

前台目录已改为跟随版本号：v1.12.x 的前台代码在 `1.12/`（见 `scripts/lib/app-dir.mjs`）。

本目录**只剩一个文件**：`update-manifest.json`。原因是老版本客户端
（v1.11.x / v1.12.0）的更新清单兜底 URL 写死了 `main/1.12/update-manifest.json`：

    https://raw.githubusercontent.com/.../main/1.12/update-manifest.json
    https://cdn.jsdelivr.net/gh/.../@main/1.12/update-manifest.json
    https://gitee.com/.../raw/main/1.12/update-manifest.json

api.github.com 在部分网络下不可达，这三条 raw/CDN 兜底是老用户发现新版本的
唯一途径。删掉本目录，老用户就再也拿不到更新提示了。

因此这里保留一份与当前版本一致的清单副本。**不要在这里放前台代码。**

- 前台代码：`1.12/`
- 目录名规则：`scripts/lib/app-dir.mjs`（`1.` + 主版本 + `.` + 次版本）
- Web 端 / 安卓端的清单 URL 都按自身版本在运行时推导，不再写死目录名
  （Web：`1.12/js/update-check.js` 的 `appDir()`；安卓：`UpdateManager.APP_DIR`）
- `scripts/check-update-security.mjs` 会交叉校验三者与 package.json 版本一致
