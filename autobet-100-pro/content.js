/* AutoBet-100-Pro — content.js
 * Chạy trên tab nhà cái (được background inject theo yêu cầu, có thể vào iframe).
 * - Đọc tên trận / giờ đá (heuristic)
 * - Kiểm tra phiếu cũ (chống cộng dồn odds)
 * - Quét toàn bộ bảng kèo Bet Builder
 * - Thực thi Auto-Pick
 * - Thanh trạng thái nhỏ ở góc màn hình
 */
(function () {
  'use strict';
  if (window.__AB100_CONTENT__) {
    return;
  }
  window.__AB100_CONTENT__ = true;

  const ROOT_SEL = '[data-testid="ExhaustiveComboBetListV4"]';
  const CARD_SEL = '[data-testid^="ExhaustiveMarketCardWrapper-"]';
  const HEADER_SEL = '[data-testid="exhaustive-market-card-header"]';
  const TAB_LI_SEL = 'ul[data-testid="MarketLayoutRowAndColContainerTabs"] > li';
  const BTN_SEL = 'button[data-testid^="oddsBtn-"]';
  const SKIP = (window.AB_MARKET_MAP && window.AB_MARKET_MAP.SKIP_CARD_PATTERNS) || ['-cs_group', '-scop-'];

  // Dấu hiệu "nút đã chọn" phổ biến. Chưa xác minh trên DOM thật của nhà cái,
  // có thể bổ sung selector riêng trong popup (mục Nâng cao).
  const SELECTED_HINTS = [
    '[aria-pressed="true"]',
    '[aria-selected="true"]',
    '[aria-checked="true"]',
    '[data-selected="true"]',
    '[data-active="true"]',
    '[data-state="active"]',
    '[data-state="checked"]',
    '[data-state="selected"]',
    '.selected',
    '.is-selected',
    '.active',
    '.is-active'
  ];

  function sleep(ms) {
    return new Promise(function (resolve) {
      setTimeout(resolve, ms);
    });
  }

  function rand(min, max) {
    return min + Math.floor(Math.random() * (max - min + 1));
  }

  async function waitFor(fn, timeout, step) {
    const limit = timeout || 2500;
    const interval = step || 100;
    const t0 = Date.now();
    while (Date.now() - t0 < limit) {
      const v = fn();
      if (v) {
        return v;
      }
      await sleep(interval);
    }
    return fn() || null;
  }

  function getRoot() {
    return document.querySelector(ROOT_SEL) || document;
  }

  /* ---------------- Thanh trạng thái ---------------- */
  let bar = null;

  function status(text, level) {
    try {
      if (!bar || !document.body.contains(bar)) {
        bar = document.createElement('div');
        bar.id = 'ab100-status';
        bar.style.cssText = [
          'position:fixed',
          'right:12px',
          'bottom:12px',
          'z-index:2147483647',
          'max-width:340px',
          'padding:8px 12px',
          'border-radius:8px',
          'font:12px/1.4 system-ui,Segoe UI,Arial,sans-serif',
          'color:#e6e6e6',
          'background:rgba(20,22,28,.92)',
          'border:1px solid #333',
          'box-shadow:0 4px 16px rgba(0,0,0,.4)',
          'pointer-events:none',
          'white-space:pre-wrap'
        ].join(';');
        document.body.appendChild(bar);
      }
      const colors = {
        info: '#4ea1ff',
        ok: '#2ecc71',
        warn: '#f1c40f',
        error: '#e74c3c'
      };
      bar.style.borderLeft = '4px solid ' + (colors[level] || colors.info);
      bar.textContent = '⚽ AutoBet-100-Pro\n' + text;
    } catch (e) {
      // body chưa sẵn sàng
    }
  }

  /* ---------------- Tiện ích nút kèo ---------------- */
  function parseBtn(btn) {
    const id = btn.getAttribute('data-testid') || '';
    const parts = id.split('|');
    return {
      id: id,
      parts: parts,
      matchId: parts[1],
      mkt: parts[2],
      side: parts[3],
      line: parts[4]
    };
  }

  function isLocked(btn) {
    return btn.classList.contains('cursor-default') || !btn.innerText.trim();
  }

  function parseOdds(text) {
    const nums = String(text).replace(/,/g, '.').match(/\d+(?:\.\d+)?/g);
    if (!nums || !nums.length) {
      return NaN;
    }
    return parseFloat(nums[nums.length - 1]);
  }

  function safeMatches(el, selector) {
    if (!selector) {
      return false;
    }
    try {
      return el.matches(selector);
    } catch (e) {
      return false;
    }
  }

  function safeQueryAll(selector) {
    if (!selector) {
      return [];
    }
    try {
      return Array.prototype.slice.call(document.querySelectorAll(selector));
    } catch (e) {
      return [];
    }
  }

  function currentMatchId() {
    const root = getRoot();
    const cardBtn = root.querySelector(CARD_SEL + ' ' + BTN_SEL);
    if (cardBtn) {
      return parseBtn(cardBtn).matchId || null;
    }
    const btn = root.querySelector(BTN_SEL);
    return btn ? parseBtn(btn).matchId || null : null;
  }

  /* ---------------- 2.1 Kiểm tra phiếu cũ ---------------- */
  function checkSlip(opts) {
    const options = opts || {};
    const reasons = [];
    const root = getRoot();
    const btns = Array.prototype.slice.call(root.querySelectorAll(BTN_SEL));
    const selected = btns.filter(function (b) {
      const hint = SELECTED_HINTS.some(function (s) {
        return safeMatches(b, s);
      });
      return hint || safeMatches(b, options.selectedSelector);
    });
    if (selected.length) {
      reasons.push(selected.length + ' nút oddsBtn- đang ở trạng thái đã chọn');
    }
    const slipItems = safeQueryAll(options.slipItemSelector);
    if (slipItems.length) {
      reasons.push('Phiếu cược đang có ' + slipItems.length + ' lựa chọn');
    }
    return {
      dirty: reasons.length > 0,
      reasons: reasons,
      matchId: currentMatchId()
    };
  }

  /* ---------------- Đọc tên trận / giờ đá (heuristic) ---------------- */
  function splitTeams(text) {
    if (!text) {
      return null;
    }
    const cleaned = String(text).split(/[|•·]/)[0].trim();
    const m = cleaned.split(/\s+(?:vs\.?|v\.?|VS|–|—|-)\s+/);
    if (m.length >= 2 && m[0].trim() && m[1].trim()) {
      return {
        home: m[0].trim().slice(0, 60),
        away: m[1].trim().slice(0, 60)
      };
    }
    return null;
  }

  function getMatchInfo() {
    const homeBadge = document.querySelector('[data-testid="sport-scoreboard-team-badge-home"]');
    const awayBadge = document.querySelector('[data-testid="sport-scoreboard-team-badge-away"]');
    const home = (homeBadge && homeBadge.nextElementSibling && homeBadge.nextElementSibling.innerText && homeBadge.nextElementSibling.innerText.trim()) ||
      (homeBadge && homeBadge.parentElement && homeBadge.parentElement.innerText && homeBadge.parentElement.innerText.trim()) || '';
    const away = (awayBadge && awayBadge.parentElement && awayBadge.parentElement.previousElementSibling && awayBadge.parentElement.previousElementSibling.innerText && awayBadge.parentElement.previousElementSibling.innerText.trim()) ||
      (awayBadge && awayBadge.parentElement && awayBadge.parentElement.parentElement && awayBadge.parentElement.parentElement.innerText && awayBadge.parentElement.parentElement.innerText.trim()) || '';
    const kickoffEl = document.querySelector('[data-testid="sport-scoreboard-kickoff-time"]');
    const kickoff = (kickoffEl && kickoffEl.innerText && kickoffEl.innerText.trim()) || '';

    return {
      home: home,
      away: away,
      kickoff: kickoff,
      matchName: home && away
        ? home + ' vs ' + away + (kickoff ? ' (' + kickoff + ')' : '')
        : (document.title || 'Không rõ tên trận')
    };
  }

  function readMatchInfo() {
    const sb = getMatchInfo();
    const info = {
      home: sb.home || null,
      away: sb.away || null,
      kickoff: sb.kickoff || null,
      kickoffText: sb.kickoff || null,
      matchName: sb.matchName,
      source: (sb.home && sb.away) ? 'Scoreboard [data-testid="sport-scoreboard-*"]' : null
    };
    if (!info.home || !info.away) {
      const teamEls = safeQueryAll('[data-testid*="team-name" i], [data-testid*="teamName" i], [data-testid*="participant" i]')
        .map(function (el) {
          return el.innerText.trim();
        })
        .filter(function (t) {
          return t && t.length < 60;
        });
      if (teamEls.length >= 2) {
        info.home = info.home || teamEls[0];
        info.away = info.away || teamEls[1];
        info.source = 'DOM [data-testid*=team] (heuristic)';
      } else {
        const title = document.title || '';
        const isBrandTitle = /betting|partner|sportsbook|casino|8xbet/i.test(title);
        const fromTitle = !isBrandTitle ? splitTeams(title) : null;
        if (fromTitle) {
          info.home = info.home || fromTitle.home;
          info.away = info.away || fromTitle.away;
          info.source = 'document.title (heuristic)';
        }
      }
    }
    if (!info.kickoffText) {
      const timeEl = safeQueryAll('[data-testid*="kickoff" i], [data-testid*="start-time" i], [data-testid*="startTime" i], time')[0];
      if (timeEl) {
        const t = timeEl.innerText.trim().slice(0, 40) || null;
        info.kickoff = t;
        info.kickoffText = t;
      }
    }
    if (info.home && info.away) {
      info.matchName = info.home + ' vs ' + info.away + (info.kickoffText ? ' (' + info.kickoffText + ')' : '');
    }
    return info;
  }

  /* ---------------- 2.2 Quét bảng kèo ---------------- */
  function topLevelCards(root) {
    return Array.prototype.slice.call(root.querySelectorAll(CARD_SEL)).filter(function (el) {
      return !el.parentElement || !el.parentElement.closest(CARD_SEL);
    });
  }

  function isLazy(card) {
    return card.classList.contains('opacity-0') || !!card.querySelector(':scope > .opacity-0');
  }

  function tabTestIdOf(li) {
    const own = li.getAttribute('data-testid');
    if (own) {
      return own;
    }
    const child = li.querySelector('[data-testid]');
    return child ? child.getAttribute('data-testid') : null;
  }

  function readButtons(card, cardTestId, tabTestId, title, tabName, out, seen) {
    const btns = card.querySelectorAll(BTN_SEL);
    let count = 0;
    btns.forEach(function (btn) {
      if (isLocked(btn)) {
        return;
      }
      const p = parseBtn(btn);
      if (p.parts.length < 5 || !p.mkt || !p.side) {
        return;
      }
      if (seen.has(p.id)) {
        return;
      }
      const odds = parseOdds(btn.innerText);
      if (!Number.isFinite(odds) || odds <= 1.0) {
        return;
      }
      seen.add(p.id);
      out.push({
        testId: p.id,
        matchId: p.matchId,
        cardTestId: cardTestId,
        tabTestId: tabTestId,
        title: title,
        tabName: tabName,
        mkt: p.mkt,
        side: p.side,
        line: p.line || 'nonK',
        odds: odds
      });
      count++;
    });
    return count;
  }

  async function scan(opts) {
    const slip = checkSlip(opts);
    if (slip.dirty) {
      status('⛔ Phát hiện kèo cũ trên phiếu!\nHãy xóa phiếu cũ rồi quét lại.\n' + slip.reasons.join('\n'), 'error');
      return {
        ok: false,
        code: 'SLIP_DIRTY',
        reasons: slip.reasons
      };
    }

    const root = getRoot();
    const cards = topLevelCards(root);
    if (!cards.length) {
      status('Không thấy thẻ kèo ExhaustiveMarketCardWrapper-*', 'error');
      return {
        ok: false,
        code: 'NO_CARDS',
        reasons: ['Không tìm thấy thẻ kèo trên trang']
      };
    }

    const markets = [];
    const seen = new Set();
    let scanned = 0;

    for (let i = 0; i < cards.length; i++) {
      const card = cards[i];
      const cardTestId = card.getAttribute('data-testid') || '';
      if (SKIP.some(function (s) { return cardTestId.indexOf(s) !== -1; })) {
        continue;
      }
      status('🔍 Quét thẻ ' + (i + 1) + '/' + cards.length + '\n' + cardTestId, 'info');

      card.scrollIntoView({ behavior: 'instant', block: 'center' });
      await sleep(rand(250, 300));
      if (isLazy(card)) {
        await waitFor(function () { return !isLazy(card); }, 1200);
      }

      const header = card.querySelector(HEADER_SEL);
      // QUY TẮC BẮT BUỘC: chỉ click khi đang đóng (có svg.rotate-180).
      if (header && header.querySelector('svg.rotate-180')) {
        header.click();
        await sleep(rand(250, 300));
      }
      const title = header ? (header.innerText || '').trim().split('\n')[0] : '';

      const tabs = Array.prototype.slice.call(card.querySelectorAll(TAB_LI_SEL));
      if (tabs.length) {
        for (let t = 0; t < tabs.length; t++) {
          const li = tabs[t];
          const tabTestId = tabTestIdOf(li);
          const target = tabTestId ? (li.matches('[data-testid="' + CSS.escape(tabTestId) + '"]') ? li : li.querySelector('[data-testid="' + CSS.escape(tabTestId) + '"]')) : li;
          (target || li).click();
          await sleep(rand(250, 300));
          readButtons(card, cardTestId, tabTestId, title, (li.innerText || '').trim(), markets, seen);
        }
      } else {
        readButtons(card, cardTestId, null, title, null, markets, seen);
      }
      scanned++;
    }

    const matchId = markets.length ? markets[0].matchId : currentMatchId();
    status('✅ Đã đọc ' + markets.length + ' kèo từ ' + scanned + ' thẻ', 'ok');
    return {
      ok: true,
      matchId: matchId,
      url: location.href,
      matchInfo: readMatchInfo(),
      markets: markets,
      scannedCards: scanned
    };
  }

  /* ---------------- 2.4 Auto-Pick ---------------- */
  function normLine(l) {
    return String(l == null ? 'nonK' : l).replace(/^\+/, '');
  }

  function btnMatches(btn, p) {
    const parts = (btn.getAttribute('data-testid') || '').split('|');
    const line = p.line == null ? 'nonK' : String(p.line);
    return parts[2] === p.mkt &&
      parts[3] === p.side &&
      (parts[4] === line || parts[4] === line.replace(/^\+/, '') || normLine(parts[4]) === normLine(line));
  }

  async function pick(picks) {
    const results = [];
    for (let i = 0; i < picks.length; i++) {
      const p = picks[i];
      const tag = p.label || (p.mkt + '|' + p.side + '|' + p.line);
      status('🎯 Auto-Pick ' + (i + 1) + '/' + picks.length + ': ' + tag, 'info');

      const root = getRoot();
      const cardSel = '[data-testid="' + CSS.escape(p.card) + '"]';
      const card = root.querySelector(cardSel) || document.querySelector(cardSel);
      if (!card) {
        results.push({ ok: false, label: tag, reason: 'Không tìm thấy card ' + p.card });
        continue;
      }
      card.scrollIntoView({ behavior: 'instant', block: 'center' });
      await sleep(300);
      if (isLazy(card)) {
        await waitFor(function () { return !isLazy(card); }, 1200);
      }

      const header = card.querySelector(HEADER_SEL);
      if (header && header.querySelector('svg.rotate-180')) {
        header.click();
        await sleep(350);
      }

      if (p.tab) {
        const tabSel = '[data-testid="' + CSS.escape(p.tab) + '"]';
        const tab = await waitFor(function () {
          return card.querySelector(tabSel) || document.querySelector(tabSel);
        }, 2500);
        if (!tab) {
          results.push({ ok: false, label: tag, reason: 'Không tìm thấy tab ' + p.tab });
          continue;
        }
        tab.click();
        await sleep(350);
      }

      const btn = await waitFor(function () {
        return Array.prototype.slice.call(card.querySelectorAll(BTN_SEL)).find(function (b) {
          return btnMatches(b, p);
        });
      }, 2500);
      if (!btn) {
        results.push({ ok: false, label: tag, reason: 'Không tìm thấy nút kèo khớp' });
        continue;
      }
      if (isLocked(btn)) {
        results.push({ ok: false, label: tag, reason: 'Nút kèo đang bị khóa' });
        continue;
      }
      btn.scrollIntoView({ behavior: 'instant', block: 'center' });
      await sleep(100);
      btn.click();
      console.log('[AutoBet-100-Pro] ✅ Đã pick:', tag, '| odds hiển thị:', parseOdds(btn.innerText));
      results.push({ ok: true, label: tag, odds: parseOdds(btn.innerText) });
      await sleep(350);
    }
    const okCount = results.filter(function (r) { return r.ok; }).length;
    status((okCount === picks.length ? '✅' : '⚠️') + ' Auto-Pick: ' + okCount + '/' + picks.length + ' chân', okCount === picks.length ? 'ok' : 'warn');
    return { ok: okCount === picks.length, results: results };
  }

  /* ---------------- Message bus ---------------- */
  chrome.runtime.onMessage.addListener(function (msg, sender, sendResponse) {
    if (!msg || typeof msg.type !== 'string' || msg.type.indexOf('AB_') !== 0) {
      return false;
    }
    (async function () {
      try {
        switch (msg.type) {
          case 'AB_PING':
            return { ok: true };
          case 'AB_STATUS':
            status(msg.text || '', msg.level);
            return { ok: true };
          case 'AB_CHECK_SLIP':
            return checkSlip(msg.opts);
          case 'AB_SCAN':
            return await scan(msg.opts);
          case 'AB_PICK':
            return await pick(msg.picks || []);
          default:
            return { ok: false, error: 'Unknown message ' + msg.type };
        }
      } catch (e) {
        status('❌ ' + (e && e.message ? e.message : e), 'error');
        return { ok: false, error: String(e && e.message ? e.message : e) };
      }
    })().then(sendResponse);
    return true;
  });
})();
