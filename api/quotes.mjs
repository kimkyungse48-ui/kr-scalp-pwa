import { getQuotes, findStock } from '../lib/stock.mjs';

/**
 * GET /api/quotes?codes=328130,240810,005930 (최대 20개)
 * 관심 종목 실시간 시세 묶음 조회
 */
export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Content-Type', 'application/json; charset=utf-8');

  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const codes = (url.searchParams.get('codes') || '')
    .split(',')
    .map((c) => c.trim().toUpperCase())
    .filter((c) => /^[0-9A-Z]{6}$/.test(c))
    .slice(0, 20);

  if (!codes.length) {
    res.status(200).json({ ok: true, quotes: [] });
    return;
  }

  const got = await getQuotes(codes);
  const quotes = codes.map((c) => {
    const q = got[c];
    if (q) return q;
    const m = findStock(c);
    return {
      code: c,
      name: (m && m.name) || c,
      price: null,
      change: null,
      changePct: null,
      market: (m && m.market) || '',
      status: '',
    };
  });
  res.status(200).json({ ok: true, quotes });
}
