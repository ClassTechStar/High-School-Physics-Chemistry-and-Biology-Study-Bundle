// sw.js — HSPCB Service Worker
// 版本: hspcb-v52（发布时必须递增，旧缓存随 CACHE_NAME 变更自动清理）
// 策略: 预缓存核心资源 + 运行时缓存数据文件 + 旧缓存自动清理

var CACHE_NAME = 'hspcb-v52';

// 预缓存的核心资源（HTML/CSS/核心JS）
// icons/ 下 4 个真实图标文件纳入预缓存（PWA 安装与离线启动需要，
// 且 manifest.json 的图标已从 data: URI 改为真实文件）。
// e: index.html 原 6 个内联脚本外置为 js/ 外部脚本（error-fallback /
// theme-bootstrap / csp-delegation / main-*（init/Views/nav/tools）为解析期非 defer，
// home-collapse / theme-toggle / sw-register 为 defer），全部纳入预缓存；
// 另补入 v14 遗漏的 js/csp-delegation.js（d 新增的委托中枢）。
// f: index.html 原 2 个内联 <style> 块外置为 css/responsive.css 与
// css/chinese-knowledge.css，纳入预缓存。
// 预缓存分层。安装阶段只缓存「应用壳」（HTML/CSS/核心 JS/图标），
// 其余工具脚本与演示页由页面空闲时 postMessage('warm') 后台补齐；
// 数据文件不预缓存，按 A 方案在首次使用时由运行时缓存接管。
var CORE_ASSETS = [
    'index.html',
    'manifest.json',
    'icons/icon.svg',
    'icons/icon-192.png',
    'icons/icon-512.png',
    'icons/icon-maskable-512.png',
    'css/craft.css',
    'css/icons.css',
    'css/global-search.css',
    'css/content-hub.css',
    'css/tokens.css',
    'css/style.css',
    'css/theme-dark.css',
    'css/theme-transition.css',
    'css/responsive.css',
    'css/chinese-knowledge.css',
    'js/cssom-style-bridge.js',
    'js/ui-icons.js',
    'js/importmap.json',
    'js/modules/time-format.js',
    'js/error-fallback.js',
    'js/caps-log-runtime.js',
    'js/theme-bootstrap.js',
    'js/common-utils.js',
    'js/progress.js',
    'js/csp-delegation.js',
    'js/tick-bus.js',
    'js/boot-guard.js',
    'js/pwa-install.js',
    'js/notification-center.js',
    'js/schedule-engine.js',
    'js/speech-service.js',
    'js/theme-loader.js',
    'js/deep-link.js',
    'js/dashboard-widgets.js',
    'js/mastery-tracker.js',
    'js/modules/mastery.js',
    'js/modules/text.js',
    'js/modules/sm2.js',
    'js/modules/popup-position.js',
    'js/modules/log-ring.js',
    'js/modules/deprecation.js',
    'js/modules/breadcrumb.js',
    'js/modules/recents.js',
    'js/modules/raf-guard.js',
    'js/modules/capabilities.js',
    'js/modules/fsrs.js',
    'js/modules/prereq-graph.js',
    'js/modules/diagnosis.js',
    'js/modules/similarity.js',
    'js/modules/variation.js',
    'js/modules/judge-numeric.js',
    'js/modules/judge-expression.js',
    'js/modules/judge-numberline.js',
    'js/modules/judge-graph.js',
    'js/modules/chem3d.js',
    'js/modules/energy-ledger.js',
    'js/modules/physics-models.js',
    'js/modules/physics-traps.js',
    'js/modules/physics-anim.js',
    'js/modules/math-keyboard.js',
    'js/modules/graph-board.js',
    'js/modules/math-expr.js',
    'js/modules/pdb.js',
    'js/lab.js',
    'css/lab.css',
    'vendor/3dmol/3Dmol-min.js',
    'lab.html',
    'play-to-learn.html',
    'play-to-learn-en.html',
    'games/registry.json',
    'games/projectile-delivery/index.html',
    'games/projectile-delivery/game.js',
    'games/projectile-delivery/game.css',
    'games/redox-race/index.html',
    'games/redox-race/game.js',
    'games/redox-race/game.css',
    'js/modules/judge.js',
    'js/judge-runtime.js',
    'js/modules/ai-protocol.js',
    'js/modules/ai-crypto.js',
    'js/modules/ai-pipeline.js',
    'js/modules/tag-vocab.js',
    'js/modules/graph-layout.js',
    'prompts/question-gen.txt',
    'prompts/question-gen-lite.txt',
    'prompts/ocr-correction.txt',
    'prompts/tag-suggest.txt',
    'prompts/README.md',
    'js/ai-providers.js',
    'js/ai-ingest.js',
    'css/ai-ingest.css',
    'js/modules/challenge-picker.js',
    'js/random-challenge.js',
    'js/daily-goal.js',
    'css/random-challenge.css',
    'css/user-pack.css',
    'js/user-pack-storage.js',
    'js/user-pack.js',
    'js/storage-migration.js',
    'js/modules/user-pack-core.js',
    'js/share-service.js',
    'js/modules/share-params.js',
    'js/data-sync.js',
    'js/settings-center.js',
    'js/automation.js',
    'js/plugin-loader.js',
    'css/platform.css',
    'css/themes/sepia.css',
    'css/themes/liquid-glass.css',
    'js/liquid-glass.js',
    'js/demo-mode.js',
    'js/update-check.js',
    'update-manifest.json',
    'plugins/index.json',
    'plugins/example/hspcb-plugin.json',
    'plugins/example/example.js',
    'js/main-init.js',
    'js/main-views.js',
    'js/main-nav.js',
    'js/main-tools.js',
    'js/content-hub.js',
    'js/home-collapse.js',
    'js/theme-toggle.js',
    'js/sw-register.js',
    'js/lazy-loader.js',
    'js/app.js'
];

