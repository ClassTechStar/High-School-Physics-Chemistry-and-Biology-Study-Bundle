// user-pack.js — 「我的题包」业务与 UI（v1.12 S3 / 优化方案 §7）
//
// 职责：
//   1. 手建题目（表单 + 与 validateQuestionV2 等价的字段级校验）；
//   2. 导入（文本粘贴 / .json / .csv 文件）；
//   3. 预览页（必经）：逐题编辑 / 删除，点「全部收录」才写入存储；
//   4. 练习：与官方题同样的作答与反馈流程，判题一律走 js/modules/judge.js；
//   5. 导出贡献包：格式与 contrib/schema/question.schema.json 一致。
//
// 纯函数（解析 / 校验 / 导出）放在 js/modules/user-pack-core.js（ESM），
// Node 端 scripts/test-user-pack.mjs 与本文件共用同一份实现。
//
// 存储：window.HSPCBPackStore（js/user-pack-storage.js，IndexedDB + localStorage 兜底）。
// 判题：window.HSPCBJudge（js/judge-runtime.js → js/modules/judge.js）。
//
// 关键约定（掌握度不污染）：
//   作答后上报 HSPCBBus.emit('exam:answered', { ..., source: 'user-pack' })，
//   并且带 fromSelfAssess: true —— mastery-tracker.js 的 applyAnswer 第一道闸门
//   就是 payload.fromSelfAssess，带上它即可在父会话给 applyAnswer 加 source 过滤
//   之前就挡住「官方掌握度统计」；错题本 error-notebook.js 不看该字段，
//   仍会照常收录本题（source 标为 user-pack）。
window.HSPCBUserPack = (function () {
    'use strict';

    var core = null;          // js/modules/user-pack-core.js 的导出
    var tagVocab = null;      // data/tag-vocabulary.json
    var graphLayoutCore = null; // js/modules/graph-layout.js
    var ready = false;
    var readyFns = [];
    var root = null;          // 渲染容器（默认 #user-pack-app）

    var state = {
        tab: 'build',
        preview: [],
        previewErrors: [],
        list: [],
        practice: null,
        fieldErrors: {},
        importDefaults: { subject: 'physics', qType: '' },
        incomingShare: null,   // 第三轮 S5：分享接收侧「门面卡」待确认
        showShareForm: false,
        busy: false,
        message: ''
    };

    var TABS = [
        { key: 'build', label: '手建' },
        { key: 'import', label: '导入' },
        { key: 'preview', label: '预览' },
        { key: 'list', label: '题库' },
        { key: 'practice', label: '练习' }
    ];

    /* ---------------- 基础工具 ---------------- */

    /** 转义：优先用权威实现 CommonUtils.escapeHtml。 */
    function esc(value) {
        if (window.CommonUtils && typeof window.CommonUtils.escapeHtml === 'function') {
            return window.CommonUtils.escapeHtml(value);
        }
        return String(value == null ? '' : value)
            .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
    }

    function byId(id) {
        return root ? root.querySelector('#' + id) : null;
    }

    function subjectLabel(subject) {
        var map = {
            physics: '物理', chemistry: '化学', biology: '生物',
            math: '数学', chinese: '语文', english: '英语'
        };
        return map[subject] || subject || '未分类';
    }

    function typeLabel(qType) {
        if (core && typeof core.describeType === 'function') return core.describeType(qType);
        var map = {
            single_choice: '单选题', multiple_choice: '多选题', true_false: '判断题',
            matching: '匹配题', ordering: '排序题', fill: '填空题', subjective: '主观题'
        };
        return map[qType] || '题目';
    }

    function makeId(subject) {
        var rand = Math.random().toString(36).slice(2, 8);
        return 'UP_' + subject + '_' + Date.now().toString(36) + '_' + rand;
    }

    function notify(message, isError) {
        if (!root) return;
        var box = document.createElement('div');
        box.className = 'up-toast' + (isError ? ' up-toast-error' : '');
        box.textContent = message;
        root.appendChild(box);
        setTimeout(function () {
            if (box.parentNode) box.parentNode.removeChild(box);
        }, 3200);
    }

    function downloadText(filename, text) {
        var blob = new Blob([text], { type: 'application/json;charset=utf-8' });
        var url = URL.createObjectURL(blob);
        var a = document.createElement('a');
        a.href = url;
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        setTimeout(function () {
            if (a.parentNode) a.parentNode.removeChild(a);
            URL.revokeObjectURL(url);
        }, 0);
    }

    /* ---------------- 表单片段 ---------------- */

    function fieldHtml(field, label, controlHtml, hint) {
        var msg = state.fieldErrors[field] ? '<div class="up-msg up-msg-error">' + esc(state.fieldErrors[field]) + '</div>' : '';
        var invalid = state.fieldErrors[field] ? ' data-invalid="true"' : '';
        var hintHtml = hint ? '<div class="up-hint">' + esc(hint) + '</div>' : '';
        return '<div class="up-field" data-field="' + field + '"' + invalid + '>' +
            '<label class="up-label">' + esc(label) + '</label>' +
            controlHtml + hintHtml + msg + '</div>';
    }

    function subjectOptions(selected) {
        var out = '';
        var list = core ? core.SUBJECTS : ['physics', 'chemistry', 'biology', 'math', 'chinese', 'english'];
        for (var i = 0; i < list.length; i++) {
            var s = list[i];
            out += '<option value="' + esc(s) + '"' + (s === selected ? ' selected' : '') + '>' +
                esc(subjectLabel(s)) + '</option>';
        }
        return out;
    }

    function qtypeOptions(selected, withAuto) {
        var out = withAuto ? '<option value="">（自动判断）</option>' : '';
        var list = core ? core.QUESTION_TYPES : ['single_choice', 'multiple_choice', 'true_false', 'matching', 'ordering', 'fill', 'subjective'];
        for (var i = 0; i < list.length; i++) {
            var t = list[i];
            out += '<option value="' + esc(t) + '"' + (t === selected ? ' selected' : '') + '>' +
                esc(typeLabel(t)) + '</option>';
        }
        return out;
    }

    /* ---------------- 各面板 ---------------- */

    function buildPanelHtml() {
        var d = state.importDefaults;
        var html = '<div class="up-panel-body">';
        html += '<p class="up-lead">手建一道题：填好后点「下一步：预览」，确认无误再收录进题库。</p>';
        html += '<form class="up-form" id="up-form" novalidate>';
        html += fieldHtml('subject', '学科',
            '<select class="up-input" id="up-subject">' + subjectOptions(d.subject) + '</select>');
        html += fieldHtml('knowledgePoints', '知识点（多个用顿号或逗号分隔）',
            '<input class="up-input" type="text" id="up-kp" value="' + esc(d.knowledgePoints || '') + '" placeholder="如：牛顿第二定律">');
        html += fieldHtml('tags', '检索标签（可选，词表闭集，最多 3 个，顿号或逗号分隔）',
            '<input class="up-input" type="text" id="up-tags" value="' + esc(d.tags || '') + '" placeholder="如：受力分析、计算技巧">');
        html += fieldHtml('qType', '题型',
            '<select class="up-input" id="up-qtype">' + qtypeOptions(d.qType, false) + '</select>');
        html += fieldHtml('question', '题干',
            '<textarea class="up-input" id="up-question" rows="4"></textarea>');
        html += fieldHtml('options', '选项（每行一个，仅选择题需要）',
            '<textarea class="up-input" id="up-options" rows="4"></textarea>',
            '单选题填 2–6 个选项，字母按 A、B、C… 依次对应');
        html += fieldHtml('answer', '答案',
            '<input class="up-input" type="text" id="up-answer" placeholder="如：A / AC / 正确 / 填空的词">');
        html += fieldHtml('analysis', '解析',
            '<textarea class="up-input" id="up-analysis" rows="3"></textarea>',
            '解析会随题目一起保存；导出贡献包时必填');
        html += '<div class="up-form-actions">' +
            '<button type="submit" class="up-btn up-btn-primary">下一步：预览</button>' +
            '<button type="button" class="up-btn" data-act="up-clear-form">清空表单</button>' +
            '</div>';
        html += '</form>';
        html += '</div>';
        return html;
    }

    function importPanelHtml() {
        var d = state.importDefaults;
        var html = '<div class="up-panel-body">';
        html += '<p class="up-lead">支持三种来源：粘贴文本、导入 .json / .csv 文件。解析后先进预览页，确认后才入库。</p>';
        html += '<div class="up-form">';
        html += '<div class="up-row">';
        html += '<div class="up-field"><label class="up-label">默认学科</label>' +
            '<select class="up-input" id="up-import-subject">' + subjectOptions(d.subject) + '</select></div>';
        html += '<div class="up-field"><label class="up-label">默认题型</label>' +
            '<select class="up-input" id="up-import-qtype">' + qtypeOptions(d.qType, true) + '</select></div>';
        html += '</div>';
        html += '<div class="up-field"><label class="up-label">粘贴文本</label>' +
            '<textarea class="up-input" id="up-import-text" rows="6" ' +
            'placeholder="每行一题：题干|选项A|选项B|答案&#10;（最后一段是答案；无选项时写成 题干|答案）&#10;也可以直接粘贴 JSON 数组"></textarea>' +
            '<div class="up-hint">整段以 [ 或 { 开头时按 JSON 解析；.csv 文件按 CSV 解析（首行可有表头）。</div></div>';
        html += '<div class="up-field"><label class="up-label">导入文件（.json / .csv）</label>' +
            '<input class="up-input" type="file" id="up-import-file" accept=".json,.csv,application/json,text/csv"></div>';
        html += '<div class="up-form-actions">' +
            '<button type="button" class="up-btn up-btn-primary" data-act="up-parse-import">解析并预览</button>' +
            '</div>';
        html += '</div>';
        if (state.previewErrors.length) {
            html += '<div class="up-errors"><h4>解析提示（' + state.previewErrors.length + ' 条）</h4><ul>';
            for (var i = 0; i < state.previewErrors.length; i++) {
                var e = state.previewErrors[i];
                html += '<li>' + (e.line ? '第 ' + esc(e.line) + ' 行：' : '') + esc(e.reason) + '</li>';
            }
            html += '</ul></div>';
        }
        html += '</div>';
        return html;
    }

    function previewPanelHtml() {
        var html = '<div class="up-panel-body">';
        if (!state.preview.length) {
            html += '<p class="up-empty">没有待收录的题目。回「手建」或「导入」添加题目。</p>';
            return html + '</div>';
        }
        html += '<div class="up-preview-bar">' +
            '<span class="up-preview-count">待收录 <strong>' + state.preview.length + '</strong> 题</span>' +
            '<button type="button" class="up-btn up-btn-primary" data-act="up-commit">全部收录</button>' +
            '<button type="button" class="up-btn" data-act="up-discard">全部放弃</button>' +
            '</div>';
        html += '<ol class="up-preview-list">';
        for (var i = 0; i < state.preview.length; i++) {
            var q = state.preview[i];
            html += '<li class="up-preview-item" data-index="' + i + '">';
            html += '<div class="up-preview-head"><span>第 ' + (i + 1) + ' 题 · ' +
                esc(subjectLabel(q.subject)) + ' · ' + esc(typeLabel(q.qType)) + '</span>' +
                '<button type="button" class="up-btn up-btn-mini" data-act="up-preview-del" data-index="' + i + '">删除</button></div>';
            html += '<div class="up-field"><label class="up-label">题干</label>' +
                '<textarea class="up-input up-preview-input" rows="3" data-preview="question" data-index="' + i + '">' +
                esc(q.question) + '</textarea></div>';
            html += '<div class="up-field"><label class="up-label">选项（每行一个）</label>' +
                '<textarea class="up-input up-preview-input" rows="3" data-preview="options" data-index="' + i + '">' +
                esc((q.options || []).join('\n')) + '</textarea></div>';
            html += '<div class="up-field"><label class="up-label">答案</label>' +
                '<input class="up-input up-preview-input" type="text" data-preview="answer" data-index="' + i + '" value="' +
                esc(answerInputText(q)) + '"></div>';
            html += '<div class="up-field"><label class="up-label">解析</label>' +
                '<textarea class="up-input up-preview-input" rows="2" data-preview="analysis" data-index="' + i + '">' +
                esc(q.analysis) + '</textarea></div>';
            html += '<div class="up-field"><label class="up-label">检索标签（词表闭集，顿号/逗号分隔）</label>' +
                '<input class="up-input up-preview-input" type="text" data-preview="tags" data-index="' + i + '" value="' +
                esc((q.tags || []).join('、')) + '"></div>';
            html += '<div class="up-item-errors" data-errors-for="' + i + '"></div>';
            html += '</li>';
        }
        html += '</ol></div>';
        return html;
    }

    function answerInputText(q) {
        var a = q.answer;
        if (a == null) return '';
        if (Array.isArray(a)) return a.join(',');
        if (typeof a === 'boolean') return a ? '正确' : '错误';
        return String(a);
    }

    function listPanelHtml() {
        var html = '<div class="up-panel-body">';
        html += '<div class="up-preview-bar">' +
            '<span class="up-preview-count">题库存有 <strong>' + state.list.length + '</strong> 题</span>' +
            '<button type="button" class="up-btn" data-act="up-toggle-share">分享题包</button>' +
            '<button type="button" class="up-btn" data-act="up-export">导出贡献包</button>' +
            '<button type="button" class="up-btn up-btn-danger" data-act="up-clear-all">清空题包</button>' +
            '</div>';
        if (state.showShareForm) {
            var fallbackTitle = state.list.length ? String(state.list[0].question || '').replace(/\s+/g, ' ').trim().slice(0, 20) : '';
            html += '<div class="up-share-panel">'
                + '<div class="up-share-title">公开题包元数据（全部可选，缺省自动回退首题干前 20 字）</div>'
                + '<div class="up-field"><label class="up-label">公开标题（≤20 字）</label>'
                + '<input class="up-input" type="text" id="up-share-title" maxlength="20" placeholder="' + esc(fallbackTitle || '如：高一物理力学错题集') + '"></div>'
                + '<div class="up-field"><label class="up-label">公开描述（≤60 字）</label>'
                + '<textarea class="up-input" id="up-share-desc" rows="2" maxlength="60" placeholder="简要说明适用阶段与重点"></textarea></div>'
                + '<div class="up-field"><label class="up-label">公开标签（≤3 个，词表闭集，顿号/逗号分隔）</label>'
                + '<input class="up-input" type="text" id="up-share-tags" placeholder="如：受力分析、易错概念"></div>'
                + '<div class="up-hint">请勿分享整本教辅扫描，仅分享原创或已获许可的学习整理。</div>'
                + '<div class="up-form-actions"><button type="button" class="up-btn up-btn-primary" data-act="up-do-share">生成并分享</button>'
                + '<button type="button" class="up-btn" data-act="up-toggle-share">收起</button></div>'
                + '</div>';
        }
        if (!state.list.length) {
            html += '<p class="up-empty">题库还是空的。</p></div>';
            return html;
        }
        html += '<ul class="up-list">';
        for (var i = 0; i < state.list.length; i++) {
            var q = state.list[i];
            html += '<li class="up-list-item" data-id="' + esc(q.id) + '">';
            html += '<div class="up-list-main"><div class="up-list-stem">' + esc(q.question) + '</div>' +
                '<div class="up-list-meta">' + esc(subjectLabel(q.subject)) + ' · ' + esc(typeLabel(q.qType)) +
                ' · 来源 ' + esc(q.source || 'manual') +
                (q.knowledgePoints && q.knowledgePoints.length ? ' · ' + esc(q.knowledgePoints.join('、')) : '') +
                (q.tags && q.tags.length ? ' · 标签：' + esc(q.tags.join('、')) : '') +
                '</div></div>';
            html += '<div class="up-list-actions">' +
                '<button type="button" class="up-btn up-btn-mini" data-act="up-practice-one" data-id="' + esc(q.id) + '">练习</button>' +
                '<button type="button" class="up-btn up-btn-mini up-btn-danger" data-act="up-remove-one" data-id="' + esc(q.id) + '">删除</button>' +
                '</div></li>';
        }
        html += '</ul></div>';
        return html;
    }

    function practicePanelHtml() {
        var html = '<div class="up-panel-body">';
        var p = state.practice;
        if (!p) {
            html += '<p class="up-empty">先从题库挑一道题开始练习。</p>';
            html += '<button type="button" class="up-btn" data-act="up-practice-random">随机练一题</button>';
            html += '</div>';
            return html;
        }
        var q = p.q;
        html += '<div class="up-practice-head">' +
            '<span class="up-practice-meta">' + esc(subjectLabel(q.subject)) + ' · ' + esc(typeLabel(q.qType)) +
            ' · 来源 ' + esc(q.source || 'manual') + '</span>' +
            '<div class="up-practice-stem">' + esc(q.question) + '</div></div>';

        if (!p.result) {
            html += answerControlsHtml(q);
            html += '<div class="up-form-actions">';
            if (q.qType === 'subjective') {
                html += '<button type="button" class="up-btn up-btn-primary" data-act="up-self-correct" data-correct="1">我答对了</button>' +
                    '<button type="button" class="up-btn" data-act="up-self-correct" data-correct="0">我答错了</button>';
            } else {
                html += '<button type="button" class="up-btn up-btn-primary" data-act="up-submit">提交答案</button>';
            }
            html += '<button type="button" class="up-btn" data-act="up-practice-next">换一题</button>' +
                '<button type="button" class="up-btn" data-act="up-practice-back">回到题库</button>';
            html += '</div>';
        } else {
            html += feedbackHtml(p);
            html += '<div class="up-form-actions">' +
                '<button type="button" class="up-btn up-btn-primary" data-act="up-practice-next">下一题</button>' +
                '<button type="button" class="up-btn" data-act="up-practice-back">回到题库</button>' +
                '</div>';
        }
        html += '</div>';
        return html;
    }

    function answerControlsHtml(q) {
        var html = '<div class="up-answer-box">';
        var i;
        if (q.qType === 'single_choice') {
            for (i = 0; i < (q.options || []).length; i++) {
                var letter = String.fromCharCode(65 + i);
                html += '<label class="up-option"><input type="radio" name="up-answer" value="' + letter + '">' +
                    '<span class="up-option-letter">' + letter + '</span>' +
                    '<span class="up-option-text">' + esc(q.options[i]) + '</span></label>';
            }
        } else if (q.qType === 'multiple_choice') {
            for (i = 0; i < (q.options || []).length; i++) {
                var letter2 = String.fromCharCode(65 + i);
                html += '<label class="up-option"><input type="checkbox" name="up-answer" value="' + letter2 + '">' +
                    '<span class="up-option-letter">' + letter2 + '</span>' +
                    '<span class="up-option-text">' + esc(q.options[i]) + '</span></label>';
            }
        } else if (q.qType === 'true_false') {
            html += '<label class="up-option"><input type="radio" name="up-answer" value="true">' +
                '<span class="up-option-text">正确</span></label>';
            html += '<label class="up-option"><input type="radio" name="up-answer" value="false">' +
                '<span class="up-option-text">错误</span></label>';
        } else if (q.qType === 'matching') {
            var pairs = q.pairs || [];
            var rights = [];
            for (i = 0; i < pairs.length; i++) rights.push(String(pairs[i][1]));
            for (i = 0; i < pairs.length; i++) {
                html += '<div class="up-match-row"><span class="up-match-left">' + esc(pairs[i][0]) + '</span>' +
                    '<select class="up-input up-match-select" data-left="' + esc(pairs[i][0]) + '">';
                html += '<option value="">请选择</option>';
                for (var j = 0; j < rights.length; j++) {
                    html += '<option value="' + esc(rights[j]) + '">' + esc(rights[j]) + '</option>';
                }
                html += '</select></div>';
            }
        } else if (q.qType === 'ordering') {
            html += '<ol class="up-order-list">';
            var order = (state.practice && state.practice.order) || [];
            for (i = 0; i < order.length; i++) {
                html += '<li class="up-order-item" data-original="' + order[i] + '">' +
                    '<span class="up-order-text">' + esc((q.items || [])[order[i]]) + '</span>' +
                    '<button type="button" class="up-btn up-btn-mini" data-act="up-order-up" data-index="' + i + '">上移</button>' +
                    '<button type="button" class="up-btn up-btn-mini" data-act="up-order-down" data-index="' + i + '">下移</button>' +
                    '</li>';
            }
            html += '</ol>';
        } else {
            html += '<textarea class="up-input" id="up-text-answer" rows="4" placeholder="写下你的答案"></textarea>';
        }
        html += '</div>';
        return html;
    }

    function feedbackHtml(p) {
        var q = p.q;
        var r = p.result || {};
        var ok = r.correct === true;
        var html = '<div class="up-feedback ' + (ok ? 'up-feedback-ok' : 'up-feedback-bad') + '">';
        html += '<div class="up-feedback-title">' + (ok ? '回答正确' : '回答错误') + '</div>';
        html += '<div class="up-feedback-line">正确答案：' + esc(answerInputText(q)) + '</div>';
        html += '<div class="up-feedback-line">你的答案：' + esc(p.responseText || '（未作答）') + '</div>';
        if (q.analysis) html += '<div class="up-feedback-analysis">' + esc(q.analysis) + '</div>';
        html += '<div class="up-feedback-line up-feedback-note">本题来自「我的题包」，不计入官方掌握度统计。</div>';
        html += '</div>';
        return html;
    }

    /* ---------------- 渲染 ---------------- */

    function shellHtml() {
        var html = '<div class="up-shell">';
        html += '<div class="up-tabs">';
        for (var i = 0; i < TABS.length; i++) {
            var t = TABS[i];
            if (t.key === 'preview' && !state.preview.length) continue;
            var label = t.label;
            if (t.key === 'preview') label += '（' + state.preview.length + '）';
            if (t.key === 'list') label += '（' + state.list.length + '）';
            html += '<button type="button" class="up-tab' + (state.tab === t.key ? ' is-active' : '') +
                '" data-act="up-tab" data-tab="' + t.key + '">' + esc(label) + '</button>';
        }
        html += '</div>';
        if (state.message) html += '<div class="up-banner">' + esc(state.message) + '</div>';
        if (state.incomingShare && state.incomingShare.meta) {
            var sm = state.incomingShare.meta;
            var subjNames = (sm.subjects || []).map(subjectLabel).join('、') || '综合';
            var tagChips = (sm.public_tags || []).map(function (t) { return '<span class="up-tag-chip">' + esc(t) + '</span>'; }).join(' ');
            html += '<div class="up-facade-card">'
                + '<div class="up-facade-head">收到分享题包 · 门面卡预览（未导入）</div>'
                + '<div class="up-facade-title">' + esc(sm.public_title) + '</div>'
                + (sm.public_description ? '<div class="up-facade-desc">' + esc(sm.public_description) + '</div>' : '')
                + '<div class="up-facade-meta">' + esc(String(sm.questionCount)) + ' 题 · 科目：' + esc(subjNames) + (tagChips ? ' · ' + tagChips : '') + '</div>'
                + '<div class="up-form-actions">'
                + '<button type="button" class="up-btn up-btn-primary" data-act="up-accept-share">进入预览页</button>'
                + '<button type="button" class="up-btn" data-act="up-dismiss-share">暂不导入</button>'
                + '</div></div>';
        }
        var body = '';
        if (state.tab === 'build') body = buildPanelHtml();
        else if (state.tab === 'import') body = importPanelHtml();
        else if (state.tab === 'preview') body = previewPanelHtml();
        else if (state.tab === 'list') body = listPanelHtml();
        else if (state.tab === 'practice') body = practicePanelHtml();
        html += '<div class="up-panel" data-panel="' + esc(state.tab) + '">' + body + '</div>';
        html += '</div>';
        return html;
    }

    function render() {
        if (!root) return;
        if (!ready) {
            root.innerHTML = '<div class="up-shell"><p class="up-empty">题包内核加载中…</p></div>';
            return;
        }
        var html = shellHtml();
        root.innerHTML = html;
        bindEvents();
    }

    /* ---------------- 事件绑定 ---------------- */

    function bindEvents() {
        var form = byId('up-form');
        if (form) form.addEventListener('submit', onSubmitForm);

        var fileInput = byId('up-import-file');
        if (fileInput) fileInput.addEventListener('change', onFilePicked);

        var buttons = root.querySelectorAll('[data-act]');
        for (var i = 0; i < buttons.length; i++) {
            buttons[i].addEventListener('click', onAction);
        }
    }

    function onAction(ev) {
        var btn = ev.currentTarget;
        var act = btn.getAttribute('data-act');
        if (!act) return;
        ev.preventDefault();
        if (act === 'up-tab') {
            state.tab = btn.getAttribute('data-tab');
            state.fieldErrors = {};
            render();
        } else if (act === 'up-clear-form') {
            state.fieldErrors = {};
            render();
        } else if (act === 'up-parse-import') {
            onParseImport();
        } else if (act === 'up-preview-del') {
            var di = Number(btn.getAttribute('data-index'));
            if (di >= 0 && di < state.preview.length) state.preview.splice(di, 1);
            render();
        } else if (act === 'up-commit') {
            onCommitPreview();
        } else if (act === 'up-discard') {
            state.preview = [];
            state.previewErrors = [];
            state.tab = 'build';
            render();
        } else if (act === 'up-remove-one') {
            onRemoveOne(btn.getAttribute('data-id'));
        } else if (act === 'up-practice-one') {
            onPracticeOne(btn.getAttribute('data-id'));
        } else if (act === 'up-practice-random') {
            onPracticeRandom();
        } else if (act === 'up-practice-next') {
            onPracticeNext();
        } else if (act === 'up-practice-back') {
            state.practice = null;
            state.tab = 'list';
            render();
        } else if (act === 'up-submit') {
            onSubmitAnswer();
        } else if (act === 'up-self-correct') {
            onSelfAssess(btn.getAttribute('data-correct') === '1');
        } else if (act === 'up-order-up') {
            moveOrder(Number(btn.getAttribute('data-index')), -1);
        } else if (act === 'up-order-down') {
            moveOrder(Number(btn.getAttribute('data-index')), 1);
        } else if (act === 'up-export') {
            onExport();
        } else if (act === 'up-toggle-share') {
            state.showShareForm = !state.showShareForm;
            render();
        } else if (act === 'up-do-share') {
            onSharePack();
        } else if (act === 'up-accept-share') {
            if (state.incomingShare && Array.isArray(state.incomingShare.questions)) {
                state.preview = state.preview.concat(state.incomingShare.questions);
                state.message = '已将分享题包的 ' + state.incomingShare.questions.length + ' 道题载入预览页，确认后点「全部收录」。';
                state.incomingShare = null;
                state.tab = 'preview';
                render();
            }
        } else if (act === 'up-dismiss-share') {
            state.incomingShare = null;
            render();
        } else if (act === 'up-clear-all') {
            onClearAll();
        }
    }

    /* ---------------- 手建 ---------------- */

    function onSubmitForm(ev) {
        if (ev) ev.preventDefault();
        if (!core) return;
        var subject = (byId('up-subject') || {}).value || 'physics';
        var kp = (byId('up-kp') || {}).value || '';
        var tagsRaw = (byId('up-tags') || {}).value || '';
        var qType = (byId('up-qtype') || {}).value || '';
        var question = (byId('up-question') || {}).value || '';
        var optionsRaw = (byId('up-options') || {}).value || '';
        var answerRaw = (byId('up-answer') || {}).value || '';
        var analysis = (byId('up-analysis') || {}).value || '';

        var options = optionsRaw.split(/\r?\n/).map(function (x) { return x.trim(); })
            .filter(function (x) { return x !== ''; });

        var record = core.normalizeQuestion({
            id: makeId(subject),
            subject: subject,
            knowledgePoints: kp,
            tags: tagsRaw,
            qType: qType,
            question: question,
            options: options,
            answer: answerRaw,
            analysis: analysis,
            source: 'manual',
            createdAt: new Date().toISOString()
        });

        var v = core.validateQuestion(record);
        state.fieldErrors = {};
        if (!v.ok) {
            for (var i = 0; i < v.errors.length; i++) {
                var f = v.errors[i].field;
                if (!state.fieldErrors[f]) state.fieldErrors[f] = v.errors[i].message;
            }
            state.tab = 'build';
            render();
            focusFirstInvalid();
            notify('还有 ' + v.errors.length + ' 处需要修改', true);
            return;
        }
        state.preview.push(record);
        state.tab = 'preview';
        state.message = '已加入预览页，确认后点「全部收录」入库。';
        render();
    }

    function focusFirstInvalid() {
        if (!root) return;
        var el = root.querySelector('[data-invalid="true"]');
        if (!el) return;
        var input = el.querySelector('input, select, textarea');
        if (input && typeof input.focus === 'function') input.focus();
    }

    /* ---------------- 导入 ---------------- */

    function onParseImport() {
        if (!core) return;
        var subject = (byId('up-import-subject') || {}).value || 'physics';
        var qType = (byId('up-import-qtype') || {}).value || '';
        state.importDefaults = { subject: subject, qType: qType, source: 'import' };
        var text = (byId('up-import-text') || {}).value || '';
        if (!text.trim()) {
            state.previewErrors = [{ line: 0, reason: '还没有内容：先粘贴文本或选择文件' }];
            state.tab = 'import';
            render();
            return;
        }
        applyParse(core.parseImport(text, '', state.importDefaults));
    }

    function onFilePicked(ev) {
        var input = ev.currentTarget;
        var file = input.files && input.files[0];
        if (!file) return;
        var reader = new FileReader();
        reader.onload = function () {
            var text = String(reader.result || '');
            var subject = (byId('up-import-subject') || {}).value || 'physics';
            var qType = (byId('up-import-qtype') || {}).value || '';
            state.importDefaults = { subject: subject, qType: qType, source: 'import' };
            applyParse(core.parseImport(text, file.name, state.importDefaults));
        };
        reader.onerror = function () {
            state.previewErrors = [{ line: 0, reason: '文件读取失败：' + file.name }];
            state.tab = 'import';
            render();
        };
        reader.readAsText(file);
    }

    function applyParse(result) {
        state.preview = result.questions || [];
        state.previewErrors = result.errors || [];
        state.tab = 'preview';
        state.message = state.preview.length
            ? '解析出 ' + state.preview.length + ' 题，确认后点「全部收录」入库。'
            : '没有解析出题目，请看下面的提示。';
        render();
    }

    /* ---------------- 预览收录 ---------------- */

    function readPreviewInputs() {
        var items = root ? root.querySelectorAll('.up-preview-input') : [];
        for (var i = 0; i < items.length; i++) {
            var idx = Number(items[i].getAttribute('data-index'));
            var field = items[i].getAttribute('data-preview');
            if (!(idx >= 0) || !state.preview[idx]) continue;
            var value = items[i].value;
            if (field === 'question') state.preview[idx].question = value;
            else if (field === 'options') {
                state.preview[idx].options = value.split(/\r?\n/).map(function (x) { return x.trim(); })
                    .filter(function (x) { return x !== ''; });
            } else if (field === 'answer') {
                state.preview[idx].answer = value;
            } else if (field === 'analysis') {
                state.preview[idx].analysis = value;
            } else if (field === 'tags') {
                state.preview[idx].tags = core ? core.splitList(value).slice(0, 8) : [];
            }
        }
    }

    function onCommitPreview() {
        if (!core || !window.HSPCBPackStore) return;
        readPreviewInputs();
        var ready_ = [];
        var bad = [];
        for (var i = 0; i < state.preview.length; i++) {
            var rec = core.normalizeQuestion(state.preview[i]);
            if (!rec.id) rec.id = makeId(rec.subject);
            var v = core.validateQuestion(rec);
            if (!v.ok) {
                var msgs = [];
                for (var e = 0; e < v.errors.length; e++) msgs.push(v.errors[e].message);
                bad.push({ index: i, rec: rec, reason: msgs.join('；') });
            } else {
                ready_.push(rec);
            }
        }
        for (var b = 0; b < bad.length; b++) {
            var box = root.querySelector('[data-errors-for="' + bad[b].index + '"]');
            if (box) {
                box.innerHTML = '<div class="up-msg up-msg-error">' + esc(bad[b].reason) + '</div>';
            }
        }
        if (!ready_.length) {
            notify('没有可收录的题目，请先修正标红的题目', true);
            return;
        }
        state.busy = true;
        window.HSPCBPackStore.bulkPut(ready_).then(function (n) {
            state.busy = false;
            var removed = [];
            for (var k = 0; k < state.preview.length; k++) {
                var isBad = false;
                for (var j = 0; j < bad.length; j++) {
                    if (bad[j].index === k) { isBad = true; break; }
                }
                if (!isBad) removed.push(state.preview[k]);
            }
            state.preview = bad.map(function (x) { return x.rec; });
            state.message = '已收录 ' + n + ' 题' + (state.preview.length ? '，还有 ' + state.preview.length + ' 题待修正' : '');
            state.tab = state.preview.length ? 'preview' : 'list';
            // 先刷新题库列表再重绘，否则列表面板拿到的是空快照
            refreshList().then(function () {
                render();
            });
            notify('已收录 ' + n + ' 题');
        }).catch(function (err) {
            state.busy = false;
            notify('收录失败：' + (err && err.message ? err.message : '未知错误'), true);
        });
    }

    /* ---------------- 题库 ---------------- */

    function refreshList() {
        if (!window.HSPCBPackStore) {
            state.list = [];
            return Promise.resolve();
        }
        return window.HSPCBPackStore.getAll().then(function (list) {
            state.list = list || [];
            return state.list;
        }).catch(function () {
            state.list = [];
        });
    }

    function onRemoveOne(id) {
        if (!window.HSPCBPackStore) return;
        window.HSPCBPackStore.remove(id).then(function () {
            refreshList().then(function () {
                state.message = '已删除该题';
                render();
            });
        });
    }

    function onClearAll() {
        if (!window.HSPCBPackStore) return;
        window.HSPCBPackStore.clear().then(function () {
            state.practice = null;
            // 第三轮 S6：删题包时级联清理对应图谱布局（cascade delete-orphan）
            if (graphLayoutCore && window.HSPCBStore) {
                graphLayoutCore.deletePackLayouts(window.HSPCBStore, 'default');
            }
            refreshList().then(function () {
                state.message = '题包已清空（关联图谱布局已同步清理）';
                render();
            });
        });
    }

    /** 第三轮 S5：导出/分享带公开门面元数据的题包。 */
    function onSharePack() {
        if (!core || !state.list.length) {
            notify('题库是空的，没有可分享的题目', true);
            return;
        }
        var meta = {
            public_title: (byId('up-share-title') || {}).value || '',
            public_description: (byId('up-share-desc') || {}).value || '',
            public_tags: (byId('up-share-tags') || {}).value || ''
        };
        var pack = core.buildSharedPack(state.list, meta, tagVocab);
        var json = JSON.stringify(pack, null, 2);
        var sharePayload = {
            title: pack.public_title,
            text: json
        };
        if (window.HSPCBShare && typeof window.HSPCBShare.shareOut === 'function') {
            window.HSPCBShare.shareOut(sharePayload).then(function (res) {
                state.showShareForm = false;
                state.message = res && res.ok
                    ? ('已分享「' + pack.public_title + '」（' + pack.questionCount + ' 题）')
                    : '分享载荷已生成，请手动复制保存';
                render();
            });
        } else {
            downloadText('shared-pack.json', json);
            state.showShareForm = false;
            state.message = '已下载分享题包「' + pack.public_title + '」（' + pack.questionCount + ' 题）';
            render();
        }
    }

    /** 订阅 ai:questions 与 share:received（全部先进预览页/门面卡，绝不自动入库）。 */
    function wireBusListeners() {
        if (!window.HSPCBBus || typeof window.HSPCBBus.on !== 'function') return;
        window.HSPCBBus.on('ai:questions', function (payload) {
            var incoming = payload && Array.isArray(payload.questions) ? payload.questions : [];
            if (!incoming.length) return;
            var normalized = incoming.map(function (q) {
                var rec = core ? core.normalizeQuestion(q, { source: 'ai' }) : q;
                if (Array.isArray(q.corrections)) rec.corrections = q.corrections;
                if (!rec.id) rec.id = makeId(rec.subject || 'physics');
                return rec;
            });
            state.preview = state.preview.concat(normalized);
            state.tab = 'preview';
            state.message = '收到 AI 拆题结果 ' + normalized.length + ' 题，请核对后点击「全部收录」。';
            if (root) render();
        });
        window.HSPCBBus.on('share:received', function (payload) {
            if (!core || !payload) return;
            var raw = payload.text || '';
            if (!raw) return;
            var parsed = core.parseSharedPack(raw, tagVocab);
            if (!parsed || !parsed.ok) return;
            if (!parsed.meta.public_title && payload.title) {
                parsed.meta.public_title = String(payload.title).slice(0, 20);
            }
            state.incomingShare = parsed;
            if (root) render();
        });
    }

    /* ---------------- 练习 ---------------- */

    function onPracticeOne(id) {
        if (!window.HSPCBPackStore) return;
        window.HSPCBPackStore.getById(id).then(function (q) {
            if (!q) {
                notify('找不到这道题', true);
                return;
            }
            startPractice(q);
        });
    }

    function onPracticeRandom() {
        if (!state.list.length) {
            notify('题库还是空的', true);
            return;
        }
        var pick = state.list[Math.floor(Math.random() * state.list.length)];
        startPractice(pick);
    }

    function onPracticeNext() {
        if (!state.list.length) {
            state.practice = null;
            state.tab = 'list';
            render();
            return;
        }
        var idx = 0;
        for (var i = 0; i < state.list.length; i++) {
            if (state.practice && state.list[i].id === state.practice.q.id) { idx = i + 1; break; }
        }
        var next = state.list[idx % state.list.length];
        startPractice(next);
    }

    function startPractice(q) {
        var order = [];
        for (var i = 0; i < (q.items || []).length; i++) order.push(i);
        state.practice = { q: q, order: order, result: null, responseText: '' };
        state.tab = 'practice';
        render();
    }

    function collectResponse(q) {
        if (q.qType === 'single_choice') {
            var checked = root.querySelector('input[name="up-answer"]:checked');
            return checked ? checked.value : '';
        }
        if (q.qType === 'multiple_choice') {
            var boxes = root.querySelectorAll('input[name="up-answer"]:checked');
            var out = [];
            for (var i = 0; i < boxes.length; i++) out.push(boxes[i].value);
            return out;
        }
        if (q.qType === 'true_false') {
            var radio = root.querySelector('input[name="up-answer"]:checked');
            if (!radio) return null;
            return radio.value === 'true';
        }
        if (q.qType === 'matching') {
            var selects = root.querySelectorAll('.up-match-select');
            var map = {};
            for (var j = 0; j < selects.length; j++) {
                var left = selects[j].getAttribute('data-left');
                if (selects[j].value) map[left] = selects[j].value;
            }
            return map;
        }
        if (q.qType === 'ordering') {
            return (state.practice && state.practice.order) ? state.practice.order.slice() : [];
        }
        var text = byId('up-text-answer');
        return text ? text.value : '';
    }

    function responseToText(q, response) {
        if (Array.isArray(response)) return response.join(',');
        if (typeof response === 'boolean') return response ? '正确' : '错误';
        if (response && typeof response === 'object') {
            var parts = [];
            for (var k in response) {
                if (Object.prototype.hasOwnProperty.call(response, k)) parts.push(k + '→' + response[k]);
            }
            return parts.join('；');
        }
        return String(response == null ? '' : response);
    }

    /** 判题：优先走权威内核 js/modules/judge.js（HSPCBJudge）。 */
    function judge(q, response) {
        if (window.HSPCBJudge && window.HSPCBJudge.ready) {
            return window.HSPCBJudge.judgeQuestion(q, response);
        }
        // 内核未就绪时的兜底：只判单选，其余交自评
        if (q.qType === 'single_choice') {
            var ok = String(response).trim().toUpperCase() === String(q.answer).trim().toUpperCase();
            return { correct: ok, kind: 'single_choice', reason: ok ? 'exact' : 'mismatch', expected: q.answer, received: response };
        }
        return { correct: false, kind: q.qType || 'subjective', reason: 'not_ready', expected: q.answer, received: response };
    }

    function onSubmitAnswer() {
        var p = state.practice;
        if (!p) return;
        var q = p.q;
        var response = collectResponse(q);
        if (q.qType === 'true_false' && response === null) {
            notify('先选「正确」或「错误」', true);
            return;
        }
        if (q.qType !== 'subjective' && response === '' && !Array.isArray(response)) {
            notify('还没作答', true);
            return;
        }
        var judged = judge(q, response);
        p.result = judged;
        p.responseText = responseToText(q, response);
        reportAnswer(q, judged, p.responseText);
        render();
    }

    function onSelfAssess(correct) {
        var p = state.practice;
        if (!p) return;
        var text = byId('up-text-answer');
        var response = text ? text.value : '';
        p.result = { correct: !!correct, kind: 'subjective', reason: 'self_assess', expected: p.q.answer, received: response };
        p.responseText = response;
        reportAnswer(p.q, p.result, response);
        render();
    }

    /**
     * 上报作答事件。
     * source: 'user-pack'  —— 父会话需在 mastery-tracker.js 的 applyAnswer 里按 source 过滤；
     * fromSelfAssess: true —— 当前 mastery-tracker 的 applyAnswer 第一道闸门就是该字段，
     *   带上它即可在过滤落地前就挡住官方掌握度统计（错题本不看这个字段，照常收录）。
     */
    function reportAnswer(q, judged, responseText) {
        if (!window.HSPCBBus) return;
        window.HSPCBBus.emit('exam:answered', {
            examId: q.id,
            questionId: q.id,
            subject: q.subject,
            category: q.category || '',
            knowledgePoints: q.knowledgePoints || [],
            isCorrect: judged.correct === true,
            pending: false,
            fromSelfAssess: true,
            difficulty: q.difficulty || 'medium',
            questionText: q.question,
            myAnswer: responseText,
            correctAnswer: answerInputText(q),
            options: q.options || [],
            explanation: q.analysis || '',
            source: 'user-pack',
            userPack: true
        });
    }

    function moveOrder(index, delta) {
        var p = state.practice;
        if (!p || !p.order) return;
        var target = index + delta;
        if (target < 0 || target >= p.order.length) return;
        var tmp = p.order[index];
        p.order[index] = p.order[target];
        p.order[target] = tmp;
        render();
    }

    /* ---------------- 导出贡献包 ---------------- */

    function onExport() {
        if (!core || !state.list.length) {
            notify('题库是空的，没有可导出的题目', true);
            return;
        }
        var pkg = core.buildContribPackage(state.list, { year: new Date().getFullYear() });
        if (!pkg.files.length) {
            notify('没有符合投稿格式的题目（详见导出结果）', true);
            return;
        }
        for (var i = 0; i < pkg.files.length; i++) {
            (function (file, delay) {
                setTimeout(function () { downloadText(file.filename, file.json); }, delay);
            })(pkg.files[i], i * 250);
        }
        var msg = '已导出 ' + pkg.files.length + ' 个投稿文件（每题一个 JSON，可直接放进 contrib/submissions/）';
        if (pkg.skipped.length) msg += '；跳过 ' + pkg.skipped.length + ' 题（不符合投稿 Schema）';
        state.message = msg;
        render();
        notify(msg);
    }

    /* ---------------- 对外 API ---------------- */

    function renderUserPack(container) {
        var el = container || document.getElementById('user-pack-app');
        if (!el) {
            console.warn('[user-pack] 找不到容器 #user-pack-app');
            return false;
        }
        root = el;
        if (!ready) {
            // 内核未就绪：先画占位，boot() 的 import 完成后会自动重绘
            render();
            return true;
        }
        render();
        refreshList().then(function () {
            if (state.tab === 'list') render();
        });
        return true;
    }

    function onReady(fn) {
        if (typeof fn !== 'function') return;
        if (ready) { fn(); return; }
        readyFns.push(fn);
    }

    function boot() {
        try {
            import(new URL('js/modules/user-pack-core.js', document.baseURI).href).then(function (m) {
                core = m;
                ready = true;
                wireBusListeners();
                try {
                    fetch('data/tag-vocabulary.json').then(function (r) { return r.ok ? r.json() : null; }).then(function (v) { tagVocab = v; }).catch(function () {});
                    import(new URL('js/modules/graph-layout.js', document.baseURI).href).then(function (gm) { graphLayoutCore = gm; }).catch(function () {});
                } catch (e) { /* optional */ }
                var fns = readyFns;
                readyFns = [];
                for (var i = 0; i < fns.length; i++) {
                    try { fns[i](); } catch (e) { console.warn('[user-pack] onReady 回调异常', e); }
                }
                if (root) render();
            }).catch(function (e) {
                console.warn('[user-pack] 题包内核加载失败', e);
                if (root) {
                    var html = '<div class="up-shell"><p class="up-empty">题包内核加载失败：' +
                        esc(e && e.message ? e.message : '未知错误') + '</p></div>';
                    root.innerHTML = html;
                }
            });
        } catch (e) {
            console.warn('[user-pack] 动态 import 不可用', e);
        }
    }

    boot();

    return {
        get ready() { return ready; },
        onReady: onReady,
        renderUserPack: renderUserPack,
        // 纯函数代理（便于调试与外部复用）
        parseImport: function (text, filename, defaults) {
            return core ? core.parseImport(text, filename, defaults) : { questions: [], errors: [{ line: 0, reason: '内核未就绪' }] };
        },
        validate: function (q) {
            return core ? core.validateQuestion(q) : { ok: false, errors: [{ field: '', message: '内核未就绪' }] };
        },
        buildContribPackage: function (list, opts) {
            return core ? core.buildContribPackage(list, opts) : { files: [], skipped: [] };
        },
        exportContrib: function (list, opts) {
            var pkg = core ? core.buildContribPackage(list || state.list, opts) : { files: [], skipped: [] };
            for (var i = 0; i < pkg.files.length; i++) {
                (function (file, delay) {
                    setTimeout(function () { downloadText(file.filename, file.json); }, delay);
                })(pkg.files[i], i * 250);
            }
            return pkg;
        },
        get state() { return state; }
    };
})();
