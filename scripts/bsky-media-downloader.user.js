// ==UserScript==
// @name         Bluesky 媒体原图/视频下载器
// @namespace    https://github.com/Penrix/userscripts
// @version      1.2.0
// @description  为 Bluesky (bsky.app) 帖子操作栏注入一键下载按钮：支持原图/原视频（AT Protocol com.atproto.sync.getBlob）、CDN 高清大图回退及 GIF 下载，适配桌面与手机 Edge / Android Tampermonkey 深浅色主题，无外部依赖。
// @author       Penrix
// @license      MIT
// @homepageURL  https://github.com/Penrix/userscripts
// @downloadURL  https://raw.githubusercontent.com/Penrix/userscripts/main/scripts/bsky-media-downloader.user.js
// @updateURL    https://raw.githubusercontent.com/Penrix/userscripts/main/scripts/bsky-media-downloader.user.js
// @match        https://bsky.app/*
// @grant        GM_xmlhttpRequest
// @grant        GM_addStyle
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_registerMenuCommand
// @connect      public.api.bsky.app
// @connect      bsky.social
// @connect      plc.directory
// @connect      cdn.bsky.app
// @connect      video.bsky.app
// @connect      media.tenor.com
// @connect      *
// @run-at       document-idle
// ==/UserScript==

