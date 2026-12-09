/**
 * 국장 단타 · 매매전략 — 네이버 금융 조회 + 지표 계산 (Vercel Serverless 공용 모듈)
 *
 * 원본: mini-apps/hubbox/stock_api.py 를 그대로 옮기고 5분봉 단타 판정을 조금 더 다듬었다.
 *  - 정규장(09:00~15:30) 5분봉만 사용한다. (시간외 단일가 봉은 VWAP·EMA를 흐린다)
 *  - 단타 판정 화면용으로 5분봉 시계열(가격/VWAP/EMA)을 함께 돌려준다.
 */
import { STOCKS } from './stocklist.mjs';

const KST_MS = 9 * 60 * 60 * 1000;
const HDRS = {
  'User-Agent':
    'Mozilla/5.0 (Linux; Android 14; SM-S918N) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
  Referer: 'https://m.stock.naver.com/',
  Accept: 'application/json',
};

/* ------------------------------------------------------------------ 시간(KST) */

function kstNow() {
  return new Date(Date.now() + KST_MS);
}
function kstParts() {
  const d = kstNow();
  return {
    y: d.getUTCFullYear(),
    m: d.getUTCMonth() + 1,
    d: d.getUTCDate(),
    hh: d.getUTCHours(),
    mi: d.getUTCMinutes(),
    dow: d.getUTCDay(),
  };
}
function kstYmd() {
  const p = kstParts();
  return `${p.y}${String(p.m).padStart(2, '0')}${String(p.d).padStart(2, '0')}`;
}
function isMarketHours() {
  const p = kstParts();
  const hhmm = p.hh * 100 + p.mi;
  return p.dow >= 1 && p.dow <= 5 && hhmm >= 830 && hhmm <= 1540;
}

/* ------------------------------------------------------------------ 캐시 */

const cache = (globalThis.__krScalpCache ||= new Map());

function cacheGet(key, ttlSec) {
  const hit = cache.get(key);
  if (!hit) return null;
  if (Date.now() > hit.exp) {
    cache.delete(key);
    return null;
  }
  return hit.v;
}
function cacheSet(key, value, ttlSec) {
  if (cache.size > 600) cache.clear();
  cache.set(key, { v: value, exp: Date.now() + ttlSec * 1000 });
  return value;
}

/* ------------------------------------------------------------------ 숫자 유틸 */

export function num(v, dflt = 0) {
  if (v === null || v === undefined) return dflt;
  if (typeof v === 'number') return Number.isFinite(v) ? v : dflt;
  const s = String(v).replace(/,/g, '').replace(/원/g, '').replace(/%/g, '').trim();
  if (s === '' || s === '-' || s === 'N/A' || s === 'null') return dflt;
  const n = Number(s);
  return Number.isFinite(n) ? n : dflt;
}

function tickSize(p) {
  if (p < 2000) return 1;
  if (p < 5000) return 5;
  if (p < 20000) return 10;
  if (p < 50000) return 50;
  if (p < 200000) return 100;
  if (p < 500000) return 500;
  return 1000;
}

/** 호가 단위로 맞춘 정수 가격 */
function rt(p, mode = 'near') {
  if (!p || p <= 0) return 0;
  const t = tickSize(p);
  let v;
  if (mode === 'down') v = Math.floor(p / t) * t;
  else if (mode === 'up') v = Math.ceil(p / t) * t;
  else v = Math.round(p / t) * t;
  return Math.round(v);
}

const won = (v) => `${Math.round(v).toLocaleString('ko-KR')}원`;
const comma = (v) => Math.round(v).toLocaleString('ko-KR');

/* ------------------------------------------------------------------ 종목 사전 */

export function findStock(code) {
  const c = String(code || '').toUpperCase();
  for (const r of STOCKS) if (r[0] === c) return { code: r[0], name: r[1], market: r[2], type: r[3] };
  return null;
}

export function searchLocal(q, limit = 8) {
  const raw = String(q || '').trim();
  if (!raw) return [];
  const Q = raw.toUpperCase();
  const scored = [];
  for (let pos = 0; pos < STOCKS.length; pos++) {
    const [code, name, market, typ] = STOCKS[pos];
    const NAME = name.toUpperCase();
    let score = null;
    if (code === Q) score = 0;
    else if (name === raw) score = 1;
    else if (NAME === Q) score = 1.2;
    else if (NAME.startsWith(Q)) score = 2;
    else if (NAME.includes(Q)) score = 3;
    else if (Q.length >= 3 && code.startsWith(Q)) score = 4;
    if (score === null) continue;
    if (/(우B|우C|우)$/.test(name)) score += 0.6; // 우선주는 살짝 뒤로
    if (typ === 'etf' || typ === 'etn') score += 0.3;
    scored.push([score, pos, name.length, code, name, market, typ]);
  }
  scored.sort((a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2] || (a[3] < b[3] ? -1 : 1));
  return scored.slice(0, limit).map(([, , , code, name, market, type]) => ({ code, name, market, type }));
}

/* ------------------------------------------------------------------ 외부 조회 */

async function getJson(url, timeout = 7000) {
  const res = await fetch(url, { headers: HDRS, signal: AbortSignal.timeout(timeout) });
  if (!res.ok) {
    const err = new Error(`naver-http-${res.status}`);
    err.status = res.status;
    throw err;
  }
  return res.json();
}

