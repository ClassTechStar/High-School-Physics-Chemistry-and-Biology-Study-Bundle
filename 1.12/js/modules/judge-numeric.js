// judge-numeric.js — 数值输入判分（v1.13.3，方案 §10.1/§10.2 第 1 条）
//
// 契约（DATA-SCHEMA §2.5）：qType: 'numeric'
//   answer     : number | string（标准答案）
//   tolerance  : { type: 'percent'|'absolute', value: number }（必填，lint:qtype 检查）
//   unit       : string（可选；如 'm/s'、'kg'、'J'）
//   unitRequired: boolean（默认 false —— 未填单位不判错，但记 reason）
//
// 判分原则仍是「只信确定性」：数值比较用容差，单位用规范化字符串比较，
// 不做单位换算（不猜 g=9.8 还是 10），不猜有效数字意图。

/** 单位别名 → 规范形（只收高中常见写法，不做换算）。 */
var UNIT_ALIASES = {
    'm/s': 'm/s', 'm·s-1': 'm/s', 'm*s^-1': 'm/s', 'ms-1': 'm/s', '米/秒': 'm/s',
    'm/s2': 'm/s^2', 'm/s^2': 'm/s^2', 'm·s-2': 'm/s^2', '米/秒2': 'm/s^2', '米每二次方秒': 'm/s^2',
    'kg': 'kg', '千克': 'kg', 'g': 'g', '克': 'g',
    'n': 'N', '牛': 'N', '牛顿': 'N', 'j': 'J', '焦': 'J', '焦耳': 'J',
    'w': 'W', '瓦': 'W', '瓦特': 'W', 'pa': 'Pa', '帕': 'Pa', '帕斯卡': 'Pa',
    'v': 'V', '伏': 'V', '伏特': 'V', 'a': 'A', '安': 'A', '安培': 'A',
    'ω': 'Ω', '欧': 'Ω', '欧姆': 'Ω', 'c': 'C', '库': 'C', '库仑': 'C',
    'mol': 'mol', '摩尔': 'mol', 'mol/l': 'mol/L', 'mol·l-1': 'mol/L',
    'l': 'L', '升': 'L', 'ml': 'mL', '毫升': 'mL',
    's': 's', '秒': 's', 'min': 'min', '分': 'min', 'h': 'h', '小时': 'h',
    'm': 'm', '米': 'm', 'cm': 'cm', '厘米': 'cm', 'mm': 'mm', '毫米': 'mm',
    'km': 'km', '千米': 'km', 'nm': 'nm', '纳米': 'nm',
    '°': '°', '度': '°', '%': '%', 'hz': 'Hz', '赫兹': 'Hz'
};

/** 解析用户输入的数值：返回 { value, unit } 或 null。 */
export function parseNumber(text) {
    if (text == null) return null;
    var s = String(text);
    if (typeof s.normalize === 'function') s = s.normalize('NFKC');
    s = s.trim().replace(/[−–—]/g, '-').replace(/[\s\u00a0\u200b]/g, '');
    if (!s) return null;
    // 去掉千分位逗号（1,000 → 1000），但保留小数点
    s = s.replace(/(\d),(?=\d{3}\b)/g, '$1');
    // 百分数：50% → 0.5（单位记为 %，便于和「要求百分比」的题对上）
    var pct = /^(-?\d+(?:\.\d+)?)%$/.exec(s);
    if (pct) return { value: Number(pct[1]) / 100, unit: '%', raw: String(text) };
    // 分数 a/b（两边都是纯数字）
    var frac = /^(-?\d+(?:\.\d+)?)\/(-?\d+(?:\.\d+)?)$/.exec(s);
    if (frac) {
        var den = Number(frac[2]);
        if (!den) return null;
        return { value: Number(frac[1]) / den, unit: '', raw: String(text) };
    }
    // 数字 + 可选单位
    var m = /^(-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)([^\d.].*)?$/.exec(s);
    if (!m) return null;
    var unit = m[2] ? m[2].trim() : '';
    return { value: Number(m[1]), unit: normalizeUnit(unit), raw: String(text) };
}

