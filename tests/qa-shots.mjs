/**
 * 화면 QA — 모바일 뷰포트(390x844)로 실제 화면을 띄워 스크린샷과 콘솔 오류를 확인한다.
 *   PLAYWRIGHT_BROWSERS_PATH=/workspace/.cache/ms-playwright node tests/qa-shots.mjs
 * 결과: qa/qa_home.png, qa/qa_strategy.png, qa/qa_fav.png, qa/qa_dark.png
 */
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { chromium } = require('/workspace/.tools/pw/node_modules/playwright');

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, '..');
const QA = path.join(root, 'qa');
const PORT = 8792;
const BASE = `http://127.0.0.1:${PORT}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let pass = 0;
const fails = [];
const ok = (cond, label, extra) => {
  if (cond) { pass++; console.log(`  ✓ ${label}`); }
  else { fails.push(label + (extra !== undefined ? ` — ${JSON.stringify(extra).slice(0, 240)}` : '')); console.log(`  ✗ ${label}${extra !== undefined ? ' — ' + JSON.stringify(extra).slice(0, 240) : ''}`); }
};

async function main() {
  fs.mkdirSync(QA, { recursive: true });
  const server = spawn(process.execPath, [path.join(root, 'scripts/dev-server.mjs'), String(PORT)], { cwd: root, stdio: 'ignore' });

  let browser;
  try {
    await sleep(1200);
    browser = await chromium.launch({ args: ['--no-sandbox', '--font-render-hinting=none'] });
    const ctx = await browser.newContext({
      viewport: { width: 390, height: 844 },
      deviceScaleFactor: 2,
      isMobile: true,
      hasTouch: true,
      locale: 'ko-KR',
      timezoneId: 'Asia/Seoul',
      colorScheme: 'dark',
    });
    const page = await ctx.newPage();
    const shot = async (name, fullPage = true) => {
      // 토스트는 fixed 요소라 캡처에 겹쳐 보인다 — 찍기 전에 지운다(동작은 따로 검사)
      await page.evaluate(() => {
        const t = document.getElementById('toast');
        if (t) { t.style.transition = 'none'; t.className = ''; t.style.opacity = '0'; }
      });
      await sleep(120);
      await page.screenshot({ path: path.join(QA, name), fullPage });
    };
    const errors = [];
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
    page.on('requestfailed', (r) => errors.push('requestfailed: ' + r.url().slice(0, 120) + ' ' + (r.failure() && r.failure().errorText)));

    /* ── 첫 화면 ── */
    await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('#scalpRefresh', { timeout: 20000 });
    await page.waitForSelector('.q-price', { timeout: 20000 });
    await sleep(700);

    const firstTab = await page.$eval('.tab.on', (el) => el.textContent.trim());
    ok(firstTab.includes('단타'), '첫 탭 = 🔥 단타 세팅', firstTab);
    const title = await page.textContent('.q-name');
    ok(!!title && title.length > 0, '종목명 표시', title);
    const priceTxt = await page.textContent('.q-price');
    ok(/원$/.test(priceTxt.trim()), '현재가 표시', priceTxt);

    const setupCount = await page.$$eval('#scalpBody .grid2.setup .ind', (els) => els.length);
    ok(setupCount === 4, '세팅 카드 4개', setupCount);
    const stepCount = await page.$$eval('.step', (els) => els.length);
    ok(stepCount === 3, '보는 순서 3개', stepCount);
    const verdict = await page.textContent('.verdict');
    ok(/3|충족|답임/.test(verdict), '종합 판정 배너', verdict.slice(0, 60));
    ok(await page.$('.chart svg') !== null, '5분봉 차트 그려짐');

    await shot('qa_home.png');
    await shot('qa_home_view.png', false);

    /* ── 자동 갱신 토글 ── */
    await page.click('#autoSeg [data-sec="30"]');
    await sleep(1200);
    const segOn = await page.$eval('#autoSeg .on', (el) => el.getAttribute('data-sec'));
    ok(segOn === '30', '자동 갱신 30초 선택', segOn);
    const autoLine = await page.textContent('#autoLine');
    ok(/자동 갱신 30초/.test(autoLine), '자동 갱신 안내 문구', autoLine);
    const toastOn = await page.evaluate(() => document.getElementById('toast').className);
    ok(toastOn === 'on', '토스트 표시', toastOn);
    await sleep(2600);
    const toastOff = await page.evaluate(() => document.getElementById('toast').className);
    ok(toastOff === '', '토스트 2.5초 뒤 자동 사라짐', toastOff);
    await page.click('#autoSeg [data-sec="0"]');
    await sleep(200);

    /* ── 새로고침 버튼 ── */
    await page.click('#scalpRefresh');
    await page.waitForFunction(() => !document.querySelector('#scalpRefresh').disabled, null, { timeout: 20000 });
    ok(true, '새로고침 동작');

    /* ── 일봉 전략 탭 ── */
    await page.click('[data-tab="strategy"]');
    await page.waitForSelector('#buyApply', { timeout: 10000 });
    await sleep(2600); // 토스트가 사라진 뒤에 찍는다
    const planRows = await page.$$eval('.prow', (els) => els.length);
    ok(planRows === 5, '가격표 5행(진입2·손절·익절2)', planRows);
    const stratName = await page.textContent('.strat-name');
    ok(!!stratName && stratName.length > 2, '전략 이름', stratName);
    const indCount = await page.$$eval('#stratBody .grid2 .ind', (els) => els.length);
    ok(indCount >= 3, '지표 카드(RSI·이평·ATR)', indCount);
    ok(await page.$('#stratBody .chart svg') !== null, '30거래일 스파크라인');
    await shot('qa_strategy.png');

    /* 매수가 적용 */
    await page.fill('#buyInput', '15000');
    await page.click('#buyApply');
    await page.waitForFunction(
      () => /입력가/.test((document.querySelector('#stratBody .card-h .side') || {}).textContent || ''),
      null,
      { timeout: 15000 }
    );
    await sleep(2600);
    const baseSide = await page.textContent('#stratBody .card-h .side');
    ok(/입력가/.test(baseSide), '기준가 표시(입력가 기준)', baseSide);
    const basePrice = await page.textContent('#stratBody .prow .pr');
    ok(basePrice.replace(/[^0-9]/g, '') === '15000', '입력가가 1차 진입가로 반영', basePrice);
    await shot('qa_strategy_buy.png');
    await page.click('#buyClear');
    await page.waitForFunction(
      () => /현재가/.test((document.querySelector('#stratBody .card-h .side') || {}).textContent || ''),
      null,
      { timeout: 15000 }
    );
    await sleep(2400);

    /* ── 관심 종목 ── */
    await page.click('[data-tab="scalp"]');
    await page.waitForSelector('#favToggle', { timeout: 10000 });
    await page.click('#favToggle');
    await sleep(300);
    const favCnt = await page.textContent('#favCnt');
    ok(Number(favCnt) === 1, '관심 저장 → 개수 1', favCnt);
    await page.click('[data-tab="fav"]');
    await page.waitForSelector('.favrow', { timeout: 10000 });
    await sleep(1500);
    const favPrice = await page.textContent('.favrow .fp');
    ok(/원$/.test(favPrice.trim()), '관심 종목 시세 표시', favPrice);
    await shot('qa_fav.png');

    /* 관심 종목 → 다시 단타 화면 */
    await page.click('.favrow .info');
    await page.waitForSelector('#scalpRefresh', { timeout: 15000 });
    await sleep(500);
    ok(await page.isVisible('#view-scalp'), '관심 종목 눌러 단타 화면 복귀');

    /* ── 검색 ── */
    await page.fill('#q', '삼성');
    await page.waitForSelector('#sug.on button', { timeout: 8000 });
    const sugCount = await page.$$eval('#sug button', (els) => els.length);
    ok(sugCount >= 1, '검색 자동완성', sugCount);
    await shot('qa_search.png', false);
    await page.click('#sug button');
    await sleep(2500);
    const name2 = await page.textContent('.q-name');
    ok(name2.includes('삼성'), '검색 결과로 종목 전환', name2);

    /* ── 라이트 모드도 확인 ── */
    await page.click('#themeBtn');
    await sleep(400);
    const themeAttr = await page.evaluate(() => document.documentElement.getAttribute('data-theme'));
    ok(themeAttr === 'light', '낮 모드 전환', themeAttr);
    const bg = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
    ok(bg === 'rgb(241, 245, 249)', '낮 모드 배경색', bg);
    await shot('qa_light.png', false);
    await page.click('#themeBtn');
    await sleep(400);
    const bg2 = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
    ok(bg2 === 'rgb(15, 23, 42)', '밤 모드 배경 #0F172A', bg2);
    const cardBg = await page.evaluate(() => {
      const c = document.querySelector('.card');
      return c ? getComputedStyle(c).backgroundColor : '';
    });
    ok(cardBg === 'rgb(30, 41, 59)', '카드 색 #1E293B', cardBg);

    /* ── 레이아웃 · 터치 크기 ── */
    const overflow = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth }));
    ok(overflow.sw <= overflow.cw + 1, '가로 스크롤 없음', overflow);

    const small = await page.evaluate(() => {
      const bad = [];
      document.querySelectorAll('button, input').forEach((el) => {
        const r = el.getBoundingClientRect();
        if (r.width === 0 && r.height === 0) return;
        if (r.height < 40) bad.push((el.id || el.className || el.textContent.trim().slice(0, 14)) + ':' + Math.round(r.height));
      });
      return bad;
    });
    ok(small.length === 0, '버튼 높이 40px 이상', small);

    const fontBad = await page.evaluate(() => {
      const out = [];
      document.querySelectorAll('.step-txt b, .ind .k, .card-h h2, .strat-act, .sub').forEach((el) => {
        const fs = parseFloat(getComputedStyle(el).fontSize);
        if (fs < 12) out.push((el.className || el.tagName) + ':' + fs);
      });
      return out;
    });
    ok(fontBad.length === 0, '본문 글자 크기 유지', fontBad);

    const bodyFont = await page.evaluate(() => parseFloat(getComputedStyle(document.body).fontSize));
    ok(bodyFont >= 16, '본문 16px 이상', bodyFont);

    /* ── 콘솔 오류 ── */
    const realErrors = errors.filter((e) => !/favicon|ERR_INTERNET|manifest/i.test(e));
    ok(realErrors.length === 0, '콘솔 오류 0건', realErrors);

    /* ── PWA: 서비스워커 등록 · 오프라인 앱셸 ── */
    const swInfo = await page.evaluate(async () => {
      const regs = await navigator.serviceWorker.getRegistrations();
      const keys = await caches.keys();
      return { regs: regs.length, keys };
    });
    ok(swInfo.regs >= 1, '서비스워커 등록', swInfo);
    ok(swInfo.keys.includes('kr-scalp-v1'), '앱셸 캐시 생성', swInfo.keys);

    await ctx.setOffline(true);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await sleep(800);
    const offlineBrand = await page.textContent('.brand-txt b');
    ok(offlineBrand === '국장 단타', '오프라인에서도 앱셸 열림', offlineBrand);
    const offlineCard = await page.$('.card');
    ok(offlineCard !== null, '오프라인 화면 렌더', !!offlineCard);
    await sleep(2500);
    const offlineMsg = await page.textContent('#scalpBody');
    ok(/끊|오류|실패|다시/.test(offlineMsg), '오프라인 안내 문구', offlineMsg.slice(0, 80));
    await ctx.setOffline(false);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.q-price', { timeout: 20000 });
    ok(true, '온라인 복귀 후 정상 표시');

    /* 밤 모드 스크린샷(단타 화면) */
    await page.click('[data-tab="scalp"]');
    await sleep(600);
    await shot('qa_dark.png');

    console.log('\n스크린샷: qa/qa_home.png, qa/qa_strategy.png, qa/qa_fav.png, qa/qa_dark.png');
  } catch (err) {
    fails.push('예외: ' + (err && err.stack ? err.stack.split('\n').slice(0, 3).join(' | ') : err));
    console.log('예외', err);
  } finally {
    if (browser) await browser.close();
    server.kill('SIGTERM');
  }

  console.log(`\n결과: ${pass} 통과 / ${fails.length} 실패`);
  if (fails.length) {
    fails.forEach((f) => console.log('  - ' + f));
    process.exitCode = 1;
  }
}

main();