function toQuote(x) {
  const price = num(x.closePrice);
  if (price <= 0) return null;
  const chg = num(x.compareToPreviousClosePrice);
  const ext = x.stockExchangeType || {};
  const eng = String(ext.nameEng || '').toUpperCase();
  const market = eng === 'KOSPI' ? 'KOSPI' : eng === 'KOSDAQ' ? 'KOSDAQ' : ext.code === 'KS' ? 'KOSPI' : 'KOSDAQ';
  return {
    code: x.itemCode,
    name: x.stockName || '',
    price: Math.round(price),
    change: Math.round(chg),
    changePct: Math.round(num(x.fluctuationsRatio) * 100) / 100,
    market,
    status: x.marketStatus || '',
    tradedAt: x.localTradedAt || '',
    prevClose: Math.round(price - chg),
    dayOpen: Math.round(num(x.openPrice) || 0),
    dayHigh: Math.round(num(x.highPrice) || 0),
    dayLow: Math.round(num(x.lowPrice) || 0),
    volume: Math.round(num(x.accumulatedTradingVolume) || 0),
  };
}

export async function getQuote(code) {
  const key = `q:${code}`;
  const ttl = isMarketHours() ? 15 : 120;
  const hit = cacheGet(key, ttl);
  if (hit) return hit;
  const d = await getJson(`https://polling.finance.naver.com/api/realtime/domestic/stock/${code}`);
  const first = (d.datas || [])[0];
  if (!first) {
    const e = new Error('notfound');
    e.code = 'notfound';
    throw e;
  }
  const q = toQuote(first);
  if (!q) throw new Error('quote-no-price');
  return cacheSet(key, q, ttl);
}

export async function getQuotes(codes) {
  const ttl = isMarketHours() ? 20 : 180;
  const out = {};
  const miss = [];
  for (const c of codes) {
    const hit = cacheGet(`q:${c}`, ttl);
    if (hit) out[c] = hit;
    else miss.push(c);
  }
  if (miss.length) {
    try {
      const d = await getJson(
        `https://polling.finance.naver.com/api/realtime/domestic/stock/${miss.join(',')}`
      );
      for (const x of d.datas || []) {
        const q = toQuote(x);
        if (!q) continue;
        out[q.code] = q;
        cacheSet(`q:${q.code}`, q, ttl);
      }
    } catch {
      /* 일부 실패는 빈 값으로 두고 계속 */
    }
  }
  return out;
}

/** 일봉 OHLC — 150일 창에서 60봉 이상, 모자라면 400일로 재시도 */
export async function getBars(code, ttl = 180) {
  const key = `c:${code}`;
  const hit = cacheGet(key, ttl);
  if (hit && hit.length >= 60) return hit;
  let bars = [];
  for (const days of [150, 400]) {
    const end = new Date(kstNow().getTime());
    const start = new Date(end.getTime() - days * 86400000);
    const ymd = (d) =>
      `${d.getUTCFullYear()}${String(d.getUTCMonth() + 1).padStart(2, '0')}${String(d.getUTCDate()).padStart(2, '0')}`;
    const url =
      `https://api.stock.naver.com/chart/domestic/item/${code}/day` +
      `?startDateTime=${ymd(start)}&endDateTime=${ymd(end)}`;
    let rows = [];
    try {
      rows = await getJson(url);
    } catch {
      rows = [];
    }
    bars = [];
    for (const r of rows || []) {
      const c = num(r.closePrice);
      if (c <= 0) continue;
      bars.push({
        d: String(r.localDate),
        o: num(r.openPrice) || c,
        h: num(r.highPrice) || c,
        l: num(r.lowPrice) || c,
        c,
        v: num(r.accumulatedTradingVolume),
      });
    }
    if (bars.length >= 60) break;
  }
  if (bars.length) cacheSet(key, bars, ttl);
  return bars;
}

/** 최근 7일 5분봉 (정규장 09:00~15:30만 — 장 초반에도 전일 봉과 이어서 EMA 9/21 계산) */
export async function getMinute5(code, ttl = 60) {
  const key = `m5:${code}`;
  const hit = cacheGet(key, ttl);
  if (hit) return hit;
  const now = new Date(Date.now() + 9 * 3600 * 1000); // KST
  const from = new Date(now.getTime() - 7 * 86400 * 1000);
  const fmt = (d) =>
    `${d.getUTCFullYear()}${String(d.getUTCMonth() + 1).padStart(2, '0')}${String(d.getUTCDate()).padStart(2, '0')}`;
  const url = `https://api.stock.naver.com/chart/domestic/item/${code}/minute5?startDateTime=${fmt(from)}090000&endDateTime=${fmt(now)}153000`;
  const raw = await getJson(url, 7000);
  const bars = [];
  for (const row of raw || []) {
    const dt = String(row.localDateTime || '');
    if (dt.length < 12) continue;
    const hhmm = Number(dt.slice(8, 12));
    if (hhmm < 900 || hhmm > 1530) continue; // 시간외 단일가 제외
    const c = num(row.currentPrice);
    if (c <= 0) continue;
    bars.push({
      dt,
      o: num(row.openPrice) || c,
      h: num(row.highPrice) || c,
      l: num(row.lowPrice) || c,
      c,
      v: num(row.accumulatedTradingVolume),
    });
  }
  cacheSet(key, bars, ttl);
  return bars;
}

/** 최근 5거래일 외국인·기관 순매수 수급 (네이버 금융 integration API) */
export async function getInvestorTrend(code, ttl = 180) {
  const key = `inv:${code}`;
  const hit = cacheGet(key, ttl);
  if (hit) return hit;
  try {
    const d = await getJson(`https://m.stock.naver.com/api/stock/${code}/integration`, 5000);
    const rows = Array.isArray(d.dealTrendInfos) ? d.dealTrendInfos.slice(0, 5) : [];
    if (!rows.length) return null;
    let foreign5 = 0;
    let organ5 = 0;
    for (const r of rows) {
      foreign5 += num(r.foreignerPureBuyQuant, 0);
      organ5 += num(r.organPureBuyQuant, 0);
    }
    const latest = rows[0];
    const out = {
      days: rows.length,
      latestDate: String(latest.bizdate || ''),
      foreignLatest: Math.round(num(latest.foreignerPureBuyQuant, 0)),
      organLatest: Math.round(num(latest.organPureBuyQuant, 0)),
      foreign5: Math.round(foreign5),
      organ5: Math.round(organ5),
    };
    return cacheSet(key, out, ttl);
  } catch {
    return null;
  }
}

