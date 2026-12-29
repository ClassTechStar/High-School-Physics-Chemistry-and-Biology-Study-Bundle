// judge-playground.js — 五类判分试炼场交互逻辑（第三轮 S7，dev-only）
import { judgeQuestion, classifyQuestion, normalizeAnswer, describeType } from './modules/judge.js';

const PRESETS = {
    numeric: {
        question: {
            id: 'DEMO_NUM_1',
            qType: 'numeric',
            question: '质量 2 kg 的物体受合外力 6 N，求加速度大小（m/s²）。',
            answer: 3,
            tolerance: { type: 'percent', value: 2 },
            unit: 'm/s²'
        },
        response: '3.02'
    },
    expression: {
        question: {
            id: 'DEMO_EXPR_1',
            qType: 'expression',
            question: '化简 (x+1)(x-1)。',
            answer: 'x^2 - 1',
            accept: ['x^2-1', '(x-1)(x+1)']
        },
        response: '(x-1)*(x+1)'
    },
    number_line: {
        question: {
            id: 'DEMO_NL_1',
            qType: 'number_line',
            question: '解不等式 x - 2 > 0。',
            answer: 'x>2'
        },
        response: '(2, +∞)'
    },
    coordinate_graph: {
        question: {
            id: 'DEMO_CG_1',
            qType: 'coordinate_graph',
            question: '标出点 (1, 2)。',
            answer: [{ kind: 'point', x: 1, y: 2 }],
            tolerance: 0.08
        },
        response: '(1.02, 1.98)'
    },
    single_choice: {
        question: {
            id: 'DEMO_SC_1',
            qType: 'single_choice',
            question: '下列单位中属于力的是？',
            options: ['焦耳 J', '牛顿 N', '瓦特 W', '帕斯卡 Pa'],
            answer: 'B'
        },
        response: 'b'
    }
};

const jsonEl = document.getElementById('pg-question-json');
const respEl = document.getElementById('pg-response');
const outEl = document.getElementById('pg-output');
const runBtn = document.getElementById('pg-run');

function loadPlaygroundPreset(key) {
    const p = PRESETS[key];
    if (!p) return;
    jsonEl.value = JSON.stringify(p.question, null, 2);
    respEl.value = p.response;
    runJudge();
}

function parseResponse(raw, kind) {
    const s = String(raw == null ? '' : raw).trim();
    if (s.startsWith('[') || s.startsWith('{')) {
        try { return JSON.parse(s); } catch { /* fall through */ }
    }
    if (kind === 'true_false') {
        if (/^(true|正确|对|t)$/i.test(s)) return true;
        if (/^(false|错误|错|f)$/i.test(s)) return false;
    }
    return s;
}

function runJudge() {
    let q;
    try {
        q = JSON.parse(jsonEl.value);
    } catch (e) {
        outEl.className = 'pg-out is-bad';
        outEl.textContent = '题目 JSON 解析失败：' + e.message;
        return;
    }
    const kind = classifyQuestion(q);
    const resp = parseResponse(respEl.value, kind);
    const res = judgeQuestion(q, resp);
    const normExp = typeof q.answer === 'string' ? normalizeAnswer(q.answer) : q.answer;
    const normGot = typeof resp === 'string' ? normalizeAnswer(resp) : resp;

    outEl.className = 'pg-out ' + (res && res.correct ? 'is-ok' : 'is-bad');
    outEl.textContent = [
        '判分结果：' + (res && res.correct ? '正确 ✓' : '错误 ✗'),
        '识别题型：' + kind + '（' + describeType(kind) + '）',
        '原因码：' + (res && res.reason ? res.reason : '-'),
        '规范化标准答案：' + JSON.stringify(normExp),
        '规范化作答：' + JSON.stringify(normGot),
        '完整返回值：' + JSON.stringify(res, null, 2)
    ].join('\n');
}

document.querySelectorAll('[data-preset]').forEach((btn) => {
    btn.addEventListener('click', () => loadPlaygroundPreset(btn.getAttribute('data-preset')));
});
runBtn.addEventListener('click', runJudge);
loadPlaygroundPreset('numeric');
