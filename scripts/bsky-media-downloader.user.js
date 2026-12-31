// ==UserScript==
// @name         Bluesky 媒体原图/视频下载器
// @namespace    https://github.com/Penrix/userscripts
// @version      1.0.3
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
  const STORAGE_HIDE_SHARE = 'penrix_bsky_dl_hide_share_v1';
  const SHARE_HIDDEN_CLASS = 'penrix-bsky-share-hidden';
  const WRAP_CLASS = 'penrix-bsky-dl-wrap';
  const MENU_SHARE_CLASS = 'penrix-bsky-menu-share';
  const PUBLIC_API = 'https://public.api.bsky.app';
  const FALLBACK_PDS = 'https://bsky.social';

  // 内存缓存：降低重复请求
  const pdsCache = new Map();
  const postCache = new Map();

  let preferOriginalBlob = loadPref(STORAGE_PREFER_BLOB, true);
  let hideShareInBar = loadPref(STORAGE_HIDE_SHARE, true);
  let lastOverflowShareBtn = null;
  let lastOverflowAt = 0;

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
      .${SHARE_HIDDEN_CLASS} {
        display: none !important;
      }
      .${WRAP_CLASS} {
        display: inline-flex;
        align-items: center;
        justify-content: flex-start;
        flex-shrink: 0;
      }
      .${BTN_CLASS} {
        appearance: none;
        -webkit-appearance: none;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        min-width: 28px;
        height: 28px;
        padding: 0 5px;
        margin: 0;
        border: none;
        border-radius: 999px;
        background: transparent;
        color: var(--penrix-bsky-dl-color, rgb(66, 87, 108));
        opacity: 1;
        cursor: pointer;
        flex-shrink: 0;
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

  function triggerSave(blob, filename) {
    const objUrl = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = objUrl;
    a.download = filename;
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

    setBtnState(btn, 'loading');
    try {
      const post = await fetchPostData(ref.actor, ref.rkey);
      const items = extractMediaFromPost(post, ref.rkey);

      if (items.length === 0) {
        showToast('这条帖子没有可下载的图片或视频');
        setBtnState(btn, 'error');
        setTimeout(() => setBtnState(btn, 'idle'), 1800);
        return;
      }

      let ok = 0;
      for (let i = 0; i < items.length; i++) {
        const item = items[i];
        const prefix = items.length > 1 ? ` (${i + 1}/${items.length})` : '';
        if (items.length > 1) {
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

        const { blob, mime, url } = await downloadBlobWithFallback(item, onVideoProgress);
        const ext = extFromMimeOrUrl(mime, url);
        const safeHandle = sanitizeName(item.handle);
        const safeRkey = sanitizeName(item.rkey);
        const filename = `bsky_${safeHandle}_${safeRkey}_${item.index}.${ext}`;

        triggerSave(blob, filename);
        ok++;
        if (i + 1 < items.length) {
          await sleep(450);
        }
      }

      setBtnState(btn, 'done', items.length > 1 ? String(ok) : '');
      showToast(ok === 1 ? '已保存 1 个媒体文件' : `已保存 ${ok}/${items.length} 个媒体文件`);
      setTimeout(() => setBtnState(btn, 'idle'), 2600);
    } catch (err) {
      console.error('[bsky-media-downloader]', err);
      setBtnState(btn, 'error');
      showToast(`下载失败：${err.message || err}`, 3600);
      setTimeout(() => setBtnState(btn, 'idle'), 2600);
    }
  }

  function directChildInBar(bar, el) {
    if (!bar || !el) return null;
    let node = el;
    while (node && node.parentElement && node.parentElement !== bar) {
      node = node.parentElement;
    }
    return node && node.parentElement === bar ? node : null;
  }

  function bindOverflowShareCapture(postEl, shareBtn, dropdownBtn) {
    if (!dropdownBtn || dropdownBtn.dataset.penrixShareBound === '1') return;
    dropdownBtn.dataset.penrixShareBound = '1';
    dropdownBtn.addEventListener('click', () => {
      if (hideShareInBar && shareBtn) {
        lastOverflowShareBtn = shareBtn;
        lastOverflowAt = Date.now();
        setTimeout(() => tryInjectShareMenuItem(), 60);
        setTimeout(() => tryInjectShareMenuItem(), 180);
      } else {
        lastOverflowShareBtn = null;
      }
    }, true);
  }

  function shareSvgIcon() {
    return '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" style="display:block;flex-shrink:0"><path d="M4 12v7a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-7"/><polyline points="16 6 12 2 8 6"/><line x1="12" y1="2" x2="12" y2="15"/></svg>';
  }

  function tryInjectShareMenuItem() {
    if (!lastOverflowShareBtn || Date.now() - lastOverflowAt > 2500) return;
    const menus = document.querySelectorAll('[role="menu"]');
    for (const menu of menus) {
      if (menu.querySelector(`.${MENU_SHARE_CLASS}`)) continue;
      const sample = menu.querySelector('[role="menuitem"]');
      if (!sample) continue;

      const item = document.createElement('div');
      item.setAttribute('role', 'menuitem');
      item.setAttribute('tabindex', '0');
      item.className = `${MENU_SHARE_CLASS} ${sample.className || ''}`.trim();
      const cs = getComputedStyle(sample);
      item.style.display = 'flex';
      item.style.alignItems = 'center';
      item.style.justifyContent = 'space-between';
      item.style.padding = cs.padding || '10px 14px';
      item.style.gap = cs.gap || '10px';
      item.style.cursor = 'pointer';
      item.style.color = cs.color;
      item.style.fontSize = cs.fontSize || '14px';
      item.style.fontWeight = cs.fontWeight || '500';
      item.style.borderRadius = cs.borderRadius || '6px';
      item.innerHTML = `<span>分享</span>${shareSvgIcon()}`;

      item.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        const targetBtn = lastOverflowShareBtn;
        lastOverflowShareBtn = null;
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
        if (document.body) {
          document.body.click();
        }
        setTimeout(() => {
          try {
            if (targetBtn) targetBtn.click();
          } catch (_) {}
        }, 60);
      });

      menu.insertBefore(item, menu.firstChild);
    }
  }

  function applyActionBarLayout(postEl, bar) {
    const shareBtn = bar.querySelector('[data-testid="postShareBtn"]') || postEl.querySelector('[data-testid="postShareBtn"]');
    const dropdownBtn = bar.querySelector('[data-testid="postDropdownBtn"]') || postEl.querySelector('[data-testid="postDropdownBtn"]');
    const shareWrap = directChildInBar(bar, shareBtn);

    if (shareBtn && dropdownBtn) {
      bindOverflowShareCapture(postEl, shareBtn, dropdownBtn);
    }

    if (hideShareInBar && shareBtn && dropdownBtn) {
      const hideTarget = (shareWrap && shareWrap !== directChildInBar(bar, dropdownBtn)) ? shareWrap : shareBtn;
      hideTarget.classList.add(SHARE_HIDDEN_CLASS);
    } else if (shareBtn) {
      if (shareWrap) shareWrap.classList.remove(SHARE_HIDDEN_CLASS);
      shareBtn.classList.remove(SHARE_HIDDEN_CLASS);
    }
  }

  function matchSiblingWrapperStyle(wrap, bar) {
    const refBtn =
      bar.querySelector('[data-testid="postBookmarkBtn"]') ||
      bar.querySelector('[data-testid="likeBtn"]') ||
      bar.querySelector('[data-testid="replyBtn"]');
    const refWrap = directChildInBar(bar, refBtn);
    if (!refWrap) return;
    const cs = getComputedStyle(refWrap);
    if (cs.flex && cs.flex !== '0 1 auto') {
      wrap.style.flex = cs.flex;
    } else {
      wrap.style.flex = '1 1 0%';
    }
    wrap.style.minWidth = '0';
    wrap.style.justifyContent = cs.justifyContent || 'flex-start';
    wrap.style.alignItems = cs.alignItems || 'center';
  }

  function scanAndInject() {
    const posts = document.querySelectorAll(
      '[data-testid^="feedItem-by-"], [data-testid^="postThreadItem-by-"], [data-testid="postThreadItem"]'
    );

    for (const postEl of posts) {
      const bar = findActionBar(postEl);
      if (bar) {
        applyActionBarLayout(postEl, bar);
      }

      const existing = postEl.querySelector(`.${BTN_CLASS}`);
      if (existing) {
        if (bar) syncButtonColor(existing, bar);
        continue;
      }
      if (!hasMediaElement(postEl) || !bar) continue;

      const wrap = document.createElement('div');
      wrap.className = WRAP_CLASS;
      matchSiblingWrapperStyle(wrap, bar);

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

      // 将下载按钮排在「点赞 · 收藏 · 下载 · ···」位置
      const dropdownBtn = bar.querySelector('[data-testid="postDropdownBtn"]') || postEl.querySelector('[data-testid="postDropdownBtn"]');
      const dropdownWrap = directChildInBar(bar, dropdownBtn);
      const bookmarkBtn = bar.querySelector('[data-testid="postBookmarkBtn"]');
      const bookmarkWrap = directChildInBar(bar, bookmarkBtn);

      if (dropdownWrap) {
        bar.insertBefore(wrap, dropdownWrap);
      } else if (bookmarkWrap && bookmarkWrap.nextSibling) {
        bar.insertBefore(wrap, bookmarkWrap.nextSibling);
      } else {
        bar.appendChild(wrap);
      }

      syncButtonColor(btn, bar);
    }

    if (lastOverflowShareBtn) {
      tryInjectShareMenuItem();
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
    GM_registerMenuCommand(
      `操作栏精简：${hideShareInBar ? '隐藏分享（移入 ··· 菜单）' : '保留原生分享按钮'}（点击切换）`,
      () => {
        hideShareInBar = !hideShareInBar;
        savePref(STORAGE_HIDE_SHARE, hideShareInBar);
        scanAndInject();
        showToast(
          hideShareInBar
            ? '已隐藏分享按钮并移至 ··· 菜单，操作栏按「点赞 · 收藏 · 下载」排序'
            : '已恢复原生分享按钮显示'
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