/* ------------------------------------------------------------------ 지표 */

function sma(vals, n) {
  if (vals.length < n) return null;
  let s = 0;
  for (let i = vals.length - n; i < vals.length; i++) s += vals[i];
  return s / n;
}

function rsiWilder(closes, n = 14) {
  if (closes.length < n + 1) return null;
  let ag = 0;
  let al = 0;
  for (let i = 1; i <= n; i++) {
    const d = closes[i] - closes[i - 1];
    ag += Math.max(d, 0);
    al += Math.max(-d, 0);
  }
  ag /= n;
  al /= n;
  for (let i = n + 1; i < closes.length; i++) {
    const d = closes[i] - closes[i - 1];
    ag = (ag * (n - 1) + Math.max(d, 0)) / n;
    al = (al * (n - 1) + Math.max(-d, 0)) / n;
  }
  if (al === 0) return 100;
  return 100 - 100 / (1 + ag / al);
}

function atrWilder(highs, lows, closes, n = 14) {
  if (closes.length < n + 1) return null;
  const trs = [];
  for (let i = 1; i < closes.length; i++) {
    trs.push(
      Math.max(highs[i] - lows[i], Math.abs(highs[i] - closes[i - 1]), Math.abs(lows[i] - closes[i - 1]))
    );
  }
  if (trs.length < n) return null;
  let a = trs.slice(0, n).reduce((x, y) => x + y, 0) / n;
  for (let i = n; i < trs.length; i++) a = (a * (n - 1) + trs[i]) / n;
  return a;
}

function emaSeries(vals, n) {
  const out = new Array(vals.length).fill(null);
  if (vals.length < n) return out;
  const k = 2 / (n + 1);
  let e = vals.slice(0, n).reduce((a, b) => a + b, 0) / n;
  out[n - 1] = e;
  for (let i = n; i < vals.length; i++) {
    e = vals[i] * k + e * (1 - k);
    out[i] = e;
  }
  return out;
}

function calcEma(vals, n) {
  const s = emaSeries(vals, n);
  return s.length ? s[s.length - 1] : null;
}

/* ------------------------------------------------------------------ 일봉 전략 */

const STRATEGIES = {
  breakout: {
    badge: '추세 추종',
    tone: 'green',
    ratio: 2.2,
    name: '추세 돌파 · 돌파 추격 매수',
    action: '20일 고점 돌파 구간입니다. 추세에 올라타되 손절은 짧게, 1차 익절부터 분할로 챙기세요.',
  },
  pullback: {
    badge: '분할 매수 권장',
    tone: 'amber',
    ratio: 2.0,
    name: '상승 추세 눌림목 분할 매수',
    action: '이평선 정배열이 유지된 조정 구간입니다. 한 번에 사지 말고 2차 분할가까지 나눠 담는 편이 좋습니다.',
  },
  range: {
    badge: '분할 매수 권장',
    tone: 'amber',
    ratio: 1.8,
    name: '박스권 스윙 · 지지선 분할 전략',
    action: '뚜렷한 과열이나 급락 없이 20일 저점~고점 사이를 오가는 흐름입니다. 박스 하단 분할 매수, 상단 익절이 알맞습니다.',
  },
  overheat: {
    badge: '분할 익절 권장',
    tone: 'red',
    ratio: 1.2,
    name: '과열 구간 · 분할 익절 전략',
    action: '단기 과열 구간입니다. 신규 추격 매수는 위험하니, 보유 중이라면 1차 익절가부터 나눠 파는 쪽이 안전합니다.',
  },
  trend_hold: {
    badge: '눌림 대기',
    tone: 'blue',
    ratio: 2.0,
    name: '상승 추세 유지 · 이격 조정 대기',
    action: '추세는 위쪽이지만 20일선과의 거리가 벌어졌습니다. 지금 추격하기보다 20일선 부근까지 눌릴 때 나눠 담는 편이 좋습니다.',
  },
  rebound: {
    badge: '관망 후 확인',
    tone: 'blue',
    ratio: 1.8,
    name: '단기 반등 · 50일선 저항 확인',
    action: '하락 후 20일선을 되찾은 자리입니다. 50일선이 위에서 저항으로 버티고 있으니 돌파를 확인한 뒤 진입하는 편이 안전합니다.',
  },
  downtrend: {
    badge: '관망',
    tone: 'blue',
    ratio: 2.4,
    name: '하락 추세 · 신규 진입 관망',
    action: '20일선이 50일선 아래로 내려선 하락 추세입니다. 반등 확인 전에는 신규 진입을 미루고 지켜보는 편이 좋습니다.',
  },
  watch: {
    badge: '방향성 확인 후 진입 추천',
    tone: 'amber',
    ratio: 1.8,
    name: '박스권 / 관망 (Range · Watch)',
    action: '방향성이 뚜렷하지 않아 선부른 진입을 자제하는 구간입니다. 20일선 위 안착이나 고점 돌파를 확인한 뒤 들어가세요.',
  },
};

