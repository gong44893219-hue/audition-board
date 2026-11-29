/* =========================================================
   캐스팅 보드 — app
   데이터: ./data/auditions.json (매시간 GitHub에서 갱신)
   저장: localStorage (지원완료 / 숨김 / 선택)
   ========================================================= */
(function () {
  'use strict';

  var DATA_URL = './data/auditions.json';
  var LS_KEY = 'auditionBoard.v1';
  var URGENT_DAYS = 3;

  var state = {
    items: [],
    updatedAt: '',
    filter: 'all',
    selected: new Set(),
    done: new Set(),
    hidden: new Set(),
    offline: false,
    loaded: false,
    sheetMode: 'hidden',
    firstRender: true
  };

  var el = {
    list: document.getElementById('list'),
    chips: document.getElementById('chips'),
    updatedAt: document.getElementById('updatedAt'),
    connBadge: document.getElementById('connBadge'),
    liveDot: document.getElementById('liveDot'),
    resultCount: document.getElementById('resultCount'),
    refreshBtn: document.getElementById('refreshBtn'),
    actionBar: document.getElementById('actionBar'),
    selCount: document.getElementById('selCount'),
    copyBtn: document.getElementById('copyBtn'),
    toast: document.getElementById('toast'),
    clipHelper: document.getElementById('clipHelper'),
    hiddenBtn: document.getElementById('hiddenBtn'),
    hiddenCount: document.getElementById('hiddenCount'),
    sheet: document.getElementById('sheet'),
    sheetBody: document.getElementById('sheetBody'),
    sheetTitle: document.getElementById('sheetTitle'),
    sheetClose: document.getElementById('sheetClose')
  };

  /* ---------------- utils ---------------- */
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function kstParts(ms) {
    var d = new Date(ms + 9 * 3600 * 1000);
    return {
      y: d.getUTCFullYear(),
      m: d.getUTCMonth() + 1,
      d: d.getUTCDate()
    };
  }

  function todayIndex() {
    var p = kstParts(Date.now());
    return Date.UTC(p.y, p.m - 1, p.d) / 86400000;
  }

  function deadlineIndex(iso) {
    var p = String(iso).split('-');
    if (p.length !== 3) return NaN;
    return Date.UTC(+p[0], +p[1] - 1, +p[2]) / 86400000;
  }

  function daysLeft(item) {
    return deadlineIndex(item.deadline) - todayIndex();
  }

  function ddayInfo(item) {
    var d = daysLeft(item);
    if (isNaN(d)) return { text: '기한 확인', cls: 'is-far', d: 999 };
    if (d < 0) return { text: '마감', cls: 'is-over', d: d };
    if (d === 0) return { text: 'D-DAY', cls: 'is-hot', d: d };
    return { text: 'D-' + d, cls: d <= URGENT_DAYS ? 'is-hot' : 'is-far', d: d };
  }

  function deadlineLabel(item) {
    var p = String(item.deadline || '').split('-');
    if (p.length !== 3) return '';
    return (+p[1]) + '/' + (+p[2]) + ' 마감';
  }

  function kstHourStamp() {
    var d = new Date(Date.now() + 9 * 3600 * 1000);
    var pad = function (n) { return (n < 10 ? '0' : '') + n; };
    return '' + d.getUTCFullYear() + pad(d.getUTCMonth() + 1) + pad(d.getUTCDate()) + pad(d.getUTCHours());
  }

  /* ---------------- 저장 ---------------- */
  function loadState() {
    try {
      var raw = localStorage.getItem(LS_KEY);
      if (!raw) return;
      var saved = JSON.parse(raw);
      (saved.selected || []).forEach(function (id) { state.selected.add(id); });
      (saved.done || []).forEach(function (id) { state.done.add(id); });
      (saved.hidden || []).forEach(function (id) { state.hidden.add(id); });
    } catch (e) { /* 손상된 저장값은 무시 */ }
  }

  function saveState() {
    try {
      localStorage.setItem(LS_KEY, JSON.stringify({
        selected: Array.from(state.selected),
        done: Array.from(state.done),
        hidden: Array.from(state.hidden)
      }));
    } catch (e) { /* 사파리 프라이빗 모드 등 */ }
  }

  /* ---------------- 토스트 ---------------- */
  var toastTimer = null;
  function toast(msg, isErr) {
    el.toast.textContent = msg;
    el.toast.classList.toggle('is-err', !!isErr);
    el.toast.classList.add('is-on');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.toast.classList.remove('is-on'); }, 2600);
  }

  /* ---------------- 데이터 ---------------- */
  function sortedItems() {
    return state.items.slice().sort(function (a, b) {
      var da = deadlineIndex(a.deadline), db = deadlineIndex(b.deadline);
      if (da !== db) return da - db;
      var ea = a.applyType === 'email' ? 0 : 1;
      var eb = b.applyType === 'email' ? 0 : 1;
      if (ea !== eb) return ea - eb;
      return String(a.title).localeCompare(String(b.title), 'ko');
    });
  }

  function visibleItems() {
    var all = sortedItems().filter(function (it) { return !state.hidden.has(it.id); });
    switch (state.filter) {
      case 'email': return all.filter(function (it) { return it.applyType === 'email'; });
      case 'platform': return all.filter(function (it) { return it.applyType !== 'email'; });
      case 'urgent': return all.filter(function (it) {
        var d = daysLeft(it);
        return !isNaN(d) && d >= 0 && d <= URGENT_DAYS;
      });
      case 'done': return all.filter(function (it) { return state.done.has(it.id); });
      default: return all;
    }
  }

  function counts() {
    var live = state.items.filter(function (it) { return !state.hidden.has(it.id); });
    var c = { all: live.length, email: 0, platform: 0, urgent: 0, done: 0 };
    live.forEach(function (it) {
      if (it.applyType === 'email') c.email++; else c.platform++;
      var d = daysLeft(it);
      if (!isNaN(d) && d >= 0 && d <= URGENT_DAYS) c.urgent++;
      if (state.done.has(it.id)) c.done++;
    });
    return c;
  }

  async function load(force) {
    if (state.firstRender) el.list.innerHTML = '<div class="skeleton-note">불러오는 중…</div>';
    el.refreshBtn.classList.add('is-busy');
    el.refreshBtn.disabled = true;

    var url = DATA_URL + '?_=' + (force ? String(Date.now()) : kstHourStamp());
    try {
      var res = await fetch(url, { cache: 'no-store' });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      var data = await res.json();
      if (!data || !Array.isArray(data.auditions)) throw new Error('데이터 형식 오류');
      if (data.offline) throw new Error('오프라인');

      state.items = data.auditions;
      state.updatedAt = data.updatedAt || '';
      state.offline = false;
      state.loaded = true;

      // 사라진 공고의 상태값 정리
      var ids = new Set(state.items.map(function (it) { return it.id; }));
      [state.selected, state.done, state.hidden].forEach(function (set) {
        Array.from(set).forEach(function (id) { if (!ids.has(id)) set.delete(id); });
      });
      saveState();
      render();
      if (force) toast('최신 공고로 새로고침했어요');
    } catch (err) {
      // 오프라인 · 서버 오류: 기존 목록은 유지
      state.offline = true;
      if (state.items.length) {
        render();
        toast('네트워크가 없어 저장된 목록을 보여드려요', true);
      } else {
        renderError();
      }
    } finally {
      el.refreshBtn.classList.remove('is-busy');
      el.refreshBtn.disabled = false;
    }
  }

  /* ---------------- 렌더 ---------------- */
  var CHECK_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4.5 12.5l4.8 4.8L19.5 7" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  var LINK_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M10 14a4.5 4.5 0 0 0 6.4 0l2.4-2.4a4.5 4.5 0 0 0-6.4-6.4L11.2 6.4" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"/><path d="M14 10a4.5 4.5 0 0 0-6.4 0L5.2 12.4a4.5 4.5 0 0 0 6.4 6.4l1.2-1.2" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"/></svg>';

  function isForm(item) {
    return /forms\.gle|docs\.google\.com\/forms/.test(item.url || '');
  }

  function srcBadge(item) {
    if (item.source === '캐스틱') return '<span class="badge src-castik">캐스틱</span>';
    if (item.applyType === 'email') return '<span class="badge src-email">이메일</span>';
    if (isForm(item)) return '<span class="badge src-email">구글폼</span>';
    return '<span class="badge src-platform">바로지원</span>';
  }

  function factHTML(label, value) {
    if (!value) return '';
    return '<div class="fact"><dt>' + label + '</dt><dd>' + esc(value) + '</dd></div>';
  }

  function noteHTML(note) {
    var warn = /필수|미지원|동시 발송/.test(note);
    return '<li class="' + (warn ? 'is-warn' : '') + '">' + esc(note) + '</li>';
  }

  function applyHTML(item) {
    if (item.applyType === 'email') {
      var rows = [];
      rows.push('<div class="apply-row"><span class="k">수신</span><span class="v mail">' +
        item.emails.map(esc).join('<br>') + '</span></div>');
      if (item.mailSubject) {
        rows.push('<div class="apply-row"><span class="k">제목</span><span class="v sub">' + esc(item.mailSubject) + '</span></div>');
      }
      if (item.mailBody) {
        rows.push('<div class="apply-row"><span class="k">본문</span><span class="v body">' + esc(item.mailBody) + '</span></div>');
      }
      if (item.attachments) {
        rows.push('<div class="apply-row"><span class="k">첨부</span><span class="v body">' + esc(item.attachments) + '</span></div>');
      }
      return '<div class="apply">' + rows.join('') + '</div>';
    }
    var where = item.source === '캐스틱' ? '캐스틱 프로필로 접수'
      : (item.source === '필름메이커스 저예산' ? '원문 게시판에서 접수 방법 확인'
      : (isForm(item) ? '구글폼으로 접수' : '필커 사이트에서 바로지원'));
    return '<div class="apply"><div class="apply-row"><span class="k">접수</span>' +
      '<span class="v sub">' + where + ' — 아래 <b>공고 열기</b>로 이동</span></div></div>';
  }

  function cardHTML(item) {
    var dd = ddayInfo(item);
    var picked = state.selected.has(item.id);
    var done = state.done.has(item.id);
    var isEmail = item.applyType === 'email';

    var pickBtn = isEmail
      ? '<button class="pick" type="button" data-act="pick" data-id="' + esc(item.id) + '" ' +
        'aria-pressed="' + (picked ? 'true' : 'false') + '" aria-label="' + esc(item.title) + ' 선택">' + CHECK_SVG + '</button>'
      : '<button class="pick is-locked" type="button" data-act="locked" data-id="' + esc(item.id) + '" ' +
        'aria-label="' + esc(item.title) + ' — 바로지원 공고">' + LINK_SVG + '</button>';

    var badges = '<span class="badge dday ' + dd.cls + '">' + dd.text + '</span>' +
      '<span class="badge type">' + esc(item.type) + '</span>' +
      srcBadge(item) +
      (item.partial ? '<span class="badge partial">확인 필요</span>' : '') +
      (done ? '<span class="badge done-badge">지원완료</span>' : '');

    var facts = factHTML('배역', item.roles) + factHTML('페이', item.pay) +
      factHTML('일정', item.schedule) + factHTML('장소', item.region);

    var notes = (item.notes || []).map(noteHTML).join('');

    return '<article class="card' + (picked ? ' is-picked' : '') + (done ? ' is-done' : '') +
      '" data-id="' + esc(item.id) + '">' +
      '<div class="card-top">' + pickBtn +
      '<div class="badges">' + badges + '</div>' +
      '<span class="deadline">' + esc(deadlineLabel(item)) + '</span></div>' +
      '<h2 class="card-title">' + esc(item.title) + '</h2>' +
      '<p class="card-org">' + esc(item.short) + (item.org ? ' · ' + esc(item.org) : '') +
      (item.sourceUrl ? ' <a class="srclink" href="' + esc(item.sourceUrl) + '" target="_blank" rel="noopener noreferrer">출처 원문</a>' : '') +
      '</p>' +
      '<div class="facts">' + facts + '</div>' +
      (item.fit ? '<p class="fit">' + esc(item.fit) + '</p>' : '') +
      (notes ? '<ul class="notes">' + notes + '</ul>' : '') +
      applyHTML(item) +
      '<div class="card-foot">' +
      '<button class="act' + (done ? ' is-on' : '') + '" type="button" data-act="done" data-id="' + esc(item.id) + '" aria-pressed="' + (done ? 'true' : 'false') + '">' +
      '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 12.5l5.2 5L20 6.5" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>' +
      (done ? '지원완료' : '지원완료 표시') + '</button>' +
      '<button class="act act-hide" type="button" data-act="hide" data-id="' + esc(item.id) + '">숨기기</button>' +
      '<a class="open" href="' + esc(item.url) + '" target="_blank" rel="noopener noreferrer">공고 열기' +
      '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 17L17 7M9 7h8v8" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg></a>' +
      '</div></article>';
  }

  function render() {
    var items = visibleItems();
    var c = counts();

    el.updatedAt.textContent = state.updatedAt
      ? '마지막 업데이트 ' + state.updatedAt
      : '업데이트 시각 없음';
    el.connBadge.hidden = !state.offline;
    el.liveDot.classList.toggle('is-off', state.offline);

    Array.prototype.forEach.call(el.chips.querySelectorAll('[data-count]'), function (b) {
      b.textContent = c[b.getAttribute('data-count')] || 0;
    });

    el.resultCount.textContent = items.length + '건 표시 · 전체 ' + c.all + '건';

    if (!items.length) {
      el.list.innerHTML = emptyHTML();
    } else {
      el.list.innerHTML = items.map(cardHTML).join('');
    }
    if (state.firstRender) {
      state.firstRender = false;
      document.body.classList.add('no-anim');
    }

    el.hiddenCount.textContent = state.hidden.size;
    el.hiddenBtn.hidden = state.hidden.size === 0;
    updateBar();
    if (!el.sheet.hidden && state.sheetMode === 'hidden') renderSheet();
  }

  function emptyHTML() {
    if (state.filter === 'done') {
      return '<div class="empty"><span class="emoji">🎬</span><b>아직 지원완료로 표시한 공고가 없어요</b>카드의 <b style="display:inline;font-size:inherit">지원완료 표시</b>를 누르면 여기에 모입니다.</div>';
    }
    if (state.filter === 'urgent') {
      return '<div class="empty"><span class="emoji">🍿</span><b>3일 안에 마감하는 공고가 없어요</b>전체 탭에서 여유 있는 공고를 둘러보세요.</div>';
    }
    return '<div class="empty"><span class="emoji">🎬</span><b>조건에 맞는 공고가 없어요</b>필터를 바꾸거나 새로고침해 보세요.</div>';
  }

  function renderError() {
    document.body.classList.add('no-anim');
    el.list.innerHTML =
      '<div class="empty"><span class="emoji">📡</span><b>공고를 불러오지 못했어요</b>' +
      '네트워크를 확인하고 새로고침을 눌러 주세요.</div>';
    el.updatedAt.textContent = '마지막 업데이트 —';
    el.connBadge.hidden = false;
    el.resultCount.textContent = '0건 표시';
  }

  function updateBar() {
    el.selCount.textContent = state.selected.size;
    el.copyBtn.disabled = state.selected.size === 0;
  }

  /* ---------------- 숨긴 공고 시트 ---------------- */
  function renderSheet() {
    var hidden = sortedItems().filter(function (it) { return state.hidden.has(it.id); });
    if (!hidden.length) {
      el.sheetBody.innerHTML = '<div class="empty" style="margin:8px 0 4px"><b>숨긴 공고가 없어요</b></div>';
      return;
    }
    el.sheetBody.innerHTML = hidden.map(function (it) {
      return '<div class="sheet-item"><div class="t"><b>' + esc(it.title) + '</b>' +
        '<span>' + esc(it.short) + ' · ' + esc(deadlineLabel(it)) + '</span></div>' +
        '<button class="restore" type="button" data-act="restore" data-id="' + esc(it.id) + '">복구</button></div>';
    }).join('');
  }

  function openSheet() {
    state.sheetMode = 'hidden';
    renderSheet();
    el.sheetTitle.textContent = '숨긴 공고';
    el.sheet.hidden = false;
    document.body.style.overflow = 'hidden';
    document.body.classList.add('sheet-open');
  }

  function closeSheet() {
    el.sheet.hidden = true;
    document.body.style.overflow = '';
    document.body.classList.remove('sheet-open');
  }

  /* ---------------- 복사 ---------------- */
  function buildCopyText() {
    var picked = sortedItems().filter(function (it) { return state.selected.has(it.id); });
    var lines = ['[오디션 프로필 발송 승인]', '아래 공고에 한 곳씩 따로 보내주세요!'];
    picked.forEach(function (it, i) {
      lines.push((i + 1) + '. ' + it.title + ' ' + it.short + ' (' + it.emails.join(', ') + ')');
    });
    return lines.join('\n');
  }

  function legacyCopy(text) {
    var ta = el.clipHelper;
    ta.value = text;
    ta.removeAttribute('aria-hidden');
    ta.style.left = '0px';
    ta.style.top = '0px';
    ta.style.opacity = '0.01';
    ta.focus();
    ta.select();
    ta.setSelectionRange(0, text.length);
    var ok = false;
    try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
    ta.blur();
    ta.style.left = '-9999px';
    ta.style.opacity = '0';
    ta.setAttribute('aria-hidden', 'true');
    return ok;
  }

  async function copySelection() {
    if (!state.selected.size) return;
    var text = buildCopyText();
    var ok = false;
    if (navigator.clipboard && window.isSecureContext) {
      try { await navigator.clipboard.writeText(text); ok = true; } catch (e) { ok = false; }
    }
    if (!ok) ok = legacyCopy(text);

    if (ok) {
      toast(state.selected.size + '건 복사 완료 · 채팅방에 붙여넣기 하세요');
    } else {
      toast('복사가 막혔어요. 길게 눌러 직접 복사해 주세요', true);
      openSheet();
      state.sheetMode = 'copy';
      el.sheetTitle.textContent = '복사할 내용';
      el.sheetBody.innerHTML =
        '<p style="font-size:12px;color:#95908a;margin:0 0 8px">아래 내용을 길게 눌러 복사해 주세요.</p>' +
        '<textarea readonly style="width:100%;min-height:160px;background:#0d0d12;color:#f3efe8;border:1px solid rgba(255,255,255,.12);border-radius:12px;padding:12px;font-size:13px;font-family:inherit;line-height:1.6">' +
        esc(text) + '</textarea>';
    }
  }

  /* ---------------- 이벤트 ---------------- */
  el.chips.addEventListener('click', function (e) {
    var btn = e.target.closest('.chip');
    if (!btn) return;
    state.filter = btn.getAttribute('data-filter');
    Array.prototype.forEach.call(el.chips.querySelectorAll('.chip'), function (c) {
      c.classList.toggle('is-on', c === btn);
    });
    render();
  });

  el.list.addEventListener('click', function (e) {
    var btn = e.target.closest('[data-act]');
    if (!btn) return;
    var id = btn.getAttribute('data-id');
    var act = btn.getAttribute('data-act');
    var item = state.items.filter(function (it) { return it.id === id; })[0];

    if (act === 'pick') {
      if (state.selected.has(id)) state.selected.delete(id);
      else {
        state.selected.add(id);
        if (state.done.has(id)) {
          state.done.delete(id);
          toast('지원완료 표시를 풀었어요');
        }
      }
      saveState();
      render();
    } else if (act === 'done') {
      if (state.done.has(id)) {
        state.done.delete(id);
      } else {
        state.done.add(id);
        if (state.selected.has(id)) state.selected.delete(id);
        toast('지원완료로 표시했어요 · ' + (item ? item.title : ''));
      }
      saveState();
      render();
    } else if (act === 'hide') {
      state.hidden.add(id);
      state.selected.delete(id);
      saveState();
      render();
      toast('숨겼어요 · 아래 "숨긴 공고"에서 되돌릴 수 있어요');
    } else if (act === 'locked') {
      toast('바로지원 공고예요 — "공고 열기"로 사이트에서 접수해요');
    }
  });

  el.sheetBody.addEventListener('click', function (e) {
    var btn = e.target.closest('[data-act="restore"]');
    if (!btn) return;
    state.hidden.delete(btn.getAttribute('data-id'));
    saveState();
    render();
    toast('숨김을 풀었어요');
  });

  el.copyBtn.addEventListener('click', copySelection);
  el.refreshBtn.addEventListener('click', function () { load(true); });

  el.hiddenBtn.addEventListener('click', openSheet);
  el.sheetClose.addEventListener('click', closeSheet);
  el.sheet.addEventListener('click', function (e) {
    if (e.target === el.sheet) closeSheet();
  });

  window.addEventListener('offline', function () {
    state.offline = true;
    el.connBadge.hidden = false;
    el.liveDot.classList.add('is-off');
    toast('오프라인이에요 · 저장된 목록을 보여드려요', true);
  });
  window.addEventListener('online', function () {
    state.offline = false;
    el.connBadge.hidden = true;
    el.liveDot.classList.remove('is-off');
    toast('다시 연결됐어요 · 새로고침해서 최신 공고를 받아요');
    load(true);
  });

  /* ---------------- 시작 ---------------- */
  loadState();
  load(false);

  if ('serviceWorker' in navigator) {
    window.addEventListener('load', function () {
      navigator.serviceWorker.register('./sw.js').catch(function () { /* http 등 미지원 환경 */ });
    });
  }
})();