// 后台补齐（idle 时由 sw-register.js 发 warm 消息）：工具脚本与打印样式。
// v1.9：演示/展示页（presentation / promo / showcase / md3）已移出预缓存 —— 学生
// 用户的离线预算不该花在评委演示页上；需要离线看时联网访问一次即由运行时缓存接管。
// 不包含 DATA_ASSETS —— 数据按需加载，避免「没打开工具也下载全部题库」。
var DEFERRED_ASSETS = [
    'css/print-report.css',
    'css/study-plan-print.css',
    'css/knowledge-card-print.css',
    'css/print-notebook.css',
    'css/print-exam-paper.css',
    'js/app-chemistry.js',
    'js/app-physics.js',
    'js/app-biology.js',
    'js/app-exam.js',
    'js/enhanced-tools.js',
    'js/content.js',
    'js/comprehensive-data.js',
    'js/exam-review-system.js',
    'js/platform-system.js',
    'js/missing-tools-part2.js',
    'js/guangdong-features.js',
    'js/study-enhanced.js',
    'js/visual-enhanced.js',
    'js/auxiliary-tools.js',
    'js/math-tools.js',
    'js/chinese-tools.js',
    'js/spaced-repetition.js',
    'js/error-notebook.js',
    'js/mock-exam.js',
    'js/global-search.js',
    'js/chinese-sentence-correction.js',
    'js/physics-wave-optics.js',
    'js/chemistry-3d-molecules.js',
    'js/biology-cell-division.js',
    'js/study-dashboard.js',
    'js/onboarding.js',
    'js/english-vocabulary.js',
    'js/game-scratchpad.js',
    'js/learning-tools.js',
    'js/open-answer-trainer.js',
    'js/english-tools.js',
    'js/study-tools-v2.js',
    'js/study-tools-enhanced.js',
    'js/interactive-physics-bio.js',
    'js/interactive-chemistry.js',
    'js/subject-gap-1.js',
    'js/subject-gap-2.js',
    'js/subject-gap-3.js',
    'js/gamification-system.js',
    'js/data-analysis-enhanced.js',
    'js/utility-tools-v2.js',
    'js/learning-path-recommender.js'
];

// 数据文件（运行时按需缓存）
// situational.json 与 tech-frontiers.json 经全仓核查无任何运行时
// 消费方（对应功能跑的是 js/ 内硬编码数据），已归档至 data/_archive/ 并从本清单移除；
// knowledgePoints-thesaurus.json 已由 learning-path-recommender.js 接线（），保留。
var DATA_ASSETS = [
    'data/exam/index.json',
    'data/exam/physics.json',
    'data/exam/chemistry.json',
    'data/exam/biology.json',
    'data/exam/math.json',
    'data/exam/chinese.json',
    'data/exam/english.json',
    'data/framework-questions.json',
    'data/answer-templates.json',
    'data/cross-subject.json',
    'data/variation-bank.json',
    'data/knowledgePoints-thesaurus.json',
    'data/tag-vocabulary.json',
    'data/physics/knowledge.json',
    'data/chemistry/knowledge.json',
    'data/biology/knowledge.json',
    'data/math/knowledge.json',
    'data/chinese/knowledge.json',
    'data/english/knowledge.json',
    'data/english/vocab.json',
    'data/math/formulas.json',
    'data/shared/model-cards.json',
    'data/shared/confusions.json',
    'data/chinese/virtual-words.json',
    'data/chinese/topics.json',
    'data/english/sentence-patterns.json',
    'data/english/listening-scenes.json',
    'data/chemistry/equations.json',
    'data/schedules/study-example.json'
];