function decide(price, ma20, ma50, r, low20, high20) {
  const rng = high20 - low20;
  const pos = rng > 0 ? (price - low20) / rng : 0.5;
  let key;
  if (r !== null && r >= 70 && pos >= 0.85) key = 'overheat';
  else if (price >= high20 * 0.995 && ma20 && ma50 && ma20 > ma50 && price > ma20 && (r === null || (r >= 45 && r <= 78)))
    key = 'breakout';
  else if (ma20 && ma50 && price < ma20 && price < ma50 && ma20 < ma50 && (r === null || r < 48)) key = 'downtrend';
  else if (ma20 && price > ma20 * 0.97 && pos >= 0.8 && r !== null && r >= 65) key = 'overheat';
  else if (ma20 && ma50 && ma20 > ma50 && price > ma50 && (r === null || r <= 58) && price <= ma20 * 1.04) key = 'pullback';
  else if (ma20 && ma50 && ma20 > ma50 && price > ma20 * 1.04 && pos >= 0.45 && (r === null || r <= 72))
    key = 'trend_hold';
  else if (ma20 && ma50 && ma20 < ma50 && price > ma20 && price < ma50) key = 'rebound';
  else if (ma20 && ma50 && Math.abs(price / ma20 - 1) <= 0.035 && Math.abs(ma20 / ma50 - 1) <= 0.02) key = 'range';
  else if (ma20 && Math.abs(price / ma20 - 1) <= 0.02) key = 'range';
  else key = 'watch';
  return { key, pos };
}

function reasonsFor(key, price, ma20, ma50, r, atr, low20, high20, pos) {
  const p = Math.round(price);
  const parts = [];
  if (key === 'breakout') {
    parts.push(
      `최근 20거래일 고점(${won(high20)})에 현재가(${won(p)})가 ${Math.max(0, (high20 / price - 1) * 100).toFixed(1)}% 이내로 붙어 있습니다.`
    );
    parts.push(`20일선(${won(ma20)})이 50일선(${won(ma50)}) 위에 있어 중기 추세도 위쪽을 향합니다.`);
  } else if (key === 'pullback') {
    parts.push(`20일선(${won(ma20)}) > 50일선(${won(ma50)}) 정배열이 유지된 가운데, 현재가가 20일선 아래에서 조정 중입니다.`);
    parts.push(
      `조정 폭이 20일 고점(${won(high20)}) 대비 ${((1 - price / high20) * 100).toFixed(1)}%로 과하지 않아 눌림목 매수 자리로 볼 수 있습니다.`
    );
  } else if (key === 'range') {
    parts.push(`20일선(${won(ma20)})과 50일선(${won(ma50)})이 거의 나란해 이평선이 혼조된 구간입니다.`);
    parts.push(
      `현재가가 20일 저점(${won(low20)}) ~ 고점(${won(high20)}) 박스의 ${Math.round(pos * 100)}% 지점에 있어 위아래 여유가 모두 있습니다.`
    );
  } else if (key === 'overheat') {
    parts.push(
      `RSI가 ${r === null ? '-' : r.toFixed(1)}로 과열 기준(70)을 넘었고, 현재가가 20일 박스의 ${Math.round(pos * 100)}% 지점까지 올라왔습니다.`
    );
    parts.push(`20일 고점(${won(high20)}) 돌파 여부가 남았지만, 이 자리 추격 매수는 되돌림 위험이 큽니다.`);
  } else if (key === 'trend_hold') {
    parts.push(
      `20일선(${won(ma20)}) 위에서 50일선(${won(ma50)})도 우상향인 상승 추세이지만, 현재가가 20일선보다 ${((price / ma20 - 1) * 100).toFixed(1)}% 높습니다.`
    );
    parts.push('추세는 살아 있으나 이격이 커서 지금 추격하면 단기 되돌림을 맞기 쉽습니다.');
  } else if (key === 'rebound') {
    parts.push(
      `20일선(${won(ma20)}) 아래에 있던 주가가 20일선을 되찾았지만, 50일선(${won(ma50)})이 아직 위에서 저항으로 남아 있습니다.`
    );
    parts.push('50일선을 종가로 돌파하기 전까지는 반등으로 보는 편이 안전합니다.');
  } else if (key === 'downtrend') {
    parts.push(`20일선(${won(ma20)})이 50일선(${won(ma50)}) 아래로 내려선 역배열이고, 현재가도 두 이평선 아래에 있습니다.`);
    parts.push('반등이 나와도 이평선이 저항으로 작용할 가능성이 높습니다.');
  } else {
    parts.push(
      `20일선(${won(ma20)})과 현재가(${won(p)})의 거리가 ${(Math.abs(price / ma20 - 1) * 100).toFixed(1)}%로 가까워 방향성 판단이 어렵습니다.`
    );
    parts.push(`20일 저점(${won(low20)}) ~ 고점(${won(high20)}) 사이에서 방향을 확인하는 편이 좋습니다.`);
  }

  if (r !== null) {
    if (r >= 70) parts.push(`RSI(14) ${r.toFixed(1)} — 과매수(70 이상) 구간입니다.`);
    else if (r >= 55) parts.push(`RSI(14) ${r.toFixed(1)} — 강세 구간이고 아직 과열은 아닙니다.`);
    else if (r >= 45) parts.push(`RSI(14) ${r.toFixed(1)} — 중립 구간입니다.`);
    else if (r >= 30) parts.push(`RSI(14) ${r.toFixed(1)} — 약세 구간입니다.`);
    else parts.push(`RSI(14) ${r.toFixed(1)} — 과매도(30 이하) 구간으로 기술적 반등 여지가 있습니다.`);
  }
  if (atr) {
    parts.push(`ATR(14) ${won(atr)} — 현재가의 ${((atr / price) * 100).toFixed(1)}% 수준의 하루 변동성입니다.`);
  }
  return parts.join(' ');
}

