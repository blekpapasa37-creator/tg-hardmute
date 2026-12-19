// ==UserScript==
// @name         RVANKA v2.0.4 — hardmute
// @namespace    local.rvanka
// @version      2.0.4
// @match        *://web.telegram.org/*
// @run-at       document-idle
// @grant        none
// ==/UserScript==

(function () {
  'use strict';

  if (window.__RVANKA_V2__) return;
  window.__RVANKA_V2__ = true;

  var LS = {
    blocked: 'rvanka_blocked_v2',
    settings: 'rvanka_settings_v2',
    cache: 'rvanka_msgcache_v2',
    fabpos: 'rvanka_fabpos_v2'
  };

  var DEFAULT_SETTINGS = {
    mode: 'hide',
    ghost: false,
    ghostOnce: false,
    antiDelete: true,
    antiShock: false,
    antilag: true,
    antiCrashStickers: true,
    maxStickers: 12,
    antiscam: false,
    antiSpoof: true,
    antiAds: true,
    energy: false,
    energyMax: false,
    sendLock: false
  };

  function lsGet(key, fallback) {
    try {
      var raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch (e) {
      return fallback;
    }
  }

  function lsSet(key, val) {
    try {
      localStorage.setItem(key, JSON.stringify(val));
    } catch (e) {}
  }

  var blocked = lsGet(LS.blocked, {});
  if (!blocked || typeof blocked !== 'object') blocked = {};
  var settings = Object.assign({}, DEFAULT_SETTINGS, lsGet(LS.settings, {}));
  var msgCache = lsGet(LS.cache, {});
  if (!msgCache || typeof msgCache !== 'object') msgCache = {};

  function saveBlocked() {
    lsSet(LS.blocked, blocked);
    updateBadge();
  }

  function saveSettings() {
    lsSet(LS.settings, settings);
  }

  function isUserId(id) {
    return /^[1-9]\d{2,}$/.test(String(id == null ? '' : id).trim());
  }

  function normUser(u) {
    return String(u || '').replace(/^@+/, '').trim().toLowerCase();
  }

  function isBlockedId(id) {
    return isUserId(id) && Boolean(blocked[String(id).trim()]);
  }

  function findByUsername(u) {
    var target = normUser(u);
    if (!target) return null;
    var keys = Object.keys(blocked);
    for (var i = 0; i < keys.length; i++) {
      var k = keys[i];
      if (blocked[k] && normUser(blocked[k].username) === target) return k;
    }
    return null;
  }

  function getAuthorId(bubble) {
    if (!bubble) return null;
    var candidates = [
      bubble.getAttribute('data-from-id'),
      bubble.querySelector('.name [data-peer-id]') && bubble.querySelector('.name [data-peer-id]').getAttribute('data-peer-id'),
      bubble.querySelector('.peer-title[data-peer-id]') && bubble.querySelector('.peer-title[data-peer-id]').getAttribute('data-peer-id'),
      bubble.querySelector('.avatar[data-peer-id]') && bubble.querySelector('.avatar[data-peer-id]').getAttribute('data-peer-id')
    ];
    for (var i = 0; i < candidates.length; i++) {
      if (isUserId(candidates[i])) return String(candidates[i]).trim();
    }
    return null;
  }

  function getAuthorName(bubble, id) {
    var node = bubble.querySelector('.name .peer-title, .peer-title');
    var txt = node ? node.textContent.trim() : '';
    return txt || ('ID ' + id);
  }

  function currentChatId() {
    var info = document.querySelector('.chat-info');
    if (!info) return null;
    var p = info.getAttribute('data-peer-id');
    if (p) return p;
    var inner = info.querySelector('[data-peer-id]');
    return inner ? inner.getAttribute('data-peer-id') : null;
  }

  function currentChatTitle() {
    var t = document.querySelector('.chat-info .peer-title');
    return t ? t.textContent.trim() : 'чат';
  }

  // ---- Ghost mode: перехват postMessage в Worker ----
  if (typeof Worker !== 'undefined' && Worker.prototype && Worker.prototype.postMessage && !Worker.prototype.__rvWrapped) {
    var origPost = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function (msg) {
      try {
        var s = typeof msg === 'string' ? msg : JSON.stringify(msg);
        var isRead = s && /readHistory|readMessageContents/i.test(s);
        if (settings.ghost && !settings.ghostOnce && isRead) return;
        if (settings.ghostOnce && isRead) settings.ghostOnce = false;
      } catch (e) {}
      return origPost.apply(this, arguments);
    };
    Worker.prototype.__rvWrapped = true;
  }

  function injectStyles() {
    if (document.getElementById('rv-styles')) return;
    var s = document.createElement('style');
    s.id = 'rv-styles';
    s.textContent = [
      '.rv-hidden,.rv-adhidden{display:none!important}',
      'body.rv-antiads .is-sponsored,body.rv-antiads [data-sponsored]{display:none!important}',
      '.rv-chip{display:inline-block;margin-left:6px;padding:2px 8px;border:0;border-radius:9px;background:rgba(255,69,58,.2);color:#ff6961;font-size:11px;font-weight:600;cursor:pointer}',
      '#rv-fab{position:fixed;z-index:2147483646;width:56px;height:56px;border-radius:50%;border:2px solid #ff453a;background:#1c1c1e;color:#ff6961;font:800 11px system-ui,sans-serif;box-shadow:0 3px 14px rgba(255,69,58,.4);cursor:pointer;touch-action:none;user-select:none;-webkit-user-select:none}',
      '#rv-panel{position:fixed;z-index:2147483647;width:min(336px,calc(100vw - 20px));max-height:68vh;overflow-y:auto;background:#1c1c1e;color:#f2f2f7;border:1px solid #38383a;border-radius:16px;padding:12px;box-shadow:0 8px 28px rgba(0,0,0,.6);font:13px system-ui,sans-serif}',
      '.rv-head{display:flex;align-items:center;justify-content:space-between;margin-bottom:8px;touch-action:none}',
      '.rv-title{font-weight:800;color:#ff6961;letter-spacing:.8px}',
      '.rv-x{border:0;background:#3a3a3c;color:#fff;border-radius:8px;padding:6px 12px;font-size:14px;cursor:pointer}',
      '.rv-tabs{display:flex;gap:4px;margin-bottom:10px;flex-wrap:wrap}',
      '.rv-tabs button{flex:1 1 18%;min-width:52px;border:1px solid #48484a;background:#2c2c2e;color:#aeaeb2;border-radius:9px;padding:7px 2px;font-size:11px;font-weight:600;cursor:pointer}',
      '.rv-tabs button.on{background:#ff453a;border-color:#ff453a;color:#fff}',
      '.rv-sec{font-size:11px;text-transform:uppercase;color:#8e8e93;margin:12px 0 6px}',
      '.rv-row{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:6px 0;border-bottom:1px solid #2c2c2e}',
      '.rv-name{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;flex:1}',
      '.rv-btn{border:0;border-radius:8px;padding:7px 11px;font-size:12px;font-weight:600;cursor:pointer}',
      '.rv-add{background:#ff453a;color:#fff}',
      '.rv-back{background:#0a84ff;color:#fff}',
      '.rv-stop{background:#3a3a3c;color:#ff6961}',
      '.rv-note{font-size:11px;color:#8e8e93;margin:4px 0 6px;line-height:1.35}',
      '.rv-input{width:100%;box-sizing:border-box;background:#2c2c2e;color:#f2f2f7;border:1px solid #48484a;border-radius:9px;padding:8px 10px;font-size:14px;margin-bottom:6px}',
      '.rv-toast{position:fixed;left:50%;bottom:140px;transform:translateX(-50%);z-index:2147483647;background:#ff453a;color:#fff;padding:8px 14px;border-radius:10px;font:600 13px system-ui,sans-serif;max-width:86vw;text-align:center}',
      '.rv-shockblur{filter:blur(18px)!important}',
      '.rv-tag{display:inline-block;margin-top:4px;padding:5px 9px;border-radius:8px;background:rgba(255,159,10,.22);color:#ff9f0a;font-size:12px;font-weight:600;border:0;cursor:pointer}',
      '.rv-plaque{margin:4px 0;padding:6px 9px;border-radius:8px;border:1px dashed #48484a;color:#aeaeb2;font-size:11px}',
      'body.rv-energy *{backdrop-filter:none!important;-webkit-backdrop-filter:none!important;box-shadow:none!important;transition:none!important}'
    ].join('');
    (document.head || document.documentElement).appendChild(s);
  }

  function toast(msg) {
    if (!document.body) return;
    var old = document.querySelectorAll('.rv-toast');
    for (var i = 0; i < old.length; i++) old[i].remove();
    var t = document.createElement('div');
    t.className = 'rv-toast';
    t.textContent = msg;
    document.body.appendChild(t);
    setTimeout(function () { t.remove(); }, 2500);
  }

  var TABS = ['Чаты', 'Ограничения', 'Призрак', 'Защита', 'Батарея'];
  var activeTab = 0;
  var panelOpen = false;
  var fabEl = null;
  var panelEl = null;
  var stopBulk = false;

  function clamp(x, y, w, h) {
    var maxX = Math.max(4, window.innerWidth - w - 4);
    var maxY = Math.max(4, window.innerHeight - h - 4);
    return {
      x: Math.max(4, Math.min(x, maxX)),
      y: Math.max(4, Math.min(y, maxY))
    };
  }

  function updateBadge() {
    if (fabEl) fabEl.textContent = 'RV ' + Object.keys(blocked).length;
  }

  function el(tag, cls, text) {
    var node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text !== undefined && text !== null) node.textContent = text;
    return node;
  }

  function addToggle(parent, label, checked, onChange, note) {
    var row = el('div', 'rv-row');
    row.appendChild(el('span', 'rv-name', label));
    var inp = document.createElement('input');
    inp.type = 'checkbox';
    inp.checked = Boolean(checked);
    inp.style.width = '22px';
    inp.style.height = '22px';
    inp.addEventListener('change', function () {
      onChange(inp.checked);
    });
    row.appendChild(inp);
    parent.appendChild(row);
    if (note) parent.appendChild(el('div', 'rv-note', note));
  }

  function sleep(ms) {
    return new Promise(function (resolve) { setTimeout(resolve, ms); });
  }

  async function deleteOwnInCurrentChat(statusNode) {
    stopBulk = false;
    var count = 0;
    for (var round = 0; round < 25 && !stopBulk; round++) {
      var list = document.querySelectorAll('.bubble.is-out');
      if (!list.length) break;
      for (var i = 0; i < list.length && !stopBulk; i++) {
        list[i].dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
        await sleep(160);
        var items = document.querySelectorAll('.btn-menu-item, .menu-item');
        var delItem = null;
        for (var j = 0; j < items.length; j++) {
          if (/удалить|delete/i.test(items[j].textContent || '')) {
            delItem = items[j];
            break;
          }
        }
        if (!delItem) continue;
        delItem.click();
        await sleep(220);
        var popup = document.querySelector('.popup');
        if (popup) {
          var cb = popup.querySelector('input[type="checkbox"]');
          if (cb && !cb.checked) cb.click();
          var btns = popup.querySelectorAll('button');
          for (var k = 0; k < btns.length; k++) {
            if (/удалить|delete/i.test(btns[k].textContent || '')) {
              btns[k].click();
              count++;
              break;
            }
          }
        }
        if (statusNode) statusNode.textContent = 'Удалено: ' + count;
        await sleep(320);
      }
    }
    toast(stopBulk ? 'Остановлено. Удалено: ' + count : 'Готово. Удалено: ' + count);
  }

  function renderChats(body) {
    addToggle(body, 'Замок случайной отправки', settings.sendLock, function (v) {
      settings.sendLock = v;
      saveSettings();
    }, 'Подтверждение перед голосовым или звонком.');

    var jump = el('button', 'rv-btn rv-back', 'В начало (сообщение №1)');
    jump.type = 'button';
    jump.style.width = '100%';
    jump.style.marginTop = '6px';
    jump.addEventListener('click', function () {
      var pid = currentChatId();
      if (!pid) { toast('Открой группу или канал'); return; }
      if (String(pid).charAt(0) !== '-') { toast('Работает только для групп/каналов'); return; }
      var raw = String(pid).replace(/^-100/, '').replace(/^-/, '');
      if (!/^\d+$/.test(raw)) { toast('Некорректный ID чата'); return; }
      var a = document.createElement('a');
      a.href = 'https://t.me/c/' + raw + '/1';
      a.style.display = 'none';
      document.body.appendChild(a);
      a.click();
      a.remove();
    });
    body.appendChild(jump);

    body.appendChild(el('div', 'rv-sec', 'Авторы в открытом чате'));

    var seen = {};
    var bubbles = document.querySelectorAll('.bubble.is-in');
    var found = 0;
    for (var i = 0; i < bubbles.length; i++) {
      var id = getAuthorId(bubbles[i]);
      if (!id || seen[id] || isBlockedId(id)) continue;
      seen[id] = true;
      found++;
      (function (uid, label) {
        var row = el('div', 'rv-row');
        row.appendChild(el('span', 'rv-name', label + ' (' + uid + ')'));
        var b = el('button', 'rv-btn rv-add', 'Скрыть');
        b.type = 'button';
        b.addEventListener('click', function () {
          blocked[uid] = { name: label, username: null, added: Date.now() };
          saveBlocked();
          renderPanel();
          scheduleSweep();
        });
        row.appendChild(b);
        body.appendChild(row);
      })(id, getAuthorName(bubbles[i], id));
    }
    if (!found) body.appendChild(el('div', 'rv-note', 'Открой чат с входящими сообщениями.'));
  }

  function renderLimits(body) {
    addToggle(body, 'Режим «краш» при клике', settings.mode === 'crash', function (v) {
      settings.mode = v ? 'crash' : 'hide';
      saveSettings();
    });

    body.appendChild(el('div', 'rv-sec', 'Добавить по @username'));
    var inp = el('input', 'rv-input');
    inp.placeholder = '@username';
    var addBtn = el('button', 'rv-btn rv-add', 'Добавить в игнор');
    addBtn.type = 'button';
    addBtn.style.width = '100%';
    addBtn.addEventListener('click', function () {
      var u = normUser(inp.value);
      if (!/^[a-z0-9_]{3,}$/i.test(u)) { toast('Неверный @username'); return; }
      if (findByUsername(u)) { toast('Уже в списке'); return; }
      blocked['u_' + u] = { name: '@' + u, username: u, added: Date.now() };
      inp.value = '';
      saveBlocked();
      renderPanel();
      scheduleSweep();
    });
    body.appendChild(inp);
    body.appendChild(addBtn);

    body.appendChild(el('div', 'rv-sec', 'Удалить свои сообщения'));
    var status = el('div', 'rv-note', '');
    var armed = false;
    var delBtn = el('button', 'rv-btn rv-add', 'Удалить мои в «' + currentChatTitle() + '»');
    delBtn.type = 'button';
    delBtn.style.width = '100%';
    delBtn.addEventListener('click', function () {
      if (!armed) {
        armed = true;
        delBtn.textContent = 'Нажми ещё раз для подтверждения';
        setTimeout(function () {
          armed = false;
          delBtn.textContent = 'Удалить мои в «' + currentChatTitle() + '»';
        }, 4000);
        return;
      }
      armed = false;
      deleteOwnInCurrentChat(status);
    });
    var stopBtn = el('button', 'rv-btn rv-stop', 'Стоп');
    stopBtn.type = 'button';
    stopBtn.style.width = '100%';
    stopBtn.style.marginTop = '6px';
    stopBtn.addEventListener('click', function () { stopBulk = true; });
    body.appendChild(delBtn);
    body.appendChild(stopBtn);
    body.appendChild(status);

    body.appendChild(el('div', 'rv-sec', 'Скрытые пользователи'));
    var keys = Object.keys(blocked);
    if (!keys.length) {
      body.appendChild(el('div', 'rv-note', 'Список пуст.'));
      return;
    }
    keys.forEach(function (id) {
      var rec = blocked[id];
      var row = el('div', 'rv-row');
      row.appendChild(el('span', 'rv-name', (rec.name || id) + ' (' + id + ')'));
      var back = el('button', 'rv-btn rv-back', 'Вернуть');
      back.type = 'button';
      back.addEventListener('click', function () {
        delete blocked[id];
        saveBlocked();
        renderPanel();
        scheduleSweep();
      });
      row.appendChild(back);
      body.appendChild(row);
    });
  }

  function renderGhost(body) {
    addToggle(body, 'Невидимка (без двух галочек)', settings.ghost, function (v) {
      settings.ghost = v;
      saveSettings();
    }, 'Блокирует readHistory. Ответ или реакция всё равно засчитают чтение.');

    var once = el('button', 'rv-btn rv-back', 'Отметить прочитанным вручную');
    once.type = 'button';
    once.style.width = '100%';
    once.style.marginTop = '6px';
    once.addEventListener('click', function () {
      settings.ghostOnce = true;
      toast('Следующее чтение будет отправлено');
    });
    body.appendChild(once);

    addToggle(body, 'Антиудаление и история правок', settings.antiDelete, function (v) {
      settings.antiDelete = v;
      saveSettings();
    }, 'Сохранено записей: ' + Object.keys(msgCache).length);

    var clr = el('button', 'rv-btn rv-stop', 'Очистить кэш сообщений');
    clr.type = 'button';
    clr.style.width = '100%';
    clr.style.marginTop = '6px';
    clr.addEventListener('click', function () {
      msgCache = {};
      lsSet(LS.cache, msgCache);
      renderPanel();
      toast('Кэш очищен');
    });
    body.appendChild(clr);
  }

  function renderGuard(body) {
    addToggle(body, 'Анти-шок фильтр медиа (блюр)', settings.antiShock, function (v) {
      settings.antiShock = v;
      saveSettings();
      scheduleSweep();
    });

    addToggle(body, 'Антилаг (Zalgo / bidi)', settings.antilag, function (v) {
      settings.antilag = v;
      saveSettings();
      scheduleSweep();
    });

    addToggle(body, 'Антикраш-стикеры', settings.antiCrashStickers, function (v) {
      settings.antiCrashStickers = v;
      saveSettings();
      scheduleSweep();
    });

    addToggle(body, 'Вырезать все входящие ссылки', settings.antiscam, function (v) {
      settings.antiscam = v;
      saveSettings();
      scheduleSweep();
    });

    addToggle(body, 'Анти-подмена ссылок', settings.antiSpoof, function (v) {
      settings.antiSpoof = v;
      saveSettings();
      scheduleSweep();
    });

    addToggle(body, 'Антиреклама Telegram', settings.antiAds, function (v) {
      settings.antiAds = v;
      saveSettings();
      applyEnergy();
    });
  }

  function renderEnergy(body) {
    addToggle(body, 'Режим энергосбережения', settings.energy, function (v) {
      settings.energy = v;
      saveSettings();
      applyEnergy();
    }, 'Отключает blur, тени и лишние переходы.');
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
      panelEl = el('div', '');
      panelEl.id = 'rv-panel';
      var p = clamp(window.innerWidth - 348, 64, 336, 320);
      panelEl.style.left = p.x + 'px';
      panelEl.style.top = p.y + 'px';
      document.body.appendChild(panelEl);
    }
    panelEl.innerHTML = '';

    var head = el('div', 'rv-head');
    head.appendChild(el('span', 'rv-title', 'RVANKA · ' + Object.keys(blocked).length));
    var x = el('button', 'rv-x', '✕');
    x.type = 'button';
    x.addEventListener('click', function () {
      panelOpen = false;
      renderPanel();
    });
    head.appendChild(x);
    panelEl.appendChild(head);

    var tabs = el('div', 'rv-tabs');
    for (var i = 0; i < TABS.length; i++) {
      (function (idx) {
        var b = el('button', idx === activeTab ? 'on' : '', TABS[idx]);
        b.type = 'button';
        b.addEventListener('click', function () {
          activeTab = idx;
          renderPanel();
        });
        tabs.appendChild(b);
      })(i);
    }
    panelEl.appendChild(tabs);

    var body = el('div');
    panelEl.appendChild(body);

    var renderers = [renderChats, renderLimits, renderGhost, renderGuard, renderEnergy];
    renderers[activeTab](body);
  }

  function applyEnergy() {
    if (!document.body) return;
    document.body.classList.toggle('rv-energy', Boolean(settings.energy));
    document.body.classList.toggle('rv-antiads', Boolean(settings.antiAds));
  }

  function isBlockedAuthor(bubble, id) {
    if (id && isBlockedId(id)) return true;
    var node = bubble.querySelector('.name .peer-title, .peer-title');
    var shown = normUser(node ? node.textContent : '');
    if (!shown) return false;
    var keys = Object.keys(blocked);
    for (var i = 0; i < keys.length; i++) {
      var k = keys[i];
      var rec = blocked[k];
      if (rec && rec.username && normUser(rec.username) === shown) return true;
    }
    return false;
  }

  function processBubble(b) {
    if (!b || b.nodeType !== 1) return;

    var id = getAuthorId(b);
    if (isBlockedAuthor(b, id)) {
      b.classList.add('rv-hidden');
      return;
    }

    if (settings.antilag) {
      var msg = b.querySelector('.message');
      if (msg && !msg.dataset.rvLag) {
        var t = msg.textContent || '';
        var m = t.match(/[\u0300-\u036f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g);
        if (m && m.length > 35) {
          msg.dataset.rvLag = '1';
          msg.textContent = '';
          var btn = el('button', 'rv-tag', 'Скрыт лаг-текст (показать)');
          btn.type = 'button';
          btn.addEventListener('click', function () {
            msg.textContent = t.replace(/[\u0300-\u036f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g, '');
          });
          msg.appendChild(btn);
        }
      }
    }

    if (settings.antiscam && b.classList.contains('is-in')) {
      var links = b.querySelectorAll('a[href]');
      for (var i = 0; i < links.length; i++) {
        links[i].removeAttribute('href');
        links[i].textContent = '\u200B';
      }
    }

    if (settings.antiSpoof && b.classList.contains('is-in')) {
      var al = b.querySelectorAll('a[href]');
      for (var ai = 0; ai < al.length; ai++) {
        try {
          var u = new URL(al[ai].href, location.href);
          var host = u.hostname.toLowerCase();
          if (!/(^|\.)(telegram\.org|telegram\.me|t\.me)$/.test(host)) {
            al[ai].removeAttribute('href');
            al[ai].title = 'Ссылка скрыта (анти-подмена)';
            al[ai].classList.add('rv-adhidden');
          }
        } catch (e) {}
      }
    }

    if (settings.antiShock && b.classList.contains('is-in')) {
      var media = b.querySelectorAll('img, video');
      for (var j = 0; j < media.length; j++) {
        (function (elMedia) {
          if (elMedia.dataset.rvShock === '1') return;
          elMedia.dataset.rvShock = '1';
          elMedia.classList.add('rv-shockblur');
          var show = el('button', 'rv-tag', 'Показать');
          show.type = 'button';
          show.addEventListener('click', function (ev) {
            ev.stopPropagation();
            elMedia.classList.remove('rv-shockblur');
            show.remove();
          });
          if (elMedia.parentElement) elMedia.parentElement.appendChild(show);
        })(media[j]);
      }
    }

    if (settings.antiDelete && b.classList.contains('is-in')) {
      var mid = b.getAttribute('data-mid');
      var txt = b.querySelector('.message') ? b.querySelector('.message').textContent.trim() : '';
      var chatKey = currentChatId();
      if (mid && txt && chatKey) {
        var key = chatKey + ':' + mid;
        var prev = msgCache[key];
        if (prev && prev !== txt && !b.querySelector('.rv-plaque')) {
          b.appendChild(el('div', 'rv-plaque', 'Было: ' + prev.slice(0, 160)));
        }
        msgCache[key] = txt;
        var keys = Object.keys(msgCache);
        if (keys.length > 3000) {
          keys.sort(function (a, c) { return msgCache[a].ts - msgCache[c].ts; });
          for (var z = 0; z < 500; z++) delete msgCache[keys[z]];
          lsSet(LS.cache, msgCache);
        }
      }
    }
  }

  function applyCrashStickers() {
    if (!settings.antiCrashStickers) return;
    var stickers = document.querySelectorAll('.bubble.is-sticker, .bubble .sticker');
    var limit = Math.max(1, Number(settings.maxStickers) || 12);
    if (stickers.length <= limit) return;
    for (var s = limit; s < stickers.length; s++) {
      var bubble = stickers[s].closest ? stickers[s].closest('.bubble') : stickers[s].parentElement;
      if (bubble) bubble.classList.add('rv-hidden');
    }
  }

  var sweepTimer = 0;
  function scheduleSweep() {
    if (sweepTimer || document.hidden) return;
    sweepTimer = setTimeout(function () {
      sweepTimer = 0;
      var bubbles = document.querySelectorAll('.bubble');
      for (var i = 0; i < bubbles.length; i++) processBubble(bubbles[i]);
      applyCrashStickers();
      applyEnergy();
      if (!settings.antiShock) {
        var blurred = document.querySelectorAll('.rv-shockblur');
        for (var k = 0; k < blurred.length; k++) blurred[k].classList.remove('rv-shockblur');
      }
    }, 150);
  }

  function bindFab(fab) {
    var sx = 0, sy = 0, ox = 0, oy = 0, dragging = false, moved = false, pid = null;
    fab.addEventListener('pointerdown', function (e) {
      pid = e.pointerId;
      dragging = true;
      moved = false;
      sx = e.clientX;
      sy = e.clientY;
      var r = fab.getBoundingClientRect();
      ox = r.left;
      oy = r.top;
      try { fab.setPointerCapture(pid); } catch (err) {}
    });
    fab.addEventListener('pointermove', function (e) {
      if (!dragging || e.pointerId !== pid) return;
      var dx = e.clientX - sx;
      var dy = e.clientY - sy;
      if (!moved && Math.hypot(dx, dy) < 16) return;
      moved = true;
      var p = clamp(ox + dx, oy + dy, fab.offsetWidth, fab.offsetHeight);
      fab.style.left = p.x + 'px';
      fab.style.top = p.y + 'px';
    });
    function done(e) {
      if (!dragging || e.pointerId !== pid) return;
      dragging = false;
      pid = null;
      if (!moved) {
        panelOpen = !panelOpen;
        renderPanel();
        return;
      }
      var x = parseFloat(fab.style.left) || 8;
      var y = parseFloat(fab.style.top) || 120;
      var snapped = (x + fab.offsetWidth / 2) < window.innerWidth / 2 ? 8 : Math.max(8, window.innerWidth - fab.offsetWidth - 8);
      var p = clamp(snapped, y, fab.offsetWidth, fab.offsetHeight);
      fab.style.left = p.x + 'px';
      fab.style.top = p.y + 'px';
      lsSet(LS.fabpos, p);
    }
    fab.addEventListener('pointerup', done);
    fab.addEventListener('pointercancel', done);
  }

  function boot() {
    if (!document.body) {
      setTimeout(boot, 120);
      return;
    }
    injectStyles();
    if (!document.getElementById('rv-fab')) {
      fabEl = el('button', '', 'RV');
      fabEl.id = 'rv-fab';
      fabEl.type = 'button';
      var saved = lsGet(LS.fabpos, null);
      var pos = clamp(
        saved && isFinite(saved.x) ? saved.x : window.innerWidth - 70,
        saved && isFinite(saved.y) ? saved.y : window.innerHeight - 180,
        56,
        56
      );
      fabEl.style.left = pos.x + 'px';
      fabEl.style.top = pos.y + 'px';
      bindFab(fabEl);
      document.body.appendChild(fabEl);
      updateBadge();
    }
    new MutationObserver(scheduleSweep).observe(document.body, { childList: true, subtree: true });
    scheduleSweep();
  }

  boot();
})();
