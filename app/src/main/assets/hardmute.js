// ==UserScript==
// @name         RVANKA v2.0 — hardmute
// @namespace    local.rvanka
// @version      2.0
// @match        *://web.telegram.org/*
// @run-at       document-idle
// @grant        none
// ==/UserScript==

(function () {
  'use strict';

  /* ================================================================
     0. ЗАЩИТА ОТ ПОВТОРНОЙ ИНИЦИАЛИЗАЦИИ
  ================================================================ */
  if (window.__RVANKA_LOADED__) return;
  window.__RVANKA_LOADED__ = true;

  /* ================================================================
     1. ХРАНИЛИЩЕ: настройки, списки, кэш сообщений
  ================================================================ */
  const LS = {
    blocked: 'rvanka_blocked_v2',
    settings: 'rvanka_settings_v2',
    cache: 'rvanka_msgcache_v2',     // кольцевой буфер в localStorage (fallback)
    fabpos: 'rvanka_fabpos_v2',
    ghostProgress: 'rvanka_delgroups_v2'
  };

  const DEFAULT_SETTINGS = {
    mode: 'hide',                    // hide | crash
    ghost: false,                    // анти-прочтение
    ghostOnce: false,                // разовый пропуск readHistory
    antiDelete: true,                // антиудаление сообщений
    antiShock: false,                // мгновенный блюр входящего медиа
    shockThreshold: 15,              // % тёмно-красных пикселей
    antilag: true,                   // анти-юникод-бомбы
    antiCrashStickers: true,         // антикраш-стикеры
    maxStickers: 12,                 // лимит одновременных аним. стикеров
    antiscam: false,                 // полное удаление входящих ссылок
    antiSpoof: true,                 // анти-подмена ссылок
    antiAds: true,                   // антиреклама Telegram
    energy: false,                   // энергосбережение
    energyMax: false,                // максимальная экономия (без canvas)
    sendLock: false,                 // блокировка случайной отправки
    stickerBlacklist: {}             // docId -> true
  };

  function lsGet(key, fallback) {
    try {
      const v = localStorage.getItem(key);
      return v ? JSON.parse(v) : fallback;
    } catch (e) { return fallback; }
  }
  function lsSet(key, val) {
    try { localStorage.setItem(key, JSON.stringify(val)); } catch (e) {}
  }

  let blocked = lsGet(LS.blocked, {}) || {};
  let settings = Object.assign({}, DEFAULT_SETTINGS, lsGet(LS.settings, {}) || {});
  let msgCache = lsGet(LS.cache, {}) || {};   // chatId:mid -> {author,time,text,attach}

  function saveBlocked() { lsSet(LS.blocked, blocked); updateBadge(); }
  function saveSettings() { lsSet(LS.settings, settings); }

  function cachePut(key, rec) {
    msgCache[key] = rec;
    const keys = Object.keys(msgCache);
    const LIMIT = 400; // жёсткий лимит записей
    if (keys.length > LIMIT) {
      keys.sort((a, b) => (msgCache[a].t || 0) - (msgCache[b].t || 0));
      for (let i = 0; i < keys.length - LIMIT; i++) delete msgCache[keys[i]];
    }
    try { lsSet(LS.cache, msgCache); } catch (e) {
      // переполнение квоты — чистим половину
      const ks = Object.keys(msgCache);
      ks.slice(0, Math.floor(ks.length / 2)).forEach(k => delete msgCache[k]);
      try { lsSet(LS.cache, msgCache); } catch (e2) {}
    }
  }
  function cacheRemove(key) { delete msgCache[key]; try { lsSet(LS.cache, msgCache); } catch (e) {} }

  /* IndexedDB для антиудаления (основной), localStorage — fallback */
  let idb = null;
  function idbOpen() {
    return new Promise((resolve) => {
      try {
        const req = indexedDB.open('rvanka_antidelete', 1);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains('msgs')) db.createObjectStore('msgs', { keyPath: 'k' });
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => resolve(null);
      } catch (e) { resolve(null); }
    });
  }
  function idbPut(rec) {
    if (!idb) return;
    try {
      const tx = idb.transaction('msgs', 'readwrite');
      tx.objectStore('msgs').put(rec);
    } catch (e) {}
  }
  function idbDelete(k) {
    if (!idb) return;
    try {
      const tx = idb.transaction('msgs', 'readwrite');
      tx.objectStore('msgs').delete(k);
    } catch (e) {}
  }

  /* ================================================================
     2. УТИЛИТЫ
  ================================================================ */
  const isUserId = (id) => /^[1-9]\d{3,}$/.test(String(id == null ? '' : id).trim());
  const normUser = (u) => String(u || '').replace(/^@+/, '').trim().toLowerCase();
  const sleep = (ms) => new Promise(r => setTimeout(r, ms));
  const escRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

  function usernameFromLink(href) {
    const m = String(href || '').match(/(?:https?:\/\/)?(?:www\.)?t\.me\/([A-Za-z0-9_]{3,})\/?$/);
    return m ? m[1] : null;
  }
  function isBlockedId(id) { return isUserId(id) && !!blocked[String(id).trim()]; }
  function isBlockedUsername(u) {
    u = normUser(u);
    if (!u) return false;
    return Object.values(blocked).some(r => normUser(r.username) === u);
  }
  function getEntryByUsername(u) {
    u = normUser(u);
    const e = Object.entries(blocked).find(([, r]) => normUser(r.username) === u);
    return e ? e[0] : null;
  }

  function getAuthorId(bubble) {
    if (!bubble) return null;
    const c = [
      bubble.getAttribute('data-from-id'),
      bubble.getAttribute('data-peer-id'),
      bubble.querySelector('.name [data-peer-id]')?.getAttribute('data-peer-id'),
      bubble.querySelector('.peer-title[data-peer-id]')?.getAttribute('data-peer-id'),
      bubble.querySelector('.avatar[data-peer-id]')?.getAttribute('data-peer-id'),
      bubble.querySelector('.bubble-content-wrapper [data-peer-id]')?.getAttribute('data-peer-id')
    ];
    for (const id of c) if (isUserId(id)) return String(id).trim();
    return null;
  }
  function getAuthorName(bubble, id) {
    const el = bubble.querySelector('.name .peer-title, .peer-title');
    return (el ? el.textContent.trim() : '') || `ID ${id}`;
  }
  function currentChatId() {
    const info = document.querySelector('.chat-info');
    if (!info) return null;
    return info.getAttribute('data-peer-id') ||
           info.querySelector('[data-peer-id]')?.getAttribute('data-peer-id') || null;
  }
  function currentChatTitle() {
    const el = document.querySelector('.chat-info .peer-title');
    return el ? el.textContent.trim() : 'этот чат';
  }
  function bubbleMid(b) {
    return b.getAttribute('data-mid') || b.id?.replace(/\D/g, '') || null;
  }

  /* ================================================================
     3. СТИЛИ
  ================================================================ */
  const css = `
    .rv-hidden { display: none !important; }
    .rv-chip {
      display: inline-block; margin-left: 6px; padding: 2px 8px;
      border: none; border-radius: 9px;
      background: rgba(255,69,58,.18); color: #ff6961;
      font-size: 11px; font-weight: 600; cursor: pointer; touch-action: manipulation;
    }
    .rv-fab {
      position: fixed; z-index: 9998;
      width: 58px; height: 58px; border-radius: 50%;
      border: 2px solid #ff453a;
      background: radial-gradient(circle at 35% 30%, #3a3a3c, #1c1c1e);
      color: #ff6961; font-size: 11px; font-weight: 800; letter-spacing: .5px;
      box-shadow: 0 3px 14px rgba(255,69,58,.35);
      cursor: pointer; touch-action: none; user-select: none; -webkit-user-select: none;
    }
    .rv-panel {
      position: fixed; z-index: 9999;
      width: min(340px, calc(100vw - 24px)); max-height: 70vh; overflow-y: auto;
      background: #1c1c1e; color: #f2f2f7; border: 1px solid #38383a; border-radius: 16px;
      padding: 12px; box-shadow: 0 8px 28px rgba(0,0,0,.55);
      font-family: system-ui, sans-serif; font-size: 13px;
      touch-action: pan-y; user-select: none; -webkit-user-select: none;
    }
    .rv-head { display: flex; align-items: center; justify-content: space-between; margin-bottom: 8px; cursor: grab; }
    .rv-title { font-weight: 800; color: #ff6961; letter-spacing: 1px; font-size: 14px; }
    .rv-x { border: none; background: #3a3a3c; color: #fff; border-radius: 8px; padding: 6px 12px; cursor: pointer; font-size: 14px; touch-action: manipulation; }
    .rv-tabs { display: flex; gap: 4px; margin-bottom: 10px; flex-wrap: wrap; }
    .rv-tabs button {
      flex: 1 1 18%; min-width: 56px; border: 1px solid #48484a; background: #2c2c2e;
      color: #8e8e93; border-radius: 9px; padding: 7px 2px; font-size: 11px; font-weight: 600;
      cursor: pointer; touch-action: manipulation;
    }
    .rv-tabs button.on { background: #ff453a; border-color: #ff453a; color: #fff; }
    .rv-sec { font-size: 11px; text-transform: uppercase; color: #8e8e93; margin: 12px 0 6px; }
    .rv-row { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 6px 0; border-bottom: 1px solid #2c2c2e; }
    .rv-row:last-child { border-bottom: none; }
    .rv-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; flex: 1; }
    .rv-btn { flex-shrink: 0; border: none; border-radius: 8px; padding: 7px 12px; font-size: 12px; font-weight: 600; cursor: pointer; touch-action: manipulation; }
    .rv-add { background: #ff453a; color: #fff; }
    .rv-back { background: #0a84ff; color: #fff; }
    .rv-warn { background: #ff9f0a; color: #000; }
    .rv-stop { background: #3a3a3c; color: #ff6961; }
    .rv-empty { color: #8e8e93; padding: 8px 0; }
    .rv-note { font-size: 11px; color: #636366; margin-top: 10px; line-height: 1.45; }
    .rv-toast {
      position: fixed; left: 50%; bottom: 150px; transform: translateX(-50%);
      z-index: 10001; background: #ff453a; color: #fff; padding: 9px 16px;
      border-radius: 11px; font: 600 13px system-ui; box-shadow: 0 4px 16px rgba(0,0,0,.4);
      max-width: 86vw; text-align: center;
    }
    .rv-input {
      width: 100%; box-sizing: border-box; background: #2c2c2e; color: #f2f2f7;
      border: 1px solid #48484a; border-radius: 9px; padding: 9px 11px; font-size: 14px; margin-bottom: 6px;
    }
    .rv-toggle {
      position: relative; width: 52px; height: 30px; flex-shrink: 0; cursor: pointer; touch-action: manipulation;
    }
    .rv-toggle input { display: none; }
    .rv-toggle .rv-sl {
      position: absolute; inset: 0; background: #3a3a3c; border-radius: 15px; transition: .2s;
    }
    .rv-toggle .rv-sl::before {
      content: ''; position: absolute; width: 24px; height: 24px; left: 3px; top: 3px;
      background: #fff; border-radius: 50%; transition: .2s;
    }
    .rv-toggle input:checked + .rv-sl { background: #30d158; }
    .rv-toggle input:checked + .rv-sl::before { transform: translateX(22px); }
    .rv-shockwrap { position: relative; }
    .rv-shockblur { filter: blur(18px) !important; }
    .rv-shocktag, .rv-lagtag, .rv-stickertag {
      display: inline-block; margin-top: 4px; padding: 5px 10px; border-radius: 9px;
      background: rgba(255,159,10,.2); color: #ff9f0a; font-size: 12px; font-weight: 600; cursor: pointer;
      touch-action: manipulation; border: none;
    }
    .rv-ghostplaque {
      margin: 4px 0; padding: 8px 12px; border-radius: 10px; border: 1px dashed #48484a;
      background: rgba(10,132,255,.08); color: #8e8e93; font-size: 12px;
    }
    .rv-ghostplaque .rv-clear { float: right; border: none; background: none; color: #0a84ff; cursor: pointer; font-size: 12px; touch-action: manipulation; }
    .rv-lockbtn {
      position: absolute; right: 6px; bottom: 6px; z-index: 5; width: 42px; height: 42px;
      border-radius: 50%; border: 1px solid #48484a; background: #2c2c2e; color: #ff9f0a;
      font-size: 17px; cursor: pointer; touch-action: manipulation;
    }
    .rv-pulse { animation: rv-pulse-anim 1s infinite; }
    @keyframes rv-pulse-anim { 0%,100% { box-shadow: 0 0 0 0 rgba(255,69,58,.6);} 50% { box-shadow: 0 0 0 10px rgba(255,69,58,0);} }
    .rv-modal {
      position: fixed; inset: 0; z-index: 10000; background: rgba(0,0,0,.65);
      display: flex; align-items: center; justify-content: center; padding: 20px;
    }
    .rv-modal-box {
      background: #1c1c1e; color: #f2f2f7; border-radius: 14px; padding: 16px;
      width: min(320px, 92vw); font-family: system-ui, sans-serif; font-size: 13px;
      border: 1px solid #38383a;
    }
    .rv-modal-box .rv-url { word-break: break-all; color: #ff9f0a; margin: 8px 0; }
    /* антиреклама */
    .rv-adhidden { display: none !important; }
    /* энергосбережение */
    body.rv-energy * {
      backdrop-filter: none !important; -webkit-backdrop-filter: none !important;
      box-shadow: none !important; transition: none !important; animation-duration: .01s !important;
    }
    body.rv-energy video, body.rv-energy .video, body.rv-energy .gif, body.rv-energy .round {
      animation-play-state: paused !important;
    }
  `;

  function injectStyles() {
    if (document.getElementById('rv-styles')) return;
    const s = document.createElement('style');
    s.id = 'rv-styles'; s.textContent = css;
    (document.head || document.documentElement).appendChild(s);
  }

  /* ================================================================
     4. ТОСТ, КРАШ, МОДАЛКИ
  ================================================================ */
  function toast(msg, ms) {
    document.querySelectorAll('.rv-toast').forEach(t => t.remove());
    const t = document.createElement('div');
    t.className = 'rv-toast'; t.textContent = msg;
    document.body.appendChild(t);
    setTimeout(() => t.remove(), ms || 2600);
  }

  function fakeCrash() {
    if (document.getElementById('rv-crash')) return;
    const o = document.createElement('div');
    o.id = 'rv-crash';
    o.style.cssText = 'position:fixed;inset:0;background:#000;z-index:2147483647;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:10px;color:#777;font:14px system-ui;text-align:center;padding:20px;';
    o.innerHTML = '<div style="font-size:34px">✕</div><div>Не удаётся подключиться.<br>Перезапуск Telegram…</div>';
    document.documentElement.appendChild(o);
    setTimeout(() => location.reload(), 1400);
  }

  function modal(html) {
    return new Promise((resolve) => {
      const m = document.createElement('div');
      m.className = 'rv-modal';
      const box = document.createElement('div');
      box.className = 'rv-modal-box';
      box.innerHTML = html;
      m.appendChild(box);
      document.body.appendChild(m);
      const done = (v) => { m.remove(); resolve(v); };
      m.addEventListener('click', (e) => { if (e.target === m) done(null); });
      box.querySelectorAll('[data-rv]').forEach(b =>
        b.addEventListener('click', () => done(b.getAttribute('data-rv'))));
      return done;
    });
  }

  function confirmDialog(text) {
    return modal(`<div>${text}</div>
      <div style="display:flex;gap:8px;margin-top:14px">
        <button class="rv-btn rv-add" data-rv="1" style="flex:1">Да</button>
        <button class="rv-btn rv-stop" data-rv="" style="flex:1">Отмена</button>
      </div>`).then(v => v === '1');
  }

  /* ================================================================
     5. ПЕРЕТАСКИВАЕМЫЙ FAB + ПАНЕЛЬ С 5 ВКЛАДКАМИ
  ================================================================ */
  const TABS = ['Чаты', 'Ограничения', 'Призрак', 'Защита', 'Энергосбережение'];
  let activeTab = 0;
  let panelOpen = false;
  let fabEl = null, panelEl = null;

  function clampPos(x, y, w, h) {
    return {
      x: Math.max(4, Math.min(x, window.innerWidth - w - 4)),
      y: Math.max(4, Math.min(y, window.innerHeight - h - 4))
    };
  }

  function makeDraggable(el, onTap, onMoveEnd) {
    let sx = 0, sy = 0, ox = 0, oy = 0, dragging = false, moved = false;
    el.addEventListener('pointerdown', (e) => {
      if (e.target.closest('button, input, .rv-toggle, a')) return;
      dragging = true; moved = false;
      sx = e.clientX; sy = e.clientY;
      ox = parseFloat(el.style.left) || 0;
      oy = parseFloat(el.style.top) || 0;
      try { el.setPointerCapture(e.pointerId); } catch (err) {}
    });
    el.addEventListener('pointermove', (e) => {
      if (!dragging) return;
      const dx = e.clientX - sx, dy = e.clientY - sy;
      if (!moved && Math.hypot(dx, dy) > 7) moved = true; // порог тап/драг
      if (moved) {
        const p = clampPos(ox + dx, oy + dy, el.offsetWidth, el.offsetHeight);
        el.style.left = p.x + 'px'; el.style.top = p.y + 'px';
      }
    });
    el.addEventListener('pointerup', (e) => {
      if (!dragging) return;
      dragging = false;
      if (!moved) { onTap && onTap(e); return; }
      // прилипание FAB к ближайшему краю
      if (el === fabEl) {
        const cx = parseFloat(el.style.left) + el.offsetWidth / 2;
        const p = clampPos(cx < window.innerWidth / 2 ? 6 : window.innerWidth - el.offsetWidth - 6,
                           parseFloat(el.style.top), el.offsetWidth, el.offsetHeight);
        el.style.left = p.x + 'px'; el.style.top = p.y + 'px';
      }
      onMoveEnd && onMoveEnd(parseFloat(el.style.left), parseFloat(el.style.top));
    });
    el.addEventListener('pointercancel', () => { dragging = false; });
  }

  function updateBadge() {
    if (fabEl) fabEl.textContent = 'RV ' + Object.keys(blocked).length;
  }

  function mountUI() {
    if (fabEl) return;
    fabEl = document.createElement('button');
    fabEl.id = 'rv-fab'; fabEl.className = 'rv-fab'; fabEl.type = 'button';
    const pos = lsGet(LS.fabpos, null);
    fabEl.style.left = (pos && isFinite(pos.x)) ? pos.x + 'px' : (window.innerWidth - 76) + 'px';
    fabEl.style.top = (pos && isFinite(pos.y)) ? pos.y + 'px' : (window.innerHeight - 190) + 'px';
    makeDraggable(fabEl,
      () => { panelOpen = !panelOpen; renderPanel(); },
      (x, y) => lsSet(LS.fabpos, { x, y }));
    document.body.appendChild(fabEl);
    updateBadge();
    window.addEventListener('resize', () => {
      [fabEl, panelEl].forEach(el => {
        if (!el || el.style.display === 'none') return;
        const p = clampPos(parseFloat(el.style.left) || 0, parseFloat(el.style.top) || 0,
                           el.offsetWidth, el.offsetHeight);
        el.style.left = p.x + 'px'; el.style.top = p.y + 'px';
      });
    });
  }

  function setTab(i) {
    activeTab = i;
    renderPanel();
  }

  function el(tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }

  function toggleRow(label, checked, onChange, note) {
    const row = el('div', 'rv-row');
    const name = el('span', 'rv-name', label);
    const t = el('label', 'rv-toggle');
    const inp = document.createElement('input');
    inp.type = 'checkbox'; inp.checked = !!checked;
    inp.addEventListener('change', () => onChange(inp.checked));
    t.append(inp, el('span', 'rv-sl'));
    row.append(name, t);
    const wrap = el('div');
    wrap.appendChild(row);
    if (note) wrap.appendChild(el('div', 'rv-note', note));
    return wrap;
  }

  function renderPanel() {
    if (!panelOpen) { if (panelEl) { panelEl.remove(); panelEl = null; } return; }
    if (!panelEl) {
      panelEl = el('div', 'rv-panel');
      const pos = lsGet(LS.fabpos, null);
      panelEl.style.left = Math.max(4, window.innerWidth - 360) + 'px';
      panelEl.style.top = Math.max(4, (pos ? pos.y - 420 : window.innerHeight - 560)) + 'px';
      makeDraggable(panelEl, null, (x, y) => lsSet(LS.fabpos, { x, y }));
      document.body.appendChild(panelEl);
      panelEl.addEventListener('pointerdown', (e) => {
        if (!e.target.closest('.rv-head')) return;
        e.preventDefault();
      });
    }
    panelEl.innerHTML = '';
    panelEl.style.touchAction = 'pan-y';

    const head = el('div', 'rv-head');
    const title = el('span', 'rv-title', 'RVANKA · ' + Object.keys(blocked).length);
    const x = el('button', 'rv-x', '✕');
    x.addEventListener('click', () => { panelOpen = false; renderPanel(); });
    head.append(title, x);
    panelEl.appendChild(head);

    const tabs = el('div', 'rv-tabs');
    TABS.forEach((name, i) => {
      const b = el('button', i === activeTab ? 'on' : '', name);
      if (i === activeTab) b.classList.add('on');
      b.addEventListener('click', () => setTab(i));
      tabs.appendChild(b);
    });
    panelEl.appendChild(tabs);

    const body = el('div');
    panelEl.appendChild(body);
    [renderTabChats, renderTabLimits, renderTabGhost, renderTabGuard, renderTabEnergy][activeTab](body);

    const p = clampPos(parseFloat(panelEl.style.left) || 0, parseFloat(panelEl.style.top) || 0,
                       panelEl.offsetWidth, panelEl.offsetHeight);
    panelEl.style.left = p.x + 'px'; panelEl.style.top = p.y + 'px';
  }

  /* ================================================================
     6. ДВИЖОК СКРЫТИЯ (общий для всех вкладок)
  ================================================================ */
  const processedBubbles = new WeakSet();

  function captureUsernameFromProfile() {
    // строго внутри контейнера профиля, не по всей странице
    const scope = document.querySelector('.popup, .sidebar-right .profile, .profile');
    if (!scope) return null;
    const a = scope.querySelector('a[href*="t.me/"]');
    const u = a ? usernameFromLink(a.getAttribute('href')) : null;
    if (!u) return null;
    // привязка временного ключа u_<username> к числовому id
    for (const [id, rec] of Object.entries(blocked)) {
      if (id.startsWith('u_') && normUser(rec.username) === u) {
        const pid = currentChatId();
        if (isUserId(pid)) {
          blocked[pid] = Object.assign({}, rec, { username: u });
          delete blocked[id];
          saveBlocked();
        }
        return u;
      }
    }
    return u;
  }

  function hideBubble(b) {
    if (settings.mode === 'crash') {
      b.classList.remove('rv-hidden');
      if (!b.querySelector('.rv-stickertag')) {
        const tag = el('button', 'rv-stickertag', '⚠ скрыто: заблокированный автор');
        tag.addEventListener('click', () => fakeCrash());
        b.appendChild(tag);
      }
    } else {
      b.classList.add('rv-hidden');
    }
  }

  function processBubble(b) {
    if (!b || !b.classList) return;
    const id = getAuthorId(b);
    if (id && isBlockedId(id)) { hideBubble(b); return; }

    // скрытие ответов и пересылок от заблокированного
    const checkPeer = (scope) => {
      if (!scope) return;
      const pid = scope.getAttribute('data-peer-id') ||
                  scope.querySelector('[data-peer-id]')?.getAttribute('data-peer-id');
      if (isBlockedId(pid)) {
        if (settings.mode === 'hide') scope.classList.add('rv-hidden');
        else scope.style.opacity = '0.15';
      }
    };
    checkPeer(b.querySelector('.reply'));
    b.querySelectorAll('.reply, .forwarded, [data-peer-id].reply, .user-title[data-peer-id]').forEach(checkPeer);

    if (!b.classList.contains('is-out') && id && !isBlockedId(id)) addChip(b, id);
    if (settings.antilag) antilagProcess(b);
    if (settings.antiscam) antiscamProcess(b);
    if (settings.antiShock || settings.energy) antiShockProcess(b);
    if (settings.antiCrashStickers || settings.energy) stickerGuardProcess(b);
    if (settings.antiDelete) antiDeleteScan(b);
  }

  function addChip(bubble, id) {
    if (bubble.querySelector('.rv-chip')) return;
    const name = bubble.querySelector('.name');
    if (!name) return;
    const chip = el('button', 'rv-chip', 'В игнор');
    chip.type = 'button';
    chip.addEventListener('click', (e) => {
      e.preventDefault(); e.stopPropagation();
      const label = getAuthorName(bubble, id);
      blocked[id] = { name: label, username: null, added: Date.now() };
      saveBlocked(); renderPanel(); scheduleSweep();
      toast('Пользователь в игноре.');
    });
    name.appendChild(chip);
  }

  let sweepTimer = 0, rafQueued = false;
  function scheduleSweep() {
    if (sweepTimer) return;
    sweepTimer = setTimeout(() => { sweepTimer = 0; queueSweep(); }, 120); // дебаунс 120 мс
  }
  function queueSweep() {
    if (rafQueued) return;
    rafQueued = true;
    requestAnimationFrame(() => { rafQueued = false; sweep(); });
  }

  function sweep() {
    // обрабатываем добавленные узлы, а не весь документ
    pendingNodes.forEach(node => {
      if (!(node instanceof Element)) return;
      if (node.matches && node.matches('.bubble')) processBubble(node);
      if (node.querySelectorAll) node.querySelectorAll('.bubble').forEach(processBubble);
    });
    pendingNodes.length = 0;

    // списки чатов: скрываем заблокированных
    document.querySelectorAll('[data-peer-id]').forEach(node => {
      const id = node.getAttribute('data-peer-id');
      if (!isBlockedId(id)) return;
      const item = node.closest('.chatlist-chat, .search-super-item, .row, li, .chat');
      if (item) item.classList.add('rv-hidden');
    });

    if (settings.mode === 'hide') {
      document.querySelectorAll('a[href*="t.me/"]').forEach(a => {
        const u = usernameFromLink(a.getAttribute('href'));
        if (u && isBlockedUsername(u)) a.classList.add('rv-hidden');
      });
    } else {
      document.querySelectorAll('a[href*="t.me/"].rv-hidden').forEach(a => a.classList.remove('rv-hidden'));
    }

    captureUsernameFromProfile();
    if (settings.antiAds) hideAds();
    applyEnergyClass();
  }

  const pendingNodes = [];
  const mo = new MutationObserver((records) => {
    let useful = false;
    for (const r of records) {
      for (const n of r.addedNodes) {
        if (n instanceof Element && (n.matches('.bubble, .chat, .chatlist-chat') || n.querySelector?.('.bubble'))) {
          pendingNodes.push(n); useful = true;
        }
      }
    }
    if (useful) scheduleSweep();
  });

  /* ================================================================
     7. ВКЛАДКА «ЧАТЫ»
  ================================================================ */
  function renderTabChats(body) {
    const sec = el('div', 'rv-sec', 'Авторы в открытом чате');
    body.appendChild(sec);

    const map = new Map();
    document.querySelectorAll('.bubble.is-in, .bubble:not(.is-out)').forEach(b => {
      const id = getAuthorId(b);
      if (id && !isBlockedId(id)) map.set(id, getAuthorName(b, id));
    });
    if (!map.size) body.appendChild(el('div', 'rv-empty', 'Открой чат с сообщениями.'));
    [...map.entries()].forEach(([id, name]) => {
      const row = el('div', 'rv-row');
      row.appendChild(el('span', 'rv-name', `${name} (${id})`));
      const btn = el('button', 'rv-btn rv-add', 'В игнор');
      btn.addEventListener('click', () => {
        blocked[id] = { name, username: null, added: Date.now() };
        saveBlocked(); renderPanel(); scheduleSweep();
        toast('В игноре.');
      });
      row.appendChild(btn);
      body.appendChild(row);
    });

    body.appendChild(toggleRow('Блокировка случайной отправки', settings.sendLock, (v) => {
      settings.sendLock = v; saveSettings(); mountSendLock();
    }, 'Замок у поля ввода + подтверждение перед голосовым, стикером и звонком.'));

    const sec2 = el('div', 'rv-sec', 'Навигация');
    body.appendChild(sec2);
    const bStart = el('button', 'rv-btn rv-back', 'В начало (№1)');
    bStart.style.width = '100%';
    bStart.addEventListener('click', goToFirstMessage);
    body.appendChild(bStart);
    body.appendChild(el('div', 'rv-note', 'Переход к сообщению №1; если удалено — пробуются №2–5.'));
  }

  function goToFirstMessage() {
    const chatId = currentChatId();
    if (!chatId) { toast('Открой чат.'); return; }
    // приватная группа/канал — t.me/c/<internalId>/1; публичная — t.me/<username>/1
    const info = document.querySelector('.chat-info');
    const unameLink = info?.querySelector('a[href*="t.me/"]');
    const uname = unameLink ? usernameFromLink(unameLink.getAttribute('href')) : null;
    const tryMid = (mid) => {
      if (window.appDialogsManager && appChatManager) { /* noop */ }
      // внутренняя навигация Web K
      try {
        if (window.appImManager && appImManager.setInnerPeer) {
          const pid = chatId.startsWith('-') ? chatId : Number(chatId);
          appImManager.setInnerPeer({ peerId: pid, mid });
          return true;
        }
      } catch (e) {}
      // fallback по ссылке
      const url = chatId.startsWith('-')
        ? (uname ? `https://t.me/${uname}/${mid}` : null)
        : (uname ? `https://t.me/${uname}/${mid}` : null);
      if (!url && chatId.startsWith('-')) {
        // приватный peer без юзернейма — нужен внутренний id
        toast('Для приватного чата нужен внутренний id — используй внутреннюю навигацию.');
        return false;
      }
      if (url) location.href = url;
      return !!url;
    };
    let mid = 1;
    const attempt = () => {
      if (tryMid(mid)) {
        // проверяем, появилось ли сообщение
        setTimeout(() => {
          const found = document.querySelector(`.bubble[data-mid="${mid}"], #message-${mid}`);
          if (!found && mid < 5) { mid++; attempt(); }
          else if (found) found.scrollIntoView({ block: 'center' });
          else toast('Первые сообщения недоступны.');
        }, 1200);
      }
    };
    attempt();
  }

  /* ---------- замок отправки ---------- */
  let sendLockMounted = false;
  function mountSendLock() {
    const wrap = document.querySelector('.chat-input, .input-message-container, .rows-scroll-container');
    if (!wrap) return;
    let btn = document.getElementById('rv-sendlock');
    if (!btn) {
      btn = el('button', 'rv-lockbtn', '🔓');
      btn.id = 'rv-sendlock';
      wrap.style.position = wrap.style.position || 'relative';
      wrap.appendChild(btn);
      btn.addEventListener('click', (e) => {
        e.preventDefault(); e.stopPropagation();
        settings.sendLock = !settings.sendLock; saveSettings();
        btn.textContent = settings.sendLock ? '🔒' : '🔓';
        toast(settings.sendLock ? 'Отправка заблокирована.' : 'Отправка разблокирована.');
      });
    }
    btn.textContent = settings.sendLock ? '🔒' : '🔓';
    sendLockMounted = true;
  }

  function sendGuardCapture(e) {
    if (!settings.sendLock) return false;
    const sendBtn = e.target.closest('.btn-send, .btn-circle-send, [class*="send"], .chat-input-send');
    const isVoice = !!e.target.closest('.btn-record, .record, [class*="record"], .btn-circle-microphone');
    const isSticker = !!e.target.closest('.sticker, .emoticons, [class*="sticker"]');
    if (sendBtn || isVoice || isSticker) {
      e.preventDefault(); e.stopPropagation();
      confirmDialog('Замок включён: отправить?').then(ok => { if (ok) e.target.click(); });
      return true;
    }
    return false;
  }

  /* ---------- перехват /mute и Enter ---------- */
  const CMD_RE = /^\s*\/mute\b/i;
  let pendingMuteBubble = null;

  function interceptComposer(e) {
    const input = e.target.closest('.input-message-input[contenteditable], textarea, .input-message-input');
    if (!input) return;
    if (e.type === 'keydown' && (e.key === 'Enter') && !e.shiftKey) {
      const text = (input.textContent || input.value || '').trim();
      if (CMD_RE.test(text)) {
        e.preventDefault(); e.stopPropagation();
        runMuteCommand(input, text);
      } else if (settings.sendLock) {
        e.preventDefault(); e.stopPropagation();
        confirmDialog('Замок: отправить сообщение?').then(ok => {
          if (ok) { e.target.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); }
        });
      }
    }
  }

  function composerText() {
    const input = document.querySelector('.input-message-input[contenteditable], .input-message-input, textarea');
    return (input?.textContent || input?.value || '').trim();
  }

  function clearComposer() {
    const input = document.querySelector('.input-message-input[contenteditable], .input-message-input, textarea');
    if (!input) return;
    if (input.isContentEditable) input.textContent = '';
    else input.value = '';
    input.dispatchEvent(new Event('input', { bubbles: true }));
  }

  function runMuteCommand(input, text) {
    const reply = document.querySelector('.reply');
    let targetBubble = null;
    if (reply) {
      // находим .bubble, к которому привязан ответ
      const container = reply.closest('.input-message-container, .chat-input') || document;
      const midAttr = reply.getAttribute('data-mid') || reply.getAttribute('data-reply-to');
      targetBubble = midAttr
        ? document.querySelector(`.bubble[data-mid="${midAttr}"]`)
        : null;
      if (!targetBubble) {
        // ближайший сверху исходный .bubble
        const all = [...document.querySelectorAll('.bubble')];
        targetBubble = all.reverse().find(b => b.compareDocumentPosition(reply) & Node.DOCUMENT_POSITION_FOLLOWING);
      }
    }
    clearComposer();
    if (!targetBubble) { toast('/mute: ответь на сообщение цели.'); return; }
    const authorId = getAuthorId(targetBubble);
    if (authorId) {
      blocked[authorId] = { name: getAuthorName(targetBubble, authorId), username: null, added: Date.now() };
      saveBlocked(); scheduleSweep();
      toast('Автор добавлен в игнор.');
    }
    chainDeleteForEveryone(targetBubble);
  }

  /* ---------- цепочка удаления «у всех» ---------- */
  async function chainDeleteForEveryone(bubble) {
    try {
      const ev = new MouseEvent('contextmenu', { bubbles: true, cancelable: true, view: window });
      bubble.dispatchEvent(ev);
      await sleep(350);
      // контекстное меню Web K
      const menu = document.querySelector('.contextmenu, .btn-menu, [class*="contextmenu"], .popup .btn-menu');
      if (!menu) { toast('Меню не открылось — локальное скрытие.'); return; }
      const delBtn = [...menu.querySelectorAll('.btn-menu-item, button, .btn')]
        .find(b => /удалить|delete/i.test(b.textContent || ''));
      if (!delBtn) { toast('Пункт «Удалить» не найден.'); return; }
      delBtn.click();
      await sleep(600);
      // окно подтверждения с галочкой «удалить у всех»
      const popup = document.querySelector('.popup, .confirmation-popup, [class*="popup"]');
      const ok = await (async () => {
        if (!popup) return false;
        const cb = [...popup.querySelectorAll('input[type="checkbox"], .checkbox-field')]
          .find(c => /всех|all|также|also/i.test((c.closest('label') || c.parentElement)?.textContent || ''));
        if (cb) {
          const input = cb.tagName === 'INPUT' ? cb : cb.querySelector('input');
          (input || cb).click();
          await sleep(200);
        }
        const yes = [...popup.querySelectorAll('button, .btn')]
          .find(b => /удалить|delete|ok|да/i.test(b.textContent || '') && !/отмена|cancel/i.test(b.textContent || ''));
        if (yes) { yes.click(); return true; }
        return false;
      })();
      toast(ok ? 'Запрос на удаление отправлен.' : 'Подтверждение не найдено.');
    } catch (err) {
      toast('Ошибка цепочки удаления.');
    }
  }

  /* ================================================================
     8. ВКЛАДКА «ОГРАНИЧЕНИЯ»
  ================================================================ */
  let massDeleteRunning = false;
  let massDeleteStop = false;

  function renderTabLimits(body) {
    body.appendChild(toggleRow('Реакция на скрытый элемент: краш (иначе — тихое скрытие)',
      settings.mode === 'crash', (v) => {
        settings.mode = v ? 'crash' : 'hide'; saveSettings(); scheduleSweep(); renderPanel();
      }, '«Краш»: шуточный полноэкранный оверлей с перезапуском через 1,4 с.'));

    const secU = el('div', 'rv-sec', 'Добавить по @юзернейму');
    body.appendChild(secU);
    const inp = el('input', 'rv-input');
    inp.placeholder = '@username';
    const btnU = el('button', 'rv-btn rv-add', 'Заблокировать');
    btnU.style.width = '100%';
    btnU.addEventListener('click', () => {
      const u = normUser(inp.value);
      if (!/^[a-z0-9_]{3,}$/i.test(u)) { toast('Некорректный юзернейм.'); return; }
      if (getEntryByUsername(u)) { toast('Уже в списке.'); return; }
      blocked['u_' + u] = { name: '@' + u, username: u, added: Date.now() };
      saveBlocked(); renderPanel(); scheduleSweep();
      toast('@' + u + ' заблокирован.');
    });
    body.append(inp, btnU);

    const secList = el('div', 'rv-sec', 'Заблокированные');
    body.appendChild(secList);
    const entries = Object.entries(blocked);
    if (!entries.length) body.appendChild(el('div', 'rv-empty', 'Список пуст.'));
    entries.forEach(([id, rec]) => {
      const row = el('div', 'rv-row');
      row.appendChild(el('span', 'rv-name', `${rec.name}${rec.username ? ' @' + rec.username : ''} (${id})`));
      const btn = el('button', 'rv-btn rv-back', 'Вернуть');
      btn.addEventListener('click', () => { delete blocked[id]; saveBlocked(); renderPanel(); scheduleSweep(); toast('Возвращён.'); });
      row.appendChild(btn);
      body.appendChild(row);
    });

    const secD = el('div', 'rv-sec', 'Удаление своих сообщений');
    body.appendChild(secD);
    const b1 = el('button', 'rv-btn rv-warn', 'Удалить все свои здесь (у всех)');
    b1.style.width = '100%';
    b1.addEventListener('click', () => confirmMassDelete(false));
    const b2 = el('button', 'rv-btn rv-warn', 'Удалить свои во всех группах');
    b2.style.width = '100%'; b2.style.marginTop = '6px';
    b2.addEventListener('click', () => confirmMassDelete(true));
    const bStop = el('button', 'rv-btn rv-stop', 'Стоп удаление');
    bStop.style.width = '100%'; bStop.style.marginTop = '6px';
    bStop.addEventListener('click', () => { massDeleteStop = true; toast('Остановка…'); });
    body.append(b1, b2, bStop);

    body.appendChild(el('div', 'rv-note',
      '/mute — введи в ответе на сообщение цели: автор уйдёт в игнор и запустится удаление. Сервер разрешает «удалить у всех» только в личке или в группе с правами админа; в обычной группе без прав выполнится локальное скрытие.'));
  }

  /* ---------- подтверждение массового удаления (ввод слова до закрытия окна) ---------- */
  async function confirmMassDelete(allGroups) {
    return new Promise((resolve) => {
      const m = el('div', 'rv-modal');
      const box = el('div', 'rv-modal-box');
      const title = allGroups ? 'ВО ВСЕХ ГРУППАХ' : `в чате «${currentChatTitle()}»`;
      box.innerHTML = `<div style="font-weight:700;margin-bottom:8px">Удалить все свои сообщения ${title}?</div>
        <div style="color:#8e8e93;margin-bottom:10px">Введи слово <b>${allGroups ? 'ГРУППЫ' : 'УДАЛИТЬ'}</b>:</div>
        <input class="rv-input" id="rv-delword" autocomplete="off">
        <div style="display:flex;gap:8px;margin-top:6px">
          <button class="rv-btn rv-add" id="rv-ok" style="flex:1">Подтвердить</button>
          <button class="rv-btn rv-stop" id="rv-no" style="flex:1">Отмена</button>
        </div>`;
      m.appendChild(box);
      document.body.appendChild(m);
      const input = box.querySelector('#rv-delword');
      const word = allGroups ? 'ГРУППЫ' : 'УДАЛИТЬ';
      const finish = (go) => { m.remove(); resolve(go); };
      box.querySelector('#rv-ok').addEventListener('click', () => {
        if (input.value.trim().toUpperCase() === word) finish(true);
        else { toast('Неверное слово.'); input.classList.add('rv-pulse'); setTimeout(() => input.classList.remove('rv-pulse'), 1100); }
      });
      box.querySelector('#rv-no').addEventListener('click', () => finish(false));
      m.addEventListener('click', (e) => { if (e.target === m) finish(false); });
    }).then(async (ok) => {
      if (!ok) return;
      if (allGroups) await deleteInAllGroups();
      else await deleteMyMessagesHere();
    });
  }

  /* ---------- удалить свои сообщения в текущем чате ---------- */
  async function deleteMyMessagesHere() {
    if (massDeleteRunning) { toast('Уже идёт удаление.'); return; }
    massDeleteRunning = true; massDeleteStop = false;
    let deleted = 0;
    try {
      // многоразовое выделение через контекстное меню
      for (let pass = 0; pass < 200 && !massDeleteStop; pass++) {
        const mine = [...document.querySelectorAll('.bubble.is-out')]
          .find(b => !b.classList.contains('rv-deleting'));
        if (!mine) break;
        // подгружаем историю вверх
        const scroller = document.querySelector('.scrollable, .bubbles-inner, .chat-container');
        if (scroller) scroller.scrollTop = 0;
        await sleep(250);
        mine.classList.add('rv-deleting');
        mine.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
        await sleep(400);
        const menu = document.querySelector('.contextmenu, .btn-menu, [class*="contextmenu"]');
        if (!menu) { mine.classList.remove('rv-deleting'); continue; }
        const del = [...menu.querySelectorAll('.btn-menu-item, button, .btn')]
          .find(b => /удалить|delete/i.test(b.textContent || ''));
        if (!del) { mine.classList.remove('rv-deleting'); continue; }
        del.click();
        await sleep(500);
        const popup = document.querySelector('.popup, .confirmation-popup, [class*="popup"]');
        if (popup) {
          const cb = [...popup.querySelectorAll('input[type="checkbox"], .checkbox-field')]
            .find(c => /всех|all|также|also/i.test((c.closest('label') || c.parentElement)?.textContent || ''));
          if (cb) (cb.tagName === 'INPUT' ? cb : cb.querySelector('input') || cb).click();
          await sleep(150);
          const yes = [...popup.querySelectorAll('button, .btn')]
            .find(b => /удалить|delete/i.test(b.textContent || '') && !/отмена|cancel/i.test(b.textContent || ''));
          if (yes) yes.click();
        }
        deleted++;
        toast(`Удалено: ${deleted}`);
        await sleep(450); // пауза от FloodWait
        mine.remove();
      }
    } finally {
      massDeleteRunning = false;
      toast(massDeleteStop ? `Остановлено. Удалено: ${deleted}` : `Готово. Удалено: ${deleted}`);
    }
  }

  /* ---------- удалить свои сообщения во всех группах ---------- */
  function collectGroups() {
    // жёсткая фильтрация: только группы/супергруппы; лички — положительный userId без типа группы;
    // каналы — отрицательный peerId с типом channel. Web K помечает диалоги data-peer-id + классы.
    const groups = new Map();
    document.querySelectorAll('.chatlist-chat, .chat, li.chat').forEach(item => {
      const pid = item.getAttribute('data-peer-id') ||
                  item.querySelector('[data-peer-id]')?.getAttribute('data-peer-id');
      if (!pid) return;
      const title = item.querySelector('.peer-title, .dialog-title, .user-title')?.textContent.trim() || pid;
      const isChannel = !!item.querySelector('.is-channel, .channel, [data-peer-id^="-10"], [class*="channel"]') ||
                       /канал|channel/i.test(item.className || '');
      const isGroup = /group|supergroup|мегагрупп|групп/i.test(item.className || '') ||
                      item.querySelector('.is-group, .group, [class*="group"]');
      if (isChannel) return;                       // каналы пропускаем
      if (!isGroup && isUserId(pid)) return;       // личка пропускаем
      groups.set(pid, title);
    });
    return [...groups.entries()];
  }

  async function deleteInAllGroups() {
    const groups = collectGroups();
    if (!groups.length) { toast('Группы не найдены.'); return; }
    // выбор с чекбоксами
    const chosen = await new Promise((resolve) => {
      const m = el('div', 'rv-modal');
      const box = el('div', 'rv-modal-box');
      box.innerHTML = `<div style="font-weight:700;margin-bottom:8px">Найдено групп: ${groups.length}. Сними важные:</div>
        <div id="rv-grlist" style="max-height:40vh;overflow-y:auto"></div>
        <div style="display:flex;gap:8px;margin-top:10px">
          <button class="rv-btn rv-add" id="rv-go" style="flex:1">Далее</button>
          <button class="rv-btn rv-stop" id="rv-no" style="flex:1">Отмена</button>
        </div>`;
      const list = box.querySelector('#rv-grlist');
      groups.forEach(([pid, title]) => {
        const row = el('div', 'rv-row');
        const lab = document.createElement('label');
        lab.style.display = 'flex'; lab.style.alignItems = 'center'; lab.style.gap = '8px'; lab.style.flex = '1';
        const cb = document.createElement('input');
        cb.type = 'checkbox'; cb.checked = true; cb.dataset.pid = pid;
        lab.append(cb, document.createTextNode(title));
        row.appendChild(lab);
        list.appendChild(row);
      });
      m.appendChild(box);
      document.body.appendChild(m);
      const finish = (v) => { m.remove(); resolve(v); };
      box.querySelector('#rv-go').addEventListener('click', () =>
        finish([...list.querySelectorAll('input:checked')].map(i => i.dataset.pid)));
      box.querySelector('#rv-no').addEventListener('click', () => finish(null));
    });
    if (!chosen) return;
    // прогресс в localStorage — можно продолжить после сворачивания WebView
    let prog = lsGet(LS.ghostProgress, { queue: chosen, idx: 0, deleted: 0 }) || { queue: chosen, idx: 0, deleted: 0 };
    prog.queue = chosen;
    massDeleteRunning = true; massDeleteStop = false;
    try {
      for (; prog.idx < prog.queue.length && !massDeleteStop; prog.idx++) {
        const pid = prog.queue[prog.idx];
        // открыть группу через внутреннюю навигацию
        try {
          if (window.appImManager && appImManager.setInnerPeer) appImManager.setInnerPeer({ peerId: Number(pid) });
        } catch (e) {}
        await sleep(1200);
        let n = 0;
        for (let pass = 0; pass < 100 && !massDeleteStop; pass++) {
          const mine = [...document.querySelectorAll('.bubble.is-out')]
            .find(b => !b.classList.contains('rv-deleting'));
          if (!mine) break;
          const sc = document.querySelector('.scrollable, .bubbles-inner');
          if (sc) sc.scrollTop = 0;
          await sleep(200);
          mine.classList.add('rv-deleting');
          mine.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
          await sleep(400);
          const menu = document.querySelector('.contextmenu, .btn-menu, [class*="contextmenu"]');
          const del = menu && [...menu.querySelectorAll('.btn-menu-item, button, .btn')]
            .find(b => /удалить|delete/i.test(b.textContent || ''));
          if (del) {
            del.click();
            await sleep(500);
            const popup = document.querySelector('.popup, .confirmation-popup, [class*="popup"]');
            if (popup) {
              const cb = [...popup.querySelectorAll('input[type="checkbox"], .checkbox-field')]
                .find(c => /всех|all|также|also/i.test((c.closest('label') || c.parentElement)?.textContent || ''));
              if (cb) (cb.tagName === 'INPUT' ? cb : cb.querySelector('input') || cb).click();
              await sleep(150);
              const yes = [...popup.querySelectorAll('button, .btn')]
                .find(b => /удалить|delete/i.test(b.textContent || '') && !/отмена|cancel/i.test(b.textContent || ''));
              if (yes) yes.click();
            }
            n++; prog.deleted++;
          }
          toast(`Группа ${prog.idx + 1}/${prog.queue.length} · удалено: ${n}`);
          await sleep(450);
          mine.remove();
        }
        lsSet(LS.ghostProgress, prog);
      }
      lsSet(LS.ghostProgress, { queue: [], idx: 0, deleted: 0 });
      toast(massDeleteStop ? 'Остановлено. Прогресс сохранён.' : 'Все группы обработаны.');
    } finally {
      massDeleteRunning = false;
    }
  }

  /* ================================================================
     9. ВКЛАДКА «ПРИЗРАК»: анти-прочтение + антиудаление
  ================================================================ */
  const READ_RE = /messages\.readHistory|channels\.readHistory|messages\.readMessageContents/;

  function wrapGhost() {
    // 1) Worker.postMessage — Web K гоняет MTProto через воркеры
    if (!Worker.prototype.__rvWrapped) {
      const orig = Worker.prototype.postMessage;
      Worker.prototype.postMessage = function (msg, ...rest) {
        if (settings.ghost && !settings.ghostOnce && isReadRequest(msg)) {
          return; // глотаем запрос прочтения
        }
        if (settings.ghostOnce && isReadRequest(msg)) {
          settings.ghostOnce = false; saveSettings(); // разовый пропуск
        }
        return orig.call(this, msg, ...rest);
      };
      Worker.prototype.__rvWrapped = true;
    }
    // 2) WebSocket.send — на случай прямого сокета
    if (!WebSocket.prototype.__rvWrapped) {
      const origS = WebSocket.prototype.send;
      WebSocket.prototype.send = function (data, ...rest) {
        try {
          const s = typeof data === 'string' ? data : '';
          if (settings.ghost && !settings.ghostOnce && READ_RE.test(s)) return;
        } catch (e) {}
        return origS.call(this, data, ...rest);
      };
      WebSocket.prototype.__rvWrapped = true;
    }
    // 3) fetch — на случай HTTP-слоя
    if (!window.fetch.__rvWrapped) {
      const origF = window.fetch;
      window.fetch = function (url, opts, ...rest) {
        try {
          const body = opts && opts.body ? String(opts.body) : '';
          if (settings.ghost && !settings.ghostOnce && READ_RE.test(String(url)) ) {
            return Promise.resolve(new Response('{}', { status: 200 }));
          }
          if (settings.ghost && !settings.ghostOnce && READ_RE.test(body)) {
            return Promise.resolve(new Response('{}', { status: 200 }));
          }
        } catch (e) {}
        return origF.call(this, url, opts, ...rest);
      };
      window.fetch.__rvWrapped = true;
    }
  }

  function isReadRequest(msg) {
    try {
      const s = typeof msg === 'string' ? msg : JSON.stringify(msg);
      return READ_RE.test(s);
    } catch (e) { return false; }
  }

  function ghostIndicator() {
    const fab = document.getElementById('rv-fab');
    if (!fab) return;
    fab.style.borderColor = settings.ghost ? '#30d158' : '#ff453a';
  }

  function renderTabGhost(body) {
    body.appendChild(el('div', 'rv-sec', 'Невидимка (без двух галочек)'));
    body.appendChild(toggleRow('Анти-прочтение', settings.ghost, (v) => {
      settings.ghost = v; saveSettings(); wrapGhost(); ghostIndicator();
      toast(v ? 'Невидимка активна.' : 'Невидимка выключена.');
    }, 'Блокируются messages.readHistory, channels.readHistory и readMessageContents на уровне Worker/WebSocket/fetch. Внимание: ответ в чат, реакция или голос в опросе всё равно засчитают прочтение на сервере Telegram.'));

    const bOnce = el('button', 'rv-btn rv-back', 'Отметить прочитанным (разово)');
    bOnce.style.width = '100%';
    bOnce.addEventListener('click', () => {
      settings.ghostOnce = true; saveSettings();
      toast('Следующий запрос прочтения будет пропущен.');
    });
    body.appendChild(bOnce);

    body.appendChild(el('div', 'rv-sec', 'Антиудаление сообщений'));
    body.appendChild(toggleRow('Кэшировать входящие', settings.antiDelete, (v) => {
      settings.antiDelete = v; saveSettings();
    }, 'Сохраняются только сообщения, успевшие прийти при открытом WebView. При удалении или правке появляется плашка с оригиналом.'));
    const bClear = el('button', 'rv-btn rv-stop', 'Очистить кэш сообщений');
    bClear.style.width = '100%'; bClear.style.marginTop = '6px';
    bClear.addEventListener('click', () => {
      msgCache = {};
      try { lsSet(LS.cache, {}); } catch (e) {}
      if (idb) {
        try { idb.transaction('msgs', 'readwrite').objectStore('msgs').clear(); } catch (e) {}
      }
      document.querySelectorAll('.rv-ghostplaque').forEach(p => p.remove());
      toast('Кэш очищен.');
    });
    body.appendChild(bClear);
  }

  /* ---------- антиудаление ---------- */
  function attachTypeOf(b) {
    if (b.querySelector('video, .video, .round')) return 'video';
    if (b.querySelector('.sticker')) return 'sticker';
    if (b.querySelector('.audio, .voice, .audio-message')) return 'voice';
    if (b.querySelector('img, .photo, .media-photo')) return 'photo';
    return 'text';
  }

  function bubbleKey(b) {
    const chat = currentChatId() || 'unknown';
    const mid = bubbleMid(b);
    if (!mid) return null;
    return chat + ':' + mid;
  }

  function antiDeleteScan(b) {
    if (!b.classList.contains('is-in')) return;
    const key = bubbleKey(b);
    if (!key) return;
    const textEl = b.querySelector('.message, .bubble-content, .text-content');
    const text = (textEl?.textContent || '').trim();
    const prev = msgCache[key];
    if (!prev) {
      if (!text && !b.querySelector('.media-photo, .photo, video, .sticker, .audio')) return;
      const rec = {
        k: key, chat: currentChatId(), mid: bubbleMid(b),
        author: getAuthorName(b, getAuthorId(b) || '?'),
        t: Date.now(), text: text.slice(0, 1500), attach: attachTypeOf(b)
      };
      cachePut(key, rec); idbPut(rec);
    } else if (prev.text && text && text !== prev.text && !prev.edited) {
      prev.edited = true; prev.newText = text.slice(0, 1500);
      cachePut(key, prev); idbPut(prev);
      showPlaque(b, `Изменено · Было: ${prev.text.slice(0, 120)}`, key);
    }
  }

  function showPlaque(bubble, text, key) {
    if (bubble.querySelector('.rv-ghostplaque')) return;
    const p = el('div', 'rv-ghostplaque');
    const clear = el('button', 'rv-clear', 'очистить');
    clear.addEventListener('click', (e) => {
      e.stopPropagation(); p.remove(); cacheRemove(key); idbDelete(key);
    });
    p.appendChild(clear);
    p.appendChild(document.createTextNode(' 👻 ' + text));
    bubble.appendChild(p);
  }

  // ловим удаление из DOM (не из-за прокрутки): периодическая сверка кэша
  let delCheckTimer = 0;
  function startDeleteWatcher() {
    clearInterval(delCheckTimer);
    delCheckTimer = setInterval(() => {
      if (!settings.antiDelete || document.hidden) return;
      for (const key of Object.keys(msgCache)) {
        const [chat, mid] = key.split(':');
        if (String(currentChatId()) !== String(chat)) continue;
        const inDom = document.querySelector(`.bubble[data-mid="${mid}"], #message-${mid}, .bubble[data-mid="${mid}"]`);
        if (!inDom) {
          const rec = msgCache[key];
          delete msgCache[key]; idbDelete(key);
          try { lsSet(LS.cache, msgCache); } catch (e) {}
          toast(`👻 Удалено собеседником: «${(rec.text || rec.attach).slice(0, 80)}»`, 5000);
        }
      }
    }, 3000);
  }

  /* ================================================================
     10. ВКЛАДКА «ЗАЩИТА»
  ================================================================ */
  function renderTabGuard(body) {
    body.appendChild(el('div', 'rv-sec', 'Анти-шок (размытие входящего медиа)'));
    body.appendChild(toggleRow('Мгновенный блюр входящего', settings.antiShock, (v) => {
      settings.antiShock = v; saveSettings(); scheduleSweep();
    }, 'Новые фото/видео/стикеры/GIF размываются до нажатия «Показать». Подозрительный тёмно-красный контент определяется локально на 64×64-canvas.'));
    const rowT = el('div', 'rv-row');
    rowT.appendChild(el('span', 'rv-name', `Порог красного: ${settings.shockThreshold}%`));
    const rng = document.createElement('input');
    rng.type = 'range'; rng.min = 5; rng.max = 40; rng.value = settings.shockThreshold;
    rng.style.width = '110px';
    rng.addEventListener('change', () => {
      settings.shockThreshold = Number(rng.value); saveSettings(); renderPanel();
    });
    rowT.appendChild(rng);
    body.appendChild(rowT);

    body.appendChild(el('div', 'rv-sec', 'Антилаг и антикраш'));
    body.appendChild(toggleRow('Анти-юникод-бомбы', settings.antilag, (v) => {
      settings.antilag = v; saveSettings(); scheduleSweep();
    }, 'Zalgo-диакритика, bidi- и невидимые управляющие, простыни без пробелов заменяются заглушкой.'));
    body.appendChild(toggleRow('Антикраш-стикеры', settings.antiCrashStickers, (v) => {
      settings.antiCrashStickers = v; saveSettings(); scheduleSweep();
    }, `Лимит одновременно анимированных стикеров: ${settings.maxStickers}. Лишние заменяются плашкой.`));
    body.appendChild(toggleRow('Антискам: вырезать все входящие ссылки', settings.antiscam, (v) => {
      settings.antiscam = v; saveSettings(); scheduleSweep();
    }, 'Во входящих сообщениях снимаются href, клики блокируются, текст ссылки заменяется невидимым символом.'));
    body.appendChild(toggleRow('Анти-подмена ссылок', settings.antiSpoof, (v) => {
      settings.antiSpoof = v; saveSettings();
    }, 'Если видимый текст ссылки не совпадает с href — переход останавливается, показывается настоящий URL.'));
    body.appendChild(toggleRow('Скрывать рекламу Telegram', settings.antiAds, (v) => {
      settings.antiAds = v; saveSettings(); scheduleSweep();
    }, 'Прячутся официальные спонсорские блоки. Обычные рекламные посты от имени админов канала этим не удаляются.'));
  }

  /* ---------- анти-шок ---------- */
  function analyzeMedia(img) {
    return new Promise((resolve) => {
      if (settings.energyMax) { resolve({ red: 0 }); return; } // макс. экономия — без canvas
      const run = () => {
        try {
          const c = document.createElement('canvas');
          c.width = 64; c.height = 64;
          const ctx = c.getContext('2d', { willReadFrequently: true });
          ctx.drawImage(img, 0, 0, 64, 64);
          const d = ctx.getImageData(0, 0, 64, 64).data;
          let red = 0, total = 0;
          for (let i = 0; i < d.length; i += 4) {
            const r = d[i], g = d[i + 1], b = d[i + 2], a = d[i + 3];
            if (a < 60) continue;
            total++;
            // тёмно-красный/багровый
            if (r > 70 && r > g * 1.5 && r > b * 1.4 && g < 110 && b < 110) red++;
          }
          resolve({ red: total ? (red / total) * 100 : 0 });
        } catch (e) { resolve({ red: 0 }); }
      };
      if (img.tagName === 'VIDEO') {
        if (img.readyState >= 2) run();
        else { img.addEventListener('loadeddata', run, { once: true }); setTimeout(run, 1500); }
      } else if (img.complete) run();
      else { img.addEventListener('load', run, { once: true }); setTimeout(run, 1500); }
    });
  }

  async function antiShockProcess(b) {
    if (!b.classList.contains('is-in')) return;
    const medias = b.querySelectorAll('.media-photo img, .photo img, video, .sticker img, .gif img, .media-round video, .round video');
    for (const m of medias) {
      if (m.__rvShockDone) continue;
      m.__rvShockDone = true;
      if (settings.energy && !settings.antiShock) {
        // энергосбережение: стоп автовоспроизведения до тапа
        if (m.tagName === 'VIDEO') {
          m.pause(); m.autoplay = false; m.loop = false;
          const play = () => { m.play().catch(() => {}); };
          m.addEventListener('pointerdown', play, { once: true });
        }
        continue;
      }
      if (!settings.antiShock && !settings.energy) continue;
      const wrap = m.closest('.media-photo, .photo, .sticker, .gif, .media-round, .round') || m;
      wrap.classList.add('rv-shockblur');
      const { red } = await analyzeMedia(m);
      const suspicious = red >= settings.shockThreshold;
      const tag = el('button', 'rv-shocktag', suspicious ? '⚠ Скрыто: подозрительный контент' : 'Показать');
      tag.addEventListener('click', (e) => {
        e.stopPropagation();
        wrap.classList.remove('rv-shockblur');
        if (m.tagName === 'VIDEO') m.play().catch(() => {});
        tag.remove();
      });
      wrap.parentElement?.insertBefore(tag, wrap.nextSibling);
      b.appendChild(tag);
      if (suspicious) continue; // не размываем обратно
    }
  }

  /* ---------- антилаг ---------- */
  const ZALGO_RE = /[\u0300-\u036f\u1ab0-\u1aff\u1dc0-\u1dff\u20d0-\u20ff\ufe20-\ufe2f]/g;
  const BIDI_RE = /[\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/;
  function isLagBomb(text) {
    if (!text) return false;
    const zalgo = (text.match(ZALGO_RE) || []).length;
    if (text.length > 40 && zalgo / text.length > 0.25) return true;
    if ((text.match(BIDI_RE) || []).length > 3) return true;
    if (/\S{400,}/.test(text)) return true; // простыня без пробелов
    return false;
  }

  function antilagProcess(b) {
    if (!b.classList.contains('is-in')) return;
    const t = b.querySelector('.message, .text-content, .bubble-content');
    if (!t || t.__rvLagDone) return;
    if (!isLagBomb(t.textContent)) return;
    t.__rvLagDone = true;
    const original = t.innerHTML;
    t.textContent = '';
    t.appendChild(el('span', '', '⛔ Скрыт лаг-текст'));
    const show = el('button', 'rv-lagtag', 'Показать без форматирования');
    show.addEventListener('click', (e) => {
      e.stopPropagation();
      t.innerHTML = original.replace(/<[^>]+>/g, ' ');
      show.remove();
    });
    t.appendChild(show);
  }

  /* ---------- антикраш-стикеры ---------- */
  let liveStickers = 0;
  function stickerGuardProcess(b) {
    if (!b.classList.contains('is-in')) return;
    const stickers = b.querySelectorAll('.sticker, .sticker-set, [data-doc-id], canvas, .rlottie, lottie-player');
    stickers.forEach(s => {
      if (s.__rvStDone) return;
      s.__rvStDone = true;
      const docId = s.getAttribute('data-doc-id') || s.getAttribute('data-sticker-set');
      if (docId && settings.stickerBlacklist[docId]) {
        s.classList.add('rv-hidden');
        return;
      }
      // отключаем автозапуск до нажатия
      s.querySelectorAll('video, canvas').forEach(v => {
        if (v.tagName === 'VIDEO') { v.pause(); v.autoplay = false; }
      });
      if (liveStickers >= settings.maxStickers) {
        const tag = el('button', 'rv-stickertag', 'Стикер скрыт (антикраш)');
        tag.addEventListener('click', (e) => {
          e.stopPropagation();
          s.classList.remove('rv-hidden');
          s.style.visibility = 'visible';
          tag.remove();
        });
        s.classList.add('rv-hidden');
        s.parentElement?.insertBefore(tag, s.nextSibling);
      } else {
        liveStickers++;
        // ставим на паузу до ручного нажатия
        s.style.animationPlayState = 'paused';
        s.addEventListener('pointerdown', () => {
          s.style.animationPlayState = 'running';
          s.querySelectorAll('video').forEach(v => v.play().catch(() => {}));
        }, { once: true });
      }
      // блокировка пака в один тап
      if (docId) {
        const ban = el('button', 'rv-stickertag', '🚫 Бан пака');
        ban.addEventListener('click', (e) => {
          e.stopPropagation();
          settings.stickerBlacklist[docId] = true; saveSettings();
          toast('Стикерпак заблокирован.');
          scheduleSweep();
        });
        b.appendChild(ban);
      }
    });
  }

  /* ---------- антискам: вырезание ссылок ---------- */
  const URL_TEXT_RE = /(https?:\/\/[^\s<>"']+|t\.me\/[^\s<>"']+|[a-z0-9-]+\.(?:ru|com|net|org|io|me|cc|su|xyz)\b[^\s<>"']*)/gi;

  function antiscamProcess(b) {
    if (!b.classList.contains('is-in') || b.__rvScamDone) return;
    b.__rvScamDone = true;
    b.querySelectorAll('a').forEach(a => {
      const href = a.getAttribute('href') || '';
      if (/^(https?:|tg:)/i.test(href) || href.includes('t.me')) {
        a.removeAttribute('href');
        a.setAttribute('data-rv-dead', '1');
        a.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); }, true);
        a.textContent = '\u200B'.repeat(Math.max(a.textContent.length, 1));
      }
    });
    // текстовые URL в тексте
    const t = b.querySelector('.message, .text-content');
    if (t && !t.__rvScamTextDone) {
      t.__rvScamTextDone = true;
      if (URL_TEXT_RE.test(t.textContent)) {
        walkTextNodes(t, (node) => {
          if (node.nodeType === 3 && URL_TEXT_RE.test(node.nodeValue)) {
            node.nodeValue = node.nodeValue.replace(URL_TEXT_RE, () => '\u200B\u200B\u200B');
          }
        });
      }
    }
  }

  function walkTextNodes(root, fn) {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    const nodes = [];
    while (walker.nextNode()) nodes.push(walker.currentNode);
    nodes.forEach(fn);
  }

  /* ---------- анти-подмена ссылок ---------- */
  function domainOf(u) {
    try { return new URL(u).hostname.replace(/^www\./, ''); } catch (e) { return null; }
  }

  function antiSpoofHandler(e) {
    if (!settings.antiSpoof) return;
    const a = e.target.closest('a[href]');
    if (!a) return;
    const href = a.getAttribute('href') || '';
    if (!/^(https?:|tg:)/i.test(href)) return;
    const visible = (a.textContent || '').trim();
    const hrefDom = domainOf(href);
    const visibleDom = domainOf(/^https?:\/\//i.test(visible) ? visible : 'https://' + visible);
    if (hrefDom && visibleDom && hrefDom !== visibleDom) {
      e.preventDefault(); e.stopPropagation();
      modal(`<div style="font-weight:700;color:#ff6961">⚠ Подмена ссылки!</div>
        <div style="margin-top:6px">Показывает: <span class="rv-url">${visible}</span></div>
        <div>Ведёт на: <span class="rv-url">${href}</span></div>
        <div style="display:flex;gap:8px;margin-top:12px">
          <button class="rv-btn rv-add" data-rv="1" style="flex:1">Перейти всё равно</button>
          <button class="rv-btn rv-stop" data-rv="" style="flex:1">Закрыть</button>
        </div>`).then(v => { if (v === '1') window.open(href, '_blank', 'noopener'); });
    }
  }

  /* ---------- антиреклама ---------- */
  function hideAds() {
    const sel = [
      '.is-sponsored', '[class*="sponsored"]', '[class*="Sponsored"]',
      '.bubble-sponsored', '.ad-banner', '[class*="ad-badge"]',
      '.message-ad', '[data-sponsored="1"]', '.sponsored-message',
      '.search-super-item.is-sponsored', '.btn-menu-item-sponsor'
    ].join(',');
    document.querySelectorAll(sel).forEach(n => n.classList.add('rv-adhidden'));
  }

  /* ================================================================
     11. ВКЛАДКА «ЭНЕРГОСБЕРЕЖЕНИЕ»
  ================================================================ */
  function applyEnergyClass() {
    document.body.classList.toggle('rv-energy', !!(settings.energy || settings.energyMax));
  }

  function renderTabEnergy(body) {
    body.appendChild(toggleRow('Экономия заряда', settings.energy, (v) => {
      settings.energy = v; saveSettings(); applyEnergyClass(); scheduleSweep();
    }, 'Отключаются backdrop-filter, тени, переходы и лишние анимации интерфейса. Автовоспроизведение видео, GIF и кружочков — только по нажатию.'));
    body.appendChild(toggleRow('Максимальная экономия', settings.energyMax, (v) => {
      settings.energyMax = v; saveSettings(); scheduleSweep();
    }, 'Дополнительно отключается тяжёлый canvas-анализ пикселей в анти-шок фильтре — остаётся лёгкий CSS-блюр до «Показать».'));
    body.appendChild(el('div', 'rv-note', 'При уходе WebView в фон медиа ставится на паузу, наблюдатели и проверки приостанавливаются.'));
  }

  /* ---------- visibilitychange: пауза в фоне ---------- */
  let bgPaused = false;
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      bgPaused = true;
      clearInterval(delCheckTimer); delCheckTimer = 0;
      try { mo.disconnect(); } catch (e) {}
      document.querySelectorAll('video').forEach(v => v.pause());
    } else if (bgPaused) {
      bgPaused = false;
      try { mo.observe(document.body, { childList: true, subtree: true }); } catch (e) {}
      startDeleteWatcher();
      scheduleSweep();
    }
  });

  /* ================================================================
     12. ГЛОБАЛЬНЫЕ ПЕРЕХВАТЫ КЛИКОВ
  ================================================================ */
  function handleBlockedHit(msg) {
    if (settings.mode === 'crash') fakeCrash();
    else toast(msg);
  }

  document.addEventListener('click', (e) => {
    if (sendGuardCapture(e)) return;
    antiSpoofHandler(e);

    const peerEl = e.target.closest('[data-peer-id]');
    if (peerEl && isBlockedId(peerEl.getAttribute('data-peer-id'))) {
      e.preventDefault(); e.stopPropagation();
      handleBlockedHit('Пользователь в игноре. Вернуть — в меню RVANKA.');
      return;
    }
    const a = e.target.closest('a[href*="t.me/"]');
    if (a) {
      const u = usernameFromLink(a.getAttribute('href'));
      if (u && isBlockedUsername(u)) {
        e.preventDefault(); e.stopPropagation();
        handleBlockedHit('Ссылка отключена: пользователь в игноре.');
      }
    }
  }, true);

  document.addEventListener('keydown', interceptComposer, true);
  document.addEventListener('pointerdown', (e) => {
    // голосовые/звонки при включённом замке
    if (!settings.sendLock) return;
    if (e.target.closest('.btn-record, .record, [class*="record"], .phone, [class*="call"], .btn-call')) {
      e.preventDefault(); e.stopPropagation();
      confirmDialog('Замок: действительно запустить?').then(ok => { if (ok) e.target.click(); });
    }
  }, true);

  /* ================================================================
     13. БЕЗОПАСНЫЙ СТАРТ (Android WebView)
  ================================================================ */
  function boot() {
    injectStyles();
    idbOpen().then(db => { idb = db; });
    mountUI();
    mountSendLock();
    wrapGhost();
    ghostIndicator();
    applyEnergyClass();
    startDeleteWatcher();
    try {
      mo.observe(document.body, { childList: true, subtree: true });
    } catch (e) {}
    scheduleSweep();
    // повторные попытки монтажа (Web K пересоздаёт DOM)
    setInterval(() => { mountUI(); mountSendLock(); }, 3000);
    // перехват вставки /mute при клике по кнопке отправки
    document.addEventListener('click', (e) => {
      if (e.target.closest('.btn-send, .btn-circle-send, [class*="send"]')) {
        const text = composerText();
        if (CMD_RE.test(text)) {
          e.preventDefault(); e.stopPropagation();
          const input = document.querySelector('.input-message-input[contenteditable], .input-message-input, textarea');
          runMuteCommand(input, text);
        }
      }
    }, true);
  }

  function waitBody() {
    if (document.head && document.body) { boot(); return; }
    setTimeout(waitBody, 100);
  }
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', waitBody);
    setTimeout(waitBody, 2000); // страховка
  } else {
    waitBody();
  }
})();
