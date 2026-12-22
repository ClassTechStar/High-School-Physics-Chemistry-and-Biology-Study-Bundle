// fsrs.js — FSRS 间隔重复调度（v1.13 S4，ESM 纯函数）
//
// 依据优化方案 §8：闪卡与错题复习统一到 FSRS，四档评分（忘了/困难/记得/轻松），
// 答题前用 preview() 预览四档各自的下次间隔，复习日志结构化写 HSPCBStore('fsrs.revlog')。
//
// ── 诚实边界（务必照实宣传）──────────────────────────────────────────────
// · 本文件实现的是 **FSRS-4.5** 的公开公式与默认参数（17 个），
//   不是 FSRS-7；方案 §8.2 的「FSRS-7 + 优化器」中，参数训练（Rust/WASM）
//   不在本版范围，个人参数（≥1000 条日志后再训练）留作 P2。
// · 与 ts-fsrs 参考实现的对拍（方案 §8.3「误差 ≤ 0.01 天」）需要把 ts-fsrs
//   作为开发依赖装入 CI；本版未装，只做内部不变量单测（test-fsrs.mjs），
//   对拍列为待验证项，不用「已对齐」口径宣传。
// · 简化点：遗忘后的重学步不展开成完整 relearning steps，只给 10 分钟重看，
//   再次评分时按当前记忆强度重排；SM-2 卡片迁移用「间隔 × ease 折算」的保守映射，
//   迁移后 due 不早于迁移前（黄金用例）。
//
// 卡片结构：{ state:'new'|'review'|'relearning', stability, difficulty, due,
//            reps, lapses, lastReview, scheduler:'fsrs', modelVersion }

export var FSRS_MODEL = 'fsrs-4.5';

/** FSRS-4.5 公开默认参数（w0…w16）。 */
export var DEFAULT_PARAMS = [
    0.4872, 1.4003, 3.7145, 13.8206, 5.1618, 1.2298, 0.8975,
    0.031, 1.6474, 0.1367, 1.0461, 2.1072, 0.0793, 0.3246,
    1.587, 0.2272, 2.8755
];

export var DAY = 86400000;
var MIN_STABILITY = 0.1;
var MAX_STABILITY = 36500;
var DECAY = -0.5;
var FACTOR = 19 / 81;
var DEFAULT_RETENTION = 0.9;

/** 四档评分（与 ts-fsrs 的 Rating 数值一致：Again=1 / Hard=2 / Good=3 / Easy=4）。 */
export var GRADES = { again: 1, hard: 2, good: 3, easy: 4 };
export var GRADE_LABELS = { 1: '忘了', 2: '困难', 3: '记得', 4: '轻松' };

function clamp(x, lo, hi) {
    var n = Number(x);
    if (!isFinite(n)) return lo;
    return Math.max(lo, Math.min(hi, n));
}

function clampS(s) {
    return clamp(s, MIN_STABILITY, MAX_STABILITY);
}

function retentionOf(opts) {
    return clamp((opts && opts.desiredRetention) || DEFAULT_RETENTION, 0.75, 0.97);
}

/** 新卡（待复习）。 */
export function initCard(now) {
    var n = Number(now) || Date.now();
    return {
        state: 'new', stability: 0, difficulty: 0, due: n,
        reps: 0, lapses: 0, lastReview: 0,
        scheduler: 'fsrs', modelVersion: FSRS_MODEL
    };
}

/** 初始记忆强度 S0(grade)。 */
export function initialStability(grade, params) {
    var w = params || DEFAULT_PARAMS;
    return clampS(w[clamp(grade, 1, 4) - 1]);
}

/** 初始难度 D0(grade)，落在 1–10。 */
export function initialDifficulty(grade, params) {
    var w = params || DEFAULT_PARAMS;
    var g = clamp(grade, 1, 4);
    return clamp(w[4] - Math.exp(w[5] * (g - 1)) + 1, 1, 10);
}

/** 可提取性 R = (1 + FACTOR·t/S)^DECAY；t 以天计。 */
export function retrievability(card, now) {
    var s = Number(card && card.stability) || 0;
    if (s <= 0) return 0;
    var last = Number(card && card.lastReview) || 0;
    if (!last) return 1;
    var t = Math.max(0, ((Number(now) || Date.now()) - last) / DAY);
    return Math.pow(1 + FACTOR * (t / s), DECAY);
}

/** 由记忆强度反推「保持到 desiredRetention」的间隔天数（≥1 天）。 */
export function nextIntervalDays(stability, desiredRetention) {
    var s = Number(stability) || 0;
    if (s <= 0) return 1;
    var r = clamp(desiredRetention || DEFAULT_RETENTION, 0.75, 0.97);
    var ivl = (s / FACTOR) * (Math.pow(r, 1 / DECAY) - 1);
    return Math.max(1, Math.round(ivl));
}

