/* 성준이 공부방 - 앱 로직 (2026-12-21 v2 개편판)
   - 저장 키(sungjun-study-v1)는 그대로 두고, 기존에 푼 기록은 지우지 않고 보존한다.
   - 날짜별·일차별로 답을 따로 저장해, 일차를 옮겨도 기록이 사라지지 않는다.
   - 한 문제는 한 번 풀면 '푼 것'으로 남는다. (일차를 넘겨 보거나 앱을 다시 열어도 그대로)
   - 하루 공부 시간을 재고, 과목 완료 + 복습으로 포인트가 쌓인다. (하루 0~3,000원)
   - 수학 20문제 주관식·단계별 힌트·펜 풀이칸, 발리 실전 회화, 한자 10칸 연습 격자,
     한국사 스토리텔링, 일기장(타자) 탭을 담았다.
   - 기록은 eunsu-ai 의 /api/study-log 로 올려 엄마 폰에서 형제 비교로 본다. */
(function () {
  'use strict';

  var DAYS = (window.STUDY_DAYS || []).slice().sort(function (a, b) { return a.day - b.day; });
  var STORE_KEY = 'sungjun-study-v1';
  var MOM_TOPIC = 'https://ntfy.sh/biblia-sj-mom-202611';
  var CYCLE = 30;

  /* 엄마 폰(은수AI비서)과 기록을 맞추는 곳 */
  var KID = 'sungjun';
  var SYNC_URL = 'https://eunsu-ai.vercel.app/api/study-log';
  var SYNC_Q = 'sungjun-study-syncq-v1';

  /* 과목을 끝냈을 때 쌓이는 기본 포인트 — 8과목 합계 2,000원 */
  var WEIGHTS = { math: 500, korean: 400, english: 220, hanja: 220, history: 220, science: 220, person: 110, shorts: 110 };
  var BASE_MAX = 2000;
  var REVIEW_PER_Q = 100;   // 다시 맞힌 문제 1문항
  var REVIEW_CAP = 10;      // 하루 복습 인정 문항 수 → 최대 1,000원
  var DAY_MAX = 3000;       // 학습 포인트 하루 상한
  var MIN_DAY_MS = 0;
  var MAX_DAY_MS = 4 * 60 * 60 * 1000;   // 하루 4시간까지만 인정

  var SUBJECTS = [
    { key: 'math', label: '수학' },
    { key: 'korean', label: '국어' },
    { key: 'shorts', label: '국어영상' },
    { key: 'english', label: '영어' },
    { key: 'hanja', label: '한자' },
    { key: 'history', label: '한국사' },
    { key: 'person', label: '위인' },
    { key: 'science', label: '과학' }
  ];

  var TABS = SUBJECTS.concat([{ key: 'diary', label: '일기장' }, { key: 'record', label: '기록·포인트' }]);

  var SHORTS = (window.KIMJUHEA_SHORTS && window.KIMJUHEA_SHORTS.videos) || [];
  var SQZ = (window.KIMJUHEA_SHORTS_QUIZ && window.KIMJUHEA_SHORTS_QUIZ.quiz) || {};
  var STROKES = window.HANJA_STROKES || {};

  var WEEKDAY = ['일요일', '월요일', '화요일', '수요일', '목요일', '금요일', '토요일'];

  /* ---------------- state ---------------- */

  var S = loadState();
  var activeTab = 'math';
  var viewDay = null;       // 지금 보고 있는 일차 (오늘 일차와 다르면 복습)
  var hintOpen = {};        // 문제별로 몇 단계까지 열었는지 (0~3)
  var diaryPick = null;     // 일기장에서 열어 둔 지난 날짜 (null이면 오늘)
  var solOpen = {};         // 수학 '풀이 보기' 펼침 상태 (일차:키)
  var padMem = {};          // 펜 풀이칸·한자 칸 캔버스 그림 기억 (재렌더해도 유지)
  var shortsPick = null;    // 지난 영상을 직접 골랐을 때 그 번호
  var shortsPlay = null;    // 지금 재생 중인 영상 id
  var shortsListAll = false;
  var histPlay = null;      // 한국사 영상 재생 중인 id
  var modelOpen = {};       // 모범 답안 펼침 상태
  var strokePlay = {};      // 획순 애니메이션 실행 표시

  function loadState() {
    var fallback = { v: 3, startDate: dateKey(new Date()), day: null, theme: null, records: {}, shorts: { watched: {}, qz: {} }, time: {}, fixed: {}, diary: {} };
    try {
      var raw = localStorage.getItem(STORE_KEY);
      if (!raw) return fallback;
      var parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object') return fallback;

      // 원본은 따로 한 번만 백업해 둔다(문제가 생겨도 되돌릴 수 있게).
      try {
        if (!localStorage.getItem(STORE_KEY + '-backup')) localStorage.setItem(STORE_KEY + '-backup', raw);
      } catch (e0) { /* 저장 공간 부족 등은 무시 */ }

      parsed.v = 3;
      parsed.records = parsed.records || {};
      parsed.time = (parsed.time && typeof parsed.time === 'object') ? parsed.time : {};
      parsed.fixed = (parsed.fixed && typeof parsed.fixed === 'object') ? parsed.fixed : {};

      Object.keys(parsed.records).forEach(function (date) {
        var r = parsed.records[date];
        if (!r || typeof r !== 'object') return;
        r.byDay = r.byDay || {};
        var dayNum = r.day || 1;
        // 옛 형식(ans/seen 한 벌)은 '개편 전 기록'으로 따로 보관한다.
        // 지우지 않고 r.ans/r.seen 도 그대로 남겨 둔다.
        if (!r.prev && r.ans && Object.keys(r.ans).length) {
          r.prev = { day: dayNum, ans: r.ans, seen: r.seen || {} };
        }
        // 일차별 저장 칸은 비어 있는 상태로 시작한다(새 문제에 옛 답이 붙지 않게).
        if (!r.byDay[dayNum]) r.byDay[dayNum] = { ans: {}, seen: {} };
        Object.keys(r.byDay).forEach(function (dn) {
          var b = r.byDay[dn];
          if (!b || typeof b !== 'object') { r.byDay[dn] = { ans: {}, seen: {} }; return; }
          b.ans = b.ans || {};
          b.seen = b.seen || {};
          b.wrong = b.wrong || {};
          b.write = b.write || {};
        });
      });

      if (!parsed.shorts || typeof parsed.shorts !== 'object') parsed.shorts = { watched: {}, qz: {} };
      if (!parsed.shorts.watched || typeof parsed.shorts.watched !== 'object') parsed.shorts.watched = {};
      if (!parsed.shorts.qz || typeof parsed.shorts.qz !== 'object') parsed.shorts.qz = {};
      if (!parsed.diary || typeof parsed.diary !== 'object') parsed.diary = {};
      if (!parsed.startDate) parsed.startDate = dateKey(new Date());
      return parsed;
    } catch (e) {
      return fallback;
    }
  }

  function saveState() {
    try { localStorage.setItem(STORE_KEY, JSON.stringify(S)); } catch (e) { /* 무시 */ }
    scheduleSyncLater();
  }

  /* 너무 자주 쓰지 않도록 잠깐 모아서 저장 */
  var saveTimer = null;
  function saveSoon() {
    if (saveTimer) return;
    saveTimer = setTimeout(function () { saveTimer = null; saveState(); }, 400);
  }

  function dateKey(d) {
    var y = d.getFullYear();
    var m = ('0' + (d.getMonth() + 1)).slice(-2);
    var dd = ('0' + d.getDate()).slice(-2);
    return y + '-' + m + '-' + dd;
  }
  function todayKey() { return dateKey(new Date()); }

  function todayRec() {
    var key = todayKey();
    if (!S.records[key]) S.records[key] = { day: null, notified: false, byDay: {} };
    var r = S.records[key];
    r.byDay = r.byDay || {};
    return r;
  }

  /* 오늘 몇 일차인가 — 공부한 날 수를 세어 정하고, 한 번 정해지면 그날은 바뀌지 않는다.
     (예전에는 앱을 열 때마다 다시 계산해, 이전·다음 일차를 눌렀다 돌아오면 풀었던 것이 사라진 것처럼 보였다) */
  function nextDayNumber() {
    var key = todayKey();
    var n = Object.keys(S.records).filter(function (k) { return k !== key && hasAnswers(S.records[k]); }).length + 1;
    return Math.min(CYCLE, Math.max(1, n));
  }
  function todayDayNum() { var r = todayRec(); return r.day || nextDayNumber(); }
  /* 오늘 일차는 첫 답을 저장할 때 확정한다 (앱을 열기만 해서는 일차가 올라가지 않게) */
  function ensureTodayDay() {
    var r = todayRec();
    if (!r.day) { r.day = nextDayNumber(); S.day = r.day; saveState(); }
    return r.day;
  }
  function currentDay() { return todayDayNum(); }
  function viewDayNum() { return viewDay || currentDay(); }
  function isReviewView() { return viewDayNum() !== currentDay(); }

  function bucket(dayNum) {
    var r = todayRec();
    if (!r.byDay[dayNum]) r.byDay[dayNum] = { ans: {}, seen: {} };
    var b = r.byDay[dayNum];
    b.ans = b.ans || {};
    b.seen = b.seen || {};
    b.wrong = b.wrong || {};
    b.write = b.write || {};
    return b;
  }
  function ansBox() { return bucket(viewDayNum()); }
  function writeBox() { ensureTodayDay(); return bucket(viewDayNum()); }

  function dayData(n) {
    for (var i = 0; i < DAYS.length; i++) { if (DAYS[i].day === n) return DAYS[i]; }
    return DAYS[0];
  }
  function thisDay() { return dayData(viewDayNum()); }

  function hasAnswers(r) {
    if (!r) return false;
    if (r.prev && r.prev.ans && Object.keys(r.prev.ans).length) return true;
    var b = r.byDay || {};
    for (var d in b) { if (b[d] && b[d].ans && Object.keys(b[d].ans).length) return true; }
    return false;
  }

  function studiedDates() {
    return Object.keys(S.records).filter(function (k) { return hasAnswers(S.records[k]); });
  }

  function nextDayNumberLegacy() {
    var n = studiedDates().length + 1;
    return Math.min(CYCLE, Math.max(1, n));
  }

  /* ---------------- 판정 도우미 ---------------- */

  function allAnswered(ans, prefix, total) {
    for (var i = 0; i < total; i++) { if (ans[prefix + i] === undefined) return false; }
    return true;
  }

  function shortsQuizDone(id) {
    var q = SQZ[id];
    if (!q || !q.length) return !!((S.shorts.watched || {})[id]);
    var a = (S.shorts.qz || {})[id] || {};
    for (var i = 0; i < q.length; i++) { if (a[i] === undefined) return false; }
    return true;
  }

  function shortsDoneOn(dateStr) {
    var w = S.shorts.watched || {};
    for (var id in w) {
      if (w[id] === dateStr && shortsQuizDone(id)) return true;
    }
    return false;
  }

  function doneMap(dayNum, b, dateStr) {
    var d = dayData(dayNum);
    var ans = (b && b.ans) || {};
    var seen = (b && b.seen) || {};
    var trItems = (d.english && d.english.travel && d.english.travel.items) || [];
    var travel = trItems.every(function (it, i) { return !!seen['t' + i]; });
    var nq = (d.english && d.english.news && d.english.news.quiz) ? d.english.news.quiz.length : 0;
    return {
      math: allAnswered(ans, 'm', (d.math.problems || []).length),
      korean: allAnswered(ans, 'k', koreanQuiz(d).length),
      shorts: dateStr ? shortsDoneOn(dateStr) : shortsQuizDone(currentShortVideo().id),
      english: travel && allAnswered(ans, 'eq', nq),
      hanja: !!(d.hanja && d.hanja.quiz && allAnswered(ans, 'j', d.hanja.quiz.length)),
      history: allAnswered(ans, 'h', (d.history.quiz || []).length),
      person: allAnswered(ans, 'p', (d.person.questions || []).length),
      science: allAnswered(ans, 's', (d.science.quiz || []).length) && ans.st0 !== undefined
    };
  }

  function progressNow() {
    var b = ansBox();
    var done = doneMap(viewDayNum(), b, todayKey());
    var n = SUBJECTS.filter(function (s) { return done[s.key]; }).length;
    return { done: done, count: n, total: SUBJECTS.length, bucket: b };
  }

  function streak() {
    var n = 0;
    var d = new Date();
    function studied(key) {
      var r = S.records[key];
      if (!r) return false;
      var b = r.byDay || {};
      for (var dn in b) {
        var dm = doneMap(Number(dn), b[dn], key);
        if (SUBJECTS.some(function (s) { return dm[s.key]; })) return true;
      }
      return false;
    }
    if (!studied(dateKey(d))) d.setDate(d.getDate() - 1);
    var guard = 0;
    while (studied(dateKey(d)) && guard < 400) { n++; d.setDate(d.getDate() - 1); guard++; }
    return n;
  }

  /* ---------------- 공부 시간 ----------------
     앱을 켜고 문제를 푸는 동안의 시간을 잰다. 3분 넘게 손을 떼면 새로 시작하고,
     화면을 보고 있는 동안에는 30초마다 조금씩 더한다 (하루 4시간까지). */

  function timeToday() {
    var k = todayKey();
    if (!S.time) S.time = {};
    if (!S.time[k] || typeof S.time[k] !== 'object') S.time[k] = { ms: 0, first: null, last: null };
    var t = S.time[k];
    t.ms = t.ms || 0;
    return t;
  }
  function timeMsOn(date) {
    var t = S.time && S.time[date];
    return (t && t.ms) || 0;
  }
  function minutesOn(date) { return Math.round(timeMsOn(date) / 60000); }
  function minutesToday() { return minutesOn(todayKey()); }

  var ACTIVE_GAP = 3 * 60 * 1000;   // 이 시간 안에 한 동작은 이어서 공부한 것으로 본다
  function touchActivity() {
    var t = timeToday();
    var now = Date.now();
    if (t.last && now - t.last <= ACTIVE_GAP) t.ms += Math.min(now - t.last, ACTIVE_GAP);
    if (!t.first) t.first = now;
    t.last = now;
    if (t.ms > MAX_DAY_MS) t.ms = MAX_DAY_MS;
    saveSoon();
  }
  var beatTimer = null;
  function beat() {
    if (document.visibilityState !== 'visible') return;
    var t = timeToday();
    var now = Date.now();
    if (t.last && now - t.last <= ACTIVE_GAP) {
      t.ms += Math.min(now - t.last, 30000);
      if (t.ms > MAX_DAY_MS) t.ms = MAX_DAY_MS;
      saveSoon();
    }
  }

  /* ---------------- 포인트 ----------------
     기본: 오늘 과목을 끝낸 만큼 (8과목 모두 2,000원)
     복습: 다시 맞힌 문제 1문항 100원 (하루 10문항·1,000원까지)
     하루 학습 포인트는 3,000원까지. */

  function correctCount(b, dayNum) {
    var n = 0;
    if (!b || !b.ans) return 0;
    Object.keys(b.ans).forEach(function (key) {
      var v = b.ans[key];
      if (v === undefined || v === null) return;
      if (key.charAt(0) === 'm') { if (v && v.ok) n++; return; }
      if (typeof v === 'object') { if (v.ok) n++; return; }
      var q = findQuizFor(dayNum, key);
      if (q && v === q.answer) n++;
    });
    return n;
  }

  /* 오늘 복습으로 인정되는 문항 수 — ① 다른 일차를 다시 풀어 맞힌 것 ② 틀렸다가 다시 맞힌 것 */
  function reviewCountToday() {
    var day = currentDay();
    var r = todayRec();
    var n = 0;
    Object.keys(r.byDay || {}).forEach(function (dn) {
      if (Number(dn) === day) return;
      n += correctCount(r.byDay[dn], Number(dn));
    });
    var fixed = S.fixed[todayKey()] || {};
    n += Object.keys(fixed).length;
    return Math.min(REVIEW_CAP, n);
  }

  function pointsNow() {
    var day = currentDay();
    var b = bucket(day);
    var done = doneMap(day, b, todayKey());
    var base = 0;
    var earned = [];
    SUBJECTS.forEach(function (s) {
      if (done[s.key]) { base += (WEIGHTS[s.key] || 0); earned.push(s.label); }
    });
    base = Math.min(BASE_MAX, base);
    var rv = reviewCountToday();
    var review = Math.min(REVIEW_PER_Q * rv, 1000);
    var total = Math.min(DAY_MAX, base + review);
    return { base: base, review: review, total: total, reviewCount: rv, doneCount: earned.length, earned: earned };
  }

  function monthKey(date) { return String(date).slice(0, 7); }
  function monthPointsNow() {
    var mk = monthKey(todayKey());
    var sum = 0, days = 0, minutes = 0;
    Object.keys(S.records).forEach(function (date) {
      if (monthKey(date) !== mk) return;
      var pts = pointsForDate(date);
      if (pts.total > 0) { sum += pts.total; days++; }
      minutes += minutesOn(date);
    });
    return { month: mk, points: sum, days: days, minutes: minutes };
  }

  /* 지난 날짜의 포인트 — 그날 기록에서 다시 계산 (저장해 두지 않아도 언제든 같은 값) */
  function pointsForDate(date) {
    var r = S.records[date];
    if (!r) return { base: 0, review: 0, total: 0, day: 1 };
    var day = r.day || 1;
    var b = (r.byDay || {})[day] || { ans: {} };
    var done = doneMap(day, b, date);
    var base = 0;
    SUBJECTS.forEach(function (s) { if (done[s.key]) base += (WEIGHTS[s.key] || 0); });
    base = Math.min(BASE_MAX, base);
    var n = 0;
    Object.keys(r.byDay || {}).forEach(function (dn) {
      if (Number(dn) === day) return;
      n += correctCount(r.byDay[dn], Number(dn));
    });
    var fixed = S.fixed[date] || {};
    n = Math.min(REVIEW_CAP, n + Object.keys(fixed).length);
    var review = Math.min(REVIEW_PER_Q * n, 1000);
    return { base: base, review: review, total: Math.min(DAY_MAX, base + review), day: day };
  }

  /* ---------------- 엄마 폰과 맞추기 (eunsu-ai /api/study-log) ----------------
     정적 페이지라 로그인 없이 올린다. 인터넷이 없으면 큐에 쌓아 두었다가 나중에 보낸다. */

  function syncPayload() {
    var day = currentDay();
    var r = todayRec();
    var p = pointsNow();
    var subjects = {};
    var done = doneMap(day, bucket(day), todayKey());
    SUBJECTS.forEach(function (s) {
      subjects[s.key] = { done: !!done[s.key], points: done[s.key] ? (WEIGHTS[s.key] || 0) : 0 };
    });
    var wrong = 0;
    Object.keys(r.byDay || {}).forEach(function (dn) { wrong += Object.keys((r.byDay[dn] || {}).wrong || {}).length; });
    var t = timeToday();
    return {
      kid: KID,
      date: todayKey(),
      minutes: minutesToday(),
      startAt: t.first ? new Date(t.first).toISOString() : null,
      endAt: t.last ? new Date(t.last).toISOString() : null,
      base: p.base,
      review: p.review,
      points: p.total,
      done: p.doneCount,
      total: SUBJECTS.length,
      detail: { day: day, dayTheme: (dayData(day) || {}).theme || '', subjects: subjects, reviewCount: p.reviewCount, wrong: wrong }
    };
  }

  function readQueue() {
    try { var v = JSON.parse(localStorage.getItem(SYNC_Q) || '[]'); return Array.isArray(v) ? v : []; } catch (e) { return []; }
  }
  function writeQueue(q) {
    try { localStorage.setItem(SYNC_Q, JSON.stringify((q || []).slice(-6))); } catch (e) { }
  }
  var syncing = false;
  function flushSync() {
    if (syncing) return;
    if (!navigator.onLine) return;
    var q = readQueue();
    if (!q.length) return;
    syncing = true;
    var item = q[0];
    fetch(SYNC_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(item)
    }).then(function (res) {
      if (res && res.ok) { var rest = readQueue(); rest.shift(); writeQueue(rest); }
    }).catch(function () { /* 오프라인 — 나중에 다시 */ })
      .then(function () { syncing = false; });
  }
  function syncNow() {
    // 아직 아무것도 하지 않은 날은 올리지 않는다 (앱만 열어 둔 날로 기록이 생기지 않게)
    if (minutesToday() < 1 && !hasAnswers(todayRec())) return;
    var q = readQueue();
    var payload = syncPayload();
    // 같은 날짜 기록은 하나만 남긴다 (최신 값으로 교체)
    q = q.filter(function (x) { return !(x.date === payload.date); });
    q.push(payload);
    writeQueue(q);
    flushSync();
  }
  var syncTimer = null;
  function scheduleSyncLater() {
    if (syncTimer) clearTimeout(syncTimer);
    syncTimer = setTimeout(function () { syncTimer = null; syncNow(); }, 6000);
  }

  /* ---------------- 채점 ---------------- */

  /* 수학 주관식 비교 — 공백·쉼표·대소문자·단위를 가볍게 무시하고,
     분수·소수는 숫자로 바꿔 견준다. (예: 3/4 = 0.75, 135 = 135㎠ = 135 cm2) */
  var UNIT_RE = /(제곱센티미터|세제곱센티미터|제곱미터|세제곱미터|퍼센트|프로|cm\^?[23]?|mm\^?[23]?|m\^?[23]?|km|kg|ml|[lg]|%|개|명|번|배|원|도|점|살|세|장|병|쪽|그루|봉지|도막|바퀴|분|초|시간)$/;

  function norm(s) {
    var t = String(s == null ? '' : s);
    try { t = t.normalize('NFKC'); } catch (e) { }
    t = t.toLowerCase()
      .replace(/\s+/g, '')
      .replace(/,/g, '')
      .replace(/[()\[\]{}]/g, '')
      .replace(/입니다|이에요|예요/g, '')
      .replace(/[.!?~"'“”‘’·…]/g, '');
    for (var k = 0; k < 4; k++) {
      var u = t.replace(UNIT_RE, '');
      if (u === t) break;
      t = u;
    }
    return t;
  }

  function toNum(s) {
    var t = norm(s);
    var m = /^(-?\d+(?:\.\d+)?)(?:\/(\d+(?:\.\d+)?))?$/.exec(t);
    if (!m) return null;
    var a = parseFloat(m[1]);
    var b = m[2] !== undefined ? parseFloat(m[2]) : 1;
    if (!isFinite(a) || !isFinite(b) || !b) return null;
    return a / b;
  }

  function matches(input, answers) {
    var n = norm(input);
    if (!n) return false;
    var x = toNum(n);
    for (var i = 0; i < answers.length; i++) {
      var a = answers[i];
      if (a === undefined || a === null) continue;
      if (norm(a) === n) return true;
      var y = toNum(a);
      if (x !== null && y !== null && Math.abs(x - y) <= 1e-6 * Math.max(1, Math.abs(x), Math.abs(y))) return true;
    }
    return false;
  }

  function stripHintStep(h) {
    return String(h == null ? '' : h).replace(/^\s*\d+단계\s*·\s*/, '').trim();
  }

  // 주관식: 정답 낱말이 들어 있으면 맞음
  function subjOk(input, answers) {
    var n = norm(input).replace(/[!?~"'·]/g, '');
    if (!n) return false;
    for (var i = 0; i < (answers || []).length; i++) {
      var a = norm(answers[i]).replace(/[!?~"'·]/g, '');
      if (!a) continue;
      if (n.indexOf(a) >= 0) return true;
      if (a.indexOf(n) >= 0 && n.length >= 2) return true;
    }
    return false;
  }

  function hashSeed(str) {
    var h = 2166136261;
    for (var i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); }
    return h >>> 0;
  }
  function rng(seed) {
    return function () {
      seed |= 0;
      seed = seed + 0x6D2B79F5 | 0;
      var t = Math.imul(seed ^ seed >>> 15, 1 | seed);
      t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
      return ((t ^ t >>> 14) >>> 0) / 4294967296;
    };
  }
  function shuffledQuiz(quiz, seedBase) {
    return quiz.map(function (q, qi) {
      var r = rng(hashSeed(seedBase + ':' + qi));
      var order = q.choices.map(function (c, i) { return i; });
      for (var i = order.length - 1; i > 0; i--) {
        var j = Math.floor(r() * (i + 1));
        var tmp = order[i]; order[i] = order[j]; order[j] = tmp;
      }
      return { q: q.q, choices: order.map(function (i) { return q.choices[i]; }), answer: order.indexOf(q.answer), explain: q.explain };
    });
  }

  function koreanQuiz(d) {
    if (!d.korean) return [];
    return [d.korean.grammar.quiz].concat(d.korean.reading.questions);
  }

  function quizFor(dayNum, prefix) {
    var d = dayData(dayNum);
    var base = 'd' + d.day + ':' + prefix;
    if (prefix === 'k') return shuffledQuiz(koreanQuiz(d), base);
    if (prefix === 'eq') return shuffledQuiz(d.english.news.quiz || [], base);
    if (prefix === 'j') return shuffledQuiz((d.hanja && d.hanja.quiz) || [], base);
    if (prefix === 'h') return shuffledQuiz(d.history.quiz || [], base);
    if (prefix === 's') return shuffledQuiz(d.science.quiz || [], base);
    return [];
  }

  function quizList(prefix) { return quizFor(viewDayNum(), prefix); }

  function findQuizFor(dayNum, key) {
    var prefix = key.replace(/\d+$/, '');
    var idx = Number(key.replace(/\D+/g, ''));
    var list = quizFor(dayNum, prefix);
    return (list && list[idx]) ? list[idx] : null;
  }

  function scoreOf(ans, prefix, total, dayNum) {
    var dn = dayNum || viewDayNum();
    var correct = 0, answered = 0;
    for (var i = 0; i < total; i++) {
      var v = ans[prefix + i];
      if (v === undefined) continue;
      answered++;
      if (prefix === 'm') { if (v && v.ok) correct++; }
      else {
        var q = findQuizFor(dn, prefix + i);
        if (q && v === q.answer) correct++;
      }
    }
    return { correct: correct, answered: answered, total: total };
  }

  function subjScore(ans, prefix, total) {
    var answered = 0, ok = 0;
    for (var i = 0; i < total; i++) {
      var v = ans[prefix + i];
      if (v === undefined) continue;
      answered++;
      if (v && v.ok) ok++;
    }
    return { answered: answered, ok: ok, total: total };
  }

  /* ---------------- html helpers ---------------- */

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  var toastTimer = null;
  function toast(msg) {
    var el = document.getElementById('toast');
    if (!el) return;
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.classList.remove('show'); }, 2600);
  }

  /* ---------------- header ---------------- */

  function subjectScoreText(key, b) {
    var d = thisDay();
    var ans = b.ans || {};
    if (key === 'math') { var mt = (d.math.problems || []).length; var m = scoreOf(ans, 'm', mt); return m.answered ? m.correct + '/' + mt : ''; }
    if (key === 'korean') { var kt = koreanQuiz(d).length; var k = scoreOf(ans, 'k', kt); return k.answered ? k.correct + '/' + kt : ''; }
    if (key === 'english') { var et = (d.english.news.quiz || []).length; var e = scoreOf(ans, 'eq', et); return e.answered ? e.correct + '/' + et : ''; }
    if (key === 'hanja') { var j = scoreOf(ans, 'j', 4); return j.answered ? j.correct + '/4' : ''; }
    if (key === 'history') {
      var h = scoreOf(ans, 'h', (d.history.quiz || []).length);
      return h.answered ? h.correct + '/' + h.total : '';
    }
    if (key === 'person') { var pt = (d.person.questions || []).length; var p = subjScore(ans, 'p', pt); return p.answered ? p.answered + '/' + pt : ''; }
    if (key === 'science') {
      var st = (d.science.quiz || []).length;
      var s = scoreOf(ans, 's', st);
      var n = s.answered + (ans.st0 !== undefined ? 1 : 0);
      return n ? s.correct + '+' + (ans.st0 !== undefined ? 1 : 0) + '/' + (st + 1) : '';
    }
    if (key === 'shorts') {
      var v = currentShortVideo();
      var q = SQZ[v.id] || [];
      var a = (S.shorts.qz || {})[v.id] || {};
      var done = 0;
      for (var i = 0; i < q.length; i++) { if (a[i] !== undefined) done++; }
      return done ? done + '/' + q.length : '';
    }
    return '';
  }

  function renderHeader() {
    var now = new Date();
    var d = thisDay();
    document.getElementById('todayText').textContent =
      now.getFullYear() + '년 ' + (now.getMonth() + 1) + '월 ' + now.getDate() + '일 ' + WEEKDAY[now.getDay()] +
      ' · 한 달 코스 ' + CYCLE + '일 중 ' + d.day + '일차' + (isReviewView() ? ' (복습 보기)' : '');

    var p = progressNow();
    document.getElementById('progText').textContent = p.count + ' / ' + p.total;
    document.getElementById('progBar').style.width = (p.count / p.total * 100) + '%';
    var bar = document.querySelector('.bar');
    if (bar) { bar.setAttribute('aria-valuemax', String(p.total)); bar.setAttribute('aria-valuenow', String(p.count)); }

    document.getElementById('streakText').textContent = streak() + '일';

    var pts = pointsNow();
    var ptEl = document.getElementById('pointText');
    if (ptEl) ptEl.textContent = pts.total.toLocaleString('ko-KR') + '원';
    var psEl = document.getElementById('pointSub');
    if (psEl) psEl.textContent = '기본 ' + pts.base.toLocaleString('ko-KR') + ' · 복습 ' + pts.review.toLocaleString('ko-KR');
    var tag = document.getElementById('reviewTag');
    if (tag) tag.hidden = !isReviewView();

    document.getElementById('dayNum').textContent = d.day + '일차';
    document.getElementById('dayTheme').textContent = d.theme;

    document.getElementById('prevDay').disabled = d.day <= 1;
    document.getElementById('nextDay').disabled = d.day >= CYCLE;
    var todayBtn = document.getElementById('todayBtn');
    if (todayBtn) todayBtn.hidden = !isReviewView();

    var rec = todayRec();
    var notifyBtn = document.getElementById('notifyBtn');
    if (rec.notified) {
      notifyBtn.textContent = '엄마에게 다시 알리기';
      notifyBtn.classList.add('sent');
    } else {
      notifyBtn.textContent = '오늘 공부 완료! 엄마에게 알리기';
      notifyBtn.classList.remove('sent');
    }
    var hint = document.getElementById('notifyHint');
    if (p.count === p.total) hint.textContent = p.total + '과목 모두 끝냈어요. 알림을 보내면 엄마 폰으로 알림이 가요.';
    else hint.textContent = '오늘 ' + (p.total - p.count) + '과목이 남았어요. 다 끝내면 자동으로 알림이 가요.';

    // 한눈에 보는 완료 배지
    var badge = document.getElementById('subjectBadges');
    if (badge) {
      badge.innerHTML = SUBJECTS.map(function (s) {
        var done = !!p.done[s.key];
        var sc = subjectScoreText(s.key, p.bucket);
        return '<button class="subj-chip' + (done ? ' done' : '') + '" data-act="tab" data-tab="' + s.key + '">' +
          '<span class="chip-mark">' + (done ? '✓' : '○') + '</span>' + esc(s.label) +
          (sc ? '<span class="chip-score">' + esc(sc) + '</span>' : '') + '</button>';
      }).join('');
    }
  }

  function renderTabs() {
    var p = progressNow();
    var nav = document.getElementById('tabs');
    var todayDiary = S.diary && S.diary[todayKey()];
    nav.innerHTML = TABS.map(function (s) {
      var on = s.key === activeTab;
      var done = false;
      if (s.key === 'diary') done = !!(todayDiary && String(todayDiary.text || '').trim());
      else if (s.key !== 'record') done = !!p.done[s.key];
      return '<button class="tab' + (done ? ' done' : '') + '" role="tab" data-act="tab" data-tab="' + s.key +
        '" aria-selected="' + (on ? 'true' : 'false') + '">' +
        '<span class="dot" aria-hidden="true"></span>' + esc(s.label) + '</button>';
    }).join('');
    var on = nav.querySelector('.tab[aria-selected="true"]');
    if (on && on.scrollIntoView) {
      try { on.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'center' }); } catch (e) { }
    }
  }

  /* ---------------- 펜 칸(캔버스) ----------------
     문제마다·한자 칸마다 펜으로 쓸 수 있는 캔버스. 획을 그리면 padMem에 그림을 기억해 두어
     다시 render()되어도 지워지지 않는다. 터치·마우스·애플펜슬 모두 pointer 이벤트로 받는다. */

  function padHTML(id, o) {
    o = o || {};
    return '<div class="pad' + (o.cls ? ' ' + o.cls : '') + '">' +
      '<div class="pad-top"><span>' + esc(o.label || '✍️ 풀이 칸') + '</span>' +
      '<button type="button" class="pad-clear" data-act="padClear" data-pad="' + esc(id) + '">지우기</button></div>' +
      '<div class="pad-wrap" style="height:' + (o.h || 140) + 'px">' +
      '<canvas data-padcanvas="' + esc(id) + '"></canvas></div></div>';
  }

  function initPads() {
    var cvs = document.querySelectorAll('canvas[data-padcanvas]');
    for (var i = 0; i < cvs.length; i++) initPad(cvs[i]);
  }

  function initPad(cv) {
    if (cv.__init) return;
    cv.__init = 1;
    var id = cv.getAttribute('data-padcanvas');
    var wrap = cv.parentElement;
    var dpr = Math.min(2, window.devicePixelRatio || 1);
    var w = wrap.clientWidth, h = wrap.clientHeight;
    if (!w || !h) return;
    cv.width = Math.round(w * dpr);
    cv.height = Math.round(h * dpr);
    var ctx = cv.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    var isHj = id.indexOf('hj:') === 0;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.lineWidth = isHj ? 3 : 3.2;
    var ink = '';
    try { ink = getComputedStyle(document.documentElement).getPropertyValue('--ink').trim(); } catch (e) { }
    ctx.strokeStyle = ink || '#12203a';
    if (padMem[id]) {
      var img = new Image();
      img.onload = function () { try { ctx.drawImage(img, 0, 0, w, h); } catch (e) { } };
      img.src = padMem[id];
    }
    var drawing = false, moved = false, lastX = 0, lastY = 0;
    function posOf(e) {
      var r = cv.getBoundingClientRect();
      return [e.clientX - r.left, e.clientY - r.top];
    }
    cv.addEventListener('pointerdown', function (e) {
      e.preventDefault();
      drawing = true; moved = false;
      try { cv.setPointerCapture(e.pointerId); } catch (err) { }
      var p = posOf(e);
      lastX = p[0]; lastY = p[1];
      ctx.beginPath();
      ctx.moveTo(p[0], p[1]);
      ctx.lineTo(p[0] + 0.01, p[1] + 0.01);
      ctx.stroke();
    });
    cv.addEventListener('pointermove', function (e) {
      if (!drawing) return;
      e.preventDefault();
      var p = posOf(e);
      ctx.beginPath();
      ctx.moveTo(lastX, lastY);
      ctx.lineTo(p[0], p[1]);
      ctx.stroke();
      lastX = p[0]; lastY = p[1];
      moved = true;
    });
    function end() {
      if (!drawing) return;
      drawing = false;
      if (!moved) return;
      try { padMem[id] = cv.toDataURL('image/png'); } catch (err) { }
      if (isHj) hookHanjaPad(id);
    }
    cv.addEventListener('pointerup', end);
    cv.addEventListener('pointercancel', end);
  }

  function wipePadCanvas(id) {
    var cv = document.querySelector('canvas[data-padcanvas="' + id + '"]');
    if (cv) {
      var ctx = cv.getContext('2d');
      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, cv.width, cv.height);
      ctx.restore();
    }
    delete padMem[id];
  }

  function clearPad(id) {
    wipePadCanvas(id);
    toast('풀이 칸을 지웠어요.');
  }

  /* ---------------- 수학 ---------------- */

  function renderMath() {
    var d = thisDay();
    var m = d.math;
    var dn = viewDayNum();
    var b = ansBox();
    var rec = b.ans;
    var probs = m.problems || [];
    var html = '';
    html += '<section class="card">';
    html += '<span class="eyebrow">최상위 사고력 수학 · 초5 심화</span>';
    html += '<h2 class="topic-title">' + esc(m.topic) + '</h2>';
    html += '<p class="lead">' + esc(m.intro) + '</p>';
    html += '</section>';

    html += '<div class="section-head"><h2>오늘의 ' + probs.length + '문제</h2><span>주관식 · 틀리면 힌트가 한 단계씩 열려요</span></div>';

    probs.forEach(function (p, i) {
      var key = 'm' + i;
      var a = rec[key];
      var ok = !!(a && a.ok);
      var wrong = !!(a && !a.ok);
      var hints = (p.hints && p.hints.length) ? p.hints : (p.hint ? [p.hint] : []);
      var open = Math.min(hints.length, hintOpen[key] || 0);
      var solKey = dn + ':' + key;
      var solShown = ok || !!solOpen[solKey];
      var padId = 'm:' + dn + ':' + i;
      html += '<section class="card problem">';
      html += '<div class="p-head"><span class="level ' + esc(p.level) + '">' + esc(p.level) + '</span>' +
        '<span class="p-num">문제 ' + (i + 1) + ' / ' + probs.length + '</span>' +
        (ok ? '<span class="p-ok">✓ 맞혔어요</span>' : '') + '</div>';
      html += '<p class="q">' + esc(p.q).replace(/\n/g, '<br>') + '</p>';

      if (!ok) {
        html += '<form class="answer-row" data-act="math" data-key="' + key + '">' +
          '<input type="text" inputmode="text" autocomplete="off" autocapitalize="off" spellcheck="false" ' +
          'value="' + esc(wrong ? a.v : '') + '" ' +
          'placeholder="답을 입력하세요' + (p.unit ? ' (단위: ' + esc(p.unit) + ')' : '') + '" aria-label="문제 ' + (i + 1) + ' 답">' +
          '<button class="btn" type="submit">정답 확인</button></form>';
      }
      if (wrong) {
        html += '<p class="verdict no">✗ 다시 생각해 볼까요? 내 답: ' + esc(a.v) + '</p>';
      } else if (ok) {
        html += '<p class="verdict ok">✓ 정답입니다.</p>';
      }

      // 단계별 힌트 (틀리면 하나씩 자동으로 열린다)
      if (hints.length && open > 0) {
        html += '<div class="hints">';
        for (var h = 0; h < open; h++) {
          html += '<div class="hint-step"><b>힌트 ' + (h + 1) + (hints.length > 1 ? '단계' : '') + '</b><span>' + esc(stripHintStep(hints[h])) + '</span></div>';
        }
        html += '</div>';
      }
      html += '<div class="hint-actions">';
      if (hints.length && open < hints.length && !ok) {
        html += '<button class="btn ghost small" data-act="hintNext" data-key="' + key + '">' +
          '힌트 ' + (open + 1) + (hints.length > 1 ? '단계' : '') + ' 보기</button>';
      }
      if (hints.length > 1 && open > 0) {
        html += '<button class="mini" data-act="hintClose" data-key="' + key + '">힌트 접기</button>';
      }
      if (!ok) {
        html += '<button class="mini" data-act="solToggle" data-key="' + key + '">' + (solShown ? '풀이 숨기기' : '풀이 보기') + '</button>';
      }
      html += '</div>';

      if (solShown) {
        html += '<div class="solution"><b>풀이</b>' + esc(p.explain) +
          (p.answer ? '<span class="sol-ans">정답: ' + esc(p.answer) + (p.unit ? ' ' + esc(p.unit) : '') + '</span>' : '') + '</div>';
      }

      // 문제마다 펜으로 식을 쓸 수 있는 풀이칸
      html += padHTML(padId, { label: '✍️ 풀이 칸 — 펜으로 식을 써 보세요', h: 140, cls: 'lines' });

      if (ok) {
        html += '<div class="row-actions"><button class="btn ghost small" data-act="retry" data-key="' + key + '">다시 풀기</button></div>';
      }
      html += '</section>';
    });

    var sc = scoreOf(rec, 'm', probs.length);
    html += '<p class="score-row"><span>' + sc.answered + ' / ' + probs.length + ' 문제 풀었어요</span><b>' +
      (sc.answered ? '맞힌 문제 ' + sc.correct + '개' : '천천히 시작해 보자') + '</b></p>';
    html += doneFlag('math');
    return html;
  }

  /* ---------------- 영어 ---------------- */

  function renderEnglish() {
    var d = thisDay();
    var e = d.english;
    var b = ansBox();
    var rec = b.ans, seen = b.seen;
    var items = (e.travel && e.travel.items) || [];
    var html = '';

    html += '<div class="section-head"><h2>발리 실전 회화</h2><span>2027년 1월, 발리에서 쓸 ' + items.length + '가지 대화</span></div>';
    html += '<p class="lead" style="margin:0 4px 8px">상대방 말을 듣고 → 내 대답을 들어 봐요. 듣기 버튼을 누르면 오늘 회화를 읽은 것으로 쳐요.</p>';
    items.forEach(function (it, i) {
      var heard = !!seen['t' + i];
      html += '<section class="card dlg' + (heard ? ' heard' : '') + '" data-dlg="' + i + '">';
      html += '<div class="dlg-row"><div class="dlg-label"><span class="dlg-num">' + (i + 1) + '</span>🗣️ 상대방 말 <span class="dlg-sub">듣리는 문장</span>' +
        (heard ? '<span class="dlg-ck">✓ 들었어요</span>' : '') + '</div>' +
        '<button class="mini" data-act="speakHeard" data-i="' + i + '" aria-label="' + (i + 1) + '번 상대방 말 듣기">🔊 듣기</button></div>';
      html += '<div class="dlg-en">' + esc(it.heard_en) + '</div>';
      html += '<div class="dlg-ko">' + esc(it.heard_ko) + '</div>';
      html += '<div class="dlg-arrow">↓ 이제 내 차례</div>';
      html += '<div class="dlg-row"><div class="dlg-label">💬 내 대답</div>' +
        '<button class="mini" data-act="speakReply" data-i="' + i + '" aria-label="' + (i + 1) + '번 내 대답 듣기">🔊 듣기</button></div>';
      html += '<div class="dlg-en reply">' + esc(it.en) + '</div>';
      html += '<div class="dlg-ko">' + esc(it.ko) + '</div>';
      html += '<div class="dlg-tip">💡 ' + esc(it.tip) + '</div>';
      html += '</section>';
    });

    var n = e.news;
    html += '<div class="section-head"><h2>영자신문 1편</h2><span>본문 ' + n.body.length + '문장 · 단어 ' + n.words.length + '개 · 퀴즈 ' + n.quiz.length + '문항</span></div>';
    html += '<section class="card">';
    html += '<span class="eyebrow">Junior Times</span>';
    html += '<h3 class="news-title">' + esc(n.title) + '</h3>';
    html += '<p class="news-meta">' + esc(n.source) + ' · 오늘의 기사</p>';
    n.body.forEach(function (s, i) {
      var k = 'n' + i;
      var open = !!seen[k];
      html += '<div class="sentence' + (open ? ' open' : '') + '">';
      html += '<span class="num">' + (i + 1) + '</span>';
      html += '<div class="body"><div class="en">' + esc(s.en) + '</div><div class="ko">' + esc(s.ko) + '</div></div>';
      html += '<div class="tools">';
      html += '<button class="mini" data-act="speakText" data-k="news' + i + '" aria-label="문장 발음 듣기">발음</button>';
      html += '<button class="mini' + (open ? ' on' : '') + '" data-act="reveal" data-k="' + k + '">' + (open ? '해석 닫기' : '해석 보기') + '</button>';
      html += '</div></div>';
    });
    html += '<div class="words">' + n.words.map(function (w) {
      return '<span class="word"><b>' + esc(w.w) + '</b><span>' + esc(w.m) + '</span></span>';
    }).join('') + '</div>';
    html += '</section>';

    html += '<div class="section-head"><h2>독해 확인 퀴즈</h2><span>' + n.quiz.length + '문항</span></div>';
    html += '<section class="card">' + quizHtml(quizList('eq'), 'eq', rec) + '</section>';
    html += doneFlag('english');
    return html;
  }

  function markTravelSeen(i) {
    var k = 't' + i;
    var b = writeBox();
    if (b.seen[k]) return;
    b.seen[k] = 1;
    saveState();
    var dlg = document.querySelector('[data-dlg="' + i + '"]');
    if (dlg) {
      dlg.classList.add('heard');
      var lab = dlg.querySelector('.dlg-label');
      if (lab && !lab.querySelector('.dlg-ck')) {
        var sp = document.createElement('span');
        sp.className = 'dlg-ck';
        sp.textContent = '✓ 들었어요';
        lab.appendChild(sp);
      }
    }
    renderHeader();
    renderTabs();
    checkAutoNotify();
  }

  /* ---------------- 한국사 ---------------- */

  function renderHistory() {
    var d = thisDay();
    var h = d.history;
    var b = ansBox();
    var rec = b.ans;
    var html = '';

    html += '<section class="card">';
    html += '<span class="eyebrow">' + esc(h.era) + '</span>';
    html += '<h2 class="topic-title">' + esc(h.focus) + '</h2>';
    html += '<p class="lead">영상을 먼저 보고, 아래 문제로 확인해요. 한국사능력검정시험 유형으로 만들었어요.</p>';

    var playing = histPlay === h.video.id;
    if (playing) {
      html += '<div class="hist-frame is-playing"><iframe src="https://www.youtube.com/embed/' + h.video.id +
        '?autoplay=1&playsinline=1&rel=0&modestbranding=1" title="' + esc(h.video.title) + '" allowfullscreen ' +
        'allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share" ' +
        'referrerpolicy="strict-origin-when-cross-origin"></iframe></div>';
    } else {
      html += '<div class="hist-frame" role="button" tabindex="0" data-act="histPlay" data-id="' + h.video.id + '" aria-label="영상 재생: ' + esc(h.video.title) + '">' +
        '<img src="https://i.ytimg.com/vi/' + h.video.id + '/hqdefault.jpg" alt="" loading="lazy" referrerpolicy="no-referrer">' +
        '<span class="hist-play" aria-hidden="true"><svg viewBox="0 0 24 24" width="30" height="30" fill="currentColor"><path d="M8 5.3v13.4L19 12z"/></svg></span>' +
        '<span class="hist-tag">' + esc(h.video.channel) + '</span></div>';
    }
    html += '<h3 class="hist-title">' + esc(h.video.title) + '</h3>';
    html += '<div class="hist-actions">';
    html += '<a class="link-btn" href="https://www.youtube.com/watch?v=' + h.video.id + '" target="_blank" rel="noopener">유튜브 앱에서 크게 보기</a>';
    html += '</div>';
    html += '</section>';

    // 영상 바로 아래 — 이어 읽는 스토리텔링
    if (h.story && h.story.length) {
      html += '<div class="section-head"><h2>이어 읽는 역사 이야기</h2><span>영상에서 본 내용을 글로 이어서</span></div>';
      html += '<section class="card story-card">';
      html += '<div class="story">' + h.story.map(function (para) { return '<p class="body-text">' + esc(para) + '</p>'; }).join('') + '</div>';
      if (h.points && h.points.length) {
        html += '<div class="story-points"><b>오늘의 핵심 정리</b><ul class="points">' + h.points.map(function (p) { return '<li>' + esc(p) + '</li>'; }).join('') + '</ul></div>';
      }
      html += '</section>';
    } else if (h.points && h.points.length) {
      html += '<section class="card"><ul class="points">' + h.points.map(function (p) { return '<li>' + esc(p) + '</li>'; }).join('') + '</ul></section>';
    }

    var qs = quizList('h');
    html += '<div class="section-head"><h2>한국사능력검정시험 대비 ' + qs.length + '문제</h2><span>5지선다 · 답을 고르면 바로 채점</span></div>';
    html += '<section class="card">' + quizHtml(qs, 'h', rec) + scoreRow(rec, 'h', qs.length) + '</section>';
    html += doneFlag('history');
    return html;
  }

  /* ---------------- 위인 ---------------- */

  function renderPerson() {
    var d = thisDay();
    var p = d.person;
    var b = ansBox();
    var html = '';

    html += '<div class="section-head"><h2>오늘의 인물</h2><span>긴 이야기 1편</span></div>';
    html += '<section class="card">';
    html += '<div class="person-head">';
    html += '<div class="person-badge" aria-hidden="true">' + esc(String(p.name).slice(0, 1)) + '</div>';
    html += '<div><h3 class="person-name">' + esc(p.name) + '</h3>';
    html += '<p class="person-meta">' + esc(p.life) + ' · ' + esc(p.tag) + '</p></div></div>';
    html += '<div class="story">' + p.story.map(function (para) { return '<p class="body-text">' + esc(para) + '</p>'; }).join('') + '</div>';
    html += '<ul class="facts">' + p.facts.map(function (f) { return '<li>' + esc(f) + '</li>'; }).join('') + '</ul>';
    html += '</section>';

    html += '<div class="section-head"><h2>주관식 3문제</h2><span>내 말로 써 보고 모범 답안과 비교해요</span></div>';
    html += '<section class="card">' + p.questions.map(function (q, i) { return subjHtml(q, 'p' + i, b.ans); }).join('') + '</section>';
    html += doneFlag('person');
    return html;
  }

  /* ---------------- 과학 ---------------- */

  function renderScience() {
    var d = thisDay();
    var s = d.science;
    var b = ansBox();
    var html = '';

    html += '<div class="section-head"><h2>과학 이야기</h2><span>발견의 역사 · 실험 · 원리</span></div>';
    html += '<section class="card">';
    html += '<span class="eyebrow">과학영재원 도전 · 초5 심화</span>';
    html += '<h2 class="topic-title">' + esc(s.title) + '</h2>';
    html += '<p class="lead">' + esc(s.summary) + '</p>';
    html += '<div class="story">' + s.story.map(function (para) { return '<p class="body-text">' + esc(para) + '</p>'; }).join('') + '</div>';
    html += '</section>';

    html += '<div class="section-head"><h2>탐구 퀴즈 3문항</h2><span>5지선다</span></div>';
    html += '<section class="card">' + quizHtml(quizList('s'), 's', b.ans) + '</section>';

    html += '<div class="section-head"><h2>서술형 탐구 1문항</h2><span>근거를 들어 설명</span></div>';
    html += '<section class="card">' + subjHtml(s.think, 'st0', b.ans) + '</section>';
    html += doneFlag('science');
    return html;
  }

  /* ---------------- 한자 ---------------- */

  function strokePath(pts) {
    var p = [];
    for (var i = 0; i + 1 < pts.length; i += 2) p.push([pts[i], pts[i + 1]]);
    if (p.length < 2) return '';
    if (p.length === 2) return 'M' + p[0][0] + ' ' + p[0][1] + 'L' + p[1][0] + ' ' + p[1][1];
    var d = 'M' + p[0][0] + ' ' + p[0][1];
    for (var j = 1; j < p.length - 1; j++) {
      var ax = p[j][0] - p[j - 1][0], ay = p[j][1] - p[j - 1][1];
      var bx = p[j + 1][0] - p[j][0], by = p[j + 1][1] - p[j][1];
      var la = Math.sqrt(ax * ax + ay * ay), lb = Math.sqrt(bx * bx + by * by);
      var cos = (la > 0 && lb > 0) ? (ax * bx + ay * by) / (la * lb) : 0;
      if (cos < 0.72) d += 'L' + p[j][0] + ' ' + p[j][1];
      else {
        var mx = (p[j][0] + p[j + 1][0]) / 2, my = (p[j][1] + p[j + 1][1]) / 2;
        d += 'Q' + p[j][0] + ' ' + p[j][1] + ' ' + mx + ' ' + my;
      }
    }
    d += 'L' + p[p.length - 1][0] + ' ' + p[p.length - 1][1];
    return d;
  }

  function hanjaSVG(ch) {
    var s = STROKES[ch];
    if (!s || !s.strokes || !s.strokes.length) {
      return '<svg class="hj-svg" viewBox="0 0 100 100" role="img" aria-label="' + esc(ch) + '"><text x="50" y="72" text-anchor="middle" font-size="72">' + esc(ch) + '</text></svg>';
    }
    var paths = s.strokes.map(function (pts, k) {
      return '<path class="st" data-k="' + k + '" d="' + strokePath(pts) + '"/>';
    }).join('');
    var nums = s.strokes.map(function (pts, k) {
      return '<text class="st-num" x="' + (pts[0] + 3) + '" y="' + (pts[1] - 3) + '">' + (k + 1) + '</text>';
    }).join('');
    return '<svg class="hj-svg" viewBox="0 0 100 100" role="img" aria-label="' + esc(ch) + ' 쓰는 순서">' +
      '<rect class="gr" x="4" y="4" width="92" height="92" rx="8"/>' +
      '<line class="gd" x1="50" y1="4" x2="50" y2="96"/><line class="gd" x1="4" y1="50" x2="96" y2="50"/>' +
      '<line class="gx" x1="4" y1="4" x2="96" y2="96"/><line class="gx" x1="96" y1="4" x2="4" y2="96"/>' +
      paths + nums + '</svg>';
  }

  /* 한자 1개 = 10칸 연습 격자(5열×2행). write 기록은 { "0": 1, ..., "9": 1 } 모양이고,
     예전 1칸 기록(1 또는 true)은 10칸을 모두 쓴 것으로 보고 그대로 보존한다. */
  function hjHas(v, k) {
    if (v === 1 || v === true) return true;
    return !!(v && typeof v === 'object' && v[String(k)]);
  }
  function hjCount(v) {
    if (v === 1 || v === true) return 10;
    if (!v || typeof v !== 'object') return 0;
    var n = 0;
    for (var k = 0; k < 10; k++) { if (v[String(k)]) n++; }
    return n;
  }
  function hjGridHTML(dn, i, c, wr) {
    var n = hjCount(wr);
    var cells = '';
    for (var k = 0; k < 10; k++) {
      var pid = 'hj:' + dn + ':' + i + ':' + k;
      var on = hjHas(wr, k);
      cells += '<div class="hj-cell' + (on ? ' on' : '') + '" data-hjcell="' + i + '-' + k + '">' +
        '<span class="hj-num">' + (k + 1) + '</span>' +
        '<button type="button" class="hj-x" data-act="hjClearCell" data-hjpad="' + esc(pid) + '" aria-label="' + (k + 1) + '번 칸 지우기">×</button>' +
        '<span class="hj-gcell" aria-hidden="true">' + esc(c.c) + '</span>' +
        '<canvas data-padcanvas="' + esc(pid) + '"></canvas></div>';
    }
    return '<div class="hj-tools"><span class="hj-tip">한 칸에 한 번씩, 10번 써 봐요</span>' +
        '<button type="button" class="hj-clearall" data-hjclearall data-act="hjClearAll" data-hjchar="' + i + '"' + (n === 0 ? ' disabled' : '') + '>전체 지우기</button></div>' +
      '<div class="hj-grid" data-hjgrid="' + i + '">' + cells + '</div>' +
      '<div class="hj-bar"><i data-hjbar style="width:' + (n * 10) + '%"></i></div>';
  }
  /* 한자 칸에 획을 하나 그렸을 때 — 전체 render() 없이 기록과 배지만 갱신한다 */
  function hookHanjaPad(id) {
    var m = /^hj:(\d+):(\d+):(\d+)$/.exec(id);
    if (!m) return;
    var i = Number(m[2]), cell = Number(m[3]);
    var b = writeBox();
    var w = b.write || (b.write = {});
    var v = w[i];
    if (v === 1 || v === true) {
      /* 예전 1칸 기록은 10칸 완료로 펼쳐 둔 뒤, 글씨를 쓴 칸은 그대로 둔다 */
      v = {};
      for (var k = 0; k < 10; k++) v[String(k)] = 1;
      w[i] = v;
    }
    if (!v || typeof v !== 'object') { v = {}; w[i] = v; }
    v[String(cell)] = 1;
    saveState();
    refreshHanjaUI();
  }
  function refreshHanjaUI() {
    if (activeTab !== 'hanja') return;
    var d = thisDay();
    var h = d.hanja;
    if (!h || !h.chars) return;
    var b = ansBox();
    var w = b.write || {};
    var doneChars = 0;
    for (var i = 0; i < h.chars.length; i++) {
      var n = hjCount(w[i]), full = n >= 10;
      if (full) doneChars++;
      var card = document.querySelector('.hanja-card[data-hjcard="' + i + '"]');
      if (!card) continue;
      card.classList.toggle('full', full);
      var badge = card.querySelector('[data-hjbadge]');
      if (badge) {
        badge.textContent = full ? '10/10 완료 ✓' : n + ' / 10';
        badge.classList.toggle('full', full);
      }
      var bar = card.querySelector('[data-hjbar]');
      if (bar) bar.style.width = (n * 10) + '%';
      var allBtn = card.querySelector('[data-hjclearall]');
      if (allBtn) allBtn.disabled = n === 0;
      for (var k = 0; k < 10; k++) {
        var cellEl = card.querySelector('[data-hjcell="' + i + '-' + k + '"]');
        if (cellEl) cellEl.classList.toggle('on', hjHas(w[i], k));
      }
    }
    var sp = document.querySelector('[data-hjprogress]');
    if (sp) sp.textContent = doneChars + '/' + h.chars.length + ' 글자 10번 완성';
    renderHeader();
  }
  function clearHjCell(pid) {
    wipePadCanvas(pid);
    var m = /^hj:(\d+):(\d+):(\d+)$/.exec(pid);
    if (!m) return;
    var i = Number(m[2]), cell = Number(m[3]);
    var b = writeBox();
    var w = b.write || {};
    var v = w[i];
    if (v === 1 || v === true) {
      v = {};
      for (var k = 0; k < 10; k++) v[String(k)] = 1;
      w[i] = v;
    }
    if (v && typeof v === 'object') {
      delete v[String(cell)];
      if (!Object.keys(v).length) delete w[i];
    }
    saveState();
    refreshHanjaUI();
  }
  function clearHjChar(i) {
    var dn = viewDayNum();
    for (var k = 0; k < 10; k++) wipePadCanvas('hj:' + dn + ':' + i + ':' + k);
    var b = writeBox();
    if (b.write) delete b.write[i];
    saveState();
    refreshHanjaUI();
    toast('지웠어요. 다시 써 볼까요?');
  }

  function renderHanja() {
    var d = thisDay();
    var h = d.hanja;
    var dn = viewDayNum();
    var b = ansBox();
    if (!h) return '<section class="card"><p class="q">오늘 한자 자료를 준비 중이에요.</p></section>';
    var w = b.write || {};
    var doneChars = 0;
    for (var i = 0; i < h.chars.length; i++) { if (hjCount(w[i]) >= 10) doneChars++; }
    var html = '';
    html += '<section class="card">';
    html += '<span class="eyebrow">' + esc(h.level) + ' · ' + esc(h.topic) + '</span>';
    html += '<h2 class="topic-title">오늘의 한자 ' + h.chars.length + '자 · 10번 쓰기</h2>';
    html += '<p class="lead">' + esc(h.intro) + ' 각 한자를 10칸 연습 격자에 한 번씩, 모두 10번 써 보세요.</p>';
    html += '<div class="hj-legend"><span class="hj-legend-cell"><span>1</span>칸</span> 안에 순서대로 10번 써요 · 번호 순서를 보며 “쓰는 순서 따라가기”도 해 보세요.</div>';
    html += '</section>';

    html += '<div class="section-head"><h2>漢 오늘의 한자 ' + h.chars.length + '자</h2><span data-hjprogress>' + doneChars + '/' + h.chars.length + ' 글자 10번 완성</span></div>';

    html += '<div class="hanja-list">' + h.chars.map(function (c, ci) {
      var st = STROKES[c.c] || {};
      var steps = st.steps || [];
      var wr = w[ci];
      var n = hjCount(wr), full = n >= 10;
      return '<div class="hanja-card' + (full ? ' full' : '') + '" data-hjcard="' + ci + '">' +
        '<div class="hj-head"><span class="hj-ord">한자 ' + (ci + 1) + ' · 10번 쓰기</span>' +
        '<span class="hj-badge' + (full ? ' full' : '') + '" data-hjbadge="' + ci + '">' + (full ? '10/10 완료 ✓' : n + ' / 10') + '</span></div>' +
        '<div class="hj-top">' +
          '<div class="hj-wrap">' + hanjaSVG(c.c) + '</div>' +
          '<div class="hj-info">' +
            '<div class="hanja-char-line"><span class="hanja-char">' + esc(c.c) + '</span>' +
            '<span class="hanja-hun">' + esc(c.hun) + ' ' + esc(c.eum) + '</span></div>' +
            '<div class="hanja-meta">부수 ' + esc(c.bushu) + '(' + esc(c.bushu_name) + ') · ' + c.strokes + '획' +
            (st.sub ? ' · ' + esc(st.sub) + ' 자형 기준' : '') + '</div>' +
            '<div class="words">' + c.words.map(function (w2) {
              return '<span class="word"><b>' + esc(w2[0]) + '</b><span>' + esc(w2[1]) + '</span></span>';
            }).join('') + '</div>' +
          '</div>' +
        '</div>' +
        '<p class="hanja-note">' + esc(c.note) + '</p>' +
        '<button class="btn ghost small hj-play" data-act="stroke" data-i="' + ci + '">▶ 쓰는 순서 따라가기</button>' +
        '<div class="hj-steps">' + steps.map(function (s) { return '<span class="step">' + esc(s) + '</span>'; }).join('') + '</div>' +
        hjGridHTML(dn, ci, c, wr) +
        '</div>';
    }).join('') + '</div>';

    html += '<div class="section-head"><h2>한자 확인 퀴즈</h2><span>훈음 · 부수 · 획수 · 어휘 4문항</span></div>';
    html += '<section class="card">' + quizHtml(quizList('j'), 'j', b.ans, 0, 4) + scoreRow(b.ans, 'j', 4) + '</section>';
    html += doneFlag('hanja');
    return html;
  }

  /* ---------------- 국어 ---------------- */

  function renderKorean() {
    var d = thisDay();
    var k = d.korean;
    var b = ansBox();
    var list = quizList('k');
    var html = '';
    if (!k) return '<section class="card"><p class="q">오늘 국어 자료를 준비 중이에요.</p></section>';

    html += '<section class="card">';
    html += '<span class="eyebrow">문법 · 어휘 포인트</span>';
    html += '<h2 class="topic-title">' + esc(k.grammar.title) + '</h2>';
    html += '<p class="lead">' + esc(k.grammar.point) + '</p>';
    if (k.grammar.examples && k.grammar.examples.length) {
      html += '<ul class="points">' + k.grammar.examples.map(function (e) { return '<li>' + esc(e) + '</li>'; }).join('') + '</ul>';
    }
    if (k.grammar.words && k.grammar.words.length) {
      html += '<div class="words">' + k.grammar.words.map(function (w) {
        return '<span class="word"><b>' + esc(w.w) + '</b><span>' + esc(w.m) + '</span></span>';
      }).join('') + '</div>';
    }
    html += '</section>';

    html += '<div class="section-head"><h2>문법 확인 퀴즈</h2><span>1문항</span></div>';
    html += '<section class="card">' + quizHtml(list, 'k', b.ans, 0, 1) + '</section>';

    var r = k.reading;
    html += '<div class="section-head"><h2>' + (r.kind === '문학' ? '오늘의 문학 지문' : '오늘의 비문학 지문') +
      '</h2><span>' + esc(r.genre) + '</span></div>';
    html += '<section class="card">';
    html += '<span class="eyebrow">' + esc(r.kind) + ' · ' + esc(r.genre) + '</span>';
    html += '<h3 class="news-title">' + esc(r.title) + '</h3>';
    html += '<p class="news-meta">' + esc(r.source) + '</p>';
    (r.body || []).forEach(function (p) {
      html += '<p class="' + (r.verse ? 'verse-line' : 'body-text') + '">' + esc(p).replace(/\n/g, '<br>') + '</p>';
    });
    html += '</section>';

    var readingQs = Math.max(0, list.length - 1);
    html += '<div class="section-head"><h2>문해력 독해 퀴즈</h2><span>' + readingQs + '문항</span></div>';
    html += '<section class="card">' + quizHtml(list, 'k', b.ans, 1, list.length) + '</section>';
    html += doneFlag('korean');
    return html;
  }

  /* ---------------- 일기장 (타자) ---------------- */

  function diaryDateLabel(key) {
    var p = String(key).split('-');
    var dt = new Date(Number(p[0]), Number(p[1]) - 1, Number(p[2]));
    return Number(p[1]) + '월 ' + Number(p[2]) + '일 ' + WEEKDAY[dt.getDay()];
  }

  function renderDiary() {
    if (!S.diary || typeof S.diary !== 'object') S.diary = {};
    var today = todayKey();
    var day = diaryPick || today;
    var ent = S.diary[day] || {};
    var isPast = day !== today;
    var text = ent.text || '';
    var html = '';
    html += '<section class="card diary-card">';
    html += '<span class="eyebrow">' + (isPast ? '지난 일기 고쳐 쓰기' : '오늘의 일기장') + '</span>';
    html += '<h2 class="topic-title">' + esc(diaryDateLabel(day)) + (isPast ? ' 일기' : ' · 오늘의 일기') + '</h2>';
    html += '<p class="lead">오늘 있었던 일, 배운 것, 마음에 남은 것을 자유롭게 적어 보세요. 글씨 쓰기 말고 타자로 쳐요.</p>';
    html += '<div class="diary-form">';
    html += '<input id="diaryTitle" class="diary-title" type="text" maxlength="60" placeholder="제목 (선택)" autocomplete="off" value="' + esc(ent.title || '') + '">';
    html += '<textarea id="diaryText" class="diary-text" rows="10" placeholder="오늘의 이야기를 써 보세요...">' + esc(text) + '</textarea>';
    html += '<div class="diary-foot"><span id="diaryCount" class="diary-count">' + text.length + '자</span>';
    html += '<div class="diary-btns">' + (isPast ? '<button type="button" class="btn ghost small" data-act="diaryToday">오늘 일기로</button>' : '') +
      '<button type="button" class="btn" data-act="diarySave" data-date="' + esc(day) + '">일기 저장</button></div></div>';
    if (ent.ts) html += '<p class="diary-saved">저장됨 ✓</p>';
    html += '</div></section>';

    var dates = Object.keys(S.diary).filter(function (k) {
      var x = S.diary[k];
      return x && (String(x.text || '').trim() || String(x.title || '').trim());
    }).sort().reverse();
    html += '<div class="section-head"><h2>지난 일기</h2><span>' + dates.length + '편 · 눌러서 열람·수정</span></div>';
    if (!dates.length) {
      html += '<section class="card"><p class="rec-empty">아직 저장한 일기가 없어요. 오늘 일기를 써서 저장해 보세요.</p></section>';
    } else {
      html += '<section class="card diary-list">' + dates.map(function (k) {
        var x = S.diary[k];
        var preview = String(x.text || '').replace(/\s+/g, ' ').trim();
        return '<button type="button" class="diary-item' + (k === day ? ' on' : '') + '" data-act="diaryOpen" data-date="' + esc(k) + '">' +
          '<span class="diary-item-head"><b>' + esc(diaryDateLabel(k)) + (k === today ? ' (오늘)' : '') + '</b><span>' + String(x.text || '').length + '자</span></span>' +
          (x.title ? '<span class="diary-item-title">' + esc(x.title) + '</span>' : '') +
          '<span class="diary-item-prev">' + esc(preview.slice(0, 80)) + (preview.length > 80 ? '…' : '') + '</span>' +
          '</button>';
      }).join('') + '</section>';
    }
    html += '<p class="shorts-note">일기는 타자로 써요. 저장한 일기는 이 브라우저(기기)에만 남아요.</p>';
    return html;
  }

  function saveDiary(key) {
    var ta = document.getElementById('diaryText');
    var ti = document.getElementById('diaryTitle');
    if (!ta) return;
    var text = ta.value.replace(/\s+$/, '');
    if (!text.trim()) { toast('일기 내용을 써 보세요.'); ta.focus(); return; }
    var title = ti ? ti.value.trim() : '';
    var dk = key || todayKey();
    if (!S.diary || typeof S.diary !== 'object') S.diary = {};
    S.diary[dk] = { title: title, text: text, ts: Date.now() };
    saveState();
    toast('일기를 저장했어요!');
    render();
  }

  /* ---------------- 공용 퀴즈 ---------------- */

  function quizHtml(quiz, prefix, rec, from, to) {
    var letters = ['A', 'B', 'C', 'D', 'E', 'F'];
    var start = from || 0;
    var end = to === undefined ? quiz.length : Math.min(to, quiz.length);
    var out = '';
    for (var qi = start; qi < end; qi++) {
      var q = quiz[qi];
      var key = prefix + qi;
      var picked = rec[key];
      var answered = picked !== undefined;
      out += '<div class="quiz-q">';
      out += '<p class="quiz-prompt">' + (qi - start + 1) + '. ' + esc(q.q) + '</p>';
      out += '<div class="choices">';
      q.choices.forEach(function (c, ci) {
        var cls = 'choice';
        var mark = letters[ci] || String(ci + 1);
        if (answered) {
          if (ci === q.answer) { cls += ' correct'; mark = 'O'; }
          else if (ci === picked) { cls += ' wrong'; mark = 'X'; }
        }
        out += '<button class="' + cls + '" data-act="choice" data-k="' + key + '" data-idx="' + ci + '"' +
          (answered ? ' disabled' : '') + '><span class="mark">' + mark + '</span><span>' + esc(c) + '</span></button>';
      });
      out += '</div>';
      if (answered) {
        out += '<div class="explain"><b>' + (picked === q.answer ? '정답' : '아쉬워요') + '</b> · ' + esc(q.explain) + '</div>';
        if (picked !== q.answer) {
          out += '<div class="row-actions"><button class="mini" data-act="retry" data-key="' + key + '">다시 풀기 (복습 +100원)</button></div>';
        }
      }
      out += '</div>';
    }
    return out;
  }

  function subjHtml(q, key, rec) {
    var a = rec[key];
    var open = !!modelOpen[key];
    var out = '<div class="quiz-q essay-q">';
    out += '<p class="quiz-prompt">' + esc(q.q) + '</p>';
    if (q.open) out += '<p class="essay-hint">정해진 답은 없어요. 내 생각을 자유롭게 써 보세요.</p>';
    if (a === undefined) {
      out += '<form class="essay-form" data-act="subj" data-key="' + key + '">' +
        '<textarea rows="3" placeholder="내 답을 적어 보세요" aria-label="주관식 답"></textarea>' +
        '<button class="btn" type="submit">확인</button></form>';
    } else {
      out += '<div class="essay-answer"><span class="essay-label">내 답</span>' + esc(a.v) + '</div>';
      if (q.open) out += '<p class="verdict ok">기록했어요. 모범 답안과 비교해 보세요.</p>';
      else if (a.ok) out += '<p class="verdict ok">✓ 좋아요, 정답에 가까워요.</p>';
      else out += '<p class="verdict no">✗ 조금 아쉬워요. 모범 답안을 확인해 보세요.</p>';
      out += '<div class="row-actions"><button class="mini" data-act="retry" data-key="' + key + '">다시 쓰기</button>' +
        '<button class="mini' + (open ? ' on' : '') + '" data-act="model" data-key="' + key + '">' +
        (open ? '모범 답안 닫기' : '모범 답안 보기') + '</button></div>';
    }
    if (open) {
      out += '<div class="model-answer"><b>모범 답안</b><p>' + esc(q.model) + '</p>' +
        '<p class="model-why">' + esc(q.explain) + '</p></div>';
    }
    out += '</div>';
    return out;
  }

  function scoreRow(rec, prefix, total) {
    var s = scoreOf(rec, prefix, total);
    if (!s.answered) return '<p class="score-row"><span>아직 시작 전</span><b>0 / ' + total + '</b></p>';
    return '<p class="score-row"><span>' + s.answered + ' / ' + total + ' 문제 완료</span><b>' + s.correct + ' / ' + total + ' 정답</b></p>';
  }

  function doneFlag(key) {
    var p = progressNow();
    if (!p.done[key]) return '';
    return '<p class="done-flag">✓ 이 과목 완료 · 기록에 저장됐어요</p>';
  }

  /* ---------------- 국어영상 ---------------- */

  function shortsWatched() {
    if (!S.shorts || typeof S.shorts !== 'object') S.shorts = { watched: {}, qz: {} };
    if (!S.shorts.watched || typeof S.shorts.watched !== 'object') S.shorts.watched = {};
    return S.shorts.watched;
  }
  function shortsQz() {
    if (!S.shorts || typeof S.shorts !== 'object') S.shorts = { watched: {}, qz: {} };
    if (!S.shorts.qz || typeof S.shorts.qz !== 'object') S.shorts.qz = {};
    return S.shorts.qz;
  }

  function shortsNextIndex() {
    var w = shortsWatched();
    for (var i = 0; i < SHORTS.length; i++) { if (!w[SHORTS[i].id]) return i; }
    return -1;
  }
  function shortsIndexById(id) {
    for (var i = 0; i < SHORTS.length; i++) { if (SHORTS[i].id === id) return i; }
    return -1;
  }
  function shortsSeenCount() {
    var w = shortsWatched(), n = 0;
    for (var k in w) { if (shortsIndexById(k) >= 0) n++; }
    return n;
  }
  function shortsTodayCount() {
    var w = shortsWatched(), t = todayKey(), n = 0;
    for (var k in w) { if (w[k] === t && shortsIndexById(k) >= 0) n++; }
    return n;
  }
  function shortsDateLabel(key) {
    if (!key || key.length < 10) return '';
    return (Number(key.slice(5, 7))) + '월 ' + (Number(key.slice(8, 10))) + '일';
  }

  function currentShortVideo() {
    if (!SHORTS.length) return { id: '', t: '' };
    var nextIdx = shortsNextIndex();
    var idx = shortsPick !== null ? shortsPick : (nextIdx >= 0 ? nextIdx : SHORTS.length - 1);
    if (idx < 0 || idx >= SHORTS.length) idx = 0;
    return SHORTS[idx];
  }

  function shortsPlayer(v, playing) {
    if (playing) {
      var src = 'https://www.youtube.com/embed/' + v.id + '?autoplay=1&playsinline=1&rel=0&modestbranding=1';
      return '<div class="shorts-frame is-playing"><iframe src="' + src + '" title="' + esc(v.t) + '" allowfullscreen ' +
        'allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share" ' +
        'referrerpolicy="strict-origin-when-cross-origin"></iframe></div>';
    }
    return '<div class="shorts-frame" role="button" tabindex="0" data-act="shortsPlay" data-id="' + v.id +
      '" aria-label="영상 재생하기: ' + esc(v.t) + '">' +
      '<img src="https://i.ytimg.com/vi/' + v.id + '/oar2.jpg" alt="" loading="lazy" referrerpolicy="no-referrer" ' +
      'onerror="this.onerror=null;this.src=\'https://i.ytimg.com/vi/' + v.id + '/hqdefault.jpg\'">' +
      '<span class="shorts-tag" aria-hidden="true">Shorts</span>' +
      '<span class="shorts-play" aria-hidden="true"><svg viewBox="0 0 24 24" width="24" height="24" fill="currentColor"><path d="M8 5.3v13.4L19 12z"/></svg></span></div>';
  }

  function shortsRowsHtml() {
    var w = shortsWatched();
    var rows = [];
    for (var i = 0; i < SHORTS.length; i++) { if (w[SHORTS[i].id]) rows.push({ i: i, d: w[SHORTS[i].id] }); }
    rows.sort(function (a, b) { if (a.d === b.d) return b.i - a.i; return a.d < b.d ? 1 : -1; });
    if (!rows.length) return '';
    var limit = shortsListAll ? rows.length : 6;
    var out = rows.slice(0, limit).map(function (r) {
      var v = SHORTS[r.i];
      var qdone = shortsQuizDone(v.id);
      return '<button class="shorts-row" data-act="shortsPick" data-id="' + v.id + '">' +
        '<span class="r-num">' + (r.i + 1) + '</span>' +
        '<img src="https://i.ytimg.com/vi/' + v.id + '/mqdefault.jpg" alt="" loading="lazy" referrerpolicy="no-referrer">' +
        '<span class="r-body"><span class="r-title">' + esc(v.t) + '</span>' +
        '<span class="r-date">' + shortsDateLabel(r.d) + ' 봤어요' + (qdone ? ' · 퀴즈 완료' : '') + '</span></span></button>';
    }).join('');
    if (rows.length > limit) {
      out += '<button class="btn ghost small" data-act="shortsMore" style="margin-top:10px">지난 영상 ' + (rows.length - limit) + '편 더 보기</button>';
    } else if (shortsListAll && rows.length > 6) {
      out += '<button class="btn ghost small" data-act="shortsMore" style="margin-top:10px">접기</button>';
    }
    return out;
  }

  function renderShorts() {
    if (!SHORTS.length) return '<section class="card"><p class="q">국어 영상 목록을 불러오지 못했어요. 새로고침해 주세요.</p></section>';

    var nextIdx = shortsNextIndex();
    var idx = shortsPick !== null ? shortsPick : (nextIdx >= 0 ? nextIdx : SHORTS.length - 1);
    if (idx < 0 || idx >= SHORTS.length) idx = 0;
    var v = SHORTS[idx];
    var isToday = shortsPick === null && nextIdx >= 0;
    var playing = shortsPlay === v.id;
    var watchedKey = shortsWatched()[v.id] || null;
    var qs = SQZ[v.id] || [];
    var qrec = shortsQz()[v.id] || {};
    var qdone = 0;
    for (var qi = 0; qi < qs.length; qi++) { if (qrec[qi] !== undefined) qdone++; }

    var html = '';
    html += '<section class="card shorts-card">';
    html += '<div class="shorts-head"><span class="eyebrow">' + esc((window.KIMJUHEA_SHORTS && window.KIMJUHEA_SHORTS.channel) || '김주혜 국어') +
      ' · 하루 1편</span><span class="shorts-count">' + (idx + 1) + ' / ' + SHORTS.length + '편</span></div>';
    html += '<h2 class="shorts-title">' + esc(v.t) + '</h2>';
    html += '<p class="shorts-kicker">' + (isToday ? '오늘 볼 영상' : (watchedKey ? '지난 영상 다시 보기' : '다음에 볼 영상')) + '</p>';
    html += shortsPlayer(v, playing);
    html += '<div class="shorts-actions">';
    if (watchedKey) {
      html += '<button class="btn ghost" data-act="shortsDone" data-id="' + v.id + '" disabled>✓ ' + shortsDateLabel(watchedKey) + '에 봤어요</button>';
    } else {
      html += '<button class="btn done-btn" data-id="' + v.id + '" data-act="shortsDone">다 봤어요</button>';
    }
    html += '<a class="link-btn" href="https://www.youtube.com/shorts/' + v.id + '" target="_blank" rel="noopener">유튜브에서 열기</a>';
    html += '</div>';
    if (shortsPick !== null && nextIdx >= 0) {
      html += '<div style="margin-top:8px"><button class="mini" data-act="shortsToday">오늘 볼 영상으로 돌아가기</button></div>';
    }
    html += '<div class="shorts-meta"><span>오늘 ' + shortsTodayCount() + '편 봤어요</span><span>지금까지 ' + shortsSeenCount() + ' / ' + SHORTS.length + '편</span></div>';
    var pct = Math.round(shortsSeenCount() / SHORTS.length * 100);
    html += '<div class="bar shorts-bar" role="progressbar" aria-label="국어 영상 진행률" aria-valuemin="0" aria-valuemax="' + SHORTS.length +
      '" aria-valuenow="' + shortsSeenCount() + '"><i style="width:' + pct + '%;background:linear-gradient(90deg,#0d7a69,#7ee0c9)"></i></div>';
    html += '</section>';

    if (qs.length) {
      html += '<div class="section-head"><h2>영상 확인 퀴즈</h2><span>주관식 3문제 · ' + qdone + '/' + qs.length + ' 완료</span></div>';
      html += '<section class="card">';
      html += '<p class="lead">영상을 제대로 봤는지 확인하는 문제예요. 내 말로 쓰고 모범 답안과 비교해 보세요.</p>';
      qs.forEach(function (q, i) {
        html += subjHtmlS(q, i, v.id, qrec);
      });
      html += '</section>';
    } else {
      html += '<p class="shorts-note">이 영상은 확인 퀴즈가 아직 없어요. 1~30번째 영상에는 퀴즈가 있어요.</p>';
    }

    var rows = shortsRowsHtml();
    if (rows) {
      html += '<div class="section-head"><h2>지난 영상</h2><span>누르면 다시 볼 수 있어요</span></div>';
      html += '<section class="card shorts-rows">' + rows + '</section>';
    }
    html += '<p class="shorts-note">영상은 유튜브에서 재생돼요. 불러오는 데 잠깐 걸릴 수 있어요.</p>';
    return html;
  }

  function subjHtmlS(q, i, vid, qrec) {
    var key = vid + '#' + i;
    var a = qrec[i];
    var open = !!modelOpen['sq' + key];
    var out = '<div class="quiz-q essay-q">';
    out += '<p class="quiz-prompt">' + (i + 1) + '. ' + esc(q.q) + '</p>';
    if (q.open) out += '<p class="essay-hint">정해진 답은 없어요. 본 대로 자유롭게 써 보세요.</p>';
    if (a === undefined) {
      out += '<form class="essay-form" data-act="shortsQuiz" data-idx="' + i + '"><textarea rows="2" placeholder="내 답을 적어 보세요"></textarea>' +
        '<button class="btn" type="submit">확인</button></form>';
    } else {
      out += '<div class="essay-answer"><span class="essay-label">내 답</span>' + esc(a) + '</div>';
      out += '<div class="row-actions"><button class="mini" data-act="shortsQuizRetry" data-idx="' + i + '">다시 쓰기</button>' +
        '<button class="mini' + (open ? ' on' : '') + '" data-act="model" data-key="sq' + key + '">' + (open ? '모범 답안 닫기' : '모범 답안 보기') + '</button></div>';
    }
    if (open) {
      out += '<div class="model-answer"><b>모범 답안</b><p>' + esc(q.model) + '</p><p class="model-why">' + esc(q.explain) + '</p></div>';
    }
    out += '</div>';
    return out;
  }

  /* ---------------- 내 기록 ---------------- */

  function scoreLine(dayNum, b) {
    var d = dayData(dayNum);
    var ans = b.ans || {};
    var parts = [];
    var mt = (d.math.problems || []).length;
    var m = scoreOf(ans, 'm', mt, dayNum); if (m.answered) parts.push('수학 ' + m.correct + '/' + mt);
    var kt = koreanQuiz(d).length;
    var k = scoreOf(ans, 'k', kt, dayNum); if (k.answered) parts.push('국어 ' + k.correct + '/' + kt);
    var et = (d.english.news.quiz || []).length;
    var e = scoreOf(ans, 'eq', et, dayNum); if (e.answered) parts.push('영어 ' + e.correct + '/' + et);
    var j = scoreOf(ans, 'j', 4, dayNum); if (j.answered) parts.push('한자 ' + j.correct + '/4');
    var ht = (d.history.quiz || []).length;
    var h = scoreOf(ans, 'h', ht, dayNum); if (h.answered) parts.push('한국사 ' + h.correct + '/' + ht);
    var pt = (d.person.questions || []).length;
    var p = subjScore(ans, 'p', pt); if (p.answered) parts.push('위인 ' + p.answered + '/' + pt);
    var st = (d.science.quiz || []).length;
    var s = scoreOf(ans, 's', st, dayNum); if (s.answered) parts.push('과학 ' + s.correct + '/' + st);
    if (ans.st0 !== undefined) parts.push('과학서술 ✓');
    return parts.join(' · ');
  }

  function renderRecords() {
    var html = '';
    var todayB = bucket(currentDay());
    var todayDone = doneMap(currentDay(), todayB, todayKey());
    var todayCount = SUBJECTS.filter(function (s) { return todayDone[s.key]; }).length;
    var pts = pointsNow();
    var month = monthPointsNow();
    var t = timeToday();
    var span = (t.first && t.last) ? (new Date(t.first).toTimeString().slice(0, 5) + '–' + new Date(t.last).toTimeString().slice(0, 5)) : '';

    html += '<section class="card">';
    html += '<span class="eyebrow">오늘 기록</span>';
    html += '<h2 class="topic-title">' + dayData(currentDay()).day + '일차 · ' + esc(dayData(currentDay()).theme) + '</h2>';
    html += '<p class="lead">' + todayCount + ' / ' + SUBJECTS.length + ' 과목 완료 · ' + (scoreLine(currentDay(), todayB) || '아직 시작 전') + '</p>';
    html += '<div class="rec-chips">' + SUBJECTS.map(function (s) {
      var sc = subjectScoreText(s.key, todayB);
      return '<span class="rec-chip' + (todayDone[s.key] ? ' done' : '') + '">' + (todayDone[s.key] ? '✓ ' : '○ ') + esc(s.label) +
        (sc ? ' <b>' + esc(sc) + '</b>' : '') + '</span>';
    }).join('') + '</div>';
    html += '</section>';

    // 오늘의 포인트 · 공부 시간
    html += '<section class="card points-card">';
    html += '<span class="eyebrow">오늘 포인트</span>';
    html += '<h2 class="points-big">' + pts.total.toLocaleString('ko-KR') + '<span>원</span></h2>';
    html += '<p class="points-line">기본 ' + pts.base.toLocaleString('ko-KR') + '원 <span>(과목 ' + pts.doneCount + '/' + SUBJECTS.length + ')</span> · 복습 ' + pts.review.toLocaleString('ko-KR') + '원 <span>(다시 맞힌 문제 ' + pts.reviewCount + '개)</span></p>';
    html += '<div class="points-bar"><i style="width:' + Math.round(pts.total / DAY_MAX * 100) + '%"></i></div>';
    html += '<p class="points-note">하루 ' + DAY_MAX.toLocaleString('ko-KR') + '원까지 — 기본 ' + BASE_MAX.toLocaleString('ko-KR') + '원 + 복습 ' + (REVIEW_PER_Q * REVIEW_CAP).toLocaleString('ko-KR') + '원</p>';
    html += '<p class="points-note">엄마가 A4 노트 글씨를 봐 주면 그 보너스가 이달 용돈에 더해져요.</p>';
    html += '<div class="points-facts">';
    html += '<div><span>오늘 공부 시간</span><b>' + minutesToday() + '분</b>' + (span ? '<em>' + esc(span) + '</em>' : '') + '</div>';
    html += '<div><span>이달 누적</span><b>' + month.points.toLocaleString('ko-KR') + '원</b><em>' + month.days + '일 · ' + Math.floor(month.minutes / 60) + '시간 ' + (month.minutes % 60) + '분</em></div>';
    html += '</div>';
    if (isReviewView()) {
      html += '<p class="points-note">지금은 <b>' + thisDay().day + '일차</b>를 다시 보고 있어요. 다시 맞힌 문제도 오늘 복습 포인트로 쌓여요.</p>';
    }
    html += '</section>';

    // 30일 지도
    var best = {};
    Object.keys(S.records).forEach(function (date) {
      var r = S.records[date];
      var bd = r.byDay || {};
      Object.keys(bd).forEach(function (dn) {
        var n = Number(dn);
        var dm = doneMap(n, bd[dn], date);
        var c = SUBJECTS.filter(function (s) { return dm[s.key]; }).length;
        if (!best[n] || c > best[n].count) best[n] = { count: c, date: date };
      });
    });
    html += '<div class="section-head"><h2>30일 지도</h2><span>✓는 8과목 완료 · 누르면 그 일차로</span></div>';
    html += '<section class="card"><div class="daygrid">';
    for (var n = 1; n <= CYCLE; n++) {
      var info = best[n];
      var cls = 'daycell';
      if (info && info.count >= SUBJECTS.length) cls += ' full';
      else if (info && info.count > 0) cls += ' part';
      if (n === currentDay()) cls += ' now';
      html += '<button class="' + cls + '" data-act="goto" data-day="' + n + '">' +
        '<span class="dc-n">' + n + '</span>' +
        '<span class="dc-m">' + (info && info.count >= SUBJECTS.length ? '✓' : (info && info.count ? info.count + '/8' : '·')) + '</span></button>';
    }
    html += '</div></section>';

    // 날짜별 기록
    var dates = Object.keys(S.records).sort().reverse();
    var rows = '';
    dates.forEach(function (date) {
      var r = S.records[date];
      var bd = r.byDay || {};
      Object.keys(bd).sort(function (a, b) { return Number(a) - Number(b); }).forEach(function (dn) {
        var b = bd[dn];
        var line = scoreLine(Number(dn), b);
        if (!line) return;
        var dm = doneMap(Number(dn), b, date);
        var c = SUBJECTS.filter(function (s) { return dm[s.key]; }).length;
        var dp = pointsForDate(date);
        rows += '<div class="rec-row"><span class="rec-date">' + date.slice(5) + '</span>' +
          '<span class="rec-day">' + dn + '일차</span>' +
          '<span class="rec-done' + (c >= SUBJECTS.length ? ' full' : '') + '">' + (c >= SUBJECTS.length ? '✓ 8/8' : c + '/8') + '</span>' +
          '<span class="rec-line">' + esc(line) + '</span>' +
          '<span class="rec-pts">' + minutesOn(date) + '분 · ' + (Number(dn) === (r.day || 1) ? dp.total.toLocaleString('ko-KR') + '원' : '') + '</span></div>';
      });
      if (r.prev && r.prev.ans && Object.keys(r.prev.ans).length) {
        var pn = Object.keys(r.prev.ans).length;
        rows += '<div class="rec-row prev"><span class="rec-date">' + date.slice(5) + '</span>' +
          '<span class="rec-day">' + (r.prev.day || 1) + '일차</span>' +
          '<span class="rec-done">이전</span>' +
          '<span class="rec-line">개편 전 기록 · 답 ' + pn + '개 보관 중</span></div>';
      }
    });
    if (!rows) rows = '<p class="rec-empty">아직 기록이 없어요. 오늘 첫 문제를 풀면 여기에 쌓여요.</p>';
    html += '<div class="section-head"><h2>날짜별 기록</h2><span>지워지지 않고 계속 쌓여요</span></div>';
    html += '<section class="card rec-list">' + rows + '</section>';

    // 총계
    var correct = 0, days = 0, answered = 0;
    Object.keys(S.records).forEach(function (date) {
      var r = S.records[date];
      var any = false;
      var bd = r.byDay || {};
      Object.keys(bd).forEach(function (dn) {
        var a = bd[dn].ans || {};
        Object.keys(a).forEach(function (key) {
          answered++;
          var v = a[key];
          if (v && typeof v === 'object') { if (v.ok) correct++; }
          else {
            var q = findQuizFor(Number(dn), key);
            if (q && v === q.answer) correct++;
          }
        });
        if (Object.keys(a).length) any = true;
      });
      if (r.prev && r.prev.ans) { answered += Object.keys(r.prev.ans).length; any = true; }
      if (any) days++;
    });
    html += '<section class="card rec-total">' +
      '<div><span>학습한 날</span><b>' + days + '일</b></div>' +
      '<div><span>푼 문제</span><b>' + answered + '개</b></div>' +
      '<div><span>맞힌 문제</span><b>' + correct + '개</b></div>' +
      '<div><span>연속 학습</span><b>' + streak() + '일</b></div>' +
      '</section>';
    return html;
  }

  /* ---------------- render ---------------- */

  function render() {
    renderHeader();
    renderTabs();
    var html = '';
    if (activeTab === 'math') html = renderMath();
    else if (activeTab === 'korean') html = renderKorean();
    else if (activeTab === 'shorts') html = renderShorts();
    else if (activeTab === 'english') html = renderEnglish();
    else if (activeTab === 'hanja') html = renderHanja();
    else if (activeTab === 'history') html = renderHistory();
    else if (activeTab === 'person') html = renderPerson();
    else if (activeTab === 'science') html = renderScience();
    else if (activeTab === 'diary') html = renderDiary();
    else html = renderRecords();
    document.getElementById('view').innerHTML = html;
    initPads();
  }

  /* ---------------- 획순 애니메이션 ---------------- */

  function playStrokes(btn) {
    var card = btn.closest('.hanja-card');
    if (!card) return;
    var paths = card.querySelectorAll('path.st');
    if (!paths.length) return;
    paths.forEach(function (p, i) {
      var len = 300;
      try { len = p.getTotalLength() || 300; } catch (e) { }
      p.style.transition = 'none';
      p.style.strokeDasharray = len + 'px';
      p.style.strokeDashoffset = len + 'px';
      p.classList.remove('on');
      void p.getBoundingClientRect();
      p.style.transition = 'stroke-dashoffset 0.45s ease ' + (i * 0.5) + 's';
      p.style.strokeDashoffset = '0';
    });
    toast('번호 순서대로 한 획씩 그려요.');
  }

  /* ---------------- 음성 ---------------- */

  var voices = [];
  function loadVoices() {
    if (!('speechSynthesis' in window)) return;
    voices = window.speechSynthesis.getVoices() || [];
  }
  if ('speechSynthesis' in window) {
    loadVoices();
    window.speechSynthesis.onvoiceschanged = loadVoices;
  }

  function speak(text) {
    if (!('speechSynthesis' in window)) { toast('이 브라우저에서는 발음 듣기를 쓸 수 없어요.'); return; }
    try {
      window.speechSynthesis.cancel();
      var u = new SpeechSynthesisUtterance(text);
      u.lang = 'en-US'; u.rate = 0.9; u.pitch = 1;
      if (!voices.length) loadVoices();
      var pick = null;
      for (var i = 0; i < voices.length; i++) {
        var v = voices[i];
        if (/^en[-_]/.test(v.lang) && /google|samsung|natural|enhanced/i.test(v.name)) { pick = v; break; }
      }
      if (!pick) {
        for (var j = 0; j < voices.length; j++) { if (/^en[-_]/i.test(voices[j].lang)) { pick = voices[j]; break; } }
      }
      if (pick) u.voice = pick;
      window.speechSynthesis.speak(u);
    } catch (e) { toast('발음을 재생하지 못했어요.'); }
  }

  /* ---------------- 알림 ---------------- */

  function summaryLines() {
    var d = thisDay();
    var p = progressNow();
    var doneList = SUBJECTS.filter(function (s) { return p.done[s.key]; }).map(function (s) { return s.label; });
    var lines = [];
    lines.push(todayKey() + ' · ' + d.day + '일차 공부 기록');
    lines.push('완료 과목(' + doneList.length + '/' + SUBJECTS.length + '): ' + (doneList.length ? doneList.join(', ') : '아직 없음'));
    var ks = scoreOf(ansBox().ans, 'k', koreanQuiz(d).length);
    if (ks.answered) lines.push('국어: ' + ks.correct + '/' + ks.total + ' 정답');
    var ms = scoreOf(ansBox().ans, 'm', (d.math.problems || []).length);
    if (ms.answered) lines.push('수학: ' + ms.correct + '/' + ms.total + ' 정답');
    var hs = scoreOf(ansBox().ans, 'h', (d.history.quiz || []).length);
    if (hs.answered) lines.push('한국사: ' + hs.correct + '/' + hs.total + ' 정답');
    if (shortsTodayCount()) lines.push('국어 영상: 오늘 ' + shortsTodayCount() + '편');
    lines.push('오늘 주제: ' + d.theme);
    return lines;
  }

  function notifyMom(auto) {
    var rec = todayRec();
    var body = summaryLines().join('\n');
    var btn = document.getElementById('notifyBtn');
    if (btn) btn.disabled = true;
    return fetch(MOM_TOPIC, {
      method: 'POST',
      headers: { 'Title': 'Study Complete', 'Tags': 'white_check_mark', 'Priority': 'default' },
      body: body
    }).then(function (res) {
      if (btn) btn.disabled = false;
      if (!res.ok) throw new Error('HTTP ' + res.status);
      rec.notified = true;
      saveState();
      renderHeader();
      toast(auto ? '8과목 완료! 엄마에게 알림을 보냈어요.' : '엄마에게 알림을 보냈어요.');
      return true;
    }).catch(function () {
      if (btn) btn.disabled = false;
      toast('알림을 보내지 못했어요. 인터넷 연결을 확인해 주세요.');
      return false;
    });
  }

  /* ---------------- events ---------------- */

  document.addEventListener('click', function (ev) {
    var t = ev.target.closest('[data-act]');
    if (!t) return;
    var act = t.getAttribute('data-act');
    touchActivity();

    if (act === 'tab') {
      activeTab = t.getAttribute('data-tab');
      render();
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }

    if (act === 'goto') {
      var gd = Number(t.getAttribute('data-day'));
      if (gd) { viewDay = gd === currentDay() ? null : gd; activeTab = 'math'; render(); window.scrollTo({ top: 0, behavior: 'smooth' }); }
      return;
    }

    if (act === 'today') {
      viewDay = null;
      render();
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }

    if (act === 'histPlay') {
      histPlay = t.getAttribute('data-id');
      render();
      return;
    }

    if (act === 'shortsPlay') {
      shortsPlay = t.getAttribute('data-id');
      render();
      return;
    }

    if (act === 'shortsDone') {
      var sid = t.getAttribute('data-id');
      var si = shortsIndexById(sid);
      if (si < 0) return;
      var sw = shortsWatched();
      if (!sw[sid]) {
        sw[sid] = todayKey();
        saveState();
        shortsPlay = null;
        shortsPick = null;
        render();
        var nx = shortsNextIndex();
        if (nx >= 0) toast('한 편 봤어요! 다음은 「' + SHORTS[nx].t + '」');
        else toast('준비한 ' + SHORTS.length + '편을 모두 봤어요!');
      }
      return;
    }

    if (act === 'shortsPick') {
      var sk = t.getAttribute('data-id');
      var skIdx = shortsIndexById(sk);
      if (skIdx < 0) return;
      shortsPick = skIdx; shortsPlay = sk;
      render();
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }

    if (act === 'shortsToday') {
      shortsPick = null; shortsPlay = null;
      render(); window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }

    if (act === 'shortsMore') { shortsListAll = !shortsListAll; render(); return; }

    if (act === 'hintNext') {
      var hk = t.getAttribute('data-key');
      var hp = thisDay().math.problems[Number(String(hk).replace('m', ''))];
      var hlen = (hp && hp.hints && hp.hints.length) ? hp.hints.length : 3;
      hintOpen[hk] = Math.min(hlen, (hintOpen[hk] || 0) + 1);
      render();
      return;
    }
    if (act === 'hintClose') {
      hintOpen[t.getAttribute('data-key')] = 0;
      render();
      return;
    }
    if (act === 'solToggle') {
      var sk = t.getAttribute('data-key');
      var solK = viewDayNum() + ':' + sk;
      solOpen[solK] = !solOpen[solK];
      render();
      return;
    }
    if (act === 'padClear') {
      clearPad(t.getAttribute('data-pad'));
      return;
    }
    if (act === 'hjClearCell') {
      clearHjCell(t.getAttribute('data-hjpad'));
      return;
    }
    if (act === 'hjClearAll') {
      clearHjChar(Number(t.getAttribute('data-hjchar')));
      return;
    }
    if (act === 'diarySave') {
      saveDiary(t.getAttribute('data-date'));
      return;
    }
    if (act === 'diaryOpen') {
      var dkOpen = t.getAttribute('data-date');
      diaryPick = (dkOpen === todayKey()) ? null : dkOpen;
      render();
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }
    if (act === 'diaryToday') {
      diaryPick = null;
      render();
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }

    if (act === 'retry') {
      var rk = t.getAttribute('data-key');
      delete writeBox().ans[rk];
      saveState();
      render();
      return;
    }

    if (act === 'model') {
      var mk = t.getAttribute('data-key');
      modelOpen[mk] = !modelOpen[mk];
      render();
      return;
    }

    if (act === 'reveal') {
      var k = t.getAttribute('data-k');
      var b = ansBox();
      b.seen[k] = !b.seen[k];
      saveState();
      render();
      checkAutoNotify();
      return;
    }

    if (act === 'speak') {
      var it = thisDay().english.travel.items[Number(t.getAttribute('data-i'))];
      if (it) speak(it.en);
      return;
    }
    if (act === 'speakHeard') {
      var hi = Number(t.getAttribute('data-i'));
      var hit = thisDay().english.travel.items[hi];
      if (hit) speak(hit.heard_en);
      markTravelSeen(hi);
      return;
    }
    if (act === 'speakReply') {
      var ri = Number(t.getAttribute('data-i'));
      var rit = thisDay().english.travel.items[ri];
      if (rit) speak(rit.en);
      markTravelSeen(ri);
      return;
    }
    if (act === 'speakText') {
      var idx = Number(String(t.getAttribute('data-k')).replace('news', ''));
      var s = thisDay().english.news.body[idx];
      if (s) speak(s.en);
      return;
    }

    if (act === 'choice') {
      var key = t.getAttribute('data-k');
      var box2 = writeBox();
      var rec2 = box2.ans;
      if (rec2[key] !== undefined) return;
      var idx2 = Number(t.getAttribute('data-idx'));
      var quiz = findQuizFor(viewDayNum(), key);
      if (!quiz) return;
      rec2[key] = idx2;
      if (idx2 !== quiz.answer) box2.wrong[key] = 1;
      else if (box2.wrong[key]) markFixed(key);
      saveState();
      render();
      checkAutoNotify();
      if (idx2 === quiz.answer) toast('정답!');
      return;
    }

    if (act === 'stroke') {
      playStrokes(t);
      return;
    }

    if (act === 'shortsQuizRetry') {
      var qi = Number(t.getAttribute('data-idx'));
      var v = currentShortVideo();
      var box = shortsQz()[v.id] || {};
      delete box[qi];
      shortsQz()[v.id] = box;
      saveState();
      render();
      return;
    }
  });

  document.addEventListener('submit', function (ev) {
    var form = ev.target;
    if (!form || !form.getAttribute) return;
    var act = form.getAttribute('data-act');

    if (act === 'math') {
      ev.preventDefault();
      touchActivity();
      var key = form.getAttribute('data-key');
      var input = form.querySelector('input');
      var val = input ? input.value : '';
      if (!val.trim()) { toast('답을 적어 보세요.'); return; }
      var i = Number(key.replace('m', ''));
      var problem = thisDay().math.problems[i];
      var answers = [problem.answer].concat(problem.accept || []);
      var ok = matches(val, answers);
      var boxM = writeBox();
      if (!ok) {
        boxM.wrong[key] = 1;
        var hlist = (problem.hints && problem.hints.length) ? problem.hints : [problem.hint || ''];
        hintOpen[key] = Math.min(hlist.length, (hintOpen[key] || 0) + 1);
      } else if (boxM.wrong[key]) markFixed(key);
      boxM.ans[key] = { v: val.trim(), ok: ok };
      saveState();
      render();
      checkAutoNotify();
      if (ok) toast('정답!');
      else toast('아직이에요. 힌트를 보고 다시 해 봐요.');
      return;
    }

    if (act === 'subj') {
      ev.preventDefault();
      touchActivity();
      var sKey = form.getAttribute('data-key');
      var ta = form.querySelector('textarea');
      var text = ta ? ta.value : '';
      if (!text.trim()) { toast('내 답을 적어 보세요.'); return; }
      var q = findSubj(sKey);
      if (!q) return;
      var isOpen = !!q.open;
      var okS = isOpen ? true : subjOk(text, q.answers);
      var boxS = writeBox();
      if (!okS && !isOpen) boxS.wrong[sKey] = 1;
      else if (okS && boxS.wrong[sKey]) markFixed(sKey);
      boxS.ans[sKey] = { v: text.trim(), ok: okS };
      saveState();
      render();
      checkAutoNotify();
      return;
    }

    if (act === 'shortsQuiz') {
      ev.preventDefault();
      var si = Number(form.getAttribute('data-idx'));
      var stx = form.querySelector('textarea');
      var sval = stx ? stx.value : '';
      if (!sval.trim()) { toast('내 답을 적어 보세요.'); return; }
      var vv = currentShortVideo();
      var bq = shortsQz();
      bq[vv.id] = bq[vv.id] || {};
      bq[vv.id][si] = sval.trim();
      saveState();
      render();
      checkAutoNotify();
      return;
    }
  });

  function findSubj(key) {
    var d = thisDay();
    if (/^p\d$/.test(key)) return d.person.questions[Number(key.slice(1))];
    if (key === 'st0') return d.science.think;
    return null;
  }

  /* 일기장 글자 수 실시간 표시 */
  document.addEventListener('input', function (ev) {
    if (ev.target && ev.target.id === 'diaryText') {
      var c = document.getElementById('diaryCount');
      if (c) c.textContent = ev.target.value.length + '자';
    }
  });

  var autoTimer = null;
  function checkAutoNotify() {
    var p = progressNow();
    if (isReviewView()) return;   // 복습으로 본 일차는 오늘 완료 알림과 상관없다
    if (todayRec().notified) return;
    if (p.count !== p.total) return;
    clearTimeout(autoTimer);
    autoTimer = setTimeout(function () {
      if (!todayRec().notified) notifyMom(true);
    }, 700);
  }

  /* ---------------- 일차 이동 ----------------
     이전·다음 일차는 '보는 일차'만 바꿉니다. 오늘 일차와 푼 기록은 그대로 남아요. */

  function switchDayTo(n) {
    var next = Math.min(CYCLE, Math.max(1, n));
    viewDay = next === currentDay() ? null : next;
    hintOpen = {};
    solOpen = {};
    histPlay = null;
    shortsPlay = null;
    shortsPick = null;
    render();
  }

  function shiftDay(delta) { switchDayTo(viewDayNum() + delta); }

  function markFixed(key) {
    var k = todayKey();
    if (!S.fixed) S.fixed = {};
    if (!S.fixed[k]) S.fixed[k] = {};
    S.fixed[k][key] = 1;
  }

  document.getElementById('prevDay').addEventListener('click', function () { shiftDay(-1); });
  document.getElementById('nextDay').addEventListener('click', function () { shiftDay(1); });
  var todayBtnEl = document.getElementById('todayBtn');
  if (todayBtnEl) todayBtnEl.addEventListener('click', function () { viewDay = null; render(); window.scrollTo({ top: 0, behavior: 'smooth' }); });
  document.getElementById('notifyBtn').addEventListener('click', function () { touchActivity(); notifyMom(false); });

  /* theme */
  function applyTheme(mode) {
    document.documentElement.setAttribute('data-theme', mode);
    S.theme = mode;
    saveState();
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', mode === 'dark' ? '#0b1220' : '#0e2140');
  }
  document.getElementById('themeBtn').addEventListener('click', function () {
    applyTheme(document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark');
  });

  /* ---------------- boot ---------------- */

  function boot() {
    if (!DAYS.length) {
      document.getElementById('view').innerHTML = '<section class="card"><p class="q">학습 데이터를 불러오지 못했어요. 새로고침해 주세요.</p></section>';
      return;
    }
    var savedTheme = S.theme || (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
    applyTheme(savedTheme);
    render();

    /* 공부 시간 재기 · 엄마 폰과 맞추기 */
    touchActivity();
    setInterval(beat, 30000);
    scheduleSyncLater();
    flushSync();
    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState === 'visible') { flushSync(); render(); }
      else { saveState(); syncNow(); }
    });
    window.addEventListener('pagehide', function () { saveState(); syncNow(); });
    window.addEventListener('online', function () { flushSync(); });
    setInterval(function () { if (navigator.onLine) syncNow(); }, 120000);

    if ('serviceWorker' in navigator && location.protocol === 'https:') {
      navigator.serviceWorker.register('./sw.js').catch(function () { /* 오프라인 캐시는 없어도 동작 */ });
    }
  }

  boot();
})();
