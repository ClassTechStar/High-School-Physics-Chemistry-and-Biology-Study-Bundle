// physics-traps.js — 易错陷阱库 + 容错诊断（v1.13，方案 §11.1 第 4/5 条）
//
// 24 条高中物理/化学高频陷阱。每条给出：
//   ratio    错答 / 正确答 的典型比例（可无；无比例的是定性陷阱）
//   models   适用模型（诊断时用来筛）
//   advice   「下次怎么避」
//
// diagnose() 只做两件事：按比例匹配（±6%）+ 按模型给出定性清单。
// 它不猜学生的思路，也不把「匹配到比例」说成「已诊断出错误原因」。

export var TRAPS = [
    { id: 'T01', name: '漏乘 g', ratio: [1 / 9.8, 1 / 10], models: ['free-fall', 'inclines'], advice: '求重力先写 G=mg，再代数值。' },
    { id: 'T02', name: '多乘 g', ratio: [9.8, 10], models: ['free-fall'], advice: '加速度已是 g，不要再乘一次。' },
    { id: 'T03', name: '动能漏 1/2', ratio: [2], models: ['elastic-collision', 'inelastic-collision'], advice: '动能 Ek=½mv²，别写成 mv²。' },
    { id: 'T04', name: '忘记平方', ratio: [0.5, 2], models: ['uniform-circular', 'spring-energy'], advice: 'v²、x² 的平方项是最常丢的。' },
    { id: 'T05', name: '角度与弧度混用', ratio: null, models: ['projectile', 'incline', 'pendulum'], advice: '公式里的三角函数吃角度制还是弧度制，先看清。' },
    { id: 'T06', name: '摩擦力方向反了', ratio: null, models: ['incline'], advice: '摩擦力总与相对运动方向相反。' },
    { id: 'T07', name: '斜面漏 cosθ', ratio: null, models: ['incline'], advice: '支持力 N=mgcosθ，摩擦力 μmgcosθ。' },
    { id: 'T08', name: '临界速度漏根号', ratio: [2, 0.5], models: ['vertical-circle'], advice: '最高点临界 v=√(gR)，不是 gR。' },
    { id: 'T09', name: '周期漏 2π', ratio: [6.283, 0.159], models: ['spring-shm', 'pendulum'], advice: 'T=2π/ω，ω 不是频率。' },
    { id: 'T10', name: '动量方向漏负号', ratio: [-1], models: ['elastic-collision', 'inelastic-collision'], advice: '先定正方向，再代速度符号。' },
    { id: 'T11', name: '完全非弹性忘记合并质量', ratio: [0.5, 2], models: ['inelastic-collision'], advice: '碰后一起运动，质量取 m₁+m₂。' },
    { id: 'T12', name: '弹性碰撞公式记错', ratio: null, models: ['elastic-collision'], advice: '用「动量守恒 + 动能守恒」现推，别背错符号。' },
    { id: 'T13', name: '射程公式用错角', ratio: [2, 0.5], models: ['projectile'], advice: '射程 R=v₀²sin2θ/g，用的是 2θ。' },
    { id: 'T14', name: '最高点速度用 √(2gR)', ratio: [1.414, 0.707], models: ['vertical-circle'], advice: '绳模型最高点 v=√(gR)；杆模型才是 0。' },
    { id: 'T15', name: '弹簧势能漏 1/2', ratio: [2], models: ['spring-energy', 'spring-shm'], advice: 'Ep=½kx²。' },
    { id: 'T16', name: '功率 kW 未换算', ratio: [0.001, 1000], models: ['power'], advice: '1 kW=1000 W，先统一单位。' },
    { id: 'T17', name: '位移当路程', ratio: null, models: ['free-fall', 'incline'], advice: '位移是矢量，往返运动要先看方向。' },
    { id: 'T18', name: 'cm 未换算成 m', ratio: [0.01, 100], models: ['spring-energy', 'spring-shm'], advice: '国际单位制里长度用 m。' },
    { id: 'T19', name: 'g 取 9.8 与 10 混用', ratio: [0.98, 1.0204], models: ['free-fall', 'projectile', 'incline', 'atwood'], advice: '同一题里只用一个 g，题干给了就按题干。' },
    { id: 'T20', name: '平均速度当瞬时速度', ratio: [0.5, 2], models: ['free-fall', 'incline'], advice: '匀变速平均速度是 (v₀+v)/2，不是末速度。' },
    { id: 'T21', name: '向心加速度用 v 而非 v²', ratio: null, models: ['uniform-circular'], advice: 'a=v²/R，量纲先对一遍。' },
    { id: 'T22', name: '能量损失漏算', ratio: [1, 0], models: ['inelastic-collision'], advice: '完全非弹性碰撞动能一定减少。' },
    { id: 'T23', name: '摩擦做功正负号', ratio: [-1], models: ['incline'], advice: '摩擦做负功，写进账本时带符号。' },
    { id: 'T24', name: '有效数字/单位漏写', ratio: null, models: ['free-fall', 'projectile', 'power'], advice: '结果带单位；容差内的近似值不要写成无限小数。' }
];

/**
 * 容错诊断：wrong 与 correct 的比例命中哪条陷阱。
 * @param {string} modelId
 * @param {number} wrong
 * @param {number} correct
 * @returns {{matches:Array, hints:Array, ratio:number}}
 */
export function diagnose(modelId, wrong, correct) {
    var w = Number(wrong);
    var c = Number(correct);
    if (!isFinite(w) || !isFinite(c) || c === 0) {
        return { matches: [], hints: qualitative(modelId), ratio: NaN };
    }
    var ratio = w / c;
    var matches = [];
    for (var i = 0; i < TRAPS.length; i++) {
        var t = TRAPS[i];
        if (!t.ratio) continue;
        if (Array.isArray(t.models) && t.models.length && t.models.indexOf(modelId) === -1) continue;
        for (var j = 0; j < t.ratio.length; j++) {
            if (Math.abs(ratio - t.ratio[j]) <= 0.06) { matches.push(t); break; }
        }
    }
    return { matches: matches, hints: qualitative(modelId), ratio: ratio };
}

/** 该模型的定性陷阱清单（无论是否匹配比例都会提示）。 */
export function qualitative(modelId) {
    return TRAPS.filter(function (t) {
        return !t.ratio && (!t.models || t.models.indexOf(modelId) !== -1);
    });
}

export function trapById(id) {
    for (var i = 0; i < TRAPS.length; i++) if (TRAPS[i].id === id) return TRAPS[i];
    return null;
}
