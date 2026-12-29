#!/usr/bin/env node
/**
 * check-registry.mjs — AI 多模态注册表门禁（第三轮 S2）
 *
 * 断言：
 *   1. 每个厂商具备 id / name / baseUrl / model / keyHelpUrl / capabilities / priceTier / useFor / fallbackTo；
 *   2. capabilities.vision 为 true 时必须声明非空 visionModel；为 false 时 visionModel 必须为空/null；
 *   3. priceTier 只能是 高 / 中 / 低；
 *   4. fallbackTo 必须是注册表内合法厂商 id 或 FALLBACK_TARGETS（local-ocr）；
 *   5. listVisionProviders() 只返回 supportsVision 为真的厂商；
 *   6. 全部厂商域名命中 ALLOWED_ORIGINS 与 AI_ORIGINS。
 */
import { readFileSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { APP_DIR } from './lib/app-dir.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const src = readFileSync(join(ROOT, APP_DIR, 'js', 'ai-providers.js'), 'utf8');
const sandbox = { window: {}, URL: globalThis.URL, console };
vm.createContext(sandbox);
vm.runInContext(src, sandbox);
const P = sandbox.window.HSPCBAIProviders;

let pass = 0, fail = 0;
function ok(cond, msg) {
  if (cond) { pass++; console.log('  ✓', msg); }
  else { fail++; console.error('  ✗', msg); }
}

console.log('=== 多模态注册表检查（check:registry） ===');
ok(!!P && Array.isArray(P.PROVIDERS) && P.PROVIDERS.length >= 5, '注册表已加载且 ≥5 家厂商');
const ids = new Set((P.PROVIDERS || []).map((p) => p.id));
const validFallbacks = new Set([...ids, ...(P.FALLBACK_TARGETS || [])]);
const validTiers = new Set(['高', '中', '低']);

for (const p of P.PROVIDERS || []) {
  const tag = p.id || '?';
  ok(!!p.name && !!p.baseUrl && !!p.model && /^https:\/\//.test(p.keyHelpUrl || ''), tag + ': 基础字段与 keyHelpUrl 齐全');
  ok(!!p.capabilities && typeof p.capabilities.vision === 'boolean' && typeof p.capabilities.streaming === 'boolean',
    tag + ': capabilities.{vision,streaming} 均为布尔值');
  if (p.capabilities && p.capabilities.vision) {
    ok(typeof p.visionModel === 'string' && p.visionModel.trim().length > 0, tag + ': vision=true 已配置 visionModel');
  } else {
    ok(p.visionModel == null || p.visionModel === '', tag + ': vision=false 未误填 visionModel');
  }
  ok(validTiers.has(p.priceTier), tag + ': priceTier 合法（' + p.priceTier + '）');
  ok(!!p.useFor && typeof p.useFor === 'object' && Object.keys(p.useFor).length >= 1, tag + ': useFor 用途映射非空');
  ok(validFallbacks.has(p.fallbackTo), tag + ': fallbackTo 引用存在（' + p.fallbackTo + '）');
  const origin = P.normalizeOrigin(p.baseUrl);
  ok(P.ALLOWED_ORIGINS.includes(origin) && P.AI_ORIGINS.includes(origin), tag + ': 域名命中白名单（' + origin + '）');
}

const visionList = P.listVisionProviders();
ok(visionList.length >= 1 && visionList.every((p) => P.supportsVision(p)), 'listVisionProviders() 只含视觉厂商（共 ' + visionList.length + ' 家）');
ok(P.getFallbackChain('qwen').includes('local-ocr'), 'fallback 链包含 local-ocr（不静默切换）');

// 确保 cloneProvider 防止外部篡改
const copy = P.getProvider('qwen');
copy.capabilities.vision = false;
ok(P.getProvider('qwen').capabilities.vision === true, 'getProvider() 深拷贝保护内部注册表');

console.log('\ncheck:registry: ' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