function indicatorNotes(price, ma20, ma50, r, atr) {
  const notes = [];
  if (r !== null) {
    if (r >= 70) notes.push({ key: 'RSI 14', value: r.toFixed(1), note: '과매수(70 이상)', tone: 'up' });
    else if (r >= 55) notes.push({ key: 'RSI 14', value: r.toFixed(1), note: '강세', tone: 'up' });
    else if (r >= 45) notes.push({ key: 'RSI 14', value: r.toFixed(1), note: '중립', tone: 'flat' });
    else if (r >= 30) notes.push({ key: 'RSI 14', value: r.toFixed(1), note: '약세', tone: 'down' });
    else notes.push({ key: 'RSI 14', value: r.toFixed(1), note: '과매도(30 이하)', tone: 'down' });
  }
  if (ma20) {
    const p = (price / ma20 - 1) * 100;
    notes.push({
      key: '20일 이평선',
      value: won(ma20),
      note: `현재가 ${p >= 0 ? '+' : ''}${p.toFixed(1)}% 위`,
      tone: p >= 0 ? 'up' : 'down',
    });
  }
  if (ma50) {
    const p = (price / ma50 - 1) * 100;
    notes.push({
      key: '50일 이평선',
      value: won(ma50),
      note: `현재가 ${p >= 0 ? '+' : ''}${p.toFixed(1)}% 위`,
      tone: p >= 0 ? 'up' : 'down',
    });
  }
  if (atr) {
    notes.push({ key: 'ATR 14', value: won(atr), note: `하루 변동 ${((atr / price) * 100).toFixed(1)}%`, tone: 'flat' });
  }
  return notes;
}

function buildPlan(base, atr, low20, high20, ma20, ma50, key, ratio) {
  base = Number(base);
  atr = Number(atr || base * 0.02);
  ma20 = Number(ma20 || base);
  ma50 = Number(ma50 || base);

  const highvol = atr / base >= 0.04;
  const mult = highvol ? 1.25 : 1.5;
  const maxRisk = highvol ? 0.1 : 0.12;

  let tpCap = null;
  if (['range', 'watch', 'pullback', 'rebound'].includes(key)) tpCap = high20 * 1.01;
  else if (key === 'trend_hold') tpCap = high20 * 1.03;
  else if (key === 'overheat') tpCap = high20 * 1.04;

  let stop = Math.max(base - mult * atr, low20 * 0.99);
  stop = Math.min(stop, base * 0.985);
  if (tpCap && tpCap > base * 1.005) {
    const riskCap = Math.min(base * maxRisk, (tpCap - base) * 0.75);
    stop = Math.max(stop, base - riskCap);
  } else {
    stop = Math.max(stop, base * (1 - maxRisk));
  }
  stop = rt(stop, 'down');
  let risk = base - stop;
  if (risk <= 0) {
    stop = rt(base * 0.96, 'down');
    risk = base - stop;
  }

  let e2 = base - 0.7 * atr;
  const floorE2 = Math.max(low20 * 0.98, base * 0.9);
  e2 = rt(Math.max(e2, floorE2), 'down');
  if (e2 >= base) e2 = rt(base - Math.max(atr * 0.5, base * 0.01), 'down');
  if (e2 >= base) e2 = rt(base * 0.97, 'down');

  let tp1 = base + risk * ratio;
  let tp2 = base + risk * (ratio + 0.8);
  if (tpCap) {
    tp1 = Math.min(tp1, tpCap);
    tp2 = Math.min(tp2, tpCap * 1.03);
  }
  tp1 = rt(tp1, 'down');
  tp2 = rt(tp2, 'down');
  if (tp1 <= base) tp1 = rt(base + Math.max(risk * 0.8, base * 0.01), 'down');
  if (tp2 <= tp1) tp2 = rt(tp1 + Math.max(risk * 0.6, base * 0.01), 'down');

  const r1 = risk ? (tp1 - base) / risk : 0;
  const r2 = risk ? (tp2 - base) / risk : 0;

  const rows = [
    { key: 'entry1', label: '1차 진입', price: Math.round(base), pct: 0, tone: 'flat', note: '기준가에서 분할 1차' },
    {
      key: 'entry2',
      label: '추가 분할매수',
      price: e2,
      pct: Math.round((e2 / base - 1) * 10000) / 100,
      tone: 'flat',
      note: 'ATR 0.7배 아래 · 지지선 위',
    },
    {
      key: 'stop',
      label: '손절가',
      price: stop,
      pct: Math.round((stop / base - 1) * 10000) / 100,
      tone: 'down',
      note: `20일 지지선·ATR ${mult.toFixed(2)}배 중 가까운 쪽`,
    },
    {
      key: 'tp1',
      label: '1차 익절',
      price: tp1,
      pct: Math.round((tp1 / base - 1) * 10000) / 100,
      tone: 'up',
      note: `절반 매도 · 손익비 1 : ${r1.toFixed(1)}`,
    },
    {
      key: 'tp2',
      label: '2차 익절',
      price: tp2,
      pct: Math.round((tp2 / base - 1) * 10000) / 100,
      tone: 'up',
      note: `잔량 매도 · 손익비 1 : ${r2.toFixed(1)}`,
    },
  ];
  return {
    base: Math.round(base),
    rows,
    riskPct: Math.round((risk / base) * 10000) / 100,
    rewardPct: Math.round((tp1 / base - 1) * 10000) / 100,
    ratioText: `1 : ${r1.toFixed(1)}`,
    ratio2Text: `1 : ${r2.toFixed(1)}`,
    summary: `손절 -${((risk / base) * 100).toFixed(1)}%를 감수하고 1차 익절 +${((tp1 / base - 1) * 100).toFixed(1)}%를 노리는 구조입니다.`,
  };
}

