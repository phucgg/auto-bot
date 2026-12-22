/* AutoBet-100-Pro — background.js (Service Worker)
 * Điều phối: inject content -> quét -> data-fetcher -> analyzer -> Telegram (chống spam) -> Auto-Pick.
 */
importScripts('market-map.js', 'data-fetcher.js', 'analyzer.js');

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
const ALARM = 'ab-autoscan';
const SPAM_WINDOW_MS = 60 * 60 * 1000;
const LOG_MAX = 200;

let scanning = false;

/* ---------------- Tiện ích ---------------- */
async function getSettings() {
  const r = await chrome.storage.local.get('ab_settings');
  return Object.assign({}, DEFAULTS, r.ab_settings || {});
}

async function log(text, level) {
  const r = await chrome.storage.local.get('ab_logs');
  const logs = r.ab_logs || [];
  logs.push({
    t: Date.now(),
    level: level || 'info',
    text: String(text)
  });
  while (logs.length > LOG_MAX) {
    logs.shift();
  }
  await chrome.storage.local.set({ ab_logs: logs });
}

function escapeHtml(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function hash(str) {
  let h = 5381;
  for (let i = 0; i < str.length; i++) {
    h = ((h << 5) + h + str.charCodeAt(i)) >>> 0;
  }
  return h.toString(16);
}

function fmtTime(ts) {
  return new Date(ts).toLocaleTimeString('vi-VN', { hour12: false });
}

function fmtKickoff(match) {
  if (match.kickoffTs) {
    return new Date(match.kickoffTs * 1000).toLocaleString('vi-VN', {
      hour12: false,
      hour: '2-digit',
      minute: '2-digit',
      day: '2-digit',
      month: '2-digit'
    });
  }
  return match.kickoffText || 'chưa rõ giờ';
}

/* ---------------- Inject & giao tiếp với content ---------------- */
function probeFrame() {
  const root = document.querySelector('[data-testid="ExhaustiveComboBetListV4"]') ? 1000 : 0;
  const cards = document.querySelectorAll('[data-testid^="ExhaustiveMarketCardWrapper-"]').length;
  const btns = document.querySelectorAll('button[data-testid^="oddsBtn-"]').length;
  return root + cards * 10 + btns;
}

async function ensureInjected(tabId) {
  await chrome.scripting.executeScript({
    target: { tabId: tabId, allFrames: true },
    files: ['market-map.js', 'content.js']
  });
  const probes = await chrome.scripting.executeScript({
    target: { tabId: tabId, allFrames: true },
    func: probeFrame
  });
  let best = null;
  (probes || []).forEach(function (p) {
    if (typeof p.result === 'number' && (!best || p.result > best.result)) {
      best = p;
    }
  });
  if (!best || best.result <= 0) {
    throw new Error('Không thấy bảng Bet Builder (ExhaustiveMarketCardWrapper / oddsBtn-) trên tab này.');
  }
  return best.frameId;
}

function sendToFrame(tabId, frameId, msg) {
  return chrome.tabs.sendMessage(tabId, msg, { frameId: frameId });
}

function pageStatus(tabId, frameId, text, level) {
  if (tabId == null) {
    return;
  }
  sendToFrame(tabId, frameId, { type: 'AB_STATUS', text: text, level: level }).catch(function () {});
}

/* ---------------- Luồng quét ---------------- */
async function runScan(tabId, trigger) {
  if (scanning) {
    throw new Error('Đang có một lượt quét chạy, vui lòng đợi.');
  }
  scanning = true;
  let frameId = 0;
  try {
    const settings = await getSettings();
    await log('▶️ Bắt đầu quét (' + trigger + ') tab ' + tabId);
    frameId = await ensureInjected(tabId);
    pageStatus(tabId, frameId, '🔍 Kiểm tra phiếu cũ...', 'info');

    const scan = await sendToFrame(tabId, frameId, {
      type: 'AB_SCAN',
      opts: {
        selectedSelector: settings.selectedSelector,
        slipItemSelector: settings.slipItemSelector
      }
    });
    if (!scan || !scan.ok) {
      const reasons = (scan && scan.reasons) || [(scan && scan.error) || 'Không rõ lỗi'];
      const code = (scan && scan.code) || 'SCAN_FAILED';
      const msg = code === 'SLIP_DIRTY'
        ? '⛔ Đang dính kèo cũ trên phiếu → dừng quét. Hãy xóa phiếu cũ (odds đang bị nhân cộng dồn). ' + reasons.join('; ')
        : '❌ Quét thất bại: ' + reasons.join('; ');
      await log(msg, code === 'SLIP_DIRTY' ? 'warn' : 'error');
      const result = { ok: false, code: code, error: msg, at: Date.now() };
      await chrome.storage.local.set({ ab_last: result });
      return result;
    }
    await log('📋 Đọc được ' + scan.markets.length + ' kèo / ' + scan.scannedCards + ' thẻ (matchId ' + scan.matchId + ')');

    const query = {
      eventId: settings.sofaEventId ? String(settings.sofaEventId).trim() : null,
      homeName: (settings.homeName || '').trim() || (scan.matchInfo && scan.matchInfo.home),
      awayName: (settings.awayName || '').trim() || (scan.matchInfo && scan.matchInfo.away)
    };
    if (!settings.homeName && scan.matchInfo && scan.matchInfo.home) {
      await log('ℹ️ Tên đội đọc từ ' + scan.matchInfo.source + ': ' + scan.matchInfo.home + ' vs ' + scan.matchInfo.away);
    }
    const needCorners = scan.markets.some(function (m) { return m.mkt.indexOf('#cr') !== -1; });

    const data = await AB_DataFetcher.fetchMatchData(query, {
      needCorners: needCorners,
      onProgress: function (t) {
        pageStatus(tabId, frameId, t, 'info');
        log(t);
      }
    });

    const result = AB_Analyzer.analyze(scan, data);
    result.tabId = tabId;
    result.frameId = frameId;
    result.at = Date.now();
    await chrome.storage.local.set({ ab_last: result });

    if (result.combo) {
      const txt = '🎯 Kèo chốt: ' + result.combo.legs.map(function (l) { return l.label + ' @' + l.odds; }).join(' + ') + ' = ' + result.combo.product;
      await log(txt, 'ok');
      pageStatus(tabId, frameId, txt, 'ok');
    } else {
      const txt = '⚠️ Không có tổ hợp đạt 1.70–2.00 (' + result.qualified.length + ' chân đạt ≥90%)';
      await log(txt, 'warn');
      pageStatus(tabId, frameId, txt, 'warn');
    }

    if (settings.autoAlert) {
      if (!settings.tgToken || !settings.tgChatId) {
        await log('ℹ️ Bỏ qua tự bắn Telegram (chưa cấu hình Bot Token / Chat ID).');
      } else {
        try {
          await maybeAlert(result, false);
        } catch (e) {
          await log('❌ Telegram: ' + e.message, 'error');
        }
      }
    }
    return result;
  } catch (e) {
    const detail = e && e.detail ? ' [' + e.detail + ']' : '';
    const msg = '❌ ' + (e && e.message ? e.message : String(e)) + detail;
    await log(msg, 'error');
    pageStatus(tabId, frameId, msg.slice(0, 300), 'error');
    const result = { ok: false, code: 'ERROR', error: msg, at: Date.now() };
    await chrome.storage.local.set({ ab_last: result });
    return result;
  } finally {
    scanning = false;
  }
}

/* ---------------- Telegram ---------------- */
async function sendTelegram(text) {
  const s = await getSettings();
  if (!s.tgToken || !s.tgChatId) {
    throw new Error('Chưa cài Telegram Bot Token / Chat ID.');
  }
  const res = await fetch('https://api.telegram.org/bot' + s.tgToken.trim() + '/sendMessage', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      chat_id: s.tgChatId.trim(),
      text: text,
      parse_mode: 'HTML',
      disable_web_page_preview: true
    })
  });
  let json = null;
  try {
    json = await res.json();
  } catch (e) {
    json = null;
  }
  if (!res.ok || !json || !json.ok) {
    throw new Error('Telegram HTTP ' + res.status + ': ' + ((json && json.description) || 'không rõ'));
  }
  return json;
}

