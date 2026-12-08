import { analyze, errorMessage } from '../lib/stock.mjs';

/**
 * GET /api/analyze?code=328130&buy_price=15000
 * 일봉 전략(20·50 이평, RSI 14, ATR 14) + 손절·익절 가격표 + 5분봉 단타 판정
 */
export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Content-Type', 'application/json; charset=utf-8');

  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const code = url.searchParams.get('code') || '';
  const rawBuy = url.searchParams.get('buy_price') || '';
  let buy = null;
  if (rawBuy) {
    const v = Number(String(rawBuy).replace(/[,원\s]/g, ''));
    if (Number.isFinite(v) && v > 0) buy = v;
  }

  try {
    const analysis = await analyze(code, buy);
    res.status(200).json({ ok: true, analysis });
  } catch (err) {
    const notFound = err && ['code', 'bars', 'notfound'].includes(err.code);
    res.status(notFound ? 404 : 502).json({ ok: false, error: errorMessage(err), analysis: null });
  }
}
