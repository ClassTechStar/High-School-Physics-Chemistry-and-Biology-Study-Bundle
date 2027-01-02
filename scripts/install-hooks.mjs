#!/usr/bin/env node
/**
 * install-hooks.mjs — 安装 Git pre-commit 钩子（T7.2，借鉴 Rin-UI #30 快速门禁）
 *
 * 用法：node scripts/install-hooks.mjs（一次；钩子写 .git/hooks/pre-commit）
 *
 * 策略：commit 前只跑 <10s 的静态门禁子集（version/data/csp/motion-tokens/
 * icons/store-keys/emoji）——E2E 与全量 verify 留给 CI，本地不重复烧时间。
 * 钩子零依赖（纯 Node），失败即阻断 commit；--no-verify 跳过是开发者自己的决定。
 */
import { writeFileSync, chmodSync, existsSync, readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const HOOK = resolve(ROOT, '.git/hooks/pre-commit');

const body = `#!/bin/sh
# HSPCB pre-commit（T7.2）——快速门禁子集，全量验证交给 CI（npm run verify）
# 生成：scripts/install-hooks.mjs。重新生成直接重跑该脚本。
cd "$(git rev-parse --show-toplevel)" || exit 1

FAIL=0
# 名单为「显示名:脚本文件」（脚本文件名以 package.json 为准；validate-data 无 check- 前缀）
GATES="version:check-version data:validate-data csp:check-csp-inline motion:check-motion-tokens icons:check-icons store-keys:check-store-keys emoji:check-emoji"

for pair in \$GATES; do
  label=\${pair%%:*}
  script=\${pair##*:}
  printf '%-22s' "\$label"
  if node "scripts/\${script}.mjs" >/dev/null 2>&1; then
    echo "PASS"
  else
    echo "FAIL  <-  node scripts/\${script}.mjs"
    FAIL=1
  fi
done

if [ "$FAIL" = "1" ]; then
  echo ""
  echo "pre-commit 门禁未过：commit 被阻断。修复后重试；"
  echo "如需跳过（自担风险）用 git commit --no-verify。"
  exit 1
fi
`;

writeFileSync(HOOK, body);
try { chmodSync(HOOK, 0o755); } catch (e) { /* Windows 无 chmod 语义，Git for Windows 仍可执行 */ }
console.log('pre-commit 已写入', HOOK);
console.log('覆盖 7 道快速门禁（<10s）：version/data/csp/motion-tokens/icons/store-keys/emoji');