function alertLegs(result) {
  if (result.combo) {
    return result.combo.legs;
  }
  return result.qualified.filter(function (l) { return l.tier === 100; }).slice(0, 3);
}

function isAlertEligible(result) {
  if (!result || !result.ok) {
    return false;
  }
  const has100 = result.qualified.some(function (l) { return l.tier === 100; });
  return has100 || (result.combo && result.combo.legs.length > 0);
}

function buildMessage(result) {
  const m = result.match;
  const lines = [];
  lines.push('🚨 <b>BÁO ĐỘNG KÈO 100% — BET BUILDER</b>');
  lines.push('⚽ <b>Trận:</b> ' + escapeHtml(m.home) + ' vs ' + escapeHtml(m.away) + ' (' + escapeHtml(fmtKickoff(m)) + ')');
  lines.push('');
  const legs = alertLegs(result);
  if (result.combo) {
    lines.push('✅ <b>Xiên 1 trận chốt (Tích gốc: ' + result.combo.product.toFixed(2) + '):</b>');
  } else {
    lines.push('✅ <b>Chân đạt 100% (chưa ghép đủ khung 1.70–2.00):</b>');
  }
  legs.forEach(function (l, i) {
    lines.push((i + 1) + '. <b>' + escapeHtml(l.label) + '</b> — Odds: <b>' + l.odds.toFixed(2) + '</b> | Chuẩn: <b>' + Math.round(l.rate * 100) + '%</b>');
    lines.push('   📊 ' + escapeHtml(l.evidence.slice(0, 3).join(' · ')));
  });
  if (result.combo && result.combo.correlated) {
    lines.push('');
    lines.push('ℹ️ <i>Các chân cùng liên quan bàn thắng: nhà cái có thể trừ tương quan ~10–15% → thực nhận ước ' + result.combo.estLow.toFixed(2) + '–' + result.combo.estHigh.toFixed(2) + '.</i>');
  }
  lines.push('');
  lines.push('⚠️ <i>Lưu ý: Đã kiểm tra không trùng phạm vi &amp; không mâu thuẫn.</i>');
  lines.push('⏰ ' + fmtTime(Date.now()));
  return lines.join('\n');
}