/* ------------------------------------------------------------------ 5분봉 단타 */

export async function calcScalp(code, livePrice) {
  let bars = [];
  try {
    bars = await getMinute5(code);
  } catch {
    bars = [];
  }
  if (bars.length < 2) {
    return {
      ok: false,
      reason: 'bars',
      message: '5분봉 데이터가 부족해 자동 판정을 못 했어요.',
      passed: 0,
      total: 3,
      allPass: false,
    };
  }

  const lastDay = bars[bars.length - 1].dt.slice(0, 8);
  let dayBars = bars.filter((b) => b.dt.slice(0, 8) === lastDay);
  if (!dayBars.length) dayBars = bars.slice(-10);

  // 당일 누적 VWAP
  let pvSum = 0;
  let vSum = 0;
  const vwapSeries = new Map();
  for (const b of dayBars) {
    const tp = (b.h + b.l + b.c) / 3;
    pvSum += tp * b.v;
    vSum += b.v;
    vwapSeries.set(b.dt, vSum > 0 ? pvSum / vSum : b.c);
  }
  const vwap = vSum > 0 ? pvSum / vSum : dayBars[dayBars.length - 1].c;

  const closes = bars.map((b) => b.c);
  const e9s = emaSeries(closes, 9);
  const e21s = emaSeries(closes, 21);
  const ema9 = e9s[e9s.length - 1];
  const ema21 = e21s[e21s.length - 1];

  const last = bars[bars.length - 1];
  const prev = bars[bars.length - 2];
  const refPrice = livePrice > 0 ? livePrice : last.c;

  const recentVols = bars.slice(-21, -1).map((b) => b.v);
  const avgVol = recentVols.length ? recentVols.reduce((a, b) => a + b, 0) / recentVols.length : 0;
  const volRatio = avgVol > 0 ? last.v / avgVol : 0;
  const isUpBar = last.c > last.o || last.c > prev.c;

  const c1 = refPrice > vwap;
  const c2 = ema9 !== null && ema21 !== null && ema9 > ema21;
  const c3 = isUpBar && volRatio >= 1.0;

  const vwapDiff = vwap > 0 ? ((refPrice - vwap) / vwap) * 100 : 0;
  const emaDiff = ema9 && ema21 ? ((ema9 - ema21) / ema21) * 100 : 0;

  const hhmm = (dt) => `${dt.slice(8, 10)}:${dt.slice(10, 12)}`;

  const checks = [
    {
      no: 1,
      label: '가격이 VWAP 위에 있는지',
      ok: !!c1,
      badge: c1 ? '통과' : '미달',
      detail: `현재가 ${comma(refPrice)}원 vs VWAP ${comma(vwap)}원 (${vwapDiff >= 0 ? '+' : ''}${vwapDiff.toFixed(2)}%)`,
      values: `현재가 ${comma(refPrice)} / VWAP ${comma(vwap)}`,
    },
    {
      no: 2,
      label: '9선이 21선 위에 있는지',
      ok: !!c2,
      badge: c2 ? '정배열' : '역배열',
      detail: `EMA9 ${comma(ema9)}원 vs EMA21 ${comma(ema21)}원 (${emaDiff >= 0 ? '+' : ''}${emaDiff.toFixed(2)}%)`,
      values: `EMA9 ${comma(ema9)} / EMA21 ${comma(ema21)}`,
    },
    {
      no: 3,
      label: '오를 때 거래량이 붙는지',
      ok: !!c3,
      badge: c3 ? '붙음' : '부족',
      detail: `${isUpBar ? '상승봉' : '하락/보합봉'} · 거래량 평균 대비 ${volRatio.toFixed(2)}배`,
      values: `거래량 ${volRatio.toFixed(2)}배`,
    },
  ];
  const passed = checks.filter((x) => x.ok).length;

  // 판정 화면용 5분봉 시계열 (당일 봉만 우선 표시, 너무 적으면 최근 40봉)
  const from = dayBars.length >= 6 ? Math.max(0, bars.length - dayBars.length) : Math.max(0, bars.length - 40);
  const series = [];
  for (let i = from; i < bars.length; i++) {
    const b = bars[i];
    const v = vwapSeries.get(b.dt);
    series.push({
      t: hhmm(b.dt),
      c: Math.round(b.c),
      vwap: v ? Math.round(v) : null,
      e9: e9s[i] ? Math.round(e9s[i]) : null,
      e21: e21s[i] ? Math.round(e21s[i]) : null,
      v: Math.round(b.v),
    });
  }

  return {
    ok: true,
    time: `${lastDay.slice(4, 6)}-${lastDay.slice(6, 8)} ${hhmm(last.dt)}`,
    sessionDate: `${lastDay.slice(4, 6)}-${lastDay.slice(6, 8)}`,
    price: Math.round(refPrice),
    vwap: Math.round(vwap),
    ema9: Math.round(ema9),
    ema21: Math.round(ema21),
    lastVol: Math.round(last.v),
    avgVol: Math.round(avgVol),
    volRatio: Math.round(volRatio * 100) / 100,
    isUpBar: !!isUpBar,
    checks,
    passed,
    total: 3,
    allPass: passed === 3,
    series,
  };
}

/* ------------------------------------------------------------------ 스윙 20일 이격도 */

