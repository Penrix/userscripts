// ==UserScript==
// @name         Antigravity 文本图防变形 (禁止折行 + 横向滚动)
// @namespace    https://github.com/Penrix/userscripts
// @version      1.1.0
// @description  精准修复 Antigravity 网页端 (.md-code-surface / .line-content) 在手机浏览器上 ASCII 文本图强制折行变形的问题。内置代码块顶栏一键切换按钮（标准/紧凑/全览/原版）、GM_addStyle + 内联样式双保险，兼容 Trusted Types CSP。
// @author       Penrix
// @license      MIT
// @homepageURL  https://github.com/Penrix/userscripts
// @downloadURL  https://raw.githubusercontent.com/Penrix/userscripts/main/scripts/antigravity-ascii-nowrap.user.js
// @updateURL    https://raw.githubusercontent.com/Penrix/userscripts/main/scripts/antigravity-ascii-nowrap.user.js
// @match        https://antigravity.google.com/*
// @grant        GM_addStyle
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_registerMenuCommand
// @run-at       document-idle
// ==/UserScript==

(function () {
  'use strict';

  const STYLE_ID = 'ag-ascii-nowrap-style-v2';
  const STORAGE_KEY = 'ag_ascii_nowrap_mode_v2';
  const BTN_CLASS = 'ag-nowrap-mode-btn';

  // 4 档模式：点击代码块右上角按钮或油猴菜单均可即时切换
  const MODE_ORDER = ['normal', 'compact', 'fit', 'off'];
  const MODES = {
    normal:  { badge: '↔ 11px', label: '标准横滑 (11px，默认)',   fontSize: '11px',  enabled: true,  fit: false },
    compact: { badge: '↔ 8.5px', label: '紧凑横滑 (8.5px，少滑)', fontSize: '8.5px', enabled: true,  fit: false },
    fit:     { badge: '⊡ 全览',  label: '缩放全览 (一屏看全景)',   fontSize: '11px',  enabled: true,  fit: true  },
    off:     { badge: '↩ 原版',  label: '临时关闭 (恢复折行)',     fontSize: '',      enabled: false, fit: false },
  };

  let currentMode = loadMode();
  let gmStyleNode = null;

  function loadMode() {
    try {
      const saved = typeof GM_getValue === 'function' ? GM_getValue(STORAGE_KEY, 'normal') : 'normal';
      return MODES[saved] ? saved : 'normal';
    } catch (_) {
      return 'normal';
    }
  }

  function saveMode(mode) {
    currentMode = MODES[mode] ? mode : 'normal';
    try {
      if (typeof GM_setValue === 'function') {
        GM_setValue(STORAGE_KEY, currentMode);
      }
    } catch (_) {}
    applyEverything();
    showToast(`文本图：${MODES[currentMode].label}`);
  }

  function cycleMode() {
    const idx = MODE_ORDER.indexOf(currentMode);
    const next = MODE_ORDER[(idx + 1) % MODE_ORDER.length];
    saveMode(next);
  }

  function buildCSS(modeKey) {
    const cfg = MODES[modeKey] || MODES.normal;

    const btnCSS = `
      .${BTN_CLASS} {
        appearance: none !important;
        -webkit-appearance: none !important;
        border: 1px solid rgba(128, 128, 128, 0.35) !important;
        background: rgba(128, 128, 128, 0.12) !important;
        color: inherit !important;
        border-radius: 6px !important;
        padding: 1px 7px !important;
        font-size: 11px !important;
        line-height: 1.5 !important;
        font-family: system-ui, -apple-system, sans-serif !important;
        cursor: pointer !important;
        white-space: nowrap !important;
        flex-shrink: 0 !important;
        margin-right: 4px !important;
        user-select: none !important;
      }
      .${BTN_CLASS}[data-active="1"] {
        border-color: rgba(59, 130, 246, 0.55) !important;
        background: rgba(59, 130, 246, 0.14) !important;
      }
    `;

    if (!cfg.enabled) {
      return btnCSS;
    }

    return btnCSS + `
      /* 1. 外层 <pre> 与 .md-code-surface 保持圆角边框和顶栏固定，不整页溢出 */
      pre {
        max-width: 100% !important;
        box-sizing: border-box !important;
      }
      .md-code-surface {
        overflow: hidden !important;
        max-width: 100% !important;
        box-sizing: border-box !important;
        white-space: normal !important;
        word-break: normal !important;
      }

      /* 2. 仅让内容区 (.p-3) 开启横向丝滑滚动，顶栏 (text/@/复制/切换钮) 纹丝不动 */
      .md-code-surface > .p-3,
      .md-code-surface > div:nth-child(2) {
        overflow-x: auto !important;
        overflow-y: hidden !important;
        -webkit-overflow-scrolling: touch !important;
        overscroll-behavior-x: contain !important;
        touch-action: pan-x pan-y !important;
        max-width: 100% !important;
        box-sizing: border-box !important;
      }

      /* 3. 撑开代码行宽度，解除 flex: 1 1 0% 对单行宽度的压缩 */
      .md-code-surface .code-block,
      .md-code-surface .code-block > div,
      .md-code-surface .code-line {
        width: max-content !important;
        min-width: 100% !important;
      }

      /* 4. 核心禁折行：覆盖 .line-content 的行内 white-space: pre-wrap 和 word-break: break-word */
      .md-code-surface .line-content,
      .md-code-surface .line-content * {
        white-space: pre !important;
        word-break: normal !important;
        overflow-wrap: normal !important;
        word-wrap: normal !important;
        flex: 0 0 auto !important;
      }

      /* 5. 兜底非 .md-code-surface 的普通 <pre> 代码块 */
      pre:not(:has(.md-code-surface)),
      pre:not(:has(.md-code-surface)) * {
        white-space: pre !important;
        word-break: normal !important;
        overflow-wrap: normal !important;
      }
      pre:not(:has(.md-code-surface)) {
        overflow-x: auto !important;
        -webkit-overflow-scrolling: touch !important;
      }

      /* 6. 移动端字号与行高优化（桌面宽屏 > 900px 保持原字号） */
      @media (max-width: 900px) {
        .md-code-surface .code-block,
        .md-code-surface .code-line,
        .md-code-surface .line-content,
        .md-code-surface .line-content * {
          font-size: ${cfg.fontSize} !important;
          line-height: 1.38 !important;
          font-variant-ligatures: none !important;
        }
      }
    `;
  }

  function injectGlobalCSS() {
    const css = buildCSS(currentMode);

    // 通道 A：优先走油猴特权 GM_addStyle（绕过页面样式干扰/重构）
    if (typeof GM_addStyle === 'function') {
      try {
        if (gmStyleNode && gmStyleNode.parentNode) {
          gmStyleNode.textContent = css;
        } else {
          gmStyleNode = GM_addStyle(css);
        }
      } catch (_) {}
    }

    // 通道 B：同时在 document.head 末尾维护兜底 <style>（保证最高层叠顺序）
    const head = document.head || document.documentElement;
    if (!head) return;
    let styleEl = document.getElementById(STYLE_ID);
    if (!styleEl) {
      styleEl = document.createElement('style');
      styleEl.id = STYLE_ID;
      head.appendChild(styleEl);
    } else if (styleEl.parentElement === head && head.lastElementChild !== styleEl) {
      head.appendChild(styleEl);
    }
    if (styleEl.textContent !== css) {
      styleEl.textContent = css;
    }
  }

  // 直接对每个 .md-code-surface 做行内样式强锁 + 挂载顶栏一键切换按钮
  function patchSurfaces() {
    const cfg = MODES[currentMode] || MODES.normal;
    const isMobile = window.innerWidth <= 900;
    const surfaces = document.querySelectorAll('.md-code-surface');

    surfaces.forEach((surface) => {
      ensureHeaderButton(surface, cfg);

      const scroller = surface.children[1]; // .p-3
      const codeBlock = surface.querySelector('.code-block');
      const codeLines = surface.querySelectorAll('.code-line');
      const lineContents = surface.querySelectorAll('.line-content');

      if (!cfg.enabled) {
        // 恢复原版折行
        if (scroller) {
          scroller.style.removeProperty('overflow-x');
          scroller.style.removeProperty('overflow-y');
        }
        if (codeBlock) {
          codeBlock.style.removeProperty('width');
          codeBlock.style.removeProperty('min-width');
          codeBlock.style.removeProperty('zoom');
          codeBlock.style.removeProperty('font-size');
        }
        codeLines.forEach((cl) => {
          cl.style.removeProperty('width');
          cl.style.removeProperty('min-width');
        });
        lineContents.forEach((lc) => {
          lc.style.setProperty('white-space', 'pre-wrap');
          lc.style.setProperty('word-break', 'break-word');
          lc.style.setProperty('flex', '1 1 0%');
          lc.style.removeProperty('font-size');
          lc.style.removeProperty('line-height');
        });
        return;
      }

      // 强制开启禁折行 + 横向滚动（行内 !important，彻底免疫 Tailwind / 行内样式反扑）
      surface.style.setProperty('overflow', 'hidden', 'important');
      surface.style.setProperty('max-width', '100%', 'important');

      if (scroller) {
        scroller.style.setProperty('overflow-x', 'auto', 'important');
        scroller.style.setProperty('overflow-y', 'hidden', 'important');
        scroller.style.setProperty('-webkit-overflow-scrolling', 'touch', 'important');
        scroller.style.setProperty('overscroll-behavior-x', 'contain', 'important');
      }

      if (codeBlock) {
        codeBlock.style.setProperty('width', 'max-content', 'important');
        codeBlock.style.setProperty('min-width', '100%', 'important');
        codeBlock.style.removeProperty('zoom');
      }

      codeLines.forEach((cl) => {
        cl.style.setProperty('width', 'max-content', 'important');
        cl.style.setProperty('min-width', '100%', 'important');
      });

      lineContents.forEach((lc) => {
        lc.style.setProperty('white-space', 'pre', 'important');
        lc.style.setProperty('word-break', 'normal', 'important');
        lc.style.setProperty('overflow-wrap', 'normal', 'important');
        lc.style.setProperty('flex', '0 0 auto', 'important');
        if (isMobile) {
          lc.style.setProperty('font-size', cfg.fontSize, 'important');
          lc.style.setProperty('line-height', '1.38', 'important');
        } else {
          lc.style.removeProperty('font-size');
          lc.style.removeProperty('line-height');
        }
      });

      // 全览模式：精确计算单卡实际宽度，按比例等比缩进一屏（免滑看拓扑全局）
      if (cfg.fit && scroller && codeBlock) {
        const availW = Math.max(scroller.clientWidth - 24, 200);
        const naturalW = codeBlock.scrollWidth;
        if (naturalW > availW) {
          const ratio = Math.max(0.42, Math.min(1, availW / naturalW));
          codeBlock.style.setProperty('zoom', ratio.toFixed(3), 'important');
        }
      }
    });
  }

  function ensureHeaderButton(surface, cfg) {
    const header = surface.children[0];
    if (!header) return;

    let btn = header.querySelector(`.${BTN_CLASS}`);
    if (!btn) {
      btn = document.createElement('button');
      btn.type = 'button';
      btn.className = BTN_CLASS;
      btn.title = '点击切换文本图显示模式（标准横滑 / 紧凑横滑 / 全览 / 原版折行）';
      btn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        cycleMode();
      });

      // 插到右侧图标组最前面（@ 和复制图标左侧）
      const rightGroup = header.children[1];
      if (rightGroup) {
        rightGroup.insertBefore(btn, rightGroup.firstChild);
      } else {
        header.appendChild(btn);
      }
    }

    if (btn.textContent !== cfg.badge) {
      btn.textContent = cfg.badge;
    }
    btn.setAttribute('data-active', cfg.enabled ? '1' : '0');
  }

  function applyEverything() {
    injectGlobalCSS();
    patchSurfaces();
  }

  function showToast(msg) {
    const id = 'ag-nowrap-toast';
    let el = document.getElementById(id);
    if (!el) {
      el = document.createElement('div');
      el.id = id;
      Object.assign(el.style, {
        position: 'fixed',
        bottom: '84px',
        left: '50%',
        transform: 'translateX(-50%)',
        zIndex: '2147483647',
        background: 'rgba(20, 20, 20, 0.92)',
        color: '#fff',
        padding: '8px 16px',
        borderRadius: '999px',
        fontSize: '13px',
        fontFamily: 'system-ui, -apple-system, sans-serif',
        boxShadow: '0 4px 16px rgba(0,0,0,0.3)',
        pointerEvents: 'none',
        transition: 'opacity 0.25s ease',
        whiteSpace: 'nowrap',
      });
      (document.body || document.documentElement).appendChild(el);
    }
    el.textContent = msg;
    el.style.opacity = '1';
    clearTimeout(el._timer);
    el._timer = setTimeout(() => {
      el.style.opacity = '0';
    }, 2800);
  }

  function registerMenus() {
    if (typeof GM_registerMenuCommand !== 'function') return;
    MODE_ORDER.forEach((key) => {
      const cfg = MODES[key];
      GM_registerMenuCommand(`切换：${cfg.label}`, () => saveMode(key));
    });
  }

  let scanTimer = null;
  function schedulePatch() {
    if (scanTimer) return;
    scanTimer = setTimeout(() => {
      scanTimer = null;
      applyEverything();
    }, 250);
  }

  function boot() {
    registerMenus();
    applyEverything();

    const observer = new MutationObserver(schedulePatch);
    observer.observe(document.documentElement, {
      childList: true,
      subtree: true,
    });

    // 兜底保活：应对 Angular SPA 路由切换、延迟加载历史消息或横竖屏翻转
    window.addEventListener('resize', schedulePatch, { passive: true });
    setInterval(applyEverything, 2000);
  }

  boot();
})();
