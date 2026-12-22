/* AutoBet-100-Pro — market-map.js
 * Bảng ánh xạ data-testid chuẩn giữa tên kèo tiếng Việt và mã DOM nhà cái.
 * Dùng chung cho content script (window) và service worker (importScripts).
 */
(function (g) {
  'use strict';
  if (g.AB_MARKET_MAP) return;

  const TAB = 'MarketLayoutRowAndColContainerTabs-';
  const CARD = 'ExhaustiveMarketCardWrapper-';

  const MARKETS = [
    { key: 'AH_FT', label: 'Cược Chấp FT', card: CARD + 'ah', tab: null, mkts: ['ah'] },
    { key: 'AH_H1', label: 'Cược Chấp H1', card: CARD + 'ah_1st', tab: null, mkts: ['ah_1st'] },
    { key: 'AH_H2', label: 'Cược Chấp H2', card: CARD + 'ah_2nd', tab: null, mkts: ['ah_2nd'] },
    { key: 'OU_FT', label: 'Tổng Số Bàn Thắng FT', card: CARD + 'ou', tab: null, mkts: ['ou'] },
    { key: 'OU_H1', label: 'Tổng Số Bàn Thắng H1', card: CARD + 'ou_1st', tab: null, mkts: ['ou_1st'] },
    { key: 'OU_H2', label: 'Tổng Số Bàn Thắng H2', card: CARD + 'ou_2nd', tab: null, mkts: ['ou_2nd'] },
    { key: 'TEAM_OU_FT', label: 'Tổng Bàn Thắng Của Đội FT', card: CARD + 'ou-grouped', tab: null, mkts: ['h-ou', 'a-ou'] },
    { key: 'TEAM_OU_H1', label: 'Tổng Bàn Thắng Của Đội H1', card: CARD + 'ou_1st-grouped', tab: null, mkts: ['h-ou_1st', 'a-ou_1st'] },
    { key: 'DC_FT', label: 'Cơ Hội Kép FT', card: CARD + 'dc_group-grouped', tab: TAB + 'dc', mkts: ['dc'] },
    { key: 'CLS', label: 'Đội Giữ Sạch Lưới', card: CARD + 'cls-grouped', tab: null, mkts: ['h-cls', 'a-cls'] },
    { key: 'TSIBH', label: 'Đội Ghi Bàn Cả 2 Hiệp', card: CARD + 'tsibh-grouped', tab: null, mkts: ['h-tsibh', 'a-tsibh'] },
    { key: 'BTTS_FT', label: 'Cả Hai Đội Đều Ghi Bàn FT', card: CARD + 'btts_group-grouped', tab: TAB + 'btts', mkts: ['btts'] },
    { key: 'BTTS_H1', label: 'Cả Hai Đội Đều Ghi Bàn H1', card: CARD + 'btts_group-grouped', tab: TAB + 'btts_1st', mkts: ['btts_1st'] },
    { key: 'BTTS_H2', label: 'Cả Hai Đội Đều Ghi Bàn H2', card: CARD + 'btts_group-grouped', tab: TAB + 'btts_2nd', mkts: ['btts_2nd'] },
    { key: 'CR_FT', label: 'Phạt Góc Tài/Xỉu FT', card: CARD + 'ou#cr_group-grouped', tab: TAB + 'ou#cr', mkts: ['ou#cr'] },
    { key: 'CR_H1', label: 'Phạt Góc Tài/Xỉu H1', card: CARD + 'ou#cr_group-grouped', tab: TAB + 'ou_1st#cr', mkts: ['ou_1st#cr'] },
    { key: 'TEAM_CR_FT', label: 'Phạt Góc Của Đội FT', card: CARD + 'ou#cr-grouped', tab: null, mkts: ['h-ou#cr', 'a-ou#cr'] }
  ];

  const BY_MKT = {};
  MARKETS.forEach(function (m) {
    m.mkts.forEach(function (mkt) {
      BY_MKT[mkt] = m;
    });
  });

  // Các thẻ bị bỏ qua khi quét (Tỷ số chính xác, Người ghi bàn).
  const SKIP_CARD_PATTERNS = ['-cs_group', '-scop-'];

  function periodOf(mkt) {
    if (/_1st/.test(mkt)) {
      return 'H1';
    }
    if (/_2nd/.test(mkt)) {
      return 'H2';
    }
    return 'FT';
  }

  function fmtLine(line, signed) {
    if (line == null || line === 'nonK') {
      return '';
    }
    const n = parseFloat(String(line).replace(',', '.'));
    if (!Number.isFinite(n)) {
      return String(line);
    }
    if (signed && n > 0) {
      return '+' + n;
    }
    return String(n);
  }

  function describe(mkt, side, line, names) {
    const H = (names && names.home) || 'Đội nhà';
    const A = (names && names.away) || 'Đội khách';
    const P = periodOf(mkt);
    const ou = side === 'ov' ? 'Tài' : side === 'ud' ? 'Xỉu' : side;
    const yn = side === 'y' ? 'Có' : side === 'n' ? 'Không' : side;
    const team = mkt.charAt(0) === 'h' && mkt.charAt(1) === '-' ? H : A;

    if (mkt === 'ah' || mkt === 'ah_1st' || mkt === 'ah_2nd') {
      const t = side === 'h' ? H : side === 'a' ? A : side;
      return 'Chấp ' + P + ': ' + t + ' ' + fmtLine(line, true);
    }
    if (mkt === 'ou' || mkt === 'ou_1st' || mkt === 'ou_2nd') {
      return 'Tổng bàn ' + P + ': ' + ou + ' ' + fmtLine(line);
    }
    if (mkt === 'h-ou' || mkt === 'a-ou' || mkt === 'h-ou_1st' || mkt === 'a-ou_1st') {
      return team + ' – Bàn thắng ' + P + ': ' + ou + ' ' + fmtLine(line);
    }
    if (mkt === 'dc') {
      if (side === 'h-d') {
        return 'Cơ hội kép FT: ' + H + ' hoặc Hòa';
      }
      if (side === 'a-d') {
        return 'Cơ hội kép FT: ' + A + ' hoặc Hòa';
      }
      if (side === 'h-a') {
        return 'Cơ hội kép FT: ' + H + ' hoặc ' + A;
      }
      return 'Cơ hội kép FT: ' + side;
    }
    if (mkt === 'h-cls' || mkt === 'a-cls') {
      return team + ' giữ sạch lưới: ' + yn;
    }
    if (mkt === 'h-tsibh' || mkt === 'a-tsibh') {
      return team + ' ghi bàn cả 2 hiệp: ' + yn;
    }
    if (mkt === 'btts' || mkt === 'btts_1st' || mkt === 'btts_2nd') {
      return 'Cả hai đội ghi bàn ' + P + ': ' + yn;
    }
    if (mkt === 'ou#cr' || mkt === 'ou_1st#cr') {
      return 'Phạt góc ' + P + ': ' + ou + ' ' + fmtLine(line);
    }
    if (mkt === 'h-ou#cr' || mkt === 'a-ou#cr') {
      return team + ' – Phạt góc FT: ' + ou + ' ' + fmtLine(line);
    }
    return mkt + ' | ' + side + ' | ' + line;
  }

  g.AB_MARKET_MAP = {
    MARKETS: MARKETS,
    BY_MKT: BY_MKT,
    SKIP_CARD_PATTERNS: SKIP_CARD_PATTERNS,
    isSupported: function (mkt) {
      return Object.prototype.hasOwnProperty.call(BY_MKT, mkt);
    },
    cardFor: function (mkt) {
      return BY_MKT[mkt] ? BY_MKT[mkt].card : null;
    },
    tabFor: function (mkt) {
      return BY_MKT[mkt] ? BY_MKT[mkt].tab : null;
    },
    periodOf: periodOf,
    describe: describe
  };
})(typeof globalThis !== 'undefined' ? globalThis : self);
