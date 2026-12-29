// ai-stub.js — 拆题六段管线桩测试页（第三轮 S7，dev-only，不花 Key 不联网）
import {
    STAGES,
    runLocalOcr,
    localCorrectText,
    applyCorrectionDecisions,
    markDuplicates,
    attachSuggestedTags,
    buildCacheKey,
    createJob,
    saveJob,
    loadJob,
    deleteJob,
    getResumeStage
} from './modules/ai-pipeline.js';
import { buildKnowledgeIndex, parseAnalysis } from './modules/ai-protocol.js';

const mem = new Map();
const memStore = {
    get: (k) => (mem.has(k) ? mem.get(k) : null),
    set: (k, v) => { mem.set(k, String(v)); return true; },
    remove: (k) => { mem.delete(k); return true; }
};

const FAKE_PAGES = [
    { name: 'page-1.png' },
    { name: 'page-2-blank.png' }
];

const FAKE_MODEL_RESPONSE = {
    questions: [
        {
            qType: 'single_choice',
            kp: '牛顿运动定律',
            tags: ['受力分析'],
            question: '质量 2 kg 物体受 10 N 拉力与 4 N 摩擦力作用，其加速度为多少？',
            options: ['2 m/s²', '3 m/s²', '5 m/s²', '7 m/s²'],
            answer: 'B',
            analysis: '由 F合 = ma 得 (10 - 4) = 2a，故 a = 3 m/s²。',
            difficulty: 'easy'
        },
        {
            qType: 'single_choice',
            kp: '牛顿运动定律',
            question: '质量 2 kg 物体受 10 N 拉力与 4 N 摩擦力作用，其加速度为多少？',
            options: ['2 m/s²', '3 m/s²', '5 m/s²', '7 m/s²'],
            answer: 'B',
            analysis: '用于演示 90% 相似度重复拦截的同批重复题。',
            difficulty: 'easy'
        }
    ]
};

let vocab = null;
fetch('data/tag-vocabulary.json').then((r) => (r.ok ? r.json() : null)).then((v) => { vocab = v; }).catch(() => {});

let job = createJob({ subject: 'physics', inputMode: 'image', completedStages: ['capture'], currentStage: 'ocr' });
const stagesEl = document.getElementById('stub-stages');
const ocrOut = document.getElementById('stub-ocr-out');
const corrOut = document.getElementById('stub-corr-out');
const logEl = document.getElementById('stub-log');

function renderStages() {
    stagesEl.textContent = '';
    STAGES.forEach((st) => {
        const li = document.createElement('li');
        li.className = 'pg-stage' + (job.completedStages.includes(st.id) ? ' is-done' : '');
        li.textContent = st.step + '. ' + st.name;
        stagesEl.appendChild(li);
    });
}

function log(text, isBad) {
    logEl.className = 'pg-out ' + (isBad ? 'is-bad' : 'is-ok');
    logEl.textContent = text;
}

function renderCorrections() {
    corrOut.textContent = '';
    if (!job.corrections.length) {
        corrOut.textContent = '无建议修正项';
        return;
    }
    job.corrections.forEach((c, i) => {
        const row = document.createElement('div');
        row.className = 'pg-corr-row';
        const info = document.createElement('div');
        info.textContent = `[${c.status}] ${c.from} → ${c.to}（${c.reason}）`;
        row.appendChild(info);
        const btnA = document.createElement('button');
        btnA.type = 'button';
        btnA.className = 'pg-btn';
        btnA.textContent = '采纳';
        btnA.addEventListener('click', () => {
            job.corrections[i].status = 'accepted';
            job.correctedText = applyCorrectionDecisions(job.ocrText, job.corrections);
            renderCorrections();
            log('已采纳第 ' + (i + 1) + ' 处，当前修正后文本：\n' + job.correctedText, false);
        });
        const btnR = document.createElement('button');
        btnR.type = 'button';
        btnR.className = 'pg-btn';
        btnR.textContent = '拒绝';
        btnR.addEventListener('click', () => {
            job.corrections[i].status = 'rejected';
            job.correctedText = applyCorrectionDecisions(job.ocrText, job.corrections);
            renderCorrections();
            log('已拒绝第 ' + (i + 1) + ' 处，保留原文：\n' + job.correctedText, false);
        });
        row.appendChild(btnA);
        row.appendChild(btnR);
        corrOut.appendChild(row);
    });
}

