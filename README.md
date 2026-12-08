# 국장 단타 · 매매전략 (단독 PWA)

경세 님이 허브박스의 **국장 매매전략 + 🔥 단타 세팅**만 따로 빼서 폰 홈 화면에 설치해 쓰는 앱입니다.
Vercel 무료 배포(서버리스 함수 3개 + 정적 PWA)에 맞춰 만들었습니다.

## 화면

| 탭 | 내용 |
|---|---|
| 🔥 **단타 세팅** (첫 화면) | 5분봉 자동 판정 3조건 — ① 가격 > VWAP ② EMA9 > EMA21 ③ 상승봉 + 거래량 1배. 종합 판정 배너, 5분봉 차트(가격·VWAP·EMA), 새로고침, 자동 갱신 30/60초 |
| 📈 일봉 전략 | 시세 요약, 30거래일 스파크라인, 20·50일 이평 / RSI 14 / ATR 14, 전략 판정과 근거, 매수·손절·1차/2차 익절 가격표(희망 매수가 입력 가능) |
| ★ 관심 종목 | localStorage 저장 + 실시간 시세 묶음 조회 |

상단의 종목 검색·빠른 칩은 어느 탭에서든 고정되어 있습니다.

## 구조

```
kr-scalp-pwa/
├── api/                  Vercel Serverless Functions (Node ESM)
│   ├── analyze.mjs       GET /api/analyze?code=328130&buy_price=15000
│   ├── search.mjs        GET /api/search?q=루닛
│   └── quotes.mjs        GET /api/quotes?codes=328130,240810
├── lib/
│   ├── stock.mjs         네이버 금융 조회 + 지표 계산 (hubbox stock_api.py 포팅)
│   └── stocklist.mjs     종목 사전 (자동 생성, 번들용)
├── public/               정적 PWA (index.html · styles.css · app.js · manifest · sw.js · 아이콘)
├── stocklist.json        종목 사전 원본 (4,328종목, 네이버 스냅샷)
├── scripts/              dev-server.mjs(로컬 확인용) · gen-icons.py · gen-stocklist.py
├── tests/                api.test.mjs(통합 129건) · qa-shots.mjs(모바일 화면 30건)
├── vercel.json
└── package.json          "type": "module", 의존성 없음
```

### 데이터 출처 (네이버 금융, 공식 API 아님)

| 용도 | 엔드포인트 |
|---|---|
| 현재가·등락률 | `polling.finance.naver.com/api/realtime/domestic/stock/{code}` (여러 종목은 `,`로 묶음) |
| 일봉 | `api.stock.naver.com/chart/domestic/item/{code}/day?startDateTime=YYYYMMDD&endDateTime=YYYYMMDD` |
| 5분봉 | `api.stock.naver.com/chart/domestic/item/{code}/minute5` |

- 5분봉은 **정규장(09:00~15:30) 봉만** 써서 VWAP·EMA를 계산합니다(시간외 단일가 제외).
- 서버 메모리 캐시: 시세 15~20초(장중) / 2~3분(장외), 일봉·5분봉 60~180초.
- 모든 시간 계산은 **Asia/Seoul** 기준입니다(서버가 UTC여도 동일).

## 로컬 실행

```bash
node scripts/dev-server.mjs 8787     # → http://localhost:8787
npm test                             # API·PWA 통합 테스트(실제 네이버 조회)
```

화면 QA(헤드리스 크롬, 390×844)는 이 환경 기준:

```bash
PLAYWRIGHT_BROWSERS_PATH=/workspace/.cache/ms-playwright \
LD_LIBRARY_PATH=/workspace/.libs node tests/qa-shots.mjs
```

## Vercel 배포

의존성이 없어서 빌드 단계가 없습니다.

```bash
# 1) GitHub 저장소 만들고 push
git remote add origin https://github.com/<계정>/kr-scalp-pwa.git
git push -u origin main

# 2) Vercel에서 Import (또는 CLI)
npx vercel --prod
```

- Framework Preset: **Other**, Root Directory: 저장소 루트, Build Command: 없음, Output Directory: `public`(vercel.json에 지정됨).
- `vercel.json`에 함수 리전 `icn1`(서울)을 지정합니다 — 네이버 금융이 해외 IP를 막는 경우를 줄이고 응답도 빠릅니다.
- 배포 후 폰 크롬에서 주소를 열고 **⋮ → 앱 설치 / 홈 화면에 추가**.

## 디자인 규칙 (2026-11-27 지정)

- 야간 배경 `#0F172A`, 카드 `#1E293B` (순수 `#000000` 금지), 라이트 모드 지원(기본은 시스템 연동)
- 카드 여백 `16px` · 카드 간격 `12px` · 라운드 `16px`
- 강조색은 블루 `#3B82F6` 하나 (상승 빨강 `#F87171` · 하락 파랑 `#60A5FA`는 시세 숫자에만)
- 본문 16px 이상, 버튼 높이 48px 이상

## 주의

- 네이버 금융의 비공식 엔드포인트라 예고 없이 바뀌거나 일시 차단될 수 있습니다. 응답이 비면 잠시 뒤 새로고침하세요.
- 계산값은 참고 자료입니다. 투자 판단과 책임은 본인에게 있습니다.
- 이 앱은 매매 주문을 넣지 않습니다(조회·계산 전용).