/** 下一次难度 D'（含均值回归）。 */
export function nextDifficulty(difficulty, grade, params) {
    var w = params || DEFAULT_PARAMS;
    var d = clamp(difficulty, 1, 10);
    var g = clamp(grade, 1, 4);
    var d2 = d - w[6] * (g - 3);
    var d0Easy = initialDifficulty(4, w);
    d2 = w[7] * d0Easy + (1 - w[7]) * d2;
    return clamp(d2, 1, 10);
}

/** 记住后的记忆强度 S'。 */
export function nextRecallStability(card, grade, r, params) {
    var w = params || DEFAULT_PARAMS;
    var s = clampS(Number(card && card.stability) || 0);
    var d = clamp(Number(card && card.difficulty) || 5, 1, 10);
    var g = clamp(grade, 1, 4);
    var hardPenalty = g === 2 ? w[15] : 1;
    var easyBonus = g === 4 ? w[16] : 1;
    var grow = Math.exp(w[8]) * (11 - d) * Math.pow(s, -w[9]) *
        (Math.exp(w[10] * (1 - r)) - 1) * hardPenalty * easyBonus;
    return clampS(s * (1 + grow));
}

/** 遗忘后的记忆强度 S'_f（不高于遗忘前，避免「忘了反而涨」）。 */
export function nextForgetStability(card, r, params) {
    var w = params || DEFAULT_PARAMS;
    var s = clampS(Number(card && card.stability) || 0);
    var d = clamp(Number(card && card.difficulty) || 5, 1, 10);
    var sf = w[11] * Math.pow(d, -w[12]) * (Math.pow(s + 1, w[13]) - 1) * Math.exp(w[14] * (1 - r));
    return clampS(Math.min(sf, s));
}

function round3(x) { return Math.round(Number(x) * 1000) / 1000; }

/**
 * 预览四档结果（答题前显示「选了这档、下次什么时候再见」）。
 * @returns {Array<{grade:number,label:string,intervalDays:number,due:number,card:object}>}
 */
export function preview(card, now, opts) {
    var out = [];
    for (var g = 1; g <= 4; g++) {
        var res = review(card, g, now, opts);
        out.push({
            grade: g,
            label: GRADE_LABELS[g],
            intervalDays: res.intervalDays,
            due: res.card.due,
            card: res.card
        });
    }
    return out;
}

/**
 * 评分一次，返回新卡片与复习日志。
 * @param {object} card FSRS 卡片（或旧 SM-2 卡片，内部先迁移）
 * @param {number} grade 1 忘了 / 2 困难 / 3 记得 / 4 轻松
 * @param {number} now
 * @param {{desiredRetention?:number, params?:number[]}} [opts]
 */
export function review(card, grade, now, opts) {
    var n = Number(now) || Date.now();
    var g = clamp(grade, 1, 4);
    var w = (opts && opts.params) || DEFAULT_PARAMS;
    var retention = retentionOf(opts);
    var base = normalizeCard(card, n);
    var elapsedDays = base.lastReview ? Math.max(0, (n - base.lastReview) / DAY) : 0;
    var next;
    var intervalDays;

    if (base.state === 'new' || !base.stability) {
        var s0 = initialStability(g, w);
        var d0 = initialDifficulty(g, w);
        next = {
            state: g === 1 ? 'relearning' : 'review',
            stability: s0,
            difficulty: d0,
            reps: base.reps + 1,
            lapses: base.lapses + (g === 1 ? 1 : 0),
            lastReview: n,
            scheduler: 'fsrs',
            modelVersion: FSRS_MODEL
        };
        intervalDays = g === 1 ? 10 / 1440 : nextIntervalDays(s0, retention);
        next.due = g === 1 ? n + 10 * 60000 : n + intervalDays * DAY;
        return finish(next, intervalDays, base, g, n, elapsedDays, 0);
    }

    var r = retrievability(base, n);
    var d2 = nextDifficulty(base.difficulty, g, w);
    if (g === 1) {
        var sf = nextForgetStability(base, r, w);
        next = {
            state: 'relearning',
            stability: sf,
            difficulty: d2,
            reps: base.reps,
            lapses: base.lapses + 1,
            lastReview: n,
            scheduler: 'fsrs',
            modelVersion: FSRS_MODEL
        };
        intervalDays = 10 / 1440;
        next.due = n + 10 * 60000;
        return finish(next, intervalDays, base, g, n, elapsedDays, base.stability);
    }

    // 重学卡再次答对：回到 review，记忆强度不倒退。
    var s2;
    if (base.state === 'relearning') {
        s2 = clampS(Math.max(base.stability, 1));
        d2 = clamp(Number(base.difficulty) || 5, 1, 10) === 0 ? initialDifficulty(3, w) : d2;
    } else {
        s2 = nextRecallStability(base, g, r, w);
    }
    next = {
        state: 'review',
        stability: s2,
        difficulty: d2,
        reps: base.reps + 1,
        lapses: base.lapses,
        lastReview: n,
        scheduler: 'fsrs',
        modelVersion: FSRS_MODEL
    };
    intervalDays = nextIntervalDays(s2, retention);
    next.due = n + intervalDays * DAY;
    return finish(next, intervalDays, base, g, n, elapsedDays, base.stability);
}

