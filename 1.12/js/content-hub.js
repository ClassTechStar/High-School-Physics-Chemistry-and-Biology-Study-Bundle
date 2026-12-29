// content-hub.js — 学习内容中心（v1.10 §5.1/5.2/5.3/5.5/5.6/5.7/5.4/5.8）
//
// 一个工具页承载六件事：
//   tree  三级目录树（科目→章节→知识点）+ 讲义 + 关联真题 + 收藏 + 笔记 + 高亮
//   mask  遮罩引擎（填空/答案切换）+ 统一闪卡（SM-2 到期队列）
//   cards 题型模型卡（正反面）+ 易混概念对照表
//   map   六科知识图谱（薄弱节点红标，点击打开讲义）
//   print 错题本 / 组卷 A4 打印
//
// 数据全部来自 data/ 下的静态 JSON（knowledge / vocab / formulas / model-cards /
// confusions / virtual-words），零后端、可离线（SW DATA_ASSETS）。
// 约束：无内联事件、无 style 属性；模板用 data-style，事件一律 addEventListener。
window.HSPCBContentHub = (function () {
    'use strict';

    var STATE_KEY = 'content.hub.state';
    var FAV_KEY = 'content.favorites';
    var HL_KEY = 'content.highlights';
    var FLASH_KEY = 'content.flash';
    var CONF_KEY = 'content.confusions.done';

    var SUBJECTS = [
        { key: 'physics', zh: '物理' }, { key: 'chemistry', zh: '化学' },
        { key: 'biology', zh: '生物' }, { key: 'math', zh: '数学' },
        { key: 'chinese', zh: '语文' }, { key: 'english', zh: '英语' }
    ];
    var SUBJECT_ZH = {};
    SUBJECTS.forEach(function (s) { SUBJECT_ZH[s.key] = s.zh; });

    var TABS = [
        { key: 'tree', name: '📖 知识目录' },
        { key: 'mask', name: '🃏 遮罩闪卡' },
        { key: 'cards', name: '🗂 模型卡 · 易混' },
        { key: 'library', name: '📚 专题库' },
        { key: 'map', name: '🕸 知识图谱' },
        { key: 'diagnose', name: '🧪 诊断' },
        { key: 'print', name: '🖨 打印' }
    ];

    var knowledgeCache = {};
    var auxCache = null;
    var bankCache = {};
    var state = {
        tab: 'tree', subject: 'physics', chapterId: null, topicId: null,
        expanded: {}, maskDeck: 'vocab', maskMode: 'blank',
        maskLimit: 60,
        cardSubject: 'all', flashKey: null, flashFlipped: false,
        libraryTab: 'chinese',
        // v1.13：图谱双视图 + 诊断会话（会话只在内存里，不落盘）
        mapView: 'radial', mapChapter: null
    };

    /* v1.13 S1/S2/S4：三个 ESM 模块按需加载，模块未就绪时退回旧行为，
       不在本文件维护第二份算法（与 js/modules/*.js 单一来源）。 */
    var fsrsCore = null;
    var preqCore = null;
    var judgeCore = null;
    var layoutCore = null;
    var diag = null;

    function loadCores() {
        var base = document.baseURI;
        function load(name, set) {
            try {
                import(new URL('js/modules/' + name, base).href).then(function (m) { set(m); }).catch(function () { /* 保留回退实现 */ });
            } catch (e) { /* 不支持动态 import 的旧浏览器：回退 */ }
        }
        load('fsrs.js', function (m) { fsrsCore = m; });
        load('prereq-graph.js', function (m) { preqCore = m; });
        load('judge.js', function (m) { judgeCore = m; });
        load('graph-layout.js', function (m) { layoutCore = m; });
    }
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', loadCores);
    else loadCores();

    /* ---------------- 基础工具 ---------------- */

    function storeGet(key, fallback) {
        try {
            var raw = window.HSPCBStore && HSPCBStore.get(key);
            return raw ? JSON.parse(raw) : fallback;
        } catch (e) { return fallback; }
    }

    function storeSet(key, value) {
        try { if (window.HSPCBStore) HSPCBStore.set(key, JSON.stringify(value)); } catch (e) { /* ignore */ }
    }

    function esc(s) {
        var v = String(s == null ? '' : s);
        if (window.CommonUtils && CommonUtils.escapeHtml) return CommonUtils.escapeHtml(v);
        return v.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
    }

    function loadState() {
        var saved = storeGet(STATE_KEY, null);
        if (saved && typeof saved === 'object') {
            for (var k in saved) {
                if (Object.prototype.hasOwnProperty.call(saved, k) && saved[k] !== undefined) state[k] = saved[k];
            }
        }
    }

    function saveState() { storeSet(STATE_KEY, state); }

    function getKnowledge(subject) {
        if (knowledgeCache[subject]) return Promise.resolve(knowledgeCache[subject]);
        return fetch('data/' + subject + '/knowledge.json')
            .then(function (r) { return r.json(); })
            .then(function (data) { knowledgeCache[subject] = data; return data; })
            .catch(function () { return null; });
    }

    function getAux() {
        if (auxCache) return Promise.resolve(auxCache);
        var files = {
            vocab: 'data/english/vocab.json',
            formulas: 'data/math/formulas.json',
            cards: 'data/shared/model-cards.json',
            confusions: 'data/shared/confusions.json',
            virtual: 'data/chinese/virtual-words.json',
            chineseTopics: 'data/chinese/topics.json',
            patterns: 'data/english/sentence-patterns.json',
            listening: 'data/english/listening-scenes.json',
            equations: 'data/chemistry/equations.json'
        };
        var keys = Object.keys(files);
        return Promise.all(keys.map(function (k) {
            return fetch(files[k]).then(function (r) { return r.json(); }).catch(function () { return null; });
        })).then(function (list) {
            auxCache = {};
            keys.forEach(function (k, i) { auxCache[k] = list[i]; });
            return auxCache;
        });
    }

    function topicList(data, chapterId) {
        var out = [];
        ((data && data.chapters) || []).forEach(function (ch) {
            if (chapterId && ch.id !== chapterId) return;
            (ch.topics || []).forEach(function (t) {
                out.push({ chapter: ch, topic: t });
            });
        });
        return out;
    }

    function findTopic(data, topicId) {
        var found = null;
        ((data && data.chapters) || []).some(function (ch) {
            return (ch.topics || []).some(function (t) {
                if (t.id === topicId) { found = { chapter: ch, topic: t }; return true; }
                return false;
            });
        });
        return found;
    }

    /* ---------------- 收藏 / 高亮 / 笔记 ---------------- */

    function favorites() { return storeGet(FAV_KEY, []); }

    function isFavorite(id) {
        return favorites().some(function (f) { return f && f.id === id; });
    }

    function toggleFavorite(item) {
        var list = favorites().filter(function (f) { return f && f.id !== item.id; });
        if (!isFavorite(item.id)) list.push(item);
        storeSet(FAV_KEY, list);
        return isFavorite(item.id);
    }

    function highlightsFor(topicKey) {
        var all = storeGet(HL_KEY, []);
        return all.filter(function (h) { return h && h.topicKey === topicKey; }).map(function (h) { return h.text; });
    }

    function addHighlight(topicKey, text) {
        var t = String(text || '').trim();
        if (t.length < 2) return false;
        var all = storeGet(HL_KEY, []);
        if (all.some(function (h) { return h && h.topicKey === topicKey && h.text === t; })) return true;
        all.push({ topicKey: topicKey, text: t, at: new Date().toISOString() });
        if (all.length > 200) all = all.slice(-200);
        storeSet(HL_KEY, all);
        return true;
    }

    function notesFor(targetId) {
        try {
            var arr = (window.HSPCBProgress && HSPCBProgress.get('notes', [])) || [];
            return arr.filter(function (n) { return n && n.targetId === targetId; });
        } catch (e) { return []; }
    }

    function addNote(targetId, text) {
        var content = String(text || '').trim();
        if (!content) return false;
        var note = {
            id: 'note_' + Date.now(), targetId: targetId, subject: state.subject,
            content: content.slice(0, 500), at: new Date().toISOString()
        };
        try {
            if (window.HSPCBProgress && HSPCBProgress.append) HSPCBProgress.append('notes', note);
            else if (window.HSPCBProgress) {
                var arr = HSPCBProgress.get('notes', []);
                arr.push(note);
                HSPCBProgress.set('notes', arr);
            } else return false;
            return true;
        } catch (e) { return false; }
    }

    /** 把命中的高亮片段包成 <mark>；输入输出都是已转义文本。 */
    function markify(text, hlTexts) {
        var out = esc(text);
        (hlTexts || []).forEach(function (raw) {
            var h = esc(raw);
            if (!h) return;
            out = out.split(h).join('<mark>' + h + '</mark>');
        });
        return out;
    }

    /* ---------------- 通用小组件 ---------------- */

    function tabBar(active, dataAttr, items) {
        var html = '<div data-style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:14px;">';
        items.forEach(function (it) {
            html += '<button class="btn ' + (it.key === active ? 'btn-primary' : 'btn-secondary') + '" '
                + dataAttr + '="' + esc(it.key) + '">' + esc(it.name) + '</button>';
        });
        return html + '</div>';
    }

    function openQuestion(id) {
        if (!id) return;
        var nav = document.querySelector('.nav-btn[data-subject="exam"]');
        if (nav) nav.click();
        else { try { showSection('exam-section'); } catch (e) { /* ignore */ } }
        var go = function () {
            setTimeout(function () {
                try {
                    if (window.examPracticeSystem && examPracticeSystem.showExamDetail) {
                        examPracticeSystem.showExamDetail(id);
                    }
                } catch (e) { /* ignore */ }
            }, 300);
        };
        if (window.HSPCBLazy && !HSPCBLazy.allDone()) HSPCBLazy.ensureAll().then(go);
        else go();
    }

    function openPrint(title, bodyHtml, cssFile) {
        var w = window.open('', '_blank');
        if (!w) { alert('请允许弹出窗口后再打印'); return; }
        var BASE = location.href.replace(/[^/]*$/, '');
        w.document.write('<html><head><meta charset="utf-8"><title>' + esc(title) + '</title>'
            + '<link rel="stylesheet" href="' + BASE + cssFile + '"></head><body>'
            + bodyHtml + '</body></html>');
        w.document.close();
        setTimeout(function () { try { w.focus(); w.print(); } catch (e) { /* ignore */ } }, 300);
    }

    /* ---------------- 目录树 + 讲义 ---------------- */

    function renderTree(root) {
        getKnowledge(state.subject).then(function (data) {
            if (!data) {
                root.innerHTML = '<p class="hub-empty">知识库加载失败，请用本地服务器打开（npm run serve）。</p>';
                return;
            }
            var chapters = data.chapters || [];
            if (!state.chapterId && chapters.length) state.chapterId = chapters[0].id;
            if (!state.topicId && chapters.length && chapters[0].topics && chapters[0].topics.length) {
                state.topicId = chapters[0].topics[0].id;
            }
            var picked = findTopic(data, state.topicId);
            var favList = favorites();

            var html = '<div data-style="display:flex;gap:16px;align-items:flex-start;flex-wrap:wrap;">';
            html += '<aside class="hub-tree" data-style="flex:0 0 290px;min-width:250px;max-height:70vh;overflow:auto;padding-right:6px;">';
            html += tabBar(state.subject, 'data-hub-subject', SUBJECTS.map(function (s) { return { key: s.key, name: s.zh }; }));
            html += '<div class="hub-tree-list">';
            chapters.forEach(function (ch) {
                var open = state.expanded[ch.id] !== false && (state.chapterId === ch.id || state.expanded[ch.id] === true);
                html += '<details class="hub-chapter" data-chapter="' + esc(ch.id) + '"' + (open ? ' open' : '') + '>';
                html += '<summary data-style="cursor:pointer;font-weight:600;padding:4px 0;">' + esc(ch.name)
                    + ' <span data-style="font-size:11px;color:#94a3b8;">(' + (ch.topics || []).length + ')</span></summary>';
                (ch.topics || []).forEach(function (t) {
                    var active = t.id === state.topicId;
                    html += '<button class="hub-leaf' + (active ? ' active' : '') + '" data-topic="' + esc(t.id)
                        + '" data-chapter="' + esc(ch.id) + '" data-style="display:block;width:100%;text-align:left;padding:5px 8px;margin:2px 0;border:none;border-radius:6px;background:' + (active ? 'var(--primary-lighter,#e0f2fe)' : 'transparent') + ';color:inherit;cursor:pointer;font-size:13px;">'
                        + esc(t.name) + '</button>';
                });
                html += '</details>';
            });
            html += '</div>';
            if (favList.length) {
                html += '<div data-style="margin-top:14px;border-top:1px solid #e2e8f0;padding-top:10px;">'
                    + '<div data-style="font-size:12px;font-weight:600;color:#475569;margin-bottom:6px;">⭐ 我的收藏（' + favList.length + '）</div>';
                favList.slice(-8).reverse().forEach(function (f) {
                    html += '<button class="hub-fav-jump" data-fav-subject="' + esc(f.subject || '') + '" data-fav-topic="' + esc(f.topicId || '') + '" data-style="display:block;width:100%;text-align:left;background:none;border:none;color:#2563eb;cursor:pointer;font-size:12px;padding:3px 0;">'
                        + esc(f.title || f.id) + '</button>';
                });
                html += '</div>';
            }
            html += '</aside>';

            html += '<div class="hub-lecture" data-style="flex:1;min-width:300px;">';
            html += renderLecture(picked);
            html += '</div></div>';
            root.innerHTML = html;

            root.querySelectorAll('[data-hub-subject]').forEach(function (b) {
                b.addEventListener('click', function () {
                    state.subject = b.getAttribute('data-hub-subject');
                    state.chapterId = null; state.topicId = null;
                    saveState(); renderTab();
                });
            });
            root.querySelectorAll('details[data-chapter]').forEach(function (d) {
                d.addEventListener('toggle', function () {
                    state.expanded[d.getAttribute('data-chapter')] = d.open;
                    saveState();
                });
            });
            root.querySelectorAll('[data-topic]').forEach(function (b) {
                b.addEventListener('click', function () {
                    state.topicId = b.getAttribute('data-topic');
                    state.chapterId = b.getAttribute('data-chapter');
                    saveState(); renderTab();
                });
            });
            root.querySelectorAll('[data-fav-jump]').forEach(function (b) {
                b.addEventListener('click', function () {
                    state.subject = b.getAttribute('data-fav-subject') || state.subject;
                    state.topicId = b.getAttribute('data-fav-topic');
                    state.chapterId = null;
                    saveState(); renderTab();
                });
            });
            bindLectureActions(root, picked);
        });
    }

    function renderLecture(picked) {
        if (!picked) return '<p class="hub-empty">请选择左侧知识点。</p>';
        var ch = picked.chapter, t = picked.topic;
        var key = 'kp:' + state.subject + ':' + t.id;
        var hl = highlightsFor(key);
        var html = '<div data-style="font-size:12px;color:#64748b;margin-bottom:8px;">'
            + esc(SUBJECT_ZH[state.subject]) + ' / ' + esc(ch.name) + ' / <b data-style="color:#0f172a;">' + esc(t.name) + '</b></div>';
        html += '<div data-style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-bottom:10px;">';
        html += '<h3 data-style="margin:0;font-size:20px;">' + esc(t.name) + '</h3>';
        if (t.grade) html += '<span class="hub-chip">' + esc(t.grade) + '</span>';
        (t.tags || []).forEach(function (tg) { html += '<span class="hub-chip">' + esc(tg) + '</span>'; });
        html += '<button class="btn ' + (isFavorite(key) ? 'btn-primary' : 'btn-secondary') + '" data-fav="' + esc(key) + '">'
            + (isFavorite(key) ? '★ 已收藏' : '☆ 收藏') + '</button>';
        html += '<button class="btn btn-secondary" data-hl-add="1" title="先选中正文再点此按钮">🖍 高亮选中</button>';
        html += '</div>';

        function block(title, list, kind) {
            if (!list || !list.length) return '';
            var s = '<div class="hub-block"><h4 data-style="margin:8px 0 6px;font-size:15px;color:#334155;">' + title + '</h4><ul data-style="margin:0;padding-left:20px;">';
            list.forEach(function (item) {
                s += '<li data-style="margin:4px 0;line-height:1.7;">' + markify(item, hl)
                    + (kind === 'formula' ? '' : '') + '</li>';
            });
            return s + '</ul></div>';
        }

        html += block('核心要点', t.keyPoints);
        html += block('关键公式', t.formulas, 'formula');
        html += block('常见错误', t.commonMistakes);
        html += block('应试提示', t.examTips);

        var rel = t.relatedQuestions || [];
        html += '<div class="hub-block"><h4 data-style="margin:10px 0 6px;font-size:15px;color:#334155;">关联真题 ×' + rel.length + '</h4>';
        if (rel.length) {
            html += '<div data-style="display:flex;gap:8px;flex-wrap:wrap;">';
            rel.forEach(function (id) {
                html += '<button class="btn btn-secondary" data-qid="' + esc(id) + '">' + esc(id) + '</button>';
            });
            html += '</div>';
        } else {
            html += '<p data-style="color:#94a3b8;font-size:13px;margin:0;">该知识点暂无自动关联题目，可在题库中按关键词检索。</p>';
        }
        html += '</div>';

        var notes = notesFor(key);
        html += '<div class="hub-block"><h4 data-style="margin:12px 0 6px;font-size:15px;color:#334155;">我的笔记 ×' + notes.length + '</h4>';
        html += '<div class="hub-notes" data-style="margin-bottom:6px;">';
        notes.forEach(function (n) {
            html += '<div data-style="font-size:13px;color:#334155;padding:4px 0;border-bottom:1px dashed #e2e8f0;">' + esc(n.content) + '</div>';
        });
        html += '</div><div data-style="display:flex;gap:8px;flex-wrap:wrap;">'
            + '<input class="hub-note-input" type="text" maxlength="200" placeholder="给这个知识点写一条笔记…" data-style="flex:1;min-width:180px;padding:6px 10px;border:1px solid #cbd5e1;border-radius:6px;">'
            + '<button class="btn btn-secondary" data-note-add="' + esc(key) + '">保存笔记</button></div></div>';

        if (hl.length) {
            html += '<div data-style="font-size:12px;color:#64748b;margin-top:8px;">已高亮 ' + hl.length + ' 处：'
                + hl.slice(-3).map(function (x) { return '「' + esc(x.slice(0, 12)) + '…」'; }).join(' ') + '</div>';
        }
        return html;
    }

    function bindLectureActions(root, picked) {
        if (!picked) return;
        var key = 'kp:' + state.subject + ':' + picked.topic.id;
        var favBtn = root.querySelector('[data-fav]');
        if (favBtn) favBtn.addEventListener('click', function () {
            toggleFavorite({ id: key, type: 'knowledge', title: picked.topic.name, subject: state.subject, topicId: picked.topic.id, at: new Date().toISOString() });
            renderTab();
        });
        var hlBtn = root.querySelector('[data-hl-add]');
        if (hlBtn) hlBtn.addEventListener('click', function () {
            var sel = window.getSelection ? String(window.getSelection()) : '';
            if (!sel || sel.length < 2) { alert('请先在讲义正文中选中要记住的文字（至少 2 个字）'); return; }
            addHighlight(key, sel);
            renderTab();
        });
        root.querySelectorAll('[data-qid]').forEach(function (b) {
            b.addEventListener('click', function () { openQuestion(b.getAttribute('data-qid')); });
        });
        var noteBtn = root.querySelector('[data-note-add]');
        if (noteBtn) noteBtn.addEventListener('click', function () {
            var input = root.querySelector('.hub-note-input');
            if (addNote(noteBtn.getAttribute('data-note-add'), input && input.value)) {
                if (input) input.value = '';
                renderTab();
            } else alert('笔记为空或保存失败');
        });
    }

    /* ---------------- 遮罩引擎 + 闪卡 ---------------- */

    function maskText(text) {
        return String(text == null ? '' : text).replace(/[\u4e00-\u9fa5A-Za-z0-9]/g, '＿');
    }

    function deckItems(deck, data, aux) {
        var items = [];
        if (!aux) return items;
        if (deck === 'vocab' && aux.vocab) {
            (aux.vocab.words || []).forEach(function (w) {
                items.push({
                    key: 'vocab:' + w.word, title: w.word + ' ' + (w.phonetic || ''),
                    body: [w.pos, w.zh].filter(Boolean).join(' '),
                    extra: (w.example || '') + (w.exampleZh ? ' / ' + w.exampleZh : '')
                });
            });
        } else if (deck === 'formulas' && aux.formulas) {
            (aux.formulas.formulas || []).forEach(function (f) {
                items.push({ key: 'formula:' + f.id, title: f.name, body: f.formula, extra: (f.applies || []).join('；') });
            });
        } else if (deck === 'virtual' && aux.virtual) {
            (aux.virtual.words || []).forEach(function (w) {
                items.push({
                    key: 'vw:' + w.word, title: '虚词「' + w.word + '」',
                    body: (w.uses || []).slice(0, 2).map(function (u) { return u.type + '：' + u.meaning; }).join('；'),
                    extra: (w.uses || [])[0] ? (w.uses[0].example + '（' + w.uses[0].source + '）') : ''
                });
            });
        } else if (deck === 'knowledge' && data) {
            topicList(data).forEach(function (x) {
                var r = x.topic.recite;
                if (!r || !r.fields || !r.fields.length) return;
                var lines = [];
                r.fields.forEach(function (path) {
                    var m = /^(\w+)\[(\d+)\]$/.exec(path);
                    if (!m) return;
                    var arr = x.topic[m[1]];
                    if (Array.isArray(arr) && arr[Number(m[2])] != null) lines.push(arr[Number(m[2])]);
                });
                if (lines.length) {
                    items.push({
                        key: 'kp:' + state.subject + ':' + x.topic.id,
                        title: x.topic.name + '（' + x.chapter.name + '）',
                        body: lines.join('\n'), extra: ''
                    });
                }
            });
        }
        return items;
    }

    function renderMask(root) {
        Promise.all([getKnowledge(state.subject), getAux()]).then(function (res) {
            var data = res[0], aux = res[1];
            var decks = [
                { key: 'knowledge', name: '知识点填空' }, { key: 'vocab', name: '英语词汇' },
                { key: 'formulas', name: '数学公式' }, { key: 'virtual', name: '文言虚词' }
            ];
            var items = deckItems(state.maskDeck, data, aux);
            var html = '<div data-style="display:flex;gap:10px;flex-wrap:wrap;align-items:center;margin-bottom:12px;">';
            html += tabBar(state.maskDeck, 'data-mask-deck', decks);
            html += '</div>';
            html += '<div data-style="display:flex;gap:8px;align-items:center;margin-bottom:12px;">'
                + '<button class="btn ' + (state.maskMode === 'blank' ? 'btn-primary' : 'btn-secondary') + '" data-mask-mode="blank">填空版</button>'
                + '<button class="btn ' + (state.maskMode === 'answer' ? 'btn-primary' : 'btn-secondary') + '" data-mask-mode="answer">答案版</button>'
                + '<button class="btn btn-secondary" data-flash-start="1">🃏 开始闪卡</button>'
                + '<span data-style="font-size:12px;color:#64748b;">共 ' + items.length + ' 条 · 到期 '
                + flashDue(items) + ' 张</span></div>';

            if (state.flashKey) {
                html += renderFlashcard(items);
            } else if (!items.length) {
                html += '<p class="hub-empty">当前学科暂无可遮罩条目：知识点填空仅生物学科已声明 recite 字段，'
                    + '可切到「生物」或改用英语词汇 / 数学公式 / 文言虚词。</p>';
            } else {
                // v1.11.3：牌组分批渲染（默认 60 条）。词汇牌组有 3500 条，
                // 一次性 innerHTML 会让 Firefox 下模式切换卡死数秒并撑爆移动端内存。
                var shown = items.slice(0, Math.max(20, state.maskLimit || 60));
                html += '<div class="hub-mask-grid" data-style="display:grid;grid-template-columns:repeat(auto-fill,minmax(260px,1fr));gap:12px;">';
                shown.forEach(function (it) {
                    html += '<div class="knowledge-card" data-style="margin:0;">';
                    html += '<div data-style="font-weight:600;margin-bottom:6px;">' + esc(it.title) + '</div>';
                    html += '<div data-style="font-size:14px;line-height:1.7;color:#334155;white-space:pre-wrap;">'
                        + esc(state.maskMode === 'blank' ? maskText(it.body) : it.body) + '</div>';
                    if (it.extra) {
                        html += '<div data-style="font-size:12px;color:#94a3b8;margin-top:6px;">'
                            + esc(state.maskMode === 'blank' ? maskText(it.extra) : it.extra) + '</div>';
                    }
                    html += '</div>';
                });
                html += '</div>';
                if (items.length > shown.length) {
                    html += '<div data-style="text-align:center;margin-top:12px;">'
                        + '<button class="btn btn-secondary" data-mask-more="1">显示更多（已显示 '
                        + shown.length + ' / ' + items.length + ' 条）</button></div>';
                }
            }
            root.innerHTML = html;
            root.querySelectorAll('[data-mask-deck]').forEach(function (b) {
                b.addEventListener('click', function () {
                    state.maskDeck = b.getAttribute('data-mask-deck');
                    state.maskLimit = 60;
                    state.flashKey = null; state.flashFlipped = false;
                    saveState(); renderTab();
                });
            });
            var more = root.querySelector('[data-mask-more]');
            if (more) more.addEventListener('click', function () {
                state.maskLimit = (state.maskLimit || 60) + 60;
                saveState(); renderTab();
            });
            root.querySelectorAll('[data-mask-mode]').forEach(function (b) {
                b.addEventListener('click', function () {
                    state.maskMode = b.getAttribute('data-mask-mode');
                    saveState(); renderTab();
                });
            });
            var start = root.querySelector('[data-flash-start]');
            if (start) start.addEventListener('click', function () {
                var next = items.filter(function (it) { return isFlashDue(it.key); })[0] || items[0];
                if (!next) { alert('当前没有可闪卡的条目'); return; }
                state.flashKey = next.key; state.flashFlipped = false;
                saveState(); renderTab();
            });
            bindFlash(root, items);
        });
    }

    function flashStore() { return storeGet(FLASH_KEY, {}); }

    function isFlashDue(key) {
        var c = flashStore()[key];
        if (!c) return true;
        return (Number(c.due) || 0) <= Date.now();
    }

    function flashDue(items) {
        return (items || []).filter(function (it) { return isFlashDue(it.key); }).length;
    }

    var REVLOG_KEY = 'fsrs.revlog';
    var REVLOG_MAX = 2000;

    /** 取卡片并统一成 FSRS 卡（旧 SM-2 卡在这里迁移，不丢历史）。 */
    function flashCardOf(key) {
        var raw = flashStore()[key];
        var now = Date.now();
        if (!raw) return fsrsCore ? fsrsCore.initCard(now) : { ease: 2.5, interval: 0, due: now, reps: 0 };
        if (fsrsCore) return fsrsCore.normalizeCard(raw, now);
        return raw;
    }

    /** 复习日志（方案 §8.2 第 3 条）：结构化追加，≥1000 条后才谈个人参数训练。 */
    function appendRevlog(key, log) {
        var list = storeGet(REVLOG_KEY, []);
        if (!Array.isArray(list)) list = [];
        var entry = { cardId: key, grade: log.grade, ts: log.ts, elapsedDays: log.elapsedDays, scheduledDays: log.scheduledDays };
        list.push(entry);
        if (list.length > REVLOG_MAX) list = list.slice(-REVLOG_MAX);
        storeSet(REVLOG_KEY, list);
        return list.length;
    }

    function revlogCount() {
        var list = storeGet(REVLOG_KEY, []);
        return Array.isArray(list) ? list.length : 0;
    }

    function renderFlashcard(items) {
        var cur = null;
        (items || []).some(function (it) { if (it.key === state.flashKey) { cur = it; return true; } return false; });
        if (!cur) cur = (items || [])[0];
        if (!cur) return '<p class="hub-empty">没有可闪卡条目。</p>';
        var flipped = !!state.flashFlipped;
        var card = flashCardOf(cur.key);
        var previews = fsrsCore ? fsrsCore.preview(card, Date.now()) : null;
        var html = '<div class="knowledge-card" data-style="max-width:620px;margin:0 auto;">';
        html += '<div data-style="font-size:12px;color:#64748b;">闪卡 · 剩余到期 ' + flashDue(items) + ' 张'
            + (fsrsCore ? ' · FSRS 日志 ' + revlogCount() + ' 条' : ' · 调度器回退 SM-2') + '</div>';
        html += '<div data-style="font-size:18px;font-weight:600;margin:10px 0;">' + esc(cur.title) + '</div>';
        html += '<div data-style="font-size:15px;line-height:1.8;color:#0f172a;white-space:pre-wrap;min-height:72px;">'
            + esc(flipped ? cur.body : maskText(cur.body)) + '</div>';
        if (flipped && cur.extra) {
            html += '<div data-style="font-size:12px;color:#64748b;margin-top:8px;white-space:pre-wrap;">' + esc(cur.extra) + '</div>';
        }
        html += '<div data-style="display:flex;gap:8px;flex-wrap:wrap;margin-top:12px;">';
        if (!flipped) html += '<button class="btn btn-primary" data-flash-flip="1">翻面看答案</button>';
        if (flipped && previews) {
            // 四档评分：答前就能看到「选这档，下次什么时候再见」（方案 §8.2 第 2 条）
            var grades = [['again', '忘了'], ['hard', '困难'], ['good', '记得'], ['easy', '轻松']];
            previews.forEach(function (p, i) {
                var g = grades[i];
                var label = g[1] + ' · ' + fsrsCore.formatInterval(p.intervalDays);
                html += '<button class="btn ' + (i === 2 ? 'btn-primary' : 'btn-secondary') + '" data-flash-grade="' + g[0]
                    + '" title="下次间隔">' + esc(label) + '</button>';
            });
        } else if (flipped) {
            html += '<button class="btn btn-primary" data-flash-grade="1">✓ 记住了</button>'
                + '<button class="btn btn-secondary" data-flash-grade="0">✗ 忘了</button>';
        }
        html += '<button class="btn btn-secondary" data-flash-exit="1">退出闪卡</button>';
        html += '</div>';
        html += '<div data-style="font-size:12px;color:#94a3b8;margin-top:8px;">四档间隔是 FSRS 模型算出的预测值，不是固定复习计划。</div>';
        html += '</div>';
        return html;
    }

    function bindFlash(root, items) {
        var flip = root.querySelector('[data-flash-flip]');
        if (flip) flip.addEventListener('click', function () { state.flashFlipped = true; saveState(); renderTab(); });
        root.querySelectorAll('[data-flash-grade]').forEach(function (b) {
            b.addEventListener('click', function () { gradeFlash(items, b.getAttribute('data-flash-grade')); });
        });
        var exit = root.querySelector('[data-flash-exit]');
        if (exit) exit.addEventListener('click', function () { state.flashKey = null; saveState(); renderTab(); });
    }

    /** 兼容旧调用：'1' → good，'0' → again，其余按 FSRS 档位名。 */
    function gradeValue(v) {
        var s = String(v == null ? '' : v);
        if (s === '1' || s === 'good') return 3;
        if (s === '0' || s === 'again') return 1;
        if (s === 'hard') return 2;
        if (s === 'easy') return 4;
        return 3;
    }

    function gradeFlash(items, grade) {
        var key = state.flashKey;
        var store = flashStore();
        var g = gradeValue(grade);
        var now = Date.now();
        if (fsrsCore) {
            var res = fsrsCore.review(store[key] || fsrsCore.initCard(now), g, now);
            store[key] = res.card;
            storeSet(FLASH_KEY, store);
            appendRevlog(key, res.log);
        } else {
            var remembered = g >= 3;
            var card = store[key] || { ease: 2.5, interval: 0, due: now, reps: 0 };
            var SR = window.HSPCBSpacedRepetition;
            if (SR && SR.schedule) card = SR.schedule(card, remembered, now);
            else {
                card.reps = remembered ? (card.reps || 0) + 1 : 0;
                card.due = now + (remembered ? 86400000 : 600000);
            }
            store[key] = card;
            storeSet(FLASH_KEY, store);
        }
        var next = items.filter(function (it) { return it.key !== key && isFlashDue(it.key); })[0]
            || items.filter(function (it) { return it.key !== key; })[0];
        state.flashKey = next ? next.key : null;
        state.flashFlipped = false;
        saveState(); renderTab();
    }

    /* ---------------- 模型卡 + 易混对照 ---------------- */

    function renderCards(root) {
        getAux().then(function (aux) {
            var cards = (aux && aux.cards && aux.cards.cards) || [];
            var groups = (aux && aux.confusions && aux.confusions.groups) || [];
            var filtered = state.cardSubject === 'all' ? cards : cards.filter(function (c) { return c.subject === state.cardSubject; });
            var html = '<div data-style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:12px;">';
            var subs = [{ key: 'all', name: '全部' }].concat(SUBJECTS);
            html += tabBar(state.cardSubject, 'data-card-subject', subs);
            html += '</div>';
            html += '<h4 data-style="margin:6px 0 8px;">题型模型卡 ×' + filtered.length + '</h4>';
            html += '<div data-style="display:grid;grid-template-columns:repeat(auto-fill,minmax(300px,1fr));gap:12px;">';
            filtered.forEach(function (c) {
                html += '<div class="knowledge-card" data-style="margin:0;">';
                html += '<div data-style="font-size:12px;color:#64748b;">' + esc(SUBJECT_ZH[c.subject] || c.subject) + ' · 模型卡</div>';
                html += '<div data-style="font-weight:600;font-size:16px;margin:4px 0 8px;">' + esc(c.modelName) + '</div>';
                html += '<div data-style="font-size:13px;color:#334155;"><b>识别特征</b><ul data-style="margin:4px 0 0;padding-left:18px;">'
                    + (c.features || []).map(function (f) { return '<li>' + esc(f) + '</li>'; }).join('') + '</ul></div>';
                html += '<button class="btn btn-secondary hub-flip" data-flip="' + esc(c.id) + '">翻面：解题套路</button>';
                html += '<div class="hub-back" data-back="' + esc(c.id) + '" hidden>';
                html += '<div data-style="font-size:13px;color:#334155;margin-top:8px;"><b>步骤</b><ol data-style="margin:4px 0 0;padding-left:18px;">'
                    + (c.steps || []).map(function (s) { return '<li>' + esc(s) + '</li>'; }).join('') + '</ol></div>';
                html += '<div data-style="font-size:13px;color:#92400e;margin-top:6px;"><b>陷阱</b><ul data-style="margin:4px 0 0;padding-left:18px;">'
                    + (c.traps || []).map(function (s) { return '<li>' + esc(s) + '</li>'; }).join('') + '</ul></div>';
                html += '<div data-style="display:flex;gap:6px;flex-wrap:wrap;margin-top:8px;">'
                    + (c.examples || []).map(function (id) { return '<button class="btn btn-secondary" data-qid="' + esc(id) + '">' + esc(id) + '</button>'; }).join('')
                    + '</div></div></div>';
            });
            html += '</div>';

            html += '<h4 data-style="margin:20px 0 8px;">易混概念对照 ×' + groups.length + '</h4>';
            var done = storeGet(CONF_KEY, {});
            groups.forEach(function (g) {
                html += '<details class="knowledge-card" data-style="margin-bottom:10px;">';
                html += '<summary data-style="cursor:pointer;font-weight:600;">'
                    + esc(g.pair[0]) + ' <span data-style="color:#94a3b8;">vs</span> ' + esc(g.pair[1])
                    + (done[g.id] ? ' <span data-style="color:#10b981;font-size:12px;">✓ 已分清</span>' : '') + '</summary>';
                html += '<table class="hub-conf-table" data-style="width:100%;border-collapse:collapse;margin-top:8px;font-size:13px;">';
                html += '<thead><tr><th data-style="text-align:left;padding:6px;border-bottom:1px solid #e2e8f0;">维度</th>'
                    + '<th data-style="text-align:left;padding:6px;border-bottom:1px solid #e2e8f0;">' + esc(g.pair[0]) + '</th>'
                    + '<th data-style="text-align:left;padding:6px;border-bottom:1px solid #e2e8f0;">' + esc(g.pair[1]) + '</th></tr></thead><tbody>';
                (g.table || []).forEach(function (r) {
                    html += '<tr><td data-style="padding:6px;border-bottom:1px dashed #e2e8f0;color:#64748b;">' + esc(r.dim) + '</td>'
                        + '<td data-style="padding:6px;border-bottom:1px dashed #e2e8f0;">' + esc(r.a) + '</td>'
                        + '<td data-style="padding:6px;border-bottom:1px dashed #e2e8f0;">' + esc(r.b) + '</td></tr>';
                });
                html += '</tbody></table>';
                html += '<div data-style="font-size:13px;color:#92400e;margin-top:6px;">💡 ' + esc(g.tip) + '</div>';
                html += '<div data-style="display:flex;gap:8px;flex-wrap:wrap;margin-top:8px;">'
                    + '<button class="btn btn-secondary" data-qid="' + esc(g.exampleQuestionId) + '">例题 ' + esc(g.exampleQuestionId) + '</button>'
                    + '<button class="btn ' + (done[g.id] ? 'btn-primary' : 'btn-secondary') + '" data-conf-done="' + esc(g.id) + '">'
                    + (done[g.id] ? '✓ 我分清过' : '标记「我分清过」') + '</button></div>';
                html += '</details>';
            });
            root.innerHTML = html;

            root.querySelectorAll('[data-card-subject]').forEach(function (b) {
                b.addEventListener('click', function () {
                    state.cardSubject = b.getAttribute('data-card-subject');
                    saveState(); renderTab();
                });
            });
            root.querySelectorAll('[data-flip]').forEach(function (b) {
                b.addEventListener('click', function () {
                    var back = root.querySelector('[data-back="' + b.getAttribute('data-flip') + '"]');
                    if (!back) return;
                    back.hidden = !back.hidden;
                    b.textContent = back.hidden ? '翻面：解题套路' : '收起';
                });
            });
            root.querySelectorAll('[data-qid]').forEach(function (b) {
                b.addEventListener('click', function () { openQuestion(b.getAttribute('data-qid')); });
            });
            root.querySelectorAll('[data-conf-done]').forEach(function (b) {
                b.addEventListener('click', function () {
                    var id = b.getAttribute('data-conf-done');
                    var map = storeGet(CONF_KEY, {});
                    map[id] = !map[id];
                    storeSet(CONF_KEY, map);
                    renderTab();
                });
            });
        });
    }

    /* ---------------- 知识图谱 ---------------- */

    function masteryMap() {
        var map = {};
        try {
            if (!window.HSPCBMastery) return map;
            var sum = HSPCBMastery.summary();
            (sum.points || []).forEach(function (p) {
                var parts = String(p.key).split('::');
                map[parts[1] || p.key] = p.score;
            });
        } catch (e) { /* ignore */ }
        return map;
    }

    function currentGraphId(view, chapterId) {
        return state.subject + ':' + view + (view === 'prereq' && chapterId ? ':' + chapterId : '');
    }

    function wireGraphDrag(root, graphId, onDoneClick) {
        var svg = root.querySelector('svg[data-graph-id]');
        if (!svg) return;
        svg.querySelectorAll('.hub-node[data-map-topic]').forEach(function (circle) {
            var startClientX = 0, startClientY = 0, startCx = 0, startCy = 0, dragging = false, moved = false;
            var topicId = circle.getAttribute('data-map-topic');
            function toSvgDelta(clientX, clientY) {
                var rect = svg.getBoundingClientRect();
                var vb = (svg.getAttribute('viewBox') || '0 0 640 440').split(/\s+/).map(Number);
                var sx = rect.width ? (vb[2] / rect.width) : 1;
                var sy = rect.height ? (vb[3] / rect.height) : 1;
                return { dx: (clientX - startClientX) * sx, dy: (clientY - startClientY) * sy, vb: vb };
            }
            circle.addEventListener('pointerdown', function (ev) {
                if (ev.button !== 0 && ev.pointerType === 'mouse') return;
                dragging = true; moved = false;
                startClientX = ev.clientX; startClientY = ev.clientY;
                startCx = Number(circle.getAttribute('cx')) || 0;
                startCy = Number(circle.getAttribute('cy')) || 0;
                if (circle.setPointerCapture && ev.pointerId != null) { try { circle.setPointerCapture(ev.pointerId); } catch (e) {} }
            });
            circle.addEventListener('pointermove', function (ev) {
                if (!dragging) return;
                if (Math.hypot(ev.clientX - startClientX, ev.clientY - startClientY) >= 4) moved = true;
                if (!moved) return;
                var d = toSvgDelta(ev.clientX, ev.clientY);
                var nx = Math.max(10, Math.min(d.vb[2] - 10, startCx + d.dx));
                var ny = Math.max(10, Math.min(d.vb[3] - 10, startCy + d.dy));
                circle.setAttribute('cx', nx.toFixed(1));
                circle.setAttribute('cy', ny.toFixed(1));
                var lbl = svg.querySelector('text[data-label-for="' + topicId + '"]');
                if (lbl) { lbl.setAttribute('x', (nx + 9).toFixed(1)); lbl.setAttribute('y', (ny + 4).toFixed(1)); }
                svg.querySelectorAll('line[data-edge-from="' + topicId + '"]').forEach(function (ln) { ln.setAttribute('x1', nx.toFixed(1)); ln.setAttribute('y1', ny.toFixed(1)); });
                svg.querySelectorAll('line[data-edge-to="' + topicId + '"]').forEach(function (ln) { ln.setAttribute('x2', nx.toFixed(1)); ln.setAttribute('y2', ny.toFixed(1)); });
            });
            function finish() {
                if (!dragging) return;
                dragging = false;
                if (moved) {
                    var nx = Number(circle.getAttribute('cx')) || 0;
                    var ny = Number(circle.getAttribute('cy')) || 0;
                    if (layoutCore && window.HSPCBStore) layoutCore.saveNodePosition(window.HSPCBStore, graphId, topicId, nx, ny, 1);
                } else if (typeof onDoneClick === 'function') {
                    onDoneClick(topicId);
                }
            }
            circle.addEventListener('pointerup', finish);
            circle.addEventListener('pointercancel', finish);
        });
    }

    function exportGraphWithLayout(data, graphId) {
        var layout = (layoutCore && window.HSPCBStore) ? layoutCore.loadLayout(window.HSPCBStore, graphId) : null;
        var exported = layoutCore ? layoutCore.attachLayoutToExport(data, layout) : data;
        var blob = new Blob([JSON.stringify(exported, null, 2)], { type: 'application/json;charset=utf-8' });
        var url = URL.createObjectURL(blob);
        var a = document.createElement('a');
        a.href = url;
        a.download = graphId.replace(/[^a-zA-Z0-9_-]/g, '_') + '.json';
        document.body.appendChild(a); a.click();
        setTimeout(function () { if (a.parentNode) a.parentNode.removeChild(a); URL.revokeObjectURL(url); }, 0);
    }

    function renderMap(root) {
        getKnowledge(state.subject).then(function (data) {
            if (!data) { root.innerHTML = '<p class="hub-empty">知识库加载失败。</p>'; return; }
            var chapters = data.chapters || [];
            var view = (state.mapView === 'prereq' && preqCore) ? 'prereq' : 'radial';
            var activeChapterId = state.mapChapter || (chapters[0] && chapters[0].id) || '';
            var graphId = currentGraphId(view, activeChapterId);
            var savedLayout = (layoutCore && window.HSPCBStore) ? layoutCore.loadLayout(window.HSPCBStore, graphId) : { nodes: {} };
            var savedNodes = (savedLayout && savedLayout.nodes) || {};
            var scores = masteryMap();
            var W = 640, H = 440, CX = 320, CY = 220;
            var innerR = 92, outerR = 168;
            var svg = '<svg data-graph-id="' + esc(graphId) + '" viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="' + esc(SUBJECT_ZH[state.subject]) + '知识图谱" data-style="width:100%;height:auto;max-height:460px;background:linear-gradient(180deg,#f8fafc,#eef6ff);border-radius:12px;">';
            svg += '<line x1="' + CX + '" y1="' + CY + '" x2="' + CX + '" y2="' + CY + '" stroke="none"></line>';
            var n = chapters.length || 1;
            chapters.forEach(function (ch, i) {
                var ang = (-Math.PI / 2) + (i * 2 * Math.PI / n);
                var cx = CX + Math.cos(ang) * innerR;
                var cy = CY + Math.sin(ang) * innerR;
                svg += '<line x1="' + CX + '" y1="' + CY + '" x2="' + cx.toFixed(1) + '" y2="' + cy.toFixed(1) + '" stroke="#cbd5e1" stroke-width="1"></line>';
                svg += '<circle cx="' + cx.toFixed(1) + '" cy="' + cy.toFixed(1) + '" r="13" fill="#e0f2fe" stroke="#7dd3fc"></circle>';
                var lx = CX + Math.cos(ang) * (innerR + 26);
                var ly = CY + Math.sin(ang) * (innerR + 26);
                svg += '<text x="' + lx.toFixed(1) + '" y="' + ly.toFixed(1) + '" text-anchor="middle" font-size="10" fill="#475569">' + esc(ch.name) + '</text>';
                var topics = ch.topics || [];
                topics.forEach(function (t, j) {
                    var spread = Math.min(0.42, 1.5 / Math.max(1, topics.length));
                    var ta = ang + (j - (topics.length - 1) / 2) * spread;
                    var ov = savedNodes[t.id];
                    var tx = (ov && isFinite(ov.x)) ? ov.x : (CX + Math.cos(ta) * outerR);
                    var ty = (ov && isFinite(ov.y)) ? ov.y : (CY + Math.sin(ta) * outerR);
                    var sc = scores[t.name];
                    var color = (sc > 0 && sc < 0.4) ? '#ef4444' : (sc >= 0.6 ? '#10b981' : '#2d5a63');
                    svg += '<line data-edge-to="' + esc(t.id) + '" x1="' + cx.toFixed(1) + '" y1="' + cy.toFixed(1) + '" x2="' + tx.toFixed(1) + '" y2="' + ty.toFixed(1) + '" stroke="#e2e8f0" stroke-width="0.8"></line>';
                    svg += '<circle class="hub-node" data-map-topic="' + esc(t.id) + '" cx="' + tx.toFixed(1) + '" cy="' + ty.toFixed(1) + '" r="4" fill="' + color + '" data-style="cursor:grab;"><title>' + esc(t.name) + (sc ? '（掌握度 ' + Math.round(sc * 100) + '%）' : '') + ' · 拖拽可保存位置</title></circle>';
                });
            });
            svg += '<circle cx="' + CX + '" cy="' + CY + '" r="28" fill="#2d5a63"></circle>';
            svg += '<text x="' + CX + '" y="' + (CY + 4) + '" text-anchor="middle" font-size="13" fill="#fff">' + esc(SUBJECT_ZH[state.subject]) + '</text>';
            svg += '</svg>';

            var html = tabBar(state.subject, 'data-map-subject', SUBJECTS.map(function (s) { return { key: s.key, name: s.zh }; }));
            html += '<div data-style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin:8px 0;">'
                + '<button class="btn ' + (view === 'radial' ? 'btn-primary' : 'btn-secondary') + '" data-map-view="radial">目录视图</button>'
                + '<button class="btn ' + (view === 'prereq' ? 'btn-primary' : 'btn-secondary') + '" data-map-view="prereq">先修视图</button>'
                + '<button class="btn btn-secondary" data-map-reset-layout="1">重置布局</button>'
                + '<button class="btn btn-secondary" data-map-export-graph="1">导出图谱 JSON</button>'
                + '<span data-style="font-size:12px;color:#64748b;">先修视图：实线 = 硬先修 · 虚线 = 软先修 · 拖拽节点自动保存布局</span></div>';
            if (view === 'prereq' && preqCore) {
                html += prereqViewHtml(data, savedNodes, graphId);
            } else {
                html += svg;
                if (!preqCore) html += '<p data-style="font-size:12px;color:#94a3b8;margin-top:6px;">先修图模块未就绪，暂只显示目录视图。</p>';
                html += '<div data-style="font-size:12px;color:#64748b;margin:8px 0 4px;">'
                    + '● 薄弱(<40%) <span data-style="color:#ef4444;">红</span> · ● 已掌握(≥60%) <span data-style="color:#10b981;">绿</span> · ● 未练/一般 <span data-style="color:#2d5a63;">蓝</span>'
                    + ' · 点击节点打开讲义</div>';
            }
            root.innerHTML = html;
            root.querySelectorAll('[data-map-subject]').forEach(function (b) {
                b.addEventListener('click', function () {
                    state.subject = b.getAttribute('data-map-subject');
                    state.topicId = null; state.chapterId = null;
                    saveState(); renderTab();
                });
            });
            root.querySelectorAll('[data-map-view]').forEach(function (b) {
                b.addEventListener('click', function () {
                    state.mapView = b.getAttribute('data-map-view');
                    saveState(); renderTab();
                });
            });
            root.querySelectorAll('[data-map-chapter]').forEach(function (b) {
                b.addEventListener('click', function () {
                    state.mapChapter = b.getAttribute('data-map-chapter');
                    saveState(); renderTab();
                });
            });
            var resetBtn = root.querySelector('[data-map-reset-layout]');
            if (resetBtn) resetBtn.addEventListener('click', function () { if (layoutCore && window.HSPCBStore) layoutCore.resetLayout(window.HSPCBStore, graphId); renderTab(); });
            var exportBtn = root.querySelector('[data-map-export-graph]');
            if (exportBtn) exportBtn.addEventListener('click', function () { exportGraphWithLayout(data, graphId); });
            wireGraphDrag(root, graphId, function (id) {
                state.tab = 'tree';
                state.topicId = id;
                state.chapterId = null;
                saveState(); renderTab();
            });
        });
    }

    /* ---------------- 先修视图（v1.13 S1，方案 §6.3） ---------------- */

    function nameOf(data, id) {
        var out = '';
        ((data && data.chapters) || []).some(function (ch) {
            return (ch.topics || []).some(function (t) { if (t.id === id) { out = t.name; return true; } return false; });
        });
        return out || id;
    }

    /** 当前章 + 其跨章先修，按先修层横向排布；hard 实线、soft 虚线，薄弱节点红标。 */
    function prereqViewHtml(data, savedNodes, graphId) {
        var idx = preqCore.buildIndex(data);
        var chapters = data.chapters || [];
        var chapterId = state.mapChapter;
        var chapter = null;
        chapters.some(function (c) { if (c.id === chapterId) { chapter = c; return true; } return false; });
        if (!chapter) chapter = chapters[0];
        if (!chapter) return '<p class="hub-empty">该学科还没有章节数据。</p>';

        var own = (chapter.topics || []).map(function (t) { return t.id; });
        var ownSet = new Set(own);
        var ext = [];
        own.forEach(function (id) {
            (idx.parents.get(id) || []).forEach(function (e) {
                if (!ownSet.has(e.id) && ext.indexOf(e.id) === -1) ext.push(e.id);
            });
        });
        var nodes = ext.concat(own);
        var nodeSet = new Set(nodes);

        var layer = new Map();
        nodes.forEach(function (id) { layer.set(id, 0); });
        preqCore.topoOrder(idx).forEach(function (id) {
            if (!nodeSet.has(id)) return;
            var max = -1;
            (idx.parents.get(id) || []).forEach(function (e) {
                if (nodeSet.has(e.id)) max = Math.max(max, layer.get(e.id));
            });
            layer.set(id, max + 1);
        });

        var byLayer = new Map();
        nodes.forEach(function (id) {
            var l = layer.get(id) || 0;
            if (!byLayer.has(l)) byLayer.set(l, []);
            byLayer.get(l).push(id);
        });
        byLayer.forEach(function (list) { list.sort(function (a, b) { return (idx.rank.get(a) || 0) - (idx.rank.get(b) || 0); }); });

        var COL_W = 168, ROW_H = 44, PAD = 26;
        var maxLayer = 0;
        var maxCount = 1;
        byLayer.forEach(function (list, l) { if (l > maxLayer) maxLayer = l; if (list.length > maxCount) maxCount = list.length; });
        var W = PAD * 2 + (maxLayer + 1) * COL_W;
        var H = PAD * 2 + maxCount * ROW_H;
        var overrides = savedNodes || {};
        var pos = new Map();
        byLayer.forEach(function (list, l) {
            list.forEach(function (id, i) {
                var ov = overrides[id];
                var px = (ov && isFinite(ov.x)) ? ov.x : (PAD + l * COL_W + 26);
                var py = (ov && isFinite(ov.y)) ? ov.y : (PAD + 18 + i * ROW_H);
                pos.set(id, { x: px, y: py });
            });
        });

        var scores = masteryMap();
        var gid = graphId || currentGraphId('prereq', chapter.id);
        var svg = '<svg data-graph-id="' + esc(gid) + '" viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="' + esc(SUBJECT_ZH[state.subject] + chapter.name + '先修图') + '" data-style="width:100%;height:auto;max-height:520px;background:linear-gradient(90deg,#f8fafc,#eef6ff);border-radius:12px;">';
        nodes.forEach(function (id) {
            var to = pos.get(id);
            (idx.parents.get(id) || []).forEach(function (e) {
                if (!nodeSet.has(e.id)) return;
                var from = pos.get(e.id);
                if (!from || !to) return;
                svg += '<line data-edge-from="' + esc(e.id) + '" data-edge-to="' + esc(id) + '" x1="' + from.x.toFixed(1) + '" y1="' + from.y.toFixed(1) + '" x2="' + to.x.toFixed(1) + '" y2="' + to.y.toFixed(1)
                    + '" stroke="' + (e.strength === 'hard' ? '#94a3b8' : '#cbd5e1') + '" stroke-width="' + (e.strength === 'hard' ? 1.4 : 1)
                    + '"' + (e.strength === 'hard' ? '' : ' stroke-dasharray="4 3"') + '></line>';
            });
        });
        nodes.forEach(function (id) {
            var p = pos.get(id);
            var sc = scores[nameOf(data, id)];
            var color = (sc > 0 && sc < 0.4) ? '#ef4444' : (sc >= 0.6 ? '#10b981' : '#2d5a63');
            var nm = nameOf(data, id);
            var short = nm.length > 7 ? nm.slice(0, 7) + '…' : nm;
            svg += '<circle class="hub-node" data-map-topic="' + esc(id) + '" cx="' + p.x.toFixed(1) + '" cy="' + p.y.toFixed(1)
                + '" r="5" fill="' + color + '" data-style="cursor:grab;"><title>' + esc(nm) + (sc ? '（掌握度 ' + Math.round(sc * 100) + '%）' : '（未练）') + ' · 拖拽可保存位置</title></circle>';
            svg += '<text data-label-for="' + esc(id) + '" x="' + (p.x + 9).toFixed(1) + '" y="' + (p.y + 4).toFixed(1) + '" font-size="10" fill="#334155">' + esc(short) + '</text>';
        });
        svg += '</svg>';

        var stat = preqCore.coverageStats(idx);
        var html = '<div data-style="display:flex;gap:6px;flex-wrap:wrap;margin:4px 0 10px;">';
        chapters.forEach(function (c) {
            html += '<button class="btn ' + (c.id === chapter.id ? 'btn-primary' : 'btn-secondary') + '" data-map-chapter="' + esc(c.id) + '">'
                + esc(c.name) + '</button>';
        });
        html += '</div>';
        html += svg;
        html += '<div data-style="font-size:12px;color:#64748b;margin-top:8px;">《' + esc(chapter.name) + '》' + own.length + ' 个专题'
            + (ext.length ? '，含 ' + ext.length + ' 个跨章先修' : '')
            + ' · 全科覆盖率 ' + Math.round(stat.coverage * 100) + '%（hard ' + stat.hard + ' / soft ' + stat.soft + '）'
            + ' · ● 薄弱(<40%) 红 / ● 已掌握(≥60%) 绿 / ● 未练 蓝</div>';
        html += '<div data-style="font-size:12px;color:#94a3b8;margin-top:4px;">先修关系来自人工标注（source=teacher），只作学习顺序线索。</div>';
        return html;
    }

    /* ---------------- 诊断（v1.13 S2：两题规则，方案 §7.1/§7.4/§17） ---------------- */

    var DIAG_KEY = 'content.diagnosisTasks';

    function subjectBank(subject) {
        if (bankCache[subject]) return Promise.resolve(bankCache[subject]);
        return fetch('data/exam/' + subject + '.json')
            .then(function (r) { return r.json(); })
            .then(function (b) { bankCache[subject] = b.questions || []; return bankCache[subject]; })
            .catch(function () { return []; });
    }

    /** 专题 → 可自动判分的题（按 knowledgePoints 与专题名双向包含匹配，≥2 字才算命中）。 */
    function mapQuestions(qs, data, ids) {
        var names = {};
        ids.forEach(function (id) { names[id] = nameOf(data, id); });
        var map = {};
        ids.forEach(function (id) { map[id] = []; });
        (qs || []).forEach(function (q) {
            if (!judgeCore || !judgeCore.isAutoGradable(q)) return;
            var kps = Array.isArray(q.knowledgePoints) ? q.knowledgePoints : [];
            ids.forEach(function (id) {
                var n = names[id];
                if (!n || n.length < 2) return;
                var hit = kps.some(function (k) {
                    var s = String(k == null ? '' : k).trim();
                    if (s.length < 2) return false;
                    return s.indexOf(n) !== -1 || n.indexOf(s) !== -1;
                });
                if (hit) map[id].push(q);
            });
        });
        return map;
    }

    function startDiagnosis(data, chapterId) {
        var chapter = null;
        (data.chapters || []).some(function (c) { if (c.id === chapterId) { chapter = c; return true; } return false; });
        if (!chapter) return;
        var ids = (chapter.topics || []).map(function (t) { return t.id; });
        var idx = preqCore ? preqCore.buildIndex(data) : null;
        var order = idx ? preqCore.topoOrder(idx).filter(function (id) { return ids.indexOf(id) !== -1; }) : ids.slice();
        var st = diagCore.initState();
        var budget = diagCore.budgetFor('chapter', ids.length);
        diagCore.setBudget(st, budget);
        diag = {
            subject: state.subject,
            chapterId: chapter.id,
            order: order,
            state: st,
            idx: idx,
            log: [],
            asked: new Set(),
            qmap: {},
            current: null,
            picked: [],
            feedback: null,
            skipped: [],
            done: false,
            budget: budget,
            total: ids.length
        };
        subjectBank(state.subject).then(function (qs) {
            if (!diag) return;
            diag.qmap = mapQuestions(qs, data, order);
            diagAdvance();
            renderTab();
        });
    }

    function diagAdvance() {
        if (!diag) return;
        var guard = 0;
        while (diag.index < diag.order.length && guard < 600) {
            guard += 1;
            var tid = diag.order[diag.index];
            var qs = (diag.qmap[tid] || []).filter(function (q) { return !diag.asked.has(q.id); });
            if (!qs.length) {
                if (diag.skipped.indexOf(tid) === -1) diag.skipped.push(tid);
                diag.index += 1;
                continue;
            }
            if (!diagCore.canAsk(diag.state)) { diag.done = true; return; }
            var nq = diagCore.nextQuestion(diag.state, tid);
            if (!nq) { diag.index += 1; continue; }
            diag.asked.add(qs[0].id);
            diag.current = { topicId: tid, q: qs[0] };
            return;
        }
        diag.done = true;
    }

    function diagAnswer(correct, expected) {
        var cur = diag && diag.current;
        if (!cur) return;
        var res = diagCore.applyAnswer(diag.state, cur.topicId, correct);
        diag.log.push({ topicId: cur.topicId, qid: cur.q.id, correct: correct });
        diag.feedback = { correct: correct, expected: expected, topic: nameOfCache(cur.topicId) };
        diag.current = null;
        diag.picked = [];
        if (res.decided) diag.index += 1;
        diagAdvance();
        saveState();
        renderTab();
    }

    var diagNames = {};
    function nameOfCache(id) { return diagNames[id] || id; }

    function renderDiagnose(root) {
        getKnowledge(state.subject).then(function (data) {
            if (!data) { root.innerHTML = '<p class="hub-empty">知识库加载失败。</p>'; return; }
            if (diag && diag.subject !== state.subject) diag = null;
            var chapters = data.chapters || [];
            if (!chapters.length) { root.innerHTML = '<p class="hub-empty">该学科还没有章节数据。</p>'; return; }
            diagNames = {};
            chapters.forEach(function (ch) { (ch.topics || []).forEach(function (t) { diagNames[t.id] = t.name; }); });

            var html = '';
            html += '<div data-style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:10px;">'
                + tabBar(state.subject, 'data-diag-subject', SUBJECTS.map(function (s) { return { key: s.key, name: s.zh }; })) + '</div>';

            if (!diag) {
                var chapterId = state.mapChapter;
                var chosen = null;
                chapters.some(function (c) { if (c.id === chapterId) { chosen = c; return true; } return false; });
                if (!chosen) chosen = chapters[0];
                var budget = diagCore.budgetFor('chapter', (chosen.topics || []).length);
                html += '<div class="knowledge-card" data-style="max-width:760px;">';
                html += '<div data-style="font-size:16px;font-weight:600;margin-bottom:6px;">两题诊断：先问一道，答错再问一道</div>';
                html += '<div data-style="font-size:13px;color:#475569;line-height:1.8;">'
                    + '规则：每个专题最多 2 题；首题答对 → 记为已掌握（可跳过它的先修）；首题答错 → 再问一道，'
                    + '二答对记为「不稳」（不进回溯），二答错记为「薄弱」，沿硬先修回溯出该补的点。<br>'
                    + '本轮预算最多 ' + budget + ' 题（整章 ' + (chosen.topics || []).length + ' 个专题 × 2，上限 60）。</div>';
                html += '<div data-style="display:flex;gap:6px;flex-wrap:wrap;margin:10px 0;">';
                chapters.forEach(function (c) {
                    html += '<button class="btn ' + (c.id === chosen.id ? 'btn-primary' : 'btn-secondary') + '" data-diag-chapter="' + esc(c.id) + '">'
                        + esc(c.name) + '（' + (c.topics || []).length + '）</button>';
                });
                html += '</div>';
                html += '<button class="btn btn-primary" data-diag-start="1"' + (judgeCore ? '' : ' disabled') + '>开始诊断</button>';
                if (!judgeCore) html += '<span data-style="font-size:12px;color:#94a3b8;margin-left:8px;">判题模块加载中…</span>';
                html += '<div data-style="font-size:12px;color:#94a3b8;margin-top:10px;">诊断结果只依据你的作答序列；数字、分数、多答案做了规范化比较，判错可手动更正。诊断是线索，不是结论。</div>';
                html += '</div>';
            } else if (!diag.done) {
                html += diagQuestionHtml();
            } else {
                html += diagResultHtml(data);
            }
            root.innerHTML = html;

            root.querySelectorAll('[data-diag-subject]').forEach(function (b) {
                b.addEventListener('click', function () {
                    state.subject = b.getAttribute('data-diag-subject');
                    state.mapChapter = null;
                    diag = null;
                    saveState(); renderTab();
                });
            });
            root.querySelectorAll('[data-diag-chapter]').forEach(function (b) {
                b.addEventListener('click', function () {
                    state.mapChapter = b.getAttribute('data-diag-chapter');
                    saveState(); renderTab();
                });
            });
            var start = root.querySelector('[data-diag-start]');
            if (start) start.addEventListener('click', function () {
                var cid = state.mapChapter;
                var c0 = null;
                chapters.some(function (c) { if (c.id === cid) { c0 = c; return true; } return false; });
                startDiagnosis(data, (c0 || chapters[0]).id);
                renderTab();
            });
            bindDiagnose(root);
        });
    }

    function diagQuestionHtml() {
        var cur = diag.current;
        if (!cur) return '<p class="hub-empty">正在选题…</p>';
        var q = cur.q;
        var kind = judgeCore.classifyQuestion(q);
        var answered = diag.log.length;
        var html = '<div class="knowledge-card" data-style="max-width:760px;">';
        html += '<div data-style="font-size:12px;color:#64748b;">诊断中 · 已答 ' + answered + ' / 预算 ' + diag.budget
            + ' · 目标专题「' + esc(diagNames[cur.topicId] || cur.topicId) + '」</div>';
        if (diag.feedback) {
            html += '<div data-style="font-size:13px;margin-top:6px;color:' + (diag.feedback.correct ? '#047857' : '#b91c1c') + ';">'
                + '上一题（' + esc(diag.feedback.topic) + '）：' + (diag.feedback.correct ? '答对' : '答错')
                + (diag.feedback.expected ? ' · 正确答案：' + esc(String(diag.feedback.expected)) : '') + '</div>';
        }
        html += '<div data-style="font-size:15px;line-height:1.85;margin:10px 0;white-space:pre-wrap;">' + esc(q.question || '') + '</div>';
        if (Array.isArray(q.options) && q.options.length >= 2) {
            if (kind === 'multiple_choice') {
                q.options.forEach(function (o, i) {
                    var letter = String.fromCharCode(65 + i);
                    var picked = diag.picked.indexOf(letter) !== -1;
                    html += '<button class="btn ' + (picked ? 'btn-primary' : 'btn-secondary') + '" data-diag-opt="' + letter + '" data-style="display:block;text-align:left;margin:6px 0;width:100%;">'
                        + letter + '. ' + esc(o) + '</button>';
                });
                html += '<button class="btn btn-primary" data-diag-submit="1" data-style="margin-top:8px;">提交多选（已选 ' + diag.picked.length + ' 项）</button>';
            } else {
                q.options.forEach(function (o, i) {
                    var letter = String.fromCharCode(65 + i);
                    html += '<button class="btn btn-secondary" data-diag-opt="' + letter + '" data-style="display:block;text-align:left;margin:6px 0;width:100%;">'
                        + letter + '. ' + esc(o) + '</button>';
                });
            }
        } else if (kind === 'true_false') {
            html += '<button class="btn btn-secondary" data-diag-bool="1" data-style="margin-right:8px;">正确</button>'
                + '<button class="btn btn-secondary" data-diag-bool="0">错误</button>';
        } else {
            html += '<input class="hub-note-input" data-diag-input="1" placeholder="填答案（数字/分数/短语）" data-style="width:100%;margin:6px 0;">'
                + '<button class="btn btn-primary" data-diag-submit="1" data-style="margin-top:6px;">提交</button>';
        }
        html += '<div data-style="margin-top:12px;display:flex;gap:8px;flex-wrap:wrap;">'
            + '<button class="btn btn-secondary" data-diag-stop="1">结束并看结果</button>'
            + '<button class="btn btn-secondary" data-diag-reset="1">重新开始</button></div>';
        html += '<div data-style="font-size:12px;color:#94a3b8;margin-top:8px;">判题只信确定性：选择题比对字母，填空题做规范化（全半角/LaTeX 分数/空白）后精确匹配；主观题不进诊断。</div>';
        html += '</div>';
        return html;
    }

    function diagSubmit(response) {
        var q = diag.current && diag.current.q;
        if (!q) return;
        var res = judgeCore.judgeQuestion(q, response);
        var expected = res.expected;
        var correct = res.correct;
        diagAnswer(correct, expected);
    }

    function bindDiagnose(root) {
        if (!judgeCore) return;
        root.querySelectorAll('[data-diag-opt]').forEach(function (b) {
            b.addEventListener('click', function () {
                var letter = b.getAttribute('data-diag-opt');
                var kind = judgeCore.classifyQuestion(diag.current.q);
                if (kind === 'multiple_choice') {
                    var at = diag.picked.indexOf(letter);
                    if (at === -1) diag.picked.push(letter); else diag.picked.splice(at, 1);
                    renderTab();
                    return;
                }
                diagSubmit(letter);
            });
        });
        root.querySelectorAll('[data-diag-bool]').forEach(function (b) {
            b.addEventListener('click', function () { diagSubmit(b.getAttribute('data-diag-bool') === '1'); });
        });
        root.querySelectorAll('[data-diag-submit]').forEach(function (b) {
            b.addEventListener('click', function () {
                var kind = judgeCore.classifyQuestion(diag.current.q);
                if (kind === 'multiple_choice') {
                    if (!diag.picked.length) { alert('请先选择至少一个选项'); return; }
                    diagSubmit(diag.picked.slice());
                    return;
                }
                var input = root.querySelector('[data-diag-input]');
                diagSubmit(input ? input.value : '');
            });
        });
        var stop = root.querySelector('[data-diag-stop]');
        if (stop) stop.addEventListener('click', function () { if (diag) { diag.done = true; diag.current = null; renderTab(); } });
        root.querySelectorAll('[data-diag-reset]').forEach(function (b) {
            b.addEventListener('click', function () { diag = null; renderTab(); });
        });
        root.querySelectorAll('[data-diag-task]').forEach(function (b) {
            b.addEventListener('click', function () {
                var id = b.getAttribute('data-diag-task');
                var tasks = storeGet(DIAG_KEY, []);
                if (!Array.isArray(tasks)) tasks = [];
                tasks.forEach(function (t) { if (t.id === id) t.done = !t.done; });
                storeSet(DIAG_KEY, tasks);
                renderTab();
            });
        });
        var add = root.querySelector('[data-diag-addtask]');
        if (add) add.addEventListener('click', function () { addDiagnosisTasks(); renderTab(); });
    }

    function diagColumn(title, ids, color) {
        var html = '<div class="knowledge-card" data-style="margin:0;">';
        html += '<div data-style="font-size:13px;font-weight:600;color:' + color + ';">' + title + ' × ' + ids.length + '</div>';
        html += '<ul data-style="margin:6px 0 0;padding-left:18px;font-size:13px;line-height:1.7;">';
        ids.slice(0, 24).forEach(function (id) {
            html += '<li>' + esc(diagNames[id] || id) + '</li>';
        });
        if (ids.length > 24) html += '<li data-style="color:#94a3b8;">… 还有 ' + (ids.length - 24) + ' 个</li>';
        if (!ids.length) html += '<li data-style="color:#94a3b8;list-style:none;">（无）</li>';
        html += '</ul></div>';
        return html;
    }

    function addDiagnosisTasks() {
        if (!diag) return;
        var sum = diagCore.summarize(diag.state, diag.order);
        var path = diag.idx ? diagCore.planPath(diag.state, diag.idx, sum.weak.concat(sum.shaky)) : [];
        var source = path.length ? path : sum.weak.concat(sum.shaky);
        var tasks = [];
        source.slice(0, 3).forEach(function (id) {
            tasks.push({ id: id, name: diagNames[id] || id, done: false, at: new Date().toISOString() });
        });
        storeSet(DIAG_KEY, tasks);
    }

    function diagResultHtml(data) {
        var sum = diagCore.summarize(diag.state, diag.order);
        var path = diag.idx ? diagCore.planPath(diag.state, diag.idx, sum.weak.concat(sum.shaky)) : [];
        var tasks = storeGet(DIAG_KEY, []);
        if (!Array.isArray(tasks)) tasks = [];
        var html = '<div class="knowledge-card" data-style="max-width:860px;">';
        html += '<div data-style="font-size:16px;font-weight:600;">诊断结果 · ' + esc(SUBJECT_ZH[state.subject] || '') + '</div>';
        html += '<div data-style="font-size:12px;color:#64748b;margin-top:4px;">已答 ' + diag.log.length + ' 题'
            + '（预算 ' + diag.budget + '）· 专题 ' + diag.total + ' 个'
            + (diag.log.length ? ' · 答对 ' + diag.log.filter(function (x) { return x.correct; }).length + ' 题' : '')
            + '</div>';
        html += '<div data-style="display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:10px;margin:12px 0;">'
            + diagColumn('薄弱', sum.weak, '#b91c1c')
            + diagColumn('不稳', sum.shaky, '#b45309')
            + diagColumn('未测', sum.unknown, '#475569')
            + diagColumn('已掌握', sum.mastered, '#047857')
            + '</div>';

        if (path.length) {
            html += '<div data-style="font-size:13px;font-weight:600;margin-top:10px;">建议路径（先修在前，已掌握的可跳过）</div>';
            html += '<ol data-style="margin:6px 0 0;padding-left:20px;font-size:13px;line-height:1.8;">';
            path.slice(0, 12).forEach(function (id) {
                var node = diag.idx ? preqCore.describeNode(diag.idx, id) : null;
                var why = node && node.prerequisites.length ? node.prerequisites[0].reason : '';
                html += '<li>' + esc(diagNames[id] || id)
                    + (why ? ' <span data-style="color:#94a3b8;font-size:12px;">（' + esc(why) + '）</span>' : '') + '</li>';
            });
            if (path.length > 12) html += '<li data-style="color:#94a3b8;">… 还有 ' + (path.length - 12) + ' 个</li>';
            html += '</ol>';
            html += '<button class="btn btn-primary" data-diag-addtask="1" data-style="margin-top:8px;">把前 3 项加入今日待办</button>';
        }

        if (tasks.length) {
            html += '<div data-style="margin-top:14px;font-size:13px;font-weight:600;">今日待办（点一下打勾）</div>';
            html += '<ul data-style="margin:6px 0 0;padding-left:0;list-style:none;font-size:13px;line-height:1.9;">';
            tasks.forEach(function (t) {
                html += '<li><button class="btn ' + (t.done ? 'btn-primary' : 'btn-secondary') + '" data-diag-task="' + esc(t.id) + '">'
                    + (t.done ? '✓ ' : '○ ') + esc(t.name) + '</button></li>';
            });
            html += '</ul>';
        }

        var weakest = sum.weak.concat(sum.shaky)[0];
        if (weakest && diag.idx) {
            var back = diagCore.backtrack(diag.state, weakest, diag.idx, 3);
            if (back.length) {
                html += '<div data-style="font-size:12px;color:#92400e;margin-top:10px;">先补提示：' + esc(diagNames[weakest] || weakest)
                    + ' 薄弱，建议先看 → ' + back.map(function (id) { return '<button class="btn btn-secondary" data-qid-jump="' + esc(id) + '">' + esc(diagNames[id] || id) + '</button>'; }).join(' ') + '</div>';
            }
        }

        html += '<div data-style="margin-top:12px;display:flex;gap:8px;flex-wrap:wrap;">'
            + '<button class="btn btn-secondary" data-diag-reset="1">换一章再测</button></div>';
        html += '<div data-style="font-size:12px;color:#94a3b8;margin-top:10px;">诊断是线索，不是结论：判题是近似判断，答错一道不代表不会；'
            + '未测专题保持「未测」，不当作不会。结果只依赖作答序列，同样作答得到同样路径。</div>';
        html += '</div>';
        return html;
    }

    /* ---------------- 打印 ---------------- */

    function renderPrint(root) {
        root.innerHTML = '<div data-style="display:flex;gap:10px;flex-wrap:wrap;">'
            + '<button class="btn btn-primary" data-print="notebook">🖨 打印错题本</button>'
            + '<button class="btn btn-secondary" data-print="paper">🖨 打印组卷（当前学科 20 题）</button>'
            + '</div>'
            + '<p data-style="color:#64748b;font-size:13px;margin-top:12px;">打印样式为 A4 分页：错题本按「题目 / 我的答案 / 正确答案 / 解析」排列；'
            + '组卷题目与答案分页，适合直接下发。</p>';
        root.querySelector('[data-print="notebook"]').addEventListener('click', function () { printNotebook(); });
        root.querySelector('[data-print="paper"]').addEventListener('click', function () { printPaper(state.subject); });
    }

    function printNotebook() {
        var raw = null;
        try { raw = (window.HSPCBStore && HSPCBStore.get('hspcb_error_notebook')) || null; } catch (e) { raw = null; }
        var data = null;
        try { data = raw ? JSON.parse(raw) : null; } catch (e) { data = null; }
        var errs = (data && data.errors) || [];
        if (!errs.length) { alert('错题本暂无内容，先去题库练习并加入错题本吧'); return; }
        var html = '<h1>错题本</h1><p class="pn-meta">共 ' + errs.length + ' 题 · 导出时间 ' + esc(new Date().toLocaleString()) + '</p>';
        errs.forEach(function (e, i) {
            html += '<div class="pn-item">';
            html += '<h2>' + (i + 1) + '. ' + esc(e.question || '') + '</h2>';
            html += '<p class="pn-meta">学科：' + esc(SUBJECT_ZH[e.subject] || e.subject || '') + ' · 难度：' + esc(e.difficulty || '') + '</p>';
            html += '<p>我的答案：' + esc(e.userAnswer || '（未作答）') + '</p>';
            html += '<p>正确答案：' + esc(e.correctAnswer || '') + '</p>';
            if (e.explanation) html += '<p class="pn-analysis">解析：' + esc(e.explanation) + '</p>';
            html += '</div>';
        });
        openPrint('错题本', html, 'css/print-notebook.css');
    }

    function printPaper(subject) {
        fetch('data/exam/' + subject + '.json').then(function (r) { return r.json(); }).then(function (bank) {
            var qs = (bank.questions || []).slice(0, 20);
            if (!qs.length) { alert('该学科题库为空'); return; }
            var html = '<h1>' + esc(SUBJECT_ZH[subject]) + '练习卷</h1><p class="pn-meta">共 ' + qs.length + ' 题 · 满分 100 分 · 建议用时 45 分钟</p>';
            qs.forEach(function (q, i) {
                html += '<div class="pn-item"><h2>' + (i + 1) + '. ' + esc(q.question || '') + '</h2>';
                (q.options || []).forEach(function (o, oi) {
                    html += '<p class="pn-option">' + String.fromCharCode(65 + oi) + '. ' + esc(o) + '</p>';
                });
                html += '</div>';
            });
            html += '<div class="pn-answer-page"><h1>参考答案</h1>';
            qs.forEach(function (q, i) {
                html += '<p>' + (i + 1) + '. ' + esc(q.answer || '') + (q.analysis ? ' —— ' + esc(q.analysis) : '') + '</p>';
            });
            html += '</div>';
            openPrint(SUBJECT_ZH[subject] + '练习卷', html, 'css/print-exam-paper.css');
        }).catch(function () { alert('题库加载失败，请确认用本地服务器打开'); });
    }

    /* ---------------- 专题库（语文专题 / 高分句型 / 听力场景 / 化学方程式） ---------------- */

    function libEmpty(name) { return '<p class="hub-empty">' + esc(name) + '数据未加载，请确认用本地服务器打开。</p>'; }

    function libBind(root) {
        root.querySelectorAll('[data-lib-tab]').forEach(function (b) {
            b.addEventListener('click', function () {
                state.libraryTab = b.getAttribute('data-lib-tab');
                saveState(); renderTab();
            });
        });
    }

    function renderChineseTopics(aux) {
        var data = aux && aux.chineseTopics;
        if (!data) return libEmpty('语文专题');
        var html = '';
        (data.sections || []).forEach(function (sec) {
            html += '<h4 data-style="margin:16px 0 6px;">' + esc(sec.name) + ' ×' + ((sec.items || []).length) + '</h4>';
            if (sec.intro) html += '<p data-style="font-size:13px;color:#64748b;margin:0 0 8px;">' + esc(sec.intro) + '</p>';
            html += '<div data-style="display:grid;grid-template-columns:repeat(auto-fill,minmax(300px,1fr));gap:10px;">';
            (sec.items || []).forEach(function (it) {
                if (it.word) {
                    html += '<div class="knowledge-card" data-style="margin:0;">';
                    html += '<div data-style="font-weight:600;font-size:16px;">' + esc(it.word) + '</div>';
                    (it.meanings || []).forEach(function (m) {
                        html += '<div data-style="font-size:13px;margin-top:6px;color:#334155;"><b>' + esc(m.zh) + '</b>';
                        if (m.example) html += '<div data-style="color:#64748b;">例：' + esc(m.example) + (m.source ? '（' + esc(m.source) + '）' : '') + '</div>';
                        html += '</div>';
                    });
                    html += '</div>';
                } else {
                    html += '<details class="knowledge-card" data-style="margin:0;">';
                    html += '<summary data-style="cursor:pointer;font-weight:600;">' + esc(it.title) + '</summary>';
                    if (it.meaning) html += '<div data-style="font-size:13px;margin-top:6px;"><b>释义</b> ' + esc(it.meaning) + '</div>';
                    if (it.prompt) html += '<div data-style="font-size:13px;margin-top:6px;"><b>题干</b> ' + esc(it.prompt) + '</div>';
                    if (it.wrong) html += '<div data-style="font-size:13px;margin-top:6px;color:#b91c1c;"><b>误用</b> ' + esc(it.wrong) + '</div>';
                    if (it.right) html += '<div data-style="font-size:13px;margin-top:6px;color:#047857;"><b>正确</b> ' + esc(it.right) + '</div>';
                    if (it.answer) html += '<div data-style="font-size:13px;margin-top:6px;"><b>参考</b> ' + esc(it.answer) + '</div>';
                    if (it.tip) html += '<div data-style="font-size:13px;margin-top:6px;color:#92400e;">💡 ' + esc(it.tip) + '</div>';
                    html += '</details>';
                }
            });
            html += '</div>';
        });
        return html;
    }

    function renderPatterns(aux) {
        var data = aux && aux.patterns;
        if (!data) return libEmpty('高分句型');
        var list = data.patterns || [];
        var html = '<h4 data-style="margin:6px 0 8px;">英语高分句型 ×' + list.length + '</h4>';
        html += '<div data-style="display:grid;grid-template-columns:repeat(auto-fill,minmax(320px,1fr));gap:12px;">';
        list.forEach(function (p) {
            html += '<div class="knowledge-card" data-style="margin:0;">';
            html += '<div data-style="font-size:12px;color:#64748b;">' + esc(p.scene || '写作') + '</div>';
            html += '<div data-style="font-weight:600;font-size:15px;margin:4px 0;">' + esc(p.pattern) + '</div>';
            html += '<div data-style="font-size:13px;color:#334155;">' + esc(p.zh) + '</div>';
            if ((p.usage || []).length) {
                html += '<ul data-style="margin:6px 0 0;padding-left:18px;font-size:13px;color:#475569;">'
                    + p.usage.map(function (u) { return '<li>' + esc(u) + '</li>'; }).join('') + '</ul>';
            }
            (p.examples || []).forEach(function (ex) {
                html += '<div data-style="font-size:13px;margin-top:8px;padding:8px;background:#f8fafc;border-radius:8px;">'
                    + '<div>' + esc(ex.en) + '</div><div data-style="color:#64748b;">' + esc(ex.zh) + '</div></div>';
            });
            html += '</div>';
        });
        return html + '</div>';
    }

    function renderListening(aux) {
        var data = aux && aux.listening;
        if (!data) return libEmpty('听力场景');
        var scenes = data.scenes || [];
        var html = '<h4 data-style="margin:6px 0 8px;">听力高频场景 ×' + scenes.length + '</h4>';
        scenes.forEach(function (sc) {
            html += '<details class="knowledge-card" data-style="margin-bottom:10px;">';
            html += '<summary data-style="cursor:pointer;font-weight:600;">' + esc(sc.name) + '</summary>';
            html += '<table class="hub-conf-table" data-style="width:100%;border-collapse:collapse;margin-top:8px;font-size:13px;">';
            html += '<thead><tr><th data-style="text-align:left;padding:6px;border-bottom:1px solid #e2e8f0;">单词</th>'
                + '<th data-style="text-align:left;padding:6px;border-bottom:1px solid #e2e8f0;">音标</th>'
                + '<th data-style="text-align:left;padding:6px;border-bottom:1px solid #e2e8f0;">释义</th></tr></thead><tbody>';
            (sc.words || []).forEach(function (w) {
                html += '<tr><td data-style="padding:6px;border-bottom:1px dashed #e2e8f0;">' + esc(w.word) + '</td>'
                    + '<td data-style="padding:6px;border-bottom:1px dashed #e2e8f0;color:#64748b;">' + esc(w.phonetic || '') + '</td>'
                    + '<td data-style="padding:6px;border-bottom:1px dashed #e2e8f0;">' + esc(w.zh) + '</td></tr>';
            });
            html += '</tbody></table>';
            if ((sc.phrases || []).length) {
                html += '<div data-style="font-size:13px;margin-top:8px;"><b>高频短语</b> ' + sc.phrases.map(esc).join('；') + '</div>';
            }
            if ((sc.traps || []).length) {
                html += '<div data-style="font-size:13px;color:#92400e;margin-top:6px;"><b>听力陷阱</b><ul data-style="margin:4px 0 0;padding-left:18px;">'
                    + sc.traps.map(function (t) { return '<li>' + esc(t) + '</li>'; }).join('') + '</ul></div>';
            }
            html += '</details>';
        });
        return html;
    }

    function renderEquations(aux) {
        var data = aux && aux.equations;
        if (!data) return libEmpty('化学方程式');
        var groups = data.groups || [];
        var total = groups.reduce(function (a, g) { return a + ((g.equations || []).length); }, 0);
        var html = '<h4 data-style="margin:6px 0 8px;">化学方程式 ×' + total + '</h4>';
        groups.forEach(function (g) {
            html += '<details class="knowledge-card" data-style="margin-bottom:10px;">';
            html += '<summary data-style="cursor:pointer;font-weight:600;">' + esc(g.name) + '（' + ((g.equations || []).length) + '）</summary>';
            html += '<table class="hub-conf-table" data-style="width:100%;border-collapse:collapse;margin-top:8px;font-size:13px;">';
            html += '<thead><tr><th data-style="text-align:left;padding:6px;border-bottom:1px solid #e2e8f0;">方程式</th>'
                + '<th data-style="text-align:left;padding:6px;border-bottom:1px solid #e2e8f0;">类型</th>'
                + '<th data-style="text-align:left;padding:6px;border-bottom:1px solid #e2e8f0;">条件 / 现象</th></tr></thead><tbody>';
            (g.equations || []).forEach(function (eq) {
                html += '<tr><td data-style="padding:6px;border-bottom:1px dashed #e2e8f0;">' + esc(eq.equation) + '</td>'
                    + '<td data-style="padding:6px;border-bottom:1px dashed #e2e8f0;">' + esc(eq.type || '') + '</td>'
                    + '<td data-style="padding:6px;border-bottom:1px dashed #e2e8f0;color:#475569;">' + esc(eq.conditions || '')
                    + (eq.phenomenon ? ' · ' + esc(eq.phenomenon) : '') + '</td></tr>';
            });
            html += '</tbody></table>';
            html += '</details>';
        });
        return html;
    }

    function renderLibrary(root) {
        getAux().then(function (aux) {
            var libs = [
                { key: 'chinese', name: '语文专题' },
                { key: 'patterns', name: '高分句型' },
                { key: 'listening', name: '听力场景' },
                { key: 'equations', name: '化学方程式' }
            ];
            var tab = libs.some(function (x) { return x.key === state.libraryTab; }) ? state.libraryTab : 'chinese';
            var html = tabBar(tab, 'data-lib-tab', libs);
            if (tab === 'chinese') html += renderChineseTopics(aux);
            else if (tab === 'patterns') html += renderPatterns(aux);
            else if (tab === 'listening') html += renderListening(aux);
            else html += renderEquations(aux);
            root.innerHTML = html;
            libBind(root);
        });
    }

    /* ---------------- 全局搜索索引源（v1.11.1） ----------------
       v1.10 的内容中心是搜索盲区：1000 知识点讲义、60 模型卡、60 易混、
       186 方程式都搜不到。这里提供惰性索引源，全局搜索首次需要时拉取并缓存。 */

    var searchEntriesCache = null, searchEntriesLoading = null;

    function collectSearchEntries() {
        if (searchEntriesCache) return Promise.resolve(searchEntriesCache);
        if (searchEntriesLoading) return searchEntriesLoading;
        var jobs = [getAux()].concat(SUBJECTS.map(function (s) { return getKnowledge(s.key); }));
        searchEntriesLoading = Promise.all(jobs).then(function (list) {
            var aux = list[0] || {};
            var entries = [];
            SUBJECTS.forEach(function (s, i) {
                var data = list[i + 1];
                ((data && data.chapters) || []).forEach(function (ch) {
                    (ch.topics || []).forEach(function (t) {
                        entries.push({
                            title: t.name,
                            excerpt: (t.keyPoints || []).slice(0, 2).join('；'),
                            subject: s.zh, subjectKey: s.key,
                            hubType: 'lecture', chapterId: ch.id, topicId: t.id
                        });
                    });
                });
            });
            ((aux.cards && aux.cards.cards) || []).forEach(function (c) {
                entries.push({
                    title: c.modelName,
                    excerpt: (c.features || []).join('；'),
                    subject: SUBJECT_ZH[c.subject] || c.subject, subjectKey: c.subject,
                    hubType: 'model', cardId: c.id
                });
            });
            ((aux.confusions && aux.confusions.groups) || []).forEach(function (g) {
                entries.push({
                    title: g.pair.join(' vs '), excerpt: g.tip,
                    subject: SUBJECT_ZH[g.subject] || g.subject, subjectKey: g.subject,
                    hubType: 'library'
                });
            });
            ((aux.equations && aux.equations.groups) || []).forEach(function (grp) {
                (grp.equations || []).forEach(function (eq) {
                    entries.push({
                        title: eq.equation,
                        excerpt: [eq.type, eq.conditions, eq.phenomenon].filter(Boolean).join(' · '),
                        subject: '化学', subjectKey: 'chemistry', hubType: 'library'
                    });
                });
            });
            ((aux.patterns && aux.patterns.patterns) || []).forEach(function (p) {
                entries.push({
                    title: p.pattern, excerpt: p.zh,
                    subject: '英语', subjectKey: 'english', hubType: 'library'
                });
            });
            ((aux.chineseTopics && aux.chineseTopics.sections) || []).forEach(function (sec) {
                (sec.items || []).forEach(function (it) {
                    entries.push({
                        title: it.word || it.title,
                        excerpt: it.meaning || it.answer || it.tip || '',
                        subject: '语文', subjectKey: 'chinese', hubType: 'library'
                    });
                });
            });
            searchEntriesCache = entries;
            searchEntriesLoading = null;
            return entries;
        }).catch(function () {
            // 失败也缓存空数组，避免每次搜索都重复拉取 6 份 knowledge.json
            searchEntriesCache = [];
            searchEntriesLoading = null;
            return [];
        });
        return searchEntriesLoading;
    }

    /** 搜索结果深链：讲义定位到具体知识点，模型卡切到卡库，其余进专题库 */
    function openHit(hit, opts) {
        if (!hit) return;
        if (hit.hubType === 'lecture' && hit.topicId) {
            state.tab = 'tree';
            state.subject = hit.subjectKey || state.subject;
            state.chapterId = hit.chapterId || null;
            state.topicId = hit.topicId;
        } else if (hit.hubType === 'model') {
            state.tab = 'cards';
            state.cardSubject = hit.subjectKey || 'all';
        } else {
            state.tab = 'library';
        }
        saveState();
        // v1.11.2：同步可分享的 hash 深链（replaceState 不新增历史栈，返回键行为不变）
        if (!opts || !opts.fromHash) {
            try {
                if (window.history && history.replaceState) {
                    var hash = state.tab === 'tree' && state.topicId
                        ? '#content-hub/' + encodeURIComponent(state.subject) + '/' + encodeURIComponent(state.topicId)
                        : '#content-hub/' + state.tab;
                    history.replaceState(history.state, '', location.pathname + location.search + hash);
                }
            } catch (e) { /* ignore */ }
        }
        if (document.getElementById('content-hub-app')) render(null);
    }

    /** 解析 #content-hub/<subject>/<topicId> 或 #content-hub/<tab> */
    function hitFromHash() {
        var raw = (typeof location !== 'undefined' && location.hash) || '';
        var m = /^#content-hub(?:\/([^/?#]+))?(?:\/([^/?#]+))?/.exec(raw);
        if (!m) return null;
        if (m[2]) {
            return { hubType: 'lecture', subjectKey: decodeURIComponent(m[1]), topicId: decodeURIComponent(m[2]) };
        }
        if (m[1] === 'cards' || m[1] === 'library' || m[1] === 'mask' || m[1] === 'map') {
            return { hubType: m[1] === 'cards' ? 'model' : 'library' };
        }
        return null;
    }

    function applyHash() {
        var hit = hitFromHash();
        if (hit) openHit(hit, { fromHash: true });
    }

    function registerSearch() {
        try {
            if (window.HSPCBGlobalSearch && typeof HSPCBGlobalSearch.registerSource === 'function') {
                HSPCBGlobalSearch.registerSource(collectSearchEntries);
            }
        } catch (e) { /* 搜索模块未就绪时由 global-search 自动探测 */ }
    }
    if (typeof document !== 'undefined') {
        if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', registerSearch);
        else registerSearch();
    }
    // hashchange（浏览器地址栏手动改 hash / 外链跳转）跟随定位
    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
        window.addEventListener('hashchange', applyHash);
    }

    /* ---------------- 外壳与渲染 ---------------- */

    function renderTab() {
        var host = document.getElementById('content-hub-app');
        if (!host) return;
        var body = host.querySelector('[data-hub-body]');
        if (!body) return;
        var tab = state.tab || 'tree';
        if (tab === 'tree') renderTree(body);
        else if (tab === 'mask') renderMask(body);
        else if (tab === 'cards') renderCards(body);
        else if (tab === 'library') renderLibrary(body);
        else if (tab === 'map') renderMap(body);
        else if (tab === 'diagnose') renderDiagnose(body);
        else renderPrint(body);
        host.querySelectorAll('[data-hub-tab]').forEach(function (b) {
            b.className = 'btn ' + (b.getAttribute('data-hub-tab') === tab ? 'btn-primary' : 'btn-secondary');
        });
    }

    function render(initialTab) {
        loadState();
        if (initialTab && TABS.some(function (t) { return t.key === initialTab; })) state.tab = initialTab;
        // hash 深链优先于上次浏览位置（#content-hub/physics/xxx）
        var hashHit = hitFromHash();
        if (hashHit && hashHit.hubType === 'lecture') {
            state.tab = 'tree';
            state.subject = hashHit.subjectKey;
            state.chapterId = null;
            state.topicId = hashHit.topicId;
        } else if (hashHit && hashHit.hubType === 'model') {
            state.tab = 'cards';
        } else if (hashHit && hashHit.hubType === 'library') {
            state.tab = 'library';
        }
        var host = document.getElementById('content-hub-app');
        if (!host) return;
        var html = '<div data-style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-bottom:12px;">';
        TABS.forEach(function (t) {
            html += '<button class="btn ' + (t.key === state.tab ? 'btn-primary' : 'btn-secondary') + '" data-hub-tab="' + t.key + '">' + t.name + '</button>';
        });
        html += '<button class="btn btn-secondary" data-focus-toggle="1" title="快捷键 R">🎯 专注模式</button>';
        html += '</div>';
        html += '<div data-hub-body="1"></div>';
        host.innerHTML = html;
        host.querySelectorAll('[data-hub-tab]').forEach(function (b) {
            b.addEventListener('click', function () {
                state.tab = b.getAttribute('data-hub-tab');
                state.flashKey = null; state.flashFlipped = false;
                saveState(); renderTab();
            });
        });
        var focusBtn = host.querySelector('[data-focus-toggle]');
        if (focusBtn) focusBtn.addEventListener('click', function () { toggleFocus(); });
        renderTab();
    }

    /* ---------------- 专注模式 ---------------- */

    function toggleFocus() {
        document.body.classList.toggle('focus-mode');
        var on = document.body.classList.contains('focus-mode');
        try { HSPCBStore.set('content.focusMode', on ? '1' : '0'); } catch (e) { /* ignore */ }
        return on;
    }

    function restoreFocus() {
        try {
            if (HSPCBStore.get('content.focusMode') === '1') document.body.classList.add('focus-mode');
        } catch (e) { /* ignore */ }
    }

    document.addEventListener('keydown', function (e) {
        if (e.key !== 'r' && e.key !== 'R') return;
        if (e.ctrlKey || e.metaKey || e.altKey) return;
        var tag = (e.target && e.target.tagName) || '';
        if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || (e.target && e.target.isContentEditable)) return;
        e.preventDefault();
        toggleFocus();
    });

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', restoreFocus);
    } else {
        restoreFocus();
    }

    return {
        render: render,
        renderTab: renderTab,
        toggleFocus: toggleFocus,
        printNotebook: printNotebook,
        printPaper: printPaper,
        collectSearchEntries: collectSearchEntries,
        openHit: openHit,
        hitFromHash: hitFromHash
    };
})();