// 安装：预缓存核心资源
self.addEventListener('install', function (event) {
    event.waitUntil(
        caches.open(CACHE_NAME).then(function (cache) {
            // 使用 addAll 但容错：单个文件失败不影响整体
            return Promise.all(
                CORE_ASSETS.map(function (url) {
                    return cache.add(url).catch(function (err) {
                        console.warn('SW: 缓存失败 ' + url, err);
                    });
                })
            );
        }).then(function () {
            // 跳过等待，立即激活
            return self.skipWaiting();
        })
    );
});

// 激活：清理旧缓存
self.addEventListener('activate', function (event) {
    event.waitUntil(
        caches.keys().then(function (cacheNames) {
            return Promise.all(
                cacheNames.map(function (cacheName) {
                    if (cacheName !== CACHE_NAME) {
                        console.log('SW: 清理旧缓存 ' + cacheName);
                        return caches.delete(cacheName);
                    }
                })
            );
        }).then(function () {
            // 立即控制所有客户端
            return self.clients.claim();
        })
    );
});

// 请求拦截：导航请求网络优先，静态资源缓存优先
self.addEventListener('fetch', function (event) {
    var request = event.request;

    // 只处理 GET 请求
    if (request.method !== 'GET') return;

    var url = new URL(request.url);

    // 同源请求才处理
    if (url.origin !== self.location.origin) return;

    // 导航请求（HTML页面）：网络优先，确保 index.html 变更立即生效
    if (request.mode === 'navigate') {
        event.respondWith(
            fetch(request).then(function (response) {
                if (response && response.status === 200) {
                    var responseClone = response.clone();
                    caches.open(CACHE_NAME).then(function (cache) {
                        cache.put(request, responseClone);
                    });
                }
                return response;
            }).catch(function () {
                return caches.match(request).then(function (cached) {
                    return cached || caches.match('index.html');
                });
            })
        );
        return;
    }

    // 数据文件 与 CSS：网络优先（保证数据/样式最新），失败回退缓存
    var isDataFile = DATA_ASSETS.some(function (dataUrl) {
        return url.pathname.indexOf(dataUrl) !== -1;
    });

    if (isDataFile || /\.css(\?|$)/.test(url.pathname)) {
        event.respondWith(
            fetch(request).then(function (response) {
                if (response && response.status === 200) {
                    var responseClone = response.clone();
                    caches.open(CACHE_NAME).then(function (cache) {
                        cache.put(request, responseClone);
                    });
                }
                return response;
            }).catch(function () {
                return caches.match(request).then(function (cached) {
                    if (cached) return cached;
                    if (isDataFile) {
                        return new Response('{"error":"离线且无缓存"}', {
                            headers: { 'Content-Type': 'application/json' }
                        });
                    }
                    return new Response('', { status: 504, statusText: 'offline' });
                });
            })
        );
        return;
    }

    // 静态资源：缓存优先，网络回退
    event.respondWith(
        caches.match(request).then(function (cached) {
            if (cached) return cached;
            return fetch(request).then(function (response) {
                if (response && response.status === 200 && response.type === 'basic') {
                    var responseClone = response.clone();
                    caches.open(CACHE_NAME).then(function (cache) {
                        cache.put(request, responseClone);
                    });
                }
                return response;
            });
        })
    );
});

// 后台补齐 DEFERRED_ASSETS。页面 idle 时发 warm 消息触发；
// 分批缓存（每批 6 个）避免一次性打满网络/长任务；已缓存则跳过（幂等）。
function warmDeferred() {
    return caches.open(CACHE_NAME).then(function (cache) {
        var queue = DEFERRED_ASSETS.slice();
        function next() {
            if (!queue.length) return Promise.resolve();
            var batch = queue.splice(0, 6);
            return Promise.all(batch.map(function (url) {
                return cache.match(url).then(function (hit) {
                    if (hit) return null;
                    return cache.add(url).catch(function (err) {
                        console.warn('SW: 后台补齐失败 ' + url, err);
                    });
                });
            })).then(next);
        }
        return next();
    });
}

// 消息监听：支持手动更新 + 后台补齐
self.addEventListener('message', function (event) {
    if (event.data && event.data.action === 'warm') {
        event.waitUntil(warmDeferred());
        return;
    }
    if (event.data && event.data.action === 'skipWaiting') {
        self.skipWaiting();
    }
});
