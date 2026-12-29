// tag-vocab.js — 闭集标签词表校验、自动建议与本地频次检索（第三轮 S4，ESM 纯函数）
//
// 单一来源：浏览器端（ai-ingest / user-pack / app-exam）与 Node 门禁（check-tag-vocab /
// check-question-type-lint / validate-contrib）共用同一份纯函数。
// 原则：
//   · 标签只做检索与归类入口，不作排行攀比；
//   · 所有自动生成的标签都是「建议」，入库前必须经人工确认；
//   · 不碰 DOM、不碰存储、不发起网络请求。

/** 默认最多为单题建议的标签数。 */
export var MAX_TAGS_PER_QUESTION = 3;

/** 默认公开题包最多携带的标签数（S5）。 */
export var MAX_PUBLIC_TAGS = 3;

/** 从词表 JSON 提取合法标签名数组与集合。 */
export function extractTagSet(vocab) {
    var list = (vocab && Array.isArray(vocab.tags)) ? vocab.tags : (Array.isArray(vocab) ? vocab : []);
    var names = [];
    var seen = new Set();
    for (var i = 0; i < list.length; i++) {
        var item = list[i];
        var name = typeof item === 'string' ? item.trim() : String(item && item.name || '').trim();
        if (!name || seen.has(name)) continue;
        seen.add(name);
        names.push(name);
    }
    return { names: names, set: seen };
}

/** 校验一组标签是否全部在闭集词表内。 */
export function validateTags(tags, vocab) {
    var arr = Array.isArray(tags) ? tags : [];
    var info = extractTagSet(vocab);
    var valid = [];
    var invalid = [];
    for (var i = 0; i < arr.length; i++) {
        var t = String(arr[i] == null ? '' : arr[i]).trim();
        if (!t) continue;
        if (info.set.has(t)) {
            if (valid.indexOf(t) === -1) valid.push(t);
        } else {
            invalid.push(t);
        }
    }
    return { ok: invalid.length === 0, valid: valid, invalid: invalid };
}

/**
 * 为单道题保守建议闭集标签（仅依据显式字段与关键词，确定性可复现）。
 * 不会修改原题对象；返回的均为词表内合法标签名。
 */
export function suggestTags(question, vocab, maxCount) {
    var q = question && typeof question === 'object' ? question : {};
    var limit = Number(maxCount) > 0 ? Number(maxCount) : MAX_TAGS_PER_QUESTION;
    var entries = (vocab && Array.isArray(vocab.tags)) ? vocab.tags : [];
    var info = extractTagSet(vocab);

    // 若题目已带显式合法标签，优先保留
    var chosen = [];
    if (Array.isArray(q.tags)) {
        for (var i = 0; i < q.tags.length; i++) {
            var tv = String(q.tags[i] == null ? '' : q.tags[i]).trim();
            if (tv && info.set.has(tv) && chosen.indexOf(tv) === -1) chosen.push(tv);
            if (chosen.length >= limit) return chosen;
        }
    }

    var kpText = Array.isArray(q.knowledgePoints) ? q.knowledgePoints.join(' ') : String(q.kp || '');
    var hay = [
        kpText,
        String(q.category || ''),
        String(q.type || ''),
        String(q.question || ''),
        String(q.difficulty || '')
    ].join(' ');

    var scored = [];
    for (var j = 0; j < entries.length; j++) {
        var e = entries[j];
        if (!e || !e.name || chosen.indexOf(e.name) !== -1) continue;
        var kws = Array.isArray(e.keywords) ? e.keywords : [];
        var score = 0;
        for (var k = 0; k < kws.length; k++) {
            var kw = String(kws[k] || '').trim();
            if (!kw) continue;
            if (kpText && kpText.indexOf(kw) !== -1) score += 3;
            else if (String(q.category || '').indexOf(kw) !== -1) score += 2;
            else if (hay.indexOf(kw) !== -1) score += 1;
        }
        // 难度与年份的保守映射
        if (e.name === '基础巩固' && q.difficulty === 'easy') score += 2;
        if (e.name === '中等提升' && q.difficulty === 'medium') score += 2;
        if (e.name === '压轴突破' && q.difficulty === 'hard') score += 2;
        if (e.name === '高考真题' && Number(q.year) >= 2018 && Number(q.year) <= 2026) score += 1;
        if (score > 0) scored.push({ name: e.name, score: score, order: j });
    }

    scored.sort(function (a, b) {
        if (b.score !== a.score) return b.score - a.score;
        return a.order - b.order;
    });

    for (var m = 0; m < scored.length && chosen.length < limit; m++) {
        chosen.push(scored[m].name);
    }
    return chosen;
}

/** 取题目的有效标签：有显式合法 tags 则用显式，否则用确定性建议。 */
export function resolveEffectiveTags(question, vocab) {
    var q = question && typeof question === 'object' ? question : {};
    var info = extractTagSet(vocab);
    if (Array.isArray(q.tags) && q.tags.length) {
        var valid = [];
        for (var i = 0; i < q.tags.length; i++) {
            var t = String(q.tags[i] == null ? '' : q.tags[i]).trim();
            if (t && info.set.has(t) && valid.indexOf(t) === -1) valid.push(t);
        }
        if (valid.length) return { tags: valid, explicit: true };
    }
    return { tags: suggestTags(q, vocab, MAX_TAGS_PER_QUESTION), explicit: false };
}

/**
 * 统计本地标签使用频次（按频次降序，同频按词表顺序；只作检索入口）。
 * @returns {Array<{name: string, count: number, category: string}>}
 */
export function countTagFrequencies(items, vocab, opts) {
    var list = Array.isArray(items) ? items : [];
    var entries = (vocab && Array.isArray(vocab.tags)) ? vocab.tags : [];
    var includeZero = !!(opts && opts.includeZero);
    var catMap = {};
    var orderMap = {};
    for (var i = 0; i < entries.length; i++) {
        catMap[entries[i].name] = entries[i].category || '';
        orderMap[entries[i].name] = i;
    }
    var counts = {};
    for (var j = 0; j < list.length; j++) {
        var resolved = resolveEffectiveTags(list[j], vocab).tags;
        for (var k = 0; k < resolved.length; k++) {
            var name = resolved[k];
            counts[name] = (counts[name] || 0) + 1;
        }
    }
    var keys = includeZero ? entries.map(function (e) { return e.name; }) : Object.keys(counts);
    var out = keys.map(function (name) {
        return { name: name, count: counts[name] || 0, category: catMap[name] || '' };
    });
    out.sort(function (a, b) {
        if (b.count !== a.count) return b.count - a.count;
        return (orderMap[a.name] || 0) - (orderMap[b.name] || 0);
    });
    return out;
}

/**
 * 按选中的标签多选筛选题目（正交于学科/章节/难度）。
 * mode: 'all'（交集，默认）| 'any'（并集）。
 */
export function filterByTags(items, selectedTags, vocab, mode) {
    var list = Array.isArray(items) ? items : [];
    var wanted = Array.isArray(selectedTags)
        ? selectedTags.map(function (t) { return String(t || '').trim(); }).filter(Boolean)
        : [];
    if (!wanted.length) return list.slice();
    var useAny = mode === 'any';
    var out = [];
    for (var i = 0; i < list.length; i++) {
        var tags = resolveEffectiveTags(list[i], vocab).tags;
        var matched = useAny
            ? wanted.some(function (w) { return tags.indexOf(w) !== -1; })
            : wanted.every(function (w) { return tags.indexOf(w) !== -1; });
        if (matched) out.push(list[i]);
    }
    return out;
}
