/**
 * 로컬 통합 테스트 — 간이 서버(scripts/dev-server.mjs)를 띄워 실제 API를 호출한다.
 *   node tests/api.test.mjs
 */
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, '..');
const PORT = 8791;
const BASE = `http://127.0.0.1:${PORT}`;

let pass = 0;
const fails = [];

function ok(cond, label, extra) {
  if (cond) {
    pass++;
    console.log(`  ✓ ${label}`);
  } else {
    fails.push(label + (extra ? ` — ${JSON.stringify(extra).slice(0, 300)}` : ''));
    console.log(`  ✗ ${label}${extra ? ' — ' + JSON.stringify(extra).slice(0, 300) : ''}`);
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitReady(maxMs = 15000) {
  const t0 = Date.now();
  while (Date.now() - t0 < maxMs) {
    try {
      const r = await fetch(BASE + '/');
      if (r.ok) return true;
    } catch {
      /* not yet */
    }
    await sleep(250);
  }
  return false;
}

async function json(pathname) {
  const r = await fetch(BASE + pathname);
  let body = null;
  try {
    body = await r.json();
  } catch {
    body = null;
  }
  return { status: r.status, body, headers: r.headers };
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

function checkAnalysis(label, a, expect) {
  ok(a && a.ok !== false, `${label} 응답`);
  if (!a) return;
  if (expect.code) ok(a.code === expect.code, `${label} 종목코드 ${expect.code}`, a.code);
  if (expect.name) ok(a.name === expect.name, `${label} 종목명 ${expect.name}`, a.name);
  ok(typeof a.price === 'number' && a.price > 0, `${label} 현재가 숫자`, a.price);
  ok(typeof a.changePct === 'number', `${label} 등락률 숫자`, a.changePct);
  ok(!!a.strategy && !!a.strategy.name, `${label} 전략 판정`, a.strategy && a.strategy.key);
  ok(Array.isArray(a.notes) && a.notes.length >= 2, `${label} 지표 노트`, a.notes && a.notes.length);
  ok(a.indicators && typeof a.indicators.rsi === 'number', `${label} RSI 계산`, a.indicators);
  ok(a.indicators && typeof a.indicators.ma20 === 'number' && typeof a.indicators.ma50 === 'number', `${label} 20·50 이평`, a.indicators);
  ok(a.indicators && typeof a.indicators.atr === 'number', `${label} ATR`, a.indicators);

  const p = a.plan;
  ok(!!p, `${label} 가격표 존재`);
  if (p) {
    const rows = Object.fromEntries(p.rows.map((r) => [r.key, r]));
    ok(rows.entry1 && rows.entry2 && rows.stop && rows.tp1 && rows.tp2, `${label} 가격표 5행`, p.rows.map((r) => r.key));
    ok(rows.stop.price < rows.entry1.price, `${label} 손절 < 진입`, rows);
    ok(rows.tp1.price > rows.entry1.price, `${label} 익절1 > 진입`, rows.tp1);
    ok(rows.tp2.price >= rows.tp1.price, `${label} 익절2 ≥ 익절1`, [rows.tp1.price, rows.tp2.price]);
    const aligned = p.rows.every((r) => r.price % tickSize(r.price) === 0);
    ok(aligned, `${label} 호가 단위 정렬`, p.rows.map((r) => r.price));
    ok(p.base === rows.entry1.price, `${label} 기준가 = 1차 진입`, [p.base, rows.entry1.price]);
    ok(typeof p.summary === 'string' && p.summary.includes('손절'), `${label} 가격표 요약문`);
  }

  const s = a.scalp;
  ok(!!s, `${label} 단타 판정 존재`);
  if (s) {
    if (s.ok) {
      ok(Array.isArray(s.checks) && s.checks.length === 3, `${label} 단타 3조건`, s.checks && s.checks.length);
      ok(s.checks.every((c) => typeof c.label === 'string' && typeof c.detail === 'string' && typeof c.ok === 'boolean'), `${label} 단타 조건 형식`);
      ok(s.passed === s.checks.filter((c) => c.ok).length, `${label} 충족 수 일치`, [s.passed, s.checks.map((c) => c.ok)]);
      ok(s.allPass === (s.passed === 3), `${label} allPass 일치`, s.allPass);
      ok(typeof s.vwap === 'number' && s.vwap > 0, `${label} VWAP`, s.vwap);
      ok(typeof s.ema9 === 'number' && typeof s.ema21 === 'number', `${label} EMA 9·21`, [s.ema9, s.ema21]);
      ok(typeof s.volRatio === 'number', `${label} 거래량 배수`, s.volRatio);
      ok(Array.isArray(s.series) && s.series.length >= 21, `${label} 5분봉 시계열`, s.series && s.series.length);
      ok(s.series.every((r) => r.c > 0), `${label} 5분봉 가격`);
      ok(/^\d{2}-\d{2} \d{2}:\d{2}$/.test(s.time || ''), `${label} 마지막 봉 시각`, s.time);
      const lastT = s.series[s.series.length - 1].t;
      ok(Number(lastT.slice(0, 2)) * 100 + Number(lastT.slice(3)) <= 1530, `${label} 정규장 봉만 사용`, lastT);
    } else {
      ok(typeof s.message === 'string' && s.message.length > 0, `${label} 단타 미판정 사유`, s.message);
    }
  }
}

async function main() {
  const server = spawn(process.execPath, [path.join(root, 'scripts/dev-server.mjs'), String(PORT)], {
    cwd: root,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const logs = [];
  server.stdout.on('data', (d) => logs.push(String(d)));
  server.stderr.on('data', (d) => logs.push(String(d)));

  try {
    const ready = await waitReady();
    ok(ready, '로컬 서버 기동');
    if (!ready) {
      console.log(logs.join(''));
      return;
    }

    /* ── 정적 파일 · PWA ── */
    const home = await fetch(BASE + '/');
    const html = await home.text();
    ok(home.status === 200, 'GET / 200', home.status);
    ok(html.includes('국장 단타'), '앱 제목 표시');
    ok(html.includes('theme-color') && html.includes('#0F172A'), 'theme-color #0F172A');
    ok(html.includes('manifest.webmanifest'), 'manifest 연결');
    ok(html.includes('apple-mobile-web-app-capable'), 'apple 메타');
    ok(html.includes('🔥 단타 세팅'), '첫 탭이 단타 세팅');

    for (const f of ['/styles.css', '/app.js', '/sw.js', '/manifest.webmanifest', '/icon-192.png', '/icon-512.png', '/apple-touch-icon.png']) {
      const r = await fetch(BASE + f);
      ok(r.status === 200, `GET ${f} 200`, r.status);
    }
    const css = await (await fetch(BASE + '/styles.css')).text();
    ok(css.includes('#0F172A') && css.includes('#1E293B'), 'CSS 야간 배경/카드 색');
    ok(/--pad:\s*16px/.test(css) && /--gap:\s*12px/.test(css) && /--r:\s*16px/.test(css), 'CSS 16/12/16 규칙');
    ok(css.includes('#3B82F6'), 'CSS 강조색 블루');
    ok(/min-height:\s*48px/.test(css), '버튼 48px 이상');

    const man = await json('/manifest.webmanifest');
    ok(man.status === 200 && man.body && man.body.display === 'standalone', 'manifest standalone', man.body && man.body.display);
    ok(man.body && man.body.start_url === '/', 'manifest start_url /', man.body && man.body.start_url);
    ok(man.body && man.body.icons && man.body.icons.length >= 3, 'manifest 아이콘 3종', man.body && man.body.icons && man.body.icons.length);

    const swTxt = await (await fetch(BASE + '/sw.js')).text();
    ok(swTxt.includes('caches.open') && swTxt.includes('/api/'), '서비스워커 앱셸 캐시');

    /* ── 검색 ── */
    const s1 = await json('/api/search?q=' + encodeURIComponent('루닛'));
    ok(s1.status === 200 && s1.body.results[0] && s1.body.results[0].code === '328130', '검색 루닛 → 328130', s1.body.results && s1.body.results[0]);

    const s2 = await json('/api/search?q=' + encodeURIComponent('삼성전자'));
    ok(s2.body.results[0] && s2.body.results[0].code === '005930', '검색 삼성전자 → 005930', s2.body.results && s2.body.results[0]);

    const s3 = await json('/api/search?q=' + encodeURIComponent('삼성'));
    ok(s3.body.results.length >= 3 && s3.body.results.some((r) => r.code === '005930'), '검색 삼성 → 여러 건', s3.body.results.length);

    const s4 = await json('/api/search?q=zzzzq');
    ok(s4.status === 200 && s4.body.results.length === 0, '없는 이름 → 빈 결과', s4.body);

    const s5 = await json('/api/search?q=240810');
    ok(s5.body.results.some((r) => r.code === '240810'), '코드로 검색 → 원익IPS', s5.body.results[0]);

    /* ── 분석 ── */
    const t0 = Date.now();
    const a1 = await json('/api/analyze?code=328130');
    const ms1 = Date.now() - t0;
    ok(a1.status === 200 && a1.body.ok, 'analyze 루닛 200', a1.status);
    checkAnalysis('루닛', a1.body.analysis, { code: '328130', name: '루닛' });
    console.log(`    (루닛 응답 ${ms1}ms)`);

    const a2 = await json('/api/analyze?code=240810');
    ok(a2.status === 200 && a2.body.ok, 'analyze 원익IPS 200', a2.status);
    checkAnalysis('원익IPS', a2.body.analysis, { code: '240810', name: '원익IPS' });

    const a3 = await json('/api/analyze?code=005930');
    ok(a3.status === 200 && a3.body.ok, 'analyze 삼성전자 200', a3.status);
    checkAnalysis('삼성전자', a3.body.analysis, { code: '005930', name: '삼성전자' });

    /* 매수가 지정 */
    const a4 = await json('/api/analyze?code=005930&buy_price=180000');
    ok(a4.status === 200 && a4.body.analysis.plan.base === 180000, '희망 매수가 반영', a4.body.analysis && a4.body.analysis.plan.base);
    ok(a4.body.analysis.plan.base !== a4.body.analysis.price, '현재가와 다른 기준가');

    /* 오류 처리 */
    const e1 = await json('/api/analyze?code=abc');
    ok(e1.status === 404 && e1.body.ok === false && /6자리/.test(e1.body.error), '잘못된 코드 → 404 안내', [e1.status, e1.body]);

    const e2 = await json('/api/analyze?code=999999');
    ok(e2.status === 404 && e2.body.ok === false, '없는 종목 → 404 안내', [e2.status, e2.body]);

    /* ── 시세 묶음 ── */
    const q1 = await json('/api/quotes?codes=328130,240810,005930');
    ok(q1.status === 200 && q1.body.quotes.length === 3, 'quotes 3종목', q1.body.quotes && q1.body.quotes.length);
    ok(q1.body.quotes.every((q) => typeof q.price === 'number' && q.price > 0), 'quotes 가격', q1.body.quotes.map((q) => q.price));
    ok(q1.body.quotes[0].code === '328130' && q1.body.quotes[2].code === '005930', 'quotes 요청 순서 유지');

    const q2 = await json('/api/quotes?codes=');
    ok(q2.status === 200 && q2.body.quotes.length === 0, 'quotes 빈 요청', q2.body);

    const q3 = await json('/api/quotes?codes=328130,ZZZZZZ');
    ok(q3.body.quotes.length === 2 && q3.body.quotes[1].price === null, '모르는 코드는 이름만', q3.body.quotes[1]);
  } catch (err) {
    fails.push('예외: ' + (err && err.stack ? err.stack : err));
    console.log('예외', err);
  } finally {
    server.kill('SIGTERM');
  }

  console.log(`\n결과: ${pass} 통과 / ${fails.length} 실패`);
  if (fails.length) {
    console.log('실패 목록:');
    fails.forEach((f) => console.log('  - ' + f));
    process.exitCode = 1;
  }
}

main();
