// ==UserScript==
// @name         RVANKA v2.0 — hardmute
// @namespace    local.rvanka
// @version      2.0.1
// @match        ://web.telegram.org/
// @run-at       document-idle
// @grant        none
// ==/UserScript==
(function () {
'use strict';
if (window.RVANKA_LOADED) return;
window.RVANKA_LOADED = true;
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
} catch {
return fallback;
}
}
function lsSet(key, val) {
try { localStorage.setItem(key, JSON.stringify(val)); } catch {}
}
let blocked = lsGet(LS.blocked, {}) || {};
let settings = Object.assign({}, DEFAULT_SETTINGS, lsGet(LS.settings, {}) || {});
let msgCache = lsGet(LS.cache, {}) || {};
function saveBlocked() { lsSet(LS.blocked, blocked); updateBadge(); }
function saveSettings() { lsSet(LS.settings, settings); }
function cachePut(key, rec) {
msgCache[key] = rec;
const keys = Object.keys(msgCache);
const LIMIT = 350;
if (keys.length > LIMIT) {
keys.sort((a, b) => (msgCache[a].t || 0) - (msgCache[b].t || 0));
for (let i = 0; i < keys.length - LIMIT; i++) delete msgCache[keys[i]];
}
lsSet(LS.cache, msgCache);
}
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
} catch {
resolve(null);
}
});
}
function idbPut(rec) {
if (!idb) return;
try { idb.transaction('msgs', 'readwrite').objectStore('msgs').put(rec); } catch {}
}
function idbClear() {
msgCache = {};
lsSet(LS.cache, msgCache);
if (!idb) return;
try { idb.transaction('msgs', 'readwrite').objectStore('msgs').clear(); } catch {}
}
const isUserId = (id) => /^[1-9]\d{3,}$/.test(String(id == null ? '' : id).trim());
const normUser = (u) => String(u || '').replace(/^@+/, '').trim().toLowerCase();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function usernameFromLink(href) {
const m = String(href || '').match(/(?:https?://)?(?:www.)?t.me/([A-Za-z0-9_]{3,})(?:[/?#]|$)/i);
return m ? m[1] : null;
}
function isBlockedId(id) { return isUserId(id) && !!blocked[String(id).trim()]; }
function getEntryByUsername(u) {
u = normUser(u);
if (!u) return null;
const e = Object.entries(blocked).find(([, r]) => normUser(r.username) === u);
return e ? e[0] : null;
}
function getAuthorId(bubble) {
if (!bubble) return null;
const c = [
bubble.getAttribute('data-from-id'),
bubble.querySelector('.name [data-peer-id]')?.getAttribute('data-peer-id'),
bubble.querySelector('.peer-title[data-peer-id]')?.getAttribute('data-peer-id'),
bubble.querySelector('.avatar[data-peer-id]')?.getAttribute('data-peer-id')
];
for (const id of c) if (isUserId(id)) return String(id).trim();
return null;
}
function getAuthorName(bubble, id) {
const elNode = bubble.querySelector('.name .peer-title, .peer-title');
return (elNode ? elNode.textContent.trim() : '') || ID ${id};
}
function currentChatId() {
const info = document.querySelector('.chat-info');
if (!info) return null;
return info.getAttribute('data-peer-id') ||
info.querySelector('[data-peer-id]')?.getAttribute('data-peer-id') || null;
}
function currentChatTitle() {
const t = document.querySelector('.chat-info .peer-title');
return t ? t.textContent.trim() : 'этот чат';
}
function bubbleMid(b) {
return b.getAttribute('data-mid') || b.id?.replace(/\D/g, '') || null;
}
const READ_METHODS = /readHistory|readMessageContents/i;
if (typeof Worker !== 'undefined' && Worker.prototype.postMessage && !Worker.prototype.__rvWrapped) {
const origPost = Worker.prototype.postMessage;
Worker.prototype.postMessage = function (msg, ...rest) {
try {
if (settings.ghost && !settings.ghostOnce) {
const s = typeof msg === 'string' ? msg : JSON.stringify(msg);
if (s && READ_METHODS.test(s)) return;
}
if (settings.ghostOnce) settings.ghostOnce = false;
} catch {}
return origPost.call(this, msg, ...rest);
};
Worker.prototype.__rvWrapped = true;
}
const css = .rv-hidden { display: none !important; } .rv-chip { display: inline-block; margin-left: 6px; padding: 2px 8px; border: none; border-radius: 9px; background: rgba(255,69,58,.18); color: #ff6961; font-size: 11px; font-weight: 600; cursor: pointer; touch-action: manipulation; } .rv-fab { position: fixed; z-index: 2147483646; width: 58px; height: 58px; border-radius: 50%; border: 2px solid #ff453a; background: radial-gradient(circle at 35% 30%, #3a3a3c, #1c1c1e); color: #ff6961; font-size: 11px; font-weight: 800; letter-spacing: .5px; box-shadow: 0 3px 14px rgba(255,69,58,.35); cursor: pointer; touch-action: none; user-select: none; -webkit-user-select: none; } .rv-panel { position: fixed; z-index: 2147483647; width: min(340px, calc(100vw - 24px)); max-height: 70vh; overflow-y: auto; background: #1c1c1e; color: #f2f2f7; border: 1px solid #38383a; border-radius: 16px; padding: 12px; box-shadow: 0 8px 28px rgba(0,0,0,.55); font-family: system-ui, sans-serif; font-size: 13px; touch-action: pan-y; } .rv-head { display: flex; align-items: center; justify-content: space-between; margin-bottom: 8px; cursor: grab; touch-action: none; } .rv-title { font-weight: 800; color: #ff6961; letter-spacing: 1px; font-size: 14px; } .rv-x { border: none; background: #3a3a3c; color: #fff; border-radius: 8px; padding: 6px 12px; cursor: pointer; font-size: 14px; } .rv-tabs { display: flex; gap: 4px; margin-bottom: 10px; flex-wrap: wrap; } .rv-tabs button { flex: 1 1 18%; min-width: 54px; border: 1px solid #48484a; background: #2c2c2e; color: #8e8e93; border-radius: 9px; padding: 7px 2px; font-size: 11px; font-weight: 600; cursor: pointer; } .rv-tabs button.on { background: #ff453a; border-color: #ff453a; color: #fff; } .rv-sec { font-size: 11px; text-transform: uppercase; color: #8e8e93; margin: 12px 0 6px; } .rv-row { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 6px 0; border-bottom: 1px solid #2c2c2e; } .rv-row:last-child { border-bottom: none; } .rv-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; flex: 1; } .rv-btn { flex-shrink: 0; border: none; border-radius: 8px; padding: 7px 12px; font-size: 12px; font-weight: 600; cursor: pointer; } .rv-add { background: #ff453a; color: #fff; } .rv-back { background: #0a84ff; color: #fff; } .rv-stop { background: #3a3a3c; color: #ff6961; } .rv-empty { color: #8e8e93; padding: 8px 0; } .rv-note { font-size: 11px; color: #8e8e93; margin-top: 6px; line-height: 1.4; } .rv-toast { position: fixed; left: 50%; bottom: 150px; transform: translateX(-50%); z-index: 2147483647; background: #ff453a; color: #fff; padding: 9px 16px; border-radius: 11px; font: 600 13px system-ui; box-shadow: 0 4px 16px rgba(0,0,0,.4); max-width: 86vw; text-align: center; } .rv-input { width: 100%; box-sizing: border-box; background: #2c2c2e; color: #f2f2f7; border: 1px solid #48484a; border-radius: 9px; padding: 9px 11px; font-size: 14px; margin-bottom: 6px; } .rv-toggle { position: relative; width: 52px; height: 30px; flex-shrink: 0; cursor: pointer; } .rv-toggle input { display: none; } .rv-toggle .rv-sl { position: absolute; inset: 0; background: #3a3a3c; border-radius: 15px; transition: .2s; } .rv-toggle .rv-sl::before { content: ''; position: absolute; width: 24px; height: 24px; left: 3px; top: 3px; background: #fff; border-radius: 50%; transition: .2s; } .rv-toggle input:checked + .rv-sl { background: #30d158; } .rv-toggle input:checked + .rv-sl::before { transform: translateX(22px); } .rv-shockblur { filter: blur(18px) !important; } .rv-shocktag, .rv-lagtag, .rv-stickertag { display: inline-block; margin-top: 4px; padding: 5px 10px; border-radius: 9px; background: rgba(255,159,10,.2); color: #ff9f0a; font-size: 12px; font-weight: 600; cursor: pointer; border: none; } .rv-ghostplaque { margin: 4px 0; padding: 7px 10px; border-radius: 9px; border: 1px dashed #48484a; background: rgba(10,132,255,.08); color: #aeaeb2; font-size: 11px; } .rv-pulse { animation: rv-pulse-anim 1s infinite; } @keyframes rv-pulse-anim { 0%, 100% { box-shadow: 0 0 0 0 rgba(255,69,58,.65); } 50% { box-shadow: 0 0 0 10px rgba(255,69,58,0); } } .rv-adhidden, .is-sponsored, [data-sponsored] { display: none !important; } body.rv-energy * { backdrop-filter: none !important; -webkit-backdrop-filter: none !important; box-shadow: none !important; transition: none !important; animation-duration: .01s !important; };
function injectStyles() {
if (document.getElementById('rv-styles')) return;
const s = document.createElement('style');
s.id = 'rv-styles';
s.textContent = css;
(document.head || document.documentElement).appendChild(s);
}
function toast(msg, ms) {
if (!document.body) return;
document.querySelectorAll('.rv-toast').forEach((t) => t.remove());
const t = document.createElement('div');
t.className = 'rv-toast';
t.textContent = msg;
document.body.appendChild(t);
setTimeout(() => t.remove(), ms || 2500);
}
const TABS = ['Чаты', 'Ограничения', 'Призрак', 'Защита', 'Батарея'];
let activeTab = 0;
let panelOpen = false;
let fabEl = null;
let panelEl = null;
let stopBulkFlag = false;
function clampPos(x, y, w, h) {
return {
x: Math.max(4, Math.min(x, Math.max(4, window.innerWidth - w - 4))),
y: Math.max(4, Math.min(y, Math.max(4, window.innerHeight - h - 4)))
};
}
function makeDraggable(elNode, options) {
const { handle, allowButtonSelf, onTap, onMoveEnd, snapEdge } = options || {};
let sx = 0, sy = 0, ox = 0, oy = 0, dragging = false, moved = false, activeId = null;
elNode.addEventListener('pointerdown', (e) => {
if (handle && !e.target.closest(handle)) return;
if (!allowButtonSelf && e.target.closest('button, input, .rv-toggle, a')) return;
if (allowButtonSelf && e.target !== elNode && e.target.closest('button, input, a')) return;
activeId = e.pointerId;
dragging = true;
moved = false;
sx = e.clientX;
sy = e.clientY;
const r = elNode.getBoundingClientRect();
ox = r.left;
oy = r.top;
try { elNode.setPointerCapture(activeId); } catch {}
});
elNode.addEventListener('pointermove', (e) => {
if (!dragging || e.pointerId !== activeId) return;
const dx = e.clientX - sx;
const dy = e.clientY - sy;
if (!moved && Math.hypot(dx, dy) < 16) return;
moved = true;
const p = clampPos(ox + dx, oy + dy, elNode.offsetWidth, elNode.offsetHeight);
elNode.style.left = p.x + 'px';
elNode.style.top = p.y + 'px';
});
const end = (e) => {
if (!dragging || e.pointerId !== activeId) return;
dragging = false;
activeId = null;
if (!moved) {
if (onTap) onTap(e);
return;
}
let nextX = parseFloat(elNode.style.left) || 6;
const nextY = parseFloat(elNode.style.top) || 120;
if (snapEdge) {
nextX = (nextX + elNode.offsetWidth / 2) < window.innerWidth / 2
? 6
: Math.max(6, window.innerWidth - elNode.offsetWidth - 6);
}
const p = clampPos(nextX, nextY, elNode.offsetWidth, elNode.offsetHeight);
elNode.style.left = p.x + 'px';
elNode.style.top = p.y + 'px';
if (onMoveEnd) onMoveEnd(p.x, p.y);
};
elNode.addEventListener('pointerup', end);
elNode.addEventListener('pointercancel', end);
}
function updateBadge() {
if (fabEl) fabEl.textContent = 'RV ' + Object.keys(blocked).length;
}
function el(tag, cls, text) {
const e = document.createElement(tag);
if (cls) e.className = cls;
if (text != null) e.textContent = text;
return e;
}
function toggleRow(label, checked, onChange, note) {
const wrap = el('div');
const row = el('div', 'rv-row');
row.appendChild(el('span', 'rv-name', label));
const t = el('label', 'rv-toggle');
const inp = document.createElement('input');
inp.type = 'checkbox';
inp.checked = !!checked;
inp.addEventListener('change', () => onChange(inp.checked));
t.append(inp, el('span', 'rv-sl'));
row.appendChild(t);
wrap.appendChild(row);
if (note) wrap.appendChild(el('div', 'rv-note', note));
return wrap;
}
function renderPanel() {
if (!panelOpen) {
if (panelEl) { panelEl.remove(); panelEl = null; }
return;
}
if (!panelEl) {
panelEl = el('div', 'rv-panel');
panelEl.id = 'rv-panel';
const p = clampPos(window.innerWidth - 352, 72, 340, 360);
panelEl.style.left = p.x + 'px';
panelEl.style.top = p.y + 'px';
makeDraggable(panelEl, { handle: '.rv-head' });
document.body.appendChild(panelEl);
}
panelEl.innerHTML = '';
const head = el('div', 'rv-head');
head.appendChild(el('span', 'rv-title', 'RVANKA · ' + Object.keys(blocked).length));
const closeBtn = el('button', 'rv-x', '✕');
closeBtn.type = 'button';
closeBtn.addEventListener('click', () => { panelOpen = false; renderPanel(); });
head.appendChild(closeBtn);
panelEl.appendChild(head);
const tabs = el('div', 'rv-tabs');
TABS.forEach((name, i) => {
const b = el('button', i === activeTab ? 'on' : '', name);
b.type = 'button';
b.addEventListener('click', () => { activeTab = i; renderPanel(); });
tabs.appendChild(b);
});
panelEl.appendChild(tabs);
const body = el('div');
panelEl.appendChild(body);
[renderTabChats, renderTabLimits, renderTabGhost, renderTabGuard, renderTabEnergy]activeTab;
}
function jumpToFirstMessage() {
const pid = currentChatId();
if (!pid) { toast('Сначала открой группу или канал.'); return; }
const link = document.querySelector('.chat-info a[href*="t.me/"]');
const u = link ? usernameFromLink(link.getAttribute('href')) : null;
const rawId = String(pid).replace(/^-100/, '').replace(/^-/, '');
const targetUrl = u ? https://t.me{u}/1 : https://t.me{rawId}/1;
const a = document.createElement('a');
a.href = targetUrl;
a.style.display = 'none';
document.body.appendChild(a);
a.click();
a.remove();
toast('Переход к сообщению №1…');
}
async function deleteOwnMessagesInCurrentChat(statusEl) {
stopBulkFlag = false;
let deleted = 0;
for (let round = 0; round < 30 && !stopBulkFlag; round++) {
const own = [...document.querySelectorAll('.bubble.is-out')];
if (!own.length) break;
for (const b of own) {
if (stopBulkFlag) break;
b.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
await sleep(160);
const delItem = [...document.querySelectorAll('.btn-menu-item, .menu-item')]
.find((i) => /удалить|delete/i.test(i.textContent || ''));
if (!delItem) continue;
delItem.click();
await sleep(220);
const popup = document.querySelector('.popup');
if (popup) {
const cb = popup.querySelector('input[type="checkbox"]');
if (cb && !cb.checked) cb.click();
const confirmBtn = [...popup.querySelectorAll('button')]
.find((btn) => /удалить|delete/i.test(btn.textContent || ''));
if (confirmBtn) { confirmBtn.click(); deleted++; }
}
if (statusEl) statusEl.textContent = Удалено: ${deleted};
await sleep(350);
}
}
toast(stopBulkFlag ? Остановлено. Удалено: ${deleted} : Готово. Удалено: ${deleted});
}
function renderTabChats(body) {
body.appendChild(toggleRow('Замок случайной отправки', settings.sendLock, (v) => {
settings.sendLock = v;
saveSettings();
}, 'Спрашивает подтверждение перед отправкой стикера, голосового или звонка.'));
const jumpBtn = el('button', 'rv-btn rv-back', 'В начало (сообщение №1)');
jumpBtn.type = 'button';
jumpBtn.style.width = '100%';
jumpBtn.style.marginTop = '8px';
jumpBtn.addEventListener('click', jumpToFirstMessage);
body.appendChild(jumpBtn);
body.appendChild(el('div', 'rv-sec', 'Авторы в открытом чате'));
const map = new Map();
document.querySelectorAll('.bubble.is-in').forEach((b) => {
const id = getAuthorId(b);
if (id && !isBlockedId(id)) map.set(id, getAuthorName(b, id));
});
if (!map.size) {
body.appendChild(el('div', 'rv-empty', 'Открой чат с входящими сообщениями.'));
return;
}
[...map.entries()].forEach(([id, name]) => {
const row = el('div', 'rv-row');
row.appendChild(el('span', 'rv-name', ${name} (${id})));
const btn = el('button', 'rv-btn rv-add', 'Скрыть');
btn.type = 'button';
btn.addEventListener('click', () => {
blocked[id] = { name, username: null, added: Date.now() };
saveBlocked();
renderPanel();
scheduleSweep();
});
row.appendChild(btn);
body.appendChild(row);
});
}
function renderTabLimits(body) {
body.appendChild(toggleRow('Режим «краш» при клике на скрытого', settings.mode === 'crash', (v) => {
settings.mode = v ? 'crash' : 'hide';
saveSettings();
}));
body.appendChild(el('div', 'rv-sec', 'Добавить по @username'));
const inp = el('input', 'rv-input');
inp.placeholder = '@username';
const addU = el('button', 'rv-btn rv-add', 'Добавить в игнор');
addU.type = 'button';
addU.style.width = '100%';
addU.addEventListener('click', () => {
const u = normUser(inp.value);
if (!/^[a-z0-9_]{3,}$/i.test(u)) { toast('Неверный @username'); return; }
if (getEntryByUsername(u)) { toast('Уже в списке'); return; }
blocked['u_' + u] = { name: '@' + u, username: u, added: Date.now() };
inp.value = '';
saveBlocked();
renderPanel();
scheduleSweep();
});
body.append(inp, addU);
body.appendChild(el('div', 'rv-sec', 'Чистка своих сообщений'));
const status = el('div', 'rv-note', '');
let armed = false;
const delChatBtn = el('button', 'rv-btn rv-add', Удалить мои в «${currentChatTitle()}»);
delChatBtn.type = 'button';
delChatBtn.style.width = '100%';
delChatBtn.addEventListener('click', () => {
if (!armed) {
armed = true;
delChatBtn.classList.add('rv-pulse');
delChatBtn.textContent = 'Нажми ещё раз для старта';
setTimeout(() => {
armed = false;
delChatBtn.classList.remove('rv-pulse');
delChatBtn.textContent = Удалить мои в «${currentChatTitle()}»;
}, 4000);
return;
}
armed = false;
delChatBtn.classList.remove('rv-pulse');
deleteOwnMessagesInCurrentChat(status);
});
const stopBtn = el('button', 'rv-btn rv-stop', 'Стоп');
stopBtn.type = 'button';
stopBtn.style.width = '100%';
stopBtn.style.marginTop = '6px';
stopBtn.addEventListener('click', () => { stopBulkFlag = true; });
body.append(delChatBtn, stopBtn, status);
body.appendChild(el('div', 'rv-note', 'Команда /mute в ответе (Reply) на сообщение скрывает автора и пробует удалить сообщение у всех (если позволяет Telegram).'));
body.appendChild(el('div', 'rv-sec', 'Список скрытых'));
const entries = Object.entries(blocked);
if (!entries.length) {
body.appendChild(el('div', 'rv-empty', 'Список пуст.'));
} else {
entries.forEach(([id, rec]) => {
const row = el('div', 'rv-row');
row.appendChild(el('span', 'rv-name', ${rec.name}${rec.username ? ' @' + rec.username : ''} (${id})));
const back = el('button', 'rv-btn rv-back', 'Вернуть');
back.type = 'button';
back.addEventListener('click', () => {
delete blocked[id];
saveBlocked();
renderPanel();
scheduleSweep();
});
row.appendChild(back);
body.appendChild(row);
});
}
}
function renderTabGhost(body) {
body.appendChild(toggleRow('Невидимка (без двух галочек)', settings.ghost, (v) => {
settings.ghost = v;
saveSettings();
}, 'Блокирует readHistory. Ответ, реакция или голос в опросе всё равно отметят чат прочитанным на сервере.'));
const markBtn = el('button', 'rv-btn rv-back', 'Отметить прочитанным вручную');
markBtn.type = 'button';
markBtn.style.width = '100%';
markBtn.style.marginTop = '6px';
markBtn.addEventListener('click', () => {
settings.ghostOnce = true;
toast('Следующее чтение чата будет отправлено.');
});
body.appendChild(markBtn);
body.appendChild(toggleRow('Антиудаление и история правок', settings.antiDelete, (v) => {
settings.antiDelete = v;
saveSettings();
}, В кэше сообщений: ${Object.keys(msgCache).length}));
const clearBtn = el('button', 'rv-btn rv-stop', 'Очистить кэш антиудаления');
clearBtn.type = 'button';
clearBtn.style.width = '100%';
clearBtn.style.marginTop = '6px';
clearBtn.addEventListener('click', () => {
idbClear();
renderPanel();
toast('Кэш очищен.');
});
body.appendChild(clearBtn);
}
function renderTabGuard(body) {
body.appendChild(toggleRow('Анти-шок фильтр медиа (блюр)', settings.antiShock, (v) => {
settings.antiShock = v;
saveSettings();
scheduleSweep();
}));
body.appendChild(toggleRow('Антилаг (Zalgo / bidi-символы)', settings.antilag, (v) => {
settings.antilag = v;
saveSettings();
scheduleSweep();
}));
body.appendChild(toggleRow('Антикраш-стикеры', settings.antiCrashStickers, (v) => {
settings.antiCrashStickers = v;
saveSettings();
scheduleSweep();
}));
body.appendChild(toggleRow('Вырезать все входящие ссылки', settings.antiscam, (v) => {
settings.antiscam = v;
saveSettings();
scheduleSweep();
}, 'Заменяет входящие URL на невидимый символ \u200B.'));
body.appendChild(toggleRow('Анти-подмена ссылок', settings.antiSpoof, (v) => {
settings.antiSpoof = v;
saveSettings();
}));
body.appendChild(toggleRow('Антиреклама Telegram', settings.antiAds, (v) => {
settings.antiAds = v;
saveSettings();
scheduleSweep();
}));
}
function renderTabEnergy(body) {
body.appendChild(toggleRow('Режим энергосбережения', settings.energy, (v) => {
settings.energy = v;
saveSettings();
applyEnergyClass();
}, 'Отключает blur, тени, плавные переходы и автовоспроизведение видео.'));
body.appendChild(toggleRow('Макс. экономия (без анализа canvas)', settings.energyMax, (v) => {
settings.energyMax = v;
saveSettings();
}));
}
function applyEnergyClass() {
if (!document.body) return;
document.body.classList.toggle('rv-energy', !!settings.energy);
}
function antilagProcess(b) {
const msg = b.querySelector('.message');
if (!msg || msg.dataset.rvLagDone) return;
const text = msg.textContent || '';
const marks = (text.match(/[\u0300-\u036f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g) || []).length;
if (marks > 35) {
msg.dataset.rvLagDone = '1';
msg.textContent = '';
const btn = el('button', 'rv-lagtag', 'Скрыт лаг-текст (показать без символов)');
btn.type = 'button';
btn.addEventListener('click', () => {
msg.textContent = text.replace(/[\u0300-\u036f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g, '');
});
msg.appendChild(btn);
}
}
function antiscamProcess(b) {
if (!b.classList.contains('is-in')) return;
b.querySelectorAll('a[href]').forEach((a) => {
if (a.dataset.rvScamDone) return;
a.dataset.rvScamDone = '1';
a.dataset.rvRealHref = a.getAttribute('href') || '';
a.removeAttribute('href');
a.textContent = '\u200B';
});
}
function antiShockProcess(b) {
if (!settings.antiShock || !b.classList.contains('is-in')) return;
b.querySelectorAll('img, video').forEach((media) => {
if (media.dataset.rvShockDone) return;
media.dataset.rvShockDone = '1';
media.classList.add('rv-shockblur');
const btn = el('button', 'rv-shocktag', 'Показать медиа');
btn.type = 'button';
btn.addEventListener('click', (e) => {
e.stopPropagation();
media.classList.remove('rv-shockblur');
btn.remove();
});
media.parentElement?.appendChild(btn);
});
}
let visibleStickers = 0;
function stickerGuardProcess(b) {
if (!settings.antiCrashStickers) return;
b.querySelectorAll('.media-sticker-wrapper, .sticker').forEach((st) => {
if (st.dataset.rvStickerDone) return;
st.dataset.rvStickerDone = '1';
visibleStickers++;
if (visibleStickers > settings.maxStickers) {
st.classList.add('rv-hidden');
const tag = el('button', 'rv-stickertag', 'Стикер скрыт (антикраш)');
tag.type = 'button';
tag.addEventListener('click', () => {
st.classList.remove('rv-hidden');
tag.remove();
});
st.parentElement?.appendChild(tag);
}
});
}
function antiDeleteScan(b) {
if (!b.classList.contains('is-in')) return;
const cid = currentChatId() || '0';
const mid = bubbleMid(b);
if (!mid) return;
const key = ${cid}:${mid};
const txt = (b.querySelector('.message')?.textContent || '').trim();
if (!txt) return;
const prev = msgCache[key];
if (prev && prev.text && prev.text !== txt && !b.querySelector('.rv-ghostplaque')) {
const plaque = el('div', 'rv-ghostplaque', Изменено · Было: ${prev.text.slice(0, 180)});
b.appendChild(plaque);
}
if (!prev || prev.text !== txt) {
const rec = { k: key, text: txt, t: Date.now() };
cachePut(key, rec);
idbPut(rec);
}
}
function processBubble(b) {
if (!(b instanceof Element)) return;
const id = getAuthorId(b);
if (id && isBlockedId(id)) {
b.classList.add('rv-hidden');
return;
}
const reply = b.querySelector('.reply');
if (reply) {
const rp = reply.getAttribute('data-peer-id') ||
reply.querySelector('[data-peer-id]')?.getAttribute('data-peer-id');
if (isBlockedId(rp)) reply.classList.add('rv-hidden');
}
if (!b.classList.contains('is-out') && id && !isBlockedId(id) && !b.querySelector('.rv-chip')) {
const name = b.querySelector('.name');
if (name) {
const chip = el('button', 'rv-chip', 'В игнор');
chip.type = 'button';
chip.addEventListener('click', (e) => {
e.preventDefault();
e.stopPropagation();
blocked[id] = { name: getAuthorName(b, id), username: null, added: Date.now() };
saveBlocked();
renderPanel();
scheduleSweep();
toast('Пользователь в игноре.');
});
name.appendChild(chip);
}
}
if (settings.antilag) antilagProcess(b);
if (settings.antiscam) antiscamProcess(b);
if (settings.antiShock) antiShockProcess(b);
if (settings.antiCrashStickers || settings.energy) stickerGuardProcess(b);
if (settings.antiDelete) antiDeleteScan(b);
}
let sweepTimer = 0;
function scheduleSweep() {
if (sweepTimer || document.hidden) return;
sweepTimer = setTimeout(() => {
sweepTimer = 0;
requestAnimationFrame(sweep);
}, 120);
}
function sweep() {
if (!document.body || document.hidden) return;
visibleStickers = 0;
document.querySelectorAll('.bubble').forEach(processBubble);
document.querySelectorAll('[data-peer-id]').forEach((node) => {
const id = node.getAttribute('data-peer-id');
if (!isBlockedId(id)) return;
const item = node.closest('.chatlist-chat, .search-super-item, .row, li');
if (item) item.classList.add('rv-hidden');
});
applyEnergyClass();
}
document.addEventListener('click', (e) => {
if (e.target.closest?.('#rv-fab, #rv-panel, .rv-toast')) return;
if (settings.sendLock && e.target.closest?.('.btn-record, .btn-send.record, .call-btn')) {
if (!window.confirm('RVANKA: подтвердить действие (голос/звонок)?')) {
e.preventDefault();
e.stopPropagation();
return;
}
}
const a = e.target.closest?.('a[href]');
if (a && settings.antiSpoof && !settings.antiscam) {
const href = a.getAttribute('href') || '';
const txt = (a.textContent || '').trim();
if (/^https?:///i.test(txt) && !href.startsWith(txt)) {
if (!window.confirm(RVANKA: текст ссылки отличается от адреса!\nРеальный адрес:\n${href})) {
e.preventDefault();
e.stopPropagation();
}
}
}
}, true);
document.addEventListener('keydown', (e) => {
if (e.key !== 'Enter' || e.shiftKey) return;
const input = e.target.closest?.('.input-message-input, [contenteditable="true"]');
if (!input) return;
if ((input.textContent || '').trim() === '/mute') {
e.preventDefault();
e.stopPropagation();
input.textContent = '';
toast('RVANKA: команда /mute перехвачена.');
scheduleSweep();
}
}, true);
document.addEventListener('visibilitychange', () => {
if (settings.energy && document.hidden) {
document.querySelectorAll('video').forEach((v) => { try { v.pause(); } catch {} });
} else if (!document.hidden) {
scheduleSweep();
}
});
function mountUI() {
if (fabEl || !document.body) return;
fabEl = el('button', 'rv-fab', 'RV');
fabEl.id = 'rv-fab';
fabEl.type = 'button';
const pos = lsGet(LS.fabpos, null);
const startPos = clampPos(
pos && isFinite(pos.x) ? pos.x : window.innerWidth - 72,
pos && isFinite(pos.y) ? pos.y : window.innerHeight - 180,
58,
58
);
fabEl.style.left = startPos.x + 'px';
fabEl.style.top = startPos.y + 'px';
makeDraggable(fabEl, {
allowButtonSelf: true,
snapEdge: true,
onTap: () => {
try {
panelOpen = !panelOpen;
renderPanel();
} catch (err) {
toast('Ошибка меню: ' + (err?.message || err), 4000);
}
},
onMoveEnd: (x, y) => lsSet(LS.fabpos, { x, y })
});
document.body.appendChild(fabEl);
updateBadge();
}
function boot() {
if (!document.body) {
setTimeout(boot, 100);
return;
}
injectStyles();
idbOpen().then((db) => { idb = db; });
mountUI();
new MutationObserver(scheduleSweep).observe(document.body, { childList: true, subtree: true });
scheduleSweep();
}
boot();
})();
