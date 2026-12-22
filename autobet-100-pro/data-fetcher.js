/* AutoBet-100-Pro — data-fetcher.js (chạy trong service worker)
 * Nguồn dữ liệu: Sofascore (endpoint JSON công khai, không chính thức).
 * - KHÔNG bịa số liệu. Thiếu dữ liệu bắt buộc -> ném lỗi ghi rõ nguồn thiếu.
 * - Request gửi kèm cookie của trình duyệt (credentials: 'include'); nếu Sofascore trả 403,
 *   hãy mở https://www.sofascore.com trong Chrome một lần rồi quét lại.
 */
(function (g) {
  'use strict';

  const SOURCE = 'Sofascore';
  const BASES = ['https://api.sofascore.com/api/v1', 'https://www.sofascore.com/api/v1'];
  const TTL_MS = 5 * 60 * 1000;
  const REQUIRED_RECENT = 10;
  const VENUE_MAX = 10;
  const H2H_MAX = 5;
  const MAX_PAGES = 5;
  const cache = new Map();

  class DataError extends Error {
    constructor(message, detail) {
      super(message);
      this.name = 'DataError';
      this.source = SOURCE;
      this.detail = detail || null;
    }
  }

  function sleep(ms) {
    return new Promise(function (resolve) {
      setTimeout(resolve, ms);
    });
  }

  async function getJson(path, opts) {
    const options = opts || {};
    const hit = cache.get(path);
    if (hit && (options.permanent || Date.now() - hit.t < TTL_MS)) {
      return hit.json;
    }
    const errors = [];
    for (let i = 0; i < BASES.length; i++) {
      const url = BASES[i] + path;
      const ctrl = new AbortController();
      const timer = setTimeout(function () { ctrl.abort(); }, 15000);
      try {
        const res = await fetch(url, {
          method: 'GET',
          credentials: 'include',
          cache: 'no-store',
          headers: {
            Accept: 'application/json'
          },
          signal: ctrl.signal
        });
        if (!res.ok) {
          errors.push(url + ' → HTTP ' + res.status);
          continue;
        }
        const json = await res.json();
        cache.set(path, {
          t: Date.now(),
          json: json
        });
        if (cache.size > 800) {
          cache.delete(cache.keys().next().value);
        }
        return json;
      } catch (e) {
        errors.push(url + ' → ' + (e && e.name === 'AbortError' ? 'timeout' : String(e && e.message ? e.message : e)));
      } finally {
        clearTimeout(timer);
      }
    }
    if (options.optional) {
      return null;
    }
    throw new DataError(SOURCE + ': không lấy được ' + path, errors.join(' | '));
  }

  /* ---------------- Chuẩn hóa tên đội ---------------- */
  function normName(s) {
    return String(s || '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/đ/gi, 'd')
      .toLowerCase()
      .replace(/[^a-z0-9 ]+/g, ' ')
      .replace(/\b(fc|cf|sc|afc|ac|club|the|cd|sd|fk|sk|if|bk|calcio|de|u\d\d)\b/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function similarity(a, b) {
    const x = normName(a);
    const y = normName(b);
    if (!x || !y) {
      return 0;
    }
    if (x === y) {
      return 1;
    }
    const tx = new Set(x.split(' '));
    const ty = new Set(y.split(' '));
    let inter = 0;
    tx.forEach(function (t) {
      if (ty.has(t)) {
        inter++;
      }
    });
    const jac = inter / (tx.size + ty.size - inter);
    const contain = (x.indexOf(y) !== -1 || y.indexOf(x) !== -1) ? 0.3 : 0;
    return Math.min(0.99, jac + contain);
  }

  function teamNames(t) {
    return [t && t.name, t && t.shortName, t && t.nameCode].filter(Boolean);
  }

  const TEAM_ALIASES = {
    'inter milan': 'Inter',
    'internazionale': 'Inter',
    'fc internazionale': 'Inter',
    'ac milan': 'Milan',
    'man utd': 'Manchester United',
    'man united': 'Manchester United',
    'man city': 'Manchester City',
    'spurs': 'Tottenham Hotspur',
    'tottenham': 'Tottenham Hotspur',
    'psg': 'Paris Saint-Germain',
    'paris sg': 'Paris Saint-Germain',
    'wolves': 'Wolverhampton',
    'bayern munich': 'Bayern München',
    'atletico madrid': 'Atlético Madrid',
    'as roma': 'Roma',
    'ss lazio': 'Lazio',
    'athletic bilbao': 'Athletic Club',
    'sporting lisbon': 'Sporting CP',
    'fc porto': 'Porto',
    'olympique lyon': 'Olympique Lyonnais',
    'olympique marseille': 'Olympique de Marseille',
    'brighton': 'Brighton & Hove Albion',
    'west ham': 'West Ham United',
    'newcastle': 'Newcastle United',
    'nottingham forest': 'Nottingham Forest',
    'sheffield utd': 'Sheffield United'
  };

  function aliasOf(name) {
    const key = normName(name);
    return TEAM_ALIASES[key] || null;
  }

  function bestSim(name, team) {
    const queries = [name];
    const al = aliasOf(name);
    if (al) {
      queries.push(al);
    }
    return queries.reduce(function (best, q) {
      return Math.max(best, teamNames(team).reduce(function (m, n) {
        return Math.max(m, similarity(q, n));
      }, 0));
    }, 0);
  }

  const NON_STANDARD_RE = /\b(zc|esports?|cyber|virtual|simulated|srl|volta|fifa|efootball|gt|h2h|gg|u1[789]|u2[0123]|ii|b|women|w|fem|femenino|ladies|reserves?)\b/i;

  function isNonStandardTeam(team, query) {
    if (!team) {
      return false;
    }
    if (team.sport && team.sport.slug && team.sport.slug !== 'football') {
      return true;
    }
    const qHas = NON_STANDARD_RE.test(String(query || ''));
    if (qHas) {
      return false;
    }
    if (team.gender === 'F') {
      return true;
    }
    return teamNames(team).some(function (n) {
      return NON_STANDARD_RE.test(String(n));
    });
  }

  function scoreTeamCandidate(query, team) {
    const sim = bestSim(query, team);
    const pop = Math.log10(1 + Math.max(0, Number(team && team.userCount) || 0)) * 0.08;
    const penalty = isNonStandardTeam(team, query) ? 0.55 : 0;
    return sim + pop - penalty;
  }

  async function fetchSearchInto(term, found) {
    const q = encodeURIComponent(term);
    const paths = ['/search/teams?q=' + q + '&page=0', '/search/all?q=' + q + '&page=0'];
    for (let i = 0; i < paths.length; i++) {
      const json = await getJson(paths[i], { optional: true });
      if (!json) {
        continue;
      }
      const before = found.size;
      (json.results || []).forEach(function (r) {
        const e = r && (r.entity || r);
        if (e && e.id && (!r.type || r.type === 'team')) {
          found.set(e.id, e);
        }
      });
      (json.teams || []).forEach(function (e) {
        if (e && e.id) {
          found.set(e.id, e);
        }
      });
      if (found.size > before) {
        break;
      }
    }
  }

  async function searchTeamCandidates(name, limit) {
    const found = new Map();
    const al = aliasOf(name);
    if (al) {
      await fetchSearchInto(al, found);
    }
    await fetchSearchInto(name, found);

    // Nếu kết quả chỉ toàn đội ảo/ít người theo dõi và tên có >= 2 từ, thử thêm từ đầu tiên (VD: "Inter Milan" -> "Inter").
    const hasMajor = Array.from(found.values()).some(function (e) {
      return (!e.sport || e.sport.slug === 'football') && !isNonStandardTeam(e, name) && (e.userCount || 0) >= 5000;
    });
    const words = normName(name).split(' ').filter(Boolean);
    if (!hasMajor && words.length >= 2 && words[0].length >= 4) {
      await fetchSearchInto(words[0], found);
    }

    const list = Array.from(found.values()).filter(function (e) {
      return !e.sport || e.sport.slug === 'football';
    });
    if (!list.length) {
      throw new DataError(SOURCE + ': không tìm thấy đội "' + name + '"');
    }
    list.sort(function (a, b) {
      return scoreTeamCandidate(name, b) - scoreTeamCandidate(name, a);
    });
    const matched = list.filter(function (e) {
      return bestSim(name, e) >= 0.34;
    });
    if (!matched.length) {
      throw new DataError(SOURCE + ': không khớp được tên đội "' + name + '" (gần nhất: ' + list[0].name + ')');
    }
    return matched.slice(0, limit || 5);
  }

  async function searchTeam(name) {
    const cands = await searchTeamCandidates(name, 1);
    return cands[0];
  }

  /* ---------------- Chuẩn hóa trận đấu ---------------- */
  function num(v) {
    return typeof v === 'number' && Number.isFinite(v) ? v : null;
  }

  function ftGoals(score) {
    const p1 = num(score && score.period1);
    const p2 = num(score && score.period2);
    if (p1 != null && p2 != null) {
      return p1 + p2;
    }
    if (num(score && score.normaltime) != null) {
      return score.normaltime;
    }
    return num(score && score.current);
  }

  function normalizeEvent(e) {
    const hs = e.homeScore || {};
    const as = e.awayScore || {};
    const ut = (e.tournament && e.tournament.uniqueTournament) || {};
    return {
      eventId: e.id,
      ts: e.startTimestamp,
      tournamentId: ut.id || null,
      tournamentName: ut.name || (e.tournament && e.tournament.name) || '',
      homeId: e.homeTeam && e.homeTeam.id,
      awayId: e.awayTeam && e.awayTeam.id,
      homeName: e.homeTeam && e.homeTeam.name,
      awayName: e.awayTeam && e.awayTeam.name,
      hFT: ftGoals(hs),
      aFT: ftGoals(as),
      hH1: num(hs.period1),
      aH1: num(as.period1),
      hH2: num(hs.period2),
      aH2: num(as.period2),
      hCr: null,
      aCr: null,
      hCr1: null,
      aCr1: null
    };
  }

  function isUsableFinished(e) {
    if (!e || !e.status || e.status.type !== 'finished') {
      return false;
    }
    const n = normalizeEvent(e);
    return n.hFT != null && n.aFT != null;
  }

  async function getFinishedEvents(teamId, enough) {
    const map = new Map();
    for (let p = 0; p < MAX_PAGES; p++) {
      const json = await getJson('/team/' + teamId + '/events/last/' + p, { optional: p > 0 });
      if (!json) {
        break;
      }
      (json.events || []).forEach(function (e) {
        if (isUsableFinished(e)) {
          map.set(e.id, e);
        }
      });
      const sorted = Array.from(map.values()).sort(function (a, b) { return b.startTimestamp - a.startTimestamp; });
      if (enough(sorted) || !json.hasNextPage) {
        return sorted;
      }
      await sleep(150);
    }
    return Array.from(map.values()).sort(function (a, b) { return b.startTimestamp - a.startTimestamp; });
  }

  function mostFrequentTournament(events) {
    const count = {};
    events.slice(0, 30).forEach(function (e) {
      const ut = e.tournament && e.tournament.uniqueTournament;
      if (ut && ut.id) {
        count[ut.id] = count[ut.id] || { id: ut.id, name: ut.name, n: 0 };
        count[ut.id].n++;
      }
    });
    const arr = Object.keys(count).map(function (k) { return count[k]; }).sort(function (a, b) { return b.n - a.n; });
    return arr[0] || null;
  }

  async function primaryLeague(teamId, events) {
    const json = await getJson('/team/' + teamId, { optional: true });
    const p = json && json.team && json.team.primaryUniqueTournament;
    if (p && p.id) {
      return { id: p.id, name: p.name, source: 'team.primaryUniqueTournament' };
    }
    const f = mostFrequentTournament(events);
    return f ? { id: f.id, name: f.name, source: 'giải xuất hiện nhiều nhất trong 30 trận gần nhất' } : null;
  }

  /* ---------------- Phạt góc ---------------- */
  function cornerOf(stats, period) {
    const block = (stats.statistics || []).find(function (s) { return s.period === period; });
    if (!block) {
      return null;
    }
    for (let i = 0; i < (block.groups || []).length; i++) {
      const items = block.groups[i].statisticsItems || [];
      for (let j = 0; j < items.length; j++) {
        const it = items[j];
        if (it.key === 'cornerKicks' || it.name === 'Corner kicks') {
          const h = num(it.homeValue) != null ? it.homeValue : parseFloat(it.home);
          const a = num(it.awayValue) != null ? it.awayValue : parseFloat(it.away);
          if (Number.isFinite(h) && Number.isFinite(a)) {
            return { h: h, a: a };
          }
        }
      }
    }
    return null;
  }

  async function attachCorners(matches, onProgress) {
    const queue = matches.slice();
    let done = 0;
    async function worker() {
      while (queue.length) {
        const m = queue.shift();
        const stats = await getJson('/event/' + m.eventId + '/statistics', { optional: true, permanent: true });
        if (stats) {
          const all = cornerOf(stats, 'ALL');
          const h1 = cornerOf(stats, '1ST');
          if (all) {
            m.hCr = all.h;
            m.aCr = all.a;
          }
          if (h1) {
            m.hCr1 = h1.h;
            m.aCr1 = h1.a;
          }
        }
        done++;
        if (onProgress && done % 5 === 0) {
          onProgress('📐 Phạt góc: ' + done + '/' + matches.length + ' trận');
        }
      }
    }
    await Promise.all([worker(), worker(), worker()]);
  }

  /* ---------------- Ngữ cảnh ---------------- */
  async function missingPlayers(eventId, homeIsEventHome) {
    const json = await getJson('/event/' + eventId + '/lineups', { optional: true });
    if (!json) {
      return null;
    }
    function list(side) {
      return ((json[side] && json[side].missingPlayers) || []).map(function (mp) {
        const name = mp.player && (mp.player.shortName || mp.player.name);
        const type = mp.type ? ' (' + mp.type + ')' : '';
        return name ? name + type : null;
      }).filter(Boolean);
    }
    return homeIsEventHome
      ? { home: list('home'), away: list('away') }
      : { home: list('away'), away: list('home') };
  }

  function restDays(lastEvent, refTs) {
    if (!lastEvent || !refTs) {
      return null;
    }
    return Math.round(((refTs - lastEvent.startTimestamp) / 86400) * 10) / 10;
  }

  /* ---------------- Xác định trận ---------------- */
  async function resolveMatch(query, log) {
    if (query.eventId) {
      const json = await getJson('/event/' + encodeURIComponent(query.eventId));
      const ev = json && json.event;
      if (!ev || !ev.homeTeam || !ev.awayTeam) {
        throw new DataError(SOURCE + ': event ' + query.eventId + ' không có dữ liệu đội');
      }
      log('🔗 Dùng Sofascore event ' + ev.id + ': ' + ev.homeTeam.name + ' vs ' + ev.awayTeam.name);
      return { event: ev, home: ev.homeTeam, away: ev.awayTeam, homeIsEventHome: true };
    }
    if (!query.homeName || !query.awayName) {
      throw new DataError('Thiếu tên đội nhà/khách để tra ' + SOURCE + ' (nhập tay trong popup hoặc nhập Sofascore Event ID)');
    }
    const homeCands = await searchTeamCandidates(query.homeName, 3);
    for (let i = 0; i < homeCands.length; i++) {
      const candHome = homeCands[i];
      const next = await getJson('/team/' + candHome.id + '/events/next/0', { optional: true });
      const candidates = ((next && next.events) || []).map(function (e) {
        const opp = e.homeTeam.id === candHome.id ? e.awayTeam : e.homeTeam;
        return { e: e, opp: opp, sim: bestSim(query.awayName, opp) };
      }).filter(function (c) { return c.sim >= 0.34; })
        .sort(function (a, b) { return b.sim - a.sim || a.e.startTimestamp - b.e.startTimestamp; });

      if (candidates.length) {
        const c = candidates[0];
        log('🔎 ' + query.homeName + ' → ' + candHome.name + ' (id ' + candHome.id + ')');
        log('📅 Trận sắp tới trên ' + SOURCE + ': ' + c.e.homeTeam.name + ' vs ' + c.e.awayTeam.name + ' (event ' + c.e.id + ')');
        return { event: c.e, home: candHome, away: c.opp, homeIsEventHome: c.e.homeTeam.id === candHome.id };
      }
    }

    // Fallback 2 chiều: tra từ lịch sắp tới của đội khách để bắt đúng cặp đấu thật.
    const awayCands = await searchTeamCandidates(query.awayName, 3);
    for (let i = 0; i < awayCands.length; i++) {
      const candAway = awayCands[i];
      const next = await getJson('/team/' + candAway.id + '/events/next/0', { optional: true });
      const candidates = ((next && next.events) || []).map(function (e) {
        const opp = e.homeTeam.id === candAway.id ? e.awayTeam : e.homeTeam;
        return { e: e, opp: opp, sim: bestSim(query.homeName, opp) };
      }).filter(function (c) { return c.sim >= 0.34; })
        .sort(function (a, b) { return b.sim - a.sim || a.e.startTimestamp - b.e.startTimestamp; });

      if (candidates.length) {
        const c = candidates[0];
        log('🔎 ' + query.awayName + ' → ' + candAway.name + ' (id ' + candAway.id + ')');
        log('📅 Trận sắp tới (tìm qua đội khách): ' + c.e.homeTeam.name + ' vs ' + c.e.awayTeam.name + ' (event ' + c.e.id + ')');
        return { event: c.e, home: c.opp, away: candAway, homeIsEventHome: c.e.homeTeam.id === c.opp.id };
      }
    }

    const home = homeCands[0];
    const away = awayCands[0];
    log('🔎 ' + query.homeName + ' → ' + home.name + ' (id ' + home.id + ')');
    log('🔎 ' + query.awayName + ' → ' + away.name + ' (id ' + away.id + ') — không thấy trận sắp tới trên ' + SOURCE);
    return { event: null, home: home, away: away, homeIsEventHome: true };
  }

  /* ---------------- API chính ---------------- */
  async function fetchMatchData(query, opts) {
    const options = opts || {};
    const log = options.onProgress || function () {};
    const sources = [];

    const resolved = await resolveMatch(query, log);
    const H = resolved.home;
    const A = resolved.away;
    const ev = resolved.event;
    sources.push(SOURCE + ' team ' + H.id + ' / ' + A.id + (ev ? ' / event ' + ev.id : ''));

    log('📥 Lấy lịch sử ' + H.name + '...');
    let homeLeague = await primaryLeague(H.id, []);
    const homeEventsRaw = await getFinishedEvents(H.id, function (list) {
      if (list.length < 40) {
        return false;
      }
      return homeLeague ? list.filter(function (e) {
        return e.homeTeam.id === H.id && e.tournament && e.tournament.uniqueTournament && e.tournament.uniqueTournament.id === homeLeague.id;
      }).length >= VENUE_MAX : true;
    });
    if (!homeLeague) {
      homeLeague = await primaryLeague(H.id, homeEventsRaw);
    }

    log('📥 Lấy lịch sử ' + A.name + '...');
    let awayLeague = await primaryLeague(A.id, []);
    const awayEventsRaw = await getFinishedEvents(A.id, function (list) {
      if (list.length < 40) {
        return false;
      }
      return awayLeague ? list.filter(function (e) {
        return e.awayTeam.id === A.id && e.tournament && e.tournament.uniqueTournament && e.tournament.uniqueTournament.id === awayLeague.id;
      }).length >= VENUE_MAX : true;
    });
    if (!awayLeague) {
      awayLeague = await primaryLeague(A.id, awayEventsRaw);
    }

    const homeAll = homeEventsRaw.map(normalizeEvent);
    const awayAll = awayEventsRaw.map(normalizeEvent);

    if (homeAll.length < REQUIRED_RECENT) {
      throw new DataError(SOURCE + ': chỉ lấy được ' + homeAll.length + '/' + REQUIRED_RECENT + ' trận gần nhất của ' + H.name);
    }
    if (awayAll.length < REQUIRED_RECENT) {
      throw new DataError(SOURCE + ': chỉ lấy được ' + awayAll.length + '/' + REQUIRED_RECENT + ' trận gần nhất của ' + A.name);
    }

    const homeLast10 = homeAll.slice(0, REQUIRED_RECENT);
    const awayLast10 = awayAll.slice(0, REQUIRED_RECENT);
    const homeVenue = homeLeague ? homeAll.filter(function (m) {
      return m.homeId === H.id && m.tournamentId === homeLeague.id;
    }).slice(0, VENUE_MAX) : [];
    const awayVenue = awayLeague ? awayAll.filter(function (m) {
      return m.awayId === A.id && m.tournamentId === awayLeague.id;
    }).slice(0, VENUE_MAX) : [];

    const h2hMap = new Map();
    if (ev) {
      const h2hPaths = [];
      if (ev.customId) {
        h2hPaths.push('/event/' + encodeURIComponent(ev.customId) + '/h2h/events');
      }
      h2hPaths.push('/event/' + encodeURIComponent(ev.id) + '/h2h/events');
      for (let i = 0; i < h2hPaths.length; i++) {
        const h2hJson = await getJson(h2hPaths[i], { optional: true });
        if (h2hJson && Array.isArray(h2hJson.events) && h2hJson.events.length) {
          h2hJson.events.forEach(function (e) {
            if (isUsableFinished(e)) {
              const m = normalizeEvent(e);
              const pair = (m.homeId === H.id && m.awayId === A.id) || (m.homeId === A.id && m.awayId === H.id);
              if (pair) {
                h2hMap.set(m.eventId, m);
              }
            }
          });
          if (h2hMap.size >= H2H_MAX) {
            break;
          }
        }
      }
    }
    homeAll.concat(awayAll).forEach(function (m) {
      const pair = (m.homeId === H.id && m.awayId === A.id) || (m.homeId === A.id && m.awayId === H.id);
      if (pair) {
        h2hMap.set(m.eventId, m);
      }
    });
    const h2h = Array.from(h2hMap.values()).sort(function (a, b) { return b.ts - a.ts; }).slice(0, H2H_MAX);

    // Phạt góc: chỉ lấy khi bảng kèo có kèo góc.
    if (options.needCorners) {
      const uniq = new Map();
      homeLast10.concat(awayLast10, homeVenue, awayVenue, h2h).forEach(function (m) {
        uniq.set(m.eventId, m);
      });
      log('📐 Lấy thống kê phạt góc ' + uniq.size + ' trận...');
      await attachCorners(Array.from(uniq.values()), log);
      // đồng bộ dữ liệu góc cho các bản sao cùng eventId
      const byId = {};
      uniq.forEach(function (m) { byId[m.eventId] = m; });
      [homeLast10, awayLast10, homeVenue, awayVenue, h2h].forEach(function (arr) {
        arr.forEach(function (m) {
          const src = byId[m.eventId];
          if (src && src !== m) {
            m.hCr = src.hCr;
            m.aCr = src.aCr;
            m.hCr1 = src.hCr1;
            m.aCr1 = src.aCr1;
          }
        });
      });
    }

    // Ngữ cảnh
    let isCup = null;
    let competition = null;
    let kickoffTs = null;
    let missing = null;
    if (ev) {
      const ut = ev.tournament && ev.tournament.uniqueTournament;
      competition = ut ? ut.name : (ev.tournament && ev.tournament.name) || null;
      kickoffTs = ev.startTimestamp || null;
      if (ut && (homeLeague || awayLeague)) {
        isCup = !((homeLeague && ut.id === homeLeague.id) || (awayLeague && ut.id === awayLeague.id));
      }
      log('🩹 Lấy danh sách vắng mặt...');
      missing = await missingPlayers(ev.id, resolved.homeIsEventHome);
    }
    const refTs = kickoffTs || Math.floor(Date.now() / 1000);

    return {
      source: SOURCE,
      sources: sources,
      fetchedAt: Date.now(),
      event: ev ? { id: ev.id, startTimestamp: kickoffTs, competition: competition } : null,
      isCup: isCup,
      home: {
        id: H.id,
        name: H.name,
        league: homeLeague,
        last10: homeLast10,
        venue: homeVenue,
        restDays: restDays(homeEventsRaw[0], refTs),
        missing: missing ? missing.home : null
      },
      away: {
        id: A.id,
        name: A.name,
        league: awayLeague,
        last10: awayLast10,
        venue: awayVenue,
        restDays: restDays(awayEventsRaw[0], refTs),
        missing: missing ? missing.away : null
      },
      h2h: h2h
    };
  }

  g.AB_DataFetcher = {
    fetchMatchData: fetchMatchData,
    DataError: DataError,
    _normName: normName,
    _similarity: similarity,
    _scoreTeamCandidate: scoreTeamCandidate,
    _isNonStandardTeam: isNonStandardTeam
  };
})(typeof globalThis !== 'undefined' ? globalThis : self);
