// ==UserScript==
// @name         Antigravity 文本图防变形 (禁止折行 + 横向滚动)
// @namespace    https://github.com/Penrix/userscripts
// @version      1.0.1
// @description  修复 Antigravity 网页端在手机浏览器上 ASCII 文本图与代码块强制折行变形的问题。支持 Shadow DOM 穿透、动态流式输出监听及多档字号切换。
// @author       Penrix
// @license      MIT
// @homepageURL  https://github.com/Penrix/userscripts
// @downloadURL  https://raw.githubusercontent.com/Penrix/userscripts/main/scripts/antigravity-ascii-nowrap.user.js
// @updateURL    https://raw.githubusercontent.com/Penrix/userscripts/main/scripts/antigravity-ascii-nowrap.user.js
// @match        https://antigravity.google.com/*
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_registerMenuCommand
// @run-at       document-start
// ==/UserScript==

(function () {
  'use strict';

  const STYLE_ID = 'ag-ascii-nowrap-style';
  const STORAGE_KEY = 'ag_ascii_nowrap_mode';

  // 预设档位：可在手机/电脑端油猴菜单里随时一键切换，即时生效
  const MODES = {
    normal:  { label: '标准滚动 (12px，默认)',   fontSize: '12px',  enabled: true },
    compact: { label: '紧凑视野 (10px，少滑动)', fontSize: '10px',  enabled: true },
    mini:    { label: '微缩全览 (8.5px，看全景)', fontSize: '8.5px', enabled: true },
    off:     { label: '临时关闭 (恢复网页折行)',  fontSize: '',      enabled: false },
  };

  function getMode() {
    try {
      const saved = typeof GM_getValue === 'function' ? GM_getValue(STORAGE_KEY, 'normal') : 'normal';
      return MODES[saved] ? saved : 'normal';
    } catch (_) {
      return 'normal';
    }
  }

  function setMode(mode) {
    try {
      if (typeof GM_setValue === 'function') {
        GM_setValue(STORAGE_KEY, mode);
      }
    } catch (_) {}
    applyAllStyles();
    try {
      // 给一个轻微的顶部提示，方便手机端确认切换成功
      showToast(`文本图模式已切换：${MODES[mode].label}`);
    } catch (_) {}
  }

  function buildCSS(modeKey) {
    const cfg = MODES[modeKey] || MODES.normal;
    if (!cfg.enabled) {
      return '/* Antigravity 文本图防变形已临时关闭 */';
    }

    return `
      /* 1. 核心禁折行：覆盖 pre / 代码块及所有内部高亮 span */
      pre,
      pre *,
      [data-ag-nowrap="1"],
      [data-ag-nowrap="1"] * {
        white-space: pre !important;
        word-break: normal !important;
        overflow-wrap: normal !important;
        word-wrap: normal !important;
      }

      /* 2. 开启丝滑横向滚动，并锁死最大宽度防止撑爆整个页面 */
      pre,
      [data-ag-nowrap="1"] {
        display: block !important;
        max-width: 100% !important;
        box-sizing: border-box !important;
        overflow-x: auto !important;
        overflow-y: hidden !important;
        -webkit-overflow-scrolling: touch !important;
        overscroll-behavior-x: contain !important;
        touch-action: pan-x pan-y !important;
        tab-size: 2 !important;
      }

      /* 3. 防止 flex/grid 父容器被超宽代码块撑开导致整页横移 */
      [data-ag-nowrap-parent="1"] {
        min-width: 0 !important;
        max-width: 100% !important;
      }

      /* 4. 移动端字号与行高优化（不影响桌面端原字号） */
      @media (max-width: 900px) {
        pre,
        pre code,
        [data-ag-nowrap="1"],
        [data-ag-nowrap="1"] code {
          font-size: ${cfg.fontSize} !important;
          line-height: 1.38 !important;
          font-variant-ligatures: none !important;
        }
      }
    `;
  }

  // 维护所有已注入样式的根节点（document + 各类 ShadowRoot）
  const injectedRoots = new Set();

  function injectStyleIntoRoot(root) {
    if (!root) return;
    injectedRoots.add(root);

    const container = root === document ? (document.head || document.documentElement) : root;
    if (!container) return;

    let styleEl = root.getElementById
      ? root.getElementById(STYLE_ID)
      : root.querySelector(`#${STYLE_ID}`);

    if (!styleEl) {
      styleEl = document.createElement('style');
      styleEl.id = STYLE_ID;
      container.appendChild(styleEl);
    }

    const css = buildCSS(getMode());
    if (styleEl.textContent !== css) {
      styleEl.textContent = css;
    }
  }

  function applyAllStyles() {
    injectStyleIntoRoot(document);
    for (const root of injectedRoots) {
      try {
        injectStyleIntoRoot(root);
      } catch (_) {}
    }
  }

  const BOX_DRAWING_RE = /[┌┐└┘│─├┤┬┴┼╔╗╚╝║═▼▲►◄]/;
  const MONO_FONT_RE = /mono|consolas|courier|menlo|fira|jetbrains|source code|roboto mono|sfmono/i;

  // 扫描当前节点树及开放的 Shadow DOM：
  // 1) 把 CSS 注入每个 ShadowRoot；
  // 2) 兜底识别不用 <pre> 而用等宽 <div>/<code> 渲染的文本图容器。
  function scanTree(root) {
    if (!root) return;
    injectStyleIntoRoot(root);

    const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT);
    let node = walker.nextNode();
    while (node) {
      // 递归穿透 Shadow DOM
      if (node.shadowRoot) {
        scanTree(node.shadowRoot);
      }

      const tag = node.tagName;
      if (tag === 'PRE') {
        markParentSafe(node);
      } else if (tag === 'CODE' || tag === 'DIV') {
        if (!node.closest('pre') && !node.hasAttribute('data-ag-nowrap')) {
          const text = node.textContent || '';
          if (text.includes('\n') && text.length < 30000) {
            if (tag === 'CODE' || (BOX_DRAWING_RE.test(text) && isMonospaceLeaf(node))) {
              node.setAttribute('data-ag-nowrap', '1');
              markParentSafe(node);
            }
          }
        }
      }

      node = walker.nextNode();
    }
  }

  function isMonospaceLeaf(el) {
    // 避免误标最外层的整个对话容器
    if (el.querySelector('pre, p, h1, h2, h3, ul, ol, table')) return false;
    try {
      const cs = window.getComputedStyle(el);
      return MONO_FONT_RE.test(cs.fontFamily || '');
    } catch (_) {
      return false;
    }
  }

  function markParentSafe(el) {
    let p = el.parentElement;
    for (let i = 0; i < 3 && p && p !== document.body; i++) {
      p.setAttribute('data-ag-nowrap-parent', '1');
      p = p.parentElement;
    }
  }

  function showToast(msg) {
    const id = 'ag-nowrap-toast';
    let el = document.getElementById(id);
    if (!el) {
      el = document.createElement('div');
      el.id = id;
      Object.assign(el.style, {
        position: 'fixed',
        top: '16px',
        left: '50%',
        transform: 'translateX(-50%)',
        zIndex: '2147483647',
        background: 'rgba(20, 20, 20, 0.88)',
        color: '#fff',
        padding: '8px 14px',
        borderRadius: '20px',
        fontSize: '13px',
        fontFamily: 'system-ui, -apple-system, sans-serif',
        boxShadow: '0 4px 12px rgba(0,0,0,0.25)',
        pointerEvents: 'none',
        transition: 'opacity 0.25s ease',
      });
      (document.body || document.documentElement).appendChild(el);
    }
    el.textContent = msg;
    el.style.opacity = '1';
    clearTimeout(el._timer);
    el._timer = setTimeout(() => {
      el.style.opacity = '0';
    }, 1800);
  }

  // 注册油猴菜单项
  function registerMenus() {
    if (typeof GM_registerMenuCommand !== 'function') return;
    const current = getMode();
    Object.entries(MODES).forEach(([key, cfg]) => {
      const prefix = key === current ? '✅ ' : '⬜ ';
      GM_registerMenuCommand(`${prefix}${cfg.label}`, () => setMode(key));
    });
  }

  // 节流监听 SPA 路由切换与 AI 流式输出
  let scanTimer = null;
  function scheduleScan() {
    if (scanTimer) return;
    scanTimer = setTimeout(() => {
      scanTimer = null;
      scanTree(document.body || document.documentElement);
    }, 350);
  }

  function init() {
    applyAllStyles();
    registerMenus();
    scanTree(document.body || document.documentElement);

    const observer = new MutationObserver(scheduleScan);
    observer.observe(document.documentElement, {
      childList: true,
      subtree: true,
    });
  }

  if (document.readyState === 'loading') {
    applyAllStyles();
    document.addEventListener('DOMContentLoaded', init, { once: true });
  } else {
    init();
  }
})();
