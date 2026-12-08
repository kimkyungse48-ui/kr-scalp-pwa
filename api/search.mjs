import { searchLocal, normalizeCode, getQuote } from '../lib/stock.mjs';

/**
 * GET /api/search?q=루닛
 * 종목 사전에서 이름/코드로 검색. 사전에 없으면 6자리 코드로 네이버 시세를 한 번 찔러 본다.
 */
export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'public, max-age=0, s-maxage=3600');
  res.setHeader('Content-Type', 'application/json; charset=utf-8');

  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const q = (url.searchParams.get('q') || '').slice(0, 40);

  let results = searchLocal(q, 8);
  if (!results.length) {
    const code = normalizeCode(q);
    if (code && /^[0-9]{6}$/.test(code)) {
      try {
        const quote = await getQuote(code);
        results = [{ code: quote.code, name: quote.name, market: quote.market, type: 'stock' }];
      } catch {
        /* 없으면 빈 결과 */
      }
    }
  }
  res.status(200).json({ ok: true, query: q, results });
}
