/* Al Bahja portal — front end. Talks to Google Apps Script (live) or demo.js (demo). */
(function () {
  'use strict';
  var CFG = window.AB_CONFIG || {}, DEMO = !CFG.API_URL, REFRESH = (CFG.REFRESH_SECONDS || 15) * 1000;
  var $ = function (s, r) { return (r || document).querySelector(s); };
  var $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };
  var view = $('#view');
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function opts(list, sel, all) {
    return (all ? '<option value="">' + esc(all) + '</option>' : '') +
      list.map(function (x) { var v = Array.isArray(x) ? x[0] : x, l = Array.isArray(x) ? x[1] : x; return '<option value="' + esc(v) + '"' + (String(sel) === String(v) ? ' selected' : '') + '>' + esc(l) + '</option>'; }).join('');
  }
  function progOpts(sel, all) {
    return (all ? '<option value="">' + esc(all) + '</option>' : '') +
      '<optgroup label="Sports (Boys)">' + opts(AB.SPORTS.concat(AB.CUSTOM_SPORTS), sel) + '</optgroup>' +
      '<optgroup label="Arts – Boys">' + opts(AB.ARTS_BOYS, sel) + '</optgroup>' +
      '<optgroup label="Arts – Girls only">' + opts(AB.ARTS_GIRLS.filter(function (x) { return AB.ARTS_BOYS.indexOf(x) < 0; }), sel) + '</optgroup>' +
      (AB.CUSTOM_ARTS.length ? '<optgroup label="Arts – added by teachers">' + opts(AB.CUSTOM_ARTS, sel) + '</optgroup>' : '');
  }
  if (DEMO) $('#demoBar').hidden = false;

  // ---------- storage & sessions ----------
  var store = {
    get: function (k, d) { try { var v = localStorage.getItem('ab_' + k); return v ? JSON.parse(v) : d; } catch (e) { return d; } },
    set: function (k, v) { try { localStorage.setItem('ab_' + k, JSON.stringify(v)); } catch (e) { /* private mode */ } }
  };
  var sessions = store.get('sessions', {});
  // Programs added with "Other" (cached so judge login lists them straight away; refreshed from the server).
  AB.setCustom(store.get('custom', []));
  function applySettings(st) {
    if (!st) return;
    AB.setNames(st.names || []);
    AB.setSettings(Object.keys(st.minutes || {}).map(function (k) { return { key: k, value: st.minutes[k] }; }));
  }
  applySettings(store.get('settings', null));
  var CALLS = [];
  function readCalls(st) { try { return JSON.parse((st && st.minutes && st.minutes.call) || '[]') || []; } catch (e) { return []; } }
  function takeCustom(r) {
    if (r && r.settings) { applySettings(r.settings); store.set('settings', r.settings); CALLS = readCalls(r.settings); paintCalls(); }
    if (r && r.calls) { CALLS = r.calls; paintCalls(); }
    if (r && r.customPrograms) { AB.setCustom(r.customPrograms); store.set('custom', r.customPrograms); }
    return r;
  }
  /** Minutes as "1 h 25 min" / "18 min". */
  function fmtMin(m) { m = Math.round(Number(m) || 0); return m >= 60 ? Math.floor(m / 60) + ' h' + (m % 60 ? ' ' + (m % 60) + ' min' : '') : m + ' min'; }
  var STATUS_CLS = { 'Not started': 'st-1', 'Happening': 'st-0', 'Completed': 'st-3' };
  function statusPill(st, note) {
    st = AB.normStatus(st);
    return '<span class="pill ' + STATUS_CLS[st] + '">' + (st === 'Completed' ? '✓ ' : st === 'Happening' ? '● ' : '') + (st === 'Happening' ? 'Happening now' : st) + '</span>' +
      (note ? '<div class="small" style="margin-top:4px;color:var(--ink)">📝 ' + esc(note) + '</div>' : '');
  }
  function setSession(role, s) { if (s) sessions[role] = s; else delete sessions[role]; store.set('sessions', sessions); }
  function sessFor(role) { return sessions[role] || sessions.admin || (role === 'judge' ? sessions.teacher : null) || null; }

  // ---------- api ----------
  function api(action, params) {
    var body = Object.assign({ action: action }, params || {});
    if (DEMO) return new Promise(function (res) { setTimeout(function () { res(takeCustom(window.ABDemo.call(action, body))); }, 120); });
    return fetch(CFG.API_URL, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify(body) })
      .then(function (r) { return r.json(); }).then(takeCustom)
      .catch(function () { return { ok: false, error: 'Could not reach the server. Check your internet connection and try again.' }; });
  }
  function toast(msg, bad) {
    var d = document.createElement('div'); d.textContent = msg; if (bad) d.className = 'bad';
    $('#toast').appendChild(d); setTimeout(function () { d.remove(); }, 3800);
  }
  function busy(btn, on, label) {
    if (!btn) return;
    if (on) { btn.dataset.label = btn.innerHTML; btn.disabled = true; btn.style.pointerEvents = 'none'; btn.innerHTML = '<span class="spin"></span>' + (label || 'Saving…'); }
    else { btn.disabled = false; btn.style.pointerEvents = ''; if (btn.dataset.label) btn.innerHTML = btn.dataset.label; }
  }

  var D = null; // last portal data
  function loadData(sess) {
    return api('data', { token: sess.token }).then(function (r) {
      if (!r.ok) {
        if (r.auth) { setSession(sess.role, null); toast(r.error, true); route(); }
        else toast(r.error, true);
        return null;
      }
      D = r; return r;
    });
  }

  // ---------- small components ----------
  function ciLook(st) { return st === AB.PRESENT ? ['in', 'Present'] : st === AB.CHECKED_OUT ? ['done', 'Checked out'] : ['out', 'Not Present']; }
  function ci(chest, st) {
    var l = ciLook(st);
    return '<span class="ci ' + l[0] + '" data-ci="' + esc(chest) + '">' + l[1] + '</span>';
  }
  /** Attendance bar for Teacher / Judge lists: counts + tap to show only Present / Not Present / Checked out. */
  function ciBar(list, cur, who) {
    var n = {}; list.forEach(function (x) { var st = checkinOf(x.chest); n[st] = (n[st] || 0) + 1; });
    var opt = [['', 'All', list.length], [AB.PRESENT, '✓ Present', n[AB.PRESENT] || 0], [AB.ABSENT, 'Not present', 0], [AB.CHECKED_OUT, 'Checked out', n[AB.CHECKED_OUT] || 0]];
    opt[2][2] = list.length - opt[1][2] - opt[3][2];
    return '<div class="row" style="margin:0 0 12px;gap:8px"><span class="small muted" style="font-weight:600">Attendance</span><div class="seg">' + opt.map(function (o) {
      return '<button type="button" data-cif="' + who + '" data-v="' + esc(o[0]) + '" class="' + ((cur || '') === o[0] ? 'on' : '') + '">' + o[1] + ' <b>' + o[2] + '</b></button>';
    }).join('') + '</div></div>';
  }
  /** Ready to perform = checked in now AND program confirmed at Check In. Returns '' when ready, else the reason. */
  function notReady(a) {
    var st = checkinOf(a.chest);
    if (st === AB.CHECKED_OUT) return 'Checked out';
    if (st !== AB.PRESENT) return 'Not checked in';
    if (a.attending === 'No') return 'Not attending this program';
    if (a.attending !== 'Yes') return 'Checked in, program not confirmed';
    return '';
  }
  var ORANGE = 'background:#FFF4E5;border-left:5px solid #F08C00';
  function notReadyHead(n, who) {
    return '<div style="margin:18px 0 8px;padding:10px 12px;border-radius:10px;' + ORANGE + '"><b style="color:#B35C00">⚠ Not ready — ' + n + '</b>' +
      '<div class="small" style="color:#8A4B00">Not checked in, checked out, not attending, or program not confirmed at Check In.' + (who === 'j' ? ' Ask Check In to confirm them before they perform.' : '') + '</div></div>';
  }
  function ciPass(chest, cur) { if (!cur) return true; var st = checkinOf(chest); return cur === AB.ABSENT ? st !== AB.PRESENT && st !== AB.CHECKED_OUT : st === cur; }
  document.addEventListener('click', function (e) {
    var b = e.target.closest('[data-cif]'); if (!b) return;
    if (b.dataset.cif === 't') { T.ci = b.dataset.v; paintTeacher(); } else { if (J.dirty) { toast('Please submit the scores you typed first.', true); return; } J.ci = b.dataset.v; paintJudge(); }
  });
  /** Arts / Sports page switch. */
  function catSeg(cur, id) {
    return '<div class="seg big" id="' + id + '" style="max-width:360px;margin-bottom:14px">' + ['Arts', 'Sports'].map(function (c) {
      return '<button type="button" data-catpick="' + c + '" class="' + (cur === c ? 'on' : '') + '">' + (c === 'Arts' ? '🎤 Arts' : '⚽ Sports') + '</button>';
    }).join('') + '</div>';
  }
  function pickCat(e, id) {
    var b = e.target.closest('#' + id + ' [data-catpick]'); if (!b) return null;
    $$('#' + id + ' button').forEach(function (x) { x.classList.toggle('on', x === b); });
    return b.dataset.catpick;
  }
  /** "Show: All | Boys | Girls | Rawdha" buttons — only changes what you see. */
  function secSeg(cur, id) {
    return '<div class="row" style="margin-bottom:12px;gap:8px"><span class="small muted" style="font-weight:600">Show</span><div class="seg" id="' + id + '">' +
      [['', 'All']].concat(AB.SECTIONS.map(function (s) { return [s, s]; })).map(function (x) {
        return '<button type="button" data-sec="' + x[0] + '" class="' + ((cur || '') === x[0] ? 'on' : '') + '">' + x[1] + '</button>';
      }).join('') + '</div></div>';
  }
  function pickSec(e, id) {
    var b = e.target.closest('#' + id + ' [data-sec]'); if (!b) return null;
    $$('#' + id + ' button').forEach(function (x) { x.classList.toggle('on', x === b); });
    return b.dataset.sec;
  }
  function stIdx(s) { return Math.max(0, AB.SCREENING.indexOf(s)); }
  function stPill(s) { return '<span class="pill st-' + stIdx(s) + '">' + esc(s) + '</span>'; }
  function catPill(c) { return '<span class="pill cat-' + esc(c) + '">' + esc(c) + '</span>'; }
  function shortGroup(g) { return String(g || '').replace(/\s*\(.*\)/, ''); }
  function checkinOf(chest) {
    var r = (D && D.registrations || []).filter(function (x) { return String(x.chest) === String(chest); })[0];
    if (r) return r.checkin;
    var a = (D && D.assignments || []).filter(function (x) { return String(x.chest) === String(chest); })[0];
    return a ? a.checkin : AB.ABSENT;
  }
  function updateBadges() {
    $$('[data-ci]').forEach(function (el) {
      var l = ciLook(checkinOf(el.dataset.ci));
      el.className = 'ci ' + l[0]; el.textContent = l[1];
    });
  }
  function editingIn(el) {
    var a = document.activeElement;
    return !!(el && a && el.contains(a) && /INPUT|TEXTAREA|SELECT/.test(a.tagName)) || !!$('.modal');
  }
  var ICON = {
    teacher: '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><rect x="5" y="3" width="14" height="18" rx="2"/><path d="M9 3h6v3H9zM9 11h6M9 15h4"/></svg>',
    volunteer: '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="9"/><path d="M8 12l3 3 5-6"/></svg>',
    judge: '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><path d="M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1-4.4-4.3 6.1-.9z"/></svg>',
    admin: '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><path d="M12 3l8 3v6c0 4.5-3.4 8.3-8 9-4.6-.7-8-4.5-8-9V6z"/><path d="M9 12l2 2 4-4"/></svg>'
  };

  function head(eyebrow, title, sub, sess) {
    return '<div class="page-head"><div><div class="eyebrow">' + esc(eyebrow) + '</div><h2>' + title + '</h2>' +
      (sub ? '<p class="muted small">' + sub + '</p>' : '') + '</div>' +
      (sess ? '<div class="whoami">Signed in as <b>' + esc(sess.name) + '</b>' + (sess.role === 'admin' ? ' <span class="pill st-3">Admin</span>' : '') +
        '<button class="btn sm ghost" data-logout="' + esc(sess.role) + '">Log out</button></div>' : '') + '</div>';
  }

  function loginCard(role, title, sub, fields, btnLabel) {
    view.innerHTML = '<div class="login card"><div class="lh"><div class="ico">' + ICON[role] + '</div><div><h2>' + esc(title) + '</h2><p class="muted small" style="margin:2px 0 0">' + sub + '</p></div></div>' +
      '<form id="loginForm" novalidate>' + fields + '<div id="loginErr"></div><button class="btn block" type="submit">' + esc(btnLabel || 'Continue') + '</button></form></div>';
    var f = $('#loginForm');
    var first = $('input,select', f); if (first) first.focus();
    f.onsubmit = function (e) {
      e.preventDefault();
      var p = { role: role };
      $$('[name]', f).forEach(function (el) { p[el.name] = el.value; });
      var btn = $('button[type=submit]', f); busy(btn, true, 'Checking…');
      api('login', p).then(function (r) {
        busy(btn, false);
        if (!r.ok) { $('#loginErr').innerHTML = '<div class="notice bad" style="margin:0 0 14px">' + esc(r.error) + '</div>'; return; }
        setSession(role, { token: r.token, role: r.role, name: r.name, program: r.program });
        toast('Welcome, ' + r.name);
        route();
      });
    };
  }
  function fld(label, name, attrs, hint) {
    return '<div class="field"><label class="f" for="f_' + name + '">' + label + '</label><input class="in" id="f_' + name + '" name="' + name + '" ' + (attrs || '') + '>' + (hint ? '<div class="hint">' + hint + '</div>' : '') + '</div>';
  }

  // ---------- router ----------
  var timer = null;
  function every(fn) { clearInterval(timer); timer = setInterval(function () { if (document.visibilityState === 'visible') fn(); }, REFRESH); }
  function route() {
    var v = location.hash.replace('#', '') || 'home';
    if (!VIEWS[v]) v = 'register';
    document.body.dataset.view = v;
    $$('#nav a').forEach(function (a) { a.classList.toggle('on', a.dataset.v === v); });
    clearInterval(timer); timer = null;
    view.onclick = view.onchange = view.oninput = view.onkeydown = view.onsubmit = null;
    VIEWS[v]();
  }
  document.addEventListener('click', function (e) {
    var lo = e.target.closest('[data-logout]');
    if (lo) { setSession(lo.dataset.logout, null); D = null; toast('Logged out'); route(); }
  });
  window.addEventListener('hashchange', function () { route(); window.scrollTo(0, 0); });

  // =====================================================================
  // 0. START SCREEN
  // =====================================================================
  // ---------- Call the next child to the stage ----------
  function callChild(btn, s, program) {
    if (btn.disabled) return; btn.disabled = true;
    api('callNext', { token: s.token, chest: btn.dataset.call, program: program }).then(function (r) {
      btn.disabled = false;
      if (!r.ok) { toast(r.error, true); return; }
      toast('📣 Chest ' + btn.dataset.call + ' called — shown on Stage screen and Check In');
    });
  }
  function callSess() { return sessions.volunteer || sessions.teacher || sessions.admin || sessions.judge || null; }
  function paintCalls() {
    var box = $('#callBox');
    if (box) box.innerHTML = CALLS.length ? '<div class="card" style="padding:12px 14px;margin-bottom:14px;border-left:6px solid #F4C842;background:#FFFBEA">' +
      '<div class="row" style="margin-bottom:6px"><b class="grow" style="font-size:16px">📣 Called to the stage — please bring them</b><a class="btn sm ghost" href="#stage" target="_blank">Stage screen ↗</a></div>' +
      CALLS.map(function (c, i) {
        return '<div class="row" style="gap:10px;padding:8px 0;border-top:1px solid #F1E3B0' + (i ? '' : ';font-size:17px') + '"><span class="chest' + (i ? '' : ' lg') + '">' + esc(c.chest) + '</span><div class="grow"><b>' + esc(c.name) + '</b>' + (i ? '' : ' <span class="pill" style="background:#F4C842;color:#3b2e00">NOW</span>') +
          '<div class="small muted">' + esc(c.program) + ' · ' + esc(c.section) + ' · ' + esc(shortGroup(c.group)) + ' · ' + esc(String(c.ts || '').slice(11, 16)) + '</div></div>' +
          '<button class="btn sm gold" data-callclear="' + esc(c.chest) + '">✓ Brought</button></div>';
      }).join('') + '</div>' : '';
    var st = $('#stageBox');
    if (st) {
      var c = CALLS[0];
      st.innerHTML = c ? '<div style="font-size:clamp(20px,3vw,34px);letter-spacing:.2em;color:#F4C842;font-weight:800">📣 NOW CALLING</div>' +
        '<div style="font-size:clamp(90px,18vw,230px);font-weight:900;line-height:1;margin:10px 0;color:#fff;text-shadow:0 6px 30px rgba(0,0,0,.35)">' + esc(c.chest) + '</div>' +
        '<div style="font-size:clamp(30px,5.5vw,70px);font-weight:800;color:#fff">' + esc(c.name) + '</div>' +
        '<div style="font-size:clamp(18px,2.6vw,32px);color:#cfe8d6;margin-top:8px">' + esc(c.program) + ' · ' + esc(c.section) + ' · ' + esc(shortGroup(c.group)) + '</div>' +
        '<div style="font-size:clamp(18px,2.4vw,28px);color:#F4C842;margin-top:18px;font-weight:700">Please come to the stage — get ready!</div>' +
        (CALLS.length > 1 ? '<div style="margin-top:34px;color:#cfe8d6;font-size:clamp(14px,1.8vw,20px)">Also called: ' + CALLS.slice(1).map(function (x) { return '<b style="color:#fff">' + esc(x.chest) + '</b> ' + esc(x.name); }).join(' &nbsp;·&nbsp; ') + '</div>' : '')
        : '<div style="font-size:clamp(28px,4vw,52px);color:#fff;font-weight:800">Al Bahja Madrasa Meet \'26</div><div style="color:#cfe8d6;font-size:clamp(18px,2.4vw,28px);margin-top:10px">Waiting for the next call…</div>';
      var key = c ? c.chest + '|' + c.ts : '';
      if (key && st.dataset.key && st.dataset.key !== key) { st.animate([{ transform: 'scale(.92)', opacity: .3 }, { transform: 'scale(1)', opacity: 1 }], { duration: 500, easing: 'ease-out' }); }
      st.dataset.key = key;
    }
  }
  document.addEventListener('click', function (e) {
    var b = e.target.closest('[data-callclear]'); if (!b) return;
    var s = callSess(); if (!s) { toast('Please sign in first.', true); return; }
    b.disabled = true;
    api('callNext', { token: s.token, clear: b.dataset.callclear }).then(function (r) { if (!r.ok) { b.disabled = false; toast(r.error, true); return; } toast('Chest ' + b.dataset.callclear + ' brought to the stage'); });
  });
  /** Stage screen: big display of the child being called. Public, refreshes every 4 seconds. */
  function viewStage() {
    view.innerHTML = '<div id="stageBox" style="min-height:72vh;border-radius:24px;background:radial-gradient(circle at 50% 30%,#2b7a47,#123d24 70%);display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;padding:30px"></div>' +
      '<div class="row noprint" style="justify-content:center;margin-top:10px"><button class="btn sm ghost" id="stFull">⛶ Full screen</button></div>';
    paintCalls();
    var pull = function () { api('programs'); };
    pull(); clearInterval(timer); timer = setInterval(pull, 4000);
    view.onclick = function (e) { if (e.target.id === 'stFull' && document.documentElement.requestFullscreen) document.documentElement.requestFullscreen(); };
  }
  function confetti() {
    var colors = ['#F4C842', '#2b7a47', '#E5484D', '#3E63DD', '#ffffff', '#F08C00'];
    for (var i = 0; i < 160; i++) {
      var d = document.createElement('div'), size = 6 + Math.random() * 8;
      d.style.cssText = 'position:fixed;z-index:9999;pointer-events:none;top:-20px;left:' + (Math.random() * 100) + 'vw;width:' + size + 'px;height:' + (size * 0.5) + 'px;background:' + colors[i % colors.length] + ';border-radius:2px';
      document.body.appendChild(d);
      var a = d.animate([{ transform: 'translate(0,0) rotate(0deg)' }, { transform: 'translate(' + (Math.random() * 300 - 150) + 'px,' + (window.innerHeight + 60) + 'px) rotate(' + (Math.random() * 1440 - 720) + 'deg)' }],
        { duration: 2200 + Math.random() * 2200, delay: Math.random() * 500, easing: 'cubic-bezier(.25,.6,.45,1)' });
      a.onfinish = (function (el) { return function () { if (el.parentNode) el.parentNode.removeChild(el); }; })(d);
    }
  }
  function viewHome() {
    var tile = function (href, cls, icon, iconBg, title, sub) {
      return '<a class="tile ' + cls + '" href="' + href + '"><span class="ic" style="' + iconBg + '">' + icon + '</span><div><b>' + title + '</b><span>' + sub + '</span></div></a>';
    };
    view.innerHTML = '<section class="home"><div style="text-align:center"><img src="assets/logo.png" alt="Al Bahja" style="width:84px;height:100px;object-fit:contain;margin:0 auto 6px;filter:drop-shadow(0 2px 6px rgba(0,0,0,.15));background:var(--green);border-radius:20px;padding:8px">' +
      '<h2 style="font-size:26px;margin-top:10px">Al Bahja Madrasa Meet \'26</h2><p class="muted" style="margin:6px 0 0">Fri, 4 Dec 2026 · Saihat Istiraha, Dhahran–Jubail Highway</p></div>' +
      '<div class="tiles">' +
      tile('#register', 'main', '✍️', '', 'Student Registration', 'Register a child for arts and sports items') +
      tile('#scoreboard', '', '🏆', 'background:var(--gold-l)', 'Live Scoreboard', 'Results and program status') +
      tile('#parent', '', '👪', 'background:#FDECEF', 'Parents — Lucky Draw', 'Add your name to enter the parents\' lucky draw') +
      tile('#teacher', '', '📋', 'background:#E7EEFB', 'Teacher Login', 'Screening, programs and students') +
      '</div></section>';
  }

  // ---------- Parents: add a name for the lucky draw (public, from the home screen) ----------
  function viewParent() {
    var sett = store.get('settings', {}) || {};
    var paint = function (st, done) {
      var open = st.parentsOpen !== false, ses = st.parentSession || '';
      view.innerHTML = '<section class="card" style="max-width:520px;margin:0 auto;text-align:center"><div style="font-size:44px">👪</div><h2 style="margin:4px 0">Parents\' Lucky Draw</h2>' +
        (ses ? '<p class="pill st-3" style="display:inline-block;margin:4px 0 8px">' + esc(ses) + '</p>' : '') +
        (done ? '<p style="font-size:18px;margin:12px 0">✅ Thank you, <b>' + esc(done) + '</b>!<br>Your name is in the lucky draw.</p><button class="btn gold" id="pAgain">Add another name</button> <a class="btn ghost" href="#home">Home</a>'
        : !open ? '<p class="muted" style="margin:12px 0">Name entry is closed right now. Please wait for the next session.</p><a class="btn ghost" href="#home">Home</a>'
        : '<p class="muted small" style="margin:0 0 12px">Type your name to enter the lucky draw.</p><form id="pForm" style="text-align:left">' +
          fld('Your full name', 'name', 'autocomplete="name" maxlength="60" required', 'At least two names, e.g. Abdul Rahman') +
          '<button class="btn gold" style="width:100%" type="submit">Add my name</button></form>') + '</section>';
    };
    paint(sett, '');
    api('programs', {}).then(function (r) { if (current() === 'parent' && r && r.settings && !$('#pAgain')) { var f = $('#f_name'), v = f ? f.value : ''; sett = r.settings; paint(sett, ''); if (v && $('#f_name')) $('#f_name').value = v; } });
    view.onclick = function (e) { if (e.target.closest('#pAgain')) paint(sett, ''); };
    view.onsubmit = function (e) {
      if (e.target.id !== 'pForm') return; e.preventDefault();
      var btn = $('button[type=submit]', e.target), name = $('#f_name').value.replace(/\s+/g, ' ').trim();
      if (name.split(' ').length < 2) { toast('Please type your full name (at least two names).', true); return; }
      busy(btn, true);
      api('parentName', { name: name }).then(function (r) {
        busy(btn, false);
        if (!r.ok) { toast(r.error || 'Could not add the name.', true); return; }
        paint(sett, r.parent.name); confetti();
      });
    };
  }

  // =====================================================================
  // 1. REGISTRATION
  // =====================================================================
  var R = freshReg();
  function freshReg() { return { step: 1, name: '', gender: '', phone: '', cls: '', group: '', sports: [], arts: [], err: {}, receipt: null }; }

  function hero() {
    return '';
  }

  function viewRegister() {
    if (R.step === 4 && R.receipt) return renderReceipt();
    if (!AB.regOpen() && !sessions.admin) {
      view.innerHTML = hero() + '<section class="card" style="max-width:640px;margin:0 auto;text-align:center;padding:32px 24px"><div style="font-size:40px">🔒</div>' +
        '<h2 style="margin:8px 0">Registration is closed</h2><p class="muted">Thank you! Registration for Al Bahja Madrasa Meet \'26 has closed. For any change, please contact the organisers.</p>' +
        '<div class="row" style="justify-content:center;gap:10px;margin-top:14px"><a class="btn" href="#scoreboard">Live Scoreboard</a><a class="btn ghost" href="#home">Home</a></div></section>';
      api('programs').then(function (r) { if (r && r.settings && r.settings.regOpen && current() === 'register') viewRegister(); });
      return;
    }
    var steps = [['1', 'Student details'], ['2', 'Choose items'], ['3', 'Review & submit']];
    view.innerHTML = hero() + '<section class="card" id="regCard" style="max-width:860px;margin:0 auto">' +
      '<div class="steps">' + steps.map(function (s, i) {
        var n = i + 1; return '<div data-n="' + s[0] + '" class="' + (R.step === n ? 'on' : R.step > n ? 'done' : '') + '"><span>' + s[1] + '</span></div>';
      }).join('') + '</div><div id="stepBody"></div></section>';
    paintStep();
    view.onclick = regClick;
    view.oninput = function (e) {
      var t = e.target;
      if (t.name && ['name', 'phone', 'cls', 'group'].indexOf(t.name) >= 0) { R[t.name] = t.value; if (R.err[t.name]) { delete R.err[t.name]; t.classList.remove('err'); var er = t.parentNode.querySelector('.errtxt'); if (er) er.remove(); } }
    };
    view.onchange = function (e) {
      var t = e.target;
      if (t.name === 'cls' || t.name === 'group') { R[t.name] = t.value; fitItems(); }
      if (t.dataset.item) {
        var arr = R[t.dataset.cat];
        if (t.checked && arr.length < AB.MAX_PER_CATEGORY && arr.indexOf(t.dataset.item) < 0) arr.push(t.dataset.item);
        if (!t.checked) R[t.dataset.cat] = arr.filter(function (x) { return x !== t.dataset.item; });
        delete R.err.items;
        paintStep();
      }
    };
  }

  /** Drop picks that no longer fit after changing gender or class (e.g. Rawdha has no sports). */
  function fitItems() {
    if (R.gender !== 'Boys' || AB.isRawdha(R.cls)) R.sports = [];
    var list = AB.artsFor(R.gender, R.cls);
    R.arts = R.arts.filter(function (x) { return list.indexOf(x) >= 0; });
  }
  function errMsg(k) { return R.err[k] ? '<div class="errtxt">' + esc(R.err[k]) + '</div>' : ''; }
  function paintStep() {
    var b = $('#stepBody'); if (!b) return;
    if (R.step === 1) {
      b.innerHTML =
        '<div class="field"><label class="f" for="r_name">Full name <em>*</em></label><input class="in' + (R.err.name ? ' err' : '') + '" id="r_name" name="name" autocomplete="name" value="' + esc(R.name) + '" placeholder="e.g. Fathima Rahman">' + (errMsg('name') || '<div class="hint">First name and family name, as it should appear on the certificate.</div>') + '</div>' +
        '<div class="field"><span class="f" style="display:block;font-weight:600;font-size:13.5px;margin-bottom:6px">Gender <em style="color:var(--bad);font-style:normal">*</em></span><div class="seg big" role="radiogroup">' +
        AB.GENDERS.map(function (g) { return '<button type="button" role="radio" aria-checked="' + (R.gender === g) + '" data-gender="' + g + '" class="' + (R.gender === g ? 'on' : '') + '">' + g + '</button>'; }).join('') + '</div>' + errMsg('gender') + '</div>' +
        '<div class="field"><label class="f" for="r_phone">Parent\'s phone number <em>*</em></label><input class="in' + (R.err.phone ? ' err' : '') + '" id="r_phone" name="phone" type="tel" inputmode="tel" autocomplete="tel" value="' + esc(R.phone) + '" placeholder="05XXXXXXXX">' + (errMsg('phone') || '<div class="hint">Saudi mobile (05XXXXXXXX) or international number with country code.</div>') + '</div>' +
        '<div class="grid2"><div class="field"><label class="f" for="r_cls">Class in Madrasa <em>*</em></label><select class="in' + (R.err.cls ? ' err' : '') + '" id="r_cls" name="cls">' + opts(AB.CLASSES, R.cls, 'Select class') + '</select>' + errMsg('cls') + '</div>' +
        '<div class="field"><label class="f" for="r_group">Age group <em>*</em></label><select class="in' + (R.err.group ? ' err' : '') + '" id="r_group" name="group">' + opts(AB.GROUPS, R.group, 'Select age group') + '</select>' + errMsg('group') + '</div></div>' +
        '<div class="formnav"><span></span><button class="btn" data-next="2">Next: choose items →</button></div>';
    } else if (R.step === 2) {
      var html = '', rawdha = AB.isRawdha(R.cls);
      if (rawdha) html += '<div class="notice info" style="margin-top:0">Rawdha children choose from the Arts items below (no sports).</div>';
      else if (R.gender === 'Boys') html += pickSection('sports', 'Sports items', AB.SPORTS);
      else html += '<div class="notice info" style="margin-top:0">Sports items are for boys only — girls can choose from the Arts items below.</div>';
      html += pickSection('arts', 'Arts items', AB.artsFor(R.gender, R.cls));
      if (R.err.items) html += '<div class="notice bad">' + esc(R.err.items) + '</div>';
      html += '<div class="formnav"><button class="btn ghost" data-next="1">← Back</button><button class="btn" data-next="3">Next: review →</button></div>';
      b.innerHTML = html;
    } else if (R.step === 3) {
      b.innerHTML = '<div class="review"><h3 style="margin-bottom:14px">Check the details before submitting</h3><dl>' +
        '<dt>Full name</dt><dd>' + esc(R.name) + '</dd><dt>Gender</dt><dd>' + esc(R.gender) + '</dd>' +
        '<dt>Parent\'s phone</dt><dd>' + esc(R.phone) + '</dd><dt>Class</dt><dd>' + esc(R.cls) + '</dd><dt>Age group</dt><dd>' + esc(R.group) + '</dd>' +
        (R.gender === 'Boys' && !AB.isRawdha(R.cls) ? '<dt>Sports items</dt><dd>' + (esc(R.sports.join(', ')) || '<span class="muted">None</span>') + '</dd>' : '') +
        '<dt>Arts items</dt><dd>' + (esc(R.arts.join(', ')) || '<span class="muted">None</span>') + '</dd></dl></div>' +
        '<div id="submitErr"></div>' +
        '<div class="formnav"><button class="btn ghost" data-next="2">← Edit items</button><button class="btn gold" id="submitReg">Submit registration</button></div>';
    }
  }
  function pickSection(cat, title, list) {
    var sel = R[cat], full = sel.length >= AB.MAX_PER_CATEGORY;
    return '<div class="cathead"><h3>' + title + ' ' + catPill(cat === 'sports' ? 'Sports' : 'Arts') + '</h3><span class="counter' + (full ? ' full' : '') + '">' + sel.length + ' / ' + AB.MAX_PER_CATEGORY + ' selected</span></div>' +
      '<div class="picks">' + list.map(function (it) {
        var on = sel.indexOf(it) >= 0, off = !on && full;
        return '<label class="pick' + (on ? ' on' : '') + (off ? ' off' : '') + '"><input type="checkbox" data-cat="' + cat + '" data-item="' + esc(it) + '"' + (on ? ' checked' : '') + (off ? ' disabled' : '') + '>' + esc(it) + '</label>';
      }).join('') + '</div>' +
      (full ? '<div class="notice warn">Maximum of 3 ' + (cat === 'sports' ? 'Sports' : 'Arts') + ' items reached. Untick one to choose a different item.</div>'
        : '<div class="hint">Choose up to 3.</div>');
  }
  function validateStep1() {
    var e = {};
    if (!AB.isFullName(R.name)) e.name = 'Please enter the full name — first name and family name (at least 2 words).';
    if (!R.gender) e.gender = 'Please choose Boys or Girls.';
    var ph = R.phone.replace(/\D/g, '');
    if (!/^\d{9,15}$/.test(ph)) e.phone = 'Enter a valid phone number (9–15 digits).';
    if (!R.cls) e.cls = 'Please choose the class.';
    if (!R.group) e.group = 'Please choose the age group.';
    R.err = e; return !Object.keys(e).length;
  }
  function regClick(e) {
    var g = e.target.closest('[data-gender]');
    if (g) {
      R.gender = g.dataset.gender;
      fitItems();
      delete R.err.gender; paintStep(); return;
    }
    var n = e.target.closest('[data-next]');
    if (n) {
      var to = Number(n.dataset.next);
      if (to > R.step && R.step === 1 && !validateStep1()) { paintStep(); var bad = $('.in.err', view); if (bad) bad.focus(); return; }
      if (to > R.step && R.step === 2 && !R.sports.length && !R.arts.length) { R.err.items = 'Please select at least one item.'; paintStep(); return; }
      R.step = to; viewRegister(); $('#regCard').scrollIntoView({ behavior: 'smooth', block: 'start' }); return;
    }
    if (e.target.closest('#submitReg')) {
      var btn = $('#submitReg');
      submitRegistration(btn, false);
    }
  }
  function submitRegistration(btn, confirmDifferent) {
      busy(btn, true, 'Submitting…');
      api('register', { token: !AB.regOpen() && sessions.admin ? sessions.admin.token : '', name: R.name, gender: R.gender, phone: R.phone, cls: R.cls, group: R.group, sports: R.sports, arts: R.arts, confirmDifferent: !!confirmDifferent }).then(function (r) {
        busy(btn, false);
        if (r.needConfirm) { askDifferentChild(r.existing, btn); return; }
        if (!r.ok) { $('#submitErr').innerHTML = '<div class="notice bad">' + esc(r.error) + '</div>'; return; }
        R.receipt = r.receipt; R.emailed = r.emailed; R.step = 4; viewRegister(); window.scrollTo(0, 0);
      });
  }
  /** Possible duplicate: tell the person registering and let them decide. */
  function askDifferentChild(ex, btn) {
    var m = document.createElement('div'); m.className = 'modal';
    m.innerHTML = '<div class="card" style="max-width:440px"><div style="font-size:34px;line-height:1;margin-bottom:6px">⚠️</div>' +
      '<h3 style="margin-bottom:8px">This child may already be registered</h3>' +
      '<p class="small" style="margin:0 0 10px">A very similar registration already exists:</p>' +
      '<div class="item" style="box-shadow:none;background:var(--gold-l);margin-bottom:12px"><span class="chest">' + esc(ex.chest) + '</span><div class="who"><b>' + esc(ex.name) + '</b>' +
      '<div class="meta"><span>' + esc(ex.gender) + '</span><span>' + esc(ex.cls) + '</span><span>' + esc(shortGroup(ex.group)) + '</span></div></div></div>' +
      '<p class="small muted" style="margin:0 0 14px">You are registering <b>' + esc(R.name) + '</b>. If this is the <b>same child</b>, do not register again — ask a teacher to edit Chest ' + esc(ex.chest) + '.</p>' +
      '<div style="display:flex;flex-direction:column;gap:8px"><button class="btn ghost" data-same>Same child — don\'t register</button>' +
      '<button class="btn gold" data-diff>It\'s a different child — register anyway</button></div></div>';
    document.body.appendChild(m);
    m.onclick = function (e) {
      if (e.target.closest('[data-same]') || e.target === m) {
        m.remove();
        $('#submitErr').innerHTML = '<div class="notice warn">Not registered. ' + esc(ex.name) + ' is already Chest ' + esc(ex.chest) + '. To change details or items, please ask a teacher.</div>';
        return;
      }
      if (e.target.closest('[data-diff]')) { m.remove(); submitRegistration(btn, true); }
    };
  }
  function renderReceipt() {
    var g = R.receipt.reg, en = R.receipt.entries;
    view.innerHTML = '<div class="pass" id="pass"><div class="ph"><img src="assets/logo.png" alt=""><div><span>Registration pass</span><b>Al Bahja Madrasa Meet \'26</b></div></div>' +
      '<div class="big"><div><div style="font-size:20px;font-weight:700">' + esc(g.name) + '</div><div class="muted small">' + esc(g.gender) + ' · ' + esc(g.cls) + '<br>' + esc(g.group) + '</div></div>' +
      '<div class="no"><small>Chest No</small><b>' + esc(g.chest) + '</b></div></div>' +
      '<div class="body"><div class="small muted">Registered items — each has its own entry number</div><div class="entries">' +
      en.map(function (x) { return '<div><code>' + esc(x.entry) + '</code><span class="grow">' + esc(x.program) + '</span>' + catPill(x.category) + '</div>'; }).join('') + '</div></div>' +
      '<div class="foot">Parent phone: ' + esc(g.phone) + ' · Registered ' + esc(g.ts) + '<br>Fri, 4 Dec 2026 · Saihat Istiraha, Dhahran–Jubail Highway. Please show this pass at the check-in desk.' +
      (R.emailed === false ? '<br><b style="color:var(--bad)">Saved, but the email copy could not be sent.</b>' : '') + '</div></div>' +
      '<div class="row noprint" style="justify-content:center;margin-top:18px">' +
      '<button class="btn ghost" id="printPass">Print pass</button>' +
      '<button class="btn gold" id="savePass">Save pass</button>' +
      '<button class="btn" id="another">Register another student</button></div>';
    view.onclick = function (e) {
      if (e.target.closest('#printPass')) window.print();
      if (e.target.closest('#savePass')) savePassImage(e.target.closest('#savePass'), g);
      if (e.target.closest('#another')) { R = freshReg(); viewRegister(); window.scrollTo(0, 0); }
    };
  }

  /** Downloads the pass as a PNG image (html2canvas is loaded only when needed). */
  var h2cLoading = null;
  function loadH2C() {
    if (window.html2canvas) return Promise.resolve();
    return h2cLoading || (h2cLoading = new Promise(function (ok, fail) {
      var s = document.createElement('script');
      s.src = 'https://cdnjs.cloudflare.com/ajax/libs/html2canvas/1.4.1/html2canvas.min.js';
      s.onload = ok; s.onerror = function () { h2cLoading = null; fail(); };
      document.head.appendChild(s);
    }));
  }
  function savePassImage(btn, g) {
    busy(btn, true, 'Saving…');
    var frame;
    loadH2C().then(function () {
      // Copy the pass into an off-screen white frame so the image has blank space around it, like the preview.
      frame = document.createElement('div');
      frame.className = 'pass-frame';
      frame.style.cssText = 'position:fixed;left:-10000px;top:0;width:640px;padding:40px;background:#ffffff';
      var copy = $('#pass').cloneNode(true);
      copy.removeAttribute('id');
      frame.appendChild(copy);
      document.body.appendChild(frame);
      return window.html2canvas(frame, { scale: 2, backgroundColor: '#ffffff', useCORS: true, windowWidth: 720,
        onclone: function (doc) {
          // html2canvas paints soft shadows as grey blocks: use a thin border instead; notches match the white frame.
          var st = doc.createElement('style');
          st.textContent = '.pass-frame .pass{box-shadow:none!important;margin:0 auto!important;border:1.5px solid #E2E6DF}' +
            '.pass-frame .pass .big::before,.pass-frame .pass .big::after{background:#ffffff!important;border:1.5px solid #E2E6DF}' +
            '.pass-frame .pass .big::before{left:-13px!important}.pass-frame .pass .big::after{right:-13px!important}' +
            '.pass-frame .pass .entries div{display:block!important;line-height:22px;padding:6px 12px 14px!important;overflow:hidden}' +
            '.pass-frame .pass .entries code{display:inline-block;width:80px}.pass-frame .pass .entries div{position:relative}' +
            '.pass-frame .pass .entries .pill{position:absolute;right:12px;top:9px;line-height:16px;padding:1px 10px 7px}';
          doc.head.appendChild(st);
        } });
    }).then(function (canvas) {
      if (frame) frame.remove();
      canvas.toBlob(function (blob) {
        var a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = 'AlBahja-Pass-Chest-' + g.chest + '.png';
        document.body.appendChild(a); a.click(); a.remove();
        setTimeout(function () { URL.revokeObjectURL(a.href); }, 2000);
        busy(btn, false); toast('Pass saved as an image');
      }, 'image/png');
    }).catch(function () {
      if (frame) frame.remove();
      busy(btn, false); toast('Could not save the image — use Print pass and choose "Save as PDF".', true);
    });
  }

  // =====================================================================
  // 2. LIVE SCOREBOARD (public)
  // =====================================================================
  var SB = { cat: 'Arts', gender: '', group: '', program: '', results: null, programs: null, at: '', view: 'results' };
  function viewScoreboard() {
    view.innerHTML = '<div class="page-head"><div><div class="eyebrow">Public results</div><h2>Live Scoreboard</h2><p class="muted small">Top 3 in every program, updating as judges submit marks.</p></div>' +
      '<div class="live"><i></i><span id="sbAt">Live</span></div></div>' +
      '<div class="subtabs" id="sbView"><button data-view="results" class="' + (SB.view === 'results' ? 'on' : '') + '">Results</button>' +
      '<button data-view="programs" class="' + (SB.view === 'programs' ? 'on' : '') + '">Program status</button></div>' +
      catSeg(SB.cat, 'sbCat') + secSeg(SB.gender, 'sbSec') +
      '<div class="toolbar t3">' +
      '<select class="in" data-f="group">' + opts(AB.GROUPS, SB.group, 'All age groups') + '</select>' +
      '<select class="in" data-f="program">' + progOpts(SB.program, 'All programs') + '</select></div>' +
      '<div id="sbBody"><div class="loading"><span class="spin dark"></span></div></div>';
    view.onchange = function (e) { var f = e.target.dataset.f; if (f) { SB[f] = e.target.value; paintScoreboard(); } };
    view.onclick = function (e) {
      var v = e.target.closest('#sbView [data-view]');
      if (v) { SB.view = v.dataset.view; $$('#sbView button').forEach(function (b) { b.classList.toggle('on', b === v); }); paintScoreboard(); return; }
      var c = pickCat(e, 'sbCat'); if (c) { SB.cat = c; SB.program = ''; viewScoreboard(); return; }
      var s = pickSec(e, 'sbSec'); if (s != null) { SB.gender = s; paintScoreboard(); }
    };
    fetchScoreboard(); every(fetchScoreboard);
  }
  /** Pending / Completed program lists. withButtons = staff view with Mark completed / Reopen. */
  function programStatusHtml(list, F, withButtons) {
    var rows = list.filter(function (p) {
      return (!F.cat || p.category === F.cat) && (!F.gender || p.section === F.gender) &&
        (!F.group || p.group === F.group || p.section === 'Rawdha') && (!F.program || p.program === F.program);
    });
    if (!rows.length) return '<div class="empty">No programs with registrations for this selection yet.</div>';
    function col(st, items) {
      var title = st === 'Happening' ? '● Happening now' : st === 'Completed' ? '✓ Completed' : 'Not started';
      var mins = items.reduce(function (n, p) { return n + (p.totalMin || 0); }, 0);
      return '<section class="card" style="padding:16px"><div class="row" style="margin-bottom:10px"><h3 class="grow">' + title + '</h3>' +
        '<span class="pill ' + STATUS_CLS[st] + '">' + items.length + ' · ' + fmtMin(mins) + '</span></div>' +
        (items.length ? items.map(function (p) {
          return '<div class="place" style="border-top:1px solid var(--line);border-radius:0;padding:10px 4px;flex-wrap:wrap;gap:8px">' +
            '<div class="nm grow" style="min-width:170px"><b>' + esc(p.program) + '</b><span>' + esc(p.section) + (p.section === 'Rawdha' ? '' : ' · ' + esc(shortGroup(p.group))) +
            ' · ' + p.entries + ' entr' + (p.entries === 1 ? 'y' : 'ies') + ' · ~' + fmtMin(p.totalMin) + ' (' + p.minutes + ' min each)' + (p.scored == null ? '' : ' · ' + p.scored + ' scored') + '</span>' +
            (!withButtons && p.note ? '<span style="color:var(--ink)">📝 ' + esc(p.note) + '</span>' : '') + '</div>' +
            (withButtons ? doneBtn(p.program, p.section, p.group) : statusPill(p.status, '')) + '</div>';
        }).join('') : '<p class="muted small" style="margin:0">' + (st === 'Completed' ? 'Nothing completed yet.' : st === 'Happening' ? 'Nothing on stage right now.' : 'All started!') + '</p>') + '</section>';
    }
    var by = function (st) { return rows.filter(function (p) { return p.status === st; }); };
    var all = rows.reduce(function (n, p) { return n + (p.totalMin || 0); }, 0), left = rows.filter(function (p) { return p.status !== 'Completed'; }).reduce(function (n, p) { return n + (p.totalMin || 0); }, 0);
    return '<div class="notice info" style="margin:0 0 12px">Total program time: <b>' + fmtMin(all) + '</b> · still to go: <b>' + fmtMin(left) + '</b> <span class="muted">(entries × minutes per child)</span></div>' +
      '<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(280px,1fr));gap:14px;align-items:start">' + col('Happening', by('Happening')) + col('Not started', by('Not started')) + col('Completed', by('Completed')) + '</div>';
  }
  function fetchScoreboard() {
    return api('scoreboard').then(function (r) {
      if (!r.ok) { toast(r.error, true); return; }
      SB.results = r.results; SB.programs = r.programs || []; SB.at = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
      paintScoreboard();
    });
  }
  function paintScoreboard() {
    var b = $('#sbBody'); if (!b || !SB.results) return;
    $('#sbAt').textContent = 'Live · updated ' + SB.at;
    if (SB.view === 'programs') { b.innerHTML = programStatusHtml(SB.programs || [], SB, false); return; }
    var res = SB.results.filter(function (x) {
      return (!SB.cat || x.category === SB.cat) && (!SB.gender || x.gender === SB.gender) &&
        (!SB.group || x.group === SB.group || (x.gender === 'Rawdha' && SB.gender === 'Rawdha')) && (!SB.program || x.program === SB.program);
    });
    if (!res.length) { b.innerHTML = '<div class="empty">No results yet for this selection. Results appear here as soon as judges submit marks.</div>'; return; }
    var cb = AB.classBoard(res), stars = AB.starBoard(res).slice(0, 8), max = cb.length ? cb[0].points : 1;
    b.innerHTML = '<div class="boards">' + res.map(function (x) {
      return '<article class="board"><div class="bh"><b>' + esc(x.program) + '</b><div class="meta">' + catPill(x.category) + '<span class="pill">' + esc(x.gender) + '</span>' +
        (x.gender === 'Rawdha' ? '' : '<span class="pill">' + esc(x.group) + '</span>') +
        (x.status && x.status !== 'Not started' ? statusPill(x.status, '') : '') + '</div>' + (x.note ? '<div class="small" style="margin-top:4px">📝 ' + esc(x.note) + '</div>' : '') + '</div>' +
        '<div class="podium">' + x.entries.map(function (e) {
          return '<div class="place"><span class="medal m' + e.rank + '">' + e.rank + '</span><div class="nm"><b>' + esc(e.name) + '</b><span>Chest ' + esc(e.chest) + ' · ' + esc(e.cls) + ' · ' + esc(shortGroup(e.group)) + '</span></div>' +
            '<div class="sc">' + e.avg + '<small>' + (e.judges > 1 ? 'avg of ' + e.judges + ' · total ' + e.total : 'score') + '</small></div></div>';
        }).join('') + '</div></article>';
    }).join('') + '</div>' +
      '<div class="lb"><section class="card"><h3 style="margin-bottom:4px">Class leaderboard</h3><p class="muted small" style="margin:0 0 12px">1st = 5 pts · 2nd = 3 pts · 3rd = 1 pt' + (SB.group ? ' · ' + esc(SB.group) : '') + '</p>' +
      '<div class="tablewrap" style="box-shadow:none"><table><thead><tr><th>#</th><th>Class</th><th>1st</th><th>2nd</th><th>3rd</th><th style="text-align:right">Points</th></tr></thead><tbody>' +
      cb.map(function (c, i) {
        return '<tr><td><span class="rankno">' + (i + 1) + '</span></td><td><b>' + esc(c.cls) + '</b><div class="bar"><i style="width:' + Math.round(c.points / max * 100) + '%"></i></div></td><td>' + c.first + '</td><td>' + c.second + '</td><td>' + c.third + '</td><td class="num"><b>' + c.points + '</b></td></tr>';
      }).join('') + '</tbody></table></div></section>' +
      '<section class="card"><h3 style="margin-bottom:4px">Star performers</h3><p class="muted small" style="margin:0 0 12px">Most points across all programs</p>' +
      stars.map(function (s, i) {
        return '<div class="place"><span class="rankno">' + (i + 1) + '</span><div class="nm"><b>' + esc(s.name) + '</b><span>Chest ' + esc(s.chest) + ' · ' + esc(s.cls) + ' · ' + esc(shortGroup(s.group)) + ' · ' + esc(s.gender) + '</span></div><div class="sc">' + s.points + '<small>pts</small></div></div>';
      }).join('') + '</section></div>';
  }

  // =====================================================================
  // 3. TEACHER SCREENING
  // =====================================================================
  var T = { q: '', group: '', cls: '', gender: '', program: '', status: '', view: 'entries', cat: 'Arts', pcat: 'Arts' };
  var TSel = {}; // ticked entry IDs for bulk change
  function teacherTabs(on) {
    var b = function (k, label) { return '<button data-tview="' + k + '" class="' + (on === k ? 'on' : '') + '">' + label + '</button>'; };
    return '<div class="subtabs" id="tView">' + b('roll', 'Program') + b('pending', '⏳ Pending') + b('judge', '⭐ Judging') + b('entries', 'Screening') + b('programs', 'Program status') + b('students', 'Student status') +
      '<button type="button" data-draw="1">🎡 Lucky Draw</button></div>';
  }

  // ---------- Lucky draw: names roll fast, Stop lands on one ----------
  function viewDraw() {
    var s = sessFor('teacher');
    if (!s) return loginCard('teacher', 'Lucky Draw', 'Enter the teacher access code to open the lucky draw.',
      fld('Your name', 'name', 'autocomplete="name" required') + fld('Phone number', 'phone', 'type="tel" inputmode="tel" required') +
      fld('Teacher access code', 'code', 'type="password" inputmode="numeric" autocomplete="off" required'), 'Open lucky draw');
    view.innerHTML = '<div class="row" style="justify-content:flex-end;margin-bottom:8px"><span class="small muted">Signed in as <b>' + esc(s.name) + '</b></span>&nbsp;<button class="btn sm ghost" data-logout="' + esc(s.role) + '">Log out</button></div><div id="drawBox"><div class="loading"><span class="spin dark"></span></div></div>';
    loadData(s).then(function () { if (current() === 'draw' && $('#drawBox')) openDraw($('#drawBox')); });
  }
  function openDraw(box) {
    var regs = (D && D.registrations || []).filter(function (r) { return r.name; });
    var sess = sessFor('teacher') || sessFor('admin');
    var doneChest = {};
    (D && D.assignments || []).forEach(function (a) { if (entryDone(a)) doneChest[String(a.chest)] = 1; });
    var set0 = store.get('settings', {}) || {};
    var st = { pool: 'All', onlyIn: false, onlyDone: false, noRepeat: true, winners: [], timer: null, poll: null, running: false,
      parents: (D && D.parents) || [], psess: '', from: 1, to: 100, inSession: set0.parentSession || '', open: set0.parentsOpen !== false };
    var m = box || document.createElement('div'); if (!box) m.className = 'modal';
    var segBtn = function (k, label) { return '<button data-pool="' + k + '"' + (k === 'All' ? ' class="on"' : '') + '>' + label + '</button>'; };
    m.innerHTML = '<div class="card" style="max-width:760px;width:100%;margin:0 auto;text-align:center;padding:22px">' +
      '<div class="row" style="margin-bottom:10px"><h2 class="grow" style="margin:0;text-align:' + (box ? 'center;font-size:30px' : 'left') + '">🎡 Lucky Draw</h2>' + (box ? '' : '<button type="button" class="btn sm ghost" data-dclose="1">Close</button>') + '</div>' +
      '<div class="seg" id="dPool" style="margin:0 auto 10px;max-width:640px;flex-wrap:wrap">' + segBtn('All', 'All students') + segBtn('Boys', 'Boys') + segBtn('Girls', 'Girls') + segBtn('Parents', '👪 Parents') + segBtn('Numbers', '🔢 Numbers') + '</div>' +
      '<div id="dOptS" class="row" style="justify-content:center;gap:16px;margin-bottom:12px;font-size:14px;flex-wrap:wrap"><label><input type="checkbox" id="dIn"> Only checked-in</label><label><input type="checkbox" id="dDone"> Only completed students</label></div>' +
      '<div id="dOptP" style="display:none;margin-bottom:12px;font-size:14px">' +
        '<div class="row" style="justify-content:center;gap:8px;flex-wrap:wrap;margin-bottom:8px"><label>Draw from <select class="in" id="dPSess" style="width:auto;min-height:36px"></select></label></div>' +
        '<div class="row" style="justify-content:center;gap:8px;flex-wrap:wrap;background:var(--green-ll);border-radius:12px;padding:8px">' +
          '<span class="small"><b>Name input (home screen):</b></span><button type="button" class="btn sm" id="dOpen"></button>' +
          '<input class="in" id="dSessName" placeholder="Session name, e.g. Session 1" maxlength="40" style="width:200px;min-height:36px"><button type="button" class="btn sm gold" id="dSessSave">Save session</button></div>' +
        '<div id="dPList" style="margin-top:8px;max-height:160px;overflow:auto;text-align:left;font-size:14px;border:1px solid var(--line);border-radius:10px;padding:6px 10px"></div></div>' +
      '<div id="dOptN" class="row" style="display:none;justify-content:center;gap:8px;margin-bottom:12px;font-size:15px"><label>From <input class="in" type="number" id="dFrom" value="1" style="width:100px;min-height:36px;text-align:center"></label><label>To <input class="in" type="number" id="dTo" value="100" style="width:100px;min-height:36px;text-align:center"></label></div>' +
      '<div class="row" style="justify-content:center;gap:16px;margin-bottom:8px;font-size:14px"><label><input type="checkbox" id="dNoRep" checked> Skip past winners</label></div>' +
      '<div id="dCount" class="small muted" style="margin-bottom:8px;font-weight:600"></div>' +
      '<div id="dReel" style="position:relative;height:' + (box ? 280 : 210) + 'px;overflow:hidden;border-radius:18px;background:linear-gradient(180deg,#123d24,#1d5a35 50%,#123d24);color:#fff;display:flex;flex-direction:column;justify-content:center;box-shadow:inset 0 0 30px rgba(0,0,0,.45)">' +
        '<div id="dPrev" style="opacity:.35;font-size:20px;height:44px;line-height:44px"></div>' +
        '<div style="border-top:3px solid #F4C842;border-bottom:3px solid #F4C842;background:rgba(244,200,66,.12);padding:8px 10px"><div id="dName" style="font-size:' + (box ? 46 : 34) + 'px;font-weight:800;line-height:1.2">Press Draw</div><div id="dMeta" style="font-size:15px;color:#F4C842;min-height:20px"></div></div>' +
        '<div id="dNext" style="opacity:.35;font-size:20px;height:44px;line-height:44px"></div></div>' +
      '<div class="row" style="justify-content:center;gap:12px;margin-top:16px"><button class="btn gold" style="min-width:160px;font-size:20px" id="dGo">🎲 Draw</button><button class="btn" style="min-width:160px;font-size:20px" id="dStop" disabled>✋ Stop</button></div>' +
      '<div class="small muted" style="margin-top:8px">Tip: press the space bar to draw / stop.</div>' +
      '<div id="dWin" style="margin-top:14px;text-align:left"></div></div>';
    if (!box) document.body.appendChild(m);
    // Everything in the draw is { key, name, meta }.
    var stu = function (r) { return { key: 'S' + r.chest, name: r.name, meta: 'Chest ' + r.chest + ' · ' + AB.sectionOf(r) + ' · ' + (r.cls || '') }; };
    var par = function (r) { return { key: 'P' + r.id, name: r.name, meta: '👪 Parent' + (r.session ? ' · ' + r.session : '') }; };
    var won = function (k) { return st.noRepeat && st.winners.some(function (w) { return w.key === k; }); };
    var parentsIn = function () { return st.parents.filter(function (r) { return !st.psess || String(r.session || '') === (st.psess === '-' ? '' : st.psess); }); };
    var pool = function () {
      var out;
      if (st.pool === 'Numbers') {
        var a = Math.floor(Number(st.from)), b = Math.floor(Number(st.to)); out = [];
        if (isNaN(a) || isNaN(b) || b < a || b - a > 100000) return [];
        for (var n = a; n <= b; n++) out.push({ key: 'N' + n, name: String(n), meta: 'Number ' + a + ' – ' + b });
      } else if (st.pool === 'Parents') out = parentsIn().map(par);
      else out = regs.filter(function (r) {
        return (st.pool === 'All' || r.gender === st.pool) && (!st.onlyIn || r.checkin === AB.PRESENT) && (!st.onlyDone || doneChest[String(r.chest)]);
      }).map(stu);
      return out.filter(function (x) { return !won(x.key); });
    };
    var paintParents = function () {
      var sessions = []; st.parents.forEach(function (r) { var k = String(r.session || ''); if (sessions.indexOf(k) < 0) sessions.push(k); });
      var sel = $('#dPSess', m);
      sel.innerHTML = '<option value="">All sessions (' + st.parents.length + ')</option>' + sessions.map(function (k) {
        var v = k || '-', n = st.parents.filter(function (r) { return String(r.session || '') === k; }).length;
        return '<option value="' + esc(v) + '"' + (st.psess === v ? ' selected' : '') + '>' + esc(k || 'No session name') + ' (' + n + ')</option>';
      }).join('');
      var ob = $('#dOpen', m); ob.textContent = st.open ? '🟢 Open — tap to close' : '🔴 Closed — tap to open';
      if (document.activeElement !== $('#dSessName', m)) $('#dSessName', m).value = st.inSession;
      var list = parentsIn().slice().reverse();
      $('#dPList', m).innerHTML = '<div class="small muted" style="margin-bottom:4px"><b>' + list.length + '</b> parent name' + (list.length === 1 ? '' : 's') + (st.psess ? ' in this session' : '') + ' · updates live' + (st.inSession ? ' · new names go to <b>' + esc(st.inSession) + '</b>' : '') + '</div>' +
        (list.length ? list.map(function (r) {
          return '<div class="row" style="gap:6px;padding:3px 0;border-top:1px solid var(--line)"><span class="grow">' + esc(r.name) + ' <span class="muted small">' + esc(r.session || '') + ' ' + esc(hm(r.ts)) + '</span></span><button type="button" class="btn sm ghost" data-pdel="' + esc(r.id) + '" title="Remove">✕</button></div>';
        }).join('') : '<div class="muted small">No names yet. Parents add their name from the home screen.</div>');
    };
    var count = function () {
      var n = pool().length;
      $('#dCount', m).textContent = st.pool === 'Parents' ? n + ' parent names in the draw (' + st.parents.length + ' parent names in total)' : st.pool === 'Numbers' ? n + ' numbers in the draw' : n + ' names in the draw';
      $('#dOptS', m).style.display = st.pool === 'Parents' || st.pool === 'Numbers' ? 'none' : '';
      $('#dOptP', m).style.display = st.pool === 'Parents' ? '' : 'none';
      $('#dOptN', m).style.display = st.pool === 'Numbers' ? 'flex' : 'none';
      if (st.pool === 'Parents') paintParents();
    };
    var show = function (list, i) {
      var r = list[i], n = list.length;
      $('#dName', m).textContent = r.name; $('#dMeta', m).textContent = r.meta;
      $('#dPrev', m).textContent = list[(i - 1 + n) % n].name;
      $('#dNext', m).textContent = list[(i + 1) % n].name;
    };
    var list = [], idx = 0;
    var spin = function () {
      list = pool();
      if (!list.length) { toast(st.pool === 'Numbers' ? 'Check the From / To numbers.' : 'Nobody left in this draw.', true); return; }
      list = list.slice().sort(function () { return Math.random() - 0.5; });
      st.running = true; $('#dGo', m).disabled = true; $('#dStop', m).disabled = false;
      $('#dReel', m).style.boxShadow = 'inset 0 0 30px rgba(0,0,0,.45)';
      clearInterval(st.timer);
      st.timer = setInterval(function () { if (!document.body.contains(m)) { clearInterval(st.timer); return; } idx = (idx + 1) % list.length; show(list, idx); }, 55);
    };
    var stop = function () {
      if (!st.running) return;
      st.running = false; clearInterval(st.timer); $('#dStop', m).disabled = true;
      var final = Math.floor(Math.random() * list.length), delay = 60, steps = 14 + Math.floor(Math.random() * 6);
      idx = (final - steps + list.length * 10) % list.length;
      var tick = function () {
        idx = (idx + 1) % list.length; show(list, idx); steps--;
        if (steps > 0) { delay = delay * 1.18; setTimeout(tick, delay); return; }
        var w = list[idx]; st.winners.push(w); confetti();
        $('#dReel', m).style.boxShadow = '0 0 0 4px #F4C842, 0 0 40px rgba(244,200,66,.8)';
        $('#dGo', m).disabled = false; $('#dGo', m).textContent = '🎲 Draw again';
        $('#dWin', m).innerHTML = '<b>Winners</b><ol style="margin:6px 0 0 20px">' + st.winners.map(function (x) { return '<li>' + esc(x.name) + ' <span class="muted small">· ' + esc(x.meta) + '</span></li>'; }).join('') + '</ol>';
        count();
      };
      tick();
    };
    // Live parent names: refresh every 5 seconds while the draw is open.
    var refresh = function () {
      if (!document.body.contains(m)) { clearInterval(st.poll); return; }
      if (!sess || document.hidden) return;
      api('parents', { token: sess.token }).then(function (r) {
        if (!r || !r.ok) return;
        st.parents = r.parents || [];
        if (r.settings) { st.open = r.settings.parentsOpen !== false; if (document.activeElement !== $('#dSessName', m)) st.inSession = r.settings.parentSession || ''; }
        if (!st.running) count();
      });
    };
    st.poll = setInterval(refresh, 5000); refresh();
    var saveSetting = function (key, value, btn) {
      if (!sess) return; busy(btn, true);
      api('setSetting', { token: sess.token, key: key, value: value }).then(function (r) {
        busy(btn, false);
        if (!r.ok) { toast(r.error || 'Could not save.', true); return; }
        if (key === 'parentsOpen') st.open = r.value === 'yes'; else st.inSession = r.value;
        toast(key === 'parentsOpen' ? (st.open ? 'Parent name input is open' : 'Parent name input is closed') : (r.value ? 'Session: ' + r.value : 'Session name cleared'));
        count();
      });
    };
    var key = function (e) { if (!document.body.contains(m)) { document.removeEventListener('keydown', key); return; } if (e.code === 'Space' && !/INPUT|TEXTAREA|SELECT/.test(e.target.tagName)) { e.preventDefault(); if (st.running) stop(); else if (!$('#dGo', m).disabled) spin(); } };
    document.addEventListener('keydown', key);
    var close = function () { clearInterval(st.timer); clearInterval(st.poll); document.removeEventListener('keydown', key); if (m.parentNode) m.parentNode.removeChild(m); };
    m.onclick = function (e) {
      if (e.target === m || e.target.closest('[data-dclose]')) { if (!st.winners.length || confirm('Close the lucky draw?')) close(); return; }
      var p = e.target.closest('[data-pool]'); if (p && !st.running) { st.pool = p.dataset.pool; $$('[data-pool]', m).forEach(function (b) { b.classList.toggle('on', b === p); }); count(); return; }
      if (e.target.closest('#dOpen')) { saveSetting('parentsOpen', st.open ? 'no' : 'yes', e.target.closest('#dOpen')); return; }
      if (e.target.closest('#dSessSave')) { saveSetting('parentSession', $('#dSessName', m).value, e.target.closest('#dSessSave')); return; }
      var del = e.target.closest('[data-pdel]');
      if (del) {
        var who = st.parents.filter(function (r) { return r.id === del.dataset.pdel; })[0];
        if (!who || !confirm('Remove "' + who.name + '" from the parent names?')) return;
        api('parentDelete', { token: sess.token, id: who.id }).then(function (r) { if (!r.ok) { toast(r.error || 'Could not remove.', true); return; } st.parents = r.parents || []; count(); });
        return;
      }
      if (e.target.closest('#dGo')) spin();
      if (e.target.closest('#dStop')) stop();
    };
    m.onchange = function (e) {
      var id = e.target.id;
      if (id === 'dIn') st.onlyIn = e.target.checked;
      if (id === 'dDone') st.onlyDone = e.target.checked;
      if (id === 'dNoRep') st.noRepeat = e.target.checked;
      if (id === 'dPSess') st.psess = e.target.value;
      if (id === 'dSessName') return;
      count();
    };
    m.oninput = function (e) { if (e.target.id === 'dFrom') st.from = e.target.value; if (e.target.id === 'dTo') st.to = e.target.value; if (e.target.id === 'dFrom' || e.target.id === 'dTo') count(); };
    count();
  }
  document.addEventListener('click', function (e) { if (e.target.closest('[data-draw]')) location.hash = '#draw'; });
  function viewTeacher() {
    var s = sessFor('teacher');
    if (!s) return loginCard('teacher', 'Teacher', 'Screen participants for each program. Your login is recorded.',
      fld('Teacher name', 'name', 'autocomplete="name" required') + fld('Phone number', 'phone', 'type="tel" inputmode="tel" required') +
      fld('Special access code', 'code', 'type="password" inputmode="numeric" autocomplete="off" required'), 'Open screening portal');
    if (T.view === 'judge') T.view = 'roll';
    var tabs = teacherTabs(T.view);
    view.innerHTML = head('Screening stage', 'Teacher', 'Update each entry\'s status — changes save instantly to the sheet.', s) + tabs +
      (T.view === 'pending'
        ? '<div class="row" style="gap:8px;margin-bottom:10px;flex-wrap:wrap"><div class="seg">' + [['Arts', '🎨 Arts'], ['Sports', '⚽ Sports'], ['', 'Both']].map(function (x) { return '<button type="button" data-pf="cat" data-v="' + x[0] + '" class="' + ((T.pc == null ? 'Arts' : T.pc) === x[0] ? 'on' : '') + '">' + x[1] + '</button>'; }).join('') + '</div>' +
          '<div class="seg">' + [['', 'All'], ['Boys', '👦 Boys session'], ['Girls', '👧 Girls session']].map(function (x) { return '<button type="button" data-pf="sess" data-v="' + x[0] + '" class="' + ((T.ps || '') === x[0] ? 'on' : '') + '">' + x[1] + '</button>'; }).join('') + '</div>' +
          '<div class="seg">' + [['', 'All'], ['in', '✓ Present (checked in)'], ['out', 'Not present']].map(function (x) { return '<button type="button" data-pf="att" data-v="' + x[0] + '" class="' + ((T.pa || '') === x[0] ? 'on' : '') + '">' + x[1] + '</button>'; }).join('') + '</div>' +
          '<button type="button" class="btn sm ghost" onclick="window.print()">🖨 Print</button></div>' +
          '<div class="toolbar" style="grid-template-columns:1fr;margin-bottom:10px"><select class="in" data-f="pp">' + progOpts(T.pp || '', 'All programs') + '</select></div>' +
          '<div class="bigsearch" style="margin-bottom:10px"><input class="in" id="pq" data-f="pq" type="search" placeholder="Search name, chest no. or program" value="' + esc(T.pq || '') + '" autocomplete="off"></div>' +
          '<p class="hint" style="margin:0 0 10px">Every program with children still to perform. Girls session = girls, Class 1 boys and Rawdha 1 &amp; 2. Green 🎯 = checked in and ready · orange = not ready yet. Tap a name to open the student.</p><div id="tList"><div class="loading"><span class="spin dark"></span></div></div>'
        : T.view === 'roll'
        ? secSeg(T.gender, 'eSec') + '<div class="toolbar t3"><select class="in" data-f="program">' + progOpts(T.program, 'Choose a program') + '</select><select class="in" data-f="group">' + opts(AB.GROUPS, T.group, 'All groups') + '</select><span></span></div>' +
          '<p class="hint" style="margin:0 0 10px">Green = checked in and confirmed for this program (ready). Orange = not ready yet — follow up so nobody is missed.</p><div id="tList"><div class="loading"><span class="spin dark"></span></div></div>'
        : T.view === 'students'
        ? secSeg(T.gender, 'eSec') + '<div class="bigsearch" style="margin-bottom:12px"><input class="in" data-f="q" type="search" placeholder="Search chest no., name or phone" value="' + esc(T.q) + '" autocomplete="off"></div>' +
          '<div class="row" style="margin:0 0 10px;gap:12px"><p class="count grow" id="tCount" style="margin:0"></p><button class="btn sm gold" data-downloads="1">⬇ Downloads</button></div>' +
          '<div id="tCi"></div><div class="list" id="tList"><div class="loading"><span class="spin dark"></span></div></div>'
        : T.view === 'programs'
        ? catSeg(T.pcat, 'tCat') + secSeg(T.gender, 'eSec') + '<div class="toolbar t3"><select class="in" data-f="program">' + progOpts(T.program, 'All programs') + '</select><button class="btn gold" data-downloads="1">⬇ Downloads</button></div><div id="tList"></div>'
        : '<div class="notice info" style="margin:0 0 12px">Screening is for Arts items only — sports need no screening.</div>' +
          '<div id="tStats" class="stats"></div>' + entryToolbar(T) +
          '<div class="row" style="margin:0 0 10px;gap:12px"><label class="row small" style="gap:8px;font-weight:600;cursor:pointer"><input type="checkbox" id="tAll" style="width:20px;height:20px;accent-color:var(--green)">Select all shown</label>' +
          '<span class="count grow" id="tCount" style="margin:0"></span><button class="btn sm gold" data-downloads="1">⬇ Downloads</button></div>' +
          '<div id="tCi"></div><div class="list" id="tList"><div class="loading"><span class="spin dark"></span></div></div>' +
          '<div class="savebar" id="tBulk" hidden><span class="grow"><b id="tBulkN">0</b> selected</span>' +
          '<select class="in" id="tBulkSt" style="width:auto;min-height:40px;color:var(--ink)">' + opts(AB.SCREENING, '', 'Set status…') + '</select>' +
          '<button class="btn gold" id="tBulkGo">Apply</button><button class="btn ghost" id="tBulkClear" style="color:#fff;box-shadow:inset 0 0 0 1.5px rgba(255,255,255,.4)">Clear</button></div>');
    view.onclick = function (e) {
      var tv = e.target.closest('[data-tview]'); if (tv) { if (tv.dataset.tview === 'judge') { location.hash = '#judge'; return; } T.view = tv.dataset.tview; viewTeacher(); return; }
      var so = e.target.closest('[data-student]'); if (so) { openStudent(so.dataset.student, s); return; }
      var pf = e.target.closest('[data-pf]'); if (pf) { if (pf.dataset.pf === 'cat') T.pc = pf.dataset.v; else if (pf.dataset.pf === 'att') T.pa = pf.dataset.v; else T.ps = pf.dataset.v; $$('[data-pf="' + pf.dataset.pf + '"]').forEach(function (b) { b.classList.toggle('on', b === pf); }); paintPending(); return; }
      var rp = e.target.closest('[data-rollprog]'); if (rp) { if (rp.dataset.goroll) T.view = 'roll'; T.program = rp.dataset.rollprog; viewTeacher(); return; }
      var tc = pickCat(e, 'tCat'); if (tc) { T.pcat = tc; T.program = ''; viewTeacher(); return; }
      if (e.target.closest('[data-downloads]')) { openDownloads(s.role === 'admin'); return; }
      if (e.target.closest('#tBulkGo')) { bulkScreen(s); return; }
      if (e.target.closest('#tBulkClear')) { TSel = {}; paintTeacher(); return; }
      var st = e.target.closest('[data-done]'); if (st) { setProgramStatus(st, s, st.dataset.prog, st.dataset.section, st.dataset.done, st.dataset.to); return; }
      var sc = pickSec(e, 'eSec'); if (sc != null) { T.gender = sc; paintTeacher(); }
    };
    view.oninput = view.onchange = function (e) {
      var t = e.target;
      if (t.dataset.f) { T[t.dataset.f] = t.value; paintTeacher(); return; }
      if (e.type === 'change' && t.dataset.pick) { if (t.checked) TSel[t.dataset.pick] = 1; else delete TSel[t.dataset.pick]; paintBulk(filterEntries(T).slice(0, 400)); return; }
      if (e.type === 'change' && t.id === 'tAll') {
        filterEntries(T).slice(0, 400).forEach(function (a) { if (t.checked) TSel[a.entry] = 1; else delete TSel[a.entry]; });
        paintTeacher(); return;
      }
      if (e.type === 'change' && t.dataset.entry) setScreening(t, s);
    };
    loadData(s).then(paintTeacher);
    every(function () { loadData(s).then(function () { if (!editingIn($('#tList'))) paintTeacher(); else updateBadges(); }); });
  }
  function entryToolbar(F) {
    return secSeg(F.gender, 'eSec') + '<div class="toolbar"><input class="in search" data-f="q" value="' + esc(F.q) + '" placeholder="Search name or chest no." type="search">' +
      '<select class="in" data-f="program">' + progOpts(F.program, 'All programs') + '</select>' +
      '<select class="in" data-f="group">' + opts(AB.GROUPS, F.group, 'All groups') + '</select>' +
      '<select class="in" data-f="cls">' + opts(AB.CLASSES, F.cls, 'All classes') + '</select>' +
      '<select class="in" data-f="status">' + opts(AB.SCREENING, F.status, 'All statuses') + '</select></div>';
  }
  function filterEntries(F) {
    var q = F.q.trim().toLowerCase();
    return (D.assignments || []).filter(function (a) {
      return (!F.cat || a.category === F.cat) && (!F.program || a.program === F.program) && (!F.group || a.group === F.group) && (!F.cls || a.cls === F.cls) &&
        (!F.gender || AB.sectionOf(a) === F.gender) && (!F.status || a.screening === F.status) &&
        (!q || String(a.chest).indexOf(q) === 0 || String(a.name || '').toLowerCase().indexOf(q) >= 0);
    }).sort(function (x, y) { return Number(x.chest) - Number(y.chest) || x.program.localeCompare(y.program); });
  }
  function paintTeacher() {
    if (!D || !$('#tList')) return;
    if (T.view === 'students') { paintStudents(); return; }
    if (T.view === 'roll') { paintRoll(); return; }
    if (T.view === 'pending') { paintPending(); return; }
    if (T.view === 'programs') {
      $('#tList').innerHTML = programStatusHtml(AB.programList(D.assignments || [], D.scores || null, D.programStatus || []), { gender: T.gender, program: T.program, cat: T.pcat }, true);
      return;
    }
    var all = filterEntries(Object.assign({}, T, { status: '' }));
    $('#tStats').innerHTML = AB.SCREENING.map(function (st, i) {
      var n = all.filter(function (a) { return a.screening === st; }).length;
      return '<button class="stat" style="border:0;text-align:left;cursor:pointer;' + (T.status === st ? 'outline:2px solid var(--green)' : '') + '" data-status="' + esc(st) + '"><b class="pill st-' + i + '" style="font-size:22px;background:none;padding:0">' + n + '</b><span>' + esc(st) + '</span></button>';
    }).join('');
    $$('#tStats [data-status]').forEach(function (b) { b.onclick = function () { T.status = T.status === b.dataset.status ? '' : b.dataset.status; paintTeacher(); }; });
    var list = filterEntries(T);
    if ($('#tCi')) $('#tCi').innerHTML = ciBar(list, T.ci, 't');
    list = list.filter(function (a) { return ciPass(a.chest, T.ci); });
    $('#tCount').textContent = list.length + ' entr' + (list.length === 1 ? 'y' : 'ies') + (T.status ? ' · ' + T.status : '');
    $('#tList').innerHTML = list.length ? list.slice(0, 400).map(function (a) {
      return '<div class="item' + (TSel[a.entry] ? ' picked' : '') + '"><input type="checkbox" data-pick="' + esc(a.entry) + '"' + (TSel[a.entry] ? ' checked' : '') +
        ' aria-label="Select entry ' + esc(a.entry) + '" style="width:22px;height:22px;accent-color:var(--green);flex:none;margin:0">' +
        '<span class="chest">' + esc(a.chest) + '</span><div class="who"><b>' + esc(a.name) + '</b><div class="meta"><span>' + esc(a.cls) + '</span><span>' + esc(shortGroup(a.group)) + '</span><span>' + esc(a.gender) + '</span><span>Entry ' + esc(a.entry) + '</span></div></div>' +
        '<div class="acts">' + ci(a.chest, a.checkin) + attPill(a) + '<span class="pill cat-' + esc(a.category) + '">' + esc(a.program) + '</span>' +
        '<select class="pill-sel st-' + stIdx(a.screening) + '" data-entry="' + esc(a.entry) + '" aria-label="Screening status for chest ' + esc(a.chest) + '">' + opts(AB.SCREENING, a.screening) + '</select></div></div>';
    }).join('') + (list.length > 400 ? '<div class="empty">Showing first 400 — use the filters to narrow down.</div>' : '') : '<div class="empty">No entries match these filters.</div>';
    paintBulk(list.slice(0, 400));
  }
  /** Bulk bar: shows how many are ticked; "Select all shown" reflects the visible list. */
  function paintBulk(shown) {
    var n = Object.keys(TSel).length, bar = $('#tBulk');
    if (!bar) return;
    bar.hidden = !n; $('#tBulkN').textContent = n;
    var all = $('#tAll');
    if (all && shown) { var k = shown.filter(function (a) { return TSel[a.entry]; }).length; all.checked = !!shown.length && k === shown.length; all.indeterminate = k > 0 && k < shown.length; }
    $$('#tList [data-pick]').forEach(function (c) { c.closest('.item').classList.toggle('picked', c.checked); });
  }
  function bulkScreen(s) {
    var ids = Object.keys(TSel), status = $('#tBulkSt').value, btn = $('#tBulkGo');
    if (!ids.length) return;
    if (!status) { toast('Choose a status to apply first.', true); $('#tBulkSt').focus(); return; }
    if (!confirm('Set ' + ids.length + ' entr' + (ids.length === 1 ? 'y' : 'ies') + ' to "' + status + '"?')) return;
    busy(btn, true, 'Saving…');
    api('screenMany', { token: s.token, entries: ids, status: status }).then(function (r) {
      busy(btn, false);
      if (!r.ok) { toast(r.error, true); if (r.auth) { setSession(s.role, null); route(); } return; }
      D.assignments.forEach(function (a) { if (TSel[a.entry]) { a.screening = status; a.screenedBy = s.name; } });
      TSel = {};
      toast(r.changed + ' entr' + (r.changed === 1 ? 'y' : 'ies') + ' set to ' + status);
      paintTeacher();
    });
  }
  /** Student status: one card per student; tap to open everything about them. */
  /** Teacher › Program: who is ready for each program (green) and who is not (orange). */
  /** Teacher › Pending: every program with children still to perform, program-wise, with chest numbers and names. */
  function paintPending() {
    var box = $('#tList'); if (!box) return;
    var q = (T.pq || '').toLowerCase().trim(), cat = T.pp ? '' : (T.pc == null ? 'Arts' : T.pc), ps = T.ps || '';
    var sessOf = function (a) { return AB.sectionOf(a) === 'Boys' ? 'Boys' : 'Girls'; };
    var pend = (D.assignments || []).filter(function (a) {
      if (entryDone(a)) return false;
      var c = AB.categoryOf(a.program) === 'Sports' ? 'Sports' : 'Arts';
      if (cat && c !== cat) return false;
      if (ps && sessOf(a) !== ps) return false;
      if (T.pp && a.program !== T.pp) return false;
      if (T.pa === 'in' && checkinOf(a.chest) !== AB.PRESENT) return false;
      if (T.pa === 'out' && checkinOf(a.chest) === AB.PRESENT) return false;
      return !q || String(a.chest) === q || String(a.name || '').toLowerCase().indexOf(q) >= 0 || a.program.toLowerCase().indexOf(q) >= 0;
    });
    var by = {}; pend.forEach(function (a) { (by[a.program] = by[a.program] || []).push(a); });
    var names = AB.allPrograms().filter(function (p) { return by[p]; });
    names = names.filter(function (p) { return AB.categoryOf(p) !== 'Sports'; }).concat(names.filter(function (p) { return AB.categoryOf(p) === 'Sports'; }));
    var total = pend.length, kids = {}; pend.forEach(function (a) { kids[a.chest] = 1; });
    var sub = function (a) { return AB.sectionOf(a) === 'Rawdha' ? 2 : a.gender === 'Boys' && sessOf(a) === 'Girls' ? 1 : 0; };
    var row = function (a) {
      var nr = notReady(a);
      return '<button type="button" data-student="' + esc(a.chest) + '" style="display:flex;gap:8px;align-items:center;width:100%;text-align:left;border:0;cursor:pointer;padding:6px 8px;margin:3px 0;border-radius:10px;' + (nr ? 'background:#FFF4E5' : 'background:#E6F4EA') + '">' +
        '<span class="chest" style="min-width:46px">' + esc(a.chest) + '</span><b class="grow">' + esc(a.name) + '</b>' +
        '<span class="small muted">' + esc(sub(a) === 2 ? 'Rawdha' : sub(a) === 1 ? 'Class 1 boy' : shortGroup(AB.compGroup(a))) + '</span>' +
        '<span class="small" style="color:' + (nr ? '#8A4B00' : '#1E7B3A') + ';font-weight:700">' + (nr ? esc(nr) : '🎯 Ready') + '</span></button>';
    };
    box.innerHTML = '<div class="small" style="margin-bottom:10px"><b>' + names.length + '</b> programs pending · <b>' + total + '</b> entries · <b>' + Object.keys(kids).length + '</b> children</div>' +
      (names.length ? names.map(function (p) {
        var l = by[p];
        var cols = ['Boys', 'Girls'].map(function (sec) {
          var x = l.filter(function (a) { return sessOf(a) === sec; }).sort(function (a, b) { return sub(a) - sub(b) || (notReady(a) ? 1 : 0) - (notReady(b) ? 1 : 0) || Number(a.chest) - Number(b.chest); });
          return x.length ? '<div style="flex:1;min-width:260px;padding:8px 10px;border-radius:12px;background:' + (sec === 'Boys' ? '#EEF5FF' : '#FFF0F6') + '"><div class="small" style="font-weight:800;margin-bottom:4px">' + (sec === 'Boys' ? '👦 Boys session' : '👧 Girls session') + ' — ' + x.length + '</div>' + x.map(row).join('') + '</div>' : '';
        }).join('');
        return '<div class="card" style="padding:12px 14px;margin-bottom:12px;break-inside:avoid"><div class="row" style="margin-bottom:6px"><b class="grow" style="font-size:16px">' + esc(p) + ' ' + catPill(AB.categoryOf(p)) + '</b><span class="pill" style="background:#FFF1D6;color:#8A5A00;font-weight:700">' + l.length + ' pending</span>' +
          '<button class="btn sm ghost noprint" data-rollprog="' + esc(p) + '" data-goroll="1">Open ›</button></div><div class="row" style="gap:10px;align-items:flex-start;flex-wrap:wrap">' + cols + '</div></div>';
      }).join('') : '<div class="empty">🎉 Nothing pending' + (q ? ' for this search' : '') + '.</div>');
  }
  function paintRoll() {
    var en = (D.assignments || []).filter(function (a) {
      return (!T.gender || AB.sectionOf(a) === T.gender) && (!T.group || a.group === T.group);
    });
    if (!T.program) {
      var by = {}, openP = {};
      $$('#tList details[open]').forEach(function (d) { openP[d.dataset.pend] = 1; });
      en.forEach(function (a) { (by[a.program] = by[a.program] || []).push(a); });
      var names = AB.allPrograms().filter(function (p) { return by[p]; });
      var stat = function (p) {
        var list = by[p], dn = list.filter(entryDone).length;
        if (dn === list.length) return 'Completed';
        var going = dn > 0 || list.some(function (a) { var st = statusOf(p, AB.sectionOf(a), AB.compGroup(a)); return st && (st.status === 'Happening' || st.status === 'Completed'); });
        return going ? 'Happening' : 'Not started';
      };
      var STC = { 'Completed': 'background:#DFF3E4;color:#1E7B3A', 'Happening': 'background:#FFF1D6;color:#8A5A00', 'Not started': 'background:#EEF0F2;color:#444' };
      var chip = function (a) {
        var nr = notReady(a);
        return '<button type="button" data-student="' + esc(a.chest) + '" title="' + esc(nr || 'Ready') + '" style="border:0;cursor:pointer;margin:3px;padding:4px 9px;border-radius:999px;font-size:12.5px;' +
          (nr ? 'background:#FFF4E5;color:#8A4B00' : 'background:#E6F4EA;color:#1E7B3A') + '"><b>' + esc(a.chest) + '</b> ' + esc(a.name) + (nr ? '' : ' 🎯') + '</button>';
      };
      var card = function (p) {
        var list = by[p], done = list.filter(entryDone), pend = list.filter(function (a) { return !entryDone(a); }), st = stat(p), pct = Math.round(done.length * 100 / list.length);
        // Two sessions: Boys, and Girls (girls + Class 1 boys + Rawdha 1 & 2 boys and girls), each listed separately.
        var sessOf = function (a) { return AB.sectionOf(a) === 'Boys' ? 'Boys' : 'Girls'; };
        var SESS = ['Boys', 'Girls'];
        var sub = function (a) { return AB.sectionOf(a) === 'Rawdha' ? 2 : a.gender === 'Boys' ? 1 : 0; };
        var secs = SESS.map(function (sec) {
          var l = pend.filter(function (a) { return sessOf(a) === sec; }).sort(function (x, y) { return sub(x) - sub(y) || (notReady(x) ? 1 : 0) - (notReady(y) ? 1 : 0) || Number(x.chest) - Number(y.chest); });
          if (!l.length) return '';
          var parts = sec === 'Boys' ? [['', l]] : [['Girls', l.filter(function (a) { return sub(a) === 0; })], ['Class 1 boys', l.filter(function (a) { return sub(a) === 1; })], ['Rawdha 1 & 2', l.filter(function (a) { return sub(a) === 2; })]];
          return '<div style="margin-top:10px;padding:8px 10px;border-radius:12px;background:' + (sec === 'Boys' ? '#EEF5FF' : '#FFF0F6') + '"><div class="small" style="font-weight:800;margin-bottom:2px">' +
            (sec === 'Boys' ? '👦 Boys session' : '👧 Girls session') + ' — ' + l.length + ' pending</div>' +
            parts.filter(function (x) { return x[1].length; }).map(function (x) { return (x[0] ? '<div class="small muted" style="margin:4px 0 0 3px">' + x[0] + ' (' + x[1].length + ')</div>' : '') + x[1].map(chip).join(''); }).join('') + '</div>';
        }).join('');
        var cnt = function (sec) { return pend.filter(function (a) { return sessOf(a) === sec; }).length; };
        var summ = SESS.filter(cnt).map(function (sec) { return sec + ' ' + cnt(sec); }).join(' · ');
        return '<div class="card" style="padding:14px 16px;margin-bottom:10px' + (st === 'Completed' ? ';opacity:.7' : '') + '">' +
          '<div class="row" style="gap:10px;align-items:flex-start"><div class="grow"><b style="font-size:16px">' + esc(p) + '</b>' +
          '<div style="margin-top:4px"><span class="pill" style="font-weight:700;' + STC[st] + '">' + (st === 'Completed' ? '✓ ' : st === 'Happening' ? '▶ ' : '') + st + '</span></div></div>' +
          '<button class="btn sm ghost" data-rollprog="' + esc(p) + '">Open ›</button></div>' +
          '<div style="margin:10px 0 4px;height:8px;border-radius:6px;background:#EEF0F2;overflow:hidden"><div style="height:100%;width:' + pct + '%;background:var(--ok)"></div></div>' +
          '<div class="small"><b style="color:var(--ok)">✓ ' + done.length + ' completed</b> · <b style="color:#B35C00">' + pend.length + ' pending</b> · ' + list.length + ' total</div>' +
          (pend.length ? '<details data-pend="' + esc(p) + '" style="margin-top:6px"' + (openP[p] ? ' open' : '') + '><summary class="small" style="cursor:pointer;font-weight:700">Show pending students (' + summ + ')</summary>' + secs +
            '<div class="small muted" style="margin-top:6px">🎯 green = checked in &amp; ready · orange = not ready yet</div></details>' : '') + '</div>';
      };
      var block = function (title, list) {
        if (!list.length) return '';
        var order = { 'Happening': 0, 'Not started': 1, 'Completed': 2 };
        list = list.slice().sort(function (x, y) { return order[stat(x)] - order[stat(y)]; });
        return '<h3 style="margin:14px 0 8px">' + title + '</h3>' + list.map(card).join('');
      };
      $('#tList').innerHTML = names.length ? block('🎨 Arts', names.filter(function (p) { return AB.categoryOf(p) !== 'Sports'; })) + block('⚽ Sports', names.filter(function (p) { return AB.categoryOf(p) === 'Sports'; })) : '<div class="empty">No entries.</div>';
      return;
    }
    en = en.filter(function (a) { return a.program === T.program; }).sort(function (x, y) {
      return (entryDone(x) ? 1 : 0) - (entryDone(y) ? 1 : 0) || AB.SECTIONS.indexOf(AB.sectionOf(x)) - AB.SECTIONS.indexOf(AB.sectionOf(y)) || AB.ALL_GROUPS.indexOf(AB.compGroup(x)) - AB.ALL_GROUPS.indexOf(AB.compGroup(y)) || Number(x.chest) - Number(y.chest);
    });
    var ready = en.filter(function (a) { return !notReady(a); }), rest = en.filter(function (a) { return notReady(a); });
    var card = function (a, orange) {
      return '<button type="button" class="item" data-student="' + esc(a.chest) + '" style="width:100%;text-align:left;cursor:pointer;border:0;' + (orange ? ORANGE : 'border-left:5px solid var(--ok)') + '">' +
        '<span class="chest">' + esc(a.chest) + '</span><div class="who"><b>' + esc(a.name) + '</b><div class="meta"><span>' + esc(AB.sectionOf(a)) + '</span><span>' + esc(a.cls) + '</span><span>' + esc(shortGroup(AB.compGroup(a))) + '</span></div></div>' +
        '<div class="acts">' + ci(a.chest, a.checkin) + (orange ? '<span class="pill" style="background:#FFE0B2;color:#8A4B00">' + esc(notReady(a)) + '</span>' : '<span class="pill st-3">🎯 Ready</span>') + (entryDone(a) ? '<span class="pill st-3">✓ Completed</span>' : '') + '</div></button>';
    };
    $('#tList').innerHTML = '<h3 style="margin:4px 0 10px">' + esc(T.program) + ' <button class="btn sm ghost" data-rollprog="">← All programs</button></h3>' +
      '<div style="margin:0 0 8px"><b style="color:var(--ok)">✓ Ready — ' + ready.length + '</b></div><div class="list">' + (ready.length ? ready.map(function (a) { return card(a, false); }).join('') : '<div class="empty">Nobody checked in and confirmed yet.</div>') + '</div>' +
      (rest.length ? notReadyHead(rest.length, 't') + '<div class="list">' + rest.map(function (a) { return card(a, true); }).join('') + '</div>' : '');
  }
  function paintStudents() {
    var q = T.q.trim().toLowerCase(), qd = q.replace(/\D/g, '');
    var list = (D.registrations || []).filter(function (r) {
      if (T.gender && AB.sectionOf(r) !== T.gender) return false;
      if (!q) return true;
      return String(r.chest).indexOf(q) === 0 || String(r.name).toLowerCase().indexOf(q) >= 0 || (qd.length >= 3 && String(r.phone).indexOf(qd) >= 0);
    }).sort(function (a, b) { return Number(a.chest) - Number(b.chest); });
    if ($('#tCi')) $('#tCi').innerHTML = ciBar(list, T.ci, 't');
    list = list.filter(function (r) { return ciPass(r.chest, T.ci); });
    $('#tCount').textContent = list.length + ' student' + (list.length === 1 ? '' : 's') + ' — tap a student to see everything';
    $('#tList').innerHTML = list.length ? list.slice(0, 200).map(function (r) {
      var en = (D.assignments || []).filter(function (a) { return String(a.chest) === String(r.chest); });
      var sel = en.filter(function (a) { return a.screening === 'Selected for Program'; }).length, dn = en.filter(entryDone).length;
      return '<button class="item" data-student="' + esc(r.chest) + '" style="border:0;width:100%;text-align:left;cursor:pointer">' +
        '<span class="chest">' + esc(r.chest) + '</span><div class="who"><b>' + esc(r.name) + '</b><div class="meta"><span>' + esc(r.gender) + '</span><span>' + esc(r.cls) +
        '</span><span>' + esc(shortGroup(r.group)) + '</span><span>' + en.length + ' item' + (en.length === 1 ? '' : 's') + ' · ' + sel + ' selected</span><span style="color:' + (dn && dn === en.length ? 'var(--ok)' : 'inherit') + '">' + dn + ' completed · ' + (en.length - dn) + ' pending</span></div></div>' +
        '<div class="acts">' + progPill(r.chest) + ci(r.chest, r.checkin) + '<span class="pill">View / Edit ›</span></div></button>';
    }).join('') : '<div class="empty">No student found.</div>';
  }
  /** Badge: programs completed out of total, and how many are pending. */
  function progPill(chest) {
    var en = (D.assignments || []).filter(function (a) { return String(a.chest) === String(chest); });
    if (!en.length) return '';
    var dn = en.filter(entryDone).length, pend = en.length - dn, all = dn === en.length;
    return '<span class="pill" style="white-space:nowrap;font-weight:700;' + (all ? 'background:#DFF3E4;color:#1E7B3A' : dn ? 'background:#FFF1D6;color:#8A5A00' : 'background:#EEF0F2;color:#444') + '">' +
      (all ? '✓ All ' + en.length + ' done' : '✓ ' + dn + '/' + en.length + ' done · ' + pend + ' pending') + '</span>';
  }
  function openStudent(chest, s, tab) {
    var r = (D.registrations || []).filter(function (x) { return String(x.chest) === String(chest); })[0];
    if (!r) return;
    var isSp = function (a) { return AB.categoryOf(a.program) === 'Sports'; };
    var en = (D.assignments || []).filter(function (a) { return String(a.chest) === String(chest); });
    en = en.filter(function (a) { return !isSp(a); }).concat(en.filter(isSp)); // Arts first
    var nArts = en.filter(function (a) { return !isSp(a); }).length, nSp = en.length - nArts;
    tab = tab || (nArts || !nSp ? 'Arts' : 'Sports');
    var results = D.scores ? AB.computeResults(D.assignments, D.scores) : [];
    var hhmm = function (t) { return t ? esc(String(t).slice(5, 16)) : '—'; };
    var row = function (k, v) { return '<dt>' + k + '</dt><dd>' + v + '</dd>'; };
    var items = en.map(function (a) {
      var res = '';
      if (D.scores) {
        var b = results.filter(function (x) { return x.program === a.program && x.gender === AB.sectionOf(a) && x.group === AB.compGroup(a); })[0];
        var e = b && b.entries.filter(function (x) { return String(x.chest) === String(chest); })[0];
        res = e ? '<span class="pill st-0">Score ' + e.avg + ' · Rank ' + e.rank + '</span>' : '<span class="pill">Not scored</span>';
      }
      var cat = isSp(a) ? 'Sports' : 'Arts';
      return '<div class="place" data-cat="' + cat + '" style="border-top:1px solid var(--line);border-radius:0;padding:10px 2px;flex-wrap:wrap;gap:8px' + (cat === tab ? '' : ';display:none') + '">' +
        '<div class="nm" style="min-width:160px"><b>' + esc(a.program) + '</b><span>Entry ' + esc(a.entry) + ' · ' + esc(a.category) + '</span></div>' +
        (s.role === 'admin' || s.role === 'teacher' ? entryDoneBtn(a) : '<span class="pill ' + (entryDone(a) ? 'st-3' : 'st-1') + '">' + (entryDone(a) ? '✓ Completed' : 'Pending') + '</span>') + res +
        '<select class="pill-sel st-' + stIdx(a.screening) + '" data-entry="' + esc(a.entry) + '" aria-label="Screening status for ' + esc(a.program) + '">' + opts(AB.SCREENING, a.screening) + '</select></div>';
    }).join('');
    var m = document.createElement('div'); m.className = 'modal';
    m.innerHTML = '<div class="card" style="max-width:620px">' +
      '<div class="row" style="margin-bottom:12px"><span class="chest lg">' + esc(r.chest) + '</span><div class="grow"><h3>' + esc(r.name) + '</h3>' +
      '<div class="small muted">' + esc(r.gender) + ' · ' + esc(r.cls) + ' · ' + esc(r.group) + '</div></div>' + ci(r.chest, r.checkin) +
      '<button type="button" class="btn sm ghost" data-close>Close</button></div>' +
      '<div class="review"><dl>' +
      row('Parent phone', esc(r.phone)) + row('Registered', hhmm(r.ts)) +
      row('Check-in', r.checkinAt ? hhmm(r.checkinAt) + ' by ' + esc(r.checkinBy) : '—') +
      row('Check-out', r.checkoutAt ? hhmm(r.checkoutAt) + ' by ' + esc(r.checkoutBy) : '—') +
      row('People with them', esc(Number(r.guests) || 0)) +
      '</dl></div>' +
      '<h3 style="margin:16px 0 8px">Items (' + en.length + ')</h3>' +
      '<div class="seg" id="sCat" style="margin-bottom:6px"><button type="button" data-cat-tab="Arts" class="' + (tab === 'Arts' ? 'on' : '') + '">🎨 Arts (' + nArts + ')</button><button type="button" data-cat-tab="Sports" class="' + (tab === 'Sports' ? 'on' : '') + '">⚽ Sports (' + nSp + ')</button></div>' +
      '<div>' + (items || '<p class="muted small">No items.</p>') + '<p class="muted small" id="sNone" style="margin:8px 2px;' + ((tab === 'Arts' ? nArts : nSp) ? 'display:none' : '') + '">No ' + tab.toLowerCase() + ' items.</p></div>' +
      '<h3 style="margin:16px 0 6px">Notes</h3>' + (r.notes ? '<div class="notes" style="background:var(--gold-l);border-radius:10px;padding:10px 12px;white-space:pre-line;font-size:13px">' + esc(r.notes) + '</div>' : '<p class="muted small" style="margin:0">No notes.</p>') +
      (s.role === 'admin' || s.role === 'teacher' ? '<div class="row" style="justify-content:flex-end;margin-top:16px"><button class="btn ghost" data-editstudent="' + esc(r.chest) + '">Edit details</button></div>' : '') +
      '</div>';
    document.body.appendChild(m);
    m.onclick = function (e) {
      if (e.target === m || e.target.closest('[data-close]')) { m.remove(); return; }
      var ed = e.target.closest('[data-editstudent]'); if (ed) { m.remove(); editReg(ed.dataset.editstudent, s); return; }
      var ct = e.target.closest('[data-cat-tab]');
      if (ct) {
        tab = ct.dataset.catTab;
        $$('[data-cat-tab]', m).forEach(function (b) { b.classList.toggle('on', b === ct); });
        $$('[data-cat]', m).forEach(function (d) { d.style.display = d.dataset.cat === tab ? '' : 'none'; });
        var none = $('#sNone', m); none.textContent = 'No ' + tab.toLowerCase() + ' items.'; none.style.display = (tab === 'Arts' ? nArts : nSp) ? 'none' : '';
        return;
      }
      var md = e.target.closest('[data-markdone]');
      if (md) markDone(md, s, function () { m.remove(); openStudent(chest, s, tab); if (current() === 'teacher') paintTeacher(); });
    };
    m.onchange = function (e) { if (e.target.dataset.entry) setScreening(e.target, s); };
  }
  // ===================== DOWNLOADS (PDF with logos + Excel/CSV) =====================
  var REPORTS = [
    ['students', 'Student list', 'Every student with class, group, phone, items and check-in'],
    ['programwise', 'Program-wise registrations', 'Pick one program or all: every registered student with check-in, screening and program status'],
    ['screening', 'Screening list (Arts)', 'All statuses, or only Confirmed Reg / Screening Pending / Need Practice / Selected for Program'],
    ['programs', 'Program sheets', 'Every Arts & Sports program, participants by section and age group'],
    ['completed', 'Completed students', 'Pick one program or all: every child marked completed, who marked it and when'],
    ['attendance', 'Attendance', 'Present / not present / checked out, times, people with them, notes'],
    ['classwise', 'Class-wise list', 'Students grouped by Madrasa class'],
    ['status', 'Program status & time', 'Not started / happening / completed, notes, and time (entries × minutes)'],
    ['results', 'Results', 'Scores, averages and ranks (Admin only)']
  ];
  function ciTxt(st) { return st === AB.PRESENT ? 'Present' : st === AB.CHECKED_OUT ? 'Checked out' : 'Not present'; }
  function hm(t) { return t ? String(t).slice(5, 16) : ''; }
  /** Builds a report as { title, sections:[{ h, cols, rows, remarks }] }. sec = Boys/Girls/Rawdha filter. */
  function buildReport(kind, sec, prog) {
    var regs = (D.registrations || []).filter(function (r) { return !sec || AB.sectionOf(r) === sec; })
      .sort(function (a, b) { return Number(a.chest) - Number(b.chest); });
    var ens = (D.assignments || []).filter(function (a) { return !sec || AB.sectionOf(a) === sec; });
    var items = function (r) { return AB.splitItems(r.sports).concat(AB.splitItems(r.arts)).join(', '); };
    var out = { title: '', sections: [] };
    if (kind === 'students') {
      out.title = 'Student list';
      out.sections.push({ h: regs.length + ' students', remarks: true, cols: ['#', 'Chest', 'Name', 'Gender', 'Class', 'Group', 'Parent phone', 'Items', 'Check-in'],
        rows: regs.map(function (r, i) { return [i + 1, r.chest, r.name, r.gender, r.cls, shortGroup(r.group), r.phone, items(r), ciTxt(r.checkin)]; }) });
    } else if (kind === 'screening' || kind === 'programs') {
      out.title = kind === 'screening' ? 'Screening list (Arts)' + (prog ? ' - ' + prog : '') : 'Program sheets';
      var list = kind === 'screening' ? ens.filter(function (a) { return a.category === 'Arts'; }) : ens;
      if (kind === 'screening') {
        out.sections.push({ h: 'Summary', cols: AB.SCREENING.concat(['Total']),
          rows: [AB.SCREENING.map(function (st) { return list.filter(function (a) { return a.screening === st; }).length; }).concat([list.length])] });
        if (prog) list = list.filter(function (a) { return a.screening === prog; });
      }
      var buckets = {};
      list.forEach(function (a) { var k = a.program + '|' + AB.sectionOf(a) + '|' + AB.compGroup(a); (buckets[k] = buckets[k] || []).push(a); });
      Object.keys(buckets).sort(function (x, y) {
        var X = x.split('|'), Y = y.split('|');
        return AB.allPrograms().indexOf(X[0]) - AB.allPrograms().indexOf(Y[0]) || AB.SECTIONS.indexOf(X[1]) - AB.SECTIONS.indexOf(Y[1]) || AB.ALL_GROUPS.indexOf(X[2]) - AB.ALL_GROUPS.indexOf(Y[2]);
      }).forEach(function (k) {
        var p = k.split('|'), en = buckets[k].sort(function (a, b) { return Number(a.chest) - Number(b.chest); });
        out.sections.push({ h: p[0] + ' · ' + p[1] + (p[1] === 'Rawdha' ? '' : ' · ' + shortGroup(p[2])) + ' (' + en.length + ')', remarks: true,
          cols: kind === 'screening' ? ['#', 'Chest', 'Name', 'Class', 'Check-in', 'Screening'] : ['#', 'Chest', 'Name', 'Class', 'Check-in', 'Score'],
          rows: en.map(function (a, i) { return kind === 'screening' ? [i + 1, a.chest, a.name, a.cls, ciTxt(a.checkin), a.screening] : [i + 1, a.chest, a.name, a.cls, ciTxt(a.checkin), '']; }) });
      });
    } else if (kind === 'programwise') {
      var catF = prog === '*Arts' ? 'Arts' : prog === '*Sports' ? 'Sports' : '';
      out.title = catF ? 'All ' + catF + ' - registrations' : prog ? prog + ' - registrations' : 'Program-wise registrations';
      var pst = {};
      AB.programList(D.assignments || [], D.scores || null, D.programStatus || []).forEach(function (x) { pst[x.program + '|' + x.section + '|' + x.group] = x.status; });
      var byP = {};
      ens.filter(function (a) { return !prog || (catF ? a.category === catF : a.program === prog); }).forEach(function (a) { (byP[a.program] = byP[a.program] || []).push(a); });
      AB.allPrograms().forEach(function (pn) {
        var en = byP[pn]; if (!en) return;
        en.sort(function (a, b) { return AB.SECTIONS.indexOf(AB.sectionOf(a)) - AB.SECTIONS.indexOf(AB.sectionOf(b)) || AB.ALL_GROUPS.indexOf(AB.compGroup(a)) - AB.ALL_GROUPS.indexOf(AB.compGroup(b)) || Number(a.chest) - Number(b.chest); });
        var arts = en[0].category === 'Arts';
        var done = en.filter(function (a) { return pst[pn + '|' + AB.sectionOf(a) + '|' + AB.compGroup(a)] === 'Completed'; }).length;
        out.sections.push({ h: pn + ' · ' + en[0].category + ' (' + en.length + ' registered · ~' + fmtMin(en.length * AB.minutesFor(pn)) + (done ? ', ' + (done === en.length ? 'completed' : done + ' completed') : '') + ')', remarks: true,
          cols: ['#', 'Chest', 'Name', 'Section', 'Class', 'Group', 'Check-in'].concat(arts ? ['Screening'] : []).concat(['Program status']),
          rows: en.map(function (a, i) {
            var sc = AB.sectionOf(a);
            return [i + 1, a.chest, a.name, sc, a.cls, sc === 'Rawdha' ? '' : shortGroup(a.group), ciTxt(a.checkin)].concat(arts ? [a.screening || ''] : []).concat([pst[pn + '|' + sc + '|' + AB.compGroup(a)] || 'Not started']);
          }) });
      });
    } else if (kind === 'completed') {
      var catC = prog === '*Arts' ? 'Arts' : prog === '*Sports' ? 'Sports' : '';
      out.title = 'Completed students' + (catC ? ' - All ' + catC : prog ? ' - ' + prog : '');
      var pick = ens.filter(function (a) { return !prog || (catC ? a.category === catC : a.program === prog); });
      var fin = pick.filter(entryDone);
      out.sections.push({ h: 'Summary', cols: ['Entries', 'Completed', 'Pending', 'Children completed'],
        rows: [[pick.length, fin.length, pick.length - fin.length, Object.keys(fin.reduce(function (o, a) { o[a.chest] = 1; return o; }, {})).length]] });
      var byC = {};
      fin.forEach(function (a) { (byC[a.program] = byC[a.program] || []).push(a); });
      AB.allPrograms().forEach(function (pn) {
        var en = byC[pn]; if (!en) return;
        en.sort(function (a, b) { return AB.SECTIONS.indexOf(AB.sectionOf(a)) - AB.SECTIONS.indexOf(AB.sectionOf(b)) || AB.ALL_GROUPS.indexOf(AB.compGroup(a)) - AB.ALL_GROUPS.indexOf(AB.compGroup(b)) || Number(a.chest) - Number(b.chest); });
        var of = pick.filter(function (a) { return a.program === pn; }).length;
        out.sections.push({ h: pn + ' · ' + en[0].category + ' (' + en.length + ' of ' + of + ' completed)', remarks: true,
          cols: ['#', 'Chest', 'Name', 'Section', 'Class', 'Group', 'Marked by', 'Time'],
          rows: en.map(function (a, i) {
            var sc = AB.sectionOf(a), own = a.done === 'Completed';
            return [i + 1, a.chest, a.name, sc, a.cls, sc === 'Rawdha' ? '' : shortGroup(a.group), own ? (a.doneBy || '') : 'Whole program completed', own ? hm(a.doneAt) : ''];
          }) });
      });
    } else if (kind === 'attendance') {
      out.title = 'Attendance';
      var pres = regs.filter(function (r) { return r.checkin === AB.PRESENT; }), gone = regs.filter(function (r) { return r.checkin === AB.CHECKED_OUT; });
      var notIn = regs.filter(function (r) { return r.checkin !== AB.PRESENT && r.checkin !== AB.CHECKED_OUT; });
      var guests = pres.reduce(function (n, r) { return n + (Number(r.guests) || 0); }, 0);
      var walks = D.walkIns || [], walkNow = walkCount(walks);
      out.sections.push({ h: 'Summary', cols: ['Registered', 'Checked in now', 'People with them', 'Not registered here now', 'Headcount now', 'Not present', 'Checked out'],
        rows: [[regs.length, pres.length, guests, walkNow, pres.length + guests + walkNow, notIn.length, gone.length]] });
      out.sections.push({ h: 'Not registered people (' + walkNow + ' here now, ' + walks.reduce(function (n, w) { return n + (Number(w.count) || 0); }, 0) + ' in total)',
        cols: ['#', 'People', 'Note', 'Arrived', 'Added by', 'Left', 'Marked by'],
        rows: walks.map(function (w, i) { return [i + 1, w.count, w.note || '', hm(w.inAt), w.inBy || '', hm(w.outAt), w.outBy || '']; }) });
      var att = function (r, i) { return [i + 1, r.chest, r.name, r.gender, r.cls, r.phone, Number(r.guests) || 0, hm(r.checkinAt), r.checkinBy || '', hm(r.checkoutAt), r.checkoutBy || '', String(r.notes || '').replace(/\n/g, ' | ')]; };
      var ac = ['#', 'Chest', 'Name', 'Gender', 'Class', 'Phone', 'With them', 'In', 'By', 'Out', 'By', 'Notes'];
      out.sections.push({ h: 'Checked in now (' + pres.length + ')', cols: ac, rows: pres.map(att) });
      out.sections.push({ h: 'Not present (' + notIn.length + ')', cols: ac, rows: notIn.map(att), remarks: true });
      out.sections.push({ h: 'Checked out (' + gone.length + ')', cols: ac, rows: gone.map(att) });
    } else if (kind === 'classwise') {
      out.title = 'Class-wise list';
      AB.CLASSES.forEach(function (c) {
        var rs = regs.filter(function (r) { return r.cls === c; }); if (!rs.length) return;
        out.sections.push({ h: c + ' (' + rs.length + ')', remarks: true, cols: ['#', 'Chest', 'Name', 'Gender', 'Group', 'Parent phone', 'Items', 'Check-in'],
          rows: rs.map(function (r, i) { return [i + 1, r.chest, r.name, r.gender, shortGroup(r.group), r.phone, items(r), ciTxt(r.checkin)]; }) });
      });
    } else if (kind === 'status') {
      out.title = 'Program status';
      var pl = AB.programList(D.assignments || [], D.scores || null, D.programStatus || []).filter(function (p) { return !sec || p.section === sec; });
      var tot = pl.reduce(function (n, p) { return n + p.totalMin; }, 0), togo = pl.filter(function (p) { return p.status !== 'Completed'; }).reduce(function (n, p) { return n + p.totalMin; }, 0);
      out.sections.push({ h: 'Summary', cols: ['Programs', 'Not started', 'Happening', 'Completed', 'Total time', 'Still to go'],
        rows: [[pl.length, pl.filter(function (p) { return p.status === 'Not started'; }).length, pl.filter(function (p) { return p.status === 'Happening'; }).length, pl.filter(function (p) { return p.status === 'Completed'; }).length, fmtMin(tot), fmtMin(togo)]] });
      ['Happening', 'Not started', 'Completed'].forEach(function (st) {
        var rs = pl.filter(function (p) { return p.status === st; });
        out.sections.push({ h: (st === 'Happening' ? 'Happening now' : st) + ' (' + rs.length + ' · ' + fmtMin(rs.reduce(function (n, p) { return n + p.totalMin; }, 0)) + ')',
          cols: ['#', 'Program', 'Category', 'Section', 'Group', 'Entries', 'Min each', 'Total time'].concat(D.scores ? ['Scored'] : []).concat(['Note', 'Updated by', 'Time']),
          rows: rs.map(function (p, i) { return [i + 1, p.program, p.category, p.section, p.section === 'Rawdha' ? '' : shortGroup(p.group), p.entries, p.minutes, fmtMin(p.totalMin)].concat(D.scores ? [p.scored] : []).concat([p.note || '', p.by || '', hm(p.ts)]); }) });
      });
    } else if (kind === 'results') {
      out.title = 'Results';
      AB.computeResults(D.assignments || [], D.scores || []).filter(function (b) { return !sec || b.gender === sec; }).forEach(function (b) {
        out.sections.push({ h: b.program + ' · ' + b.gender + (b.gender === 'Rawdha' ? '' : ' · ' + shortGroup(b.group)), cols: ['Rank', 'Chest', 'Name', 'Class', 'Average', 'Total', 'Judges'],
          rows: b.entries.map(function (e) { return [e.rank, e.chest, e.name, e.cls, e.avg, e.total, e.judges]; }) });
      });
    }
    return out;
  }
  function openDownloads(isAdmin) {
    if (!D) return;
    var sec = (current() === 'admin' ? A.F.gender : T.gender) || '';
    var m = document.createElement('div'); m.className = 'modal';
    m.innerHTML = '<div class="card" style="max-width:560px"><div class="row" style="margin-bottom:6px"><h3 class="grow">⬇ Downloads</h3><button type="button" class="btn sm ghost" data-close>Close</button></div>' +
      '<p class="small muted" style="margin:0 0 10px">PDF has the logos and a Remarks column to write in. Excel opens in Excel / Google Sheets.' + (sec ? ' Showing <b>' + esc(sec) + '</b> only (from the Show buttons).' : '') + '</p>' +
      REPORTS.filter(function (r) { return r[0] !== 'results' || (isAdmin && D.scores); }).map(function (r) {
        var has = function (pn, cat) { return (D.assignments || []).some(function (a) { return a.program === pn && a.category === cat && (!sec || AB.sectionOf(a) === sec); }); };
        var grp = function (cat) {
          var ps = AB.allPrograms().filter(function (pn) { return has(pn, cat); });
          return ps.length ? '<optgroup label="' + cat + ' — one program">' + ps.map(function (pn) { return '<option value="' + esc(pn) + '">' + esc(pn) + '</option>'; }).join('') + '</optgroup>' : '';
        };
        var pick = r[0] === 'screening' ? '<select id="dlScr" style="flex-basis:100%;margin:2px 0 4px"><option value="">All screening statuses</option>' +
            AB.SCREENING.map(function (st) {
              var n = (D.assignments || []).filter(function (a) { return a.category === 'Arts' && a.screening === st && (!sec || AB.sectionOf(a) === sec); }).length;
              return '<option value="' + esc(st) + '">' + esc(st) + ' only (' + n + ')</option>'; }).join('') + '</select>'
          : r[0] !== 'programwise' && r[0] !== 'completed' ? '' : '<select id="dlProg-' + r[0] + '" style="flex-basis:100%;margin:2px 0 4px"><option value="">All programs (Arts + Sports)</option>' +
          '<option value="*Arts">All Arts</option><option value="*Sports">All Sports</option>' + grp('Arts') + grp('Sports') + '</select>';
        return '<div class="place" style="border-top:1px solid var(--line);border-radius:0;padding:10px 2px;gap:8px;flex-wrap:wrap"><div class="nm" style="min-width:180px"><b>' + r[1] + '</b><span>' + r[2] + '</span></div>' + pick +
          '<button class="btn sm" data-rep="' + r[0] + '" data-fmt="pdf">PDF</button><button class="btn sm ghost" data-rep="' + r[0] + '" data-fmt="csv">Excel</button></div>';
      }).join('') + '</div>';
    document.body.appendChild(m);
    m.onclick = function (e) {
      if (e.target === m || e.target.closest('[data-close]')) { m.remove(); return; }
      var b = e.target.closest('[data-rep]'); if (!b) return;
      var opt = b.dataset.rep === 'programwise' || b.dataset.rep === 'completed' ? ($('#dlProg-' + b.dataset.rep, m) || {}).value || '' : b.dataset.rep === 'screening' ? ($('#dlScr', m) || {}).value || '' : '';
      var rep = buildReport(b.dataset.rep, sec, opt);
      if (!rep.sections.some(function (x) { return x.rows.length && x.h !== 'Summary'; })) { toast('Nothing to download yet.', true); return; }
      if (b.dataset.fmt === 'csv') downloadCSV(rep, sec); else { m.remove(); printReport(rep, sec); }
    };
  }
  function fileName(rep, sec, ext) { return 'AlBahja-' + rep.title.replace(/[^A-Za-z0-9]+/g, '-').replace(/-$/, '') + (sec ? '-' + sec : '') + '-' + new Date().toISOString().slice(0, 10) + '.' + ext; }
  function downloadCSV(rep, sec) {
    var q = function (v) { v = String(v == null ? '' : v); return /[",\n\r]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; };
    var lines = ['Al Bahja Madrasa Meet 26 - ' + rep.title + (sec ? ' - ' + sec : ''), ''];
    rep.sections.forEach(function (x) {
      lines.push(q(x.h)); lines.push(x.cols.concat(x.remarks ? ['Remarks'] : []).map(q).join(','));
      x.rows.forEach(function (r) { lines.push(r.concat(x.remarks ? [''] : []).map(q).join(',')); });
      lines.push('');
    });
    var blob = new Blob(['﻿' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' });
    var a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = fileName(rep, sec, 'csv');
    document.body.appendChild(a); a.click(); a.remove(); setTimeout(function () { URL.revokeObjectURL(a.href); }, 1500);
    toast('Downloaded ' + rep.title + ' (Excel)');
  }
  function printReport(rep, sec) {
    var who = (sessFor(current() === 'admin' ? 'admin' : 'teacher') || {}).name || '', now = new Date();
    var body = rep.sections.map(function (x) {
      return '<h2>' + esc(x.h) + '</h2>' + (x.rows.length ? '<table><tr>' + x.cols.concat(x.remarks ? ['Remarks'] : []).map(function (c) { return '<th>' + esc(c) + '</th>'; }).join('') + '</tr>' +
        x.rows.map(function (r) { return '<tr>' + r.map(function (v, i) { return '<td>' + (x.cols[i] === 'Chest' ? '<span class="pchest">' + esc(v) + '</span>' : x.cols[i] === 'Name' ? '<b>' + esc(v) + '</b>' : esc(v)) + '</td>'; }).join('') + (x.remarks ? '<td class="rm"></td>' : '') + '</tr>'; }).join('') + '</table>'
        : '<p style="color:#5E6B62;margin:0">None.</p>');
    }).join('');
    var sheet = $('#printSheet') || document.body.appendChild(Object.assign(document.createElement('div'), { id: 'printSheet' }));
    sheet.innerHTML = '<div class="ps"><div class="ps-head"><img class="lg" src="assets/logo.png" alt="Al Bahja"><div><h1>Al Bahja Madrasa Meet \'26 — ' + esc(rep.title) + '</h1>' +
      '<p>' + (sec ? esc(sec) + ' · ' : '') + 'Printed ' + now.toLocaleDateString() + ' ' + now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) + (who ? ' by ' + esc(who) : '') + '</p></div>' +
      '<img class="sv" src="assets/sarga.png" alt="Sarga Vasantham"></div>' + body + '<p class="foot">Fri, 4 Dec 2026 · Saihat Istiraha, Dhahran–Jubail Highway</p></div>';
    var imgs = $$('img', sheet), left = imgs.length;
    var go = function () { document.title = fileName(rep, sec, 'pdf').replace(/\.pdf$/, ''); document.body.classList.add('printing'); setTimeout(function () { window.print(); }, 60); };
    var done = function () { if (--left <= 0) go(); };
    imgs.forEach(function (im) { if (im.complete) done(); else { im.onload = done; im.onerror = done; } });
  }
  window.addEventListener('afterprint', function () { document.body.classList.remove('printing'); document.title = 'Al Bahja Madrasa Meet'; });

  function setScreening(sel, s) {
    var entry = sel.dataset.entry, status = sel.value;
    var a = D.assignments.filter(function (x) { return x.entry === entry; })[0], prev = a && a.screening;
    if (a) a.screening = status;
    sel.className = 'pill-sel st-' + stIdx(status);
    api('screen', { token: s.token, entry: entry, status: status }).then(function (r) {
      if (!r.ok) { if (a) a.screening = prev; toast(r.error, true); if (r.auth) { setSession(s.role, null); route(); } else (current() === 'admin' ? paintAdmin() : paintTeacher()); return; }
      toast('Chest ' + (a ? a.chest : '') + ' · ' + status);
      if (current() === 'teacher') { var st = $('#tStats'); if (st) paintTeacherStatsOnly(); }
    });
  }
  function paintTeacherStatsOnly() {
    var all = filterEntries(Object.assign({}, T, { status: '' }));
    $$('#tStats [data-status]').forEach(function (b) { $('b', b).textContent = all.filter(function (a) { return a.screening === b.dataset.status; }).length; });
  }
  function current() { return location.hash.replace('#', '') || 'home'; }

  // =====================================================================
  // 4. VOLUNTEER CHECK-IN
  // =====================================================================
  var V = { q: '', show: '', sec: '' };
  function viewVolunteer() {
    var s = sessFor('volunteer');
    if (!s) return loginCard('volunteer', 'Check In', 'Mark arrivals at the desk. Your name and phone are logged.',
      fld('Volunteer name', 'name', 'autocomplete="name" required') + fld('Phone number', 'phone', 'type="tel" inputmode="tel" required') +
      fld('Check-in code', 'code', 'type="password" inputmode="numeric" autocomplete="off" required'), 'Open check-in desk');
    view.innerHTML = head('Check-in desk', 'Check In', 'Search by chest number, name or phone. You can mark attendance and add notes — registration details stay locked.', s) +
      '<div class="stats" id="vStats"></div>' + secSeg(V.sec, 'vSec') + '<div class="bigsearch" style="margin-bottom:12px"><input class="in" id="vq" type="search" inputmode="search" placeholder="Chest no., name or phone" value="' + esc(V.q) + '" autocomplete="off"></div>' +
      '<div class="row" style="margin-bottom:14px"><div class="seg" id="vShow">' + [['', 'All'], [AB.PRESENT, 'Present'], [AB.ABSENT, 'Not Present'], [AB.CHECKED_OUT, 'Checked out'], ['walk', 'Not registered']].map(function (x) {
        return '<button data-show="' + x[0] + '" class="' + (V.show === x[0] ? 'on' : '') + '">' + x[1] + '</button>';
      }).join('') + '</div><span class="count grow" id="vCount" style="margin:0;text-align:right"></span></div>' +
      '<div class="list" id="vList"><div class="loading"><span class="spin dark"></span></div></div>';
    $('#vq').focus();
    view.oninput = function (e) { if (e.target.id === 'vq') { V.q = e.target.value; paintVolunteer(); } };
    view.onchange = function (e) {
      var g = e.target.dataset.guests; if (g == null) return;
      var r = D.registrations.filter(function (x) { return String(x.chest) === String(g); })[0];
      if (!r || r.checkin !== AB.PRESENT) return; // saved with "Mark present" for others
      if (!lockChest(g)) return;
      paintVolunteer();
      api('setGuests', { token: s.token, chest: g, guests: e.target.value }).then(function (res) {
        unlockChest(g);
        if (!res.ok) { toast(res.error, true); paintVolunteer(); return; }
        r.guests = res.guests; toast('Chest ' + g + ' · ' + res.guests + ' with them'); paintVolunteer();
      });
    };
    view.onkeydown = function (e) {
      if (e.key === 'Enter' && e.target.dataset.notefor) { e.preventDefault(); addNote(e.target.dataset.notefor, s); }
      if (e.key === 'Enter' && (e.target.id === 'wCount' || e.target.id === 'wNote')) { e.preventDefault(); addWalkIn(s); }
    };
    view.onclick = function (e) {
      var sc = pickSec(e, 'vSec'); if (sc != null) { V.sec = sc; paintVolunteer(); return; }
      var sh = e.target.closest('[data-show]'); if (sh) { V.show = sh.dataset.show; $$('#vShow button').forEach(function (b) { b.classList.toggle('on', b === sh); }); paintVolunteer(); return; }
      var at = e.target.closest('[data-attend]'); if (at) { openAttending(at.dataset.attend, ATT_AFTER); return; }
      var co = e.target.closest('[data-checkout]'); if (co) { checkOut(co, s); return; }
      var tg = e.target.closest('[data-toggle]'); if (tg) { toggleCheckin(tg, s); return; }
      var an = e.target.closest('[data-addnote]'); if (an) { addNote(an.dataset.addnote, s); return; }
      if (e.target.closest('#wAdd')) { addWalkIn(s); return; }
      var wq = e.target.closest('[data-wstep]'); if (wq) { var wc = $('#wCount'); wc.value = Math.max(1, Math.min(100, (Number(wc.value) || 1) + Number(wq.dataset.wstep))); return; }
      var wo = e.target.closest('[data-wout]'); if (wo) { walkAct('walkOut', wo, s); return; }
      var wd = e.target.closest('[data-wdel]'); if (wd) { if (confirm('Remove this entry? Use this only for a mistake.')) walkAct('walkDelete', wd, s); return; }
      if (e.target.closest('#wGo')) { V.show = 'walk'; $$('#vShow button').forEach(function (b) { b.classList.toggle('on', b.dataset.show === 'walk'); }); paintVolunteer(); }
    };
    loadData(s).then(paintVolunteer);
    every(function () { loadData(s).then(function () { if (!editingIn($('#vList'))) paintVolunteer(); else updateBadges(); }); });
  }
  function walkCount(walks) { return (walks || []).reduce(function (n, w) { return n + (w.outAt ? 0 : Number(w.count) || 0); }, 0); }
  function paintWalkIns(walks) {
    var here = walks.filter(function (w) { return !w.outAt; }), left = walks.filter(function (w) { return w.outAt; });
    var t = function (v) { return esc(String(v || '').slice(11, 16)); };
    var row = function (w) {
      return '<div class="place" style="gap:10px;flex-wrap:wrap"><div class="chest" style="min-width:52px;text-align:center">' + esc(w.count) + '</div>' +
        '<div class="nm grow" style="min-width:150px"><b>' + (w.note ? esc(w.note) : 'Not registered') + '</b><span>Arrived ' + t(w.inAt) + ' · added by ' + esc(w.inBy) +
        (w.outAt ? ' · left ' + t(w.outAt) + ' (' + esc(w.outBy) + ')' : '') + '</span></div>' +
        (w.outAt ? '<span class="badge">Left</span>' : '<button class="btn sm" data-wout="' + esc(w.id) + '">Left</button>') +
        '<button class="btn sm ghost" data-wdel="' + esc(w.id) + '" title="Remove (mistake)">✕</button></div>';
    };
    $('#vCount').textContent = walkCount(walks) + ' not registered here now';
    $('#vList').innerHTML = '<div class="card" style="margin-bottom:12px"><h3 style="margin:0 0 4px">Add people who are not registered</h3>' +
      '<p class="small muted" style="margin:0 0 10px">Parents, visitors or guests arriving without a chest number. They count in the headcount until you tap <b>Left</b>.</p>' +
      '<div class="row" style="gap:8px;flex-wrap:wrap;align-items:stretch">' +
      '<div class="row" style="gap:4px"><button type="button" class="btn sm ghost" data-wstep="-1">−</button>' +
      '<input class="in" id="wCount" type="number" inputmode="numeric" min="1" max="100" value="1" style="width:72px;text-align:center"><button type="button" class="btn sm ghost" data-wstep="1">+</button></div>' +
      '<input class="in grow" id="wNote" maxlength="100" placeholder="Note (optional) e.g. family of Ahmed, visitors" style="min-width:180px">' +
      '<button type="button" class="btn" id="wAdd">Add</button></div></div>' +
      (here.length ? '<h3 style="margin:6px 0 8px">Here now (' + walkCount(walks) + ' people)</h3>' + here.slice().reverse().map(row).join('') : '<div class="empty">No unregistered people here right now.</div>') +
      (left.length ? '<h3 style="margin:16px 0 8px">Left</h3>' + left.slice().reverse().map(row).join('') : '');
  }
  function addWalkIn(s) {
    var c = $('#wCount'), n = $('#wNote'), b = $('#wAdd');
    if (!c || b.disabled) return;
    var count = Number(c.value);
    if (!(count >= 1 && count <= 100)) { toast('Number of people must be from 1 to 100.', true); return; }
    b.disabled = true; b.innerHTML = '<span class="spin"></span>';
    api('walkIn', { token: s.token, count: count, note: n.value }).then(function (res) {
      if (!res.ok) { b.disabled = false; b.textContent = 'Add'; toast(res.error, true); if (res.auth) { setSession(s.role, null); route(); } return; }
      (D.walkIns = D.walkIns || []).push(res.walkIn);
      toast(count + (count === 1 ? ' person' : ' people') + ' added (not registered)');
      paintVolunteer();
    });
  }
  function walkAct(action, btn, s) {
    var id = btn.dataset.wout || btn.dataset.wdel;
    if (btn.disabled) return; btn.disabled = true; btn.innerHTML = '<span class="spin dark"></span>';
    api(action, { token: s.token, id: id }).then(function (res) {
      if (!res.ok) { toast(res.error, true); loadData(s).then(paintVolunteer); return; }
      D.walkIns = (D.walkIns || []).filter(function (w) { return w.id !== id; });
      if (res.walkIn) D.walkIns.push(res.walkIn);
      toast(action === 'walkOut' ? 'Marked as left' : 'Entry removed');
      paintVolunteer();
    });
  }
  function paintVolunteer() {
    if (!D || !$('#vList')) return;
    var regs = D.registrations || [];
    var pres = regs.filter(function (r) { return r.checkin === AB.PRESENT; }).length;
    var outs = regs.filter(function (r) { return r.checkin === AB.CHECKED_OUT; }).length;
    var withThem = regs.reduce(function (n, r) { return n + (r.checkin === AB.PRESENT ? (Number(r.guests) || 0) : 0); }, 0);
    var walks = D.walkIns || [], walkNow = walkCount(walks);
    $('#vStats').innerHTML = '<div class="stat g"><b>' + pres + '</b><span>Students checked in now</span></div>' +
      '<div class="stat y"><b>' + (pres + withThem + walkNow) + '</b><span>Headcount now<br><small>' + pres + ' students + ' + withThem + ' with them + ' + walkNow + ' not registered</small></span></div>' +
      '<button type="button" class="stat" id="wGo" style="cursor:pointer;text-align:left;font:inherit"><b>' + walkNow + '</b><span>Not registered here now<br><small>Tap to add</small></span></button>' +
      '<div class="stat r"><b>' + (regs.length - pres - outs) + '</b><span>Not present</span></div>' +
      '<div class="stat"><b>' + outs + '</b><span>Checked out</span></div><div class="stat"><b>' + regs.length + '</b><span>Registered</span></div>';
    if (V.show === 'walk') { paintWalkIns(walks); return; }
    var q = V.q.trim().toLowerCase(), qd = q.replace(/\D/g, '');
    var list = regs.filter(function (r) {
      if (V.show && r.checkin !== V.show) return false;
      if (V.sec && AB.sectionOf(r) !== V.sec) return false;
      if (!q) return true;
      return String(r.chest) === q || String(r.chest).indexOf(q) === 0 || String(r.name).toLowerCase().indexOf(q) >= 0 || (qd.length >= 3 && String(r.phone).indexOf(qd) >= 0);
    }).sort(function (a, b) {
      if (q && String(a.chest) === q) return -1; if (q && String(b.chest) === q) return 1;
      return Number(a.chest) - Number(b.chest);
    });
    $('#vCount').textContent = list.length + ' student' + (list.length === 1 ? '' : 's');
    $('#vList').innerHTML = list.length ? list.slice(0, 150).map(function (r) {
      var on = r.checkin === AB.PRESENT, gone = r.checkin === AB.CHECKED_OUT;
      var ens = (D.assignments || []).filter(function (a) { return String(a.chest) === String(r.chest); });
      var nDone = ens.filter(entryDone).length;
      var hhmm = function (t) { return esc(String(t || '').slice(11, 16)); };
      var wait = !!inFlight[String(r.chest)], dis = wait ? ' disabled' : '';
      return '<div class="vcard"><span class="chest lg">' + esc(r.chest) + '</span><div><div class="row" style="gap:8px"><b style="font-size:16px">' + esc(r.name) + '</b>' + ci(r.chest, r.checkin) + '</div>' +
        '<div class="meta small muted" style="margin-top:3px">' + esc(r.gender) + ' · ' + esc(r.cls) + ' · ' + esc(shortGroup(r.group)) + ' · ' + esc(r.phone) + '</div>' +
        '<div class="small" style="margin-top:6px;display:flex;flex-wrap:wrap;gap:5px;align-items:center"><b style="margin-right:2px">' + nDone + ' completed · ' + (ens.length - nDone) + ' pending:</b>' +
          ens.map(function (a) { var d = entryDone(a), no = a.attending === 'No'; return '<span class="pill ' + (d ? 'st-3' : no ? 'st-0' : 'st-1') + '" style="font-size:11.5px' + (no ? ';text-decoration:line-through' : '') + '">' + (d ? '✓ ' : a.attending === 'Yes' ? '🎯 ' : '') + esc(a.program) + (d ? '' : no ? ' · not attending' : ' · pending') + '</span>'; }).join('') +
          (on && ens.length ? '<button type="button" class="btn sm ghost" style="padding:2px 10px;min-height:28px" data-attend="' + esc(r.chest) + '">' + (ens.some(function (a) { return a.attending; }) ? '✎ Programs today' : '⚠ Confirm programs') + '</button>' : '') + '</div>' +
        ((on || gone) && r.checkinAt ? '<div class="small muted" style="margin-top:4px">' + (Number(r.guests) ? Number(r.guests) + ' with them · ' : '') + 'Checked in ' + hhmm(r.checkinAt) + ' by ' + esc(r.checkinBy) +
          (gone && r.checkoutAt ? ' · Checked out ' + hhmm(r.checkoutAt) + ' by ' + esc(r.checkoutBy) : '') + '</div>' : '') + '</div>' +
        (gone ? '<div class="tog" style="text-align:center;font-weight:600;color:var(--muted);padding:11px 0">Checked out</div>'
          : '<div style="display:flex;flex-direction:column;gap:8px"><label class="small" style="display:flex;align-items:center;gap:8px;justify-content:space-between;font-weight:600">People with them' +
            '<input class="in" style="width:72px;min-height:38px;padding:6px 10px;text-align:center" type="number" inputmode="numeric" min="0" max="30" data-guests="' + esc(r.chest) + '" value="' + esc(Number(r.guests) || 0) + '"' + dis + '></label>' +
            (wait ? '<button class="btn tog" disabled style="pointer-events:none;opacity:.7"><span class="spin"></span>Saving…</button>'
              : (on ? '<div class="btn tog isin" style="cursor:default" aria-label="Checked in">✓ Checked in</div>'
                : '<button class="btn tog isout" data-toggle="' + esc(r.chest) + '">Mark present</button>') +
              (on ? '<button class="btn tog ghost" data-checkout="' + esc(r.chest) + '">Check out</button>' : '')) + '</div>') +
        (r.notes ? '<div class="notes">' + esc(r.notes) + '</div>' : '') +
        '<div class="addnote"><input class="in" data-notefor="' + esc(r.chest) + '" placeholder="Note (optional) — saved with check-in / check-out, or press Add note" maxlength="300"' + dis + '><button class="btn sm ghost" data-addnote="' + esc(r.chest) + '"' + dis + '>Add note</button></div></div>';
    }).join('') + (list.length > 150 ? '<div class="empty">Showing first 150 — search to narrow down.</div>' : '') : '<div class="empty">No student found. Check the chest number or try the name / phone.</div>';
  }
  /** One save at a time per child: buttons stay locked until the server answers. */
  var inFlight = {};
  function lockChest(c) { c = String(c); if (inFlight[c]) return false; inFlight[c] = 1; return true; }
  function unlockChest(c) { delete inFlight[String(c)]; }
  /** "Check-in done" pop-up; closes itself after a few seconds. */
  function ATT_AFTER() { if (current() === 'volunteer' && $('#vList')) paintVolunteer(); }
  function attPill(a) {
    return a.attending === 'Yes' ? '<span class="pill st-3" style="font-size:11.5px">🎯 Attending</span>'
      : a.attending === 'No' ? '<span class="pill st-0" style="font-size:11.5px;text-decoration:line-through">Not attending</span>' : '';
  }
  /** Tick boxes for the child's programs (ticked = attending today). Unset ones start ticked. */
  function attBoxes(chest) {
    var ens = (D.assignments || []).filter(function (a) { return String(a.chest) === String(chest); });
    if (!ens.length) return '<div class="small muted">No programs registered.</div>';
    return '<div style="text-align:left;margin-top:12px"><b class="small">Programs attending today — untick any they will not do:</b>' + ens.map(function (a) {
      return '<label class="pick on" style="min-height:40px;padding:8px 10px;font-size:13.5px;margin-top:6px;display:flex;gap:8px;align-items:center"><input type="checkbox" data-attp="' + esc(a.program) + '"' + (a.attending === 'No' ? '' : ' checked') + '>' + esc(a.program) + '</label>';
    }).join('') + '</div>';
  }
  function saveAttending(m, chest, btn, after) {
    var progs = $$('[data-attp]', m).filter(function (c) { return c.checked; }).map(function (c) { return c.dataset.attp; });
    busy(btn, true, 'Saving…');
    api('setAttending', { token: sessFor(current() === 'admin' ? 'admin' : 'volunteer').token, chest: chest, programs: progs }).then(function (res) {
      busy(btn, false);
      if (!res.ok) { toast(res.error, true); return; }
      (D.assignments || []).forEach(function (a) { if (String(a.chest) === String(chest)) a.attending = progs.indexOf(a.program) >= 0 ? 'Yes' : 'No'; });
      toast('Chest ' + chest + ': ' + res.attending + ' of ' + res.total + ' programs confirmed');
      if (m.parentNode) m.parentNode.removeChild(m);
      if (after) after();
    });
  }
  function openAttending(chest, after) {
    var r = D.registrations.filter(function (x) { return String(x.chest) === String(chest); })[0];
    var m = document.createElement('div'); m.className = 'modal';
    m.innerHTML = '<div class="card" style="max-width:420px"><div class="row" style="margin-bottom:6px"><span class="chest">' + esc(chest) + '</span><h3 class="grow">' + esc(r ? r.name : '') + '</h3><button type="button" class="btn sm ghost" data-close="1">Close</button></div>' +
      attBoxes(chest) + '<button class="btn gold block" style="margin-top:14px" data-attsave="1">Save programs</button></div>';
    document.body.appendChild(m);
    m.onclick = function (e) {
      if (e.target === m || e.target.closest('[data-close]')) { m.parentNode.removeChild(m); return; }
      var b = e.target.closest('[data-attsave]'); if (b) saveAttending(m, chest, b, after);
    };
  }
  function checkinDone(r, guests) {
    var old = $('#ciDone'); if (old) old.remove();
    var m = document.createElement('div'); m.className = 'modal'; m.id = 'ciDone';
    m.innerHTML = '<div class="card" style="max-width:360px;text-align:center;padding:28px 24px">' +
      '<div style="width:64px;height:64px;border-radius:50%;background:var(--ok-l);color:var(--ok);display:flex;align-items:center;justify-content:center;margin:0 auto 12px;font-size:34px;font-weight:700">✓</div>' +
      '<h2 style="margin-bottom:6px">Check-in done</h2>' +
      '<div class="chest lg" style="margin:6px auto 10px">' + esc(r.chest) + '</div>' +
      '<div style="font-weight:600">' + esc(r.name) + '</div>' +
      '<div class="small muted" style="margin-top:4px">' + esc(r.gender) + ' · ' + esc(r.cls) + (guests ? ' · ' + guests + ' with them' : '') + ' · ' +
      new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) + '</div>' +
      attBoxes(r.chest) +
      '<div class="row" style="margin-top:16px;gap:8px"><button class="btn ghost grow" data-close>Later</button><button class="btn gold grow" data-attsave="1">Save programs</button></div></div>';
    document.body.appendChild(m);
    var close = function () { if (m.parentNode) m.parentNode.removeChild(m); };
    m.onclick = function (e) {
      if (e.target === m || e.target.closest('[data-close]')) { close(); return; }
      var b = e.target.closest('[data-attsave]'); if (b) saveAttending(m, r.chest, b, ATT_AFTER);
    };
  }
  function checkOut(btn, s) {
    var chest = btn.dataset.checkout;
    var r = D.registrations.filter(function (x) { return String(x.chest) === String(chest); })[0];
    if (inFlight[String(chest)]) return;
    if (!confirm('Check out chest ' + chest + (r ? ' — ' + r.name : '') + '?\nThis is final for volunteers.')) return;
    if (!lockChest(chest)) return;
    busy(btn, true, '');
    var ni = $('[data-notefor="' + chest + '"]');
    var note = ni ? ni.value.trim() : '';
    if (current() !== 'admin') paintVolunteer();
    api('checkin', { token: s.token, chest: chest, status: AB.CHECKED_OUT, note: note }).then(function (res) {
      unlockChest(chest);
      if (!res.ok) { busy(btn, false); toast(res.error, true); if (res.auth) { setSession(s.role, null); route(); } else if (current() !== 'admin') paintVolunteer(); return; }
      if (ni) ni.value = '';
      toast('Chest ' + chest + ' · checked out');
      loadData(s).then(function () { if (current() === 'admin') paintAdmin(); else paintVolunteer(); });
    });
  }
  function toggleCheckin(btn, s) {
    var chest = btn.dataset.toggle;
    var r = D.registrations.filter(function (x) { return String(x.chest) === String(chest); })[0];
    if (r.checkin === AB.CHECKED_OUT && current() !== 'admin') { toast('Chest ' + chest + ' is already checked out.', true); return; }
    var to = r.checkin === AB.PRESENT ? AB.ABSENT : AB.PRESENT;
    if (!lockChest(chest)) return;
    var ni = $('[data-notefor="' + chest + '"]');
    busy(btn, true, '');
    var gi = $('[data-guests="' + chest + '"]');
    var note = ni ? ni.value.trim() : '', guests = gi ? gi.value : '';
    if (current() !== 'admin') paintVolunteer();
    api('checkin', { token: s.token, chest: chest, status: to, note: note, guests: guests }).then(function (res) {
      unlockChest(chest);
      if (!res.ok) { busy(btn, false); toast(res.error, true); if (res.auth) { setSession(s.role, null); route(); } else if (current() !== 'admin') paintVolunteer(); return; }
      if (to === AB.PRESENT) checkinDone(r, Number(guests) || 0);
      else toast('Chest ' + chest + ' · marked not present');
      loadData(s).then(function () { if (current() === 'admin') paintAdmin(); else paintVolunteer(); });
    });
  }
  function addNote(chest, s) {
    var inp = $('[data-notefor="' + chest + '"]'); var text = inp && inp.value.trim();
    if (!text) { if (inp) inp.focus(); return; }
    if (!lockChest(chest)) return;
    paintVolunteer();
    api('note', { token: s.token, chest: chest, note: text }).then(function (r) {
      unlockChest(chest);
      if (!r.ok) paintVolunteer();
      inp = $('[data-notefor="' + chest + '"]') || inp;
      if (!r.ok) { toast(r.error, true); return; }
      inp.value = ''; inp.blur(); toast('Note added to chest ' + chest);
      loadData(s).then(paintVolunteer);
    });
  }

  // =====================================================================
  // 5. JUDGE SCORING
  // =====================================================================
  var J = { gender: 'Boys', group: '', selectedOnly: false, program: '', dirty: false, teams: {}, marks: false };
  var TEAM_LETTERS = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];
  function viewJudge() {
    var s = sessFor('judge');
    if (!s) return loginCard('judge', 'Judge Panel', 'Choose the program you are judging. Teachers who are signed in can judge any program from the Teacher page.',
      fld('Judge name', 'name', 'autocomplete="name" required') +
      '<div class="field"><label class="f" for="f_program">Program / event</label><select class="in" id="f_program" name="program">' + progOpts('', 'Select program') + '</select></div>' +
      fld('Program code <span class="muted" style="font-weight:400">(each program has its own code)</span>', 'code', 'type="password" inputmode="numeric" autocomplete="off" required'), 'Start judging');
    var isAdmin = s.role === 'admin' || s.role === 'teacher';
    var allowedProgs = isAdmin ? AB.allPrograms() : (D && D.programs && D.programs.length ? D.programs : (AB.codeKey(s.program) === AB.ALL_SPORTS ? AB.SPORTS.concat(AB.CUSTOM_SPORTS) : [s.program]));
    var program = allowedProgs.indexOf(J.program) >= 0 ? J.program : (isAdmin ? AB.ARTS_BOYS[0] : s.program);
    var canSwitch = allowedProgs.length > 1;
    J.program = program;
    var cat = AB.categoryOf(program), allowed = AB.gendersFor(program).slice();
    (D && D.assignments || []).forEach(function (a) { if (a.program === program) { var sc = AB.sectionOf(a); if (allowed.indexOf(sc) < 0) allowed.push(sc); } });
    if (allowed.indexOf(J.gender) < 0) J.gender = allowed[0] || 'Boys';
    view.innerHTML = (s.role === 'teacher' ? teacherTabs('judge') : '') + head('Judge Panel', 'Judging: ' + esc(program) + ' ' + catPill(cat), 'Score each child out of 100. You can change your marks until results are final.', s) +
      '<div class="toolbar jbar" style="grid-template-columns:' + (canSwitch ? '1.4fr ' : '') + 'auto 1fr auto">' +
      (canSwitch ? '<select class="in" id="jProg">' + (isAdmin ? progOpts(program) : '<optgroup label="Sports events">' + opts(allowedProgs, program) + '</optgroup>') + '</select>' : '') +
      '<div class="seg" id="jGender">' + AB.SECTIONS.map(function (g) { var dis = allowed.indexOf(g) < 0; return '<button data-g="' + g + '" class="' + (J.gender === g ? 'on' : '') + '"' + (dis ? ' disabled title="' + esc(allowed[0] || '') + ' only" style="opacity:.4"' : '') + '>' + g + '</button>'; }).join('') + '</div>' +
      (J.gender === 'Rawdha' ? '<div class="in" style="display:flex;align-items:center;color:var(--muted)">Rawdha 1 &amp; 2 together</div>'
        : '<select class="in" id="jGroup">' + opts(AB.GROUPS, J.group, 'All age groups') + '</select>') +
      (cat === 'Sports' ? '<span></span>' : '<label class="pick' + (J.selectedOnly ? ' on' : '') + '" style="min-height:46px"><input type="checkbox" id="jSel"' + (J.selectedOnly ? ' checked' : '') + '>Selected for program only</label>') + '</div>' +
      (AB.isTeam(program) ? '<div class="notice info" style="margin:0 0 12px">Team program: put each chest number in a team, type the team\'s score below and press <b>Apply</b> — every member gets the same score. You can still change any single score by hand.</div><div id="jTeams"></div>' : '') +
      '<div id="jCi"></div><div class="list" id="jList"><div class="loading"><span class="spin dark"></span></div></div>' +
      '<div class="savebar"><span class="grow" id="jSum"></span><button class="btn ' + (J.marks ? '' : 'gold') + '" id="jMarks"' + (J.marks ? ' style="background:#fff;color:#1d4d2c;border:0"' : '') + '>' + (J.marks ? 'Hide marks' : '✏️ Add marks') + '</button></div>';
    view.onclick = function (e) {
      var g = e.target.closest('[data-g]'); if (g && !g.disabled) { J.gender = g.dataset.g; viewJudge(); return; }
      var st = e.target.closest('[data-done]'); if (st) { setProgramStatus(st, s, J.program, J.gender, st.dataset.done, st.dataset.to); return; }
      var md = e.target.closest('[data-markdone]'); if (md) { judgeComplete(md, s); return; }
      if (e.target.closest('#jSave')) saveScores(s);
      if (e.target.closest('#jMarks')) { if (J.marks && J.dirty && !confirm('Hide marks? Unsaved scores will be lost.')) return; J.marks = !J.marks; J.dirty = false; viewJudge(); return; }
      var tv = e.target.closest('[data-tview]'); if (tv) { if (J.dirty && !confirm('Discard unsaved scores?')) return; J.dirty = false; T.view = tv.dataset.tview; location.hash = '#teacher'; return; }
    };
    view.onchange = function (e) {
      if (e.target.id === 'jGroup') { J.group = e.target.value; paintJudge(); }
      if (e.target.id === 'jSel') { J.selectedOnly = e.target.checked; e.target.parentNode.classList.toggle('on', J.selectedOnly); paintJudge(); }
      if (e.target.id === 'jProg') { if (J.dirty && !confirm('Discard unsaved scores?')) { e.target.value = J.program; return; } J.program = e.target.value; J.dirty = false; J.teams = {}; J.marks = false; viewJudge(); }
    };
    view.oninput = function (e) { if (e.target.dataset.score != null || e.target.dataset.remarks != null) { J.dirty = true; paintJudgeSum(); } };
    var baseChange = view.onchange;
    view.onchange = function (e) {
      if (e.target.dataset.team != null) { J.teams[e.target.dataset.team] = e.target.value; paintTeamBar(); var ts = $('[data-score="' + e.target.dataset.team + '"]'); if (ts && ts.value !== '') autoSave([e.target.dataset.team], s); return; }
      if (e.target.dataset.score != null || e.target.dataset.remarks != null) { autoSave([e.target.dataset.score || e.target.dataset.remarks], s); return; }
      baseChange(e);
    };
    var baseClick = view.onclick;
    view.onclick = function (e) {
      var cl = e.target.closest('[data-call]'); if (cl) { callChild(cl, s, J.program); return; }
      var ap = e.target.closest('[data-applyteam]');
      if (ap) {
        var tl = ap.dataset.applyteam, inp = $('[data-teamscore="' + tl + '"]'), v = inp && inp.value;
        if (v === '' || isNaN(Number(v)) || Number(v) < 0 || Number(v) > 100) { toast('Enter a team score from 0 to 100.', true); if (inp) inp.focus(); return; }
        var n = 0;
        var team = [];
        $$('[data-score]').forEach(function (x) { if (J.teams[x.dataset.score] === tl) { x.value = v; n++; team.push(x.dataset.score); } });
        if (team.length) autoSave(team, s);
        toast('Team ' + tl + ': ' + v + ' given to ' + n + ' player' + (n === 1 ? '' : 's'));
        return;
      }
      baseClick(e);
    };
    loadData(s).then(paintJudge);
    every(function () { loadData(s).then(function () { if (J.dirty || editingIn($('#jList'))) updateBadges(); else paintJudge(); }); });
  }
  function judgeEntries() {
    return (D.assignments || []).filter(function (a) {
      return a.program === J.program && AB.sectionOf(a) === J.gender && (J.gender === 'Rawdha' || !J.group || a.group === J.group) &&
        (!J.selectedOnly || a.screening === 'Selected for Program');
    }).sort(function (x, y) { return AB.ALL_GROUPS.indexOf(AB.compGroup(x)) - AB.ALL_GROUPS.indexOf(AB.compGroup(y)) || (entryDone(x) ? 1 : 0) - (entryDone(y) ? 1 : 0) || Number(x.chest) - Number(y.chest); });
  }
  function myScore(chest) {
    var me = sessFor('judge').name;
    return (D.scores || []).filter(function (x) { return x.program === J.program && String(x.chest) === String(chest) && x.judge === me; })[0];
  }
  function jRest(rest) {
    if (!rest.length) return '';
    return notReadyHead(rest.length, 'j') + rest.map(function (a) {
      return '<div class="jrow" style="' + ORANGE + ';grid-template-columns:auto 1fr"><span class="chest lg">' + esc(a.chest) + '</span><div>' + (a.name ? '<div style="font-weight:700;margin-bottom:4px">' + esc(a.name) + '</div>' : '') + '<div class="row" style="gap:6px">' + ci(a.chest, a.checkin) +
        '<span class="pill" style="background:#FFE0B2;color:#8A4B00">' + esc(notReady(a)) + '</span></div><div class="small muted" style="margin-top:4px">' + esc(shortGroup(AB.compGroup(a))) + '</div></div></div>';
    }).join('');
  }
  function paintJudge() {
    if (!D || !$('#jList')) return;
    var all = judgeEntries(), lastGroup = null;
    var list = all.filter(function (a) { return !notReady(a); }), rest = all.filter(function (a) { return notReady(a); });
    if ($('#jCi')) $('#jCi').innerHTML = '<div class="row" style="margin:0 0 12px;gap:8px"><span class="pill st-3">✓ Ready (checked in &amp; confirmed): ' + list.length + '</span>' +
      (rest.length ? '<span class="pill" style="' + ORANGE + ';color:#B35C00">⚠ Not ready: ' + rest.length + ' (listed below)</span>' : '') + '</div>';
    var team = AB.isTeam(J.program);
    if (team && !J.dirty) list.forEach(function (a) { var m0 = myScore(a.chest); if (m0 && m0.team && J.teams[a.chest] == null) J.teams[a.chest] = m0.team; });
    $('#jList').innerHTML = list.length ? list.map(function (a) {
      var m = myScore(a.chest), sep = '';
      var cg = AB.compGroup(a);
      if (cg !== lastGroup) { lastGroup = cg; sep = groupHead(J.program, J.gender, cg); }
      return sep + '<div class="jrow' + (m ? ' saved' : '') + '"' + (J.marks ? '' : ' style="grid-template-columns:auto 1fr"') + '><span class="chest lg">' + esc(a.chest) + '</span>' +
        '<div>' + (a.name ? '<div style="font-weight:700;margin-bottom:4px">' + esc(a.name) + '</div>' : '') + '<div class="row" style="gap:6px">' + ci(a.chest, a.checkin) + attPill(a) +
          (team ? '<select class="pill-sel" data-team="' + esc(a.chest) + '" aria-label="Team for chest ' + esc(a.chest) + '" style="background-color:#E3F1FF;color:#1F5FAE">' +
            '<option value="">No team</option>' + TEAM_LETTERS.map(function (t) { return '<option value="' + t + '"' + (J.teams[a.chest] === t ? ' selected' : '') + '>Team ' + t + '</option>'; }).join('') + '</select>' : '') +
          '</div>' + (m ? '<div class="small jsaved" style="margin-top:4px;color:var(--ok)">✓ saved ' + esc(m.score) + (m.team ? ' · Team ' + esc(m.team) : '') + '</div>' : '') +
          '<div class="row" style="margin-top:6px;gap:6px">' + entryDoneBtn(a) + '</div></div>' +
        (J.marks ? '<input class="in score" data-score="' + esc(a.chest) + '" type="number" inputmode="decimal" min="0" max="100" step="0.5" placeholder="/100" value="' + (m ? esc(m.score) : '') + '" aria-label="Score for chest ' + esc(a.chest) + '">' +
        '<input class="in rm" data-remarks="' + esc(a.chest) + '" placeholder="Remarks (optional)" value="' + (m ? esc(m.remarks) : '') + '" maxlength="200">' : '') + '</div>';
    }).join('') + jRest(rest) : rest.length ? '<div class="empty">Nobody is checked in and confirmed for ' + esc(J.program) + ' yet.</div>' + jRest(rest) : '<div class="empty">No participants for ' + esc(J.program) + ' · ' + esc(J.gender) + (J.group ? ' · ' + esc(J.group) : '') + (J.selectedOnly ? ' (selected only)' : '') + '.</div>';
    paintTeamBar();
    paintJudgeSum();
  }
  /** Team score boxes for the teams in use (team sports only). */
  function paintTeamBar() {
    var bar = $('#jTeams'); if (!bar) return;
    var shown = {}; $$('[data-team]').forEach(function (x) { if (x.value) shown[x.value] = (shown[x.value] || 0) + 1; });
    var used = TEAM_LETTERS.filter(function (t) { return shown[t]; });
    var keep = {}; $$('[data-teamscore]').forEach(function (x) { keep[x.dataset.teamscore] = x.value; });
    bar.innerHTML = used.length ? '<div class="card" style="padding:14px;margin-bottom:12px"><h3 style="margin-bottom:10px">Team scores</h3><div class="row" style="gap:10px">' +
      used.map(function (t) {
        return '<div class="row" style="gap:6px;background:var(--green-ll);border-radius:12px;padding:6px 8px"><b>Team ' + t + '</b><span class="small muted">(' + shown[t] + ')</span>' +
          '<input class="in" style="width:80px;min-height:38px;text-align:center" type="number" inputmode="decimal" min="0" max="100" step="0.5" placeholder="/100" data-teamscore="' + t + '" value="' + esc(keep[t] || '') + '">' +
          '<button class="btn sm gold" data-applyteam="' + t + '">Apply</button></div>';
      }).join('') + '</div></div>'
      : '<p class="small muted" style="margin:0 0 12px">Choose a team for each chest number to get team score boxes here.</p>';
  }
  /** Program status per section + group: a Completed tag with Mark completed / Reopen (label only). */
  /** Has this child finished this program? (marked per child, or the whole program/group marked Completed) */
  function entryDone(a) {
    if (a.done === 'Completed') return true;
    var st = statusOf(a.program, AB.sectionOf(a), AB.compGroup(a));
    return !!(st && st.status === 'Completed');
  }
  function entryDoneBtn(a) {
    var own = a.done === 'Completed', all = !own && entryDone(a);
    if (all) return '<span class="pill st-3" title="Whole program marked completed">✓ Completed</span>';
    return own ? '<button type="button" class="pill st-3" style="border:0;cursor:pointer" data-markdone="' + esc(a.entry) + '" data-to="0" title="Tap to undo">✓ Completed</button>'
      : '<button type="button" class="btn sm ghost" data-markdone="' + esc(a.entry) + '" data-to="1">Mark completed</button>';
  }
  function markDone(btn, s, after) {
    if (btn.disabled) return;
    var entry = btn.dataset.markdone, to = btn.dataset.to === '1';
    var a = (D.assignments || []).filter(function (x) { return String(x.entry) === String(entry); })[0];
    if (!to && !confirm('Undo "Completed" for chest ' + (a ? a.chest + ' · ' + a.program : entry) + '?')) return;
    btn.disabled = true; btn.innerHTML = '<span class="spin dark"></span>';
    api('markDone', { token: s.token, entry: entry, done: to }).then(function (res) {
      if (!res.ok) { btn.disabled = false; toast(res.error, true); if (res.auth) { setSession(s.role, null); route(); } else after(); return; }
      if (a) { a.done = res.done; a.doneBy = res.doneBy; a.doneAt = res.doneAt; }
      toast('Chest ' + (a ? a.chest : '') + (to ? ' · completed' : ' · back to pending'));
      after();
    });
  }
  function statusOf(program, section, group) {
    var k = AB.statusKey(program, section, group);
    return (D && D.programStatus || []).filter(function (r) { return AB.statusKey(r.program, r.section, r.group) === k; })[0];
  }
  /** Program status control (Not started / Happening / Completed) + note, for one program · section · group. */
  function doneBtn(program, section, group) {
    var r = statusOf(program, section, group), st = AB.normStatus(r && r.status);
    var d = ' data-prog="' + esc(program) + '" data-section="' + esc(section) + '" data-group="' + esc(group) + '"';
    return '<div style="display:flex;flex-direction:column;align-items:flex-end;gap:4px"><div class="row" style="gap:6px;flex-wrap:nowrap">' +
      '<select class="pill-sel ' + STATUS_CLS[st] + '" data-pstat="1"' + d + ' aria-label="Status of ' + esc(program) + '" title="' + esc(r ? 'by ' + r.by + ' · ' + r.ts : '') + '">' +
      AB.PROGRAM_STATUS.map(function (x) { return '<option value="' + x + '"' + (x === st ? ' selected' : '') + '>' + (x === 'Happening' ? 'Happening now' : x) + '</option>'; }).join('') + '</select>' +
      '<button type="button" class="btn sm ghost" data-pnote="1"' + d + ' title="Add or change a note">📝 Note</button></div>' +
      (r && r.note ? '<div class="small" style="max-width:260px;text-align:right">📝 ' + esc(r.note) + '</div>' : '') + '</div>';
  }
  document.addEventListener('change', function (e) {
    var t = e.target; if (!t.dataset || !t.dataset.pstat) return;
    var s = sessFor(current()); if (!s) return;
    setProgramStatus(t, s, t.dataset.prog, t.dataset.section, t.dataset.group, t.value, null);
  });
  document.addEventListener('click', function (e) {
    var t = e.target.closest && e.target.closest('[data-pnote]'); if (!t) return;
    var s = sessFor(current()); if (!s) return;
    var r = statusOf(t.dataset.prog, t.dataset.section, t.dataset.group);
    var n = prompt('Note for ' + t.dataset.prog + ' · ' + t.dataset.section + ' · ' + t.dataset.group + '\n(e.g. "On stage 2", "Delayed 10 min", "Waiting for judges"). Leave empty to clear.', r && r.note || '');
    if (n == null) return;
    setProgramStatus(t, s, t.dataset.prog, t.dataset.section, t.dataset.group, '', n);
  });
  function groupHead(program, section, group) {
    return '<div class="row" style="margin:12px 0 0;gap:10px"><h3 class="grow">' + esc(group) + '</h3>' + doneBtn(program, section, group) + '</div>';
  }
  function setProgramStatus(btn, s, program, section, group, to, note) {
    btn.disabled = true;
    api('setStatus', { token: s.token, program: program, section: section, group: group, status: to, note: note }).then(function (r) {
      btn.disabled = false;
      if (!r.ok) { toast(r.error, true); if (r.auth) { setSession(s.role, null); route(); } return; }
      toast(program + ' · ' + section + ' · ' + group + ' — ' + (note != null ? 'note saved' : to === 'Happening' ? 'happening now' : to.toLowerCase()));
      loadData(s).then(function () { var c = current(); if (c === 'admin') paintAdminList(); else if (c === 'teacher') paintTeacher(); else paintJudge(); });
    });
  }
  /** Judge: Mark completed also saves this child's typed score, then moves them to the bottom (other typed scores are kept). */
  function judgeComplete(md, s) {
    var a = D.assignments.filter(function (x) { return String(x.entry) === md.dataset.markdone; })[0];
    var inp = a && $('[data-score="' + a.chest + '"]'), v = inp ? inp.value : '';
    var keep = {}; $$('[data-score]').forEach(function (x) { var rm = $('[data-remarks="' + x.dataset.score + '"]'); keep[x.dataset.score] = [x.value, rm ? rm.value : '']; });
    var repaint = function () {
      if (a) delete keep[a.chest];
      paintJudge();
      Object.keys(keep).forEach(function (c) { var x = $('[data-score="' + c + '"]'), rm = $('[data-remarks="' + c + '"]'); if (x && keep[c][0] !== x.value) x.value = keep[c][0]; if (rm && keep[c][1] !== rm.value) rm.value = keep[c][1]; });
      J.dirty = $$('[data-score]').some(function (x) { var m = myScore(x.dataset.score); return x.value !== (m ? String(m.score) : ''); });
      paintJudgeSum();
    };
    var done = function () { repaint(); if (md.dataset.to === '1') autoComplete(s); };
    if (md.dataset.to !== '1' || !a || v === '') { markDone(md, s, done); return; }
    var n = Number(v);
    if (isNaN(n) || n < 0 || n > 100) { toast('Score must be between 0 and 100.', true); inp.focus(); return; }
    var rm = $('[data-remarks="' + a.chest + '"]');
    md.disabled = true; md.innerHTML = '<span class="spin dark"></span>';
    api('score', { token: s.token, program: J.program, entries: [{ chest: a.chest, score: n, remarks: rm ? rm.value : '', team: J.teams[a.chest] || '' }] }).then(function (r) {
      if (!r.ok) { md.disabled = false; md.textContent = 'Mark completed'; toast(r.error, true); return; }
      var me = sessFor('judge').name, row = { program: J.program, chest: a.chest, judge: me, score: n, remarks: rm ? rm.value : '', team: J.teams[a.chest] || '' };
      D.scores = (D.scores || []).filter(function (x) { return !(x.program === J.program && String(x.chest) === String(a.chest) && x.judge === me); }).concat([row]);
      md.disabled = false;
      markDone(md, s, done);
    });
  }
  /** When every checked-in, confirmed child of an age group has finished, mark that program group Completed. */
  function autoComplete(s) {
    var by = {};
    judgeEntries().forEach(function (a) { if (!notReady(a)) (by[AB.compGroup(a)] = by[AB.compGroup(a)] || []).push(a); });
    Object.keys(by).forEach(function (g) {
      var st = statusOf(J.program, J.gender, g);
      if ((st && st.status === 'Completed') || !by[g].every(entryDone)) return;
      api('setStatus', { token: s.token, program: J.program, section: J.gender, group: g, status: 'Completed' }).then(function (r) {
        if (!r.ok) { toast(r.error, true); return; }
        toast('All checked-in children done — ' + J.program + ' · ' + J.gender + ' · ' + g + ' marked Completed');
        loadData(s).then(function () { if (current() === 'judge') { paintJudge(); } });
      });
    });
  }
  /** Marks save by themselves as soon as a score or remark is entered (no Submit button). */
  function autoSave(chests, s) {
    var entries = [];
    for (var i = 0; i < chests.length; i++) {
      var c = chests[i], inp = $('[data-score="' + c + '"]'); if (!inp || inp.value === '') continue;
      var v = Number(inp.value);
      if (isNaN(v) || v < 0 || v > 100) { inp.classList.add('err'); toast('Chest ' + c + ': score must be 0 to 100.', true); inp.focus(); return; }
      inp.classList.remove('err');
      var rm = $('[data-remarks="' + c + '"]');
      entries.push({ chest: c, score: v, remarks: rm ? rm.value : '', team: J.teams[c] || '' });
    }
    if (!entries.length) return;
    J.saving = (J.saving || 0) + 1; paintJudgeSum();
    api('score', { token: s.token, program: J.program, entries: entries }).then(function (r) {
      J.saving--;
      if (!r.ok) { toast(r.error, true); if (r.auth) { setSession(s.role, null); route(); } paintJudgeSum(); return; }
      var me = sessFor('judge').name;
      entries.forEach(function (e) {
        D.scores = (D.scores || []).filter(function (x) { return !(x.program === J.program && String(x.chest) === String(e.chest) && x.judge === me); })
          .concat([{ program: J.program, chest: e.chest, judge: me, score: e.score, remarks: e.remarks, team: e.team }]);
        var row = $('[data-score="' + e.chest + '"]'); row = row && row.closest('.jrow');
        if (row) { row.classList.add('saved'); var tag = $('.jsaved', row); if (!tag) { tag = document.createElement('div'); tag.className = 'small jsaved'; tag.style.cssText = 'margin-top:4px;color:var(--ok)'; var info = row.children[1]; info.insertBefore(tag, info.children[info.children.length - 1]); } tag.textContent = '✓ saved ' + e.score + (e.team ? ' · Team ' + e.team : ''); }
      });
      J.dirty = $$('[data-score]').some(function (x) { var m = myScore(x.dataset.score); return x.value !== '' && x.value !== (m ? String(m.score) : ''); });
      paintJudgeSum();
    });
  }
  function paintJudgeSum() {
    var inputs = $$('[data-score]'), filled = inputs.filter(function (i) { return i.value !== ''; }).length;
    var el = $('#jSum');
    if (!J.marks) {
      var rd = judgeEntries().filter(function (a) { return !notReady(a); }), dn = rd.filter(entryDone).length;
      if (el) el.innerHTML = '<b>' + rd.length + '</b> ready · <b>' + dn + '</b> completed · <b>' + (rd.length - dn) + '</b> pending';
      return;
    } if (el) el.innerHTML = '<b>' + inputs.length + '</b> participants · <b>' + filled + '</b> scored · ' + (J.saving ? '<span style="color:var(--gold)">saving…</span>' : J.dirty ? '<span style="color:var(--gold)">type a mark and press Enter / tap outside to save</span>' : '<span style="color:#9be3ad">✓ all marks saved</span>');
  }
  function saveScores(s) {
    var entries = [], bad = null;
    $$('[data-score]').forEach(function (inp) {
      if (inp.value === '') return;
      var v = Number(inp.value);
      if (isNaN(v) || v < 0 || v > 100) { bad = bad || inp; inp.classList.add('err'); return; }
      inp.classList.remove('err');
      var rm = $('[data-remarks="' + inp.dataset.score + '"]');
      entries.push({ chest: inp.dataset.score, score: v, remarks: rm ? rm.value : '', team: J.teams[inp.dataset.score] || '' });
    });
    if (bad) { toast('Scores must be between 0 and 100.', true); bad.focus(); return; }
    if (!entries.length) { toast('Enter at least one score first.', true); return; }
    var btn = $('#jSave'); busy(btn, true);
    api('score', { token: s.token, program: J.program, entries: entries }).then(function (r) {
      busy(btn, false);
      if (!r.ok) { toast(r.error, true); if (r.auth) { setSession(s.role, null); route(); } return; }
      J.dirty = false; J.teams = {}; toast(r.saved + ' score' + (r.saved === 1 ? '' : 's') + ' saved — scoreboard updated');
      loadData(s).then(paintJudge);
    });
  }

  // =====================================================================
  // 6. ADMIN
  // =====================================================================
  var A = { tab: 'overview', q: '', F: { q: '', group: '', cls: '', gender: '', program: '', status: '', cat: 'Arts' }, resProg: '' };
  var TABS = [['overview', 'Overview'], ['regs', 'Registrations'], ['entries', 'Program Entries'], ['scores', 'Scores'], ['results', 'Results'], ['programs', 'Programs'], ['judges', 'Judges'], ['logs', 'Staff Logs']];
  function viewAdmin() {
    var s = sessions.admin;
    if (!s) return loginCard('admin', 'Admin Panel', 'Full access to registrations, screening, check-in, scores and exports.',
      fld('Username', 'user', 'autocomplete="username" autocapitalize="off" required') + fld('Password', 'pass', 'type="password" autocomplete="current-password" required'), 'Log in');
    view.innerHTML = head('Control room', 'Admin Panel', 'Everything in one place. Edits sync to the Google Sheet.', s) +
      '<div class="row noprint" style="margin-bottom:14px" id="aActions"></div>' +
      '<div class="subtabs" id="aTabs">' + TABS.map(function (t) { return '<button data-tab="' + t[0] + '" class="' + (A.tab === t[0] ? 'on' : '') + '">' + t[1] + '</button>'; }).join('') + '</div>' +
      '<div id="aBody"><div class="loading"><span class="spin dark"></span></div></div>';
    view.onclick = function (e) { adminClick(e, s); };
    view.oninput = view.onchange = function (e) {
      var t = e.target;
      if (t.dataset.f) { A.F[t.dataset.f] = t.value; paintAdminList(); return; }
      if (t.dataset.aq != null) { A.q = t.value; paintAdminList(); return; }
      if (t.id === 'resProg') { A.resProg = t.value; paintAdminList(); return; }
      if (e.type === 'change' && t.dataset.entry) setScreening(t, s);
      if (e.type === 'change' && t.dataset.minfor) {
        t.disabled = true;
        api('setSetting', { token: s.token, key: 'min:' + t.dataset.minfor, value: t.value }).then(function (r) { t.disabled = false; if (!r.ok) return toast(r.error, true); toast(t.dataset.minfor + ': ' + r.value + ' min per child'); loadData(s).then(paintAdminList); });
      }
    };
    loadData(s).then(paintAdmin);
    every(function () { loadData(s).then(function () { if (!editingIn($('#aBody'))) paintAdminList(); else updateBadges(); }); });
  }
  function paintAdmin() {
    if (!D || !$('#aBody')) return;
    $('#aActions').innerHTML = (D.sheetUrl ? '<a class="btn ghost sm" href="' + esc(D.sheetUrl) + '" target="_blank" rel="noopener">Open Google Sheet ↗</a>' : '') +
      '<button class="btn gold sm" data-downloads="1">⬇ Downloads</button><button class="btn ghost sm" data-export="1">Export this tab (CSV)</button><button class="btn ghost sm" data-refresh="1">Refresh</button>' +
      '<button class="btn sm gold" data-draw="1">🎡 Lucky Draw</button>' +
      '<button class="btn sm ' + (AB.regOpen() ? 'gold' : 'ghost') + '" data-regtoggle="1">' + (AB.regOpen() ? '🔓 Registration OPEN — close it' : '🔒 Registration closed — open it') + '</button>' +
      (AB.regOpen() ? '' : '<a class="btn ghost sm" href="#register">+ Add a student (admin)</a>') +
      '<button class="btn sm danger" data-resetevent="1">Reset marks &amp; status for event day</button>' +
      (DEMO ? '<span class="grow"></span><button class="btn sm gold" data-seed="1">Load sample data</button><button class="btn sm danger" data-reset="1">Reset demo</button>' : '');
    $$('#aTabs button').forEach(function (b) { b.classList.toggle('on', b.dataset.tab === A.tab); });
    var b = $('#aBody');
    if (A.tab === 'overview') b.innerHTML = '<div id="aList"></div>';
    else if (A.tab === 'entries') b.innerHTML = catSeg(A.F.cat, 'aCat') + entryToolbar(A.F) + '<p class="count" id="aCount"></p><div id="aList"></div>';
    else if (A.tab === 'programs') b.innerHTML = catSeg(A.F.cat, 'aCat') + secSeg(A.F.gender, 'aSec') + '<div class="toolbar t3"><select class="in" id="resProg">' + progOpts(A.resProg, 'All programs') + '</select></div><div id="aList"></div>';
    else if (A.tab === 'results') b.innerHTML = catSeg(A.F.cat, 'aCat') + secSeg(A.F.gender, 'aSec') + '<div class="toolbar t3"><select class="in" id="resProg">' + progOpts(A.resProg, 'All programs') + '</select></div><div id="aList"></div>';
    else b.innerHTML = (A.tab === 'regs' ? secSeg(A.F.gender, 'aSec') : A.tab === 'scores' ? catSeg(A.F.cat, 'aCat') : '') + '<div class="toolbar t3"><input class="in search" type="search" data-aq="1" placeholder="Search…" value="' + esc(A.q) + '"></div><p class="count" id="aCount"></p><div id="aList"></div>';
    paintAdminList();
  }
  function table(cols, rows) {
    return '<div class="tablewrap"><table><thead><tr>' + cols.map(function (c) { return '<th>' + c + '</th>'; }).join('') + '</tr></thead><tbody>' +
      (rows.length ? rows.join('') : '<tr><td colspan="' + cols.length + '" class="muted" style="text-align:center;padding:30px">Nothing here yet.</td></tr>') + '</tbody></table></div>';
  }
  function match(obj, q) { q = q.trim().toLowerCase(); if (!q) return true; return Object.keys(obj).some(function (k) { return String(obj[k]).toLowerCase().indexOf(q) >= 0; }); }
  function setCount(n, w) { var c = $('#aCount'); if (c) c.textContent = n + ' ' + w; }
  function paintAdminList() {
    var el = $('#aList'); if (!el || !D) return;
    var regs = D.registrations || [], as = D.assignments || [], sc = D.scores || [];
    if (A.tab === 'overview') {
      var pres = regs.filter(function (r) { return r.checkin === AB.PRESENT; }).length;
      var res = AB.computeResults(as, sc);
      el.innerHTML = '<div class="stats">' +
        [[regs.length, 'Students'], [regs.filter(function (r) { return r.gender === 'Boys'; }).length, 'Boys'], [regs.filter(function (r) { return r.gender === 'Girls'; }).length, 'Girls'],
          [pres, 'Checked in', 'g'], [regs.length - pres, 'Not present', 'r'], [as.length, 'Program entries'],
          [as.filter(function (a) { return a.screening === 'Selected for Program'; }).length, 'Selected'], [sc.length, 'Marks submitted', 'y'], [res.length, 'Results live']]
          .map(function (x) { return '<div class="stat ' + (x[2] || '') + '"><b>' + x[0] + '</b><span>' + x[1] + '</span></div>'; }).join('') + '</div>' +
        '<h3 style="margin:6px 0 10px">Entries by program</h3>' +
        table(['Program', 'Category', 'Boys', 'Girls', 'Present', 'Selected', 'Scored', 'Time', 'Judges'], AB.allPrograms().map(function (p) {
          var e = as.filter(function (a) { return a.program === p; }); if (!e.length) return null;
          var ps = sc.filter(function (x) { return x.program === p; });
          var judges = {}; ps.forEach(function (x) { judges[x.judge] = 1; });
          var scored = {}; ps.forEach(function (x) { scored[x.chest] = 1; });
          return '<tr><td><b>' + esc(p) + '</b></td><td>' + catPill(AB.categoryOf(p)) + '</td><td class="num">' + e.filter(function (a) { return a.gender === 'Boys'; }).length + '</td><td class="num">' + e.filter(function (a) { return a.gender === 'Girls'; }).length +
            '</td><td class="num">' + e.filter(function (a) { return a.checkin === AB.PRESENT; }).length + '</td><td class="num">' + e.filter(function (a) { return a.screening === 'Selected for Program'; }).length +
            '</td><td class="num">' + Object.keys(scored).length + ' / ' + e.length + '</td><td class="num">' + fmtMin(e.length * AB.minutesFor(p)) + '</td><td>' + esc(Object.keys(judges).join(', ')) + '</td></tr>';
        }).filter(Boolean));
    } else if (A.tab === 'regs') {
      var list = regs.filter(function (r) { return match(r, A.q) && (!A.F.gender || AB.sectionOf(r) === A.F.gender); }).sort(function (a, b) { return Number(a.chest) - Number(b.chest); });
      setCount(list.length, 'students');
      el.innerHTML = table(['Chest', 'Name', 'Gender', 'Class', 'Group', 'Phone', 'Sports', 'Arts', 'Check-in', 'Notes', ''], list.map(function (r) {
        return '<tr><td><span class="chest">' + esc(r.chest) + '</span></td><td><b>' + esc(r.name) + '</b><div style="margin-top:4px">' + progPill(r.chest) + '</div><div class="small muted">' + esc(r.ts) + '</div></td><td>' + esc(r.gender) + '</td><td>' + esc(r.cls) + '</td><td>' + esc(shortGroup(r.group)) + '</td><td>' + esc(r.phone) + '</td>' +
          '<td class="small">' + esc(r.sports) + '</td><td class="small">' + esc(r.arts) + '</td><td><button class="btn sm ghost" data-toggle="' + esc(r.chest) + '" style="padding:2px 4px;box-shadow:none">' + ci(r.chest, r.checkin) + '</button></td>' +
          '<td class="small" style="white-space:pre-line;max-width:220px">' + esc(r.notes) + '</td>' +
          '<td style="white-space:nowrap"><button class="btn sm ghost" data-edit="' + esc(r.chest) + '">Edit</button> <button class="btn sm danger" data-del="' + esc(r.chest) + '">Delete</button></td></tr>';
      }));
    } else if (A.tab === 'entries') {
      var en = filterEntries(A.F);
      setCount(en.length, 'entries');
      el.innerHTML = table(['Entry', 'Chest', 'Name', 'Gender', 'Class', 'Group', 'Program', 'Check-in', 'Screening', 'By'], en.map(function (a) {
        return '<tr><td>' + esc(a.entry) + '</td><td><span class="chest">' + esc(a.chest) + '</span></td><td><b>' + esc(a.name) + '</b></td><td>' + esc(a.gender) + '</td><td>' + esc(a.cls) + '</td><td>' + esc(shortGroup(a.group)) + '</td>' +
          '<td><span class="pill cat-' + esc(a.category) + '">' + esc(a.program) + '</span></td><td>' + ci(a.chest, a.checkin) + '</td>' +
          '<td><select class="pill-sel st-' + stIdx(a.screening) + '" data-entry="' + esc(a.entry) + '">' + opts(AB.SCREENING, a.screening) + '</select></td><td class="small muted">' + esc(a.screenedBy) + '</td></tr>';
      }));
    } else if (A.tab === 'scores') {
      var sl = sc.filter(function (x) { return match(x, A.q) && AB.categoryOf(x.program) === A.F.cat; }).sort(function (a, b) { return a.program.localeCompare(b.program) || Number(a.chest) - Number(b.chest); });
      setCount(sl.length, 'marks');
      el.innerHTML = table(['Program', 'Group', 'Chest', 'Name', 'Judge', 'Score', 'Remarks', 'Time', ''], sl.map(function (x, i) {
        return '<tr><td>' + esc(x.program) + '</td><td>' + esc(shortGroup(x.group)) + '</td><td><span class="chest">' + esc(x.chest) + '</span> ' + ci(x.chest, checkinOf(x.chest)) + '</td><td>' + esc(x.name) + '</td><td>' + esc(x.judge) + '</td><td class="num"><b>' + esc(x.score) + '</b></td><td class="small">' + esc(x.remarks) + '</td><td class="small muted">' + esc(x.ts) + '</td>' +
          '<td style="white-space:nowrap"><button class="btn sm ghost" data-editscore="' + i + '">Edit</button> <button class="btn sm danger" data-delscore="' + i + '">Delete</button></td></tr>';
      }));
      A._scoreList = sl;
    } else if (A.tab === 'judges') {
      var logs = (D.staffLogs || []).filter(function (l) { return l.role === 'Judge'; });
      var codes = D.judgeCodes || [];
      setCount(codes.length, 'programs');
      el.innerHTML = '<p class="muted small" style="margin:0 0 10px">Give each judge only the code for their program. Only Admin can see this page.</p>' +
        table(['Program', 'Judge code', 'Judges logged in', ''], AB.codeKeys().filter(function (p) { return !A.q || p.toLowerCase().indexOf(A.q.toLowerCase()) >= 0; }).map(function (p) {
          var c = codes.filter(function (x) { return x.program === p; })[0];
          var sports = p === AB.ALL_SPORTS;
          var who = {}; logs.forEach(function (l) { var lp = String(l.detail || '').replace('Program: ', ''); if (AB.codeKey(lp) === p) who[l.name + (sports ? ' (' + lp + ')' : '')] = l.ts; });
          var names = Object.keys(who);
          return '<tr><td><b>' + esc(p) + '</b><div class="small muted">' + (sports ? 'One code for every sports event: ' + esc(AB.SPORTS.concat(AB.CUSTOM_SPORTS).join(', ')) : esc(AB.categoryOf(p)) + ' · ' + esc(AB.gendersFor(p).join(', '))) + '</div></td>' +
            '<td><span class="chest" style="min-width:90px;letter-spacing:2px">' + esc(c ? c.code : '—') + '</span></td>' +
            '<td class="small">' + (names.length ? names.map(function (n) { return '<div><b>' + esc(n) + '</b> <span class="muted">· last ' + esc(String(who[n]).slice(5, 16)) + '</span></div>'; }).join('') : '<span class="muted">No judge yet</span>') + '</td>' +
            '<td><button class="btn sm ghost" data-newcode="' + esc(p) + '">New code</button></td></tr>';
        }));
    } else if (A.tab === 'programs') {
      var progRows = AB.allPrograms().filter(function (p) { return AB.categoryOf(p) === A.F.cat && (!A.resProg || p === A.resProg); }).map(function (p) {
        var n = as.filter(function (a) { return a.program === p && (!A.F.gender || AB.sectionOf(a) === A.F.gender); }).length, mn = AB.minutesFor(p);
        return '<tr><td><b>' + esc(p) + '</b></td><td class="num">' + n + '</td>' +
          '<td><input class="in" type="number" min="0.5" max="120" step="0.5" value="' + esc(mn) + '" data-minfor="' + esc(p) + '" style="width:80px;min-height:36px;padding:4px 8px"></td>' +
          '<td class="num"><b>' + fmtMin(n * mn) + '</b></td><td><button class="btn sm ghost" data-rename="' + esc(p) + '">Rename</button></td></tr>';
      });
      el.innerHTML = programStatusHtml(AB.programList(as, sc, D.programStatus || []), { gender: A.F.gender, program: A.resProg, cat: A.F.cat }, true) +
        '<h3 style="margin:22px 0 4px">Program names &amp; time</h3><p class="muted small" style="margin:0 0 10px">Minutes per child (default ' + AB.DEFAULT_MINUTES + ') × entries = total time. Rename changes the name everywhere (entries, marks, judge codes, downloads).</p>' +
        table(['Program', 'Entries', 'Min per child', 'Total time', ''], progRows);
    } else if (A.tab === 'results') {
      var rs = AB.computeResults(as, sc).filter(function (b) { return b.category === A.F.cat && (!A.resProg || b.program === A.resProg) && (!A.F.gender || b.gender === A.F.gender); });
      A._results = rs;
      el.innerHTML = rs.length ? rs.map(function (b) {
        return '<div class="row" style="margin:18px 0 8px;gap:10px"><h3 class="grow">' + esc(b.program) + ' · ' + esc(b.gender) + ' · ' + esc(b.group) + '</h3>' + doneBtn(b.program, b.gender, b.group) + '</div>' +
          table(['Rank', 'Chest', 'Name', 'Class', 'Average', 'Total', 'Judges'], b.entries.map(function (e) {
            return '<tr><td>' + (e.rank <= 3 ? '<span class="medal m' + e.rank + '" style="width:26px;height:26px;font-size:12px">' + e.rank + '</span>' : e.rank) + '</td><td><span class="chest">' + esc(e.chest) + '</span></td><td><b>' + esc(e.name) + '</b></td><td>' + esc(e.cls) + '</td><td class="num"><b>' + e.avg + '</b></td><td class="num">' + e.total + '</td><td class="num">' + e.judges + '</td></tr>';
          }));
      }).join('') : '<div class="empty">No marks submitted yet.</div>';
    } else if (A.tab === 'logs') {
      var lg = (D.staffLogs || []).filter(function (x) { return match(x, A.q); }).slice().reverse();
      setCount(lg.length, 'logins');
      el.innerHTML = table(['Role', 'Name', 'Phone', 'Login time', 'Detail'], lg.map(function (x) {
        return '<tr><td><span class="pill">' + esc(x.role) + '</span></td><td><b>' + esc(x.name) + '</b></td><td>' + esc(x.phone) + '</td><td>' + esc(x.ts) + '</td><td class="small">' + esc(x.detail) + '</td></tr>';
      }));
    }
  }
  function adminClick(e, s) {
    var ac = pickCat(e, 'aCat'); if (ac) { A.F.cat = ac; A.F.program = ''; A.resProg = ''; paintAdmin(); return; }
    var t, sc = pickSec(e, 'eSec');
    if (sc == null) sc = pickSec(e, 'aSec');
    if (sc != null) { A.F.gender = sc; paintAdminList(); return; }
    if ((t = e.target.closest('[data-tab]'))) { A.tab = t.dataset.tab; A.q = ''; paintAdmin(); return; }
    if (e.target.closest('[data-refresh]')) { loadData(s).then(paintAdmin); return; }
    if (e.target.closest('[data-downloads]')) { openDownloads(true); return; }
    if (e.target.closest('[data-export]')) { exportTab(); return; }
    if (e.target.closest('[data-seed]')) { window.ABDemo.seed(); toast('Sample data loaded'); loadData(s).then(paintAdmin); return; }
    if (e.target.closest('[data-reset]')) {
      if (!confirm('Delete ALL demo data in this browser?')) return;
      window.ABDemo.reset(); sessions = {}; store.set('sessions', {}); D = null; toast('Demo data cleared'); route(); return;
    }
    if ((t = e.target.closest('[data-newcode]'))) {
      var prog = t.dataset.newcode;
      if (!confirm('Give "' + prog + '" a new judge code?\nThe old code stops working for new logins.')) return;
      busy(t, true, '');
      api('setJudgeCode', { token: s.token, program: prog }).then(function (r) {
        busy(t, false);
        if (!r.ok) { toast(r.error, true); return; }
        toast(prog + ' · new code ' + r.code); loadData(s).then(paintAdminList);
      });
      return;
    }
    if ((t = e.target.closest('[data-regtoggle]'))) {
      var open = !AB.regOpen();
      if (!confirm((open ? 'OPEN' : 'CLOSE') + ' public registration?')) return;
      busy(t, true, '');
      api('setSetting', { token: s.token, key: 'regOpen', value: open ? 'yes' : 'no' }).then(function (r) { busy(t, false); if (!r.ok) return toast(r.error, true); toast('Registration ' + (open ? 'opened' : 'closed')); loadData(s).then(paintAdmin); });
      return;
    }
    if (e.target.closest('[data-ai]')) { openAI(s); return; }
    if ((t = e.target.closest('[data-resetevent]'))) {
      var nS = (D.scores || []).length, nP = (D.programStatus || []).length, nD = (D.assignments || []).filter(function (a) { return a.done; }).length;
      if (!confirm('Reset for event day?\n\nThis clears ' + nS + ' marks, ' + nP + ' program statuses and ' + nD + ' per-child "Completed" marks. Every program goes back to "Not started".\nA copy is kept in the Reset_Backup tab of the Google Sheet.')) return;
      var withCi = confirm('Also set every student back to "Not Present" (clear check-ins)?\nOK = yes, clear check-ins too · Cancel = keep check-ins');
      busy(t, true, '');
      api('resetEvent', { token: s.token, checkins: withCi }).then(function (r) {
        busy(t, false); if (!r.ok) return toast(r.error, true);
        toast('Reset done: ' + r.scores + ' marks, ' + r.statuses + ' statuses, ' + r.done + ' completed marks' + (withCi ? ', ' + r.checkins + ' check-ins' : '') + ' cleared');
        loadData(s).then(paintAdmin);
      });
      return;
    }
    if ((t = e.target.closest('[data-rename]'))) {
      var from = t.dataset.rename, to = prompt('New name for "' + from + '":', from);
      if (to == null || !to.trim() || to.trim() === from) return;
      busy(t, true, '');
      api('renameProgram', { token: s.token, from: from, to: to.trim() }).then(function (r) { busy(t, false); if (!r.ok) return toast(r.error, true); toast('Renamed to ' + r.to); if (A.resProg === from) A.resProg = r.to; loadData(s).then(paintAdmin); });
      return;
    }
    if ((t = e.target.closest('[data-toggle]'))) { toggleCheckin(t, s); return; }
    if ((t = e.target.closest('[data-edit]'))) { editReg(t.dataset.edit, s); return; }
    if ((t = e.target.closest('[data-del]'))) {
      var r = D.registrations.filter(function (x) { return String(x.chest) === t.dataset.del; })[0];
      if (!confirm('Delete chest ' + r.chest + ' — ' + r.name + '?\nThis removes the registration, all program entries and all marks. It cannot be undone.')) return;
      api('deleteReg', { token: s.token, chest: r.chest }).then(function (x) { if (!x.ok) return toast(x.error, true); toast('Deleted chest ' + r.chest); loadData(s).then(paintAdmin); });
      return;
    }
    if ((t = e.target.closest('[data-editscore]'))) {
      var ms = A._scoreList[Number(t.dataset.editscore)];
      var nv = prompt('New score for chest ' + ms.chest + ' in ' + ms.program + ' (judge: ' + ms.judge + ')\nEnter 0–100:', ms.score);
      if (nv == null || nv === '' || String(nv) === String(ms.score)) return;
      var num = Number(nv);
      if (isNaN(num) || num < 0 || num > 100) { toast('Score must be between 0 and 100.', true); return; }
      busy(t, true, '');
      api('score', { token: s.token, program: ms.program, judgeName: ms.judge, entries: [{ chest: ms.chest, score: num, remarks: ms.remarks, team: ms.team }] }).then(function (x) {
        busy(t, false);
        if (!x.ok) return toast(x.error, true);
        toast('Chest ' + ms.chest + ' · ' + ms.program + ' → ' + num); loadData(s).then(paintAdmin);
      });
      return;
    }
    if ((t = e.target.closest('[data-delscore]'))) {
      var m = A._scoreList[Number(t.dataset.delscore)];
      if (!confirm('Delete ' + m.judge + '\'s mark (' + m.score + ') for chest ' + m.chest + ' in ' + m.program + '?')) return;
      api('deleteScore', { token: s.token, program: m.program, chest: m.chest, judge: m.judge }).then(function (x) { if (!x.ok) return toast(x.error, true); toast('Mark deleted'); loadData(s).then(paintAdmin); });
    }
  }
  /** Admin AI box: type a request → Claude proposes changes → admin ticks and confirms → changes run with the normal rules. */
  function openAI(s) {
    var m = document.createElement('div'); m.className = 'modal'; var plan = [];
    m.innerHTML = '<div class="card" style="max-width:640px"><div class="row" style="margin-bottom:10px"><h3 class="grow">✨ Ask AI</h3><button type="button" class="btn sm ghost" data-close="1">Close</button></div>' +
      '<p class="hint" style="margin:0 0 10px">Type what you want in plain words (English or Malayalam). Examples: <i>"Mark Girls Quran Recitation Sub Junior as happening"</i>, <i>"Change chest 112 to Class 4"</i>, <i>"Set 5 minutes per child for Speech"</i>, <i>"Who has not checked in from Class 3?"</i>. ' +
      'Nothing changes until you tick and confirm. It cannot delete students or marks.</p>' +
      '<textarea class="in" id="aiQ" rows="3" maxlength="2000" placeholder="What should change?" style="width:100%"></textarea>' +
      '<div class="row" style="margin-top:10px"><span class="grow"></span><button type="button" class="btn gold" id="aiGo">Ask</button></div><div id="aiOut" style="margin-top:12px"></div></div>';
    document.body.appendChild(m); $('#aiQ', m).focus();
    var out = $('#aiOut', m);
    var showPlan = function (r) {
      plan = r.actions || [];
      out.innerHTML = (r.reply ? '<div class="notice info" style="margin:0 0 10px;white-space:pre-wrap">' + esc(r.reply) + '</div>' : '') +
        (plan.length ? '<div class="row" style="margin-bottom:6px"><b class="grow">' + plan.length + ' change' + (plan.length > 1 ? 's' : '') + ' proposed — tick the ones to make</b></div>' +
          plan.map(function (a, i) {
            return '<label class="pick on" style="min-height:40px;padding:8px 10px;font-size:13.5px;margin-bottom:6px;display:flex;gap:8px;align-items:flex-start' + (a.bad ? ';opacity:.5' : '') + '"><input type="checkbox" data-aipick="' + i + '"' + (a.bad ? ' disabled' : ' checked') + '>' +
              '<span><b>' + esc(a.description || a.type) + '</b><br><span class="small muted">' + esc(a.type) + (a.bad ? ' · could not be read, skipped' : '') + '</span></span></label>';
          }).join('') + '<div class="row" style="margin-top:10px"><span class="grow"></span><button type="button" class="btn gold" id="aiApply">Confirm &amp; apply</button></div>' : '');
    };
    var ask = function () {
      var q = $('#aiQ', m).value.trim(), b = $('#aiGo', m); if (q.length < 3) { toast('Type what you want first.', true); return; }
      busy(b, true, 'Thinking…'); out.innerHTML = '<div class="small muted">Reading the event data… this can take up to a minute.</div>';
      api('aiPlan', { token: s.token, prompt: q }).then(function (r) {
        busy(b, false);
        if (!r.ok) { out.innerHTML = '<div class="notice" style="margin:0">' + esc(r.error) + '</div>'; if (r.auth) { m.remove(); setSession('admin', null); route(); } return; }
        showPlan(r);
      });
    };
    var apply = function (b) {
      var pick = plan.filter(function (a, i) { var c = $('[data-aipick="' + i + '"]', m); return c && c.checked && !a.bad; });
      if (!pick.length) { toast('Tick at least one change.', true); return; }
      if (!confirm('Make ' + pick.length + ' change' + (pick.length > 1 ? 's' : '') + ' now?')) return;
      busy(b, true, 'Applying…');
      api('aiApply', { token: s.token, actions: pick }).then(function (r) {
        busy(b, false);
        if (!r.ok) { toast(r.error, true); return; }
        out.innerHTML = '<b>' + r.done + ' of ' + r.results.length + ' done</b>' + r.results.map(function (x) {
          return '<div class="small" style="margin-top:6px;color:' + (x.ok ? 'var(--ok)' : 'var(--danger,#b42318)') + '">' + (x.ok ? '✓ ' : '✗ ') + esc(x.description || x.type) + (x.ok ? '' : ' — ' + esc(x.error)) + '</div>';
        }).join('');
        loadData(s).then(function () { if (current() === 'admin') paintAdmin(); });
      });
    };
    m.onclick = function (e) {
      if (e.target === m || e.target.closest('[data-close]')) { m.remove(); return; }
      if (e.target.closest('#aiGo')) { ask(); return; }
      var b = e.target.closest('#aiApply'); if (b) apply(b);
    };
    m.onkeydown = function (e) { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && e.target.id === 'aiQ') ask(); };
  }
  function editReg(chest, s) {
    var r = D.registrations.filter(function (x) { return String(x.chest) === String(chest); })[0];
    var m = document.createElement('div'); m.className = 'modal';
    m.innerHTML = '<form class="card" id="editForm"><div class="row" style="margin-bottom:14px"><span class="chest">' + esc(r.chest) + '</span><h3 class="grow">Edit registration</h3><button type="button" class="btn sm ghost" data-close>Close</button></div>' +
      '<div class="field"><label class="f">Full name</label><input class="in" name="name" value="' + esc(r.name) + '"></div>' +
      '<div class="field"><label class="f">Parent phone</label><input class="in" name="phone" type="tel" value="' + esc(r.phone) + '"></div>' +
      '<div class="grid2"><div class="field"><label class="f">Class</label><select class="in" name="cls">' + opts(AB.CLASSES, r.cls) + '</select></div>' +
      '<div class="field"><label class="f">Group</label><select class="in" name="group">' + opts(AB.GROUPS, r.group) + '</select></div></div>' +
      '<div id="editItems"></div>' +
      '<div class="field"><label class="f">Volunteer notes</label><textarea class="in" name="notes" rows="3">' + esc(r.notes) + '</textarea></div>' +
      '<p class="hint">Gender can\'t be changed. Removing an item also removes its marks.</p><div id="editErr"></div>' +
      '<div class="row" style="justify-content:flex-end"><button type="button" class="btn ghost" data-close>Cancel</button><button class="btn" type="submit">Save changes</button></div></form>';
    document.body.appendChild(m);
    var pick = { sports: AB.splitItems(r.sports), arts: AB.splitItems(r.arts) }, typed = { sports: [], arts: [] }, MAX = AB.STAFF_MAX;
    var paintItems = function () {
      var cls = $('[name=cls]', m).value, raw = AB.isRawdha(cls), al = AB.artsFor(r.gender, cls).concat(AB.CUSTOM_ARTS);
      if (r.gender !== 'Boys' || raw) { pick.sports = []; typed.sports = []; }
      pick.arts = pick.arts.filter(function (x) { return al.indexOf(x) >= 0 || typed.arts.indexOf(x) >= 0; });
      var box = function (cat, list, title) {
        var sel = pick[cat], full = sel.length >= MAX;
        list = list.concat(typed[cat].filter(function (x) { return list.indexOf(x) < 0; }), sel.filter(function (x) { return list.indexOf(x) < 0 && typed[cat].indexOf(x) < 0; }));
        return '<div class="cathead" style="margin:12px 0 8px"><h3 style="font-size:14px">' + title + '</h3><span class="counter' + (full ? ' full' : '') + '">' + sel.length + ' / ' + MAX + '</span></div><div class="picks">' +
          list.map(function (it) { var on = sel.indexOf(it) >= 0, off = !on && full;
            return '<label class="pick' + (on ? ' on' : '') + (off ? ' off' : '') + '" style="min-height:42px;padding:8px 10px;font-size:13px"><input type="checkbox" data-ecat="' + cat + '" data-eitem="' + esc(it) + '"' + (on ? ' checked' : '') + (off ? ' disabled' : '') + '>' + esc(it) + '</label>';
          }).join('') + '</div>' +
          '<div class="row" style="gap:8px;margin-top:8px"><input class="in grow" data-other="' + cat + '" maxlength="60" placeholder="Other ' + (cat === 'sports' ? 'sports' : 'arts') + ' item (not in the list)"' + (full ? ' disabled' : '') + '>' +
          '<button type="button" class="btn sm ghost" data-otheradd="' + cat + '"' + (full ? ' disabled' : '') + '>+ Add</button></div>';
      };
      $('#editItems', m).innerHTML = (r.gender === 'Boys' && !raw ? box('sports', AB.SPORTS.concat(AB.CUSTOM_SPORTS), 'Sports items') : '') + box('arts', al, 'Arts items') +
        '<p class="hint" style="margin-top:8px">Teachers can give up to ' + MAX + ' items in each. Use <b>Other</b> for a program that is not listed — it is added to the program list for everyone.</p>';
    };
    var addOther = function (cat) {
      var inp = $('[data-other="' + cat + '"]', m); if (!inp) return;
      var n = inp.value.replace(/[,|]/g, ' ').replace(/\s+/g, ' ').trim();
      if (n.length < 2) { toast('Type the program name first.', true); inp.focus(); return; }
      var hit = AB.allPrograms().concat(typed.sports, typed.arts).filter(function (x) { return x.toLowerCase() === n.toLowerCase(); })[0];
      if (hit && AB.allPrograms().indexOf(hit) >= 0 && (AB.categoryOf(hit) === 'Sports') !== (cat === 'sports')) { toast('"' + hit + '" is already a ' + AB.categoryOf(hit) + ' program.', true); return; }
      n = hit || n;
      if (pick[cat].length >= MAX) return;
      if (AB.allPrograms().indexOf(n) < 0 && typed[cat].indexOf(n) < 0) typed[cat].push(n);
      if (pick[cat].indexOf(n) < 0) pick[cat].push(n);
      paintItems();
    };
    paintItems();
    m.onchange = function (e) {
      if (e.target.name === 'cls') { paintItems(); return; }
      var c = e.target.dataset.ecat; if (!c) return;
      if (e.target.checked && pick[c].length < MAX && pick[c].indexOf(e.target.dataset.eitem) < 0) pick[c].push(e.target.dataset.eitem);
      if (!e.target.checked) pick[c] = pick[c].filter(function (x) { return x !== e.target.dataset.eitem; });
      paintItems();
    };
    m.onkeydown = function (e) { if (e.key === 'Enter' && e.target.dataset.other) { e.preventDefault(); addOther(e.target.dataset.other); } };
    m.onclick = function (e) {
      if (e.target === m || e.target.closest('[data-close]')) { m.remove(); return; }
      var oa = e.target.closest('[data-otheradd]'); if (oa) addOther(oa.dataset.otheradd);
    };
    $('#editForm').onsubmit = function (e) {
      e.preventDefault();
      var patch = {}; $$('[name]', m).forEach(function (el) { patch[el.name] = el.value; });
      patch.sports = pick.sports; patch.arts = pick.arts;
      var fresh = typed.sports.concat(typed.arts).filter(function (x) { return pick.sports.concat(pick.arts).indexOf(x) >= 0; });
      if (fresh.length && !confirm('Add new program' + (fresh.length > 1 ? 's' : '') + ': ' + fresh.join(', ') + '?\nIt will be added to the program list (judges, results and downloads).')) return;
      var before = AB.splitItems(r.sports).concat(AB.splitItems(r.arts)), after = pick.sports.concat(pick.arts);
      var gone = before.filter(function (x) { return after.indexOf(x) < 0; });
      if (gone.length && !confirm('Remove ' + gone.join(', ') + ' from chest ' + r.chest + '?\nAny marks for these items will also be removed.')) return;
      var btn = $('button[type=submit]', m); busy(btn, true);
      api('updateReg', { token: s.token, chest: r.chest, patch: patch }).then(function (x) {
        busy(btn, false);
        if (!x.ok) { $('#editErr').innerHTML = '<div class="notice bad" style="margin-bottom:12px">' + esc(x.error) + '</div>'; return; }
        m.remove(); toast('Saved chest ' + r.chest); loadData(s).then(function () { if (current() === 'admin') paintAdmin(); else paintTeacher(); });
      });
    };
  }
  function toCSV(cols, rows) {
    var q = function (v) { v = String(v == null ? '' : v); return /[",\n\r]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; };
    return [cols.map(function (c) { return q(c[1]); }).join(',')].concat(rows.map(function (r) { return cols.map(function (c) { return q(r[c[0]]); }).join(','); })).join('\r\n');
  }
  function exportTab() {
    var map = { overview: 'Registrations', regs: 'Registrations', entries: 'Program_Assignments', scores: 'Scores', results: 'Live_Leaderboard', logs: 'Staff_Logs' };
    var tab = map[A.tab], rows;
    if (tab === 'Registrations') rows = D.registrations;
    else if (tab === 'Program_Assignments') rows = D.assignments;
    else if (tab === 'Scores') rows = D.scores;
    else if (tab === 'Staff_Logs') rows = D.staffLogs;
    else {
      rows = [];
      AB.computeResults(D.assignments, D.scores).forEach(function (b) { b.entries.forEach(function (e) { rows.push(Object.assign({ program: b.program, category: b.category, gender: b.gender, updated: '' }, e)); }); });
    }
    var blob = new Blob(['﻿' + toCSV(AB.SCHEMA[tab], rows || [])], { type: 'text/csv;charset=utf-8' });
    var a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'al-bahja-' + tab.toLowerCase() + '.csv';
    document.body.appendChild(a); a.click(); a.remove(); setTimeout(function () { URL.revokeObjectURL(a.href); }, 1500);
    toast('Exported ' + tab + ' (' + (rows || []).length + ' rows)');
  }

  var VIEWS = { stage: viewStage, draw: viewDraw, parent: viewParent, home: viewHome, register: viewRegister, scoreboard: viewScoreboard, teacher: viewTeacher, volunteer: viewVolunteer, judge: viewJudge, admin: viewAdmin };
  route();
})();