async function maybeAlert(result, manual) {
  if (!isAlertEligible(result)) {
    if (manual) {
      throw new Error('Kết quả hiện tại không có chân 100% / tổ hợp chốt để gửi.');
    }
    return { sent: false, reason: 'not-eligible' };
  }
  const legs = alertLegs(result);
  const key = result.matchId + ':' + hash(legs.map(function (l) { return l.mkt + '|' + l.side + '|' + l.line; }).sort().join(','));
  const r = await chrome.storage.local.get('ab_sent');
  const sent = r.ab_sent || {};
  const now = Date.now();
  Object.keys(sent).forEach(function (k) {
    if (now - sent[k] > 24 * SPAM_WINDOW_MS) {
      delete sent[k];
    }
  });
  if (!manual && sent[key] && now - sent[key] < SPAM_WINDOW_MS) {
    await log('🔕 Bỏ qua Telegram (đã gửi tổ hợp này trong 60 phút)');
    return { sent: false, reason: 'spam-window' };
  }
  await sendTelegram(buildMessage(result));
  sent[key] = now;
  await chrome.storage.local.set({ ab_sent: sent });
  await log('📨 Đã gửi Telegram' + (manual ? ' (thủ công)' : ''), 'ok');
  return { sent: true };
}

/* ---------------- Auto-Pick ---------------- */
async function autoPick(tabId) {
  const r = await chrome.storage.local.get('ab_last');
  const last = r.ab_last;
  if (!last || !last.ok || !last.combo) {
    throw new Error('Chưa có kèo chốt để Auto-Pick. Hãy Quét Ngay trước.');
  }
  const settings = await getSettings();
  const frameId = await ensureInjected(tabId);
  const slip = await sendToFrame(tabId, frameId, {
    type: 'AB_CHECK_SLIP',
    opts: {
      selectedSelector: settings.selectedSelector,
      slipItemSelector: settings.slipItemSelector
    }
  });
  if (slip && slip.matchId && last.matchId && String(slip.matchId) !== String(last.matchId)) {
    throw new Error('Trang hiện tại (matchId ' + slip.matchId + ') khác trận đã phân tích (' + last.matchId + ').');
  }
  if (slip && slip.dirty) {
    throw new Error('Phiếu đang có kèo cũ, hãy xóa trước khi Auto-Pick: ' + slip.reasons.join('; '));
  }
  const picks = last.combo.legs.map(function (l) {
    return {
      card: l.card,
      tab: l.tab || null,
      mkt: l.mkt,
      side: l.side,
      line: l.line,
      label: l.label
    };
  });
  await log('🎯 Auto-Pick ' + picks.length + ' chân...');
  const res = await sendToFrame(tabId, frameId, { type: 'AB_PICK', picks: picks });
  for (const item of (res && res.results) || []) {
    await log(item.ok ? '✅ Đã pick: ' + item.label : '❌ Pick lỗi: ' + item.label + ' — ' + item.reason, item.ok ? 'ok' : 'error');
  }
  return res;
}

