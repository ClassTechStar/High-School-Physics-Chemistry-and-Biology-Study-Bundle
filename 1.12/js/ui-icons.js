// ui-icons.js — 内联 SVG 图标集（v1.9 §4.2 / T3.1 索引化 / T3.2 自动水合）
// 目的：把「用 emoji 当图标」换成矢量图标——emoji 在 Windows 低分屏与不同字体
// 回退下像素发虚、尺寸随平台变化；SVG 走 currentColor，跟随主题与字号。
// 用法：
//   1) 静态标记：<span data-icon="exam" title="真题练习"></span>（自动注入）
//   2) 动态拼串：HSPCBIcon.svg('exam')
//   3) 查询：HSPCBIcon.names() / HSPCBIcon.exists('exam') / HSPCBIcon.families()
// T3.2：MutationObserver 监听动态插入的 [data-icon]（工具页 JS 渲染的内容）
// 自动水合，无需各页面手动调 hydrate。
// 图标路径采用 24×24 线性风格（stroke，无填充），与项目现有视觉一致。
(function () {
    'use strict';

    /* 六族分组（T3.1 索引化）：族名 → { 图标名: path 片段 } */
    var FAMILIES = {
        // 导航/结构
        nav: {
            exam: '<path d="M4 5.5A1.5 1.5 0 0 1 5.5 4H16l4 4v10.5A1.5 1.5 0 0 1 18.5 20h-13A1.5 1.5 0 0 1 4 18.5z"/><path d="M16 4v4h4"/><path d="M8 12h8M8 16h5"/>',
            notebook: '<path d="M6 3.5h11a1.5 1.5 0 0 1 1.5 1.5v14a1.5 1.5 0 0 1-1.5 1.5H6z"/><path d="M6 3.5A1.5 1.5 0 0 0 4.5 5v14A1.5 1.5 0 0 0 6 20.5"/><path d="M9 8h6M9 12h6M9 16h3"/>',
            calendar: '<rect x="3.5" y="5" width="17" height="15.5" rx="2"/><path d="M3.5 10h17M8 3.5V7M16 3.5V7"/><path d="M8 14h2M14 14h2M8 17.5h2"/>',
            home: '<path d="M4 11 12 4l8 7"/><path d="M6 10v10h12V10"/><path d="M10 20v-6h4v6"/>',
            grid: '<rect x="3.5" y="3.5" width="7" height="7" rx="1.5"/><rect x="13.5" y="3.5" width="7" height="7" rx="1.5"/><rect x="3.5" y="13.5" width="7" height="7" rx="1.5"/><rect x="13.5" y="13.5" width="7" height="7" rx="1.5"/>',
            layers: '<path d="M12 3.5 3.5 8 12 12.5 20.5 8z"/><path d="M3.5 12.5 12 17l8.5-4.5"/><path d="M3.5 16.5 12 21l8.5-4.5"/>',
            list: '<path d="M8 6h13M8 12h13M8 18h13"/><path d="M3.5 6h.01M3.5 12h.01M3.5 18h.01"/>',
            menu: '<path d="M4 7h16M4 12h16M4 17h16"/>',
            'arrow-right': '<path d="M5 12h14"/><path d="M13 6l6 6-6 6"/>',
            'arrow-left': '<path d="M19 12H5"/><path d="M11 6l-6 6 6 6"/>',
            'arrow-up': '<path d="M12 19V5"/><path d="M6 11l6-6 6 6"/>',
            'arrow-down': '<path d="M12 5v14"/><path d="M6 13l6 6 6-6"/>',
            'chevron-right': '<path d="M9 5l7 7-7 7"/>',
            'chevron-left': '<path d="M15 5l-7 7 7 7"/>',
            'chevron-up': '<path d="M5 15l7-7 7 7"/>',
            'chevron-down': '<path d="M5 9l7 7 7-7"/>',
            external: '<path d="M14 4h6v6"/><path d="M20 4 10 14"/><path d="M18 13v6.5A1.5 1.5 0 0 1 16.5 21h-11A1.5 1.5 0 0 1 4 19.5v-11A1.5 1.5 0 0 1 5.5 7H12"/>',
            link: '<path d="M9.5 14.5 14.5 9.5"/><path d="M11 6.5 13 4.5a4 4 0 0 1 5.7 5.7l-2 2"/><path d="M13 17.5l-2 2a4 4 0 0 1-5.7-5.7l2-2"/>',
            bookmark: '<path d="M6 3.5h12v17l-6-4.5-6 4.5z"/>',
            history: '<path d="M3.5 12a8.5 8.5 0 1 0 2.5-6"/><path d="M3.5 3.5V6H6"/><path d="M12 8v4l3 2"/>',
            compass: '<circle cx="12" cy="12" r="8.5"/><path d="M15.5 8.5 13.5 13.5 8.5 15.5 10.5 10.5z"/>',
            sitemap: '<rect x="9" y="3.5" width="6" height="4" rx="1"/><rect x="2.5" y="16.5" width="6" height="4" rx="1"/><rect x="15.5" y="16.5" width="6" height="4" rx="1"/><path d="M12 7.5v4M5.5 16.5V14h13v2.5"/>',
            'book-open': '<path d="M12 5.5C10 4 7.5 3.5 4 3.5v14c3.5 0 6 .5 8 2 2-1.5 4.5-2 8-2v-14c-3.5 0-6 .5-8 2z"/><path d="M12 5.5v14"/>'
        },
        // 学科
        subject: {
            atom: '<circle cx="12" cy="12" r="2"/><ellipse cx="12" cy="12" rx="9" ry="4"/><ellipse cx="12" cy="12" rx="9" ry="4" transform="rotate(60 12 12)"/><ellipse cx="12" cy="12" rx="9" ry="4" transform="rotate(120 12 12)"/>',
            flask: '<path d="M9 3.5h6"/><path d="M10 3.5v5L5.5 17a2 2 0 0 0 1.7 3h9.6a2 2 0 0 0 1.7-3L14 8.5v-5"/><path d="M7.5 14h9"/>',
            dna: '<path d="M8 3.5c0 5 8 6 8 11M16 3.5c0 5-8 6-8 11"/><path d="M8.5 20.5c0-2 1-3 3.5-3s3.5 1 3.5 3"/><path d="M9 8h6M9.5 12h5"/>',
            sigma: '<path d="M17 5H7l6 7-6 7h10"/>',
            pi: '<path d="M4 8h16"/><path d="M7 8v9a2 2 0 0 0 2 2"/><path d="M17 8v9a2 2 0 0 1-2 2"/>',
            'function': '<path d="M4 6h5M9 6c-2 5-3 10-5 12"/><path d="M9 6c2 5 3 10 5 12"/><path d="M14 12h6M17 9v6"/>',
            triangle: '<path d="M12 4 21 19H3z"/><path d="M12 9v5M12 16.5v.01"/>',
            circle: '<circle cx="12" cy="12" r="8.5"/><path d="M12 3.5V6M12 18v2.5"/>',
            wave: '<path d="M3 12c2-4 4-4 6 0s4 4 6 0 4-4 6 0"/>',
            magnet: '<path d="M6 4v8a6 6 0 0 0 12 0V4"/><path d="M6 4h4v5H6zM14 4h4v5h-4z"/>',
            ruler: '<rect x="2.5" y="9" width="19" height="6" rx="1" transform="rotate(-20 12 12)"/><path d="M7 12.8l1 2.6M11 11.3l1 2.6M15 9.8l1 2.6"/>',
            globe: '<circle cx="12" cy="12" r="8.5"/><path d="M3.5 12h17"/><path d="M12 3.5c2.5 2.3 4 5.2 4 8.5s-1.5 6.2-4 8.5c-2.5-2.3-4-5.2-4-8.5s1.5-6.2 4-8.5z"/>',
            leaf: '<path d="M5 19C5 10 10 5 19.5 4.5 20 14 15 19 6 19z"/><path d="M5 19c3-5 7-9 11-11"/>',
            microscope: '<path d="M6 18h12"/><path d="M9 18a5.5 5.5 0 1 0 4-9.5"/><path d="M11.5 4.5 15 8 11 12l-3.5-3.5z"/><path d="M8 14.5 5 17.5"/>',
            'test-tube': '<path d="M9 3.5h6"/><path d="M10 3.5v13a3 3 0 0 0 6 0v-13"/><path d="M10 11h6"/>',
            weight: '<path d="M7 8.5a3 3 0 0 1 3-3h4a3 3 0 0 1 3 3"/><rect x="4" y="8.5" width="16" height="11.5" rx="2"/>',
            gauge: '<path d="M4.5 14a7.5 7.5 0 1 1 15 0"/><path d="M12 14l4-5"/><path d="M12 14v.01"/>'
        },
        // 工具/功能
        tools: {
            tools: '<path d="M14.5 6.5a3.5 3.5 0 0 0-4.6 4.6L4.5 16.5a2 2 0 1 0 2.8 2.8l5.4-5.4a3.5 3.5 0 0 0 4.6-4.6l-2.1 2.1-2.1-2.1z"/>',
            calculator: '<rect x="5" y="3.5" width="14" height="17" rx="2"/><path d="M8 7h8"/><path d="M8.5 12h.01M12 12h.01M15.5 12h.01M8.5 15.5h.01M12 15.5h.01M15.5 15.5h.01"/>',
            search: '<circle cx="11" cy="11" r="6.5"/><path d="M16 16l4.5 4.5"/>',
            timer: '<circle cx="12" cy="13" r="7.5"/><path d="M12 9.5V13l2.5 2"/><path d="M9.5 3.5h5"/>',
            chart: '<path d="M4 20V4"/><path d="M4 20h16"/><path d="M8 16v-5M12.5 16V7M17 16v-8"/>',
            'pie-chart': '<path d="M12 3.5A8.5 8.5 0 1 0 20.5 12H12z"/><path d="M14 10V3.7A8.5 8.5 0 0 1 20.3 10z"/>',
            pen: '<path d="M4.5 19.5l4-1 10-10a2.1 2.1 0 0 0-3-3l-10 10z"/><path d="M13.5 6.5l3 3"/>',
            eraser: '<path d="M7 20h13"/><path d="M8.5 16 3.9 11.4a1.5 1.5 0 0 1 0-2.1l7.5-7.5a1.5 1.5 0 0 1 2.1 0l6 6a1.5 1.5 0 0 1 0 2.1L13 16.5H9.6z"/><path d="M9 9.5l6 6"/>',
            keyboard: '<rect x="2.5" y="7" width="19" height="10" rx="2"/><path d="M6 10.5h.01M9.5 10.5h.01M13 10.5h.01M16.5 10.5h.01M7 14h10"/>',
            camera: '<path d="M8.5 6.5 10 4h4l1.5 2.5H19A1.5 1.5 0 0 1 20.5 8v10A1.5 1.5 0 0 1 19 19.5H5A1.5 1.5 0 0 1 3.5 18V8A1.5 1.5 0 0 1 5 6.5z"/><circle cx="12" cy="13" r="3.5"/>',
            microphone: '<rect x="9" y="3.5" width="6" height="11" rx="3"/><path d="M5.5 11.5a6.5 6.5 0 0 0 13 0"/><path d="M12 18v2.5"/>',
            bulb: '<path d="M9 17.5h6"/><path d="M10 20.5h4"/><path d="M12 3.5a6 6 0 0 0-3.5 10.9V17h7v-2.6A6 6 0 0 0 12 3.5z"/>',
            puzzle: '<path d="M9 3.5h6v3a2 2 0 1 0 0 4v3H9v-3a2 2 0 1 0 0-4z"/><path d="M9 13.5H6a2 2 0 1 1 4 0M15 13.5h3a2 2 0 1 0-4 0M9 13.5v6h6v-6"/>',
            filter: '<path d="M3.5 5h17"/><path d="M6.5 12h11"/><path d="M10 19h4"/>',
            download: '<path d="M12 4v11"/><path d="M7 10.5l5 5 5-5"/><path d="M4.5 19.5h15"/>',
            upload: '<path d="M12 19V8"/><path d="M7 12.5l5-5 5 5"/><path d="M4.5 4.5h15"/>',
            translate: '<path d="M4 5h8M8 3v2c0 4-2 8-4 9"/><path d="M6 9c1.5 3 3.5 5 6 6"/><path d="M13 20l4-11 4 11M14.3 17h5.4"/>',
            box: '<path d="M12 3.5 3.5 8v8L12 20.5l8.5-4.5V8z"/><path d="M3.5 8 12 12.5 20.5 8M12 12.5v8"/>',
            palette: '<path d="M12 3.5a8.5 8.5 0 1 0 0 17c1.5 0 2-1 1.5-2-.6-1.3.3-2.5 1.7-2.5h1.8a4.5 4.5 0 0 0 4.5-4.5c0-4.4-3.9-8-9.5-8z"/><path d="M7.5 10.5v.01M11 7.5v.01M15 8.5v.01"/>',
        },
        // 状态/反馈
        status: {
            check: '<path d="M4.5 12.5l5 5 10-11"/>',
            'check-circle': '<circle cx="12" cy="12" r="8.5"/><path d="M8 12.5l2.7 2.7L16.5 9"/>',
            cross: '<path d="M6 6l12 12M18 6L6 18"/>',
            'x-circle': '<circle cx="12" cy="12" r="8.5"/><path d="M9 9l6 6M15 9l-6 6"/>',
            flag: '<path d="M6 3.5v17"/><path d="M6 4.5h11l-2.5 4L17 12.5H6"/>',
            star: '<path d="M12 3.5l2.6 5.3 5.9.9-4.2 4.1 1 5.8L12 16.9l-5.2 2.7 1-5.8-4.3-4.1 5.9-.9z"/>',
            heart: '<path d="M12 20s-7.5-4.6-7.5-9.8A4.2 4.2 0 0 1 12 7a4.2 4.2 0 0 1 7.5 3.2C19.5 15.4 12 20 12 20z"/>',
            fire: '<path d="M12 3.5c1 3-2 4.5-2 7a2 2 0 0 0 4 .3C14.5 9 17 10 17 13a5 5 0 0 1-10 0c0-4.5 3.5-6 5-9.5z"/>',
            trophy: '<path d="M7 4h10v5a5 5 0 0 1-10 0z"/><path d="M7 5H4.5v1.5A2.5 2.5 0 0 0 7 9M17 5h2.5v1.5A2.5 2.5 0 0 1 17 9"/><path d="M12 14v3.5M8.5 20.5h7M9.5 17.5h5"/>',
            info: '<circle cx="12" cy="12" r="8.5"/><path d="M12 11v5"/><path d="M12 8v.01"/>',
            warning: '<path d="M12 4 21 19.5H2.5z"/><path d="M12 10v4"/><path d="M12 16.5v.01"/>',
            shield: '<path d="M12 3.5 5 6v6c0 4.5 3 7.5 7 9 4-1.5 7-4.5 7-9V6z"/><path d="M9 12l2 2 4-4"/>',
            bolt: '<path d="M13 3 6 13.5h5L10.5 21l7.5-10.5H13z"/>',
            sparkle: '<path d="M12 4l1.8 4.7L18.5 10l-4.7 1.8L12 16.5l-1.8-4.7L5.5 10l4.7-1.3z"/><path d="M18.5 15.5l.8 2 2 .8-2 .8-.8 2-.8-2-2-.8 2-.8z"/>',
            bell: '<path d="M6 16v-5a6 6 0 0 1 12 0v5l1.5 2.5H4.5z"/><path d="M10 18.5a2 2 0 0 0 4 0"/>',
            'thumb-up': '<path d="M7 11l3.5-6.5c.4-.8 1.5-1 2.2-.4.5.4.7 1 .6 1.6L12.5 9H18a2 2 0 0 1 2 2.4l-1.3 6A2 2 0 0 1 16.7 19H7"/><rect x="3" y="11" width="4" height="8" rx="1"/>',
            'thumb-down': '<path d="M7 13l3.5 6.5c.4.8 1.5 1 2.2.4.5-.4.7-1 .6-1.6L12.5 15H18a2 2 0 0 0 2-2.4l-1.3-6A2 2 0 0 0 16.7 5H7"/><rect x="3" y="5" width="4" height="8" rx="1"/>',
            'help-circle': '<circle cx="12" cy="12" r="8.5"/><path d="M9.5 9.5A2.5 2.5 0 1 1 12 13.5v1"/><path d="M12 17v.01"/>',
            smile: '<circle cx="12" cy="12" r="8.5"/><path d="M8.5 14a4.5 4.5 0 0 0 7 0"/><path d="M9 9.5v.01M15 9.5v.01"/>'
        },
        // 操作
        actions: {
            play: '<path d="M7 4.5 19 12 7 19.5z"/>',
            pause: '<path d="M8 4.5v15M16 4.5v15"/>',
            stop: '<rect x="6" y="6" width="12" height="12" rx="1.5"/>',
            refresh: '<path d="M20 12a8 8 0 1 1-2.3-5.6"/><path d="M20 4v4h-4"/>',
            plus: '<path d="M12 5v14M5 12h14"/>',
            minus: '<path d="M5 12h14"/>',
            trash: '<path d="M4.5 6.5h15"/><path d="M8 6.5V4.5h8v2"/><path d="M6.5 6.5 7.5 20h9l1-13.5"/><path d="M10 10v6M14 10v6"/>',
            edit: '<path d="M4 20h16"/><path d="M5 16.5 15.5 6a2.1 2.1 0 0 1 3 3L8 19.5l-3.6.6z"/>',
            save: '<path d="M5 3.5h11L19.5 7v13.5h-15z"/><path d="M8 3.5V9h8V3.5"/><rect x="8" y="13" width="8" height="7.5"/>',
            copy: '<rect x="8.5" y="8.5" width="11" height="11" rx="1.5"/><path d="M15.5 8.5v-3A1.5 1.5 0 0 0 14 4H5.5A1.5 1.5 0 0 0 4 5.5V14a1.5 1.5 0 0 0 1.5 1.5h3"/>',
            share: '<circle cx="6" cy="12" r="2.5"/><circle cx="17.5" cy="5.5" r="2.5"/><circle cx="17.5" cy="18.5" r="2.5"/><path d="M8.3 10.8l7-4M8.3 13.2l7 4"/>',
            cloud: '<path d="M7 18.5h10a4 4 0 0 0 .5-8 5.5 5.5 0 0 0-10.6 1.3A3.6 3.6 0 0 0 7 18.5z"/>',
            settings: '<circle cx="12" cy="12" r="3"/><path d="M19.5 12c0-.6-.1-1.1-.2-1.6l2-1.6-2-3.4-2.4 1a7.6 7.6 0 0 0-2.7-1.6L13.8 2h-3.6l-.4 2.6a7.6 7.6 0 0 0-2.7 1.6l-2.4-1-2 3.4 2 1.6a7.6 7.6 0 0 0 0 3.2l-2 1.6 2 3.4 2.4-1a7.6 7.6 0 0 0 2.7 1.6l.4 2.6h3.6l.4-2.6a7.6 7.6 0 0 0 2.7-1.6l2.4 1 2-3.4-2-1.6c.1-.5.2-1 .2-1.6z"/>',
            zoom: '<circle cx="11" cy="11" r="6.5"/><path d="M16 16l4.5 4.5"/><path d="M8.5 11h5M11 8.5v5"/>',
            'zoom-out': '<circle cx="11" cy="11" r="6.5"/><path d="M16 16l4.5 4.5"/><path d="M8.5 11h5"/>',
            undo: '<path d="M8 5 3.5 9.5 8 14"/><path d="M3.5 9.5H14a6.5 6.5 0 0 1 0 13h-3"/>',
            redo: '<path d="M16 5l4.5 4.5L16 14"/><path d="M20.5 9.5H10a6.5 6.5 0 0 0 0 13h3"/>',
            drag: '<path d="M9 5h.01M15 5h.01M9 12h.01M15 12h.01M9 19h.01M15 19h.01"/>',
            print: '<path d="M7 8V3.5h10V8"/><rect x="4" y="8" width="16" height="8" rx="1.5"/><path d="M7 13h10v7.5H7z"/>',
            more: '<path d="M12 5.5v.01M12 12v.01M12 18.5v.01"/>',
            'send': '<path d="M21 3.5 3.5 10.5l6.5 3 3 6.5z"/><path d="M21 3.5 10 13.5"/>'
        },
        // 界面/杂项
        ui: {
            clock: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>',
            user: '<circle cx="12" cy="8" r="4"/><path d="M4.5 20.5a7.5 7.5 0 0 1 15 0"/>',
            eye: '<path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z"/><circle cx="12" cy="12" r="3"/>',
            lock: '<rect x="5" y="10.5" width="14" height="10" rx="2"/><path d="M8 10.5V7a4 4 0 0 1 8 0v3.5"/><path d="M12 14.5v2.5"/>',
            key: '<circle cx="8" cy="15.5" r="4"/><path d="M11 12.5 20 3.5"/><path d="M16.5 7l2.5 2.5M14 9.5 16 11.5"/>',
            moon: '<path d="M20 14.5A8.5 8.5 0 0 1 9.5 4 8.5 8.5 0 1 0 20 14.5z"/>',
            sun: '<circle cx="12" cy="12" r="4"/><path d="M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6l1.4 1.4M17 17l1.4 1.4M5.6 18.4 7 17M17 7l1.4-1.4"/>',
            desktop: '<rect x="3" y="4.5" width="18" height="12" rx="1.5"/><path d="M9 20.5h6M12 16.5v4"/>',
            smartphone: '<rect x="7" y="3" width="10" height="18" rx="2"/><path d="M10.5 18.5h3"/>',
            wifi: '<path d="M4 9.5a12 12 0 0 1 16 0"/><path d="M7 13a8 8 0 0 1 10 0"/><path d="M10 16.5a4 4 0 0 1 4 0"/><path d="M12 19.5v.01"/>',
            battery: '<rect x="2.5" y="8" width="17" height="8" rx="2"/><path d="M21.5 10.5v3"/><path d="M5.5 10.5v3M8.5 10.5v3M11.5 10.5v3"/>',
            folder: '<path d="M3.5 6.5A1.5 1.5 0 0 1 5 5h4.5l2 2.5H19a1.5 1.5 0 0 1 1.5 1.5v9A1.5 1.5 0 0 1 19 19.5H5A1.5 1.5 0 0 1 3.5 18z"/>',
            file: '<path d="M5.5 3.5h8L19 9v11.5h-13.5z"/><path d="M13.5 3.5V9H19"/><path d="M8.5 13h7M8.5 16.5h5"/>',
            image: '<rect x="3.5" y="5" width="17" height="14" rx="2"/><circle cx="9" cy="10" r="1.5"/><path d="M4 17l5-5 3 3 4-4 4 4"/>',
            quote: '<path d="M9.5 7c-3 1-4.5 3.5-4.5 7 0 2 1 3.5 2.7 3.5S10.5 16.3 10.5 14.7 9.4 12 7.8 12c.3-1.8 1.2-3.2 2.7-4z"/><path d="M18.5 7c-3 1-4.5 3.5-4.5 7 0 2 1 3.5 2.7 3.5s2.8-1.2 2.8-2.8S18.4 12 16.8 12c.3-1.8 1.2-3.2 2.7-4z"/>',
            loader: '<path d="M12 3v3M12 18v3M3 12h3M18 12h3M5.6 5.6l2.1 2.1M16.3 16.3l2.1 2.1M5.6 18.4l2.1-2.1M16.3 7.7l2.1-2.1"/>',
            volume: '<path d="M4 9.5h3L11.5 6v12L7 14.5H4z"/><path d="M14.5 9.5a4 4 0 0 1 0 5"/><path d="M16.5 7.5a7 7 0 0 1 0 9"/>',
            pin: '<path d="M12 21s-6-6.2-6-10.5a6 6 0 0 1 12 0C18 14.8 12 21 12 21z"/><circle cx="12" cy="10.5" r="2.2"/>',
            tag: '<path d="M3.5 12.5v-8a1 1 0 0 1 1-1h8L20.5 11 12 19.5z"/><path d="M7.5 8v.01"/>',
            at: '<circle cx="12" cy="12" r="4"/><path d="M16 12v1.5a2.5 2.5 0 0 0 5 0V12a9 9 0 1 0-3.5 7.1"/>',
            target: '<circle cx="12" cy="12" r="8.5"/><circle cx="12" cy="12" r="4.5"/><circle cx="12" cy="12" r="1"/>'
        }
    };

    /* 扁平注册表 + 族索引（T3.1：HSPCBIcon.names()/exists()） */
    var PATHS = {};
    var FAMILY_OF = {};
    Object.keys(FAMILIES).forEach(function (fam) {
        Object.keys(FAMILIES[fam]).forEach(function (name) {
            if (PATHS[name]) return; // 同名时先注册的族优先（重名校验由 check:icons 门禁做）
            PATHS[name] = FAMILIES[fam][name];
            FAMILY_OF[name] = fam;
        });
    });

    function svg(name, extraClass) {
        var body = PATHS[name];
        if (!body) return '';
        return '<span class="hspcb-i' + (extraClass ? ' ' + extraClass : '') + '" aria-hidden="true">'
            + '<svg viewBox="0 0 24 24" focusable="false">' + body + '</svg></span>';
    }

    /** 把文档里所有 <span data-icon="x"> 替换为内联 SVG（幂等）。 */
    function hydrate(root) {
        var scope = root || document;
        var nodes = scope.querySelectorAll('[data-icon]');
        for (var i = 0; i < nodes.length; i++) {
            var el = nodes[i];
            var name = el.getAttribute('data-icon');
            if (!name || !PATHS[name]) continue;
            el.innerHTML = svg(name);
            el.removeAttribute('data-icon');
            el.setAttribute('data-icon-done', name);
        }
    }

    /* T3.1 索引 API */
    function names(family) {
        if (family && FAMILIES[family]) return Object.keys(FAMILIES[family]);
        return Object.keys(PATHS);
    }
    function exists(name) { return Object.prototype.hasOwnProperty.call(PATHS, name); }
    function families() { return Object.keys(FAMILIES); }
    function familyOf(name) { return FAMILY_OF[name] || null; }

    /* T3.2 自动水合：动态插入的工具页内容（innerHTML 渲染）里的 [data-icon]
       由 MutationObserver 接管——各页面无需再手动调 hydrate()。
       合并到宏任务批量处理，避免一次大渲染触发多次全树遍历。 */
    var pendingRoots = [];
    var scheduled = false;
    function scheduleHydrate(root) {
        pendingRoots.push(root);
        if (scheduled) return;
        scheduled = true;
        setTimeout(function () {
            scheduled = false;
            var roots = pendingRoots.slice();
            pendingRoots = [];
            for (var i = 0; i < roots.length; i++) {
                try { hydrate(roots[i]); } catch (e) { /* 水合失败不阻断渲染 */ }
            }
        }, 0);
    }
    function startObserver() {
        if (typeof MutationObserver !== 'function') return; // 老浏览器：仍可手动 hydrate
        var mo = new MutationObserver(function (muts) {
            for (var i = 0; i < muts.length; i++) {
                var m = muts[i];
                for (var j = 0; j < m.addedNodes.length; j++) {
                    var n = m.addedNodes[j];
                    if (n.nodeType !== 1) continue;
                    var hasIcon = (n.hasAttribute && n.hasAttribute('data-icon'))
                        || (n.querySelector && n.querySelector('[data-icon]'));
                    if (hasIcon) {
                        scheduleHydrate(document.body || document);
                        return;
                    }
                }
            }
        });
        mo.observe(document.body || document.documentElement, { childList: true, subtree: true });
    }

    window.HSPCBIcon = {
        svg: svg,
        hydrate: hydrate,
        names: names,
        exists: exists,
        families: families,
        familyOf: familyOf,
        count: function () { return Object.keys(PATHS).length; }
    };

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', function () { hydrate(); startObserver(); });
    } else {
        hydrate();
        startObserver();
    }
})();
