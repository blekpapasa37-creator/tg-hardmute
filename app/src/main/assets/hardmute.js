// ==UserScript==
// @name         RVANKA — полный локальный блок
// @namespace    local.rvanka
// @version      1.1
// @match        *://web.telegram.org/*
// @run-at       document-idle
// @grant        none
// ==/UserScript==

(function () {
  'use strict';

  const KEY = 'rvanka_blocked_v1';
  let blocked = load();

  function load() {
    try { return JSON.parse(localStorage.getItem(KEY) || '{}') || {}; }
    catch { return {}; }
  }
  function save() { localStorage.setItem(KEY, JSON.stringify(blocked)); updateBadge(); }

  const isUserId = (id) => /^[1-9]\d{3,}$/.test(String(id || '').trim());

  // ---------- стили ----------
  const css = `
    .rv-hidden { display: none !important; }
    .rv-chip {
      display: inline-block; margin-left: 6px; padding: 1px 7px;
      border: none; border-radius: 8px;
      background: rgba(255,69,58,.18); color: #ff6961;
      font-size: 11px; font-weight: 600; cursor: pointer; touch-action: manipulation;
    }
    .rv-fab {
      position: fixed; right: 14px; bottom: 84px; z-index: 9998;
      width: 52px; height: 52px; border-radius: 50%;
      border: 2px solid #ff453a;
      background: radial-gradient(circle at 35% 30%, #3a3a3c, #1c1c1e);
      color: #ff6961; font-size: 10px; font-weight: 800; letter-spacing: .5px;
      box-shadow: 0 3px 14px rgba(255,69,58,.35);
      cursor: pointer;
    }
    .rv-panel {
      position: fixed; right: 14px; bottom: 146px; z-index: 9999;
      width: min(320px, calc(100vw - 28px)); max-height: 55vh; overflow-y: auto;
      background: #1c1c1e; color: #f2f2f7; border: 1px solid #38383a; border-radius: 14px;
      padding: 12px; box-shadow: 0 8px 28px rgba(0,0,0,.55);
      font-family: system-ui, sans-serif; font-size: 13px;
    }
    .rv-head { display: flex; align-items: center; justify-content: space-between; margin-bottom: 10px; }
    .rv-title { font-weight: 800; color: #ff6961; letter-spacing: 1px; }
    .rv-x { border: none; background: #3a3a3c; color: #fff; border-radius: 6px; padding: 3px 9px; cursor: pointer; font-size: 12px; }
    .rv-sec { font-size: 11px; text-transform: uppercase; color: #8e8e93; margin: 10px 0 6px; }
    .rv-row { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 6px 0; border-bottom: 1px solid #2c2c2e; }
    .rv-row:last-child { border-bottom: none; }
    .rv-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .rv-btn { flex-shrink: 0; border: none; border-radius: 7px; padding: 4px 10px; font-size: 12px; font-weight: 600; cursor: pointer; }
    .rv-add { background: #ff453a; color: #fff; }
    .rv-back { background: #0a84ff; color: #fff; }
    .rv-empty { color: #8e8e93; padding: 8px 0; }
    .rv-note { font-size: 11px; color: #636366; margin-top: 10px; line-height: 1.4; }
    .rv-toast {
      position: fixed; left: 50%; bottom: 150px; transform: translateX(-50%);
      z-index: 10000; background: #ff453a; color: #fff; padding: 8px 14px;
      border-radius: 10px; font: 600 13px system-ui; box-shadow: 0 4px 16px rgba(0,0,0,.4);
    }
  `;
  if (!document.getElementById('rv-styles')) {
    const s = document.createElement('style');
    s.id = 'rv-styles'; s.textContent = css;
    document.head.appendChild(s);
  }

  // ---------- тост ----------
  function toast(msg) {
    document.querySelectorAll('.rv-toast').forEach(t => t.remove());
    const t = document.createElement('div');
    t.className = 'rv-toast'; t.textContent = msg;
    document.body.appendChild(t);
    setTimeout(() => t.remove(), 2600);
  }

  // ---------- данные об авторе сообщения ----------
  function getAuthorId(bubble) {
    if (!bubble || bubble.classList.contains('is-out')) return null;
    const c = [
      bubble.getAttribute('data-from-id'),
      bubble.querySelector('.name [data-peer-id]')?.getAttribute('data-peer-id'),
      bubble.querySelector('.peer-title[data-peer-id]')?.getAttribute('data-peer-id'),
      bubble.querySelector('.avatar[data-peer-id]')?.getAttribute('data-peer-id'),
    ];
    for (const id of c) if (isUserId(id)) return String(id).trim();
    return null;
  }
  function getAuthorName(bubble, id) {
    const el = bubble.querySelector('.name .peer-title, .peer-title');
    return (el ? el.textContent.trim() : '') || `ID ${id}`;
  }

  // ---------- авто-блокировка через интерфейс ----------
  // ID активного (открытого) чата; null если это не личка с пользователем
  function getActivePeerId() {
    const info = document.querySelector('.chat-info');
    if (!info) return null;
    const pid = info.getAttribute('data-peer-id') ||
                info.querySelector('[data-peer-id]')?.getAttribute('data-peer-id');
    return isUserId(pid) ? String(pid).trim() : null;
  }

  // вызывается только если открыт ЛИЧНЫЙ чат со стёртым и там есть входящие
  function maybeAutoBlock(id) {
    const rec = blocked[id];
    if (!rec || rec.blockTried) return;
    if (!document.querySelector('.bubble.is-in')) return;
    rec.blockTried = true; save();
    attemptBlock();
  }

  function attemptBlock() {
    const head = document.querySelector('.chat-info .peer-title, .chat-info');
    if (!head) return;
    head.click(); // открыть профиль
    setTimeout(() => {
      const btn = [...document.querySelectorAll('button, .btn, .popup button')]
        .find(b => /заблок|block/i.test(b.textContent || ''));
      if (btn) {
        btn.click();
        toast('RVANKA: пользователь заблокирован.');
      }
      // закрыть попап настоящей кнопкой (Escape в Web K закрывает весь чат)
      setTimeout(() => {
        document.querySelector('.popup .popup-close, .popup-close')?.click();
      }, 500);
    }, 700);
  }

  // ---------- скрытие ----------
  function byUsername(u) {
    u = String(u || '').toLowerCase();
    return Object.values(blocked).some(r => r.username && r.username.toLowerCase() === u);
  }
  function usernameFromLink(href) {
    const m = String(href || '').match(/t\.me\/([A-Za-z0-9_]{3,})\/?$/);
    return m ? m[1] : null;
  }

  let rafScheduled = false;
  function sweep() {
    rafScheduled = false;

    document.querySelectorAll('.bubble').forEach(b => {
      const id = getAuthorId(b);
      if (id && blocked[id]) {
        b.classList.add('rv-hidden');
        return;
      }
      b.classList.remove('rv-hidden');
      if (id && !blocked[id]) addChip(b, id);

      const reply = b.querySelector('.reply');
      if (reply) {
        const rp = reply.getAttribute('data-peer-id') ||
                   reply.querySelector('[data-peer-id]')?.getAttribute('data-peer-id');
        reply.classList.toggle('rv-hidden', Boolean(isUserId(rp) && blocked[rp]));
      }
    });

    // поиск, список чатов, контакты — по любым data-peer-id
    document.querySelectorAll('[data-peer-id]').forEach(node => {
      const id = node.getAttribute('data-peer-id');
      if (!isUserId(id) || !blocked[id]) return;
      const item = node.closest('.chatlist-chat, .search-super-item, .row, li');
      if (item) item.classList.add('rv-hidden');
    });

    // ссылки t.me/username
    document.querySelectorAll('a[href*="t.me/"]').forEach(a => {
      const u = usernameFromLink(a.getAttribute('href'));
      if (u && byUsername(u)) a.classList.add('rv-hidden');
    });

    // авто-блокировка: только если открыт личный чат со стёртым пользователем
    const activePeer = getActivePeerId();
    if (activePeer && blocked[activePeer]) maybeAutoBlock(activePeer);
  }
  function scheduleSweep() {
    if (rafScheduled) return;
    rafScheduled = true;
    requestAnimationFrame(sweep);
  }

  // кнопка «В игнор» рядом с именем в группе
  function addChip(bubble, id) {
    if (bubble.querySelector('.rv-chip')) return;
    const name = bubble.querySelector('.name');
    if (!name) return;
    const chip = document.createElement('button');
    chip.type = 'button'; chip.className = 'rv-chip'; chip.textContent = 'В игнор';
    chip.addEventListener('click', (e) => {
      e.preventDefault(); e.stopPropagation();
      const label = getAuthorName(bubble, id);
      if (!confirm(`RVANKA: стереть «${label}» (${id}) из твоего Телеграма?`)) return;
      blocked[id] = { name: label, username: null, blockTried: false, added: Date.now() };
      save(); renderPanel(); scheduleSweep();
      toast('Пользователь стёрт.');
    });
    name.appendChild(chip);
  }

  // ---------- перехват кликов по стёртым ----------
  document.addEventListener('click', (e) => {
    const peerEl = e.target.closest('[data-peer-id]');
    if (peerEl) {
      const id = peerEl.getAttribute('data-peer-id');
      if (isUserId(id) && blocked[id]) {
        e.preventDefault(); e.stopPropagation();
        toast('Пользователь стёрт. Вернуть — в меню RVANKA.');
        return;
      }
    }
    const a = e.target.closest('a[href*="t.me/"]');
    if (a) {
      const u = usernameFromLink(a.href);
      if (u && byUsername(u)) {
        e.preventDefault(); e.stopPropagation();
        toast('Ссылка отключена: пользователь стёрт.');
      }
    }
  }, true);

  // ---------- интерфейс ----------
  let panelOpen = false;

  function updateBadge() {
    const fab = document.getElementById('rv-fab');
    if (fab) fab.textContent = `RVANKA ${Object.keys(blocked).length || ''}`.trim();
  }

  function detectedAuthors() {
    const map = new Map();
    document.querySelectorAll('.bubble').forEach(b => {
      const id = getAuthorId(b);
      if (id && !blocked[id]) map.set(id, getAuthorName(b, id));
    });
    return [...map.entries()];
  }

  function renderPanel() {
    const old = document.getElementById('rv-panel');
    if (!panelOpen) { if (old) old.remove(); return; }

    const panel = old || document.createElement('div');
    panel.id = 'rv-panel'; panel.className = 'rv-panel';
    panel.innerHTML = '';

    const head = document.createElement('div');
    head.className = 'rv-head';
    const title = document.createElement('span');
    title.className = 'rv-title';
    title.textContent = `RVANKA · ${Object.keys(blocked).length}`;
    const x = document.createElement('button');
    x.className = 'rv-x'; x.textContent = '✕';
    x.addEventListener('click', () => { panelOpen = false; renderPanel(); });
    head.append(title, x);
    panel.appendChild(head);

    // добавление из чатов
    const secAdd = document.createElement('div');
    secAdd.className = 'rv-sec'; secAdd.textContent = 'Добавить из открытых чатов';
    panel.appendChild(secAdd);

    const authors = detectedAuthors();
    if (!authors.length) {
      const d = document.createElement('div');
      d.className = 'rv-empty';
      d.textContent = 'Никого не нашёл. Открой чат с сообщениями.';
      panel.appendChild(d);
    }
    authors.forEach(([id, name]) => {
      const row = document.createElement('div'); row.className = 'rv-row';
      const n = document.createElement('span'); n.className = 'rv-name';
      n.textContent = `${name} (${id})`;
      const btn = document.createElement('button');
      btn.className = 'rv-btn rv-add'; btn.textContent = 'Стереть';
      btn.addEventListener('click', () => {
        blocked[id] = { name, username: null, blockTried: false, added: Date.now() };
        save(); renderPanel(); scheduleSweep();
        toast('Пользователь стёрт.');
      });
      row.append(n, btn);
      panel.appendChild(row);
    });

    // список стёртых
    const secList = document.createElement('div');
    secList.className = 'rv-sec'; secList.textContent = 'Стёртые';
    panel.appendChild(secList);

    const entries = Object.entries(blocked);
    if (!entries.length) {
      const d = document.createElement('div');
      d.className = 'rv-empty'; d.textContent = 'Список пуст.';
      panel.appendChild(d);
    }
    entries.forEach(([id, rec]) => {
      const row = document.createElement('div'); row.className = 'rv-row';
      const n = document.createElement('span'); n.className = 'rv-name';
      n.textContent = `${rec.name} (${id})`;
      const btn = document.createElement('button');
      btn.className = 'rv-btn rv-back'; btn.textContent = 'Вернуть';
      btn.addEventListener('click', () => {
        delete blocked[id]; save(); renderPanel(); scheduleSweep();
        toast('Пользователь возвращён.');
      });
      row.append(n, btn);
      panel.appendChild(row);
    });

    const note = document.createElement('div');
    note.className = 'rv-note';
    note.textContent = 'Работает только в web.telegram.org в этом браузере. Кнопка «Заблокировать» нажимается автоматически при его сообщении.';
    panel.appendChild(note);

    if (!old) document.body.appendChild(panel);
  }

  function mountUI() {
    if (document.getElementById('rv-fab')) return;
    const fab = document.createElement('button');
    fab.id = 'rv-fab'; fab.className = 'rv-fab'; fab.type = 'button';
    fab.addEventListener('click', () => { panelOpen = !panelOpen; renderPanel(); });
    document.body.appendChild(fab);
    updateBadge();
  }

  mountUI();
  new MutationObserver(scheduleSweep).observe(document.body, { childList: true, subtree: true });
  scheduleSweep();
})();