export function calcSwingDisparity(price, bars, closes, ma20, ma50, trend) {
  if (!ma20 || ma20 <= 0) {
    return { ok: false, message: '20일 이동평균 데이터가 부족해요.' };
  }
  const disparity = Math.round((price / ma20) * 1000) / 10;

  let ma20Dir = 'flat';
  let ma20SlopePct = 0;
  if (closes.length >= 25) {
    const ma20Prev5 = sma(closes.slice(0, -5), 20);
    if (ma20Prev5 && ma20Prev5 > 0) {
      ma20SlopePct = Math.round(((ma20 - ma20Prev5) / ma20Prev5) * 10000) / 100;
      if (ma20SlopePct > 0.25) ma20Dir = 'up';
      else if (ma20SlopePct < -0.25) ma20Dir = 'down';
    }
  } else if (closes.length >= 2) {
    ma20Dir = price >= ma20 ? 'up' : 'down';
  }
  const c1 = ma20Dir === 'up';

  let upVolSum = 0;
  let upCnt = 0;
  let dnVolSum = 0;
  let dnCnt = 0;
  const recent = bars.slice(-11);
  for (let i = 1; i < recent.length; i++) {
    const cur = recent[i];
    const prev = recent[i - 1];
    if (cur.c >= prev.c) {
      upVolSum += cur.v;
      upCnt += 1;
    } else {
      dnVolSum += cur.v;
      dnCnt += 1;
    }
  }
  const upAvg = upCnt > 0 ? upVolSum / upCnt : 0;
  const dnAvg = dnCnt > 0 ? dnVolSum / dnCnt : 0;
  const volOk = upCnt > 0 && dnCnt > 0 ? upAvg > dnAvg : upCnt > 0;
  const volNote =
    upCnt > 0 && dnCnt > 0
      ? `상승일 평균 ${comma(upAvg)} vs 하락일 평균 ${comma(dnAvg)}`
      : `최근 상승일 ${upCnt}일 · 하락일 ${dnCnt}일`;

  let supOk = false;
  let supBadge = '수급 없음';
  let supDetail = '외국인·기관 수급 데이터를 확인하지 못했어요.';
  if (trend) {
    const f = trend.foreign5;
    const o = trend.organ5;
    const sum = f + o;
    supOk = sum > 0 || (f > 0 && o > 0);
    const fmtSigned = (v) => `${v > 0 ? '+' : ''}${comma(v)}주`;
    supBadge = f > 0 && o > 0 ? '쌍끌이 매수' : supOk ? '순매수 우위' : '순매도 우위';
    supDetail = `최근 ${trend.days}일 외인 ${fmtSigned(f)} · 기관 ${fmtSigned(o)}`;
  }

  const trendOk = ma50 && ma50 > 0 ? price > ma50 || ma20 > ma50 : price >= ma20;
  const trendDetail =
    ma50 && ma50 > 0
      ? `현재가 ${comma(price)}원 · 20일선 ${comma(ma20)}원 · 50일선 ${comma(ma50)}원`
      : `현재가 ${comma(price)}원 vs 20일선 ${comma(ma20)}원`;

  let zone = 'neutral';
  let badge = '👀 추세 진행';
  let tone = 'up';
  let summary = `현재가(${comma(price)}원)가 20일선(${comma(ma20)}원) 위에서 상승 흐름을 이어가고 있어요.`;

  if (ma20Dir === 'down') {
    zone = 'caution';
    badge = '⚠️ 하락 추세 주의';
    tone = 'down';
    summary = '이격도가 낮아도 20일선이 하락 중이에요. 단순 반등 뒤 다시 떨어질 수 있으니 추세 전환을 먼저 확인하세요.';
  } else if (disparity >= 108) {
    zone = 'overheat';
    badge = '🔥 과열 구간';
    tone = 'warn';
    summary = `이격도 ${disparity.toFixed(1)}%로 20일선에서 많이 멀어졌어요(108%+). 단기 과열 가능성이 있어 추격매수는 주의하세요.`;
  } else if (disparity >= 99 && disparity <= 104) {
    zone = 'pullback';
    badge = '✅ 눌림목 구간';
    tone = 'up';
    summary = `상승 추세 속에서 20일선 근처(100~103% 부근)로 눌림목이 왔어요. 반등 거래량과 수급을 함께 보세요.`;
  } else if (disparity < 99) {
    zone = 'below';
    badge = '🔎 20일선 하회';
    tone = 'flat';
    summary = `이격도 ${disparity.toFixed(1)}%로 20일선 아래에 있어요. 20일선 회복과 거래량·수급 유입을 확인하세요.`;
  }

  const checks = [
    {
      no: 1,
      label: '20일선 방향 (우상향인가?)',
      ok: c1,
      badge: ma20Dir === 'up' ? '우상향' : ma20Dir === 'down' ? '하락 중' : '횡보',
      detail: `5거래일 전 대비 ${ma20SlopePct >= 0 ? '+' : ''}${ma20SlopePct.toFixed(2)}%`,
    },
    {
      no: 2,
      label: '거래량 (조정 때 줄고 반등 때 증가?)',
      ok: volOk,
      badge: volOk ? '양호' : '약함',
      detail: volNote,
    },
    {
      no: 3,
      label: '수급 (외국인·기관 순매수 유지?)',
      ok: supOk,
      badge: supBadge,
      detail: supDetail,
    },
    {
      no: 4,
      label: '추세 (전체 상승 추세 유지?)',
      ok: trendOk,
      badge: trendOk ? '상승 유지' : '이탈',
      detail: trendDetail,
    },
  ];

  return {
    ok: true,
    disparity,
    ma20: Math.round(ma20),
    ma20Dir,
    ma20SlopePct,
    zone,
    badge,
    tone,
    summary,
    checks,
    passed: checks.filter((x) => x.ok).length,
    total: 4,
  };
}

/* ------------------------------------------------------------------ 분석 본체 */