function finish(nextCard, intervalDays, base, grade, now, elapsedDays, prevStability) {
    return {
        card: nextCard,
        intervalDays: intervalDays,
        log: {
            ts: now,
            grade: grade,
            prevState: base.state,
            state: nextCard.state,
            elapsedDays: round3(elapsedDays),
            scheduledDays: intervalDays < 1 ? round3(intervalDays) : intervalDays,
            stability: round3(nextCard.stability),
            prevStability: round3(prevStability || 0),
            difficulty: round3(nextCard.difficulty)
        }
    };
}

/** 兼容旧 SM-2 卡片（{ease,interval,due,reps}）与已迁移卡片，统一成 FSRS 卡。 */
export function normalizeCard(card, now) {
    var n = Number(now) || Date.now();
    if (!card || typeof card !== 'object') return initCard(n);
    if (card.scheduler === 'fsrs' && typeof card.stability === 'number') {
        return {
            state: String(card.state || 'review'),
            stability: clampS(card.stability || 0),
            difficulty: clamp(card.difficulty || 5, 1, 10),
            due: Number(card.due) || n,
            reps: Number(card.reps) || 0,
            lapses: Number(card.lapses) || 0,
            lastReview: Number(card.lastReview) || 0,
            scheduler: 'fsrs',
            modelVersion: String(card.modelVersion || FSRS_MODEL)
        };
    }
    return migrateFromSm2(card, n);
}

/**
 * SM-2 → FSRS 迁移（保守映射）：
 *   stability ≈ 间隔 × (ease 折算)；difficulty ≈ 由 ease 反推；
 *   due 取 max(原 due, now)，保证「迁移后 due 不早于迁移前」。
 */
export function migrateFromSm2(sm2, now) {
    var n = Number(now) || Date.now();
    var ease = Number(sm2 && sm2.ease) || 2.5;
    var interval = Number(sm2 && sm2.interval) || 0;
    var reps = Number(sm2 && sm2.reps) || 0;
    var due = Number(sm2 && sm2.due) || n;
    if (reps <= 0 && interval <= 0) {
        var blank = initCard(n);
        blank.due = Math.max(due, n);
        return blank;
    }
    var easeFactor = clamp(0.6 + 0.16 * (ease - 1.3), 0.4, 1.6);
    var stability = clampS(Math.max(0.5, interval * easeFactor));
    var difficulty = clamp(10 - (ease - 1.3) * 4, 1, 10);
    return {
        state: 'review',
        stability: stability,
        difficulty: difficulty,
        due: Math.max(due, n),
        reps: reps,
        lapses: 0,
        lastReview: Math.max(0, due - interval * DAY),
        scheduler: 'fsrs',
        modelVersion: FSRS_MODEL
    };
}

/** 是否到期待复习。 */
export function isDue(card, now) {
    if (!card || typeof card.due !== 'number') return true;
    return card.due <= (Number(now) || Date.now());
}

/** 间隔的人类可读写法：10 分钟 / 1 天 / 3 天 / 2 个月。 */
export function formatInterval(days) {
    var d = Number(days) || 0;
    if (d <= 0) return '今天';
    if (d < 1) {
        var mins = Math.max(1, Math.round(d * 1440));
        return mins + ' 分钟';
    }
    if (d < 30) return Math.round(d) + ' 天';
    if (d < 365) return Math.round(d / 30) + ' 个月';
    return (Math.round(d / 36.5) / 10) + ' 年';
}

/** 到期标签（与 sm2.dueLabel 同风格，便于界面统一）。 */
export function dueLabel(card, now) {
    if (isDue(card, now)) return '今天应复习';
    var days = Math.ceil((Number(card.due) - (Number(now) || Date.now())) / DAY);
    return formatInterval(days) + '后复习';
}
