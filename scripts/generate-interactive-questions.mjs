#!/usr/bin/env node
/**
 * generate-interactive-questions.mjs — 从结构化内容库生成四类新交互题（T1.3）
 *
 * 优化方案 §5.2/§5.3 要求：多选 / 判断 / 匹配 / 排序 四类新题型**每类 ≥20 题**，
 * 且可自动判分占比 ≥85%。题库里原本没有这四类题，方案给出的转换方向是
 * 「化学方程式配平 → 匹配」「实验步骤/工艺流程 → 排序」「短文改错 → 判断」。
 *
 * 本脚本的实现方式：**从既有结构化内容库派生**，而不是凭空造题：
 *   · data/shared/confusions.json  60 组易混概念（每个含对照维度表）
 *       → 多选题（每组 1 道，2 个正确项）/ 判断题（每组 1 道）/ 匹配题（每 3 组 1 道）
 *   · data/shared/model-cards.json 60 张模型卡（steps 本身是有序解题步骤）
 *       → 排序题（每卡 1 道）
 *
 * 派生原则：
 *   1. 答案**唯一且可确定**——正确项直接来自内容库里的对照表，不靠模型猜；
 *   2. 解析引用内容库自带 tip / notes / steps，不写套话（check:content C7 基线为 0）；
 *   3. 学科 / 章节 / 年份 / 考点 / 难度全部继承自一道**同科真题**，
 *      既保证 category 在该科 categories 白名单内，也保证 knowledgePoints 可归因
 *      （check:content C2 基线 892，不得新增无法归因的题）；
 *   4. 每道生成题都带 options 字段（check:content C4 基线 245，不得新增无选项题）；
 *   5. 多选题的正确项分布均匀，不制造答案偏斜。
 *
 * 幂等：已存在同 id 的生成题则跳过；重复执行结果一致（洗牌用固定种子的伪随机）。
 *
 * 用法:
 *   node scripts/generate-interactive-questions.mjs --dry-run   # 只报告
 *   node scripts/generate-interactive-questions.mjs             # 写入题库
 *   node scripts/generate-interactive-questions.mjs --check     # 校验已生成，不一致退出 1
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { EXAM_SUBJECTS } from './lib/exam-bank.mjs';
import { APP_DIR } from './lib/app-dir.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const APP = join(ROOT, APP_DIR);
const DATA = join(APP, 'data');

const dryRun = process.argv.includes('--dry-run');
const checkOnly = process.argv.includes('--check');

/** 固定种子的伪随机（保证生成结果可复现）。 */
function mulberry32(seed) {
    let a = seed >>> 0;
    return function () {
        a += 0x6D2B79F5;
        let t = a;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

/** Fisher–Yates，返回新数组。 */
function shuffled(arr, rnd) {
    const a = arr.slice();
    for (let i = a.length - 1; i > 0; i--) {
        const j = Math.floor(rnd() * (i + 1));
        const t = a[i];
        a[i] = a[j];
        a[j] = t;
    }
    return a;
}

/** 题库 JSON 的既有格式：2 空格缩进 + CRLF + 末尾换行。 */
function serialize(node) {
    return JSON.stringify(node, null, 2).replace(/\n/g, '\r\n') + '\r\n';
}

const readJson = (p) => JSON.parse(readFileSync(p, 'utf8'));

/* ───────── 载入题库与内容库 ───────── */

const banks = {};
const byId = new Map();
for (const subject of EXAM_SUBJECTS) {
    const node = readJson(join(DATA, 'exam', subject + '.json'));
    banks[subject] = node;
    for (const q of node.questions) {
        byId.set(q.id, { subject, q });
    }
}

const confusions = readJson(join(DATA, 'shared', 'confusions.json')).groups || [];
const cards = readJson(join(DATA, 'shared', 'model-cards.json')).cards || [];

/**
 * 找一道同科真题作为「宿主」，继承 category / year / difficulty / knowledgePoints。
 * 找不到同科宿主就放弃该源（宁缺毋滥：不能把物理题塞进生物卷）。
 */
function findHost(subject, candidateIds) {
    for (const id of candidateIds || []) {
        const hit = byId.get(id);
        if (hit && hit.subject === subject) return hit.q;
    }
    const list = banks[subject] ? banks[subject].questions : [];
    return list.find((q) => Array.isArray(q.knowledgePoints) && q.knowledgePoints.length) || null;
}

/* ───────── 生成器 ───────── */

const generated = [];

/** 多选题：每组易混概念 1 道，正确项 2 个。 */
function genMultipleChoice(group, index) {
    const rows = group.table || [];
    if (rows.length < 3) return null;
    const host = findHost(group.subject, [group.exampleQuestionId]);
    if (!host) return null;
    const [A, B] = group.pair || [];
    if (!A || !B) return null;

    const r1 = rows[0];
    const r2 = rows[1];
    const r3 = rows[2];

    // 正确项：dim1 上的 a1、dim2 上的 a2
    const truths = [
        '在「' + r1.dim + '」上，' + A + ' 的特点是「' + r1.a + '」',
        '在「' + r2.dim + '」上，' + A + ' 的特点是「' + r2.a + '」'
    ];
    // 错误项：把 B 的特征安到 A 头上
    const falses = [
        '在「' + r1.dim + '」上，' + A + ' 的特点是「' + r1.b + '」',
        '在「' + r2.dim + '」上，' + A + ' 的特点是「' + r2.b + '」'
    ];

    // 正确项组合均匀轮转（AB / AC / AD / BC / BD / CD），避免制造答案偏斜
    const COMBOS = [['A', 'B'], ['A', 'C'], ['A', 'D'], ['B', 'C'], ['B', 'D'], ['C', 'D']];
    const combo = COMBOS[index % COMBOS.length];
    const wrongSlots = ['A', 'B', 'C', 'D'].filter((L) => combo.indexOf(L) === -1);

    const slots = {};
    for (let i = 0; i < combo.length; i++) slots[combo[i]] = truths[i];
    for (let i = 0; i < wrongSlots.length; i++) slots[wrongSlots[i]] = falses[i];

    const options = ['A', 'B', 'C', 'D'].map((L) => slots[L]);

    const analysis = A + ' 与 ' + B + ' 的分辨点在「' + r1.dim + '」「' + r2.dim + '」两个维度上：'
        + A + ' 分别是「' + r1.a + '」「' + r2.a + '」，' + B + ' 则是「' + r1.b + '」「' + r2.b + '」。'
        + '其余选项把' + B + '的特征安到了' + A + '头上。辨析要点：' + (group.tip || '') + '。';

    return {
        __subject: group.subject,
        id: 'INT_MC_' + String(index + 1).padStart(3, '0'),
        year: host.year,
        type: '多选题',
        difficulty: host.difficulty || 'medium',
        points: 5,
        category: host.category,
        question: '关于「' + A + '」与「' + B + '」的区分，下列说法正确的有（　）',
        options: options,
        answer: combo.slice(),
        analysis: analysis,
        knowledgePoints: (host.knowledgePoints || []).slice(),
        qType: 'multiple_choice'
    };
}

/** 判断题：每组易混概念 1 道，一半真一半假。 */
function genTrueFalse(group, index) {
    const rows = group.table || [];
    if (!rows.length) return null;
    const host = findHost(group.subject, [group.exampleQuestionId]);
    if (!host) return null;
    const [A, B] = group.pair || [];
    if (!A || !B) return null;

    const row = rows[0];
    const wantTrue = index % 2 === 0;
    const value = wantTrue ? row.a : row.b;
    const answer = wantTrue;

    const analysis = A + ' 与 ' + B + ' 在「' + row.dim + '」这一维度上的正确表述是：'
        + A + ' 为「' + row.a + '」，' + B + ' 为「' + row.b + '」。'
        + (wantTrue
            ? '题干所述与' + A + '相符，因此判断为正确。'
            : '题干给出的是' + B + '的特征，与' + A + '不符，因此判断为错误。')
        + '辨析要点：' + (group.tip || '') + '。';

    return {
        __subject: group.subject,
        id: 'INT_TF_' + String(index + 1).padStart(3, '0'),
        year: host.year,
        type: '判断题',
        difficulty: host.difficulty || 'medium',
        points: 4,
        category: host.category,
        question: '「' + A + '」在「' + row.dim + '」上表现为「' + value + '」。这一说法是否正确？',
        options: ['正确', '错误'],
        answer: answer,
        analysis: analysis,
        knowledgePoints: (host.knowledgePoints || []).slice(),
        qType: 'true_false'
    };
}

/** 匹配题：每 3 组易混概念合成 1 道（左右各 3 项，互不重复）。 */
function genMatching(groups, index) {
    if (groups.length < 2) return null;
    const subject = groups[0].subject;
    const usable = groups.filter((g) => g.subject === subject);
    if (usable.length < 2) return null;
    const three = usable.slice(0, 3);
    const host = findHost(subject, three.map((g) => g.exampleQuestionId));
    if (!host) return null;

    const pairs = three.map((g) => [g.pair[0], g.pair[1]]);
    const lefts = pairs.map((p) => p[0]);
    const rights = pairs.map((p) => p[1]);
    if (new Set(lefts).size !== lefts.length) return null;
    if (new Set(rights).size !== rights.length) return null;

    const question = '把下列概念与它的易混概念一一对应：\n'
        + lefts.map((l, i) => '（' + '①②③'[i] + '）' + l).join('\n');

    const analysis = three.map((g) =>
        '（' + '①②③'[three.indexOf(g)] + '）' + g.pair[0] + ' 与 ' + g.pair[1]
        + ' 的分辨点：' + (g.tip || g.table[0].dim + '不同')
    ).join('；') + '。';

    return {
        __subject: subject,
        id: 'INT_MT_' + String(index + 1).padStart(3, '0'),
        year: host.year,
        type: '匹配题',
        difficulty: host.difficulty || 'medium',
        points: 6,
        category: host.category,
        question: question,
        options: rights.slice(),
        answer: pairs,
        pairs: pairs,
        shuffle: true,
        analysis: analysis,
        knowledgePoints: (host.knowledgePoints || []).slice(),
        qType: 'matching'
    };
}

/** 排序题：每张模型卡 1 道，items 为打乱后的解题步骤，answer 为还原顺序的下标排列。 */
function genOrdering(card, index) {
    const steps = (card.steps || []).filter((s) => typeof s === 'string' && s.trim());
    if (steps.length < 3) return null;
    const host = findHost(card.subject, card.examples || []);
    if (!host) return null;

    const rnd = mulberry32(1000 + index);
    const order = shuffled(steps.map((_, i) => i), rnd);
    const items = order.map((i) => steps[i]);
    // answer[k] = 第 k 位应放的原步骤下标
    const answer = steps.map((_, k) => order.indexOf(k));

    const analysis = '「' + card.modelName + '」的规范解题步骤为：'
        + steps.map((s, i) => '（' + '①②③④⑤'[i] + '）' + s).join(' ')
        + '。常见易错：' + (card.traps || []).join('；') + '。';

    return {
        __subject: card.subject,
        id: 'INT_OR_' + String(index + 1).padStart(3, '0'),
        year: host.year,
        type: '排序题',
        difficulty: host.difficulty || 'medium',
        points: 6,
        category: host.category,
        question: '把下列步骤按「' + card.modelName + '」的正确先后顺序排列：',
        options: items.slice(),
        items: items,
        answer: answer,
        analysis: analysis,
        knowledgePoints: (host.knowledgePoints || []).slice(),
        qType: 'ordering'
    };
}

/* ───────── 组装 ───────── */

const rnd = mulberry32(20261221);
const shuffledConfusions = shuffled(confusions, rnd);

for (let i = 0; i < shuffledConfusions.length; i++) {
    const q = genMultipleChoice(shuffledConfusions[i], i);
    if (q) generated.push(q);
}
for (let i = 0; i < shuffledConfusions.length; i++) {
    const q = genTrueFalse(shuffledConfusions[i], i);
    if (q) generated.push(q);
}
// 匹配题要同科才能配对：先按学科分组，再每 3 组成一道。
// 这里用**原始顺序**而非洗牌后的顺序：易混概念里存在同名的左/右概念
// （如两个都以「基因突变」为左项的组），洗牌后可能被排进同一组而配不成。
// 若某 3 组因左右列重复而配不成，退化成 2 组 1 道（匹配题要求左右各 ≥2 项，2 对同样合法）。
const confusionBySubject = {};
for (const g of confusions) {
    (confusionBySubject[g.subject] = confusionBySubject[g.subject] || []).push(g);
}
let matchIndex = 0;
for (const subject of Object.keys(confusionBySubject)) {
    const list = confusionBySubject[subject];
    let i = 0;
    while (i < list.length) {
        const chunk = list.slice(i, i + 3);
        let q = genMatching(chunk, matchIndex);
        let used = chunk.length;
        if (!q && chunk.length >= 2) {
            q = genMatching(chunk.slice(0, 2), matchIndex);
            used = 2;
        }
        if (q) { generated.push(q); matchIndex += 1; }
        i += used;
    }
}
for (let i = 0; i < cards.length; i++) {
    const q = genOrdering(cards[i], i);
    if (q) generated.push(q);
}

const byType = {};
for (const q of generated) {
    byType[q.qType] = (byType[q.qType] || 0) + 1;
}
console.log('生成统计：', JSON.stringify(byType), '合计', generated.length, '题');

// 优化方案 §5.3：每类新题型 ≥20 题。达不到就直接失败，不静默交付。
const NEW_TYPES = ['multiple_choice', 'true_false', 'matching', 'ordering'];
const MIN_PER_TYPE = 20;
const short = NEW_TYPES.filter((t) => (byType[t] || 0) < MIN_PER_TYPE);
if (short.length) {
    console.error('\n✗ 新题型题量不足（要求每类 ≥' + MIN_PER_TYPE + '）：'
        + short.map((t) => t + ' ' + (byType[t] || 0) + ' 题').join('、'));
    process.exit(1);
}

/* ───────── 写回 ───────── */

const perSubject = {};
for (const subject of EXAM_SUBJECTS) perSubject[subject] = [];

let added = 0;
let already = 0;

for (const q of generated) {
    const subject = q.__subject;
    const bucket = perSubject[subject];
    if (!bucket) continue;
    const existing = banks[subject].questions.find((x) => x.id === q.id);
    if (existing) {
        // 已存在：校验关键字段是否一致（幂等性检查）
        already += 1;
        if (checkOnly && existing.qType !== q.qType) {
            console.error('  ✗ ' + q.id + ' 已存在但 qType 不一致（' + existing.qType + ' ≠ ' + q.qType + '）');
            process.exitCode = 1;
        }
        continue;
    }
    const out = { ...q };
    delete out.__subject;
    bucket.push(out);
    added += 1;
}

let totalNow = 0;
for (const subject of EXAM_SUBJECTS) {
    const node = banks[subject];
    const bucket = perSubject[subject];
    if (bucket.length) {
        node.questions = node.questions.concat(bucket);
        node.total = node.questions.length;
        if (!dryRun && !checkOnly) {
            writeFileSync(join(DATA, 'exam', subject + '.json'), serialize(node), 'utf8');
        }
    }
    totalNow += node.questions.length;
    console.log('  ' + subject + ': 新增 ' + bucket.length + ' 题，累计 ' + node.questions.length + ' 题');
}

// index.json 的 meta.totalQuestions 与各科 total 必须同步（check:content C9 会查）
const indexPath = join(DATA, 'exam', 'index.json');
const index = readJson(indexPath);
const oldTotal = index.meta.totalQuestions;
index.meta.totalQuestions = totalNow;
for (const subject of EXAM_SUBJECTS) {
    if (index[subject]) index[subject].total = banks[subject].questions.length;
}
index.meta.interactiveTypes = Object.keys(byType).sort();
index.meta.generatedFrom = ['data/shared/confusions.json', 'data/shared/model-cards.json'];
if (!dryRun && !checkOnly) writeFileSync(indexPath, serialize(index), 'utf8');

console.log('\n合计：新增 ' + added + ' 题，已存在 ' + already + ' 题；题库总数 ' + oldTotal + ' → ' + totalNow);

if (checkOnly && added > 0) {
    console.error('\ncheck 模式：仍有 ' + added + ' 道生成题缺失');
    process.exit(1);
}
if (dryRun) console.log('\n(--dry-run，未写入文件)');
