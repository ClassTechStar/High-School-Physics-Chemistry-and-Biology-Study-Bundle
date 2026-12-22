#!/usr/bin/env node
/** test-verify-expr.mjs — 答案验算表达式单测（v1.13 S3） */
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const V = await import(pathToFileURL(join(ROOT, 'scripts', 'lib', 'verify-expr.mjs')).href);
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log('  ✓', m); } else { fail++; console.error('  ✗', m); } };

console.log('=== 验算表达式 ===');
ok(V.verifyAnswer('3+1').ok, '纯算式可求值');
ok(V.verifyAnswer('3+1').value === 4, '3+1 = 4');
ok(V.verifyAnswer('2*(3+4)').value === 14, '括号优先级');
ok(V.verifyAnswer('2^10').value === 1024, '幂运算');
ok(V.verifyAnswer('-3+5').value === 2, '一元负号');
ok(V.verifyAnswer('0.1+0.2=0.3').ok, '浮点等值在容差内成立');
ok(!V.verifyAnswer('1+1=3').ok, '错误等式被拒');
ok(V.verifyAnswer('10-0.2*2*10=2*3').ok, '物理算式：10−μmg = 2a 两边相等');
ok(!V.verifyAnswer('10-0.2*2*10=2*4').ok, '错误的物理算式被拒');
ok(V.verifyAnswer('3+1', '4').ok, 'answer 与算式一致');
ok(!V.verifyAnswer('3+1', '5').ok, 'answer 与算式不一致会被拒');
ok(V.verifyAnswer('1/0').reason === 'div-zero', '除零被拒');
ok(V.verifyAnswer('F=ma').reason.indexOf('left:bad-char') === 0, '字母表达式判「无法验算」而不是瞎猜');
ok(V.verifyAnswer('').reason === 'empty', '空表达式被拒');
ok(V.verifyAnswer('2*(3+4').reason === 'missing-paren', '缺右括号被拒');
ok(V.verifyAnswer('1+').reason === 'unexpected-end', '残缺表达式被拒');
ok(V.verifyAnswer('2 3').reason === 'trailing-tokens', '多余记号被拒');

console.log('\nverify-expr 单测: ' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