/* ---------------- Auto-scan (alarms) ---------------- */
async function configureAlarm() {
  const s = await getSettings();
  await chrome.alarms.clear(ALARM);
  if (s.autoScan) {
    const period = Math.max(1, Number(s.scanInterval) || 5);
    chrome.alarms.create(ALARM, { periodInMinutes: period, delayInMinutes: period });
  }
}

chrome.alarms.onAlarm.addListener(async function (alarm) {
  if (alarm.name !== ALARM || scanning) {
    return;
  }
  const r = await chrome.storage.local.get('ab_watch');
  const watch = r.ab_watch;
  if (!watch || watch.tabId == null) {
    return;
  }
  try {
    await chrome.tabs.get(watch.tabId);
  } catch (e) {
    await log('⏹️ Tab theo dõi đã đóng, dừng tự quét.', 'warn');
    await chrome.storage.local.remove('ab_watch');
    return;
  }
  await runScan(watch.tabId, 'auto');
});

chrome.runtime.onInstalled.addListener(configureAlarm);
chrome.runtime.onStartup.addListener(configureAlarm);
chrome.storage.onChanged.addListener(function (changes, area) {
  if (area === 'local' && changes.ab_settings) {
    configureAlarm();
  }
});

/* ---------------- Message từ popup ---------------- */
chrome.runtime.onMessage.addListener(function (msg, sender, sendResponse) {
  if (!msg || sender.tab) {
    return false;
  }
  (async function () {
    switch (msg.type) {
      case 'AB_SCAN_NOW': {
        await chrome.storage.local.set({ ab_watch: { tabId: msg.tabId } });
        const result = await runScan(msg.tabId, 'manual');
        return { ok: result.ok, result: result };
      }
      case 'AB_AUTOPICK':
        return { ok: true, result: await autoPick(msg.tabId) };
      case 'AB_TEST_TG':
        await sendTelegram('✅ <b>AutoBet-100-Pro</b>: kết nối Telegram OK.\n⏰ ' + fmtTime(Date.now()));
        await log('📨 Test Telegram OK', 'ok');
        return { ok: true };
      case 'AB_SEND_TG': {
        const r = await chrome.storage.local.get('ab_last');
        return { ok: true, result: await maybeAlert(r.ab_last, true) };
      }
      case 'AB_CLEAR_LOGS':
        await chrome.storage.local.set({ ab_logs: [] });
        return { ok: true };
      default:
        return { ok: false, error: 'Unknown message' };
    }
  })().then(sendResponse, function (e) {
    log('❌ ' + (e && e.message ? e.message : e), 'error');
    sendResponse({ ok: false, error: String(e && e.message ? e.message : e) });
  });
  return true;
});
