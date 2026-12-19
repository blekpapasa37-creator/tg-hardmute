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
     1. ХРАНИЛИЩЕ И НАСТРОЙКИ (localStorage + IndexedDB)
  ================================================================ */
  const LS = {
    blocked: 'rvanka_blocked_v2',
    settings: 'rvanka_settings_v2',
    cache: 'rvanka_msgcache_v2',
    fabpos: 'rvanka_fabpos_v2',
    groupProgress: 'rvanka_delgroups_v2'
  };

  const DEFAULT_SETTINGS = {
    mode: 'hide',              // hide | crash
    ghost: false,              // анти-прочтение
    antiDelete: true,          // антиудаление и история правок
    antiShock: false,          // блюр входящего медиа
    shockThreshold: 15,        // % тёмно-красных пикселей
    antilag: true,             // анти-юникод-бомбы
    antiCrashStickers: true,   // лимит и пауза аним. стикеров
    maxStickers: 12,
    antiscam: false,           // замена входящих ссылок на \u200B
    antiSpoof: true,           // проверка расхождения текста ссылки и href
    antiAds: true,             // скрытие спонсорских блоков Telegram
    energy: false,             // CSS-энергосбережение
    energyMax: false,          // без анализа canvas
    sendLock: false,           // замок случайной отправки
    stickerBlacklist: {}       // docId / set -> true
  };

  function lsGet(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch {
      return fallback;
    }
  }
  function lsSet(key, val) {
    try {
      localStorage.setItem(key, JSON.stringify(val));
    } catch {}
  }

  let blocked = lsGet(LS.blocked, null);
  if (!blocked || typeof blocked !== 'object') {
    blocked = lsGet('rvanka_blocked_v1', {}) || {};
  }
  let settings = Object.assign({}, DEFAULT_SETTINGS, lsGet(LS.settings, {}) || {});
  let msgCache = lsGet(LS.cache, {}) || {};
  const CACHE_LIMIT = 400;

  function saveBlocked() {
    lsSet(LS.blocked, blocked);
    updateBadge();
  }
  function saveSettings() {
    lsSet(LS.settings, settings);
  }

  let idb = null;
  function idbOpen() {
    return new Promise((resolve) => {
      try {
        const req = indexedDB.open('rvanka_antidelete', 1);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains('msgs')) {
            db.createObjectStore('msgs', { keyPath: 'k' });
          }
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => resolve(null);
      } catch {
        resolve(null);
      }
    });
  }
  function cachePut(key, rec) {
    msgCache[key] = rec;
    const keys = Object.keys(msgCache);
    if (keys.length > CACHE_LIMIT) {
      keys.sort((a, b) => (msgCache[a].t || 0) - (msgCache[b].t || 0));
      for (let i = 0; i < keys.length - CACHE_LIMIT; i++) {
        delete msgCache[keys[i]];
      }
    }
    lsSet(LS.cache, msgCache);
    if (idb) {
      try {
        idb.transaction('msgs', 'readwrite').objectStore('msgs').put(Object.assign({ k: key }, rec));
      } catch {}
    }
  }

  /* ================================================================
     2. УТИЛИТЫ И ТОЧНАЯ ПРОВЕРКА ID (ИЗ БАЗЫ v1.2)
  ================================================================ */
  const isUserId = (id) => /^[1-9]\d{3,}$/.test(String(id == null ? '' : id).trim());
  const normUser = (u) => String(u || '').replace(/^@+/, '').trim().toLowerCase();
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  function usernameFromLink(href) {
    const m = String(href || '').match(/(?:https?:\/\/)?(?:www\.)?t\.me\/([A-Za-z0-9_]{3,})\/?(?:[?#].*)?$/i);
    return m ? m[1] : null;
  }
  function isBlockedId(id) {
    return isUserId(id) && !!blocked[String(id).trim()];
  }
  function isBlockedUsername(u) {
    const nu = normUser(u);
    if (!nu) return false;
    return Object.values(blocked).some((r) => normUser(r.username) === nu);
  }
  function getEntryByUsername(u) {
    const nu = normUser(u);
    const entry = Object.entries(blocked).find(([, r]) => normUser(r.username) === nu);
    return entry ? entry[0] : null;
  }

  function getAuthorId(bubble) {
    if (!bubble || bubble.classList.contains('is-out')) return null;
    const candidates = [
      bubble.getAttribute('data-from-id'),
      bubble.querySelector('.name [data-peer-id]')?.getAttribute('data-peer-id'),
      bubble.querySelector('.peer-title[data-peer-id]')?.getAttribute('data-peer-id'),
      bubble.querySelector('.avatar[data-peer-id]')?.getAttribute('data-peer-id')
    ];
    for (const id of candidates) {
      if (isUserId(id)) return String(id).trim();
    }
    return null;
  }
  function getAuthorName(bubble, id) {
    const elName = bubble.querySelector('.name .peer-title, .peer-title');
    return (elName ? elName.textContent.trim() : '') || `ID ${id}`;
  }
  function currentChatId() {
    const info = document.querySelector('.chat-info');
    if (!info) return null;
    return info.getAttribute('data-peer-id') ||
      info.querySelector('[data-peer-id]')?.getAttribute('data-peer-id') || null;
  }
  function currentChatTitle() {
    const t = document.querySelector('.chat-info .peer-title');
    return t ? t.textContent.trim() : 'текущий чат';
  }
  function bubbleMid(b) {
    const raw = b?.getAttribute('data-mid') || '';
    const m = String(raw).match(/\d+/);
    return m ? m[0] : null;
  }

  /* ================================================================
     3. ПЕРЕХВАТ СЕТИ ДЛЯ РЕЖИМА «ПРИЗРАК» (readHistory)
  ================================================================ */
  let ghostAllowOnce = false;
  const READ_RE = /(messages\.readHistory|channels\.readHistory|messages\.readMessageContents)/i;

  function shouldBlockReadPayload(data) {
    if (!settings.ghost) return false;
    if (ghostAllowOnce) {
      ghostAllowOnce = false;
      return false;
    }
    if (typeof data === 'string') return READ_RE.test(data);
    if (data && typeof data === 'object') {
      try {
        const s = JSON.stringify(data);
        return READ_RE.test(s);
      } catch {
        return false;
      }
    }
    return false;
  }

  try {
    const origPost = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function (message, transfer) {
      if (shouldBlockReadPayload(message)) return;
      return origPost.call(this, message, transfer);
    };
  } catch {}

  try {
    const origWsSend = WebSocket.prototype.send;
    WebSocket.prototype.send = function (data) {
      if (shouldBlockReadPayload(data)) return;
      return origWsSend.call(this, data);
    };
  } catch {}

  try {
    const origFetch = window.fetch;
    window.fetch = function (input, init) {
      const url = typeof input === 'string' ? input : (input?.url || '');
      const body = init?.body;
      if (shouldBlockReadPayload(url) || shouldBlockReadPayload(body)) {
        return Promise.resolve(new Response('{}', { status: 200, headers: { 'Content-Type': 'application/json' } }));
      }
      return origFetch.call(this, input, init);
    };
  } catch {}

  /* ================================================================
     4. СТИЛИ
  ================================================================ */
  const css = `
    .rv-hidden, .rv-adhidden { display: none !important; }
    .rv-chip {
      display: inline-block; margin-left: 6px; padding: 1px 7px;
      border: none; border-radius: 8px;
      background: rgba(255,69,58,.18); color: #ff6961;
      font-size: 11px; font-weight: 600; cursor: pointer; touch-action: manipulation;
    }
    .rv-fab {
      position: fixed; z-index: 9998;
      width: 56px; height: 56px; border-radius: 50%;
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
      touch-action: pan-y;
    }
    .rv-head { display: flex; align-items: center; justify-content: space-between; margin-bottom: 8px; cursor: grab; touch-action: none; }
    .rv-title { font-weight: 800; color: #ff6961; letter-spacing: .8px; font-size: 14px; }
    .rv-x { border: none; background: #3a3a3c; color: #fff; border-radius: 8px; padding: 6px 12px; cursor: pointer; font-size: 13px; touch-action: manipulation; }
    .rv-tabs { display: flex; gap: 4px; margin-bottom: 10px; flex-wrap: wrap; }
    .rv-tabs button {
      flex: 1 1 18%; min-width: 56px; border: 1px solid #48484a; background: #2c2c2e;
      color: #8e8e93; border-radius: 9px; padding: 7px 3px; font-size: 11px; font-weight: 600;
      cursor: pointer; touch-action: manipulation;
    }
    .rv-tabs button.on { background: #ff453a; border-color: #ff453a; color: #fff; }
    .rv-sec { font-size: 11px; text-transform: uppercase; color: #8e8e93; margin: 12px 0 6px; }
    .rv-row { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 6px 0; border-bottom: 1px solid #2c2c2e; }
    .rv-row:last-child { border-bottom: none; }
Используйте код с осторожностью.
.rv-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; flex: 1; }
.rv-btn { flex-shrink: 0; border: none; border-radius: 8px; padding: 7px 11px; font-size: 12px; font-weight: 600; cursor: pointer; touch-action: manipulation; }
.rv-add { background: #ff453a; color: #fff; }
.rv-back { background: #0a84ff; color: #fff; }
.rv-warn { background: #ff9f0a; color: #000; }
.rv-stop { background: #3a3a3c; color: #ff6961; }
.rv-empty { color: #8e8e93; padding: 6px 0; }
.rv-note { font-size: 11px; color: #8e8e93; margin-top: 6px; line-height: 1.4; }
.rv-input {
width: 100%; box-sizing: border-box; background: #2c2c2e; color: #f2f2f7;
border: 1px solid #48484a; border-radius: 9px; padding: 8px 10px; font-size: 13px; margin-bottom: 6px;
}
.rv-toggle { position: relative; width: 50px; height: 28px; flex-shrink: 0; cursor: pointer; touch-action: manipulation; }
.rv-toggle input { display: none; }
.rv-toggle .rv-sl { position: absolute; inset: 0; background: #3a3a3c; border-radius: 14px; transition: .2s; }
.rv-toggle .rv-sl::before {
content: ''; position: absolute; width: 22px; height: 22px; left: 3px; top: 3px;
background: #fff; border-radius: 50%; transition: .2s;
}
.rv-toggle input:checked + .rv-sl { background: #30d158; }
.rv-toggle input:checked + .rv-sl::before { transform: translateX(22px); }
.rv-toast {
position: fixed; left: 50%; bottom: 150px; transform: translateX(-50%);
z-index: 10001; background: #ff453a; color: #fff; padding: 9px 15px;
border-radius: 10px; font: 600 13px system-ui; box-shadow: 0 4px 16px rgba(0,0,0,.4);
max-width: 86vw; text-align: center;
}
.rv-shockblur { filter: blur(18px) !important; }
.rv-tagbtn {
display: inline-block; margin: 4px 4px 0 0; padding: 4px 9px; border-radius: 8px;
border: none; background: rgba(255,159,10,.22); color: #ff9f0a;
font-size: 11px; font-weight: 600; cursor: pointer; touch-action: manipulation;
}
.rv-ghostplaque {
margin: 4px 0; padding: 7px 10px; border-radius: 9px; border: 1px dashed #48484a;
background: rgba(10,132,255,.1); color: #d1d1d6; font-size: 12px;
}
.rv-lockbtn {
position: fixed; left: 12px; bottom: 84px; z-index: 9997;
width: 42px; height: 42px; border-radius: 50%;
border: 1px solid #48484a; background: #1c1c1e; color: #ff9f0a;
font-size: 17px; cursor: pointer; touch-action: manipulation;
}
.rv-pulse { animation: rv-pulse-anim 1s infinite; }
@keyframes rv-pulse-anim {
0%, 100% { box-shadow: 0 0 0 0 rgba(255,69,58,.65); }
50% { box-shadow: 0 0 0 9px rgba(255,69,58,0); }
}
.rv-modal {
position: fixed; inset: 0; z-index: 10002; background: rgba(0,0,0,.65);
display: flex; align-items: center; justify-content: center; padding: 18px;
}
.rv-modal-box {
background: #1c1c1e; color: #f2f2f7; border: 1px solid #38383a; border-radius: 14px;
padding: 15px; width: min(330px, 92vw); max-height: 76vh; overflow-y: auto;
font-family: system-ui, sans-serif; font-size: 13px;
}
body.rv-energy * {
backdrop-filter: none !important; -webkit-backdrop-filter: none !important;
box-shadow: none !important; transition: none !important; animation-duration: .01s !important;
}
`;
function injectStyles() {
if (document.getElementById('rv-styles')) return;
const s = document.createElement('style');
s.id = 'rv-styles';
s.textContent = css;
(document.head || document.documentElement).appendChild(s);
}
/* ================================================================
5. ТОСТЫ, МОДАЛКИ, ФЕЙК-КРАШ
================================================================ */
function el(tag, cls, text) {
const e = document.createElement(tag);
if (cls) e.className = cls;
if (text != null) e.textContent = text;
return e;
}
function toast(msg, ms = 2500) {
document.querySelectorAll('.rv-toast').forEach((t) => t.remove());
const t = el('div', 'rv-toast', msg);
document.body.appendChild(t);
setTimeout(() => t.remove(), ms);
}
function fakeCrash() {
if (document.getElementById('rv-crash')) return;
const o = document.createElement('div');
o.id = 'rv-crash';
o.style.cssText = 'position:fixed;inset:0;background:#000;z-index:2147483647;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:10px;color:#777;font:14px system-ui;text-align:center;padding:20px;';
o.innerHTML = '✕Не удаётся подключиться.
Перезапуск Telegram…';
document.documentElement.appendChild(o);
setTimeout(() => location.reload(), 1400);
}
function modal(buildFn) {
return new Promise((resolve) => {
const m = el('div', 'rv-modal');
const box = el('div', 'rv-modal-box');
const done = (val) => {
m.remove();
resolve(val);
};
m.addEventListener('click', (e) => {
if (e.target === m) done(null);
});
buildFn(box, done);
m.appendChild(box);
document.body.appendChild(m);
});
}
function confirmDialog(text, pulseBtn) {
return modal((box, done) => {
box.appendChild(el('div', '', text));
const row = el('div', 'rv-row');
row.style.marginTop = '12px';
const yes = el('button', 'rv-btn rv-add' + (pulseBtn ? ' rv-pulse' : ''), 'Да');
yes.style.flex = '1';
yes.addEventListener('click', () => done(true));
const no = el('button', 'rv-btn rv-stop', 'Отмена');
no.style.flex = '1';
no.addEventListener('click', () => done(false));
row.append(yes, no);
box.appendChild(row);
}).then((v) => !!v);
}
function promptWordDialog(text, requiredWord) {
return modal((box, done) => {
box.appendChild(el('div', '', text));
const inp = el('input', 'rv-input');
inp.style.marginTop = '10px';
inp.placeholder = Введи слово: ${requiredWord};
const row = el('div', 'rv-row');
const ok = el('button', 'rv-btn rv-add rv-pulse', 'Подтвердить');
ok.style.flex = '1';
ok.addEventListener('click', () => {
if (inp.value.trim().toUpperCase() === requiredWord) done(true);
else toast(Нужно ввести ровно: ${requiredWord});
});
const cancel = el('button', 'rv-btn rv-stop', 'Отмена');
cancel.style.flex = '1';
cancel.addEventListener('click', () => done(false));
row.append(ok, cancel);
box.append(inp, row);
}).then((v) => !!v);
}
/* ================================================================
6. ПЕРЕХОД К ПЕРВОМУ СООБЩЕНИЮ И МАССОВОЕ УДАЛЕНИЕ
================================================================ */
let bulkStop = false;
async function jumpToFirstMessage() {
const pid = currentChatId();
if (!pid) {
toast('Сначала открой группу или канал.');
return;
}
const clean = String(pid).replace(/^-100/, '').replace(/^-/, '');
const pubLink = document.querySelector('.chat-info a[href*="t.me/"], .profile a[href*="t.me/"]');
const uname = pubLink ? usernameFromLink(pubLink.getAttribute('href')) : null;
const base = uname ? https://t.me{uname}/ : https://t.me{clean}/;
for (const mid of) {
const existing = document.querySelector(.bubble[data-mid="${mid}"]);
if (existing) {
existing.scrollIntoView({ behavior: 'smooth', block: 'center' });
toast(Открыто сообщение №${mid});
return;
}
const a = document.createElement('a');
a.href = base + mid;
a.style.display = 'none';
document.body.appendChild(a);
a.click();
a.remove();
await sleep(350);
const loaded = document.querySelector(.bubble[data-mid="${mid}"]);
if (loaded) {
loaded.scrollIntoView({ behavior: 'smooth', block: 'center' });
toast(Открыто сообщение №${mid});
return;
}
}
toast('Переход к №1–№5 отправлен.');
}
async function deleteBubbleForAll(bubble) {
if (!bubble) return false;
bubble.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2 }));
await sleep(280);
const delItem = [...document.querySelectorAll('.btn-menu-item, [role="menuitem"], button')]
.find((n) => /^(удалить|delete)$/i.test((n.textContent || '').trim()));
if (!delItem) return false;
delItem.click();
await sleep(320);
const popup = document.querySelector('.popup');
if (!popup) return false;
const cb = popup.querySelector('input[type="checkbox"]');
if (cb && !cb.checked) cb.click();
const confirmBtn = [...popup.querySelectorAll('button')]
.find((b) => /(удалить|delete)/i.test((b.textContent || '').trim()) && !/(отмена|cancel)/i.test(b.textContent || ''));
if (confirmBtn) {
confirmBtn.click();
await sleep(280);
return true;
}
return false;
}
async function runDeleteOwnInCurrentChat(statusEl) {
bulkStop = false;
let deleted = 0;
while (!bulkStop) {
const own = [...document.querySelectorAll('.bubble.is-out:not(.rv-del-tried)')];
if (!own.length) {
const scroller = document.querySelector('.bubbles-inner, .scrollable-y');
if (scroller && scroller.scrollTop > 0) {
scroller.scrollTop = 0;
await sleep(900);
continue;
}
break;
}
const target = own[0];
target.classList.add('rv-del-tried');
const ok = await deleteBubbleForAll(target);
if (ok) deleted++;
if (statusEl) statusEl.textContent = Удалено: ${deleted};
await sleep(550);
}
toast(bulkStop ? Остановлено. Удалено: ${deleted} : Готово. Удалено: ${deleted});
}
function detectGroupChats() {
const groups = [];
document.querySelectorAll('.chatlist-chat[data-peer-id]').forEach((item) => {
const pid = String(item.getAttribute('data-peer-id') || '').trim();
if (!pid.startsWith('-')) return; // положительные — личка
const isChannel = item.classList.contains('is-channel') ||
/канал|channel|подписчик|subscriber/i.test(item.textContent || '');
if (isChannel) return;
const title = item.querySelector('.peer-title')?.textContent?.trim() || pid;
groups.push({ pid, title, item });
});
return groups;
}
async function runDeleteAcrossGroups(statusEl) {
const groups = detectGroupChats();
if (!groups.length) {
toast('В списке слева не найдено групп (каналы и личка пропущены).');
return;
}
const chosen = await modal((box, done) => {
box.appendChild(el('div', '', Найдено групп: ${groups.length}. Сними галочки с важных:));
const checks = groups.map((g) => {
const row = el('label', 'rv-row');
const cb = document.createElement('input');
cb.type = 'checkbox';
cb.checked = true;
row.append(cb, el('span', 'rv-name', g.title));
box.appendChild(row);
return { g, cb };
});
const row = el('div', 'rv-row');
row.style.marginTop = '10px';
const next = el('button', 'rv-btn rv-add', 'Далее');
next.style.flex = '1';
next.addEventListener('click', () => done(checks.filter((x) => x.cb.checked).map((x) => x.g)));
const cancel = el('button', 'rv-btn rv-stop', 'Отмена');
cancel.style.flex = '1';
cancel.addEventListener('click', () => done(null));
row.append(next, cancel);
box.appendChild(row);
});
if (!chosen || !chosen.length) return;
const confirmed = await promptWordDialog(Выбрано групп: ${chosen.length}. Личка и каналы не затрагиваются., 'ГРУППЫ');
if (!confirmed) return;
const progress = lsGet(LS.groupProgress, {});
bulkStop = false;
for (let i = 0; i < chosen.length && !bulkStop; i++) {
const g = chosen[i];
if (progress[g.pid]) continue;
if (statusEl) statusEl.textContent = Группа ${i + 1}/${chosen.length}: ${g.title};
g.item.click();
await sleep(1000);
await runDeleteOwnInCurrentChat(statusEl);
progress[g.pid] = Date.now();
lsSet(LS.groupProgress, progress);
}
toast(bulkStop ? 'Очередь групп поставлена на паузу.' : 'Обход выбранных групп завершён.');
}
/* ================================================================
7. ЗАЩИТА: АНТИЛАГ, АНТИШОК, СТИКЕРЫ, ССЫЛКИ, РЕКЛАМА, АНТИУДАЛЕНИЕ
================================================================ */
const ZALGO_RE = /[\u0300-\u036f\u200B-\u200F\u202A-\u202E\u2066-\u2069]/g;
const URL_TEXT_RE = /(https?://[^\s]+|t.me/[A-Za-z0-9_+/-]+|\b[a-z0-9-]+.(ru|com|net|org|io|me|cc|xyz)\b)/gi;
function antilagProcess(b) {
if (b.dataset.rvLagDone || !b.classList.contains('is-in')) return;
const msg = b.querySelector('.message');
if (!msg) return;
const raw = msg.textContent || '';
const marks = (raw.match(ZALGO_RE) || []).length;
const longToken = raw.split(/\s+/).some((w) => w.length > 160);
if (marks > 28 || longToken) {
b.dataset.rvLagDone = '1';
const clean = raw.replace(ZALGO_RE, '').slice(0, 600);
msg.textContent = '';
const btn = el('button', 'rv-tagbtn', 'Скрыт лаг-текст · Показать');
btn.addEventListener('click', () => {
msg.textContent = clean;
});
msg.appendChild(btn);
}
}
function analyzeRedShare(mediaEl) {
if (settings.energyMax) return false;
try {
const c = document.createElement('canvas');
c.width = 64;
c.height = 64;
const ctx = c.getContext('2d', { willReadFrequently: true });
ctx.drawImage(mediaEl, 0, 0, 64, 64);
const data = ctx.getImageData(0, 0, 64, 64).data;
let darkRed = 0;
const total = 64 * 64;
for (let i = 0; i < data.length; i += 4) {
const r = data[i], g = data[i + 1], bl = data[i + 2];
if (r > 95 && r < 220 && g < 55 && bl < 55 && r > g * 2.4) darkRed++;
}
return (darkRed / total) * 100 >= (Number(settings.shockThreshold) || 15);
} catch {
return false;
}
}
function antiShockProcess(b) {
if (!b.classList.contains('is-in')) return;
b.querySelectorAll('img, video').forEach((m) => {
if (m.dataset.rvShockDone) return;
m.dataset.rvShockDone = '1';
m.classList.add('rv-shockblur');
const suspicious = m.tagName === 'IMG' && m.complete ? analyzeRedShare(m) : false;
const btn = el('button', 'rv-tagbtn', suspicious ? 'Скрыто: подозрительный контент' : 'Показать');
btn.addEventListener('click', () => {
m.classList.toggle('rv-shockblur');
btn.textContent = m.classList.contains('rv-shockblur') ? 'Показать' : 'Скрыть';
});
m.parentElement?.appendChild(btn);
});
}
function stickerGuardProcess(b) {
const st = b.querySelector('.sticker, .media-sticker, [data-doc-id]');
if (!st || st.dataset.rvStDone) return;
st.dataset.rvStDone = '1';
const docId = st.getAttribute('data-doc-id') || st.getAttribute('data-sticker-set') || '';
const activeCount = document.querySelectorAll('.sticker:not(.rv-hidden)').length;
const blacklisted = docId && settings.stickerBlacklist[docId];
if (blacklisted || activeCount > settings.maxStickers) {
st.classList.add('rv-hidden');
const wrap = el('div');
const showBtn = el('button', 'rv-tagbtn', 'Стикер скрыт (антикраш)');
showBtn.addEventListener('click', () => {
st.classList.remove('rv-hidden');
wrap.remove();
});
wrap.appendChild(showBtn);
if (docId) {
const banPack = el('button', 'rv-tagbtn', 'В ЧС стикер');
banPack.addEventListener('click', () => {
settings.stickerBlacklist[docId] = true;
saveSettings();
toast('Стикер добавлен в чёрный список.');
});
wrap.appendChild(banPack);
}
b.appendChild(wrap);
}
}
function antiscamProcess(b) {
if (!b.classList.contains('is-in')) return;
b.querySelectorAll('a').forEach((a) => {
if (a.dataset.rvScamDone) return;
a.dataset.rvScamDone = '1';
a.removeAttribute('href');
a.textContent = '\u200B';
});
const msg = b.querySelector('.message');
if (msg && !msg.dataset.rvScamTxt && URL_TEXT_RE.test(msg.textContent || '')) {
msg.dataset.rvScamTxt = '1';
const walker = document.createTreeWalker(msg, NodeFilter.SHOW_TEXT);
let node;
while ((node = walker.nextNode())) {
if (URL_TEXT_RE.test(node.nodeValue || '')) {
node.nodeValue = node.nodeValue.replace(URL_TEXT_RE, '\u200B');
}
}
}
}
function antiDeleteScan(b) {
if (!b.classList.contains('is-in')) return;
const cid = currentChatId();
const mid = bubbleMid(b);
if (!cid || !mid) return;
const key = ${cid}:${mid};
const text = (b.querySelector('.message')?.textContent || '').trim();
const prev = msgCache[key];
if (prev && prev.text && text && prev.text !== text && !b.querySelector('.rv-edit-plaque')) {
const p = el('div', 'rv-ghostplaque rv-edit-plaque', Изменено · Было: ${prev.text.slice(0, 140)});
b.appendChild(p);
}
cachePut(key, {
t: Date.now(),
text,
author: getAuthorName(b, getAuthorId(b) || '')
});
}
function hideAds() {
document.querySelectorAll('.is-sponsored, [data-sponsored], .sponsored-message').forEach((n) => {
n.classList.add('rv-adhidden');
});
}
function applyEnergyClass() {
document.body.classList.toggle('rv-energy', !!settings.energy);
if (settings.energy) {
document.querySelectorAll('video').forEach((v) => {
if (!v.dataset.rvAllowPlay) v.pause();
});
}
}
/* ================================================================
8. ДВИЖОК СКРЫТИЯ (БЕЗ ЛОЖНЫХ СРАБАТЫВАНИЙ НА .chat / .row / li)
================================================================ */
function addChip(bubble, id) {
if (bubble.querySelector('.rv-chip')) return;
const name = bubble.querySelector('.name');
if (!name) return;
const chip = el('button', 'rv-chip', 'В игнор');
chip.type = 'button';
chip.addEventListener('click', (e) => {
e.preventDefault();
e.stopPropagation();
const label = getAuthorName(bubble, id);
blocked[id] = { name: label, username: null, added: Date.now() };
saveBlocked();
renderPanel();
scheduleSweep();
toast('Пользователь в игноре.');
});
name.appendChild(chip);
}
function processBubble(b) {
if (!b || !b.classList) return;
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
reply.classList.toggle('rv-hidden', isBlockedId(rp));
}
const fwd = b.querySelector('.forwarded, .message-fwd');
if (fwd) {
const fp = fwd.getAttribute('data-peer-id') ||
fwd.querySelector('[data-peer-id]')?.getAttribute('data-peer-id');
fwd.classList.toggle('rv-hidden', isBlockedId(fp));
}
if (settings.antilag) antilagProcess(b);
if (settings.antiscam) antiscamProcess(b);
if (settings.antiShock) antiShockProcess(b);
if (settings.antiCrashStickers) stickerGuardProcess(b);
if (settings.antiDelete) antiDeleteScan(b);
}
function captureUsernameFromProfile() {
const scope = document.querySelector('.popup, .sidebar-right .profile, .profile');
if (!scope) return;
const a = scope.querySelector('a[href*="t.me/"]');
const u = normUser(a ? usernameFromLink(a.getAttribute('href')) : '');
if (!u) return;
for (const [id, rec] of Object.entries(blocked)) {
if (id.startsWith('u_') && normUser(rec.username) === u) {
const pid = currentChatId();
if (isUserId(pid)) {
blocked[pid] = Object.assign({}, rec, { username: u });
delete blocked[id];
saveBlocked();
}
break;
}
}
}
const pendingNodes = new Set();
let sweepTimer = 0;
let rafQueued = false;
function sweep() {
rafQueued = false;
if (document.hidden && settings.energy) return;
if (pendingNodes.size) {
pendingNodes.forEach((node) => {
if (!(node instanceof Element)) return;
if (node.matches('.bubble')) processBubble(node);
node.querySelectorAll('.bubble').forEach(processBubble);
});
pendingNodes.clear();
} else {
document.querySelectorAll('.bubble').forEach(processBubble);
}
document.querySelectorAll('.chatlist-chat[data-peer-id], .search-super-item[data-peer-id]').forEach((item) => {
const pid = item.getAttribute('data-peer-id');
item.classList.toggle('rv-hidden', isBlockedId(pid));
});
if (settings.mode === 'hide') {
document.querySelectorAll('.bubble a[href*="t.me/"]').forEach((a) => {
const u = usernameFromLink(a.getAttribute('href'));
if (u && isBlockedUsername(u)) a.classList.add('rv-hidden');
});
} else {
document.querySelectorAll('a[href*="t.me/"].rv-hidden').forEach((a) => a.classList.remove('rv-hidden'));
}
captureUsernameFromProfile();
if (settings.antiAds) hideAds();
applyEnergyClass();
}
function scheduleSweep() {
if (sweepTimer) return;
sweepTimer = setTimeout(() => {
sweepTimer = 0;
if (rafQueued) return;
rafQueued = true;
requestAnimationFrame(sweep);
}, 120);
}
/* ================================================================
9. ПЕРЕХВАТ КЛИКОВ, ССЫЛОК И КОМАНДЫ /mute
================================================================ */
function handleBlockedHit(msg) {
if (settings.mode === 'crash') fakeCrash();
else toast(msg);
}
document.addEventListener('click', (e) => {
const a = e.target.closest('a');
if (a) {
const href = a.getAttribute('href') || '';
if (settings.antiscam && a.closest('.bubble.is-in')) {
e.preventDefault();
e.stopPropagation();
return;
}
const u = usernameFromLink(href);
if (u && isBlockedUsername(u)) {
e.preventDefault();
e.stopPropagation();
handleBlockedHit('Ссылка отключена: пользователь в игноре.');
return;
}
if (settings.antiSpoof && /^https?:///i.test(href)) {
const visible = (a.textContent || '').trim();
if (/^https?:///i.test(visible) || /.[a-z]{2,}$/i.test(visible)) {
try {
const realHost = new URL(href).hostname.replace(/^www./, '');
const visHost = new URL(visible.startsWith('http') ? visible : 'https://' + visible).hostname.replace(/^www./, '');
if (realHost && visHost && realHost !== visHost) {
e.preventDefault();
e.stopPropagation();
modal((box, done) => {
box.appendChild(el('div', '', Подмена ссылки! Реальный адрес:\n${href}));
const row = el('div', 'rv-row');
row.style.marginTop = '10px';
const go = el('button', 'rv-btn rv-warn', 'Открыть');
go.addEventListener('click', () => {
window.open(href, '_blank', 'noopener');
done(true);
});
const close = el('button', 'rv-btn rv-stop', 'Закрыть');
close.addEventListener('click', () => done(false));
row.append(go, close);
box.appendChild(row);
});
return;
}
} catch {}
}
}
}
const peerItem = e.target.closest('.chatlist-chat[data-peer-id], .search-super-item[data-peer-id]');
if (peerItem && isBlockedId(peerItem.getAttribute('data-peer-id'))) {
e.preventDefault();
e.stopPropagation();
handleBlockedHit('Пользователь в игноре. Вернуть — в меню RVANKA.');
}
}, true);
async function tryHandleMuteCommand() {
const input = document.querySelector('.input-message-input');
if (!input) return false;
const text = (input.textContent || '').trim();
if (!/^/mute$/i.test(text)) return false;
input.textContent = '';
const replyBar = document.querySelector('.reply-wrapper, .reply');
const mid = replyBar?.getAttribute('data-reply-to-mid') || replyBar?.getAttribute('data-mid');
const target = (mid && document.querySelector(.bubble[data-mid="${mid}"])) ||
[...document.querySelectorAll('.bubble.is-in')].pop();
if (!target) {
toast('Ответь (Reply) на сообщение пользователя и введи /mute.');
return true;
}
const id = getAuthorId(target);
if (id) {
blocked[id] = { name: getAuthorName(target, id), username: null, added: Date.now() };
saveBlocked();
}
const deleted = await deleteBubbleForAll(target);
scheduleSweep();
toast(deleted ? 'Добавлен в игнор и удалён.' : 'Добавлен в игнор (удаление «у всех» доступно только в личке или админам).');
return true;
}
document.addEventListener('keydown', (e) => {
if (e.key === 'Enter' && !e.shiftKey && e.target.closest?.('.input-message-input')) {
const txt = (e.target.textContent || '').trim();
if (/^/mute$/i.test(txt)) {
e.preventDefault();
e.stopPropagation();
tryHandleMuteCommand();
}
}
}, true);
/* ================================================================
10. ПАНЕЛЬ С 5 ВКЛАДКАМИ И ПЛАВАЮЩАЯ КНОПКА RV
================================================================ */
const TABS = ['Чаты', 'Ограничения', 'Призрак', 'Защита', 'Энергия'];
let activeTab = 0;
let panelOpen = false;
let fabEl = null;
let panelEl = null;
let lockBtn = null;
function clampPos(x, y, w, h) {
return {
x: Math.max(4, Math.min(x, window.innerWidth - w - 4)),
y: Math.max(4, Math.min(y, window.innerHeight - h - 4))
};
}
function makeDraggable(target, handle, onTap, onEnd) {
let sx = 0, sy = 0, ox = 0, oy = 0, active = false, moved = false;
handle.addEventListener('pointerdown', (e) => {
if (e.target.closest('.rv-x')) return;
active = true;
moved = false;
sx = e.clientX;
sy = e.clientY;
ox = parseFloat(target.style.left) || 0;
oy = parseFloat(target.style.top) || 0;
});
window.addEventListener('pointermove', (e) => {
if (!active) return;
const dx = e.clientX - sx;
const dy = e.clientY - sy;
if (!moved && Math.hypot(dx, dy) > 7) moved = true;
if (moved) {
const p = clampPos(ox + dx, oy + dy, target.offsetWidth, target.offsetHeight);
target.style.left = p.x + 'px';
target.style.top = p.y + 'px';
}
});
window.addEventListener('pointerup', () => {
if (!active) return;
active = false;
if (!moved) {
if (onTap) onTap();
return;
}
if (target === fabEl) {
const midX = (parseFloat(target.style.left) || 0) + target.offsetWidth / 2;
const snapX = midX < window.innerWidth / 2 ? 6 : window.innerWidth - target.offsetWidth - 6;
const p = clampPos(snapX, parseFloat(target.style.top) || 0, target.offsetWidth, target.offsetHeight);
target.style.left = p.x + 'px';
target.style.top = p.y + 'px';
}
if (onEnd) onEnd(parseFloat(target.style.left) || 0, parseFloat(target.style.top) || 0);
});
}
function toggleRow(label, checked, onChange, note) {
const wrap = el('div');
const row = el('div', 'rv-row');
const t = el('label', 'rv-toggle');
const inp = document.createElement('input');
inp.type = 'checkbox';
inp.checked = !!checked;
inp.addEventListener('change', () => onChange(inp.checked));
t.append(inp, el('span', 'rv-sl'));
row.append(el('span', 'rv-name', label), t);
wrap.appendChild(row);
if (note) wrap.appendChild(el('div', 'rv-note', note));
return wrap;
}
function renderTabChats(body) {
const firstBtn = el('button', 'rv-btn rv-back', 'В начало (№1)');
firstBtn.style.width = '100%';
firstBtn.addEventListener('click', jumpToFirstMessage);
body.appendChild(firstBtn);
body.appendChild(toggleRow(
'Замок случайной отправки',
settings.sendLock,
(v) => {
settings.sendLock = v;
saveSettings();
syncLockButton();
},
'Показывает кнопку-замок и спрашивает подтверждение.'
));
body.appendChild(el('div', 'rv-sec', 'Авторы в открытом чате'));
const map = new Map();
document.querySelectorAll('.bubble').forEach((b) => {
const id = getAuthorId(b);
if (id && !blocked[id]) map.set(id, getAuthorName(b, id));
});
if (!map.size) {
body.appendChild(el('div', 'rv-empty', 'Открой чат с входящими сообщениями.'));
return;
}
map.forEach((name, id) => {
const row = el('div', 'rv-row');
const add = el('button', 'rv-btn rv-add', 'В игнор');
add.addEventListener('click', () => {
blocked[id] = { name, username: null, added: Date.now() };
saveBlocked();
renderPanel();
scheduleSweep();
toast('Пользователь в игноре.');
});
row.append(el('span', 'rv-name', ${name} (${id})), add);
body.appendChild(row);
});
}
function renderTabLimits(body) {
body.appendChild(el('div', 'rv-sec', 'При клике на скрытый элемент'));
const modeRow = el('div', 'rv-row');
const bHide = el('button', 'rv-btn ' + (settings.mode === 'hide' ? 'rv-add' : 'rv-stop'), 'hide');
bHide.style.flex = '1';
bHide.addEventListener('click', () => {
settings.mode = 'hide';
saveSettings();
renderPanel();
scheduleSweep();
});
const bCrash = el('button', 'rv-btn ' + (settings.mode === 'crash' ? 'rv-add' : 'rv-stop'), 'crash');
bCrash.style.flex = '1';
bCrash.addEventListener('click', () => {
settings.mode = 'crash';
saveSettings();
renderPanel();
scheduleSweep();
});
modeRow.append(bHide, bCrash);
body.appendChild(modeRow);
body.appendChild(el('div', 'rv-sec', 'Добавить по @username'));
const inp = el('input', 'rv-input');
inp.placeholder = '@username';
const addU = el('button', 'rv-btn rv-add', 'Добавить');
addU.style.width = '100%';
addU.addEventListener('click', () => {
const u = normUser(inp.value);
if (!/^[a-z0-9_]{3,}$/i.test(u)) {
toast('Некорректный @username.');
return;
}
if (getEntryByUsername(u)) {
toast('Уже в списке.');
return;
}
blocked['u_' + u] = { name: '@' + u, username: u, added: Date.now() };
saveBlocked();
renderPanel();
scheduleSweep();
toast('@' + u + ' добавлен.');
});
body.append(inp, addU);
body.appendChild(el('div', 'rv-sec', 'Список игнора'));
const entries = Object.entries(blocked);
if (!entries.length) {
body.appendChild(el('div', 'rv-empty', 'Список пуст.'));
} else {
entries.forEach(([id, rec]) => {
const row = el('div', 'rv-row');
const back = el('button', 'rv-btn rv-back', 'Вернуть');
back.addEventListener('click', () => {
delete blocked[id];
saveBlocked();
renderPanel();
scheduleSweep();
toast('Пользователь возвращён.');
});
row.append(el('span', 'rv-name', ${rec.name}${rec.username ? ' @' + rec.username : ''}), back);
body.appendChild(row);
});
}
body.appendChild(el('div', 'rv-sec', 'Удаление своих сообщений'));
const status = el('div', 'rv-note', 'Команда /mute в Reply скрывает автора и пытается удалить сообщение у всех (в обычной группе без прав — только локально).');
const delHere = el('button', 'rv-btn rv-add', 'Удалить свои в этом чате');
delHere.style.width = '100%';
delHere.addEventListener('click', async () => {
const ok = await promptWordDialog(Удалить свои сообщения в чате «${currentChatTitle()}»?, 'УДАЛИТЬ');
if (ok) runDeleteOwnInCurrentChat(status);
});
const delGroups = el('button', 'rv-btn rv-warn', 'Удалить свои во всех группах');
delGroups.style.width = '100%';
delGroups.style.marginTop = '6px';
delGroups.addEventListener('click', () => runDeleteAcrossGroups(status));
const stopBtn = el('button', 'rv-btn rv-stop', 'Стоп');
stopBtn.style.width = '100%';
stopBtn.style.marginTop = '6px';
stopBtn.addEventListener('click', () => {
bulkStop = true;
toast('Остановка запрошена.');
});
body.append(delHere, delGroups, stopBtn, status);
}
function renderTabGhost(body) {
body.appendChild(toggleRow(
'Анти-прочтение (невидимка)',
settings.ghost,
(v) => {
settings.ghost = v;
saveSettings();
renderPanel();
},
settings.ghost ? 'Невидимка активна. Ответ, реакция или голос в опросе всё равно засчитают прочтение.' : 'Отправка readHistory разрешена.'
));
const markBtn = el('button', 'rv-btn rv-back', 'Отметить прочитанным вручную');
markBtn.style.width = '100%';
markBtn.style.marginTop = '6px';
markBtn.addEventListener('click', () => {
ghostAllowOnce = true;
toast('Следующий запрос прочтения будет пропущен.');
});
body.appendChild(markBtn);
body.appendChild(toggleRow(
'Антиудаление и история правок',
settings.antiDelete,
(v) => {
settings.antiDelete = v;
saveSettings();
},
Сохраняются сообщения при открытом WebView. В кэше: ${Object.keys(msgCache).length}.
));
}
function renderTabGuard(body) {
body.appendChild(toggleRow('Анти-шок (блюр медиа)', settings.antiShock, (v) => {
settings.antiShock = v;
saveSettings();
scheduleSweep();
}));
const thr = el('input', 'rv-input');
thr.type = 'number';
thr.min = '1';
thr.max = '90';
thr.value = String(settings.shockThreshold);
thr.addEventListener('change', () => {
settings.shockThreshold = Math.max(1, Math.min(90, Number(thr.value) || 15));
saveSettings();
});
body.appendChild(thr);
body.appendChild(toggleRow('Антилаг (Юникод-бомбы)', settings.antilag, (v) => {
settings.antilag = v;
saveSettings();
scheduleSweep();
}));
body.appendChild(toggleRow('Антикраш-стикеры', settings.antiCrashStickers, (v) => {
settings.antiCrashStickers = v;
saveSettings();
scheduleSweep();
}));
body.appendChild(toggleRow('Антискам (убрать все ссылки)', settings.antiscam, (v) => {
settings.antiscam = v;
saveSettings();
scheduleSweep();
}));
body.appendChild(toggleRow('Анти-подмена ссылок', settings.antiSpoof, (v) => {
settings.antiSpoof = v;
saveSettings();
}));
body.appendChild(toggleRow(
'Антиреклама Telegram',
settings.antiAds,
(v) => {
settings.antiAds = v;
saveSettings();
scheduleSweep();
},
'Скрывает официальные спонсорские блоки; посты админов канала не трогает.'
));
}
function renderTabEnergy(body) {
body.appendChild(toggleRow(
'Энергосбережение CSS',
settings.energy,
(v) => {
settings.energy = v;
saveSettings();
applyEnergyClass();
},
'Убирает размытие фона, тени, переходы и ставит видео на паузу.'
));
body.appendChild(toggleRow(
'Максимальная экономия (без canvas)',
settings.energyMax,
(v) => {
settings.energyMax = v;
saveSettings();
},
'Отключает анализ пикселей в анти-шок фильтре.'
));
}
function syncLockButton() {
if (!settings.sendLock) {
if (lockBtn) {
lockBtn.remove();
lockBtn = null;
}
return;
}
if (lockBtn) return;
lockBtn = el('button', 'rv-lockbtn', '🔒');
lockBtn.type = 'button';
lockBtn.addEventListener('click', () => {
settings.sendLock = false;
saveSettings();
syncLockButton();
toast('Замок отправки снят.');
});
document.body.appendChild(lockBtn);
}
function updateBadge() {
if (fabEl) fabEl.textContent = RV ${Object.keys(blocked).length || ''}.trim();
}
function renderPanel() {
if (!panelOpen) {
if (panelEl) {
panelEl.remove();
panelEl = null;
}
return;
}
if (!panelEl) {
panelEl = el('div', 'rv-panel');
const start = clampPos(window.innerWidth - 352, window.innerHeight - 520, 340, 420);
panelEl.style.left = start.x + 'px';
panelEl.style.top = start.y + 'px';
document.body.appendChild(panelEl);
}
panelEl.innerHTML = '';
const head = el('div', 'rv-head');
const title = el('span', 'rv-title', RVANKA · ${Object.keys(blocked).length});
const x = el('button', 'rv-x', '✕');
x.type = 'button';
x.addEventListener('click', () => {
panelOpen = false;
renderPanel();
});
head.append(title, x);
panelEl.appendChild(head);
makeDraggable(panelEl, head, null, null);
const tabs = el('div', 'rv-tabs');
TABS.forEach((label, idx) => {
const b = el('button', idx === activeTab ? 'on' : '', label);
b.type = 'button';
b.addEventListener('click', () => {
activeTab = idx;
renderPanel();
});
tabs.appendChild(b);
});
panelEl.appendChild(tabs);
const body = el('div');
panelEl.appendChild(body);
[renderTabChats, renderTabLimits, renderTabGhost, renderTabGuard, renderTabEnergy]activeTab;
const clamped = clampPos(
parseFloat(panelEl.style.left) || 0,
parseFloat(panelEl.style.top) || 0,
panelEl.offsetWidth,
panelEl.offsetHeight
);
panelEl.style.left = clamped.x + 'px';
panelEl.style.top = clamped.y + 'px';
}
function mountUI() {
if (fabEl) return;
fabEl = el('button', 'rv-fab', 'RV');
fabEl.id = 'rv-fab';
fabEl.type = 'button';
const saved = lsGet(LS.fabpos, null);
const start = clampPos(
saved && Number.isFinite(saved.x) ? saved.x : window.innerWidth - 70,
saved && Number.isFinite(saved.y) ? saved.y : window.innerHeight - 140,
56,
56
);
fabEl.style.left = start.x + 'px';
fabEl.style.top = start.y + 'px';
makeDraggable(
fabEl,
() => {
panelOpen = !panelOpen;
renderPanel();
},
(x, y) => lsSet(LS.fabpos, { x, y })
);
document.body.appendChild(fabEl);
updateBadge();
syncLockButton();
}
/* ================================================================
11. БЕЗОПАСНЫЙ СТАРТ И НАБЛЮДАТЕЛЬ DOM
================================================================ */
const mo = new MutationObserver((records) => {
let changed = false;
for (const r of records) {
for (const n of r.addedNodes) {
if (n instanceof Element && (n.matches('.bubble, .chatlist-chat') || n.querySelector('.bubble'))) {
pendingNodes.add(n);
changed = true;
}
}
}
if (changed) scheduleSweep();
});
function boot() {
if (!document.body || !(document.head || document.documentElement)) {
setTimeout(boot, 120);
return;
}
injectStyles();
idbOpen().then((db) => {
idb = db;
});
mountUI();
mo.observe(document.body, { childList: true, subtree: true });
scheduleSweep();
document.addEventListener('visibilitychange', () => {
if (document.hidden && settings.energy) {
document.querySelectorAll('video').forEach((v) => v.pause());
} else {
scheduleSweep();
}
});
window.addEventListener('resize', () => {
[fabEl, panelEl].forEach((node) => {
if (!node) return;
const p = clampPos(parseFloat(node.style.left) || 0, parseFloat(node.style.top) || 0, node.offsetWidth, node.offsetHeight);
node.style.left = p.x + 'px';
node.style.top = p.y + 'px';
});
});
}
boot();
})();