export function normalizeCode(raw) {
  const c = String(raw || '')
    .trim()
    .toUpperCase()
    .replace(/[^0-9A-Z]/g, '');
  return /^[0-9A-Z]{6}$/.test(c) ? c : null;
}

export async function analyze(rawCode, buyPrice) {
  const code = normalizeCode(rawCode);
  if (!code) {
    const e = new Error('code');
    e.code = 'code';
    throw e;
  }
  const meta = findStock(code);
  let q;
  try {
    q = await getQuote(code);
  } catch (err) {
    if (err && (err.status === 404 || err.code === 'notfound')) {
      const e = new Error('notfound');
      e.code = 'notfound';
      throw e;
    }
    throw err;
  }
  let bars = [];
  try {
    bars = await getBars(code);
  } catch {
    bars = [];
  }
  const price = Number(q.price);
  const today = kstYmd();
  if (!bars.length) {
    bars = [{
      d: today,
      o: Number(q.dayOpen) || price,
      h: Number(q.dayHigh) || price,
      l: Number(q.dayLow) || price,
      c: price,
      v: Number(q.volume) || 0,
    }];
  }

  let closes = bars.map((b) => b.c);
  let highs = bars.map((b) => b.h);
  let lows = bars.map((b) => b.l);

  if (bars[bars.length - 1].d !== today) {
    closes = closes.concat([price]);
    highs = highs.concat([Math.max(price, bars[bars.length - 1].h)]);
    lows = lows.concat([Math.min(price, bars[bars.length - 1].l)]);
  } else {
    closes[closes.length - 1] = price;
    highs[highs.length - 1] = Math.max(highs[highs.length - 1], price);
    lows[lows.length - 1] = Math.min(lows[lows.length - 1], price);
  }

  const ma20 = sma(closes, 20) || sma(closes, closes.length) || price;
  const ma50 = sma(closes, 50) || sma(closes, closes.length) || ma20;
  const r = rsiWilder(closes, 14);
  const a = atrWilder(highs, lows, closes, 14) || Math.max(Math.round(price * 0.03), 1);
  const low20 = Math.min(...lows.slice(-20));
  const high20 = Math.max(...highs.slice(-20));
  const low20Close = Math.min(...closes.slice(-20));
  const high20Close = Math.max(...closes.slice(-20));

  const { key, pos } = decide(price, ma20, ma50, r, low20, high20);
  const s = STRATEGIES[key];

  let base = buyPrice && Number(buyPrice) > 0 ? Number(buyPrice) : price;
  base = rt(base, 'near');
  const plan = buildPlan(base, a, low20, high20, ma20, ma50, key, s.ratio);

  const chart = closes.slice(-30).map((c) => Math.round(c));
  const name = q.name || (meta && meta.name) || code;
  const market = q.market || (meta && meta.market) || '';
  const prev = q.prevClose || (closes.length > 1 ? closes[closes.length - 2] : price);

  const [scalp, trend] = await Promise.all([calcScalp(code, price), getInvestorTrend(code)]);
  const swing = calcSwingDisparity(price, bars, closes, ma20, ma50, trend);

  return {
    code,
    name,
    market,
    type: (meta && meta.type) || 'stock',
    price: Math.round(price),
    prevClose: Math.round(prev),
    change: Math.round(q.change),
    changePct: q.changePct,
    status: q.status,
    tradedAt: q.tradedAt,
    dayOpen: q.dayOpen || null,
    dayHigh: q.dayHigh || null,
    dayLow: q.dayLow || null,
    volume: q.volume || null,
    chart,
    chartUp: chart[chart.length - 1] >= chart[0],
    chartStart: bars.length >= 30 ? bars[bars.length - 30].d : bars[0].d,
    chartEnd: bars[bars.length - 1].d,
    low20: Math.round(low20),
    high20: Math.round(high20),
    low20Close: Math.round(low20Close),
    high20Close: Math.round(high20Close),
    rangePos: Math.round(pos * 1000) / 1000,
    indicators: {
      rsi: r === null ? null : Math.round(r * 10) / 10,
      ma20: ma20 ? Math.round(ma20) : null,
      ma50: ma50 ? Math.round(ma50) : null,
      atr: a ? Math.round(a) : null,
      atrPct: a ? Math.round((a / price) * 10000) / 100 : null,
      bars: bars.length,
    },
    notes: indicatorNotes(price, ma20, ma50, r, a),
    strategy: {
      key,
      name: s.name,
      badge: s.badge,
      tone: s.tone,
      action: s.action,
      reason: (bars.length < 25 ? [`상장 초기라 일봉이 ${bars.length}일뿐이어서 일봉 전략은 참고용이에요. 단타 세팅(5분봉)은 정상 판정됩니다.`] : []).concat(
        reasonsFor(key, price, ma20, ma50, r, a, low20, high20, pos)
      ),
      ratio: plan.ratioText,
    },
    plan,
    swing,
    scalp,
    disclosure: '일봉 지표를 기계적으로 계산한 참고 자료입니다. 투자 판단과 책임은 투자자 본인에게 있습니다.',
    fetchedAt: new Date().toISOString(),
  };
}

export function errorMessage(err) {
  const c = err && err.code;
  if (c === 'code') return '6자리 종목코드를 입력해 주세요.';
  if (c === 'bars') return '일봉 데이터가 부족한 종목입니다.';
  if (c === 'notfound') return '네이버 금융에 없는 종목입니다.';
  if (c === 'quote-no-price') return '시세를 받지 못했습니다.';
  if (String(err && err.message).startsWith('naver-http-404')) return '네이버 금융에 없는 종목입니다.';
  return '시세 조회에 실패했습니다. 잠시 후 다시 시도해 주세요.';
}
