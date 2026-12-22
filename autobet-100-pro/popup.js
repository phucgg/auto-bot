/* AutoBet-100-Pro — popup.js */
(function () {
  'use strict';

  const FIELDS = ['tgToken', 'tgChatId', 'autoAlert', 'autoScan', 'scanInterval', 'homeName', 'awayName', 'sofaEventId', 'selectedSelector', 'slipItemSelector'];
  const DEFAULTS = {
    tgToken: '',
    tgChatId: '',
    autoAlert: true,
    autoScan: false,
    scanInterval: 5,
    homeName: '',
    awayName: '',
    sofaEventId: '',
    selectedSelector: '',
    slipItemSelector: ''
  };

  const $ = function (id) {
    return document.getElementById(id);
  };

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function setBusy(busy, text) {
    ['btnScan', 'btnPick', 'btnSendTg', 'btnTestTg'].forEach(function (id) {
      $(id).disabled = busy;
    });
    $('state').textContent = text || (busy ? 'Đang chạy...' : 'Sẵn sàng');
    $('state').classList.toggle('busy', busy);
  }

  async function activeTabId() {
    const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tabs.length) {
      throw new Error('Không tìm thấy tab đang mở.');
    }
    return tabs[0].id;
  }

  async function send(msg, busyText) {
    setBusy(true, busyText);
    try {
      const res = await chrome.runtime.sendMessage(msg);
      if (!res || !res.ok) {
        throw new Error((res && (res.error || (res.result && res.result.error))) || 'Thất bại');
      }
      return res;
    } finally {
      setBusy(false);
    }
  }

  /* ---------------- Settings ---------------- */
  async function loadSettings() {
    const r = await chrome.storage.local.get('ab_settings');
    const s = Object.assign({}, DEFAULTS, r.ab_settings || {});
    FIELDS.forEach(function (f) {
      const el = $(f);
      if (el.type === 'checkbox') {
        el.checked = !!s[f];
      } else {
        el.value = s[f];
      }
    });
  }

  async function saveSettings() {
    const s = {};
    FIELDS.forEach(function (f) {
      const el = $(f);
      if (el.type === 'checkbox') {
        s[f] = el.checked;
      } else if (el.type === 'number') {
        s[f] = Math.max(1, parseInt(el.value, 10) || 5);
      } else {
        s[f] = el.value.trim();
      }
    });
    await chrome.storage.local.set({ ab_settings: s });
  }

  /* ---------------- Render ---------------- */
  function renderResult(r) {
    const box = $('result');
    if (!r) {
      box.innerHTML = '<div class="muted">Chưa có kết quả. Mở trang Bet Builder của trận rồi bấm “Quét Ngay”.</div>';
      return;
    }
    if (!r.ok) {
      box.innerHTML = '<div class="error">' + esc(r.error) + '</div><div class="muted">' + new Date(r.at).toLocaleTimeString('vi-VN', { hour12: false }) + '</div>';
      return;
    }
    const m = r.match;
    let html = '<div><b>' + esc(m.home) + '</b> vs <b>' + esc(m.away) + '</b></div>';
    html += '<div class="muted">' + esc(m.competition || '') + (m.isCup ? ' · Cúp/giải khác' : '') +
      (m.kickoffTs ? ' · ' + new Date(m.kickoffTs * 1000).toLocaleString('vi-VN', { hour12: false }) : '') +
      ' · matchId ' + esc(r.matchId) + '</div>';
    html += '<div class="muted">Mẫu: ' + r.sampleSizes.map(function (s) { return esc(s.short) + ' (' + s.n + ')'; }).join(' · ') + '</div>';

    if (r.combo) {
      html += '<div class="total ok">✅ Xiên chốt — Tích gốc: <b>' + r.combo.product.toFixed(2) + '</b>' +
        (r.combo.correlated ? ' <span class="muted">(ước thực nhận ' + r.combo.estLow.toFixed(2) + '–' + r.combo.estHigh.toFixed(2) + ')</span>' : '') + '</div>';
      r.combo.legs.forEach(function (l, i) {
        html += '<div class="leg">' + (i + 1) + '. <b>' + esc(l.label) + '</b> — @' + l.odds.toFixed(2) + ' | ' + Math.round(l.rate * 100) + '%' +
          '<div class="ev">' + l.evidence.map(esc).join('<br>') + '</div></div>';
      });
      html += '<div class="ev">Tần suất cả tổ hợp: ' + r.combo.joint.map(esc).join(' · ') + '</div>';
    } else {
      html += '<div class="total warn">⚠️ Không có tổ hợp đạt khung 1.70–2.00</div>';
    }

    const others = r.qualified.filter(function (q) {
      return !r.combo || r.combo.legs.indexOf(q) === -1 && !r.combo.legs.some(function (l) {
        return l.mkt === q.mkt && l.side === q.side && l.line === q.line;
      });
    }).slice(0, 8);
    if (others.length) {
      html += '<div class="muted" style="margin-top:6px">Chân khác đạt ≥90% (' + r.qualified.length + '):</div>';
      others.forEach(function (l) {
        html += '<div class="ev">• ' + esc(l.label) + ' @' + l.odds.toFixed(2) + ' — ' + Math.round(l.rate * 100) + '%</div>';
      });
    }
    html += '<div class="ev" style="margin-top:6px">Loại: tần suất thấp ' + r.rejected.lowRate + ' · bẫy ' + r.rejected.trap +
      ' · thiếu dữ liệu ' + r.rejected.noData + ' · odds thấp ' + r.rejected.lowOdds +
      (r.unsupported.length ? ' · chưa hỗ trợ: ' + esc(r.unsupported.join(', ')) : '') + '</div>';
    if (r.trapLog && r.trapLog.length) {
      html += '<details class="sub-details"><summary>🚫 Chi tiết bẫy đã loại (' + r.trapLog.length + ')</summary><div class="ev">' +
        r.trapLog.slice(0, 15).map(esc).join('<br>') + '</div></details>';
    }
    if (r.notes && r.notes.length) {
      html += '<div class="ev" style="margin-top:4px">' + r.notes.map(function (n) { return 'ℹ️ ' + esc(n); }).join('<br>') + '</div>';
    }
    box.innerHTML = html;
  }

  function renderLogs(logs) {
    const box = $('logs');
    box.innerHTML = (logs || []).slice(-80).reverse().map(function (l) {
      const t = new Date(l.t).toLocaleTimeString('vi-VN', { hour12: false });
      return '<div class="' + esc(l.level) + '">[' + t + '] ' + esc(l.text) + '</div>';
    }).join('');
  }

  async function refresh() {
    const r = await chrome.storage.local.get(['ab_last', 'ab_logs']);
    renderResult(r.ab_last);
    renderLogs(r.ab_logs);
  }

  /* ---------------- Events ---------------- */
  function flash(text, cls) {
    $('state').textContent = text;
    $('state').className = 'pill ' + (cls || '');
    setTimeout(function () {
      $('state').textContent = 'Sẵn sàng';
      $('state').className = 'pill';
    }, 3000);
  }

  function showError(msg) {
    const el = $('errorBanner');
    if (!msg) {
      el.textContent = '';
      el.classList.add('hidden');
      return;
    }
    el.textContent = '❌ ' + msg;
    el.classList.remove('hidden');
  }

  async function guard(fn) {
    showError('');
    try {
      await fn();
    } catch (e) {
      flash('Lỗi', 'error');
      showError(e && e.message ? e.message : String(e));
    }
  }

  $('btnSave').addEventListener('click', function () {
    guard(async function () {
      await saveSettings();
      flash('Đã lưu', 'ok');
    });
  });

  $('btnTestTg').addEventListener('click', function () {
    guard(async function () {
      await saveSettings();
      await send({ type: 'AB_TEST_TG' }, 'Gửi test...');
      flash('Telegram OK', 'ok');
    });
  });

  $('btnScan').addEventListener('click', function () {
    guard(async function () {
      await saveSettings();
      const tabId = await activeTabId();
      await send({ type: 'AB_SCAN_NOW', tabId: tabId }, 'Đang quét...');
      flash('Quét xong', 'ok');
    });
  });

  $('btnPick').addEventListener('click', function () {
    guard(async function () {
      const tabId = await activeTabId();
      const res = await send({ type: 'AB_AUTOPICK', tabId: tabId }, 'Đang pick...');
      const r = res.result || {};
      flash(r.ok ? 'Đã pick đủ' : 'Pick thiếu', r.ok ? 'ok' : 'warn');
    });
  });

  $('btnSendTg').addEventListener('click', function () {
    guard(async function () {
      await saveSettings();
      await send({ type: 'AB_SEND_TG' }, 'Gửi Telegram...');
      flash('Đã gửi', 'ok');
    });
  });

  $('btnClearLogs').addEventListener('click', function (e) {
    e.preventDefault();
    chrome.runtime.sendMessage({ type: 'AB_CLEAR_LOGS' });
  });

  chrome.storage.onChanged.addListener(function (changes, area) {
    if (area === 'local' && (changes.ab_last || changes.ab_logs)) {
      refresh();
    }
  });

  loadSettings().then(refresh);
})();
