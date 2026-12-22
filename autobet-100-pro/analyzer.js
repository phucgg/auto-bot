/* AutoBet-100-Pro — analyzer.js (chạy trong service worker)
 * - Tính tần suất X/Y thực tế từ dữ liệu đã lấy (không Poisson/Elo, không suy từ odds).
 * - Luật loại bẫy, cấm trùng phạm vi / mâu thuẫn.
 * - Ghép đúng 1 xiên 1 trận, tích gốc mục tiêu 1.70–2.00.
 */
(function (g) {
  'use strict';
  const MM = g.AB_MARKET_MAP;

  const CFG = {
    LEG_MIN_RATE: 0.9,
    CORE_MIN_VALID: 8,
    VENUE_MIN_VALID: 4,
    VENUE_TRAP_RATE: 0.8,
    H2H_MIN_VALID: 3,
    H2H_TRAP_RATE: 0.6,
    MIN_ODDS: 1.05,
    TARGET_MIN: 1.70,
    TARGET_MAX: 2.00,
    TARGET_MID: 1.85,
    MAX_LEGS: 4,
    MAX_CANDIDATES: 24,
    CORR_LOW: 0.10,
    CORR_HIGH: 0.15
  };

  /* ---------------- Điều kiện thắng từng chân ---------------- */
  function lineNum(line) {
    if (line == null || line === 'nonK') {
      return null;
    }
    const n = parseFloat(String(line).replace(',', '.'));
    return Number.isFinite(n) ? n : null;
  }

  function sum(a, b) {
    return a == null || b == null ? null : a + b;
  }

  // Thắng trọn (half-win / hoàn tiền đều tính là KHÔNG đạt — bảo thủ).
  function overUnder(val, side, L) {
    if (val == null || L == null) {
      return null;
    }
    if (side === 'ov') {
      return val - L >= 0.5;
    }
    if (side === 'ud') {
      return L - val >= 0.5;
    }
    return undefined;
  }

  function handicap(self, opp, L) {
    if (self == null || opp == null || L == null) {
      return null;
    }
    return self - opp + L >= 0.5;
  }

  function yn(cond, side) {
    if (cond == null) {
      return null;
    }
    if (side === 'y') {
      return cond;
    }
    if (side === 'n') {
      return !cond;
    }
    return undefined;
  }

  function both(a, b, fn) {
    return a == null || b == null ? null : fn(a, b);
  }

  // r: bản ghi đã định hướng theo trận sắp tới (h* = đội nhà của bảng kèo, a* = đội khách).
  // Trả về true/false; null = thiếu dữ liệu ở trận này; undefined = không hỗ trợ.
  function legPass(leg, r) {
    const s = leg.side;
    const L = leg.lineNum;
    switch (leg.mkt) {
      case 'ah':
        return s === 'h' ? handicap(r.hFT, r.aFT, L) : s === 'a' ? handicap(r.aFT, r.hFT, L) : undefined;
      case 'ah_1st':
        return s === 'h' ? handicap(r.hH1, r.aH1, L) : s === 'a' ? handicap(r.aH1, r.hH1, L) : undefined;
      case 'ah_2nd':
        return s === 'h' ? handicap(r.hH2, r.aH2, L) : s === 'a' ? handicap(r.aH2, r.hH2, L) : undefined;
      case 'ou':
        return overUnder(sum(r.hFT, r.aFT), s, L);
      case 'ou_1st':
        return overUnder(sum(r.hH1, r.aH1), s, L);
      case 'ou_2nd':
        return overUnder(sum(r.hH2, r.aH2), s, L);
      case 'h-ou':
        return overUnder(r.hFT, s, L);
      case 'a-ou':
        return overUnder(r.aFT, s, L);
      case 'h-ou_1st':
        return overUnder(r.hH1, s, L);
      case 'a-ou_1st':
        return overUnder(r.aH1, s, L);
      case 'dc':
        if (s === 'h-d') {
          return both(r.hFT, r.aFT, function (h, a) { return h >= a; });
        }
        if (s === 'a-d') {
          return both(r.hFT, r.aFT, function (h, a) { return a >= h; });
        }
        if (s === 'h-a') {
          return both(r.hFT, r.aFT, function (h, a) { return h !== a; });
        }
        return undefined;
      case 'h-cls':
        return yn(r.aFT == null ? null : r.aFT === 0, s);
      case 'a-cls':
        return yn(r.hFT == null ? null : r.hFT === 0, s);
      case 'h-tsibh':
        return yn(both(r.hH1, r.hH2, function (x, y) { return x > 0 && y > 0; }), s);
      case 'a-tsibh':
        return yn(both(r.aH1, r.aH2, function (x, y) { return x > 0 && y > 0; }), s);
      case 'btts':
        return yn(both(r.hFT, r.aFT, function (x, y) { return x > 0 && y > 0; }), s);
      case 'btts_1st':
        return yn(both(r.hH1, r.aH1, function (x, y) { return x > 0 && y > 0; }), s);
      case 'btts_2nd':
        return yn(both(r.hH2, r.aH2, function (x, y) { return x > 0 && y > 0; }), s);
      case 'ou#cr':
        return overUnder(sum(r.hCr, r.aCr), s, L);
      case 'ou_1st#cr':
        return overUnder(sum(r.hCr1, r.aCr1), s, L);
      case 'h-ou#cr':
        return overUnder(r.hCr, s, L);
      case 'a-ou#cr':
        return overUnder(r.aCr, s, L);
      default:
        return undefined;
    }
  }

  /* ---------------- Họ kèo (cấm trùng phạm vi) ---------------- */
  const FAMILIES = {
    'ah': ['RES_FT'],
    'dc': ['RES_FT'],
    'ah_1st': ['RES_H1'],
    'ah_2nd': ['RES_H2'],
    'ou': ['GOALS_FT'],
    'ou_1st': ['GOALS_H1'],
    'ou_2nd': ['GOALS_H2'],
    'h-ou': ['HGOALS_FT'],
    'a-cls': ['HGOALS_FT'],
    'a-ou': ['AGOALS_FT'],
    'h-cls': ['AGOALS_FT'],
    'h-ou_1st': ['HGOALS_H1'],
    'a-ou_1st': ['AGOALS_H1'],
    'h-tsibh': ['HTSIBH', 'HGOALS_H1'],
    'a-tsibh': ['ATSIBH', 'AGOALS_H1'],
    'btts': ['BTTS_FT', 'HGOALS_FT', 'AGOALS_FT'],
    'btts_1st': ['BTTS_H1', 'HGOALS_H1', 'AGOALS_H1'],
    'btts_2nd': ['BTTS_H2'],
    'ou#cr': ['CR_FT'],
    'ou_1st#cr': ['CR_H1'],
    'h-ou#cr': ['CR_FT_H'],
    'a-ou#cr': ['CR_FT_A']
  };

  function familiesOf(mkt) {
    return FAMILIES[mkt] || [mkt];
  }

  function isGoalLeg(mkt) {
    return mkt.indexOf('#cr') === -1;
  }

  /* ---------------- Mẫu dữ liệu ---------------- */
  function orient(m, teamId, role) {
    const swap = role === 'H' ? m.awayId === teamId : m.homeId === teamId;
    if (!swap) {
      return {
        hFT: m.hFT, aFT: m.aFT, hH1: m.hH1, aH1: m.aH1, hH2: m.hH2, aH2: m.aH2,
        hCr: m.hCr, aCr: m.aCr, hCr1: m.hCr1, aCr1: m.aCr1
      };
    }
    return {
      hFT: m.aFT, aFT: m.hFT, hH1: m.aH1, aH1: m.hH1, hH2: m.aH2, aH2: m.hH2,
      hCr: m.aCr, aCr: m.hCr, hCr1: m.aCr1, aCr1: m.hCr1
    };
  }

  function buildSamples(data) {
    const H = data.home;
    const A = data.away;
    const hl = H.league ? H.league.name : 'VĐQG';
    const al = A.league ? A.league.name : 'VĐQG';
    return [
      {
        key: 'H_L10', core: true,
        short: H.name + ' ' + H.last10.length + ' trận gần nhất',
        recs: H.last10.map(function (m) { return orient(m, H.id, 'H'); })
      },
      {
        key: 'A_L10', core: true,
        short: A.name + ' ' + A.last10.length + ' trận gần nhất',
        recs: A.last10.map(function (m) { return orient(m, A.id, 'A'); })
      },
      {
        key: 'H_VENUE', venue: true,
        short: H.name + ' sân nhà ' + hl,
        recs: H.venue.map(function (m) { return orient(m, H.id, 'H'); })
      },
      {
        key: 'A_VENUE', venue: true,
        short: A.name + ' sân khách ' + al,
        recs: A.venue.map(function (m) { return orient(m, A.id, 'A'); })
      },
      {
        key: 'H2H', h2h: true,
        short: 'H2H',
        recs: data.h2h.map(function (m) { return orient(m, H.id, 'H'); })
      }
    ];
  }

  function evalSample(legs, sample) {
    let pass = 0;
    let valid = 0;
    sample.recs.forEach(function (r) {
      let allOk = true;
      for (let i = 0; i < legs.length; i++) {
        const v = legPass(legs[i], r);
        if (v == null) {
          return;
        }
        if (!v) {
          allOk = false;
        }
      }
      valid++;
      if (allOk) {
        pass++;
      }
    });
    return {
      key: sample.key,
      short: sample.short,
      pass: pass,
      valid: valid,
      rate: valid ? pass / valid : null
    };
  }

  function pct(rate) {
    return rate == null ? '—' : Math.round(rate * 100) + '%';
  }

  function statText(st) {
    return st.short + ' ' + st.pass + '/' + st.valid + ' (' + pct(st.rate) + ')';
  }

  /* ---------------- Phân tích ---------------- */
  function analyze(scan, data) {
    const names = { home: data.home.name, away: data.away.name };
    const samples = buildSamples(data);
    const core = samples.filter(function (s) { return s.core; });
    const isCup = data.isCup === true;

    const seen = new Set();
    const unsupported = new Set();
    const qualified = [];
    const rejected = { lowRate: 0, trap: 0, lowOdds: 0, noData: 0 };
    const trapLog = [];

    scan.markets.forEach(function (m) {
      const key = m.mkt + '|' + m.side + '|' + m.line;
      if (seen.has(key)) {
        return;
      }
      seen.add(key);
      if (!MM.isSupported(m.mkt)) {
        unsupported.add(m.mkt);
        return;
      }
      const leg = Object.assign({}, m, { lineNum: lineNum(m.line) });
      if (legPass(leg, { hFT: 0, aFT: 0, hH1: 0, aH1: 0, hH2: 0, aH2: 0, hCr: 0, aCr: 0, hCr1: 0, aCr1: 0 }) === undefined) {
        unsupported.add(m.mkt + '/' + m.side);
        return;
      }
      if (!Number.isFinite(m.odds) || m.odds < CFG.MIN_ODDS) {
        rejected.lowOdds++;
        return;
      }

      const stats = samples.map(function (s) { return evalSample([leg], s); });
      const coreStats = stats.filter(function (st, i) { return samples[i].core; });
      if (coreStats.some(function (st) { return st.valid < CFG.CORE_MIN_VALID; })) {
        rejected.noData++;
        return;
      }
      const minRate = Math.min.apply(null, coreStats.map(function (st) { return st.rate; }));
      if (minRate < CFG.LEG_MIN_RATE) {
        rejected.lowRate++;
        return;
      }

      const label = MM.describe(m.mkt, m.side, m.line, names);
      const traps = [];
      stats.forEach(function (st, i) {
        const s = samples[i];
        if (s.venue && !isCup && st.valid >= CFG.VENUE_MIN_VALID && st.rate < CFG.VENUE_TRAP_RATE) {
          traps.push('Lệch sân: ' + statText(st));
        }
        if (s.h2h && st.valid >= CFG.H2H_MIN_VALID && st.rate < CFG.H2H_TRAP_RATE) {
          traps.push('H2H ngược: ' + statText(st));
        }
      });
      if (traps.length) {
        rejected.trap++;
        trapLog.push(label + ' → ' + traps.join('; '));
        return;
      }

      const evidence = stats.filter(function (st) { return st.valid > 0; }).map(statText);
      qualified.push({
        label: label,
        mkt: m.mkt,
        side: m.side,
        line: m.line,
        lineNum: leg.lineNum,
        odds: m.odds,
        card: m.cardTestId || MM.cardFor(m.mkt),
        tab: m.tabTestId || MM.tabFor(m.mkt),
        rate: minRate,
        tier: minRate === 1 ? 100 : 90,
        evidence: evidence,
        families: familiesOf(m.mkt)
      });
    });

    qualified.sort(function (a, b) {
      return (b.tier - a.tier) || (b.odds - a.odds) || (b.rate - a.rate);
    });

    const combo = buildCombo(qualified, core);
    const notes = buildNotes(data);

    return {
      ok: true,
      matchId: scan.matchId,
      analyzedAt: Date.now(),
      match: {
        home: data.home.name,
        away: data.away.name,
        kickoffTs: data.event ? data.event.startTimestamp : null,
        kickoffText: scan.matchInfo ? scan.matchInfo.kickoffText : null,
        competition: data.event ? data.event.competition : null,
        isCup: data.isCup,
        sofaEventId: data.event ? data.event.id : null
      },
      sampleSizes: samples.map(function (s) { return { key: s.key, short: s.short, n: s.recs.length }; }),
      totalMarkets: scan.markets.length,
      qualified: qualified,
      combo: combo,
      rejected: rejected,
      trapLog: trapLog,
      unsupported: Array.from(unsupported),
      notes: notes,
      source: data.source
    };
  }

  /* ---------------- Ghép xiên ---------------- */
  function legsPref(n) {
    return n === 2 ? 3 : n === 3 ? 2 : n === 1 ? 1 : 0;
  }

  function better(a, b) {
    if (!b) {
      return true;
    }
    if (a.allHundred !== b.allHundred) {
      return a.allHundred;
    }
    if (Math.abs(a.jointMin - b.jointMin) > 1e-9) {
      return a.jointMin > b.jointMin;
    }
    if (legsPref(a.legs.length) !== legsPref(b.legs.length)) {
      return legsPref(a.legs.length) > legsPref(b.legs.length);
    }
    return Math.abs(a.product - CFG.TARGET_MID) < Math.abs(b.product - CFG.TARGET_MID);
  }

  function buildCombo(qualified, coreSamples) {
    const cands = qualified.slice(0, CFG.MAX_CANDIDATES);
    let best = null;

    function evaluate(legs, product) {
      const joint = coreSamples.map(function (s) { return evalSample(legs, s); });
      if (joint.some(function (st) { return st.valid < CFG.CORE_MIN_VALID || st.rate < CFG.LEG_MIN_RATE; })) {
        return;
      }
      const cand = {
        legs: legs.slice(),
        product: product,
        jointMin: Math.min.apply(null, joint.map(function (st) { return st.rate; })),
        joint: joint.map(statText),
        allHundred: legs.every(function (l) { return l.tier === 100; })
      };
      if (better(cand, best)) {
        best = cand;
      }
    }

    function dfs(start, legs, product, fams) {
      if (legs.length && product >= CFG.TARGET_MIN - 1e-9 && product <= CFG.TARGET_MAX + 1e-9) {
        evaluate(legs, product);
      }
      if (legs.length >= CFG.MAX_LEGS) {
        return;
      }
      for (let i = start; i < cands.length; i++) {
        const leg = cands[i];
        const p = product * leg.odds;
        if (p > CFG.TARGET_MAX + 1e-9) {
          continue;
        }
        if (leg.families.some(function (f) { return fams.has(f); })) {
          continue;
        }
        const next = new Set(fams);
        leg.families.forEach(function (f) { next.add(f); });
        legs.push(leg);
        dfs(i + 1, legs, p, next);
        legs.pop();
      }
    }

    dfs(0, [], 1, new Set());
    if (!best) {
      return null;
    }
    const goalLegs = best.legs.filter(function (l) { return isGoalLeg(l.mkt); }).length;
    const correlated = goalLegs >= 2;
    return {
      legs: best.legs,
      product: Math.round(best.product * 100) / 100,
      jointMin: best.jointMin,
      joint: best.joint,
      allHundred: best.allHundred,
      correlated: correlated,
      estLow: correlated ? Math.round(best.product * (1 - CFG.CORR_HIGH) * 100) / 100 : null,
      estHigh: correlated ? Math.round(best.product * (1 - CFG.CORR_LOW) * 100) / 100 : null
    };
  }

  function buildNotes(data) {
    const notes = [];
    if (data.isCup === true) {
      notes.push('Trận Cúp/giải khác VĐQG (' + (data.event && data.event.competition) + '): không áp luật sân nhà/sân khách VĐQG.');
    } else if (data.isCup == null) {
      notes.push('Không xác định được giải của trận trên Sofascore → vẫn áp luật sân nhà/sân khách VĐQG.');
    }
    if (data.h2h.length < 5) {
      notes.push('Sofascore chỉ có ' + data.h2h.length + '/5 trận H2H trong lịch sử đã tải.');
    }
    if (data.home.restDays != null) {
      notes.push(data.home.name + ' nghỉ ' + data.home.restDays + ' ngày kể từ trận gần nhất.');
    }
    if (data.away.restDays != null) {
      notes.push(data.away.name + ' nghỉ ' + data.away.restDays + ' ngày kể từ trận gần nhất.');
    }
    if (data.home.missing && data.home.missing.length) {
      notes.push(data.home.name + ' vắng: ' + data.home.missing.join(', '));
    }
    if (data.away.missing && data.away.missing.length) {
      notes.push(data.away.name + ' vắng: ' + data.away.missing.join(', '));
    }
    if (data.home.missing == null && data.away.missing == null) {
      notes.push('Sofascore chưa có danh sách vắng mặt cho trận này.');
    }
    return notes;
  }

  g.AB_Analyzer = {
    analyze: analyze,
    CFG: CFG,
    _legPass: legPass,
    _lineNum: lineNum
  };
})(typeof globalThis !== 'undefined' ? globalThis : self);