(function () {
  'use strict';

  const BTN_CLASS = 'penrix-bsky-dl-btn';
  const TOAST_ID = 'penrix-bsky-dl-toast';
  const STORAGE_PREFER_BLOB = 'penrix_bsky_dl_prefer_blob_v1';
  const STORAGE_DL_HISTORY = 'penrix_bsky_dl_history_v1';
  const STORAGE_SUBFOLDER = 'penrix_bsky_dl_subfolder_v1';
  const BATCH_BTN_ID = 'penrix-bsky-batch-btn';
  const BATCH_BAR_ID = 'penrix-bsky-batch-bar';
  const BATCH_PAGE_LIMIT = 5;
  const BATCH_ITEM_DELAY_MS = 1500;
  const BATCH_PAGE_DELAY_MS = 1200;
  const MAX_HISTORY_KEYS = 5000;
  const RE_DOWNLOAD_CONFIRM_MS = 3000;
  const WRAP_CLASS = 'penrix-bsky-dl-wrap';
  const ROW_CLASS = 'penrix-bsky-dl-row';
  const LEFT_CLASS = 'penrix-bsky-dl-left';
  const RIGHT_CLASS = 'penrix-bsky-dl-right';
  const PUBLIC_API = 'https://public.api.bsky.app';
  const FALLBACK_PDS = 'https://bsky.social';

  // 内存缓存：降低重复请求
  const pdsCache = new Map();
  const postCache = new Map();
  const failedItemsMap = new Map();
  const reDownloadConfirmMap = new Map();
  let dlHistoryList = [];
  let dlHistorySet = new Set();
  let batchRunning = false;
  let batchAbort = false;

  function isSubfolderEnabled() {
    try {
      const raw = localStorage.getItem(STORAGE_SUBFOLDER);
      if (raw === null) return true; // 默认开启按作者分目录
      return raw !== '0' && raw !== 'false';
    } catch (_) {
      return true;
    }
  }

  function getCurrentProfileActor() {
    const m = location.pathname.match(/^\/profile\/([^/?#]+)\/?$/);
    if (!m || !m[1]) return null;
    try {
      return decodeURIComponent(m[1]).trim();
    } catch (_) {
      return m[1].trim();
    }
  }

  function loadDlHistory() {
    try {
      const raw = localStorage.getItem(STORAGE_DL_HISTORY);
      if (!raw) return;
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        dlHistoryList = parsed.filter((k) => typeof k === 'string' && k).slice(-MAX_HISTORY_KEYS);
        dlHistorySet = new Set(dlHistoryList);
      }
    } catch (_) {}
  }

  function saveDlHistory() {
    try {
      if (dlHistoryList.length > MAX_HISTORY_KEYS) {
        dlHistoryList = dlHistoryList.slice(-MAX_HISTORY_KEYS);
        dlHistorySet = new Set(dlHistoryList);
      }
      localStorage.setItem(STORAGE_DL_HISTORY, JSON.stringify(dlHistoryList));
    } catch (_) {}
  }

  function addHistoryKey(key) {
    if (!key || dlHistorySet.has(key)) return;
    dlHistorySet.add(key);
    dlHistoryList.push(key);
  }

  function getPostRefKey(ref) {
    if (!ref || !ref.actor || !ref.rkey) return '';
    return `post:${String(ref.actor).toLowerCase()}/${String(ref.rkey)}`;
  }

  function getItemHistoryKey(item) {
    if (!item) return '';
    if (item.cid) return `blob:${item.did || ''}/${item.rkey || ''}/${item.cid}`;
    if (item.directUrl) return `url:${item.directUrl}`;
    return `item:${item.did || item.handle || ''}/${item.rkey || ''}/${item.index || 1}`;
  }

  function markPostDownloaded(ref, items) {
    const pKey = getPostRefKey(ref);
    if (pKey) addHistoryKey(pKey);
    if (Array.isArray(items)) {
      for (const it of items) addHistoryKey(getItemHistoryKey(it));
    }
    saveDlHistory();
  }

  function syncDownloadedVisual(btn, postEl) {
    const ref = extractPostRef(postEl);
    if (!ref) return;
    const pKey = getPostRefKey(ref);
    const hasFailed = pKey && failedItemsMap.has(pKey) && failedItemsMap.get(pKey).length > 0;
    if (hasFailed) {
      btn.setAttribute('data-failed', '1');
      btn.removeAttribute('data-downloaded');
      btn.title = `有 ${failedItemsMap.get(pKey).length} 个媒体下载失败，点击仅重试失败项`;
      return;
    }
    btn.removeAttribute('data-failed');
    if (dlHistorySet.has(pKey)) {
      btn.setAttribute('data-downloaded', '1');
      btn.title = '已下载过（3 秒内连点两次可重新下载）';
    } else {
      btn.removeAttribute('data-downloaded');
      btn.title = '下载帖子图片 / 视频（优先原文件 getBlob）';
    }
  }

  let preferOriginalBlob = loadPref(STORAGE_PREFER_BLOB, true);

  function loadPref(key, fallback) {
    try {
      if (typeof GM_getValue === 'function') {
        const val = GM_getValue(key, fallback);
        return typeof val === 'boolean' ? val : fallback;
      }
    } catch (_) {}
    return fallback;
  }

  function savePref(key, val) {
    try {
      if (typeof GM_setValue === 'function') {
        GM_setValue(key, val);
      }
    } catch (_) {}
  }

  function injectStyle() {
    const css = `
      .${ROW_CLASS} {
        display: flex !important;
        flex-direction: row !important;
        flex-wrap: nowrap !important;
        justify-content: space-between !important;
        align-items: center !important;
        gap: 0px !important;
        width: 100% !important;
      }
      .${LEFT_CLASS},
      .${RIGHT_CLASS} {
        display: contents !important;
      }
      .${LEFT_CLASS} > * {
        flex: 0 0 auto !important;
      }
      .${LEFT_CLASS} > *:empty {
        display: none !important;
      }
      .${WRAP_CLASS} {
        display: flex;
        align-items: stretch;
        justify-content: center;
        flex: 0 0 auto;
        width: 28px;
        height: 28px;
        box-sizing: border-box;
        margin: 0;
        padding: 0;
      }
      .${BTN_CLASS} {
        appearance: none;
        -webkit-appearance: none;
        display: flex;
        align-items: center;
        justify-content: center;
        flex: 0 0 auto;
        width: 28px;
        height: 28px;
        padding: 5px;
        margin: 0;
        border: none;
        border-radius: 999px;
        background: transparent;
        color: var(--penrix-bsky-dl-color, rgb(66, 87, 108));
        opacity: 1;
        cursor: pointer;
        box-sizing: border-box;
        touch-action: manipulation;
        -webkit-tap-highlight-color: transparent;
        transition: background-color 0.15s ease, color 0.15s ease, opacity 0.15s ease;
      }
      .${BTN_CLASS}:hover,
      .${BTN_CLASS}:active {
        opacity: 1;
        background-color: rgba(16, 131, 254, 0.12);
        color: #1083fe;
      }
      .${BTN_CLASS}[data-state="loading"] {
        opacity: 1;
        color: #1083fe;
        pointer-events: none;
      }
      .${BTN_CLASS}[data-state="done"] {
        opacity: 1;
        color: #22c55e;
      }
      .${BTN_CLASS}[data-downloaded="1"][data-state="idle"] {
        color: #16a34a;
        opacity: 0.92;
      }
      .${BTN_CLASS}[data-downloaded="1"][data-state="idle"]:hover,
      .${BTN_CLASS}[data-downloaded="1"][data-state="idle"]:active {
        background-color: rgba(22, 163, 74, 0.12);
        color: #15803d;
      }
      .${BTN_CLASS}[data-failed="1"][data-state="idle"] {
        color: #d97706;
        opacity: 1;
      }
      .${BTN_CLASS}[data-state="error"] {
        opacity: 1;
        color: #ef4444;
      }
      .${BTN_CLASS} svg {
        width: 18px;
        height: 18px;
        display: block;
      }
      @keyframes penrix-bsky-spin {
        from { transform: rotate(0deg); }
        to { transform: rotate(360deg); }
      }
      .${BTN_CLASS}[data-state="loading"] svg {
        animation: penrix-bsky-spin 0.9s linear infinite;
      }
      .${BTN_CLASS}-count {
        font-size: 11px;
        font-weight: 600;
        line-height: 1;
        margin-left: 2px;
        font-family: system-ui, -apple-system, sans-serif;
      }
      #${TOAST_ID} {
        position: fixed;
        bottom: 84px;
        left: 50%;
        transform: translateX(-50%);
        z-index: 2147483647;
        max-width: 88vw;
        background: rgba(18, 22, 28, 0.92);
        color: #f8fafc;
        padding: 8px 16px;
        border-radius: 999px;
        font-size: 13px;
        line-height: 1.4;
        font-family: system-ui, -apple-system, sans-serif;
        box-shadow: 0 6px 20px rgba(0, 0, 0, 0.32);
        pointer-events: none;
        opacity: 0;
        transition: opacity 0.22s ease;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
      }
      #${TOAST_ID}[data-show="1"] {
        opacity: 1;
      }
      #${BATCH_BTN_ID} {
        position: fixed;
        left: 14px;
        bottom: 72px;
        z-index: 2147483638;
        height: 34px;
        padding: 0 12px;
        border: 1px solid rgba(16, 131, 254, 0.28);
        border-radius: 999px;
        background: rgba(255, 255, 255, 0.94);
        color: #1083fe;
        font-size: 12px;
        font-weight: 700;
        font-family: system-ui, -apple-system, sans-serif;
        box-shadow: 0 4px 14px rgba(0, 0, 0, 0.16);
        display: none;
        align-items: center;
        gap: 4px;
        cursor: pointer;
        touch-action: manipulation;
        -webkit-tap-highlight-color: transparent;
      }
      #${BATCH_BTN_ID}[data-show="1"] { display: inline-flex; }
      #${BATCH_BTN_ID}[data-running="1"] {
        background: #1083fe;
        color: #ffffff;
      }
      #${BATCH_BAR_ID} {
        position: fixed;
        left: 12px;
        right: 12px;
        bottom: 72px;
        z-index: 2147483644;
        background: rgba(18, 22, 28, 0.94);
        color: #f8fafc;
        border-radius: 14px;
        padding: 10px 12px;
        font-size: 12px;
        font-family: system-ui, -apple-system, sans-serif;
        box-shadow: 0 8px 24px rgba(0, 0, 0, 0.32);
        display: none;
        align-items: center;
        justify-content: space-between;
        gap: 10px;
      }
      #${BATCH_BAR_ID}[data-show="1"] { display: flex; }
      #${BATCH_BAR_ID} .pb-text {
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
        flex: 1 1 auto;
      }
      #${BATCH_BAR_ID} .pb-stop {
        border: none;
        border-radius: 8px;
        padding: 5px 10px;
        background: #ef4444;
        color: #fff;
        font-size: 12px;
        font-weight: 700;
        cursor: pointer;
        flex: 0 0 auto;
      }
    `;

    if (typeof GM_addStyle === 'function') {
      try {
        GM_addStyle(css);
        return;
      } catch (_) {}
    }

    const head = document.head || document.documentElement;
    if (!head || document.getElementById('penrix-bsky-dl-style')) return;
    const style = document.createElement('style');
    style.id = 'penrix-bsky-dl-style';
    style.textContent = css;
    head.appendChild(style);
  }

  function svgIcon(state) {
    if (state === 'loading') {
      return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M12 3a9 9 0 1 0 9 9"/></svg>';
    }
    if (state === 'done') {
      return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6 9 17l-5-5"/></svg>';
    }
    if (state === 'error') {
      return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M18 6 6 18M6 6l12 12"/></svg>';
    }
    return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3v12"/><path d="m7 10 5 5 5-5"/><path d="M5 19h14"/></svg>';
  }

  function showToast(msg, duration = 2600) {
    let el = document.getElementById(TOAST_ID);
    if (!el) {
      el = document.createElement('div');
      el.id = TOAST_ID;
      (document.body || document.documentElement).appendChild(el);
    }
    el.textContent = msg;
    el.setAttribute('data-show', '1');
    clearTimeout(el._timer);
    el._timer = setTimeout(() => {
      el.setAttribute('data-show', '0');
    }, duration);
  }

  function gmRequest(url, options = {}) {
    return new Promise((resolve, reject) => {
      const responseType = options.responseType || 'text';
      const timeout = options.timeout || 30000;

      if (typeof GM_xmlhttpRequest === 'function') {
        GM_xmlhttpRequest({
          method: 'GET',
          url,
          responseType,
          timeout,
          anonymous: true,
          onprogress: typeof options.onProgress === 'function' ? options.onProgress : undefined,
          onload: (res) => {
            if (res.status >= 200 && res.status < 300) {
              resolve({
                status: res.status,
                response: res.response,
                responseText: res.responseText,
                headers: res.responseHeaders || '',
              });
            } else {
              reject(new Error(`HTTP ${res.status}`));
            }
          },
          onerror: () => reject(new Error('Network error')),
          ontimeout: () => reject(new Error('Request timeout')),
        });
        return;
      }

      // 降级到 fetch（若用户环境无 GM_xmlhttpRequest）
      const controller = new AbortController();
      const t = setTimeout(() => controller.abort(), timeout);
      fetch(url, { signal: controller.signal })
        .then(async (r) => {
          clearTimeout(t);
          if (!r.ok) throw new Error(`HTTP ${r.status}`);
          let payload;
          if (responseType === 'blob' && typeof options.onProgress === 'function' && r.body && typeof r.body.getReader === 'function') {
            const total = Number(r.headers.get('content-length')) || 0;
            const reader = r.body.getReader();
            const chunks = [];
            let loaded = 0;
            while (true) {
              const { done, value } = await reader.read();
              if (done) break;
              chunks.push(value);
              loaded += value.byteLength;
              options.onProgress({ loaded, total, lengthComputable: total > 0 });
            }
            payload = new Blob(chunks, { type: r.headers.get('content-type') || '' });
          } else {
            payload = responseType === 'blob' ? await r.blob() : await r.text();
          }
          resolve({
            status: r.status,
            response: payload,
            responseText: responseType === 'blob' ? '' : payload,
            headers: r.headers.get('content-type') || '',
          });
        })
        .catch((err) => {
          clearTimeout(t);
          reject(err);
        });
    });
  }

  async function fetchJSON(url) {
    const res = await gmRequest(url, { responseType: 'text', timeout: 15000 });
    return JSON.parse(res.responseText);
  }

  function parsePostUrl(href) {
    if (!href) return null;
    const m = href.match(/\/profile\/([^/?#]+)\/post\/([^/?#]+)/);
    if (!m) return null;
    return {
      actor: decodeURIComponent(m[1]),
      rkey: decodeURIComponent(m[2]),
    };
  }

  function extractPostRef(postEl) {
    // 优先取帖子主体链接（排除引用帖内部链接）
    const links = postEl.querySelectorAll('a[href*="/post/"]');
    for (const a of links) {
      const ref = parsePostUrl(a.getAttribute('href'));
      if (ref) return ref;
    }
    // 详情页本身没有 <a> 指向当前帖子时，直接从 location.pathname 取
    if (postEl.matches('[data-testid^="postThreadItem"]')) {
      return parsePostUrl(location.pathname);
    }
    return null;
  }

  function hasMediaElement(postEl) {
    return Boolean(
      postEl.querySelector(
        'img[src*="cdn.bsky.app/img/feed_"], ' +
        'img[src*="video.bsky.app"], ' +
        'img[src*="media.tenor.com"], ' +
        'video, ' +
        '[data-testid="videoPlayer"], ' +
        '[data-testid="imageLayoutItem"]'
      )
    );
  }

  function findActionBar(postEl) {
    // 优先锚定 Bluesky 原生互动按钮（点赞/转发/回复）所在的共享行容器
    const anchor =
      postEl.querySelector('[data-testid="likeBtn"]') ||
      postEl.querySelector('[data-testid="repostBtn"]') ||
      postEl.querySelector('[data-testid="replyBtn"]') ||
      postEl.querySelector('[data-testid="postShareBtn"]');
    if (!anchor) return null;

    // 向上最多 4 层找同时包含多个互动控件的横向 flex 容器
    let node = anchor.parentElement;
    for (let i = 0; i < 4 && node && node !== postEl; i++) {
      const count = node.querySelectorAll(
        '[data-testid="replyBtn"], [data-testid="repostBtn"], [data-testid="likeBtn"], [data-testid="postBookmarkBtn"], [data-testid="postShareBtn"]'
      ).length;
      if (count >= 3) {
        return node;
      }
      node = node.parentElement;
    }
    return anchor.parentElement;
  }

  function isValidIconColor(color) {
    if (!color) return false;
    const c = color.trim().toLowerCase();
    return c !== '' && c !== 'none' && c !== 'transparent' && c !== 'currentcolor' && c !== 'inherit';
  }

  function isPureBlack(color) {
    const c = String(color || '').replace(/\s+/g, '').toLowerCase();
    return c === '#000' || c === '#000000' || c === 'rgb(0,0,0)' || c === 'rgba(0,0,0,1)';
  }

  function getActionBarIconColor(bar) {
    if (!bar) return '';
    // 优先取未激活状态的中性图标色（reply / share / bookmark 不会因点赞/转发变红变绿）
    const preferred = bar.querySelectorAll(
      '[data-testid="replyBtn"], [data-testid="postShareBtn"], [data-testid="postBookmarkBtn"], [data-testid="repostBtn"], [data-testid="likeBtn"]'
    );
    let fallbackBlack = '';
    for (const sib of preferred) {
      const candidates = [];
      const svg = sib.querySelector('svg');
      if (svg) {
        const path = svg.querySelector('path, circle, line, polyline, rect');
        if (path) {
          const ps = getComputedStyle(path);
          candidates.push(path.getAttribute('fill'), path.getAttribute('stroke'), ps.fill, ps.stroke);
        }
        const ss = getComputedStyle(svg);
        candidates.push(svg.getAttribute('fill'), svg.getAttribute('stroke'), ss.color);
      }
      const label = sib.querySelector('div, span');
      if (label) {
        candidates.push(getComputedStyle(label).color);
      }
      candidates.push(getComputedStyle(sib).color);

      for (const raw of candidates) {
        if (!isValidIconColor(raw)) continue;
        if (!isPureBlack(raw)) return raw;
        if (!fallbackBlack) fallbackBlack = raw;
      }
    }
    return fallbackBlack;
  }

  function syncButtonColor(btn, bar) {
    const color = getActionBarIconColor(bar);
    if (color && btn.style.getPropertyValue('--penrix-bsky-dl-color') !== color) {
      btn.style.setProperty('--penrix-bsky-dl-color', color);
    }
  }

  function sanitizeName(str) {
    return String(str || 'unknown')
      .replace(/[<>:"/\\|?*\x00-\x1f]/g, '_')
      .replace(/\s+/g, '_')
      .replace(/_+/g, '_')
      .replace(/^\.+|\.+$/g, '')
      .slice(0, 64) || 'unknown';
  }

  function getHeaderContentType(headersStr) {
    if (!headersStr) return '';
    if (!headersStr.includes(':')) return headersStr.trim().toLowerCase();
    const m = headersStr.match(/^content-type:\s*([^\r\n;]+)/im);
    return m ? m[1].trim().toLowerCase() : '';
  }

  function extFromMimeOrUrl(mime, url) {
    const cleanMime = (mime || '').split(';')[0].trim().toLowerCase();
    const mimeMap = {
      'image/jpeg': 'jpg',
      'image/jpg': 'jpg',
      'image/png': 'png',
      'image/webp': 'webp',
      'image/gif': 'gif',
      'image/avif': 'avif',
      'video/mp4': 'mp4',
      'video/webm': 'webm',
      'video/quicktime': 'mov',
    };
    if (mimeMap[cleanMime]) return mimeMap[cleanMime];

    const lowerUrl = String(url || '').toLowerCase();
    if (lowerUrl.includes('@png') || /\.png($|\?)/.test(lowerUrl)) return 'png';
    if (lowerUrl.includes('@webp') || /\.webp($|\?)/.test(lowerUrl)) return 'webp';
    if (lowerUrl.includes('@gif') || /\.gif($|\?)/.test(lowerUrl)) return 'gif';
    if (/\.mp4($|\?)/.test(lowerUrl)) return 'mp4';
    if (/\.webm($|\?)/.test(lowerUrl)) return 'webm';
    if (/\.mov($|\?)/.test(lowerUrl)) return 'mov';
    return 'jpg';
  }

  function getBlobCid(blobRef) {
    if (!blobRef) return null;
    if (typeof blobRef === 'string') return blobRef;
    if (blobRef.ref && typeof blobRef.ref === 'string') return blobRef.ref;
    if (blobRef.ref && typeof blobRef.ref.$link === 'string') return blobRef.ref.$link;
    if (typeof blobRef.$link === 'string') return blobRef.$link;
    return null;
  }

  async function resolvePdsEndpoint(did) {
    if (!did) return FALLBACK_PDS;
    if (pdsCache.has(did)) return pdsCache.get(did);

    let endpoint = FALLBACK_PDS;
    try {
      let didDoc = null;
      if (did.startsWith('did:plc:')) {
        didDoc = await fetchJSON(`https://plc.directory/${did}`);
      } else if (did.startsWith('did:web:')) {
        const domain = did.slice('did:web:'.length);
        didDoc = await fetchJSON(`https://${domain}/.well-known/did.json`);
      }
      if (didDoc && Array.isArray(didDoc.service)) {
        const svc = didDoc.service.find(
          (s) => s.id === '#atproto_pds' || s.type === 'AtprotoPersonalDataServer'
        );
        if (svc && typeof svc.serviceEndpoint === 'string') {
          endpoint = svc.serviceEndpoint.replace(/\/+$/, '');
        }
      }
    } catch (_) {
      // 解析失败时使用 bsky.social（会自动 302 重定向到对应 PDS）
      endpoint = FALLBACK_PDS;
    }

    pdsCache.set(did, endpoint);
    return endpoint;
  }

  async function fetchPostData(actor, rkey) {
    const cacheKey = `${actor}/${rkey}`;
    if (postCache.has(cacheKey)) return postCache.get(cacheKey);

    const uri = `at://${actor}/app.bsky.feed.post/${rkey}`;
    const apiUrl = `${PUBLIC_API}/xrpc/app.bsky.feed.getPostThread?uri=${encodeURIComponent(uri)}&depth=0&parentHeight=0`;
    const data = await fetchJSON(apiUrl);
    const post = data?.thread?.post;
    if (!post) throw new Error('未能获取到帖子数据');

    postCache.set(cacheKey, post);
    return post;
  }

  function extractMediaItemsFromEmbed(did, handle, rkey, recordEmbed, viewEmbed) {
    const items = [];

    // 展开 recordWithMedia
    let rec = recordEmbed;
    let view = viewEmbed;
    if (rec && rec.$type === 'app.bsky.embed.recordWithMedia') {
      rec = rec.media;
    }
    if (view && view.$type === 'app.bsky.embed.recordWithMedia#view') {
      view = view.media;
    }

    // 0. Gallery 混合相册（app.bsky.embed.gallery / #view，支持多图与视频）
    const recItems = Array.isArray(rec?.items) ? rec.items : [];
    const viewItems = Array.isArray(view?.items) ? view.items : [];
    const galleryCount = Math.max(recItems.length, viewItems.length);
    if (
      rec?.$type === 'app.bsky.embed.gallery' ||
      view?.$type === 'app.bsky.embed.gallery#view' ||
      galleryCount > 0
    ) {
      for (let i = 0; i < galleryCount; i++) {
        const rItem = recItems[i];
        const vItem = viewItems[i];
        const isVideo =
          rItem?.$type === 'app.bsky.embed.gallery#video' ||
          vItem?.$type === 'app.bsky.embed.gallery#viewVideo' ||
          Boolean(rItem?.video || vItem?.playlist);

        if (isVideo) {
          const cid = getBlobCid(rItem?.video) || vItem?.cid || null;
          const mime = rItem?.video?.mimeType || 'video/mp4';
          if (cid || vItem?.playlist) {
            items.push({
              kind: 'video',
              did,
              handle,
              rkey,
              cid,
              mime,
              playlist: vItem?.playlist || '',
              index: items.length + 1,
            });
          }
        } else {
          const cid = getBlobCid(rItem?.image);
          const mime = rItem?.image?.mimeType || '';
          const cdnUrl =
            vItem?.fullsize ||
            (cid ? `https://cdn.bsky.app/img/feed_fullsize/plain/${did}/${cid}` : '');
          if (cid || cdnUrl) {
            items.push({
              kind: 'image',
              did,
              handle,
              rkey,
              cid,
              mime,
              cdnUrl,
              index: items.length + 1,
            });
          }
        }
      }
      if (items.length > 0) return items;
    }

    // 1. 图片集合
    const recImages = Array.isArray(rec?.images) ? rec.images : [];
    const viewImages = Array.isArray(view?.images) ? view.images : [];
    const imgCount = Math.max(recImages.length, viewImages.length);
    if (
      rec?.$type === 'app.bsky.embed.images' ||
      view?.$type === 'app.bsky.embed.images#view' ||
      imgCount > 0
    ) {
      for (let i = 0; i < imgCount; i++) {
        const rImg = recImages[i];
        const vImg = viewImages[i];
        const cid = getBlobCid(rImg?.image);
        const mime = rImg?.image?.mimeType || '';
        const cdnUrl =
          vImg?.fullsize ||
          (cid ? `https://cdn.bsky.app/img/feed_fullsize/plain/${did}/${cid}@jpeg` : '');

        if (cid || cdnUrl) {
          items.push({
            kind: 'image',
            did,
            handle,
            rkey,
            cid,
            mime,
            cdnUrl,
            index: items.length + 1,
          });
        }
      }
      return items;
    }

    // 2. 视频
    if (
      rec?.$type === 'app.bsky.embed.video' ||
      view?.$type === 'app.bsky.embed.video#view'
    ) {
      const cid = getBlobCid(rec?.video) || view?.cid || null;
      const mime = rec?.video?.mimeType || 'video/mp4';
      items.push({
        kind: 'video',
        did,
        handle,
        rkey,
        cid,
        mime,
        playlist: view?.playlist || '',
        index: items.length + 1,
      });
      return items;
    }

    // 3. 外链 GIF（如 Tenor）
    const extUri = rec?.external?.uri || view?.external?.uri || '';
    if (extUri && (extUri.includes('media.tenor.com') || /\.(gif|mp4|webm)(\?|$)/i.test(extUri))) {
      items.push({
        kind: 'gif',
        did,
        handle,
        rkey,
        directUrl: extUri,
        mime: /\.mp4(\?|$)/i.test(extUri) ? 'video/mp4' : 'image/gif',
        index: items.length + 1,
      });
      return items;
    }

    return items;
  }

  function extractMediaFromPost(post, fallbackRkey) {
    const did = post?.author?.did || '';
    const handle = post?.author?.handle || did;
    const uriParts = String(post?.uri || '').split('/');
    const rkey = uriParts[uriParts.length - 1] || fallbackRkey;

    let items = extractMediaItemsFromEmbed(
      did,
      handle,
      rkey,
      post?.record?.embed,
      post?.embed
    );

    // 主帖无媒体但包含引用帖时，尝试提取引用帖媒体
    if (items.length === 0) {
      const quotedView =
        post?.embed?.record?.record ||
        post?.embed?.record ||
        null;
      if (quotedView && quotedView.author?.did && Array.isArray(quotedView.embeds) && quotedView.embeds.length > 0) {
        const qParts = String(quotedView.uri || '').split('/');
        const qRkey = qParts[qParts.length - 1] || rkey;
        items = extractMediaItemsFromEmbed(
          quotedView.author.did,
          quotedView.author.handle || quotedView.author.did,
          qRkey,
          quotedView.value?.embed,
          quotedView.embeds[0]
        );
      }
    }

    return items;
  }

  async function downloadBlobWithFallback(item, onProgress) {
    const candidates = [];

    if (item.kind === 'gif' && item.directUrl) {
      candidates.push({ url: item.directUrl, label: 'GIF' });
    } else if (item.kind === 'video') {
      if (item.cid) {
        const pds = await resolvePdsEndpoint(item.did);
        const blobUrl = `${pds}/xrpc/com.atproto.sync.getBlob?did=${encodeURIComponent(item.did)}&cid=${encodeURIComponent(item.cid)}`;
        candidates.push({ url: blobUrl, label: 'PDS 原视频' });
        if (pds !== FALLBACK_PDS) {
          candidates.push({
            url: `${FALLBACK_PDS}/xrpc/com.atproto.sync.getBlob?did=${encodeURIComponent(item.did)}&cid=${encodeURIComponent(item.cid)}`,
            label: 'bsky.social 原视频',
          });
        }
      }
    } else if (item.kind === 'image') {
      if (preferOriginalBlob && item.cid) {
        const pds = await resolvePdsEndpoint(item.did);
        candidates.push({
          url: `${pds}/xrpc/com.atproto.sync.getBlob?did=${encodeURIComponent(item.did)}&cid=${encodeURIComponent(item.cid)}`,
          label: 'PDS 原图',
        });
      }
      if (item.cdnUrl) {
        candidates.push({ url: item.cdnUrl, label: 'CDN fullsize' });
      }
      if (!preferOriginalBlob && item.cid) {
        const pds = await resolvePdsEndpoint(item.did);
        candidates.push({
          url: `${pds}/xrpc/com.atproto.sync.getBlob?did=${encodeURIComponent(item.did)}&cid=${encodeURIComponent(item.cid)}`,
          label: 'PDS 原图',
        });
      }
    }

    let lastErr = null;
    for (const c of candidates) {
      try {
        const res = await gmRequest(c.url, {
          responseType: 'blob',
          timeout: item.kind === 'video' ? 120000 : 45000,
          onProgress: item.kind === 'video' ? onProgress : undefined,
        });
        const blob = res.response;
        if (blob && blob.size > 0) {
          const headerMime = getHeaderContentType(res.headers);
          const mime = headerMime || blob.type || item.mime || '';
          return { blob, mime, url: c.url, label: c.label };
        }
      } catch (err) {
        lastErr = err;
      }
    }

    if (item.kind === 'video' && item.playlist) {
      throw new Error(`无法直下原视频 blob（该视频可能仅存 HLS 流）：${item.playlist}`);
    }
    throw lastErr || new Error('没有可用的媒体下载地址');
  }

  function triggerSave(blob, filename, authorHandle) {
    const objUrl = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = objUrl;
    a.download = filename;
    if (isSubfolderEnabled() && authorHandle) {
      a.setAttribute('data-subfolder', sanitizeName(String(authorHandle).replace(/^@+/, '')));
    }
    a.style.display = 'none';
    (document.body || document.documentElement).appendChild(a);
    a.click();
    setTimeout(() => {
      a.remove();
      URL.revokeObjectURL(objUrl);
    }, 8000);
  }

  function sleep(ms) {
    return new Promise((r) => setTimeout(r, ms));
  }

  function setBtnState(btn, state, countText = '') {
    btn.setAttribute('data-state', state);
    btn.innerHTML = svgIcon(state) + (countText ? `<span class="${BTN_CLASS}-count">${countText}</span>` : '');
  }

  async function handleDownloadClick(btn, postEl) {
    const ref = extractPostRef(postEl);
    if (!ref) {
      showToast('未识别到帖子链接，请点开详情页再试');
      setBtnState(btn, 'error');
      setTimeout(() => setBtnState(btn, 'idle'), 1800);
      return;
    }

    const pKey = getPostRefKey(ref);
    const pendingFailed = failedItemsMap.get(pKey);
    const isRetryFailed = Array.isArray(pendingFailed) && pendingFailed.length > 0;

    // 若非失败重试且该帖已下载过：3 秒内连点两次才重新下载
    if (!isRetryFailed && dlHistorySet.has(pKey)) {
      const now = Date.now();
      const prevTs = reDownloadConfirmMap.get(pKey) || 0;
      if (now - prevTs > RE_DOWNLOAD_CONFIRM_MS) {
        reDownloadConfirmMap.set(pKey, now);
        showToast('已保存过，3 秒内再点一次重新下载', 2800);
        return;
      }
      reDownloadConfirmMap.delete(pKey);
    }

    setBtnState(btn, 'loading');
    try {
      let items;
      if (isRetryFailed) {
        items = pendingFailed.slice();
      } else {
        const post = await fetchPostData(ref.actor, ref.rkey);
        items = extractMediaFromPost(post, ref.rkey);
      }

      if (items.length === 0) {
        showToast('这条帖子没有可下载的图片或视频');
        setBtnState(btn, 'error');
        setTimeout(() => setBtnState(btn, 'idle'), 1800);
        return;
      }

      let ok = 0;
      const succeededItems = [];
      const failedItems = [];

      for (let i = 0; i < items.length; i++) {
        const item = items[i];
        const prefix = items.length > 1 ? ` (${i + 1}/${items.length})` : '';
        if (isRetryFailed) {
          showToast(`正在重试失败项${prefix}...`);
        } else if (items.length > 1) {
          showToast(item.kind === 'video' ? `正在拉取原视频${prefix}...` : `正在下载 ${i + 1}/${items.length}...`);
        } else {
          showToast(item.kind === 'video' ? '正在拉取原视频...' : '正在拉取原图...');
        }

        let lastProgressToast = 0;
        let lastPct = -1;
        const onVideoProgress = (e) => {
          if (!e || typeof e.loaded !== 'number' || e.loaded <= 0) return;
          const now = Date.now();
          const hasTotal = (e.lengthComputable && e.total > 0) || e.total > 0;
          if (hasTotal) {
            const pct = Math.min(100, Math.round((e.loaded / e.total) * 100));
            if (pct === lastPct && now - lastProgressToast < 500) return;
            if (pct < 100 && now - lastProgressToast < 180) return;
            lastPct = pct;
            lastProgressToast = now;
            showToast(`正在拉取原视频${prefix} ${pct}%...`, 4000);
          } else {
            if (now - lastProgressToast < 250) return;
            lastProgressToast = now;
            const mb = (e.loaded / (1024 * 1024)).toFixed(1);
            showToast(`正在拉取原视频${prefix} ${mb} MB...`, 4000);
          }
        };

        try {
          const { blob, mime, url } = await downloadBlobWithFallback(item, onVideoProgress);
          const ext = extFromMimeOrUrl(mime, url);
          const safeHandle = sanitizeName(item.handle);
          const safeRkey = sanitizeName(item.rkey);
          const filename = `bsky_${safeHandle}_${safeRkey}_${item.index}.${ext}`;

          triggerSave(blob, filename, item.handle);
          addHistoryKey(getItemHistoryKey(item));
          succeededItems.push(item);
          ok++;
          if (i + 1 < items.length) {
            await sleep(450);
          }
        } catch (_) {
          failedItems.push(item);
        }
      }

      if (failedItems.length > 0) {
        failedItemsMap.set(pKey, failedItems);
        if (succeededItems.length > 0) saveDlHistory();
        setBtnState(btn, 'error', `${ok}/${items.length}`);
        syncDownloadedVisual(btn, postEl);
        showToast(`完成 ${ok}/${items.length}，失败 ${failedItems.length} 项（再点仅重试失败项）`, 3800);
        setTimeout(() => {
          setBtnState(btn, 'idle');
          syncDownloadedVisual(btn, postEl);
        }, 2800);
        return;
      }

      failedItemsMap.delete(pKey);
      markPostDownloaded(ref, succeededItems);
      setBtnState(btn, 'done', items.length > 1 ? String(ok) : '');
      syncDownloadedVisual(btn, postEl);
      if (isRetryFailed) {
        showToast(`已补全重试 ${ok} 个失败媒体`);
      } else {
        showToast(ok === 1 ? '已保存 1 个媒体文件' : `已保存 ${ok}/${items.length} 个媒体文件`);
      }
      setTimeout(() => {
        setBtnState(btn, 'idle');
        syncDownloadedVisual(btn, postEl);
      }, 2600);
    } catch (err) {
      console.error('[bsky-media-downloader]', err);
      setBtnState(btn, 'error');
      showToast(`下载失败：${err.message || err}`, 3600);
      setTimeout(() => {
        setBtnState(btn, 'idle');
        syncDownloadedVisual(btn, postEl);
      }, 2600);
    }
  }

  function directChildInContainer(container, el) {
    if (!container || !el) return null;
    let node = el;
    while (node && node.parentElement && node.parentElement !== container) {
      node = node.parentElement;
    }
    return node && node.parentElement === container ? node : null;
  }

  function findRightActionGroup(postEl, bar) {
    // findActionBar() 返回的是左侧互动组（回复/转发/点赞），不能只在 bar 内查找右侧按钮！
    // 优先在 bar 的父级行容器内查找，避免误命中引用帖；找不到时再回退到整个 postEl
    const scopes = [];
    if (bar && bar.parentElement && bar.parentElement !== postEl) {
      scopes.push(bar.parentElement);
    }
    scopes.push(postEl);

    for (const scope of scopes) {
      const bm = scope.querySelector('[data-testid="postBookmarkBtn"]');
      const sh = scope.querySelector('[data-testid="postShareBtn"]');
      const dd = scope.querySelector('[data-testid="postDropdownBtn"]');
      const anchors = [bm, sh, dd].filter(Boolean);
      if (anchors.length === 0) continue;

      // 寻找同时包含书签 / 分享 / ··· 的最近公共祖先（不含左侧回复/点赞按钮）
      let node = anchors[0].parentElement;
      for (let i = 0; i < 5 && node && node !== postEl; i++) {
        const hasAll = anchors.every((a) => node.contains(a));
        const hasLeft = Boolean(node.querySelector('[data-testid="likeBtn"], [data-testid="replyBtn"], [data-testid="repostBtn"]'));
        if (hasAll && !hasLeft) {
          return { container: node, bm, sh, dd, fallback: false };
        }
        node = node.parentElement;
      }

      // 兜底 1：若公共祖先查找失败，尝试取 dd/sh/bm 的上层非左侧容器
      for (const anchor of [dd, sh, bm]) {
        if (!anchor) continue;
        let cand = anchor.parentElement;
        for (let j = 0; j < 2 && cand && cand !== postEl; j++) {
          const hasLeft = Boolean(cand.querySelector('[data-testid="likeBtn"], [data-testid="replyBtn"], [data-testid="repostBtn"]'));
          if (!hasLeft) {
            return { container: cand, bm, sh, dd, fallback: true };
          }
          cand = cand.parentElement;
        }
      }

      // 兜底 2：直接挂在右侧按钮的父节点旁
      const ref = dd || sh || bm;
      if (ref && ref.parentElement) {
        return { container: ref.parentElement, bm, sh, dd, fallback: true };
      }
    }
    return null;
  }

  function applyUniformRowLayout(postEl, bar, rightInfo) {
    if (!bar || !rightInfo || !rightInfo.container) return;
    const leftGroup = bar;
    const rightGroup = rightInfo.container;
    if (leftGroup === rightGroup) return;

    // 仅在左侧互动组与右侧操作组共享同一个直接父级行容器时扁平化
    const row = leftGroup.parentElement;
    if (!row || row === postEl || rightGroup.parentElement !== row) return;

    row.classList.add(ROW_CLASS);
    leftGroup.classList.add(LEFT_CLASS);
    rightGroup.classList.add(RIGHT_CLASS);
  }

  function matchRightIconStyle(wrap, btn, rightInfo) {
    const refBtn = rightInfo.sh || rightInfo.bm || rightInfo.dd;
    if (!refBtn) return;

    const bcs = getComputedStyle(refBtn);
    const br = refBtn.getBoundingClientRect();
    const w = br.width >= 24 && br.width <= 36 ? Math.round(br.width) : 28;
    const h = br.height >= 24 && br.height <= 36 ? Math.round(br.height) : 28;

    wrap.style.flex = '0 0 auto';
    wrap.style.width = `${w}px`;
    wrap.style.height = `${h}px`;
    wrap.style.display = 'flex';
    wrap.style.alignItems = 'center';
    wrap.style.justifyContent = 'center';
    wrap.style.margin = rightInfo.fallback ? '0 0 0 4px' : '0';
    wrap.style.padding = '0';

    btn.style.flex = '0 0 auto';
    btn.style.width = `${w}px`;
    btn.style.height = `${h}px`;
    btn.style.padding = bcs.padding && bcs.padding !== '0px' ? bcs.padding : '5px';
    btn.style.margin = '0';

    const refSvg = refBtn.querySelector('svg');
    const btnSvg = btn.querySelector('svg');
    if (refSvg && btnSvg) {
      const sr = refSvg.getBoundingClientRect();
      if (sr.width >= 14 && sr.width <= 22) {
        const sz = `${Math.round(sr.width)}px`;
        btnSvg.style.width = sz;
        btnSvg.style.height = sz;
      }
    }
  }

  function placeDownloadInRightGroup(wrap, btn, rightInfo) {
    const { container, dd, sh, bm } = rightInfo;
    const ddChild = directChildInContainer(container, dd);
    const shChild = directChildInContainer(container, sh);
    const bmChild = directChildInContainer(container, bm);

    // 放入右侧容器内，作为第一个子元素，顺序为：[点赞] [下载] [书签] [分享] [···]
    if (bmChild) {
      container.insertBefore(wrap, bmChild);
    } else if (shChild) {
      container.insertBefore(wrap, shChild);
    } else if (ddChild) {
      container.insertBefore(wrap, ddChild);
    } else {
      container.insertBefore(wrap, container.firstChild || null);
    }
    matchRightIconStyle(wrap, btn, rightInfo);
  }

  function findPostContainers() {
    const seen = new Set();
    const out = [];

    // 1. 优先收录带已知 data-testid 的帖子容器（首页 / 个人页 / 详情页）
    const known = document.querySelectorAll(
      '[data-testid^="feedItem-by-"], [data-testid^="postThreadItem-by-"], [data-testid="postThreadItem"]'
    );
    for (const el of known) {
      if (!seen.has(el)) {
        seen.add(el);
        out.push(el);
      }
    }

    // 2. 通用兜底：从互动按钮反推单个帖子容器，覆盖 #话题页 / 搜索页 / 收藏(/saved) / 自定义 Feed 等无 data-testid 的列表
    const anchors = document.querySelectorAll('[data-testid="likeBtn"], [data-testid="replyBtn"], [data-testid="repostBtn"]');
    for (const anchor of anchors) {
      // 如果已经在已知帖子容器里，跳过
      if (anchor.closest('[data-testid^="feedItem-by-"], [data-testid^="postThreadItem-by-"], [data-testid="postThreadItem"]')) {
        continue;
      }

      let best = null;
      let node = anchor.parentElement;
      for (let i = 0; i < 12 && node && node !== document.body && node !== document.documentElement; i++) {
        const likeCount = node.querySelectorAll('[data-testid="likeBtn"]').length;
        if (likeCount > 1) break;
        best = node;
        node = node.parentElement;
      }

      if (best && !seen.has(best)) {
        seen.add(best);
        out.push(best);
      }
    }

    return out;
  }

  function scanAndInject() {
    ensureBatchUI();
    const posts = findPostContainers();

    for (const postEl of posts) {
      const bar = findActionBar(postEl);
      const rightInfo = findRightActionGroup(postEl, bar);
      const existing = postEl.querySelector(`.${BTN_CLASS}`);
      if (existing) {
        syncButtonColor(existing, bar || (rightInfo && rightInfo.container) || postEl);
        syncDownloadedVisual(existing, postEl);
        if (rightInfo) {
          const wrap = existing.closest(`.${WRAP_CLASS}`);
          if (wrap) {
            if (wrap.parentElement !== rightInfo.container) {
              placeDownloadInRightGroup(wrap, existing, rightInfo);
            } else {
              matchRightIconStyle(wrap, existing, rightInfo);
            }
            applyUniformRowLayout(postEl, bar, rightInfo);
          }
        }
        continue;
      }
      if (!hasMediaElement(postEl) || !rightInfo) continue;

      const wrap = document.createElement('div');
      wrap.className = WRAP_CLASS;

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = BTN_CLASS;
      btn.title = '下载帖子图片 / 视频（优先原文件 getBlob）';
      btn.setAttribute('aria-label', '下载媒体');
      btn.setAttribute('data-state', 'idle');
      btn.innerHTML = svgIcon('idle');

      btn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        handleDownloadClick(btn, postEl);
      });

      wrap.appendChild(btn);
      placeDownloadInRightGroup(wrap, btn, rightInfo);
      applyUniformRowLayout(postEl, bar, rightInfo);
      syncButtonColor(btn, bar || rightInfo.container || postEl);
      syncDownloadedVisual(btn, postEl);
    }
  }

  function ensureBatchUI() {
    let btn = document.getElementById(BATCH_BTN_ID);
    if (!btn) {
      btn = document.createElement('button');
      btn.id = BATCH_BTN_ID;
      btn.type = 'button';
      btn.textContent = '↓ 批量下载';
      btn.setAttribute('aria-label', '批量增量下载此作者媒体');
      btn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (batchRunning) {
          batchAbort = true;
          updateBatchBar('正在停止...');
        } else {
          const actor = getCurrentProfileActor();
          if (actor) runProfileBatchDownload(actor);
        }
      });
      (document.body || document.documentElement).appendChild(btn);
    }

    let bar = document.getElementById(BATCH_BAR_ID);
    if (!bar) {
      bar = document.createElement('div');
      bar.id = BATCH_BAR_ID;
      bar.innerHTML = '<span class="pb-text">准备中...</span><button type="button" class="pb-stop">停止</button>';
      bar.querySelector('.pb-stop').addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        batchAbort = true;
        updateBatchBar('正在停止...');
      });
      (document.body || document.documentElement).appendChild(bar);
    }

    const actor = getCurrentProfileActor();
    btn.setAttribute('data-show', (!batchRunning && actor) ? '1' : '0');
    btn.setAttribute('data-running', batchRunning ? '1' : '0');
  }

  function updateBatchBar(text, show = true) {
    ensureBatchUI();
    const bar = document.getElementById(BATCH_BAR_ID);
    const btn = document.getElementById(BATCH_BTN_ID);
    if (bar) {
      const txt = bar.querySelector('.pb-text');
      if (txt) txt.textContent = text;
      bar.setAttribute('data-show', show ? '1' : '0');
    }
    if (btn) {
      btn.setAttribute('data-show', (!show && getCurrentProfileActor()) ? '1' : '0');
    }
  }

  async function runProfileBatchDownload(actor) {
    if (batchRunning) return;
    batchRunning = true;
    batchAbort = false;
    let cursor = '';
    const queue = [];
    let skipped = 0;
    let saved = 0;
    let failed = 0;

    try {
      updateBatchBar(`@${actor} 正在读取媒体列表...`, true);
      for (let page = 0; page < BATCH_PAGE_LIMIT; page++) {
        if (batchAbort) break;
        const apiUrl = `${PUBLIC_API}/xrpc/app.bsky.feed.getAuthorFeed?actor=${encodeURIComponent(actor)}&filter=posts_with_media&limit=30`
          + (cursor ? `&cursor=${encodeURIComponent(cursor)}` : '');
        const data = await fetchJSON(apiUrl);
        const feed = Array.isArray(data?.feed) ? data.feed : [];
        for (const entry of feed) {
          const post = entry?.post;
          if (!post) continue;
          const items = extractMediaFromPost(post, '');
          for (const it of items) {
            const key = getItemHistoryKey(it);
            if (key && dlHistorySet.has(key)) {
              skipped++;
            } else {
              queue.push({ item: it, ref: { actor: it.handle || actor, rkey: it.rkey } });
            }
          }
        }
        cursor = data?.cursor || '';
        updateBatchBar(`@${actor} 待下 ${queue.length} · 跳过 ${skipped}（第 ${page + 1} 页）`, true);
        if (!cursor || feed.length === 0) break;
        await sleep(BATCH_PAGE_DELAY_MS);
      }

      if (queue.length === 0) {
        updateBatchBar(`@${actor} 无新增媒体（已跳过 ${skipped}）`, true);
        showToast(`没有新增媒体（已跳过 ${skipped} 项）`);
        setTimeout(() => updateBatchBar('', false), 2600);
        return;
      }

      for (let i = 0; i < queue.length; i++) {
        if (batchAbort) break;
        const { item, ref } = queue[i];
        updateBatchBar(`@${actor} ${i + 1}/${queue.length} · 已存 ${saved} · 跳过 ${skipped} · 失败 ${failed}`, true);
        try {
          const { blob, mime, url } = await downloadBlobWithFallback(item);
          const ext = extFromMimeOrUrl(mime, url);
          const filename = `bsky_${sanitizeName(item.handle)}_${sanitizeName(item.rkey)}_${item.index}.${ext}`;
          triggerSave(blob, filename, item.handle);
          addHistoryKey(getItemHistoryKey(item));
          addHistoryKey(getPostRefKey(ref));
          saveDlHistory();
          saved++;
        } catch (_) {
          failed++;
        }
        if (i + 1 < queue.length && !batchAbort) {
          await sleep(BATCH_ITEM_DELAY_MS);
        }
      }

      const doneMsg = batchAbort
        ? `已停止：已存 ${saved} · 跳过 ${skipped} · 失败 ${failed}`
        : `批量完成：已存 ${saved} · 跳过 ${skipped} · 失败 ${failed}`;
      updateBatchBar(doneMsg, true);
      showToast(doneMsg, 3200);
      setTimeout(() => updateBatchBar('', false), 3200);
    } catch (err) {
      const msg = `批量失败：${err && err.message ? err.message : err}`;
      updateBatchBar(msg, true);
      showToast(msg, 3600);
      setTimeout(() => updateBatchBar('', false), 3200);
    } finally {
      batchRunning = false;
      batchAbort = false;
      ensureBatchUI();
    }
  }

  function registerMenus() {
    if (typeof GM_registerMenuCommand !== 'function') return;
    GM_registerMenuCommand(
      `图片模式：${preferOriginalBlob ? '优先原图 (getBlob)' : '优先 CDN 高清图'}（点击切换）`,
      () => {
        preferOriginalBlob = !preferOriginalBlob;
        savePref(STORAGE_PREFER_BLOB, preferOriginalBlob);
        showToast(
          preferOriginalBlob
            ? '已切换：优先下载原图 (com.atproto.sync.getBlob)'
            : '已切换：优先下载 CDN feed_fullsize（更快）'
        );
      }
    );
  }

  let scanTimer = null;
  function scheduleScan() {
    if (scanTimer) return;
    scanTimer = setTimeout(() => {
      scanTimer = null;
      scanAndInject();
    }, 300);
  }

  function boot() {
    loadDlHistory();
    injectStyle();
    registerMenus();
    scanAndInject();

    const observer = new MutationObserver(scheduleScan);
    observer.observe(document.documentElement, {
      childList: true,
      subtree: true,
    });

    // SPA 路由切换与延迟渲染兜底
    setInterval(scanAndInject, 2500);
  }

  boot();
})();
