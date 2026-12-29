#!/usr/bin/env node
/**
 * test-pipeline-resume.mjs — 第三轮 S1/S3/S4/S5/S6/S8 纯函数单测
 *
 * 覆盖：
 *   1. 六段管线元数据与本地 OCR 流式回调 + 低置信标注 + 空页诚实上报 + 未安装诚实降级；
 *   2. 本地规则纠错 + 逐处采纳/拒绝/手改（绝不整段覆盖）；
 *   3. SHA-256 缓存键（不含明文）+ 缓存读写与 clearAiCache 只清 ai.cache.*；
 *   4. 任务断点保存 / 恢复 / 阶段推算 / 删除；
 *   5. 90% 相似度去重标注与闭集标签建议；
 *   6. 公开题包门面字段截断、回退、解析与闭集 tags 校验；
 *   7. 图谱布局持久化、重置、导出附加 layout 块、删题包级联清理；
 *   8. demo-reset 备份先行契约。
 */
import { readFileSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { webcrypto } from 'node:crypto';
import { APP_DIR } from './lib/app-dir.mjs';

if (!globalThis.crypto || typeof globalThis.crypto.subtle !== 'object') {
  globalThis.crypto = webcrypto;
}

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const APP = join(ROOT, APP_DIR);
const load = (rel) => import(pathToFileURL(join(ROOT, rel)).href);

const PL = await load(APP_DIR + '/js/modules/ai-pipeline.js');
PL.setCryptoProvider(globalThis.crypto);
const P = await load(APP_DIR + '/js/modules/ai-protocol.js');
const T = await load(APP_DIR + '/js/modules/tag-vocab.js');
const UP = await load(APP_DIR + '/js/modules/user-pack-core.js');
const GL = await load(APP_DIR + '/js/modules/graph-layout.js');
const DR = await load('scripts/demo-reset.mjs');

const vocab = JSON.parse(readFileSync(join(APP, 'data', 'tag-vocabulary.json'), 'utf8'));

function makeMemStore() {
  const m = new Map();
  return {
    _map: m,
    get: (k) => (m.has(k) ? m.get(k) : null),
    set: (k, v) => { m.set(k, String(v)); return true; },
    remove: (k) => { m.delete(k); return true; }
  };
}

let pass = 0, fail = 0;
function ok(cond, msg) {
  if (cond) { pass++; console.log('  ✓', msg); }
  else { fail++; console.error('  ✗', msg); }
}

console.log('=== S1 六段管线与流式 OCR ===');
ok(PL.STAGES.length === 6, '管线共 6 个命名阶段');
{
  const unavail = await PL.runLocalOcr([{ name: 'p1.png' }]);
  ok(unavail.ok === false && unavail.unavailable === true && unavail.emptyPages === 1, '无本地 OCR 引擎时诚实降级且不静默丢页');

  const streamed = [];
  const res = await PL.runLocalOcr(
    [{ name: 'p1.png' }, { name: 'p2.png' }],
    {
      adapter: async (_pg, i) => (i === 0
        ? { text: '稀 H2S04\n低置信行', confidence: 75, lines: [{ text: '稀 H2S04', confidence: 90 }, { text: '低置信行', confidence: 40 }] }
        : { text: '', confidence: 0, lines: [] }),
      onPage: (pg) => streamed.push(pg.index)
    }
  );
  ok(streamed.length === 2 && streamed[0] === 0 && streamed[1] === 1, 'OCR 完成一页即回调一页（流式）');
  ok(res.emptyPages === 1, '空页如实计入 emptyPages=1');
  ok(res.lowConfidenceLines.length === 1 && res.lowConfidenceLines[0].lineIndex === 1, '低置信行被准确标出');
}

console.log('=== S1 本地纠错与逐处批准 ===');
{
  const raw = '用稀 H2S04 测电玉，数值为１２３';
  const c = PL.localCorrectText(raw);
  ok(c.corrections.length >= 3, '识别出化学式/形近字/全角字符纠错建议');
  // 全部待批准时，原文不动
  ok(PL.applyCorrectionDecisions(raw, c.corrections) === raw, '未批准时绝不覆盖原文');
  // 采纳一条、拒绝一条、手改一条
  const patched = c.corrections.map((it) => {
    if (it.from === 'H2S04') return Object.assign({}, it, { status: 'accepted' });
    if (it.from === '电玉') return Object.assign({}, it, { status: 'rejected' });
    if (it.from === '１２３') return Object.assign({}, it, { status: 'edited', editedText: '125' });
    return it;
  });
  const finalTxt = PL.applyCorrectionDecisions(raw, patched);
  ok(finalTxt.includes('H₂SO₄') && finalTxt.includes('电玉') && finalTxt.includes('125'), '逐处采纳/拒绝/手改精确生效');
}

console.log('=== S1/S3 缓存键与断点续跑 ===');
{
  const store = makeMemStore();
  const secretText = '这是一段包含绝密题干的物理资料原文';
  const k1 = await PL.buildCacheKey({ normalizedInput: secretText, model: 'qwen-plus', promptVersion: 'qgen-v1' });
  const k2 = await PL.buildCacheKey({ normalizedInput: '  ' + secretText + ' \n', model: 'qwen-plus', promptVersion: 'qgen-v1' });
  const k3 = await PL.buildCacheKey({ normalizedInput: secretText, model: 'qwen-plus', promptVersion: 'qgen-v2' });
  ok(k1.startsWith('ai.cache.sha256:') && !k1.includes('绝密'), '缓存键为 SHA-256 且不含明文');
  ok(k1 === k2, '规范化后同输入同版本命中同一缓存键');
  ok(k1 !== k3, 'PROMPT_VERSION 变更会失效旧缓存键');

  PL.writeCache(store, k1, { content: '{"questions":[]}' });
  store.set('user_questions', '[{"id":"KEEP"}]');
  ok(PL.readCache(store, k1) !== null, '缓存写入后可读取');
  const cleared = PL.clearAiCache(store);
  ok(cleared === 1 && PL.readCache(store, k1) === null, 'clearAiCache 清除缓存');
  ok(store.get('user_questions') === '[{"id":"KEEP"}]', 'clearAiCache 不影响题包数据');

  const job = PL.createJob({
    subject: 'physics',
    inputMode: 'image',
    completedStages: ['capture', 'ocr'],
    currentStage: 'correct',
    ocrText: '稀 H2S04',
    pages: [{ index: 0, name: 'p1.png', dataUrl: 'data:image/png;base64,AAA' }]
  });
  PL.saveJob(store, job);
  const loaded = PL.loadJob(store, job.id);
  ok(loaded && loaded.id === job.id && !loaded.pages[0].dataUrl, '断点已保存且剥离大体积 dataUrl');
  ok(PL.getResumeStage(loaded).id === 'correct' && PL.getResumeStage(loaded).label === '纠错待批准', '断点恢复准确停在「纠错待批准」');
  PL.deleteJob(store, job.id);
  ok(PL.loadJob(store, job.id) === null && PL.listJobs(store).length === 0, '任务删除后不再出现在断点列表');
}

console.log('=== S1 相似度去重与 S4 标签层 ===');
{
  const existing = [{ id: 'EX1', question: '质量为 2 kg 的物体受 10 N 拉力作用，求加速度大小。' }];
  const cands = [
    { qType: 'fill', kp: '牛顿运动定律', question: '质量为 2 kg 的物体受 10 N 拉力作用，求加速度大小。', answer: '5' },
    { qType: 'fill', kp: '牛顿运动定律', question: '质量为 3 kg 的物体受 10 N 拉力作用，求加速度大小。', answer: '3.3' }
  ];
  const dedup = PL.markDuplicates(cands, existing, 0.9);
  ok(dedup.duplicates.length === 1 && dedup.questions[0].duplicateOf.id === 'EX1', '相同数字高相似度题被标为重复');
  ok(!dedup.questions[1].duplicateOf, '数字不同（2kg vs 3kg）的题不被误判为重复');

  const tagged = PL.attachSuggestedTags(cands, vocab);
  ok(Array.isArray(tagged[0].tags) && T.validateTags(tagged[0].tags, vocab).ok, '自动建议标签全部合法且在词表闭集内');
  const filtered = T.filterByTags(
    [{ id: '1', tags: ['受力分析', '易错概念'] }, { id: '2', tags: ['图像法'] }],
    ['受力分析'],
    vocab
  );
  ok(filtered.length === 1 && filtered[0].id === '1', 'filterByTags 正交多选筛选正确');
  const freqs = T.countTagFrequencies([{ tags: ['受力分析', '图像法'] }, { tags: ['受力分析'] }], vocab);
  ok(freqs[0].name === '受力分析' && freqs[0].count === 2, 'countTagFrequencies 按本地频次排序');
}

console.log('=== S3 prompts 模板选型与解析 ===');
{
  ok(P.selectQuestionTemplate('短资料内容').key === 'questionGenLite', '短资料自动切简版模板');
  ok(P.selectQuestionTemplate('长'.repeat(250)).key === 'questionGen', '长资料自动用主模板');
  const corrRes = P.parseCorrectionResponse('{"correctedText":"H₂SO₄","corrections":[{"from":"H2S04","to":"H₂SO₄","reason":"下标"}]}');
  ok(corrRes.ok && corrRes.corrections.length === 1, 'parseCorrectionResponse 解析合法纠错 JSON');
  const badCorr = P.parseCorrectionResponse('不是 JSON');
  ok(!badCorr.ok, 'parseCorrectionResponse 对非法 JSON fail-closed');
}

console.log('=== S5 公开题包门面字段 ===');
{
  const qs = [{ id: 'Q1', subject: 'physics', question: '这是一道超过二十个字用于测试自动截取回退逻辑的物理题干文本内容', answer: 'A', options: ['x', 'y'], qType: 'single_choice' }];
  const pack = UP.buildSharedPack(qs, { public_tags: ['受力分析', '越界假标签', '图像法', '计算技巧', '口算'] }, vocab);
  ok(pack.public_title.length === 20, '缺标题时自动回退首题干前 20 字');
  ok(pack.public_tags.length === 3 && !pack.public_tags.includes('越界假标签'), 'public_tags 限制 ≤3 且剔除闭集外标签');
  const parsed = UP.parseSharedPack(JSON.stringify(pack), vocab);
  ok(parsed.ok && parsed.meta.questionCount === 1 && parsed.meta.public_title === pack.public_title, 'parseSharedPack 往返一致');
}

console.log('=== S6 图谱布局持久化与级联清理 ===');
{
  const store = makeMemStore();
  GL.saveNodePosition(store, 'physics:prereq:mechanics', 'newton-2', 120.4, 88.6, 1.2);
  const lay = GL.loadLayout(store, 'physics:prereq:mechanics');
  ok(lay.nodes['newton-2'].x === 120.4 && lay.nodes['newton-2'].y === 88.6 && lay.scale === 1.2, '节点坐标与缩放持久化往返一致');
  const origGraph = { subject: 'physics', chapters: [] };
  const exported = GL.attachLayoutToExport(origGraph, lay);
  ok(!!exported.layout && !origGraph.layout, '导出附加 layout 块而不污染原图数据');
  GL.saveNodePosition(store, 'pack:p1', 'n1', 10, 20, 1);
  GL.saveNodePosition(store, 'pack:p1:sub', 'n2', 30, 40, 1);
  const delCount = GL.deletePackLayouts(store, 'p1');
  ok(delCount === 2 && Object.keys(GL.loadLayout(store, 'pack:p1').nodes).length === 0, '删题包级联清理孤儿布局');
  GL.resetLayout(store, 'physics:prereq:mechanics');
  ok(Object.keys(GL.loadLayout(store, 'physics:prereq:mechanics').nodes).length === 0, 'resetLayout 恢复自动布局');
}

console.log('=== S8 demo-reset 备份先行 ===');
{
  const plan = DR.planDemoReset({ hspcb_error_notebook: '[{"id":"E1"}]', keepMe: 'yes' });
  ok(plan.backup.hspcb_error_notebook === '[{"id":"E1"}]', 'demo-reset 完整保留原始备份');
  ok(!plan.nextState.hspcb_error_notebook && plan.nextState.keepMe === 'yes', '仅清理演示目标键，保留无关设置');
  ok(plan.samplePack.questionCount === 2, '生成 2 道样例题包');
}

console.log('\npipeline/round3 单测: ' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