/** 单位规范化：别名表优先，其余小写去空白。 */
export function normalizeUnit(unit) {
    var u = String(unit == null ? '' : unit).trim();
    if (!u) return '';
    var key = u.toLowerCase().replace(/\s+/g, '');
    if (UNIT_ALIASES[key]) return UNIT_ALIASES[key];
    // 'N' 与 'n' 在物理里不同（牛顿 vs 数量），但对高中题只关心「自洽」：
    // 已知别名没命中就原样小写比较，避免把 'N' 和 'n' 当同一个。
    var known = Object.keys(UNIT_ALIASES).filter(function (k) { return k === u; });
    if (known.length) return UNIT_ALIASES[known[0]];
    return u;
}

/** 容差解析：数字默认按百分比（±value%），对象按 type。 */
export function resolveTolerance(tolerance, expected) {
    var base = Math.abs(Number(expected) || 0);
    if (tolerance == null) return Math.max(base * 0.01, 1e-9);
    if (typeof tolerance === 'number') return Math.max(base * (tolerance / 100), 1e-9);
    var value = Number(tolerance.value);
    if (!isFinite(value)) return Math.max(base * 0.01, 1e-9);
    if (String(tolerance.type) === 'absolute') return Math.max(value, 1e-12);
    return Math.max(base * (value / 100), 1e-9);
}

/**
 * 数值题判定。
 * @param {string|number} userText 用户输入
 * @param {{answer:*, tolerance?:*, unit?:string, unitRequired?:boolean}} spec
 */
export function judgeNumeric(userText, spec) {
    var s = spec || {};
    var expectedParsed = typeof s.answer === 'number'
        ? { value: s.answer, unit: normalizeUnit(s.unit) }
        : parseNumber(s.answer);
    if (!expectedParsed || !isFinite(expectedParsed.value)) {
        return { correct: false, reason: 'no_answer', expected: String(s.answer == null ? '' : s.answer), received: String(userText == null ? '' : userText) };
    }
    var got = parseNumber(userText);
    if (!got) return { correct: false, reason: 'empty', expected: expectedParsed.value, received: String(userText == null ? '' : userText) };

    var tol = resolveTolerance(s.tolerance, expectedParsed.value);
    var delta = Math.abs(got.value - expectedParsed.value);
    // 容差比较带 1e-12 相对裕度，避免 2.94 与 3 这种「恰好落在边界」被浮点误差判错
    var valueOk = delta <= tol + 1e-12 * Math.max(1, Math.abs(expectedParsed.value));

    var wantUnit = normalizeUnit(s.unit || expectedParsed.unit || '');
    var unitOk = true;
    var unitNote = '';
    if (wantUnit) {
        if (!got.unit) {
            unitOk = !s.unitRequired;
            unitNote = 'unit-missing';
        } else if (got.unit !== wantUnit) {
            unitOk = false;
            unitNote = 'unit-mismatch';
        }
    }

    var correct = valueOk && unitOk;
    return {
        correct: correct,
        reason: correct ? (unitNote || 'within-tolerance') : (!valueOk ? 'out-of-tolerance' : unitNote),
        expected: expectedParsed.value + (wantUnit ? ' ' + wantUnit : ''),
        received: got.value + (got.unit ? ' ' + got.unit : ''),
        delta: delta,
        tolerance: tol,
        notes: unitNote ? [unitNote] : []
    };
}

/** 四位有效数字（展示用，不参与判分）。 */
export function roundSignificant(x, digits) {
    var n = Number(x);
    if (!isFinite(n) || n === 0) return 0;
    var d = Math.max(1, Math.min(12, Number(digits) || 4));
    var mag = Math.floor(Math.log10(Math.abs(n)));
    var factor = Math.pow(10, d - 1 - mag);
    return Math.round(n * factor) / factor;
}
