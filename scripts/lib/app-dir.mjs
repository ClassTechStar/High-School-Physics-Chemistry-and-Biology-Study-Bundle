// app-dir.mjs — 前台目录名的单一事实源（v1.12.1）
//
// 前台目录名**跟随版本号**：package.json 的 1.12.1 → 目录 `1.12/`。
// 过去目录固定叫 `1.2/`（与 v1.2 同名后就没再动过），版本涨到 1.12 后
// 目录名与版本对不上，容易误判「代码在哪一版」。这里把目录名改成派生值：
//
//   规则：目录名 = `1.` + 主版本 + `.` + 次版本
//     1.12.1 → 1.12     1.9.0 → 1.9     2.0.0 → 2.0
//
// 所有构建脚本 / 门禁 / 服务端都从这里取目录名，改版本号时不再需要手工改路径。
// 运行时（浏览器 / 安卓）不能 import 本文件，改为自己按同一规则推导：
//   js/update-check.js  → 由 data-app-version 推导
//   UpdateManager.java  → 由 versionName 推导
import { readFileSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

/** 读取仓库根 package.json（版本号的单一事实源）。 */
export function readPkg() {
    return JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
}

/** 版本号 → 前台目录名：1.12.1 → "1.12"。 */
export function appDirName(version) {
    var v = String(version || readPkg().version || '');
    var parts = v.split('.');
    var major = parts[0] || '0';
    var minor = parts[1] || '0';
    return major + '.' + minor;
}

/** 当前版本对应的前台目录名。 */
export const APP_DIR = appDirName();

/** 当前版本对应的前台目录绝对路径。 */
export const APP = join(ROOT, APP_DIR);