document.getElementById('stub-run-ocr').addEventListener('click', async () => {
    ocrOut.textContent = '';
    const r = await runLocalOcr(FAKE_PAGES, {
        engineName: 'stub-local',
        adapter: async (_pg, idx) => {
            if (idx === 0) {
                return {
                    confidence: 82,
                    text: '取稀 H2S04 测电玉\n物体受摩擦カ 4 N',
                    lines: [
                        { text: '取稀 H2S04 测电玉', confidence: 91 },
                        { text: '物体受摩擦カ 4 N', confidence: 55 }
                    ]
                };
            }
            return { text: '', confidence: 0, lines: [] };
        },
        onPage: (page) => {
            const line = document.createElement('div');
            line.textContent = `【第 ${page.index + 1} 页】${page.empty ? '（未识别出文字）' : page.text}`;
            ocrOut.appendChild(line);
        }
    });
    job.ocrText = r.text;
    job.emptyPages = r.emptyPages;
    job.lowConfidenceLines = r.lowConfidenceLines;
    const corr = localCorrectText(r.text);
    job.corrections = corr.corrections;
    job.correctedText = r.text;
    if (!job.completedStages.includes('ocr')) job.completedStages.push('ocr');
    job.currentStage = 'correct';
    renderStages();

    ocrOut.textContent = '';
    r.text.split('\n').forEach((txt, i) => {
        const div = document.createElement('div');
        const isLow = r.lowConfidenceLines.some((l) => l.lineIndex === i);
        if (isLow) div.className = 'pg-low-conf';
        div.textContent = `${i + 1}. ${txt}${isLow ? ' [低置信]' : ''}`;
        ocrOut.appendChild(div);
    });
    if (r.emptyPages > 0) {
        const emp = document.createElement('div');
        emp.className = 'pg-low-conf';
        emp.textContent = `诚实报告：${r.emptyPages} 页未识别出文字`;
        ocrOut.appendChild(emp);
    }
    renderCorrections();
    log(`流式 OCR 完成：${r.pages.length} 页，${r.emptyPages} 页未识别，生成 ${r.lowConfidenceLines.length} 行低置信标注与 ${corr.corrections.length} 处纠错建议`, false);
});

document.getElementById('stub-run-extract').addEventListener('click', async () => {
    const idx = buildKnowledgeIndex({ topics: ['牛顿运动定律', '摩擦力'] });
    const parsed = parseAnalysis(JSON.stringify(FAKE_MODEL_RESPONSE), {
        kpResolver: (kp) => idx.resolve(kp)
    });
    if (!parsed.ok) { log('校验失败：' + parsed.errors.join('；'), true); return; }
    const dedup = markDuplicates(parsed.questions, [], 0.9);
    const cacheKey = await buildCacheKey({
        normalizedInput: job.correctedText || 'stub',
        model: 'stub-model',
        promptVersion: 'qgen-v1'
    });
    job.questions = dedup.questions;
    job.duplicates = dedup.duplicates;
    if (!job.completedStages.includes('correct')) job.completedStages.push('correct');
    if (!job.completedStages.includes('extract')) job.completedStages.push('extract');
    job.currentStage = 'tag';
    renderStages();
    log(`抽题校验通过：${dedup.questions.length} 题，拦截疑似重复 ${dedup.duplicates.length} 题\n缓存键（不含明文）：${cacheKey}`, false);
});

document.getElementById('stub-run-tag').addEventListener('click', () => {
    if (!job.questions.length) { log('请先运行「④ 跑假抽题与去重」', true); return; }
    const tagged = attachSuggestedTags(job.questions, vocab);
    job.questions = tagged;
    if (!job.completedStages.includes('tag')) job.completedStages.push('tag');
    job.currentStage = 'review';
    renderStages();
    log('闭集标签建议完成（人工可改后推送预览）：\n' + JSON.stringify(tagged.map((q) => ({ kp: q.kp, tags: q.tags })), null, 2), false);
});

document.getElementById('stub-save-resume').addEventListener('click', () => {
    saveJob(memStore, job);
    const loaded = loadJob(memStore, job.id);
    const resume = getResumeStage(loaded);
    log(`断点已保存并恢复验证成功：id=${loaded.id}，恢复阶段=${resume ? resume.label : '已完成'}`, false);
});

document.getElementById('stub-reset').addEventListener('click', () => {
    deleteJob(memStore, job.id);
    job = createJob({ subject: 'physics', inputMode: 'image', completedStages: ['capture'], currentStage: 'ocr' });
    ocrOut.textContent = '尚未运行…';
    corrOut.textContent = '等待 OCR…';
    renderStages();
    log('已重置桩状态（零网络请求）', false);
});

renderStages();
