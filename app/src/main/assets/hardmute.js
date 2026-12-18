(function () {
  'use strict';

  if (window.__hmLoaded) return;
  window.__hmLoaded = true;

  const STORAGE_KEY = 'tg_hard_muted_v2';
  let mutedMap = {};
  try {
    mutedMap = JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}') || {};
  } catch {
    mutedMap = {};
  }

  let rafScheduled = false;
  let panelOpen = false;

  function save() {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(mutedMap));
    updateBadge();
  }

  function injectStyles() {
    if (document.getElementById('hm-styles')) return;
    const style = document.createElement('style');
    style.id = 'hm-styles';
    style.textContent = `
      .hm-hidden {
        display: none !important;
      }
      .hm-msg-btn {
        position: absolute;
        top: 2px;
        right: 2px;
        z-index: 25;
        width: 24px;
        height: 24px;
        border: none;
        border-radius: 50%;
        background: rgba(0, 0, 0, 0.48);
        color: #fff;
        font-size: 14px;
        line-height: 24px;
        text-align: center;
        padding: 0;
        cursor: pointer;
        touch-action: manipulation;
      }
      .hm-fab {
        position: fixed;
        right: 12px;
        bottom: 76px;
        z-index: 9998;
        height: 36px;
        min-width: 36px;
        padding: 0 10px;
        border: none;
        border-radius: 18px;
        background: #222;
        color: #fff;
        font-size: 12px;
        font-weight: 600;
        box-shadow: 0 2px 10px rgba(0, 0, 0, 0.35);
        cursor: pointer;
      }
      .hm-panel {
        position: fixed;
        right: 12px;
        bottom: 120px;
        z-index: 9999;
        width: min(310px, calc(100vw - 24px));
        max-height: 55vh;
        overflow-y: auto;
        background: #1c1c1e;
        color: #f2f2f7;
        border: 1px solid #38383a;
        border-radius: 12px;
        padding: 12px;
        box-shadow: 0 6px 24px rgba(0, 0, 0, 0.5);
        font-family: system-ui, -apple-system, sans-serif;
        font-size: 13px;
      }
      .hm-row {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        padding: 6px 0;
        border-bottom: 1px solid #2c2c2e;
      }
      .hm-row:last-child {
        border-bottom: none;
      }
      .hm-name {
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }
      .hm-restore {
        flex-shrink: 0;
        border: none;
        border-radius: 6px;
        background: #0a84ff;
        color: #fff;
        padding: 4px 8px;
        font-size: 12px;
        cursor: pointer;
      }
    `;
    document.head.appendChild(style);
  }

  function getPeerId(el) {
    if (!el) return null;
    const raw =
      el.getAttribute('data-peer-id') ||
      el.getAttribute('data-mid-peer-id') ||
      el.dataset?.peerId;
    if (!raw) return null;
    const id = String(raw).trim();
    if (!/^\d+$/.test(id)) return null;
    return id;
  }

  function getSenderLabel(bubble, peerId) {
    const titleEl = bubble.querySelector('.peer-title, .name');
    const text = titleEl ? titleEl.textContent.trim() : '';
    return text || `ID ${peerId}`;
  }

  function addMuteButton(bubble, peerId) {
    if (bubble.classList.contains('is-out')) return;
    if (bubble.querySelector('.hm-msg-btn')) return;

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'hm-msg-btn';
    btn.textContent = '×';
    btn.setAttribute('aria-label', 'Скрыть автора навсегда');

    btn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      const label = getSenderLabel(bubble, peerId);
      if (!window.confirm(`Скрыть «${label}» (ID: ${peerId}) навсегда?`)) return;
      mutedMap[peerId] = label;
      save();
      renderPanel();
      scheduleSweep();
    });

    bubble.style.position = 'relative';
    bubble.appendChild(btn);
  }

  function sweep() {
    rafScheduled = false;

    document.querySelectorAll('.bubble').forEach((bubble) => {
      const peerId = getPeerId(bubble);
      if (!peerId) return;

      if (mutedMap[peerId]) {
        bubble.classList.add('hm-hidden');
        return;
      }

      bubble.classList.remove('hm-hidden');
      addMuteButton(bubble, peerId);

      const reply = bubble.querySelector('.reply[data-peer-id]');
      if (reply) {
        const replyPeer = getPeerId(reply);
        reply.classList.toggle('hm-hidden', Boolean(replyPeer && mutedMap[replyPeer]));
      }
    });

    document.querySelectorAll('[data-peer-id]:not(.bubble):not(.reply)').forEach((node) => {
      const peerId = getPeerId(node);
      if (!peerId) return;
      const item = node.closest('.chatlist-chat, .search-super-item, .row') || node;
      if (mutedMap[peerId]) {
        item.classList.add('hm-hidden');
      } else if (item.classList.contains('hm-hidden')) {
        item.classList.remove('hm-hidden');
      }
    });
  }

  function scheduleSweep() {
    if (rafScheduled) return;
    rafScheduled = true;
    requestAnimationFrame(sweep);
  }

  function updateBadge() {
    const fab = document.getElementById('hm-fab');
    if (!fab) return;
    const count = Object.keys(mutedMap).length;
    fab.textContent = count > 0 ? `Скрыто: ${count}` : 'Фильтр';
  }

  function renderPanel() {
    const existing = document.getElementById('hm-panel');
    if (!panelOpen) {
      if (existing) existing.remove();
      return;
    }

    const panel = existing || document.createElement('div');
    panel.id = 'hm-panel';
    panel.className = 'hm-panel';
    panel.innerHTML = '';

    const entries = Object.entries(mutedMap);
    if (entries.length === 0) {
      const empty = document.createElement('div');
      empty.textContent = 'Список пуст. Нажми × на любом чужом сообщении.';
      panel.appendChild(empty);
    } else {
      entries.forEach(([id, label]) => {
        const row = document.createElement('div');
        row.className = 'hm-row';

        const name = document.createElement('span');
        name.className = 'hm-name';
        name.textContent = `${label} (${id})`;

        const restore = document.createElement('button');
        restore.type = 'button';
        restore.className = 'hm-restore';
        restore.textContent = 'Вернуть';
        restore.addEventListener('click', () => {
          delete mutedMap[id];
          save();
          renderPanel();
          scheduleSweep();
        });

        row.appendChild(name);
        row.appendChild(restore);
        panel.appendChild(row);
      });
    }

    if (!existing) document.body.appendChild(panel);
  }

  function mountUI() {
    if (document.getElementById('hm-fab')) return;
    const fab = document.createElement('button');
    fab.id = 'hm-fab';
    fab.type = 'button';
    fab.className = 'hm-fab';
    fab.addEventListener('click', () => {
      panelOpen = !panelOpen;
      renderPanel();
    });
    document.body.appendChild(fab);
    updateBadge();
  }

  function boot() {
    if (!document.body || !document.head) {
      setTimeout(boot, 100);
      return;
    }
    injectStyles();
    mountUI();
    const observer = new MutationObserver(scheduleSweep);
    observer.observe(document.body, { childList: true, subtree: true });
    scheduleSweep();
  }

  boot();
})();
