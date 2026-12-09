/* 국장 단타 · 매매전략 — 화면 로직
   · 첫 화면은 🔥 단타 세팅, 종목 검색·빠른 칩은 상단 고정
   · 5분봉 자동 판정(3조건) + 새로고침 + 장중 자동 갱신(30/60초)
   · 일봉 전략과 손절·익절 가격표, 관심 종목(localStorage)
*/
(function () {
  'use strict';

  var $ = function (id) { return document.getElementById(id); };
  var esc = function (s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  };
  var money = function (n) { return n == null ? '-' : Number(n).toLocaleString('ko-KR'); };
  var won = function (n) { return n == null ? '-' : money(n) + '원'; };
  var pctTxt = function (v) { return (v > 0 ? '+' : '') + Number(v || 0).toFixed(2) + '%'; };
  var toneOf = function (v) { return v > 0 ? 'up' : v < 0 ? 'down' : 'flat'; };
  var arrow = function (v) { return v > 0 ? '▲ ' : v < 0 ? '▼ ' : ''; };
  var hhmmss = function (d) {
    var p = function (n) { return ('0' + n).slice(-2); };
    return p(d.getHours()) + ':' + p(d.getMinutes()) + ':' + p(d.getSeconds());
  };

  var QUICK = [
    ['루닛', '328130'], ['원익IPS', '240810'], ['삼현', '437730'], ['올릭스', '226950'],
    ['이수페타시스', '007660'], ['삼성전자', '005930'], ['SK하이닉스', '000660']
  ];
  var K = {
    fav: 'krscalp.favs.v1',
    auto: 'krscalp.auto.v1',
    theme: 'krscalp.theme.v1',
    last: 'krscalp.last.v1'
  };

  var state = {
    code: null,
    data: null,
    tab: 'scalp',
    favs: [],
    busy: false,
    error: null,
    auto: 0,
    remain: 0,
    timer: null,
    lastOk: null,
    buy: '',
    sugTimer: null,
    install: null,
    reqSeq: 0
  };

  /* ───────────────────────────── 저장소 */
  function readJSON(key, dflt) {
    try {
      var v = JSON.parse(localStorage.getItem(key) || 'null');
      return v == null ? dflt : v;
    } catch (e) { return dflt; }
  }
  function writeJSON(key, val) {
    try { localStorage.setItem(key, JSON.stringify(val)); } catch (e) {}
  }

  function toast(msg) {
    var t = $('toast');
    if (!t) return;
    t.textContent = msg;
    t.className = 'on';
    clearTimeout(toast._t);
    toast._t = setTimeout(function () { t.className = ''; }, 2200);
  }

  /* ───────────────────────────── 테마 */
  function applyTheme(mode) {
    if (mode === 'light' || mode === 'dark') document.documentElement.setAttribute('data-theme', mode);
    else document.documentElement.removeAttribute('data-theme');
    var dark = mode === 'dark' || (!mode && window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches);
    $('themeBtn').textContent = dark ? '☀️' : '🌙';
    $('themeBtn').setAttribute('aria-label', dark ? '낮 모드로 전환' : '밤 모드로 전환');
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', dark ? '#0F172A' : '#F1F5F9');
  }
  function toggleTheme() {
    var cur = document.documentElement.getAttribute('data-theme');
    var dark = cur === 'dark' || (!cur && window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches);
    var next = dark ? 'light' : 'dark';
    applyTheme(next);
    writeJSON(K.theme, next);
  }

  /* ───────────────────────────── 관심 종목 */
  function loadFavs() {
    var a = readJSON(K.fav, []);
    state.favs = Array.isArray(a) ? a.filter(function (x) { return x && x.code; }) : [];
    var c = $('favCnt');
    if (c) c.textContent = state.favs.length;
  }
  function saveFavs() {
    writeJSON(K.fav, state.favs);
    var c = $('favCnt');
    if (c) c.textContent = state.favs.length;
  }
  function isFav(code) {
    return state.favs.some(function (f) { return f.code === code; });
  }
  function addFav(code, name, market) {
    if (!code) return false;
    if (isFav(code)) return false;
    state.favs.push({ code: code, name: name || code, market: market || '' });
    saveFavs();
    return true;
  }
  function toggleFavItem(code, name, market) {
    if (!code) return;
    if (isFav(code)) {
      state.favs = state.favs.filter(function (f) { return f.code !== code; });
      toast((name || '종목') + '을 관심에서 뺐어요');
    } else {
      state.favs.push({ code: code, name: name || code, market: market || '' });
      toast((name || '종목') + '을 관심에 저장했어요');
    }
    saveFavs();
    if (state.tab === 'scalp') renderScalp();
    else if (state.tab === 'strategy') renderStrategy();
    else renderFavs();
  }

  /* ───────────────────────────── 상단 칩 · 검색 */
  function renderChips() {
    var box = $('chips');
    if (!box) return;
    box.innerHTML = QUICK.map(function (q) {
      var on = q[1] === state.code ? ' on' : '';
      return '<button type="button" class="chip' + on + '" data-code="' + esc(q[1]) + '">' + esc(q[0]) + '</button>';
    }).join('');
  }

  function closeSug() {
    var s = $('sug');
    if (s) { s.className = 'sug'; s.innerHTML = ''; }
  }

  function renderSug(list) {
    var s = $('sug');
    if (!s) return;
    if (!list || !list.length) { closeSug(); return; }
    s.innerHTML = list.map(function (r) {
      return '<button type="button" role="option" data-code="' + esc(r.code) + '" data-name="' + esc(r.name) + '">' +
        '<span class="sn">' + esc(r.name) + '</span>' +
        '<span class="sc">' + esc(r.code) + ' · ' + esc(r.market || '') + '</span></button>';
    }).join('');
    s.className = 'sug on';
  }

  function search(q) {
    clearTimeout(state.sugTimer);
    if (!q || !q.trim()) { closeSug(); return; }
    state.sugTimer = setTimeout(function () {
      fetch('/api/search?q=' + encodeURIComponent(q.trim()))
        .then(function (r) { return r.json(); })
        .then(function (j) { renderSug((j && j.results) || []); })
        .catch(function () { closeSug(); });
    }, 200);
  }

  function pick(code, name) {
    var q = $('q');
    if (q) { q.value = name || ''; q.blur(); }
    closeSug();
    if (!code) return;
    if (code !== state.code) state.buy = ''; // 종목이 바뀌면 입력 매수가는 초기화
    if (state.tab === 'fav') switchTab('scalp');
    toast((name || code) + ' 불러오는 중…');
    analyze(code, state.buy, { force: true });
  }

  /* ───────────────────────────── 분석 요청 */
  function setBusy(on) {
    state.busy = on;
    var b = $('scalpRefresh');
    if (b) {
      b.disabled = on;
      b.innerHTML = on ? '<span class="spin"></span>불러오는 중' : '🔄 새로고침';
    }
  }

  function analyze(code, buy, opts) {
    opts = opts || {};
    if (!code) return;
    if (state.busy && !opts.force) return;
    var mySeq = ++state.reqSeq;
    var cleanBuy = buy && String(buy).replace(/[^0-9]/g, '') ? String(buy).replace(/[^0-9]/g, '') : '';
    setBusy(true);
    var url = '/api/analyze?code=' + encodeURIComponent(code);
    if (cleanBuy) url += '&buy_price=' + encodeURIComponent(cleanBuy);

    fetch(url)
      .then(function (r) { return r.json(); })
      .then(function (j) {
        if (mySeq !== state.reqSeq) return;
        setBusy(false);
        if (!j || !j.ok) {
          var msg = (j && j.error) || '계산에 실패했어요.';
          if (state.data) { toast(msg); return; }
          state.error = msg;
          render();
          return;
        }
        state.code = j.analysis.code;
        state.buy = cleanBuy;
        state.error = null;
        state.data = j.analysis;
        state.lastOk = new Date();
        state.remain = state.auto;
        writeJSON(K.last, { code: j.analysis.code, name: j.analysis.name });
        render();
        if (!opts.silent) window.scrollTo({ top: 0, behavior: 'smooth' });
      })
      .catch(function () {
        if (mySeq !== state.reqSeq) return;
        setBusy(false);
        var msg = navigator.onLine === false
          ? '인터넷이 끊겨 있어요. 연결을 확인하고 새로고침해 주세요.'
          : '네트워크 오류로 계산하지 못했어요. 잠시 후 다시 시도해 주세요.';
        if (state.data) { toast(msg); return; }
        state.error = msg;
        render();
      });
  }

  /* ───────────────────────────── 자동 갱신 */
  function renderAuto() {
    var seg = $('autoSeg');
    if (seg) {
      Array.prototype.forEach.call(seg.querySelectorAll('button'), function (b) {
        b.classList.toggle('on', Number(b.getAttribute('data-sec')) === state.auto);
      });
    }
    updateAutoLine();
  }
  function updateAutoLine() {
    var el = $('autoLine');
    if (!el) return;
    if (!state.auto) {
      el.innerHTML = '<span class="dot"></span>자동 갱신 꺼짐 · 필요할 때 새로고침을 누르세요';
      return;
    }
    var s = Math.max(0, state.remain);
    el.innerHTML = '<span class="dot live"></span>' + (document.hidden ? '화면이 꺼져 있어 잠시 멈춤' :
      '자동 갱신 ' + state.auto + '초 · 다음 ' + ('0' + Math.floor(s / 60)).slice(-2) + ':' + ('0' + (s % 60)).slice(-2));
  }
  function setAuto(sec) {
    state.auto = sec;
    state.remain = sec;
    writeJSON(K.auto, sec);
    renderAuto();
    clearInterval(state.timer);
    if (sec > 0) {
      state.timer = setInterval(function () {
        if (document.hidden || state.busy) return;
        state.remain -= 1;
        if (state.remain <= 0) {
          state.remain = state.auto;
          if (state.tab === 'fav') loadFavQuotes();
          if (state.code) analyze(state.code, state.buy, { silent: true, force: true });
        }
        updateAutoLine();
      }, 1000);
    }
  }

  /* ───────────────────────────── 공통 조각 */
  function quoteCard(d, withChart) {
    var cls = toneOf(d.change);
    var live = d.status === 'OPEN';
    var t = d.tradedAt ? d.tradedAt.replace('T', ' ').slice(0, 16) : '';
    var fav = isFav(d.code);
    return '<div class="card">' +
      '<div class="q-head">' +
        '<div class="q-meta">' +
          '<span class="tag accent">' + esc(d.code) + '</span>' +
          '<span class="tag">' + esc(d.market) + '</span>' +
          (d.type && d.type !== 'stock' ? '<span class="tag">' + esc(String(d.type).toUpperCase()) + '</span>' : '') +
          '<span class="tag' + (live ? ' live' : '') + '">' + (live ? '● 장중' : '장 마감') + '</span>' +
        '</div>' +
        '<button type="button" class="fav-pill' + (fav ? ' on' : '') + '" data-fav-toggle="1">' +
          (fav ? '★ 관심 중' : '☆ 관심 저장') +
        '</button>' +
      '</div>' +
      '<div class="q-name">' + esc(d.name) + '</div>' +
      '<div class="q-price ' + cls + '">' + won(d.price) + '</div>' +
      '<div class="q-chg ' + cls + '">' + arrow(d.change) + won(Math.abs(d.change)) + ' (' + pctTxt(d.changePct) + ')</div>' +
      '<div class="q-time">전일 종가 ' + won(d.prevClose) + (t ? ' · ' + esc(t) + ' 기준' : '') +
        (d.dayHigh ? '<br>당일 ' + money(d.dayLow) + ' ~ ' + money(d.dayHigh) + '원' : '') + '</div>' +
      (withChart ? sparkBlock(d) : '') +
      '</div>';
  }

  function spark(vals, up) {
    var n = vals.length;
    if (n < 2) return '';
    var mn = Math.min.apply(null, vals), mx = Math.max.apply(null, vals);
    var span = (mx - mn) || 1, W = 300, H = 100, pad = 6;
    var pts = vals.map(function (v, i) {
      var x = pad + i * (W - pad * 2) / (n - 1);
      var y = H - pad - ((v - mn) / span) * (H - pad * 2);
      return [x.toFixed(1), y.toFixed(1)];
    });
    var line = pts.map(function (p, i) { return (i ? 'L' : 'M') + p[0] + ' ' + p[1]; }).join(' ');
    var area = line + ' L' + (W - pad) + ' ' + H + ' L' + pad + ' ' + H + ' Z';
    var solid = up ? '#F87171' : '#60A5FA';
    var gid = up ? 'sparkUp' : 'sparkDown';
    return '<svg viewBox="0 0 300 100" preserveAspectRatio="none" aria-hidden="true" style="height:110px">' +
      '<defs><linearGradient id="' + gid + '" x1="0" y1="0" x2="0" y2="1">' +
      '<stop offset="0%" stop-color="' + solid + '" stop-opacity="0.28"/>' +
      '<stop offset="100%" stop-color="' + solid + '" stop-opacity="0.02"/></linearGradient></defs>' +
      '<path d="' + area + '" fill="url(#' + gid + ')"/>' +
      '<path d="' + line + '" fill="none" stroke="' + solid + '" stroke-width="2.4" ' +
      'stroke-linejoin="round" stroke-linecap="round" vector-effect="non-scaling-stroke"/></svg>';
  }

  function sparkBlock(d) {
    var s = d.chartStart, e = d.chartEnd;
    var lab = function (v) { return String(v || '').length === 8 ? v.slice(4, 6) + '/' + v.slice(6, 8) : v; };
    return '<div class="chart"><div class="chart-head"><span class="k">최근 30거래일 흐름</span>' +
      '<span class="v">' + lab(s) + ' ~ ' + lab(e) + ' · 20일 ' + money(d.low20) + '~' + money(d.high20) + '원</span></div>' +
      spark(d.chart, d.chartUp) + '</div>';
  }

  /* ───────────────────────────── 5분봉 차트 */
  function intradayChart(series) {
    var rows = (series || []).filter(function (r) { return r && r.c != null; });
    if (rows.length < 2) return '';
    var W = 320, PH = 132, VH = 30, GAP = 8, padT = 8, padB = 4;
    var vals = [];
    rows.forEach(function (r) {
      vals.push(r.c);
      if (r.vwap != null) vals.push(r.vwap);
      if (r.e9 != null) vals.push(r.e9);
      if (r.e21 != null) vals.push(r.e21);
    });
    var mn = Math.min.apply(null, vals), mx = Math.max.apply(null, vals);
    if (mx === mn) { mx += 1; mn -= 1; }
    var x = function (i) { return (i * W) / (rows.length - 1); };
    var y = function (v) { return padT + (PH - padT - padB) * (1 - (v - mn) / (mx - mn)); };
    var path = function (key) {
      var d = '', pen = false;
      rows.forEach(function (r, i) {
        var v = r[key];
        if (v == null) { pen = false; return; }
        d += (pen ? 'L' : 'M') + x(i).toFixed(1) + ' ' + y(v).toFixed(1) + ' ';
        pen = true;
      });
      return d.trim();
    };
    var maxV = Math.max.apply(null, rows.map(function (r) { return r.v || 0; })) || 1;
    var bw = Math.max(1, (W / rows.length) * 0.62);
    var bars = rows.map(function (r, i) {
      var h = ((r.v || 0) / maxV) * VH;
      var up = i === 0 ? true : r.c >= rows[i - 1].c;
      return '<rect x="' + (x(i) - bw / 2).toFixed(1) + '" y="' + (PH + GAP + (VH - h)).toFixed(1) +
        '" width="' + bw.toFixed(1) + '" height="' + h.toFixed(1) + '" fill="' + (up ? '#F87171' : '#60A5FA') + '" opacity="0.35"/>';
    }).join('');
    var totalH = PH + GAP + VH;
    return '<div class="chart">' +
      '<div class="chart-head"><span class="k">5분봉 흐름 · 가격·VWAP·EMA</span>' +
      '<span class="v">' + money(mn) + ' ~ ' + money(mx) + '원</span></div>' +
      '<svg viewBox="0 0 ' + W + ' ' + totalH + '" preserveAspectRatio="none" aria-label="5분봉 차트">' +
      '<g>' + bars + '</g>' +
      '<path d="' + path('vwap') + '" fill="none" stroke="#F59E0B" stroke-width="1.8" stroke-dasharray="5 4" vector-effect="non-scaling-stroke"/>' +
      '<path d="' + path('e21') + '" fill="none" stroke="#94A3B8" stroke-width="1.6" vector-effect="non-scaling-stroke"/>' +
      '<path d="' + path('e9') + '" fill="none" stroke="#3B82F6" stroke-width="1.8" vector-effect="non-scaling-stroke"/>' +
      '<path d="' + path('c') + '" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linejoin="round" vector-effect="non-scaling-stroke"/>' +
      '</svg>' +
      '<div class="chart-x"><span>' + esc(rows[0].t) + '</span><span>' + esc(rows[rows.length - 1].t) + '</span></div>' +
      '<div class="legend">' +
      '<span><i style="background:currentColor"></i>가격</span>' +
      '<span><i style="background:#F59E0B"></i>VWAP</span>' +
      '<span><i style="background:#3B82F6"></i>EMA9</span>' +
      '<span><i style="background:#94A3B8"></i>EMA21</span>' +
      '</div></div>';
  }

  /* ───────────────────────────── 🔥 단타 세팅 */
  function renderScalp() {
    var box = $('scalpBody');
    if (!box) return;
    var d = state.data;

    if (!d) {
      box.innerHTML = state.error
        ? '<div class="card"><div class="err">⚠️ ' + esc(state.error) + '<small>종목명이나 6자리 코드로 다시 검색해 보세요.</small></div>' +
          '<div class="ctrl"><button type="button" class="btn primary grow" id="retryBtn">다시 시도</button></div></div>'
        : '<div class="card loadcard"><div class="skel" style="width:40%"></div><div class="skel" style="width:70%;height:34px"></div><div class="skel" style="width:55%"></div><div class="skel" style="height:60px"></div></div>';
      if (state.error) bindDynamic();
      return;
    }

    var sc = d.scalp || {};
    var fav = isFav(d.code);
    var html = quoteCard(d, false);

    /* 5분봉 데이터가 없을 때 */
    if (!sc.ok) {
      html += '<div class="card">' +
        '<div class="card-h"><h2>🔥 ' + esc(d.name) + ' 단타 세팅</h2><span class="side">5분봉</span></div>' +
        '<div class="sub">' + esc(sc.message || '5분봉 데이터가 부족해 자동 판정을 못 했어요.') +
        '<br>거래가 적은 종목이거나 장 시작 전이면 5분봉이 아직 없을 수 있어요. 잠시 뒤 새로고침해 보세요.</div>' +
        controlsHtml() +
        '</div>' +
        '<div class="card"><button type="button" class="btn grow" data-fav-toggle="1" style="width:100%">' +
        (fav ? '★ 관심 종목에서 빼기' : '☆ 관심 종목에 저장') + '</button></div>' +
        helpHtml();
      box.innerHTML = html;
      bindDynamic();
      return;
    }

    var setup = [
      { k: '차트', v: '5분봉', n: (sc.time ? sc.time + ' 마지막 봉' : '정규장 09:00~15:30') },
      { k: 'VWAP', v: won(sc.vwap), n: '당일 거래량 가중 평균' },
      {
        k: 'EMA 9 · 21',
        v: money(sc.ema9) + ' / ' + money(sc.ema21),
        n: sc.ema9 > sc.ema21 ? '9선 > 21선 정배열' : '9선 ≤ 21선 역배열',
        tone: sc.ema9 > sc.ema21 ? 'up' : 'down'
      },
      { k: '거래량', v: Number(sc.volRatio).toFixed(2) + '배', n: '직전 20봉 평균 대비' }
    ].map(function (it) {
      return '<div class="ind"><div class="k">' + esc(it.k) + '</div><div class="v">' + esc(it.v) + '</div>' +
        '<div class="n ' + (it.tone || '') + '">' + esc(it.n) + '</div></div>';
    }).join('');

    var steps = (sc.checks || []).map(function (c) {
      return '<div class="step' + (c.ok ? ' on' : '') + '">' +
        '<span class="step-no">' + c.no + '</span>' +
        '<span class="step-txt"><b>' + esc(c.label) + '</b><small>' + esc(c.detail) + '</small></span>' +
        '<span class="step-badge">' + esc(c.badge) + '</span></div>';
    }).join('');

    var failed = (sc.checks || []).filter(function (c) { return !c.ok; })
      .map(function (c) { return c.no + '번 ' + c.badge; }).join(' · ');
    var closed = d.status !== 'OPEN';
    var when = closed ? esc(sc.time) + ' 마지막 봉 · 장 마감 — 다음 장에 다시 확인하세요' : esc(sc.time) + ' 5분봉 기준 · ' + sc.passed + '/3';
    var verdict = sc.allPass
      ? '<div class="verdict ok">✅ 3조건 모두 충족!<br>진입 기준 통과<small>' + when + '</small></div>'
      : '<div class="verdict">⛔ 셋 중 하나라도 아니면<br>그날은 안 들어가는 게 답임 (' + sc.passed + '/3)' +
        (failed ? '<small>미달: ' + esc(failed) + '</small>' : '') + '</div>';

    html += '<div class="card">' +
      '<div class="card-h"><h2>🔥 ' + esc(d.name) + ' 단타 세팅</h2><span class="side">' + esc(sc.sessionDate || '') + ' 5분봉</span></div>' +
      '<div class="grid2 setup">' + setup + '</div>' +
      intradayChart(sc.series) +
      '</div>';

    html += '<div class="card">' +
      '<div class="card-h"><h2>👀 보는 순서 딱 3개</h2><span class="side">' + sc.passed + ' / ' + sc.total + ' 충족</span></div>' +
      '<div class="steps">' + steps + '</div>' +
      verdict +
      controlsHtml() +
      '</div>';

    html += '<div class="card">' +
      '<button type="button" class="btn grow" id="favToggle" style="width:100%">' +
      (fav ? '★ 관심 종목에서 빼기' : '☆ 관심 종목에 저장') + '</button></div>';

    html += helpHtml();
    box.innerHTML = html;
    bindDynamic();
    renderAuto();
  }

  function controlsHtml() {
    return '<div class="ctrl">' +
      '<button type="button" class="btn primary grow" id="scalpRefresh">🔄 새로고침</button>' +
      '<div class="seg" id="autoSeg" role="group" aria-label="자동 갱신 간격">' +
        '<button type="button" data-sec="0">끔</button>' +
        '<button type="button" data-sec="30">30초</button>' +
        '<button type="button" data-sec="60">60초</button>' +
      '</div></div>' +
      '<div class="auto-line" id="autoLine"></div>';
  }

  function helpHtml() {
    return '<details class="help"><summary>이 화면 어떻게 보는 거야?</summary><div class="body">' +
      '<b>1. 가격 > VWAP</b> — 당일 거래량 가중 평균가보다 위에 있으면 매수세가 이긴 자리예요.<br>' +
      '<b>2. EMA9 > EMA21</b> — 5분봉 단기 추세선이 정배열이면 흐름이 위쪽이에요.<br>' +
      '<b>3. 상승봉 + 거래량 1배 이상</b> — 오를 때 거래량이 붙어야 진짜 수급이에요.<br>' +
      '셋 다 맞을 때만 진입하고, 하나라도 아니면 그날은 쉬는 게 이 앱의 규칙이에요.' +
      '</div></details>' +
      '<details class="help"><summary>홈 화면에 앱처럼 설치하기</summary><div class="body">' +
      '안드로이드 크롬: 오른쪽 위 <b>⋮</b> → <b>앱 설치</b> 또는 <b>홈 화면에 추가</b>.<br>' +
      '설치하면 주소창 없이 전체 화면으로 열리고, 인터넷이 잠깐 끊겨도 화면은 열려요(시세는 안 됨).' +
      '</div></details>';
  }

  /* ───────────────────────────── 📈 일봉 전략 */
  function renderStrategy() {
    var box = $('stratBody');
    if (!box) return;
    var d = state.data;
    if (!d) {
      box.innerHTML = state.error
        ? '<div class="card"><div class="err">⚠️ ' + esc(state.error) + '</div></div>'
        : '<div class="card loadcard"><div class="skel" style="width:45%"></div><div class="skel" style="height:60px"></div></div>';
      return;
    }
    var s = d.strategy;
    var notes = (d.notes || []).map(function (n) {
      var c = n.tone === 'up' ? 'up' : n.tone === 'down' ? 'down' : 'flat';
      return '<div class="ind"><div class="k">' + esc(n.key) + '</div><div class="v">' + esc(n.value) + '</div>' +
        '<div class="n ' + c + '">' + esc(n.note) + '</div></div>';
    }).join('');

    var rows = d.plan.rows.map(function (r) {
      var c = r.tone === 'up' ? 'up' : r.tone === 'down' ? 'down' : 'flat';
      var p = (r.pct > 0 ? '+' : '') + Number(r.pct).toFixed(2) + '%';
      return '<div class="prow"><div class="l"><div class="lb">' + esc(r.label) + '</div>' +
        '<div class="nt">' + esc(r.note) + '</div></div>' +
        '<div class="r"><div class="pr ' + c + '">' + won(r.price) + '</div>' +
        '<div class="pc ' + c + '">' + (r.pct === 0 ? '기준' : p) + '</div></div></div>';
    }).join('');

    var baseLabel = d.plan.base === d.price ? '현재가 기준' : '입력가 기준';

    var sw = d.swing;
    var swingCard = '';
    if (sw && sw.ok) {
      var swChecks = (sw.checks || []).map(function (c) {
        return '<div class="step' + (c.ok ? ' on' : '') + '">' +
          '<div class="step-no">' + (c.ok ? '✓' : c.no) + '</div>' +
          '<div class="step-txt"><b>' + esc(c.label) + '</b><small>' + esc(c.detail) + '</small></div>' +
          '<div class="step-badge">' + esc(c.badge) + '</div></div>';
      }).join('');
      swingCard = '<div class="card">' +
        '<div class="card-h"><h2>📐 스윙 20일 이격도</h2><span class="side">' + sw.passed + ' / ' + sw.total + ' 충족</span></div>' +
        '<div class="strat-top"><span class="badge-tone ' + esc(sw.tone) + '">' + esc(sw.badge) + '</span>' +
        '<span class="ratio"><span>이격도</span>' + Number(sw.disparity).toFixed(1) + '%</span></div>' +
        '<p class="strat-act" style="margin-top:8px">' + esc(sw.summary) + '</p>' +
        '<div class="steps" style="margin-top:10px">' + swChecks + '</div>' +
      '</div>' +
      '<details class="help"><summary>스윙 20일 이격도 보는 법</summary><div class="body">' +
        '<b>공식</b>: 현재주가 ÷ 20일 이동평균선 × 100<br>' +
        '<b>1) 과열 구간 (108~115% 이상)</b> — 20일선에서 너무 멀어져 단기 과열 가능성, 추격매수 주의.<br>' +
        '<b>2) 눌림목 구간 (100~103% 부근)</b> — 상승 추세 유지 + 20일선 근처 조정, 조정 때 거래량 감소 후 반등 때 거래량·외인·기관 수급이 붙으면 후보.<br>' +
        '<b>⚠️ 주의</b> — 20일선이 하락 중이면 이격도가 낮아도 무조건 저점이 아니에요.' +
      '</div></details>';
    }

    box.innerHTML = quoteCard(d, true) +
      swingCard +
      '<div class="card">' +
        '<div class="strat-top"><span class="badge-tone ' + esc(s.tone) + '">' + esc(s.badge) + '</span>' +
        '<span class="ratio"><span>손익비</span>' + esc(s.ratio) + '</span></div>' +
        '<div class="strat-name">' + esc(s.name) + '</div>' +
        '<p class="strat-act">' + esc(s.action) + '</p>' +
        '<div class="reason"><b>💡 판정 근거</b> — ' + esc(s.reason) + '</div>' +
        '<div class="grid2">' + notes + '</div>' +
      '</div>' +
      '<div class="card">' +
        '<div class="card-h"><h2>🎯 매수 · 손절 · 익절</h2><span class="side">' + baseLabel + ' ' + won(d.plan.base) + '</span></div>' +
        '<div class="ctrl" style="margin-top:0;margin-bottom:6px">' +
          '<input id="buyInput" class="buyinput" inputmode="numeric" placeholder="희망 매수가 (비우면 현재가)" value="' + esc(state.buy ? money(Number(state.buy)) : '') + '" aria-label="희망 매수가" />' +
          '<button type="button" class="btn" id="buyApply">적용</button>' +
          '<button type="button" class="btn" id="buyClear">초기화</button>' +
        '</div>' +
        rows +
        '<div class="pnote">' + esc(d.plan.summary) + '<br>손절 -' + d.plan.riskPct + '% · 1차 익절 +' + d.plan.rewardPct + '% · 2차 손익비 ' + esc(d.plan.ratio2Text) + '</div>' +
      '</div>';
    bindStrategy();
  }

  function bindStrategy() {
    var apply = $('buyApply');
    if (apply) apply.addEventListener('click', function () {
      var v = ($('buyInput').value || '').replace(/[^0-9]/g, '');
      analyze(state.code, v, {});
    });
    var clear = $('buyClear');
    if (clear) clear.addEventListener('click', function () {
      state.buy = '';
      analyze(state.code, '', {});
    });
    var inp = $('buyInput');
    if (inp) inp.addEventListener('input', function () {
      var v = this.value.replace(/[^0-9]/g, '');
      this.value = v ? money(Number(v)) : '';
    });
  }

  /* ───────────────────────────── ★ 관심 종목 */
  function renderFavs() {
    var box = $('favBody');
    if (!box) return;
    var cur = state.data;
    var quickAdd = (cur && !isFav(cur.code))
      ? '<button type="button" class="btn primary grow" id="favAddCur" style="width:100%;margin-bottom:10px">+ 지금 보는 ' + esc(cur.name) + ' 바로 추가</button>'
      : '';
    var addCard = '<div class="card">' +
      '<div class="card-h"><h2>➕ 관심 종목 추가</h2><span class="side">검색해서 바로 저장</span></div>' +
      quickAdd +
      '<div class="fav-add-wrap">' +
        '<input id="favSearch" type="search" inputmode="search" autocomplete="off" placeholder="추가할 종목명 또는 6자리 코드 입력" aria-label="관심 종목 추가 검색" />' +
      '</div>' +
      '<div id="favSug"></div>' +
      '</div>';

    if (!state.favs.length) {
      box.innerHTML = addCard +
        '<div class="card empty"><div class="ee">★</div><h3>저장한 종목이 없어요</h3>' +
        '<p>위에서 종목을 검색해 추가하거나,<br>종목 화면 위쪽 <b>☆ 관심 저장</b>을 누르면 여기에 모여요.</p></div>';
      bindFavAdd();
      return;
    }
    var rows = state.favs.map(function (f, i) {
      return '<div class="favrow">' +
        '<button type="button" class="info" data-open="' + i + '">' +
          '<div class="fn">' + esc(f.name || f.code) + '</div>' +
          '<div class="fc">' + esc(f.code) + (f.market ? ' · ' + esc(f.market) : '') + '</div></button>' +
        '<div class="fr"><div class="fp" data-p="' + esc(f.code) + '">—</div>' +
          '<div class="fch" data-c="' + esc(f.code) + '"></div></div>' +
        '<button type="button" class="delx" data-del="' + i + '" aria-label="' + esc(f.name || f.code) + ' 삭제">삭제</button>' +
      '</div>';
    }).join('');
    box.innerHTML = addCard +
      '<div class="card">' +
      '<div class="card-h"><h2>★ 관심 종목</h2><span class="side" id="favTime">불러오는 중…</span></div>' +
      rows + '</div>' +
      '<div class="ctrl"><button type="button" class="btn grow" id="favRefresh" style="width:100%">🔄 시세 새로고침</button></div>';
    bindFavAdd();
    loadFavQuotes();

    var rb = $('favRefresh');
    if (rb) rb.addEventListener('click', loadFavQuotes);
  }

  function bindFavAdd() {
    var addCur = $('favAddCur');
    if (addCur) addCur.addEventListener('click', function () {
      if (!state.data) return;
      var d = state.data;
      if (addFav(d.code, d.name, d.market)) {
        toast(d.name + '을 관심에 저장했어요');
        renderFavs();
      }
    });
    var inp = $('favSearch');
    var sug = $('favSug');
    if (!inp || !sug) return;
    var timer = null;
    function renderFavSug(list) {
      if (!list || !list.length) { sug.innerHTML = ''; return; }
      sug.innerHTML = '<div class="fav-sug">' + list.map(function (r) {
        var added = isFav(r.code);
        return '<button type="button" data-fadd-code="' + esc(r.code) + '" data-fadd-name="' + esc(r.name) + '" data-fadd-mkt="' + esc(r.market || '') + '">' +
          '<span class="sn">' + esc(r.name) + '</span>' +
          '<span class="sc">' + esc(r.code) + (added ? ' · 저장됨' : ' · + 추가') + '</span></button>';
      }).join('') + '</div>';
    }
    inp.addEventListener('input', function () {
      clearTimeout(timer);
      var v = this.value.trim();
      if (!v) { sug.innerHTML = ''; return; }
      timer = setTimeout(function () {
        fetch('/api/search?q=' + encodeURIComponent(v))
          .then(function (r) { return r.json(); })
          .then(function (j) { renderFavSug((j && j.results) || []); })
          .catch(function () { sug.innerHTML = ''; });
      }, 200);
    });
    inp.addEventListener('keydown', function (ev) {
      if (ev.key !== 'Enter') return;
      ev.preventDefault();
      var first = sug.querySelector('[data-fadd-code]');
      if (first) { first.click(); return; }
      var v = this.value.trim();
      if (!v) return;
      fetch('/api/search?q=' + encodeURIComponent(v))
        .then(function (r) { return r.json(); })
        .then(function (j) {
          var list = (j && j.results) || [];
          if (!list.length) { toast('‘' + v + '’ 종목을 찾지 못했어요'); return; }
          var r = list[0];
          if (addFav(r.code, r.name, r.market)) toast(r.name + '을 관심에 저장했어요');
          else toast(r.name + '은 이미 관심에 있어요');
          renderFavs();
        })
        .catch(function () { toast('검색에 실패했어요'); });
    });
  }

  /* 관심 종목 목록은 요소가 그대로라 한 번만 연결한다 */
  function bindFavBox() {
    $('favBody').addEventListener('click', function (ev) {
      var fadd = ev.target.closest('[data-fadd-code]');
      if (fadd) {
        var code = fadd.getAttribute('data-fadd-code');
        var name = fadd.getAttribute('data-fadd-name');
        var mkt = fadd.getAttribute('data-fadd-mkt');
        if (addFav(code, name, mkt)) toast(name + '을 관심에 저장했어요');
        else toast(name + '은 이미 관심에 있어요');
        renderFavs();
        return;
      }
      var del = ev.target.closest('[data-del]');
      if (del) {
        var i = Number(del.getAttribute('data-del'));
        var nm = (state.favs[i] || {}).name || '종목';
        state.favs.splice(i, 1);
        saveFavs();
        renderFavs();
        toast(nm + '을 관심에서 뺐어요');
        return;
      }
      var open = ev.target.closest('[data-open]');
      if (open) {
        var f = state.favs[Number(open.getAttribute('data-open'))];
        if (!f) return;
        pick(f.code, f.name || f.code);
      }
    });
  }

  function loadFavQuotes() {
    var codes = state.favs.map(function (f) { return f.code; });
    if (!codes.length) return;
    fetch('/api/quotes?codes=' + encodeURIComponent(codes.join(',')))
      .then(function (r) { return r.json(); })
      .then(function (j) {
        (j.quotes || []).forEach(function (q) {
          var pe = document.querySelector('#favBody [data-p="' + q.code + '"]');
          var ce = document.querySelector('#favBody [data-c="' + q.code + '"]');
          if (pe && q.price != null) pe.textContent = won(q.price);
          if (ce && q.changePct != null) {
            ce.textContent = arrow(q.change) + pctTxt(q.changePct);
            ce.className = 'fch ' + toneOf(q.change);
          } else if (ce) {
            ce.textContent = '시세 없음';
            ce.className = 'fch';
          }
        });
        var t = $('favTime');
        if (t) t.textContent = hhmmss(new Date()).slice(0, 5) + ' 기준';
      })
      .catch(function () {
        var t = $('favTime');
        if (t) t.textContent = '시세를 못 불러왔어요';
      });
  }

  /* ───────────────────────────── 탭 */
  function switchTab(which) {
    state.tab = which;
    Array.prototype.forEach.call(document.querySelectorAll('#tabs [data-tab]'), function (b) {
      var on = b.getAttribute('data-tab') === which;
      b.classList.toggle('on', on);
      b.setAttribute('aria-selected', on ? 'true' : 'false');
    });
    $('view-scalp').hidden = which !== 'scalp';
    $('view-strategy').hidden = which !== 'strategy';
    $('view-fav').hidden = which !== 'fav';
    if (which === 'fav') renderFavs();
    if (which === 'scalp') renderScalp();
    if (which === 'strategy') renderStrategy();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  /* ───────────────────────────── 동적 버튼 연결 */
  function bindDynamic() {
    var retry = $('retryBtn');
    if (retry) retry.addEventListener('click', function () {
      state.error = null;
      analyze(state.code || '328130', state.buy, { force: true });
    });
    var rf = $('scalpRefresh');
    if (rf) rf.addEventListener('click', function () {
      if (state.code) analyze(state.code, state.buy, { force: true });
    });
    var seg = $('autoSeg');
    if (seg) seg.addEventListener('click', function (ev) {
      var b = ev.target.closest('[data-sec]');
      if (!b) return;
      setAuto(Number(b.getAttribute('data-sec')));
      toast(Number(b.getAttribute('data-sec')) ? '자동 갱신 ' + b.getAttribute('data-sec') + '초' : '자동 갱신을 껐어요');
    });
    var ft = $('favToggle');
    if (ft) ft.addEventListener('click', function () {
      if (!state.data) return;
      toggleFavItem(state.data.code, state.data.name, state.data.market);
    });
  }

  /* ───────────────────────────── 전체 렌더 */
  function render() {
    var d = state.data;
    if (d) {
      $('hdrSub').textContent = d.name + ' · ' + d.market + ' · ' + won(d.price);
    }
    renderChips();
    if (state.tab === 'scalp') renderScalp();
    else if (state.tab === 'strategy') renderStrategy();
    else renderFavs();
  }

  /* ───────────────────────────── 시작 */
  function init() {
    applyTheme(readJSON(K.theme, null));
    loadFavs();
    state.auto = Number(readJSON(K.auto, 0)) || 0;
    if ([0, 30, 60].indexOf(state.auto) < 0) state.auto = 0;
    state.remain = state.auto;
    renderChips();
    renderAuto();
    if (state.auto > 0) setAuto(state.auto);

    bindFavBox();
    $('themeBtn').addEventListener('click', toggleTheme);
    $('tabs').addEventListener('click', function (ev) {
      var b = ev.target.closest('[data-tab]');
      if (b) switchTab(b.getAttribute('data-tab'));
    });

    var q = $('q');
    q.addEventListener('input', function () {
      $('qClear').hidden = !this.value;
      search(this.value);
    });
    q.addEventListener('focus', function () { if (this.value) search(this.value); });
    q.addEventListener('keydown', function (ev) {
      if (ev.key === 'Escape') { closeSug(); this.blur(); return; }
      if (ev.key !== 'Enter') return;
      ev.preventDefault();
      var first = document.querySelector('#sug button');
      if (first) { pick(first.getAttribute('data-code'), first.getAttribute('data-name')); return; }
      var v = this.value.trim();
      if (!v) return;
      var hit = QUICK.filter(function (x) { return x[0] === v; })[0];
      if (hit) { pick(hit[1], hit[0]); return; }
      fetch('/api/search?q=' + encodeURIComponent(v))
        .then(function (r) { return r.json(); })
        .then(function (j) {
          var list = (j && j.results) || [];
          if (list.length) pick(list[0].code, list[0].name);
          else toast('‘' + v + '’ 종목을 찾지 못했어요');
        })
        .catch(function () { toast('검색에 실패했어요'); });
    });

    $('qClear').addEventListener('click', function () {
      q.value = '';
      this.hidden = true;
      closeSug();
      q.focus();
    });

    document.addEventListener('click', function (ev) {
      if (ev.target.closest('[data-fav-toggle]')) {
        if (!state.data) return;
        toggleFavItem(state.data.code, state.data.name, state.data.market);
        return;
      }
      if (ev.target.closest('.sug button')) {
        var b = ev.target.closest('.sug button');
        pick(b.getAttribute('data-code'), b.getAttribute('data-name'));
        return;
      }
      if (!ev.target.closest('.searchwrap')) closeSug();
    });

    $('chips').addEventListener('click', function (ev) {
      var b = ev.target.closest('.chip');
      if (!b) return;
      pick(b.getAttribute('data-code'), b.textContent.trim());
    });

    window.addEventListener('online', function () { toast('인터넷이 다시 연결됐어요'); });
    window.addEventListener('offline', function () { toast('인터넷이 끊겼어요'); });
    document.addEventListener('visibilitychange', function () {
      if (!document.hidden) updateAutoLine();
    });

    /* 설치 버튼 */
    window.addEventListener('beforeinstallprompt', function (e) {
      e.preventDefault();
      state.install = e;
      $('installBtn').hidden = false;
    });
    $('installBtn').addEventListener('click', function () {
      if (!state.install) { toast('브라우저 메뉴 ⋮ → 홈 화면에 추가를 눌러 주세요'); return; }
      state.install.prompt();
      state.install.userChoice.then(function (res) {
        if (res.outcome === 'accepted') toast('홈 화면에 추가했어요');
        state.install = null;
        $('installBtn').hidden = true;
      });
    });
    window.addEventListener('appinstalled', function () {
      $('installBtn').hidden = true;
      toast('홈 화면에 추가했어요');
    });

    /* 마지막으로 본 종목, 없으면 루닛 */
    var last = readJSON(K.last, null);
    var code = last && last.code ? last.code : '328130';
    if (last && last.name) q.value = last.name;
    var wantTab = null;
    try { wantTab = new URLSearchParams(location.search).get('tab'); } catch (e) {}
    render();
    if (wantTab === 'fav' || wantTab === 'strategy') switchTab(wantTab);
    analyze(code, '', { silent: true });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();

  /* 서비스 워커 */
  if ('serviceWorker' in navigator) {
    window.addEventListener('load', function () {
      navigator.serviceWorker.register('/sw.js').catch(function () {});
    });
  }
})();
