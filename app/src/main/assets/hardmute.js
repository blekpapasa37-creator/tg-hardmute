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
    cache: 'rvanka_msgcache_v2',
    fabpos: 'rvanka_fabpos_v2',
    ghostProgress: 'rvanka_delgroups_v2'
  };

  const DEFAULT_SETTINGS = {
    mode: 'hide',
    ghost: false,
    ghostOnce: false,
    antiDelete: true,
    antiShock: false,
    shockThreshold: 15,
    antilag: true,
    antiCrashStickers: true,
    maxStickers: 12,
    antiscam: false,
    antiSpoof: true,
    antiAds: true,
    energy: false,
    energyMax: false,
    sendLock: false,
    stickerBlacklist: {}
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
  let msgCache = lsGet(LS.cache, {}) || {};

  function saveBlocked() { lsSet(LS.blocked, blocked); updateBadge(); }
  function saveSettings() { lsSet(LS.settings, settings); }

  function cachePut(key, rec) {
    msgCache[key] = rec;
    const keys = Object.keys(msgCache);
    const LIMIT = 400;
    if (keys.length > LIMIT) {
      keys.sort((a, b) => (msgCache[a].t || 0) - (msgCache[b].t || 0));
      for (let i = 0; i < keys.length - LIMIT; i++) delete msgCache[keys[i]];
    }
    try { lsSet(LS.cache, msgCache); } catch (e) {
      const ks = Object.keys(msgCache);
      ks.slice(0, Math.floor(ks.length / 2)).forEach(k => delete msgCache[k]);
      try { lsSet(LS.cache, msgCache); } catch (e2) {}
    }
  }

  function cacheRemove(key) {
    delete msgCache[key];
    try { lsSet(LS.cache, msgCache); } catch (e) {}
  }

  /* IndexedDB для антиудаления (основной), localStorage — fallback */
  let idb = null;

  function idbOpen() {
    return new Promise((resolve) => {
      try {
        const req = indexedDB.open('rvanka_antidelete', 1);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains('msgs'))
            db.createObjectStore('msgs', { keyPath: 'k' });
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

  function isBlockedId(id) {
    return isUserId(id) && !!blocked[String(id).trim()];
  }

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
    /* продолжение CSS */
    .rv-adhidden { display: none !important; }
  `;

  function addStyle() {
    if (document.getElementById('rvanka-style')) return;
    const style = document.createElement('style');
    style.id = 'rvanka-style';
    style.textContent = css;
    document.head.appendChild(style);
  }

  /* ================================================================
     4. УВЕДОМЛЕНИЯ
  ================================================================ */
  function toast(msg, ms = 2200) {
    const old = document.querySelector('.rv-toast');
    if (old) old.remove();
    const el = document.createElement('div');
    el.className = 'rv-toast';
    el.textContent = msg;
    document.body.appendChild(el);
    setTimeout(() => el.remove(), ms);
  }

  function updateBadge() {
    const fab = document.getElementById('rv-fab');
    if (!fab) return;
    const count = Object.keys(blocked).length;
    fab.textContent = count ? `RV\n${count}` : 'RV';
  }

  /* ================================================================
     5. СПИСОК БЛОКИРОВКИ
  ================================================================ */
  function addBlocked(id, username, name) {
    id = String(id || '').trim();
    username = normUser(username);
    if (!id && !username) return false;

    const key = id || `u_${username}`;
    blocked[key] = {
      id: id || null,
      username: username || null,
      name: name || username || id || 'Unknown',
      t: Date.now()
    };
    saveBlocked();
    return true;
  }

  function removeBlocked(key) {
    if (!blocked[key]) return;
    delete blocked[key];
    saveBlocked();
    toast('Удалено из списка');
  }

  function toggleBlocked(id, username, name) {
    const key = id || getEntryByUsername(username);
    if (key && blocked[key]) {
      removeBlocked(key);
      return false;
    }
    addBlocked(id, username, name);
    toast('Добавлено в список');
    return true;
  }

  function isBlocked(id, username) {
    return isBlockedId(id) || isBlockedUsername(username);
  }

  /* ================================================================
     6. ПОЛУЧЕНИЕ ДАННЫХ СООБЩЕНИЯ
  ================================================================ */
  function getMessageText(bubble) {
    if (!bubble) return '';
    const el = bubble.querySelector('.message, .text-content, .message-text');
    return (el || bubble).textContent || '';
  }

  function getMessageKey(bubble) {
    const chat = currentChatId() || 'unknown';
    const mid = bubbleMid(bubble) || Math.random().toString(36).slice(2);
    return `${chat}_${mid}`;
  }

  function getMessageRecord(bubble) {
    const id = getAuthorId(bubble);
    const text = getMessageText(bubble);
    const mid = bubbleMid(bubble);
    return {
      k: getMessageKey(bubble),
      id,
      name: getAuthorName(bubble, id),
      text,
      mid,
      chat: currentChatId(),
      t: Date.now()
    };
  }

  /* ================================================================
     7. АНТИУДАЛЕНИЕ
  ================================================================ */
  function saveMessage(bubble) {
    if (!settings.antiDelete || !bubble) return;
    const rec = getMessageRecord(bubble);
    if (!rec.text && !bubble.querySelector('img, video, audio')) return;
    cachePut(rec.k, rec);
    idbPut(rec);
  }

  function restoreDeleted(rec) {
    if (!rec) return;
    const plaque = document.createElement('div');
    plaque.className = 'rv-ghostplaque';
    plaque.dataset.rvKey = rec.k;
    plaque.innerHTML = '';
    const title = document.createElement('b');
    title.textContent = 'Удалённое сообщение';
    const text = document.createElement('div');
    text.textContent = rec.text || '[медиа или вложение]';
    const info = document.createElement('small');
    info.textContent = `${rec.name || 'Автор неизвестен'} · сохранено локально`;
    plaque.append(title, text, info);
    const chat = document.querySelector('.bubbles, .messages-container, .chat-content');
    if (chat) chat.appendChild(plaque);
  }

  function scanDeleted() {
    if (!settings.antiDelete) return;
    const seen = new Set();
    document.querySelectorAll('[data-mid], .message-list-item, .bubble').forEach(b => {
      if (!b.isConnected) return;
      const key = getMessageKey(b);
      seen.add(key);
      saveMessage(b);
    });
    Object.entries(msgCache).forEach(([key, rec]) => {
      if (!seen.has(key) && rec.chat === currentChatId()) {
        const exists = document.querySelector(`[data-rv-key="${CSS.escape(key)}"]`);
        if (!exists) restoreDeleted(rec);
      }
    });
  }

  /* ================================================================
     8. СКРЫТИЕ ЗАБЛОКИРОВАННЫХ
  ================================================================ */
  function hideBubble(bubble) {
    if (!bubble || bubble.dataset.rvProcessed === '1') return;
    bubble.dataset.rvProcessed = '1';
    const id = getAuthorId(bubble);
    const name = getAuthorName(bubble, id);
    if (!isBlocked(id, name)) return;

    bubble.classList.add('rv-hidden');
    const chip = document.createElement('button');
    chip.className = 'rv-chip';
    chip.textContent = 'Показать';
    chip.addEventListener('click', () => {
      bubble.classList.remove('rv-hidden');
      chip.remove();
    });
    bubble.appendChild(chip);
  }

  function scanMessages() {
    document.querySelectorAll('.bubble, .message-list-item, [data-mid]').forEach(hideBubble);
  }

  /* ================================================================
     9. АНТИШОК
  ================================================================ */
  function checkShock(bubble) {
    if (!settings.antiShock || !bubble) return;
    const text = getMessageText(bubble);
    const threshold = Number(settings.shockThreshold) || 15;
    if (text.length < threshold) return;
    bubble.classList.add('rv-shockwrap');
    const content = bubble.querySelector('.message, .text-content, .message-text');
    if (content) content.classList.add('rv-shockblur');
    const btn = document.createElement('button');
    btn.className = 'rv-shocktag';
    btn.textContent = 'Показать сообщение';
    btn.addEventListener('click', () => {
      if (content) content.classList.remove('rv-shockblur');
      btn.remove();
    });
    bubble.appendChild(btn);
  }

  /* ================================================================
     10. АНТИЛАГ И СТИКЕРЫ
  ================================================================ */
  function checkSticker(bubble) {
    if (!settings.antiCrashStickers || !bubble) return;
    const stickers = bubble.querySelectorAll('img, video, canvas');
    if (stickers.length <= Number(settings.maxStickers || 12)) return;
    bubble.classList.add('rv-hidden');
    const btn = document.createElement('button');
    btn.className = 'rv-stickertag';
    btn.textContent = `Скрыто медиа: ${stickers.length}`;
    btn.addEventListener('click', () => {
      bubble.classList.remove('rv-hidden');
      btn.remove();
    });
    bubble.appendChild(btn);
  }

  function checkLag(bubble) {
    if (!settings.antilag || !bubble) return;
    const media = bubble.querySelectorAll('video, canvas, img');
    if (media.length > 20) {
      media.forEach(el => {
        if (el.tagName === 'VIDEO') {
          try { el.pause(); } catch (e) {}
        }
      });
    }
  }

  /* ================================================================
     11. ОБРАБОТКА СООБЩЕНИЙ
  ================================================================ */
  function processBubble(bubble) {
    if (!bubble || !bubble.isConnected) return;
    saveMessage(bubble);
    hideBubble(bubble);
    checkShock(bubble);
    checkSticker(bubble);
    checkLag(bubble);
  }

  function processAll() {
    document.querySelectorAll('.bubble, .message-list-item, [data-mid]').forEach(processBubble);
  }
  /* ================================================================
     12. ПЕРЕТАСКИВАНИЕ FAB И ПАНЕЛИ
  ================================================================ */
  function saveFabPos(x, y) {
    lsSet(LS.fabpos, { x, y });
  }

  function loadFabPos() {
    return lsGet(LS.fabpos, null);
  }

  function makeDraggable(el, handle, save) {
    let startX = 0, startY = 0, origX = 0, origY = 0;
    let dragging = false;

    handle.addEventListener('pointerdown', e => {
      if (e.target.closest('button, input, label')) return;
      dragging = true;
      startX = e.clientX;
      startY = e.clientY;
      const r = el.getBoundingClientRect();
      origX = r.left;
      origY = r.top;
      try { handle.setPointerCapture(e.pointerId); } catch (err) {}
    });

    handle.addEventListener('pointermove', e => {
      if (!dragging) return;
      const dx = e.clientX - startX;
      const dy = e.clientY - startY;
      el.style.left = `${Math.max(0, Math.min(innerWidth - el.offsetWidth, origX + dx))}px`;
      el.style.top = `${Math.max(0, Math.min(innerHeight - el.offsetHeight, origY + dy))}px`;
      el.style.right = 'auto';
      el.style.bottom = 'auto';
    });

    const stop = e => {
      if (!dragging) return;
      dragging = false;
      const r = el.getBoundingClientRect();
      if (save) save(r.left, r.top);
      try { handle.releasePointerCapture(e.pointerId); } catch (err) {}
    };

    handle.addEventListener('pointerup', stop);
    handle.addEventListener('pointercancel', stop);
  }

  /* ================================================================
     13. ПАНЕЛЬ RVANKA
  ================================================================ */
  let panel = null;
  let activeTab = 'main';

  function closePanel() {
    if (panel) panel.remove();
    panel = null;
  }

  function makeButton(text, cls, action) {
    const b = document.createElement('button');
    b.className = `rv-btn ${cls || ''}`;
    b.textContent = text;
    b.addEventListener('click', action);
    return b;
  }

  function makeRow(name, control) {
    const row = document.createElement('div');
    row.className = 'rv-row';
    const label = document.createElement('span');
    label.className = 'rv-name';
    label.textContent = name;
    row.append(label, control);
    return row;
  }

  function makeToggle(name, key) {
    const wrap = document.createElement('label');
    wrap.className = 'rv-toggle';
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.checked = !!settings[key];
    input.addEventListener('change', () => {
      settings[key] = input.checked;
      saveSettings();
      toast(`${name}: ${input.checked ? 'включено' : 'выключено'}`);
    });
    const slider = document.createElement('span');
    slider.className = 'rv-sl';
    wrap.append(input, slider);
    return makeRow(name, wrap);
  }

  function makeNumberSetting(name, key, min, max) {
    const input = document.createElement('input');
    input.type = 'number';
    input.min = min;
    input.max = max;
    input.value = settings[key];
    input.className = 'rv-input';
    input.style.width = '76px';
    input.addEventListener('change', () => {
      let v = Number(input.value);
      if (!Number.isFinite(v)) v = min;
      settings[key] = Math.max(min, Math.min(max, v));
      input.value = settings[key];
      saveSettings();
    });
    return makeRow(name, input);
  }

  function renderMain(tabBody) {
    tabBody.appendChild(makeToggle('Антиудаление', 'antiDelete'));
    tabBody.appendChild(makeToggle('Антишок', 'antiShock'));
    tabBody.appendChild(makeNumberSetting('Порог антишока', 'shockThreshold', 5, 500));
    tabBody.appendChild(makeToggle('Антилаг', 'antilag'));
    tabBody.appendChild(makeToggle('Защита от стикеров', 'antiCrashStickers'));
    tabBody.appendChild(makeNumberSetting('Макс. медиа', 'maxStickers', 1, 100));
    tabBody.appendChild(makeToggle('Антискам', 'antiscam'));
    tabBody.appendChild(makeToggle('Антиспуф', 'antiSpoof'));
    tabBody.appendChild(makeToggle('Антиреклама', 'antiAds'));
    tabBody.appendChild(makeToggle('Энергосбережение', 'energy'));
    tabBody.appendChild(makeToggle('Макс. энергосбережение', 'energyMax'));
    tabBody.appendChild(makeToggle('Блокировка отправки', 'sendLock'));
  }

  function renderBlocked(tabBody) {
    const input = document.createElement('input');
    input.className = 'rv-input';
    input.placeholder = 'ID или @username';
    tabBody.appendChild(input);

    const add = makeButton('Добавить', 'rv-add', () => {
      const value = input.value.trim();
      if (!value) return toast('Введи ID или username');
      if (value.startsWith('@') || /^[A-Za-z][A-Za-z0-9_]{3,}$/.test(value)) {
        addBlocked('', value, value);
      } else if (isUserId(value)) {
        addBlocked(value, '', `ID ${value}`);
      } else {
        toast('Некорректный ID или username');
        return;
      }
      input.value = '';
      renderPanel(activeTab);
    });
    tabBody.appendChild(add);

    const list = document.createElement('div');
    const entries = Object.entries(blocked);
    if (!entries.length) {
      const empty = document.createElement('div');
      empty.className = 'rv-empty';
      empty.textContent = 'Список пуст';
      list.appendChild(empty);
    }

    entries.forEach(([key, rec]) => {
      const row = document.createElement('div');
      row.className = 'rv-row';
      const name = document.createElement('span');
      name.className = 'rv-name';
      name.textContent = `${rec.name || key} ${rec.username ? '@' + rec.username : ''}`;
      row.append(name, makeButton('Удалить', 'rv-stop', () => {
        removeBlocked(key);
        renderPanel(activeTab);
      }));
      list.appendChild(row);
    });
    tabBody.appendChild(list);
  }

  function renderSettings(tabBody) {
    const reset = makeButton('Сбросить настройки', 'rv-warn', () => {
      settings = Object.assign({}, DEFAULT_SETTINGS);
      saveSettings();
      toast('Настройки сброшены');
      renderPanel(activeTab);
    });
    tabBody.appendChild(reset);
    tabBody.appendChild(makeButton('Очистить кэш сообщений', 'rv-stop', () => {
      msgCache = {};
      lsSet(LS.cache, msgCache);
      toast('Кэш очищен');
    }));
    tabBody.appendChild(makeButton('Скрыть панель', 'rv-stop', closePanel));
  }

  function renderPanel(tab) {
    activeTab = tab || 'main';
    closePanel();
    panel = document.createElement('div');
    panel.className = 'rv-panel';
    panel.id = 'rv-panel';

    const head = document.createElement('div');
    head.className = 'rv-head';
    const title = document.createElement('span');
    title.className = 'rv-title';
    title.textContent = 'RVANKA · HARDMUTE';
    const close = document.createElement('button');
    close.className = 'rv-x';
    close.textContent = '✕';
    close.addEventListener('click', closePanel);
    head.append(title, close);
    panel.appendChild(head);

    const tabs = document.createElement('div');
    tabs.className = 'rv-tabs';
    const tabNames = [
      ['main', 'Функции'],
      ['blocked', 'Блок'],
      ['settings', 'Настройки']
    ];
    tabNames.forEach(([key, label]) => {
      const b = document.createElement('button');
      b.textContent = label;
      if (activeTab === key) b.classList.add('on');
      b.addEventListener('click', () => renderPanel(key));
      tabs.appendChild(b);
    });
    panel.appendChild(tabs);

    const body = document.createElement('div');
    body.className = 'rv-body';
    if (activeTab === 'main') renderMain(body);
    else if (activeTab === 'blocked') renderBlocked(body);
    else renderSettings(body);

    panel.appendChild(body);
    document.body.appendChild(panel);

    const pos = loadFabPos();
    panel.style.left = pos && Number.isFinite(pos.x) ? `${pos.x}px` : '12px';
    panel.style.top = pos && Number.isFinite(pos.y) ? `${pos.y}px` : '90px';
    makeDraggable(panel, head, (x, y) => saveFabPos(x, y));
  }
  /* ================================================================
     14. КНОПКА RVANKA
  ================================================================ */
  function createFab() {
    if (document.getElementById('rv-fab')) return;

    const fab = document.createElement('button');
    fab.className = 'rv-fab';
    fab.id = 'rv-fab';
    fab.textContent = 'RV';
    fab.title = 'RVANKA HARDMUTE';

    const pos = loadFabPos();
    fab.style.left = pos && Number.isFinite(pos.x) ? `${pos.x}px` : 'auto';
    fab.style.top = pos && Number.isFinite(pos.y) ? `${pos.y}px` : 'auto';
    fab.style.right = pos ? 'auto' : '16px';
    fab.style.bottom = pos ? 'auto' : '130px';

    fab.addEventListener('click', () => {
      if (panel) closePanel();
      else renderPanel(activeTab);
    });

    document.body.appendChild(fab);
    makeDraggable(fab, fab, saveFabPos);
    updateBadge();
  }

  /* ================================================================
     15. АНТИРЕКЛАМА
  ================================================================ */
  function checkAds() {
    if (!settings.antiAds) return;
    const selectors = [
      '. sponsored-message',
      '.sponsored-message',
      '.ads-message',
      '[data-sponsored="true"]',
      '.ad-container'
    ];
    selectors.forEach(sel => {
      document.querySelectorAll(sel).forEach(el => {
        if (el.closest('#rv-panel, #rv-fab')) return;
        el.classList.add('rv-adhidden');
      });
    });
  }

  /* ================================================================
     16. АНТИСКАМ
  ================================================================ */
  function checkScam(bubble) {
    if (!settings.antiscam || !bubble) return;
    const text = getMessageText(bubble).toLowerCase();
    const patterns = [
      /free\s+gift/i,
      /free\s+stars/i,
      /claim\s+your\s+prize/i,
      /выиграл.{0,30}(приз|подарок)/i,
      /получи.{0,30}(бесплатно|подарок)/i,
      /раздача.{0,30}(звезд|подарков)/i,
      /подтверд.{0,30}(аккаунт|личность)/i
    ];
    if (!patterns.some(p => p.test(text))) return;
    if (bubble.querySelector('.rv-scamtag')) return;

    const tag = document.createElement('button');
    tag.className = 'rv-stickertag rv-scamtag';
    tag.textContent = '⚠ Возможный спам — показать';
    tag.addEventListener('click', () => {
      toast('Будь осторожен со ссылками и просьбами о данных');
      tag.remove();
    });
    bubble.appendChild(tag);
  }

  /* ================================================================
     17. АНТИСПУФ
  ================================================================ */
  function checkSpoof(bubble) {
    if (!settings.antiSpoof || !bubble) return;
    const links = bubble.querySelectorAll('a[href]');
    for (const link of links) {
      const shown = (link.textContent || '').trim();
      const href = link.href || '';
      const username = usernameFromLink(href);
      if (shown.startsWith('@') && username && normUser(shown) !== normUser(username)) {
        if (bubble.querySelector('.rv-spooftag')) return;
        const tag = document.createElement('button');
        tag.className = 'rv-stickertag rv-spooftag';
        tag.textContent = '⚠ Ссылка не совпадает с текстом';
        tag.addEventListener('click', () => {
          toast(`Ссылка ведёт на ${username}`);
          tag.remove();
        });
        bubble.appendChild(tag);
        return;
      }
    }
  }

  /* ================================================================
     18. БЛОКИРОВКА ОТПРАВКИ
  ================================================================ */
  function setupSendLock() {
    if (!settings.sendLock) return;
    document.querySelectorAll('.input-message-container, .chat-input').forEach(el => {
      if (el.dataset.rvLock === '1') return;
      el.dataset.rvLock = '1';
      el.style.opacity = '.65';
      el.title = 'Отправка сообщений отключена в RVANKA';
      const blocker = e => {
        if (!settings.sendLock) return;
        if (e.target.closest('.rv-panel, .rv-fab')) return;
        e.stopImmediatePropagation();
        e.preventDefault();
        toast('Отправка заблокирована');
      };
      el.addEventListener('keydown', blocker, true);
      el.addEventListener('click', blocker, true);
    });
  }

  /* ================================================================
     19. ПРИМЕНЕНИЕ ФУНКЦИЙ К СООБЩЕНИЯМ
  ================================================================ */
  function processAdvanced(bubble) {
    checkScam(bubble);
    checkSpoof(bubble);
  }

  function processEverything() {
    processAll();
    document.querySelectorAll('.bubble, .message-list-item, [data-mid]').forEach(processAdvanced);
    checkAds();
    setupSendLock();
  }
  /* ================================================================
     20. НАБЛЮДАТЕЛЬ ЗА ИЗМЕНЕНИЯМИ DOM
  ================================================================ */
  let observer = null;
  let scanScheduled = false;

  function scheduleScan() {
    if (scanScheduled) return;
    scanScheduled = true;
    requestAnimationFrame(() => {
      scanScheduled = false;
      processEverything();
    });
  }

  function startObserver() {
    if (observer) {
      try { observer.disconnect(); } catch (e) {}
    }

    observer = new MutationObserver(mutations => {
      let relevant = false;
      for (const mutation of mutations) {
        if (mutation.type === 'childList' && mutation.addedNodes.length) {
          relevant = true;
          break;
        }
        if (mutation.type === 'attributes') {
          relevant = true;
          break;
        }
      }
      if (relevant) scheduleScan();
    });

    observer.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['data-mid', 'data-peer-id', 'class']
    });
  }

  /* ================================================================
     21. ОБРАБОТКА СООБЩЕНИЙ ПРИ ПЕРЕХОДЕ В ЧАТ
  ================================================================ */
  let lastChat = null;

  function checkChatChange() {
    const chat = currentChatId();
    if (chat !== lastChat) {
      lastChat = chat;
      scheduleScan();
    }
  }

  /* ================================================================
     22. ЭНЕРГОСБЕРЕЖЕНИЕ
  ================================================================ */
  function applyEnergyMode() {
    if (!settings.energy && !settings.energyMax) return;

    document.querySelectorAll('video').forEach(v => {
      try {
        v.pause();
        v.removeAttribute('autoplay');
      } catch (e) {}
    });

    if (settings.energyMax) {
      document.querySelectorAll('img, video, canvas').forEach(el => {
        if (!el.closest('#rv-panel, #rv-fab')) {
          el.style.contentVisibility = 'auto';
        }
      });
    }
  }

  /* ================================================================
     23. ПЕРИОДИЧЕСКАЯ ПРОВЕРКА
  ================================================================ */
  let periodicTimer = null;

  function startPeriodic() {
    if (periodicTimer) clearInterval(periodicTimer);

    periodicTimer = setInterval(() => {
      try {
        checkChatChange();
        processEverything();
        scanDeleted();
        applyEnergyMode();
      } catch (e) {
        console.warn('[RVANKA] periodic error:', e);
      }
    }, settings.energyMax ? 5000 : 2500);
  }

  /* ================================================================
     24. ВОССТАНОВЛЕНИЕ IDB
  ================================================================ */
  async function restoreCacheFromIDB() {
    if (!idb) return;
    try {
      const tx = idb.transaction('msgs', 'readonly');
      const store = tx.objectStore('msgs');
      const req = store.getAll();
      req.onsuccess = () => {
        const records = req.result || [];
        records.forEach(rec => {
          if (rec && rec.k && !msgCache[rec.k]) msgCache[rec.k] = rec;
        });
        lsSet(LS.cache, msgCache);
      };
    } catch (e) {}
  }

  /* ================================================================
     25. КНОПКИ В ПРОФИЛЕ
  ================================================================ */
  function addProfileBlockButton() {
    const profile = document.querySelector('.profile-content, .chat-info, .user-profile');
    if (!profile || profile.querySelector('.rv-profile-block')) return;

    const id = profile.querySelector('[data-peer-id]')?.getAttribute('data-peer-id');
    const title = profile.querySelector('.peer-title')?.textContent.trim() || '';
    const usernameEl = profile.querySelector('a[href*="t.me/"]');
    const username = usernameEl ? usernameFromLink(usernameEl.href) : '';

    if (!id && !username) return;

    const btn = document.createElement('button');
    btn.className = 'rv-btn rv-add rv-profile-block';
    btn.textContent = isBlocked(id, username) ? 'Разблокировать' : 'Заблокировать';
    btn.addEventListener('click', () => {
      toggleBlocked(id, username, title);
      btn.textContent = isBlocked(id, username) ? 'Разблокировать' : 'Заблокировать';
      processEverything();
    });

    profile.appendChild(btn);
  }

  /* ================================================================
     26. ЗАПУСК
  ================================================================ */
  async function boot() {
    addStyle();
    createFab();

    idb = await idbOpen();
    await restoreCacheFromIDB();

    processEverything();
    scanDeleted();
    startObserver();
    startPeriodic();

    document.addEventListener('click', () => {
      setTimeout(() => {
        addProfileBlockButton();
        checkChatChange();
      }, 300);
    }, true);

    console.log('[RVANKA] HARDMUTE loaded');
    toast('RVANKA загружена');
  }
  /* ================================================================
     27. ФИНАЛЬНЫЙ ЗАПУСК
  ================================================================ */
  function safeBoot() {
    if (!document.body) {
      setTimeout(safeBoot, 100);
      return;
    }

    boot().catch(err => {
      console.error('[RVANKA] boot error:', err);
      toast('Ошибка запуска RVANKA');
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', safeBoot, { once: true });
  } else {
    safeBoot();
  }

})();
