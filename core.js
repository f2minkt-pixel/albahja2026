/*
 * Al Bahja — shared core logic.
 *
 * This exact file runs in two places:
 *   1. In the browser (demo mode, data kept in localStorage) — al-bahja-portal/core.js
 *   2. In Google Apps Script (live mode, data kept in Google Sheets) — apps-script/Core.gs
 * Keep both copies identical. No passwords live here — they are passed in via env.secrets.
 *
 * db  = { load(tab) -> [rowObj], save(tab, rows), append(tab, rows) }
 * env = { now(), uuid(), random(), withLock(fn), session:{get,put,incr}, secrets, sendMail(subject,text,html), sheetUrl() }
 */
var AB = (function () {
  'use strict';

  var CLASSES = ['CRE', 'Class 7', 'Class 6', 'Class 5', 'Class 4', 'Class 3', 'Class 2', 'Class 1', 'Rawdha 2', 'Rawdha 1'];
  var GROUPS = ['Senior (Age 14+)', 'Junior (Age 11-13)', 'Sub-Junior (Age 8-10)', 'Kids (Age 5-7)'];
  var GENDERS = ['Boys', 'Girls'];
  // Rawdha (KG): Rawdha 1 & 2. Registration is the same form; for results and viewing, Rawdha boys
  // and girls (all ages) form one combined section. Rawdha has no sports.
  var RAWDHA_CLASSES = ['Rawdha 2', 'Rawdha 1'];
  var RAWDHA_GROUP = 'Rawdha (Rawdha 1 & 2)';
  var ALL_GROUPS = GROUPS.concat([RAWDHA_GROUP]);
  var SECTIONS = ['Boys', 'Girls', 'Rawdha'];
  var PROGRAM_STATUS = ['Not started', 'Happening', 'Completed'];
  /** Old rows said "Open": that now means Not started. */
  function normStatus(v) { return v === 'Completed' ? 'Completed' : v === 'Happening' ? 'Happening' : 'Not started'; }
  var DEFAULT_MINUTES = 3; // average time per child on stage; admin can change it per program
  function isRawdha(cls) { return RAWDHA_CLASSES.indexOf(cls) >= 0; }
  /** Viewing/competition section of a registration or entry: Boys, Girls, or Rawdha (mixed). */
  function sectionOf(x) {
    if (isRawdha(x.cls)) return 'Rawdha';
    // Class 1 boys take part in arts with the girls (sports stay with the boys).
    if (x.gender === 'Boys' && x.cls === 'Class 1' && x.program && !isSport(x.program) && x.program !== ALL_SPORTS) return 'Girls';
    return x.gender;
  }
  /** Competition group: Rawdha is one combined group regardless of age group. */
  function compGroup(x) { return isRawdha(x.cls) ? RAWDHA_GROUP : x.group; }
  var SPORTS = ['Football', 'VolleyBall', 'Tug of War', 'Arm Wrestling', 'Sack Race', 'Lemon & Spoon',
    'Musical Chair (Without Music)', 'Kabaddi'];
  var ARTS_BOYS = ['Skit', 'Speech - English', 'Speech - Malayalam', 'Speech - Arabic', 'Song - Malayalam',
    'Song - Arabic', 'Group Song - Arabic', 'Group Song - Malayalam', 'Story Telling', 'Quran Recitation', 'Mime'];
  var ARTS_GIRLS = ['Islamic Speech - Malayalam', 'Islamic Speech - Arabic', 'Islamic Speech - English', 'Islamic Song - Malayalam', 'Islamic Song - Arabic', 'Islamic Song - English', 'Group Song',
    'Story Telling', 'Action Song', 'Dua', 'Hadees', 'Quran Recitation', 'Skit',
    'Quran Recitation with Translation', 'Hadees with Translation'];
  var ARTS_RAWDHA = ARTS_GIRLS.slice(); // Rawdha uses the girls' Arts list, open to boys and girls.
  // Every arts item once; boys' items keep codes A01–A11, girls-only items follow (A12+).
  var ARTS_ALL = ARTS_BOYS.concat(ARTS_GIRLS.filter(function (x) { return ARTS_BOYS.indexOf(x) < 0; }));
  var MAX_PER_CATEGORY = 3;
  var STAFF_MAX = 10; // teachers / admin may give a student more items than the public form allows
  // Programs added by teachers / admin with "Other" (kept in the Custom_Programs tab, loaded on every call).
  var CUSTOM_SPORTS = [], CUSTOM_ARTS = [];
  function setCustom(rows) {
    CUSTOM_SPORTS.length = 0; CUSTOM_ARTS.length = 0;
    (rows || []).forEach(function (r) {
      var n = String(r.program || '').trim(); if (!n || SPORTS.indexOf(n) >= 0 || ARTS_ALL.indexOf(n) >= 0) return;
      var list = r.category === 'Sports' ? CUSTOM_SPORTS : CUSTOM_ARTS;
      if (CUSTOM_SPORTS.indexOf(n) < 0 && CUSTOM_ARTS.indexOf(n) < 0) list.push(n);
    });
  }
  function isSport(program) { return SPORTS.indexOf(program) >= 0 || CUSTOM_SPORTS.indexOf(program) >= 0; }
  // Team sports: the judge puts chest numbers into teams and gives each team one score (every member gets it).
  var TEAM_SPORTS = ['Football', 'VolleyBall', 'Tug of War', 'Kabaddi'];
  var TEAM_ARTS = ['Drama Skit', 'Group Song', 'Group Song - Arabic', 'Group Song - Malayalam', 'Mime']; // judged as teams too
  function isTeam(program) { return TEAM_SPORTS.indexOf(program) >= 0 || TEAM_ARTS.indexOf(program) >= 0; }
  // Admin can rename built-in programs (Program_Names tab: original name -> new name), applied on every call.
  var LISTS = [SPORTS, ARTS_BOYS, ARTS_GIRLS, ARTS_RAWDHA, ARTS_ALL, TEAM_SPORTS, TEAM_ARTS];
  var ORIGINAL = LISTS.map(function (l) { return l.slice(); });
  function setNames(rows) {
    var map = {}; (rows || []).forEach(function (r) { var f = String(r.from || '').trim(), t = String(r.to || '').trim(); if (f && t) map[f] = t; });
    LISTS.forEach(function (l, i) { l.length = 0; ORIGINAL[i].forEach(function (n) { l.push(map[n] || n); }); });
  }
  // Settings tab (key / value): regOpen = yes|no, min:<program> = minutes per child.
  var SETTINGS = {};
  function setSettings(rows) { SETTINGS = {}; (rows || []).forEach(function (r) { if (r.key) SETTINGS[String(r.key)] = String(r.value == null ? '' : r.value); }); }
  function regOpen() { return SETTINGS.regOpen === 'yes'; }
  function minutesFor(program) { var v = Number(SETTINGS['min:' + program]); return v > 0 ? v : DEFAULT_MINUTES; }
  var SCREENING = ['Confirmed Reg', 'Screening Pending', 'Need Practice', 'Selected for Program'];
  var PRESENT = 'Present', ABSENT = 'Not Present', CHECKED_OUT = 'Checked Out';
  var POINTS = { 1: 5, 2: 3, 3: 1 };

  function programCode(program) {
    var i = SPORTS.indexOf(program);
    if (i >= 0) return 'S' + pad2(i + 1);
    i = ARTS_ALL.indexOf(program);
    if (i >= 0) return 'A' + pad2(i + 1);
    i = CUSTOM_SPORTS.indexOf(program);
    if (i >= 0) return 'XS' + pad2(i + 1);
    i = CUSTOM_ARTS.indexOf(program);
    if (i >= 0) return 'XA' + pad2(i + 1);
    return 'X';
  }
  function categoryOf(program) { return isSport(program) ? 'Sports' : 'Arts'; }
  function allPrograms() { return SPORTS.concat(CUSTOM_SPORTS, ARTS_ALL, CUSTOM_ARTS); }
  /** Which sections (Boys / Girls / Rawdha) can enter a program. */
  function gendersFor(program) {
    var g = [];
    if (isSport(program) || ARTS_BOYS.indexOf(program) >= 0 || CUSTOM_ARTS.indexOf(program) >= 0) g.push('Boys');
    if (ARTS_GIRLS.indexOf(program) >= 0 || CUSTOM_ARTS.indexOf(program) >= 0) g.push('Girls');
    if (ARTS_RAWDHA.indexOf(program) >= 0 || CUSTOM_ARTS.indexOf(program) >= 0) g.push('Rawdha');
    return g;
  }
  /** Items a student may choose. */
  function artsFor(gender, cls) { return isRawdha(cls) ? ARTS_RAWDHA : gender === 'Boys' ? ARTS_BOYS : ARTS_GIRLS; }
  function pad2(n) { return n < 10 ? '0' + n : String(n); }

  var SCHEMA = {
    Registrations: [['ts', 'Timestamp'], ['chest', 'Chest No'], ['name', 'Name'], ['gender', 'Gender'],
      ['cls', 'Class'], ['group', 'Group'], ['phone', 'Parent Phone'], ['sports', 'Sports Items'],
      ['arts', 'Arts Items'], ['checkin', 'Check-In Status'], ['notes', 'Volunteer Notes'],
      ['checkinBy', 'Checked In By'], ['checkinAt', 'Check-In Time'], ['checkoutBy', 'Checked Out By'],
      ['checkoutAt', 'Check-Out Time'], ['guests', 'People With Them']],
    Program_Assignments: [['entry', 'Entry ID'], ['chest', 'Chest No'], ['name', 'Student Name'],
      ['gender', 'Gender'], ['cls', 'Class'], ['group', 'Group'], ['program', 'Program Name'],
      ['category', 'Category'], ['screening', 'Screening Status'], ['checkin', 'Check-In Status'],
      ['screenedBy', 'Screened By'], ['done', 'Program Done'], ['doneBy', 'Done Marked By'], ['doneAt', 'Done Time'],
      ['attending', 'Attending Today'], ['attendingBy', 'Attending Set By']],
    Scores: [['program', 'Program Name'], ['group', 'Group'], ['chest', 'Chest No'], ['name', 'Student Name'],
      ['judge', 'Judge Name'], ['score', 'Score'], ['remarks', 'Remarks'], ['ts', 'Timestamp'], ['team', 'Team']],
    Live_Leaderboard: [['program', 'Program Name'], ['category', 'Category'], ['gender', 'Gender'],
      ['group', 'Group'], ['rank', 'Rank'], ['chest', 'Chest No'], ['name', 'Student Name'], ['cls', 'Class'],
      ['avg', 'Average Score'], ['total', 'Total Score'], ['judges', 'Judges'], ['updated', 'Updated']],
    Staff_Logs: [['role', 'Role'], ['name', 'Name'], ['phone', 'Phone'], ['ts', 'Login Time'], ['detail', 'Detail']],
    Program_Status: [['program', 'Program Name'], ['section', 'Section'], ['group', 'Group'], ['status', 'Status'],
      ['by', 'Marked By'], ['ts', 'Time'], ['note', 'Note']],
    Settings: [['key', 'Setting'], ['value', 'Value'], ['by', 'Changed By'], ['ts', 'Time']],
    Program_Names: [['from', 'Original Name'], ['to', 'New Name'], ['by', 'Changed By'], ['ts', 'Time']],
    Reset_Backup: [['ts', 'Reset Time'], ['by', 'Reset By'], ['tab', 'Tab'], ['row', 'Row (JSON)']],
    Judge_Codes: [['program', 'Program Name'], ['code', 'Judge Code'], ['updated', 'Updated']],
    Custom_Programs: [['program', 'Program Name'], ['category', 'Category'], ['by', 'Added By'], ['ts', 'Added']],
    Walk_Ins: [['id', 'Entry ID'], ['count', 'People'], ['note', 'Note'], ['inAt', 'Arrived'], ['inBy', 'Added By'],
      ['outAt', 'Left'], ['outBy', 'Left Marked By']],
    Parents: [['id', 'Entry ID'], ['name', 'Parent Name'], ['phone', 'Phone'], ['session', 'Session'], ['ts', 'Time']]
  };

  /** Each program has its own 6-digit judge code. Missing codes are created automatically. */
  function newCode(used, rnd) {
    for (var i = 0; i < 1000; i++) { var c = String(100000 + Math.floor(rnd() * 900000)); if (!used[c]) return c; }
    fail('Could not create a judge code.');
  }
  // All sports events share one judge code; each Arts item has its own.
  var ALL_SPORTS = 'All Sports';
  function codeKey(program) { return isSport(program) || program === ALL_SPORTS ? ALL_SPORTS : program; }
  function codeKeys() { return [ALL_SPORTS].concat(ARTS_ALL, CUSTOM_ARTS); }
  /** Programs a judge session may score: all sports events for the sports code, else just its program. */
  function judgePrograms(s) { return codeKey(s.program) === ALL_SPORTS ? SPORTS.concat(CUSTOM_SPORTS) : [s.program]; }
  function judgeCodes(db, env) {
    var rows = db.load('Judge_Codes'), keep = [], have = {}, used = {}, changed = false, sportsCode = '';
    rows.forEach(function (r) {
      if (isSport(r.program)) { if (!sportsCode) sportsCode = String(r.code); changed = true; return; } // old per-sport codes
      keep.push(r); have[r.program] = 1; used[String(r.code)] = 1;
    });
    codeKeys().forEach(function (k) {
      if (have[k]) return;
      var c = (k === ALL_SPORTS && sportsCode && !used[sportsCode]) ? sportsCode : newCode(used, env.random); used[c] = 1;
      keep.push({ program: k, code: c, updated: env.now() }); changed = true;
    });
    if (changed) db.save('Judge_Codes', keep);
    return keep;
  }
  function statusKey(program, section, group) { return program + '|' + section + '|' + group; }
  function statusMap(rows) { var m = {}; rows.forEach(function (r) { m[statusKey(r.program, r.section, r.group)] = r; }); return m; }

  // ---------- helpers ----------
  /** Full name = at least two words, each with 2+ letters (e.g. "Fathima Rahman"). */
  function isFullName(s) {
    var words = String(s || '').replace(/[.\-']/g, ' ').trim().split(/\s+/)
      .filter(function (w) { return w.replace(/[^\p{L}]/gu, '').length >= 2; });
    return words.length >= 2;
  }
  /** Name key for duplicate checks: ignores case, extra spaces and dots. */
  function nameKey(s) { return String(s || '').toLowerCase().replace(/[.]/g, ' ').replace(/\s+/g, ' ').trim(); }
  /** Letters only, lower case (e.g. "Ehan  Muhammed." -> "ehanmuhammed"). */
  function letters(s) { return String(s || '').toLowerCase().replace(/[^\p{L}]/gu, ''); }
  /** Spelling-insensitive key: letters only, doubled letters collapsed, vowels dropped (Muhammad = Muhammed = Mohamed). */
  function looseKey(s) { return letters(s).replace(/(.)\1+/gu, '$1').replace(/[aeiouy]/g, ''); }
  function editDistance(a, b) {
    if (Math.abs(a.length - b.length) > 3) return 99;
    var prev = [], cur, i, j;
    for (j = 0; j <= b.length; j++) prev[j] = j;
    for (i = 1; i <= a.length; i++) {
      cur = [i];
      for (j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = cur;
    }
    return prev[b.length];
  }
  /** Same child? Same phone and the same or nearly the same name (spelling variants, 1–2 letters different). */
  function isSameChild(r, name, phone, cls, gender) {
    // Same name (spelling-insensitive) in the same class and gender = same child, even from another parent's phone.
    if (cls && r.cls === cls && r.gender === gender && (letters(r.name) === letters(name) || (looseKey(r.name) && looseKey(r.name) === looseKey(name)))) return true;
    if (!same(normPhone(r.phone), phone)) return false;
    if (nameKey(r.name) === nameKey(name) || letters(r.name) === letters(name)) return true;
    if (looseKey(r.name) && looseKey(r.name) === looseKey(name)) return true;
    return editDistance(letters(r.name), letters(name)) <= 2;
  }
  function fail(msg) { var e = new Error(msg); e.userFacing = true; throw e; }
  function clean(s, max) { return String(s == null ? '' : s).replace(/\s+/g, ' ').trim().slice(0, max || 120); }
  function normPhone(s) { return String(s == null ? '' : s).replace(/\D/g, ''); }
  function validPhone(p) { return /^\d{9,15}$/.test(p); }
  function splitItems(s) { return String(s || '').split(',').map(function (x) { return x.trim(); }).filter(Boolean); }
  function same(a, b) { return String(a) === String(b); }
  function uniq(arr) { var o = []; (arr || []).forEach(function (x) { x = String(x); if (o.indexOf(x) < 0) o.push(x); }); return o; }
  function round2(n) { return Math.round(n * 100) / 100; }

  // Chest numbers never mix: boys 100–499, girls 500–999 (overflow: boys 1000–1499, girls 1500–1999).
  var CHEST_RANGES = { Boys: [[100, 499], [1000, 1499]], Girls: [[500, 999], [1500, 1999]] };
  function pickChest(used, rnd, gender) {
    var ranges = CHEST_RANGES[gender] || CHEST_RANGES.Boys;
    for (var r = 0; r < ranges.length; r++) {
      var lo = ranges[r][0], hi = ranges[r][1], free = [];
      for (var n = lo; n <= hi; n++) if (!used.has(String(n))) free.push(n);
      if (free.length) return free[Math.floor(rnd() * free.length)];
    }
    fail('All chest numbers for ' + gender + ' are used. Please contact the organisers.');
  }

  // ---------- results ----------
  /** Ranks every program/gender/group bucket by average judge score. */
  function computeResults(assignments, scores) {
    var byEntry = {};
    scores.forEach(function (s) {
      var k = s.program + '|' + s.chest;
      var v = Number(s.score);
      if (isNaN(v)) return;
      (byEntry[k] = byEntry[k] || []).push(v);
    });
    var buckets = {};
    assignments.forEach(function (a) {
      var list = byEntry[a.program + '|' + a.chest];
      if (!list || !list.length) return;
      var total = list.reduce(function (x, y) { return x + y; }, 0);
      var sec = sectionOf(a), grp = compGroup(a); // Rawdha boys & girls share one bucket
      var key = a.program + '|' + sec + '|' + grp;
      var b = buckets[key] = buckets[key] || { program: a.program, category: a.category || categoryOf(a.program), gender: sec, group: grp, entries: [] };
      b.entries.push({ chest: a.chest, name: a.name, cls: a.cls, group: a.group, gender: a.gender, total: round2(total), avg: round2(total / list.length), judges: list.length });
    });
    var out = Object.keys(buckets).map(function (k) { return buckets[k]; });
    out.forEach(function (b) {
      b.entries.sort(function (x, y) { return y.avg - x.avg || y.total - x.total || Number(x.chest) - Number(y.chest); });
      b.entries.forEach(function (e) {
        e.rank = 1 + b.entries.filter(function (o) { return o.avg > e.avg; }).length;
      });
    });
    out.sort(function (x, y) {
      return x.category.localeCompare(y.category) || allPrograms().indexOf(x.program) - allPrograms().indexOf(y.program) ||
        SECTIONS.indexOf(x.gender) - SECTIONS.indexOf(y.gender) || ALL_GROUPS.indexOf(x.group) - ALL_GROUPS.indexOf(y.group);
    });
    return out;
  }

  /** Class points table from (possibly filtered) result buckets. 1st=5, 2nd=3, 3rd=1. */
  function classBoard(results) {
    var t = {};
    results.forEach(function (b) {
      b.entries.forEach(function (e) {
        if (e.rank > 3) return;
        var r = t[e.cls] = t[e.cls] || { cls: e.cls, points: 0, first: 0, second: 0, third: 0 };
        r.points += POINTS[e.rank];
        r[['', 'first', 'second', 'third'][e.rank]]++;
      });
    });
    return Object.keys(t).map(function (k) { return t[k]; })
      .sort(function (a, b) { return b.points - a.points || b.first - a.first || b.second - a.second; });
  }

  /** Individual points (top performers) from result buckets. */
  function starBoard(results) {
    var t = {};
    results.forEach(function (b) {
      b.entries.forEach(function (e) {
        if (e.rank > 3) return;
        var r = t[e.chest] = t[e.chest] || { chest: e.chest, name: e.name, cls: e.cls, group: e.group, gender: e.gender, points: 0, wins: [] };
        r.points += POINTS[e.rank];
        r.wins.push(b.program + ' (' + e.rank + ')');
      });
    });
    return Object.keys(t).map(function (k) { return t[k]; }).sort(function (a, b) { return b.points - a.points; });
  }

  function rebuildLeaderboard(db, env) {
    var res = computeResults(db.load('Program_Assignments'), db.load('Scores'));
    var now = env.now(), rows = [];
    res.forEach(function (b) {
      b.entries.forEach(function (e) {
        rows.push({ program: b.program, category: b.category, gender: b.gender, group: b.group, rank: e.rank, chest: e.chest, name: e.name, cls: e.cls, avg: e.avg, total: e.total, judges: e.judges, updated: now });
      });
    });
    db.save('Live_Leaderboard', rows);
  }

  // ---------- actions ----------
  function register(db, env, p) {
    var adm = p.token && env.session.get(p.token);
    if (!regOpen() && !(adm && adm.role === 'admin')) fail('Registration is closed. Please contact the organisers.');
    var name = clean(p.name, 80), gender = p.gender, cls = p.cls, group = p.group, phone = normPhone(p.phone);
    if (!isFullName(name)) fail('Please enter the student\'s full name (first name and family name).');
    if (GENDERS.indexOf(gender) < 0) fail('Please choose Boys or Girls.');
    if (!validPhone(phone)) fail('Please enter a valid parent phone number (9–15 digits).');
    if (CLASSES.indexOf(cls) < 0) fail('Please choose the class in Madrasa.');
    if (GROUPS.indexOf(group) < 0) fail('Please choose the age group.');
    var sports = uniq(p.sports), arts = uniq(p.arts);
    if (gender === 'Girls' && sports.length) fail('Sports items are open to boys only.');
    if (isRawdha(cls) && sports.length) fail('Rawdha has Arts items only.');
    var artsList = artsFor(gender, cls);
    sports.forEach(function (s) { if (SPORTS.indexOf(s) < 0) fail('Unknown sports item: ' + s); });
    arts.forEach(function (s) { if (artsList.indexOf(s) < 0) fail('Item not available: ' + s); });
    if (sports.length > MAX_PER_CATEGORY) fail('Maximum 3 Sports items.');
    if (arts.length > MAX_PER_CATEGORY) fail('Maximum 3 Arts items.');
    if (!sports.length && !arts.length) fail('Please select at least one item.');

    var regs = db.load('Registrations');
    // No duplicates: same phone + same or nearly the same name is refused (siblings with different names are fine).
    // Exactly the same name with the same phone = same child: always refused.
    var exact = regs.filter(function (r) { return same(normPhone(r.phone), phone) && letters(r.name) === letters(name); })[0];
    if (exact) fail('"' + exact.name + '" is already registered with this phone number (Chest No ' + exact.chest + '). Duplicate registration is not allowed. ' +
      'To change items or details, please ask a teacher.');
    // Very similar name: warn the person registering and let them confirm it is a different child.
    var dup = regs.filter(function (r) { return isSameChild(r, name, phone, cls, gender); })[0];
    if (dup && !p.confirmDifferent) {
      return { ok: false, needConfirm: true, existing: { chest: dup.chest, name: dup.name, cls: dup.cls, gender: dup.gender, group: dup.group },
        error: 'A very similar registration already exists: "' + dup.name + '" (' + dup.cls + ', Chest No ' + dup.chest + ').' };
    }

    var used = {}; regs.forEach(function (r) { used[String(r.chest)] = 1; });
    var chest = pickChest({ has: function (k) { return !!used[k]; } }, env.random, gender);
    var ts = env.now();
    var reg = { ts: ts, chest: chest, name: name, gender: gender, cls: cls, group: group, phone: phone,
      sports: sports.join(', '), arts: arts.join(', '), checkin: ABSENT, notes: '', checkinBy: '', checkinAt: '' };
    var entries = sports.map(function (s) { return [s, 'Sports']; }).concat(arts.map(function (s) { return [s, 'Arts']; }))
      .map(function (x) {
        return { entry: chest + '-' + programCode(x[0]), chest: chest, name: name, gender: gender, cls: cls, group: group,
          program: x[0], category: x[1], screening: SCREENING[0], checkin: ABSENT, screenedBy: '' };
      });
    db.append('Registrations', [reg]);
    db.append('Program_Assignments', entries);

    var emailed = true;
    try {
      var lines = ['New Al Bahja registration', '', 'Chest No: ' + chest, 'Name: ' + name, 'Gender: ' + gender,
        'Class: ' + cls, 'Group: ' + group, 'Parent Phone: ' + phone,
        'Sports: ' + (sports.join(', ') || '—'), 'Arts: ' + (arts.join(', ') || '—'), '', 'Entries:'];
      entries.forEach(function (e) { lines.push('  ' + e.entry + '  ' + e.program + ' (' + e.category + ')'); });
      lines.push('', 'Registered: ' + ts);
      env.sendMail('Al Bahja Registration — Chest ' + chest + ' — ' + name, lines.join('\n'));
    } catch (e) { emailed = false; }

    return { ok: true, emailed: emailed, receipt: { reg: reg, entries: entries } };
  }

  function login(db, env, p) {
    var role = p.role, sec = env.secrets || {}, name = clean(p.name, 60), phone = normPhone(p.phone);
    var guardKey = 'fail:' + role;
    if ((env.session.incr ? env.session.incr(guardKey, 0) : 0) >= 25) fail('Too many failed attempts. Please wait 10 minutes.');
    function bad(msg) { if (env.session.incr) env.session.incr(guardKey, 1); fail(msg); }
    var sess = { role: role, name: name, phone: phone };
    var detail = '';
    if (role === 'admin') {
      if (clean(p.user) !== sec.adminUser || String(p.pass || '') !== sec.adminPass) bad('Incorrect username or password.');
      sess.name = 'Admin';
    } else if (role === 'teacher') {
      if (name.length < 2) fail('Please enter your name.');
      if (!validPhone(phone)) fail('Please enter a valid phone number.');
      if (String(p.code || '').trim() !== sec.teacherCode) bad('Incorrect special access code.');
    } else if (role === 'volunteer') {
      if (name.length < 2) fail('Please enter your name.');
      if (!validPhone(phone)) fail('Please enter a valid phone number.');
      if (sec.volunteerCode && String(p.code || '').trim() !== sec.volunteerCode) bad('Incorrect check-in code.');
    } else if (role === 'judge') {
      if (name.length < 2) fail('Please enter your name.');
      if (allPrograms().indexOf(p.program) < 0) fail('Please choose the program you are judging.');
      var jc = judgeCodes(db, env).filter(function (r) { return r.program === codeKey(p.program); })[0];
      if (!jc || String(p.code || '').trim() !== String(jc.code)) bad('Incorrect code for ' + p.program + '. Ask the organisers for this program\'s code.');
      sess.program = p.program;
      detail = 'Program: ' + p.program;
    } else fail('Unknown role.');
    var token = env.uuid();
    env.session.put(token, sess);
    db.append('Staff_Logs', [{ role: role.charAt(0).toUpperCase() + role.slice(1), name: sess.name, phone: phone, ts: env.now(), detail: detail }]);
    return { ok: true, token: token, role: role, name: sess.name, program: sess.program || '' };
  }

  function data(db, env, s) {
    var assigns = db.load('Program_Assignments');
    var out = { ok: true, role: s.role, name: s.name, program: s.program || '', customPrograms: customList(), settings: publicSettings() };
    if (s.role === 'judge') {
      // Judges see chest numbers only (blind judging), and only their own marks.
      var mine = judgePrograms(s);
      out.programs = mine;
      out.assignments = assigns.filter(function (a) { return mine.indexOf(a.program) >= 0; })
        .map(function (a) { return { entry: a.entry, chest: a.chest, name: a.name, gender: a.gender, cls: a.cls, group: a.group, program: a.program, category: a.category, screening: a.screening, checkin: a.checkin, done: a.done, doneAt: a.doneAt, attending: a.attending }; });
      out.scores = db.load('Scores').filter(function (x) { return x.judge === s.name && mine.indexOf(x.program) >= 0; });
      out.programStatus = db.load('Program_Status').filter(function (x) { return mine.indexOf(x.program) >= 0; });
      return out;
    }
    out.assignments = assigns;
    out.registrations = db.load('Registrations');
    out.programStatus = db.load('Program_Status');
    out.walkIns = db.load('Walk_Ins');
    out.parents = db.load('Parents');
    if (s.role === 'admin') {
      out.scores = db.load('Scores');
      out.staffLogs = db.load('Staff_Logs');
      out.sheetUrl = env.sheetUrl ? env.sheetUrl() : '';
      out.judgeCodes = judgeCodes(db, env);
    }
    if (s.role === 'teacher') out.scores = db.load('Scores').filter(function (x) { return x.judge === s.name; });
    return out;
  }

  function screen(db, env, s, p) {
    if (SCREENING.indexOf(p.status) < 0) fail('Unknown screening status.');
    var rows = db.load('Program_Assignments'), hit = 0;
    rows.forEach(function (r) { if (same(r.entry, p.entry)) { r.screening = p.status; r.screenedBy = s.name; hit++; } });
    if (!hit) fail('Entry not found.');
    db.save('Program_Assignments', rows);
    return { ok: true };
  }

  /** Per child: mark one entry (child + program) as Completed after they have performed, or back to Pending. */
  function markDone(db, env, s, p) {
    var rows = db.load('Program_Assignments'), hit = null;
    rows.forEach(function (r) { if (same(r.entry, p.entry)) hit = r; });
    if (!hit) fail('Entry not found.');
    if (s.role === 'judge' && judgePrograms(s).indexOf(hit.program) < 0) fail('Your judge code is not for ' + hit.program + '.');
    if (p.done) { hit.done = 'Completed'; hit.doneBy = s.name; hit.doneAt = env.now(); }
    else { hit.done = ''; hit.doneBy = ''; hit.doneAt = ''; }
    db.save('Program_Assignments', rows);
    return { ok: true, entry: hit.entry, done: hit.done, doneBy: hit.doneBy, doneAt: hit.doneAt };
  }

  /** Check In: which of the child's programs they are taking part in today (ticked = Yes, others = No). */
  function setAttending(db, env, s, p) {
    var want = {}; (p.programs || []).forEach(function (x) { want[String(x)] = 1; });
    var rows = db.load('Program_Assignments'), n = 0, yes = 0;
    rows.forEach(function (r) {
      if (!same(r.chest, p.chest)) return;
      r.attending = want[r.program] ? 'Yes' : 'No'; r.attendingBy = s.name + ' ' + env.now().slice(11, 16); n++; if (want[r.program]) yes++;
    });
    if (!n) fail('No programs found for chest ' + p.chest + '.');
    db.save('Program_Assignments', rows);
    return { ok: true, chest: p.chest, attending: yes, total: n };
  }

  /** Attendance: Not Present -> Present (check in) -> Checked Out (check out); check in again if they return. */
  /** Bulk: set one screening status on many entries in a single save. */
  function screenMany(db, env, s, p) {
    if (SCREENING.indexOf(p.status) < 0) fail('Unknown screening status.');
    var want = {}; (p.entries || []).forEach(function (e) { want[String(e)] = 1; });
    var n = Object.keys(want).length;
    if (!n) fail('Tick at least one entry.');
    if (n > 500) fail('Please change at most 500 entries at a time.');
    var rows = db.load('Program_Assignments'), hit = 0;
    rows.forEach(function (r) { if (want[String(r.entry)]) { r.screening = p.status; r.screenedBy = s.name; hit++; } });
    if (!hit) fail('Entries not found.');
    db.save('Program_Assignments', rows);
    return { ok: true, changed: hit };
  }

  /** Admin: give a program a new judge code (random, or a chosen 4–8 digit code). */
  function setJudgeCode(db, env, s, p) {
    var key = codeKey(p.program);
    if (codeKeys().indexOf(key) < 0) fail('Unknown program.');
    var rows = judgeCodes(db, env), used = {};
    rows.forEach(function (r) { if (r.program !== key) used[String(r.code)] = 1; });
    var code = p.code ? String(p.code).trim() : newCode(used, env.random);
    if (!/^\d{4,8}$/.test(code)) fail('Code must be 4 to 8 digits.');
    if (used[code]) fail('That code is already used by another program.');
    rows.forEach(function (r) { if (r.program === key) { r.code = code; r.updated = env.now(); } });
    db.save('Judge_Codes', rows);
    return { ok: true, code: code };
  }

  function checkin(db, env, s, p) {
    var status = p.status === PRESENT ? PRESENT : p.status === CHECKED_OUT ? CHECKED_OUT : ABSENT;
    var regs = db.load('Registrations'), reg = null;
    regs.forEach(function (r) {
      if (!same(r.chest, p.chest)) return;
      reg = r;
      // Once checked in, volunteers can only check out; only Admin can undo a check-in.
      if (r.checkin === PRESENT && status === ABSENT && s.role !== 'admin') fail('Chest ' + r.chest + ' is already checked in. Use Check out.');
      // Check-out is final: only Admin can change it afterwards (to fix a mistake).
      if (r.checkin === CHECKED_OUT && s.role !== 'admin') fail('Chest ' + r.chest + ' is already checked out.');
      if (status === CHECKED_OUT && r.checkin !== PRESENT) fail('Chest ' + r.chest + ' is not checked in.');
      r.checkin = status;
      if (status === PRESENT) { r.checkinBy = s.name; r.checkinAt = env.now(); r.checkoutBy = ''; r.checkoutAt = ''; }
      else if (status === CHECKED_OUT) { r.checkoutBy = s.name; r.checkoutAt = env.now(); }
      else { r.checkinBy = s.name; r.checkinAt = ''; r.checkoutBy = ''; r.checkoutAt = ''; }
    });
    if (!reg) fail('Chest number not found.');
    // Log the change with time and who did it in the notes, plus any note typed with it.
    var what = status === PRESENT ? 'Checked in' : status === CHECKED_OUT ? 'Checked out' : 'Marked not present';
    if (status === PRESENT && p.guests != null && p.guests !== '') reg.guests = guestCount(p.guests);
    var extra = clean(p.note, 300);
    var line = '[' + env.now().slice(5, 16) + ' ' + s.name + '] ' + what + (extra ? ' — ' + extra : '');
    reg.notes = reg.notes ? reg.notes + '\n' + line : line;
    db.save('Registrations', regs);
    var rows = db.load('Program_Assignments');
    rows.forEach(function (r) { if (same(r.chest, p.chest)) r.checkin = status; });
    db.save('Program_Assignments', rows);
    return { ok: true, status: status };
  }

  function guestCount(v) {
    var n = Math.floor(Number(v));
    if (isNaN(n) || n < 0 || n > 30) fail('People with them must be a number from 0 to 30.');
    return n;
  }
  /** How many people came with the child (parents, siblings not competing). Counted in the headcount while checked in. */
  function setGuests(db, env, s, p) {
    var n = guestCount(p.guests), regs = db.load('Registrations'), hit = false;
    regs.forEach(function (r) { if (same(r.chest, p.chest)) { r.guests = n; hit = true; } });
    if (!hit) fail('Chest number not found.');
    db.save('Registrations', regs);
    return { ok: true, guests: n };
  }

  /** People who came but are not registered (parents, visitors, guests of the event). Counted in the headcount until marked as left. */
  function walkIn(db, env, s, p) {
    var n = Math.floor(Number(p.count));
    if (isNaN(n) || n < 1 || n > 100) fail('Number of people must be from 1 to 100.');
    var row = { id: 'W' + String(env.uuid()).replace(/-/g, '').slice(0, 8).toUpperCase(), count: n, note: clean(p.note, 100), inAt: env.now(), inBy: s.name, outAt: '', outBy: '' };
    db.append('Walk_Ins', [row]);
    return { ok: true, walkIn: row };
  }
  function walkOut(db, env, s, p) {
    var rows = db.load('Walk_Ins'), hit = null;
    rows.forEach(function (r) { if (same(r.id, p.id)) hit = r; });
    if (!hit) fail('Entry not found.');
    if (hit.outAt) fail('Already marked as left.');
    hit.outAt = env.now(); hit.outBy = s.name;
    db.save('Walk_Ins', rows);
    return { ok: true, walkIn: hit };
  }
  function walkDelete(db, env, s, p) {
    var rows = db.load('Walk_Ins'), keep = rows.filter(function (r) { return !same(r.id, p.id); });
    if (keep.length === rows.length) fail('Entry not found.');
    db.save('Walk_Ins', keep);
    return { ok: true };
  }

  function note(db, env, s, p) {
    var text = clean(p.note, 300);
    if (!text) fail('Note is empty.');
    var regs = db.load('Registrations'), hit = false;
    regs.forEach(function (r) {
      if (same(r.chest, p.chest)) {
        hit = true;
        var line = '[' + env.now().slice(5, 16) + ' ' + s.name + '] ' + text;
        r.notes = r.notes ? r.notes + '\n' + line : line;
      }
    });
    if (!hit) fail('Chest number not found.');
    db.save('Registrations', regs);
    return { ok: true };
  }

  function score(db, env, s, p) {
    var program = s.role === 'judge' ? (p.program || s.program) : p.program;
    if (s.role === 'judge' && judgePrograms(s).indexOf(program) < 0) fail('Your judge code is not for ' + program + '.');
    var judge = s.role === 'judge' || s.role === 'teacher' ? s.name : clean(p.judgeName || 'Admin', 60);
    if (allPrograms().indexOf(program) < 0) fail('Unknown program.');
    var assigns = db.load('Program_Assignments').filter(function (a) { return a.program === program; });
    var list = (p.entries || []).filter(function (e) { return e && e.score !== '' && e.score != null; });
    if (!list.length) fail('Enter at least one score.');
    var scores = db.load('Scores'), now = env.now();
    list.forEach(function (e) {
      var a = assigns.filter(function (x) { return same(x.chest, e.chest); })[0];
      if (!a) fail('Chest ' + e.chest + ' is not registered for ' + program + '.');
      var v = Number(e.score);
      if (isNaN(v) || v < 0 || v > 100) fail('Score for chest ' + e.chest + ' must be between 0 and 100.');
      var row = { program: program, group: a.group, chest: a.chest, name: a.name, judge: judge, score: round2(v), remarks: clean(e.remarks, 200), ts: now, team: clean(e.team, 20) };
      var i = -1;
      scores.forEach(function (x, j) { if (x.program === program && same(x.chest, a.chest) && x.judge === judge) i = j; });
      if (i >= 0) scores[i] = row; else scores.push(row);
    });
    db.save('Scores', scores);
    rebuildLeaderboard(db, env);
    return { ok: true, saved: list.length };
  }

  function updateReg(db, env, s, p) {
    var patch = p.patch || {}, regs = db.load('Registrations'), reg = null;
    regs.forEach(function (r) { if (same(r.chest, p.chest)) reg = r; });
    if (!reg) fail('Chest number not found.');
    if (patch.name != null) { var n = clean(patch.name, 80); if (!isFullName(n)) fail('Please enter the full name (first name and family name).'); reg.name = n; }
    if (patch.phone != null) { var ph = normPhone(patch.phone); if (!validPhone(ph)) fail('Invalid phone.'); reg.phone = ph; }
    if (patch.cls != null) { if (CLASSES.indexOf(patch.cls) < 0) fail('Invalid class.'); reg.cls = patch.cls; }
    if (patch.group != null) { if (GROUPS.indexOf(patch.group) < 0) fail('Invalid group.'); reg.group = patch.group; }
    if (patch.notes != null) reg.notes = String(patch.notes).slice(0, 2000);
    var rows = db.load('Program_Assignments'), sc = db.load('Scores'), dropped = {};
    if (patch.sports != null || patch.arts != null) {
      var sports = uniq(patch.sports != null ? patch.sports : splitItems(reg.sports)), arts = uniq(patch.arts != null ? patch.arts : splitItems(reg.arts));
      if ((reg.gender === 'Girls' || isRawdha(reg.cls)) && sports.length) fail(isRawdha(reg.cls) ? 'Rawdha has Arts items only.' : 'Sports items are open to boys only.');
      if (sports.length > STAFF_MAX) fail('Maximum ' + STAFF_MAX + ' Sports items.');
      if (arts.length > STAFF_MAX) fail('Maximum ' + STAFF_MAX + ' Arts items.');
      // "Other": new program names typed by the teacher are created (an existing name is reused).
      sports = uniq(sports.map(function (x) { return addCustom(db, env, s, x, 'Sports'); }));
      arts = uniq(arts.map(function (x) { return addCustom(db, env, s, x, 'Arts'); }));
      var al = artsFor(reg.gender, reg.cls).concat(CUSTOM_ARTS);
      sports.forEach(function (x) { if (!isSport(x)) fail('Unknown sports item: ' + x); });
      arts.forEach(function (x) { if (al.indexOf(x) < 0) fail('Item not available: ' + x); });
      if (sports.length > STAFF_MAX) fail('Maximum ' + STAFF_MAX + ' Sports items.');
      if (arts.length > STAFF_MAX) fail('Maximum ' + STAFF_MAX + ' Arts items.');
      if (!sports.length && !arts.length) fail('Please keep at least one item.');
      var want = sports.concat(arts), have = {};
      rows.forEach(function (r) { if (same(r.chest, p.chest)) have[r.program] = 1; });
      rows = rows.filter(function (r) { if (same(r.chest, p.chest) && want.indexOf(r.program) < 0) { dropped[r.program] = 1; return false; } return true; });
      want.forEach(function (prog) {
        if (have[prog]) return;
        rows.push({ entry: reg.chest + '-' + programCode(prog), chest: reg.chest, name: reg.name, gender: reg.gender, cls: reg.cls, group: reg.group,
          program: prog, category: categoryOf(prog), screening: SCREENING[0], checkin: reg.checkin || ABSENT, screenedBy: '' });
      });
      reg.sports = sports.join(', '); reg.arts = arts.join(', ');
      sc = sc.filter(function (x) { return !(same(x.chest, p.chest) && dropped[x.program]); }); // marks for removed items go too
    }
    db.save('Registrations', regs);
    rows.forEach(function (r) { if (same(r.chest, p.chest)) { r.name = reg.name; r.cls = reg.cls; r.group = reg.group; } });
    db.save('Program_Assignments', rows);
    sc.forEach(function (r) { if (same(r.chest, p.chest)) { r.name = reg.name; r.group = reg.group; } });
    db.save('Scores', sc);
    stripRawdhaSports(db);
    rebuildLeaderboard(db, env);
    return { ok: true };
  }

  /** Return the program to use for a picked/typed item; a new name becomes a custom program (Arts or Sports). */
  function addCustom(db, env, s, item, cat) {
    var n = clean(String(item || '').replace(/[,|]/g, ' '), 60).replace(/\s+/g, ' ');
    if (n.length < 2) fail('Please type the program name (at least 2 letters).');
    var all = allPrograms(), lower = n.toLowerCase();
    for (var i = 0; i < all.length; i++) if (all[i].toLowerCase() === lower) {
      if (categoryOf(all[i]) !== cat) fail('"' + all[i] + '" is already a ' + categoryOf(all[i]) + ' program.');
      return all[i];
    }
    if (n === ALL_SPORTS) fail('Please choose another name.');
    db.append('Custom_Programs', [{ program: n, category: cat, by: s.name, ts: env.now() }]);
    (cat === 'Sports' ? CUSTOM_SPORTS : CUSTOM_ARTS).push(n);
    return n;
  }

  /** Rawdha has no sports: remove sports items (entries and their marks) from Rawdha registrations. */
  function stripRawdhaSports(db) {
    var regs = db.load('Registrations'), chests = {}, removed = 0;
    regs.forEach(function (r) { if (isRawdha(r.cls) && r.sports) { chests[String(r.chest)] = 1; r.sports = ''; } });
    if (!Object.keys(chests).length) return 0;
    db.save('Registrations', regs);
    var drop = function (a) { return chests[String(a.chest)] && isSport(a.program); };
    var pa = db.load('Program_Assignments');
    removed = pa.filter(drop).length;
    db.save('Program_Assignments', pa.filter(function (a) { return !drop(a); }));
    db.save('Scores', db.load('Scores').filter(function (x) { return !drop(x); }));
    return removed;
  }
  function cleanupRawdha(db, env) {
    var n = stripRawdhaSports(db);
    rebuildLeaderboard(db, env);
    return { ok: true, removedEntries: n };
  }

  function deleteReg(db, env, s, p) {
    var keep = function (r) { return !same(r.chest, p.chest); };
    var regs = db.load('Registrations');
    if (regs.filter(keep).length === regs.length) fail('Chest number not found.');
    db.save('Registrations', regs.filter(keep));
    db.save('Program_Assignments', db.load('Program_Assignments').filter(keep));
    db.save('Scores', db.load('Scores').filter(keep));
    rebuildLeaderboard(db, env);
    return { ok: true };
  }

  function deleteScore(db, env, s, p) {
    db.save('Scores', db.load('Scores').filter(function (r) {
      return !(r.program === p.program && same(r.chest, p.chest) && r.judge === p.judge);
    }));
    rebuildLeaderboard(db, env);
    return { ok: true };
  }

  /** Tag a program (per section + age group) as Completed or Open again. Label only — marks stay editable. */
  function setStatus(db, env, s, p) {
    var program = s.role === 'judge' ? (p.program || s.program) : p.program;
    if (s.role === 'judge' && judgePrograms(s).indexOf(program) < 0) fail('Your judge code is not for ' + program + '.');
    if (allPrograms().indexOf(program) < 0) fail('Unknown program.');
    if (SECTIONS.indexOf(p.section) < 0) fail('Choose Boys, Girls or Rawdha first.');
    if (ALL_GROUPS.indexOf(p.group) < 0) fail('Choose one age group first.');
    var rows = db.load('Program_Status'), k = statusKey(program, p.section, p.group), old = null;
    rows.forEach(function (r) { if (statusKey(r.program, r.section, r.group) === k) old = r; });
    var status = p.status == null || p.status === '' ? normStatus(old && old.status) : p.status === 'Open' ? 'Not started' : p.status;
    if (PROGRAM_STATUS.indexOf(status) < 0) fail('Unknown status.');
    var note = p.note == null ? (old && old.note) || '' : clean(p.note, 300);
    var row = { program: program, section: p.section, group: p.group, status: status, by: s.name, ts: env.now(), note: note };
    if (old) rows[rows.indexOf(old)] = row; else rows.push(row);
    db.save('Program_Status', rows);
    return { ok: true, status: row };
  }

  /** Every program that has entries, per section + competition group, with Pending/Completed status. */
  function programList(assigns, scores, statusRows) {
    var st = statusMap(statusRows), scored = {}, t = {};
    (scores || []).forEach(function (x) { scored[x.program + '|' + x.chest] = 1; });
    assigns.forEach(function (a) {
      var sec = sectionOf(a), grp = compGroup(a), k = statusKey(a.program, sec, grp);
      var r = t[k] = t[k] || { program: a.program, category: a.category || categoryOf(a.program), section: sec, group: grp, entries: 0, scored: scores ? 0 : null };
      r.entries++;
      if (scores && scored[a.program + '|' + a.chest]) r.scored++;
    });
    return Object.keys(t).map(function (k) {
      var r = t[k], s = st[k];
      r.status = normStatus(s && s.status);
      r.by = s ? s.by : ''; r.ts = s ? s.ts : ''; r.note = s ? s.note || '' : '';
      r.minutes = minutesFor(r.program); r.totalMin = r.entries * r.minutes;
      return r;
    }).sort(function (x, y) {
      return x.category.localeCompare(y.category) || allPrograms().indexOf(x.program) - allPrograms().indexOf(y.program) ||
        SECTIONS.indexOf(x.section) - SECTIONS.indexOf(y.section) || ALL_GROUPS.indexOf(x.group) - ALL_GROUPS.indexOf(y.group);
    });
  }

  function scoreboard(db) {
    var assigns = db.load('Program_Assignments'), scores = db.load('Scores'), statusRows = db.load('Program_Status');
    var res = computeResults(assigns, scores);
    var st = statusMap(statusRows);
    // Public view: podium only (top 3), no phone numbers.
    res.forEach(function (b) {
      b.entries = b.entries.filter(function (e) { return e.rank <= 3; });
      var r = st[statusKey(b.program, b.gender, b.group)];
      b.completed = !!(r && r.status === 'Completed'); b.status = normStatus(r && r.status); b.note = r ? r.note || '' : '';
    });
    var programs = programList(assigns, scores, statusRows).map(function (p) { delete p.by; return p; });
    return { ok: true, results: res, programs: programs, customPrograms: customList(), settings: publicSettings() };
  }
  function publicSettings() { return { regOpen: regOpen(), names: NAMES_ROWS, minutes: SETTINGS, parentsOpen: parentsOpen(), parentSession: SETTINGS.parentSession || '' }; }
  function parentsOpen() { return SETTINGS.parentsOpen !== 'no'; }

  /** Public (home screen): a parent adds their name for the lucky draw, tagged with the current session name. */
  function parentName(db, env, p) {
    if (!parentsOpen()) fail('Parent names are closed right now.');
    var name = clean(p.name, 60);
    if (name.split(' ').filter(function (w) { return w.length > 0; }).length < 2) fail('Please type your full name (at least two names).');
    var sess = SETTINGS.parentSession || '';
    var rows = db.load('Parents'), low = name.toLowerCase();
    if (rows.some(function (r) { return String(r.name).replace(/\s+/g, ' ').trim().toLowerCase() === low; })) fail('"' + name + '" is already in the lucky draw.');
    var row = { id: 'P' + String(env.uuid()).replace(/-/g, '').slice(0, 8).toUpperCase(), name: name, phone: '', session: sess, ts: env.now() };
    db.append('Parents', [row]);
    return { ok: true, parent: { name: row.name, session: sess }, count: rows.length + 1 };
  }
  /** Teacher/admin: the parent names list (polled by the lucky draw for live updates). */
  function parents(db, env, s, p) { return { ok: true, parents: db.load('Parents'), settings: publicSettings() }; }
  function parentDelete(db, env, s, p) {
    var rows = db.load('Parents'), keep = rows.filter(function (r) { return !same(r.id, p.id); });
    if (keep.length === rows.length) fail('Name not found.');
    db.save('Parents', keep);
    return { ok: true, parents: keep };
  }
  var NAMES_ROWS = [];

  /** Call a child to the stage (shown on the Stage screen and Check In). p.clear = chest to remove, or 'all'. Keeps the last 6 calls. */
  function callNext(db, env, s, p) {
    var rows = db.load('Settings'), cur = [];
    rows.forEach(function (r) { if (r.key === 'call') { try { cur = JSON.parse(r.value) || []; } catch (e) { cur = []; } } });
    if (p.clear != null && p.clear !== '') {
      cur = String(p.clear) === 'all' ? [] : cur.filter(function (c) { return !same(c.chest, p.clear); });
    } else {
      var a = db.load('Program_Assignments').filter(function (x) { return same(x.chest, p.chest) && x.program === p.program; })[0];
      if (!a) fail('Chest ' + p.chest + ' is not in ' + p.program + '.');
      cur = cur.filter(function (c) { return !same(c.chest, a.chest); });
      cur.unshift({ chest: String(a.chest), name: a.name, program: a.program, section: sectionOf(a), group: compGroup(a), by: s.name, ts: env.now() });
      cur = cur.slice(0, 6);
    }
    var val = JSON.stringify(cur), hit = false;
    rows.forEach(function (r) { if (r.key === 'call') { r.value = val; r.by = s.name; r.ts = env.now(); hit = true; } });
    if (!hit) rows.push({ key: 'call', value: val, by: s.name, ts: env.now() });
    db.save('Settings', rows); setSettings(rows);
    return { ok: true, calls: cur };
  }

  /** Admin: change a setting (registration open/closed, minutes per child for a program). */
  function setSetting(db, env, s, p) {
    var key = String(p.key || ''), val = String(p.value == null ? '' : p.value);
    if (s.role !== 'admin' && key !== 'parentSession' && key !== 'parentsOpen') fail('Only admin can change this setting.');
    if (key === 'regOpen' || key === 'parentsOpen') val = val === 'yes' ? 'yes' : 'no';
    else if (key === 'parentSession') val = clean(val, 40);
    else if (key.indexOf('min:') === 0) {
      if (allPrograms().indexOf(key.slice(4)) < 0) fail('Unknown program.');
      var n = Number(val); if (!(n > 0 && n <= 120)) fail('Minutes must be from 0.5 to 120.'); val = String(n);
    } else fail('Unknown setting.');
    var rows = db.load('Settings'), hit = false;
    rows.forEach(function (r) { if (r.key === key) { r.value = val; r.by = s.name; r.ts = env.now(); hit = true; } });
    if (!hit) rows.push({ key: key, value: val, by: s.name, ts: env.now() });
    db.save('Settings', rows); setSettings(rows);
    return { ok: true, key: key, value: val };
  }

  /** Admin: rename a program everywhere (entries, marks, status, judge codes, registrations). */
  function renameProgram(db, env, s, p) {
    var from = String(p.from || ''), to = clean(String(p.to || '').replace(/[,|]/g, ' '), 60);
    if (allPrograms().indexOf(from) < 0) fail('Unknown program.');
    if (to.length < 2) fail('Please type the new name.');
    if (to === from) return { ok: true };
    if (to === ALL_SPORTS || allPrograms().some(function (x) { return x.toLowerCase() === to.toLowerCase() && x !== from; })) fail('"' + to + '" is already a program.');
    var custom = db.load('Custom_Programs'), isCustom = false;
    custom.forEach(function (r) { if (r.program === from) { r.program = to; isCustom = true; } });
    if (isCustom) db.save('Custom_Programs', custom);
    else {
      var names = db.load('Program_Names'), orig = from;
      names.forEach(function (r) { if (r.to === from) orig = r.from; });
      names = names.filter(function (r) { return r.from !== orig; });
      names.push({ from: orig, to: to, by: s.name, ts: env.now() });
      db.save('Program_Names', names);
    }
    var swap = function (tab, field) { var rows = db.load(tab), n = 0; rows.forEach(function (r) { if (r[field] === from) { r[field] = to; n++; } }); if (n) db.save(tab, rows); };
    swap('Program_Assignments', 'program'); swap('Scores', 'program'); swap('Program_Status', 'program'); swap('Judge_Codes', 'program');
    var regs = db.load('Registrations'), rc = 0;
    regs.forEach(function (r) {
      ['sports', 'arts'].forEach(function (f) {
        var items = splitItems(r[f]); if (items.indexOf(from) < 0) return;
        r[f] = items.map(function (x) { return x === from ? to : x; }).join(', '); rc++;
      });
    });
    if (rc) db.save('Registrations', regs);
    var st = db.load('Settings'), sc = 0; st.forEach(function (r) { if (r.key === 'min:' + from) { r.key = 'min:' + to; sc++; } }); if (sc) db.save('Settings', st);
    loadNames(db);
    rebuildLeaderboard(db, env);
    return { ok: true, from: from, to: to };
  }

  /** Admin: start the event fresh. Backs up marks and statuses to Reset_Backup, then clears marks, program status and per-child Completed marks. */
  function resetEvent(db, env, s, p) {
    var now = env.now(), backup = [], scores = db.load('Scores'), status = db.load('Program_Status'), pa = db.load('Program_Assignments');
    scores.forEach(function (r) { backup.push({ ts: now, by: s.name, tab: 'Scores', row: JSON.stringify(r) }); });
    status.forEach(function (r) { backup.push({ ts: now, by: s.name, tab: 'Program_Status', row: JSON.stringify(r) }); });
    var done = 0;
    pa.forEach(function (a) { if (a.done) { backup.push({ ts: now, by: s.name, tab: 'Program_Assignments.done', row: JSON.stringify({ entry: a.entry, done: a.done, doneBy: a.doneBy, doneAt: a.doneAt }) }); a.done = ''; a.doneBy = ''; a.doneAt = ''; done++; } });
    var regs = null, ci = 0;
    if (p.checkins) {
      regs = db.load('Registrations');
      regs.forEach(function (r) { if (r.checkin && r.checkin !== ABSENT) { backup.push({ ts: now, by: s.name, tab: 'Registrations.checkin', row: JSON.stringify({ chest: r.chest, checkin: r.checkin, checkinAt: r.checkinAt, checkoutAt: r.checkoutAt, guests: r.guests }) }); r.checkin = ABSENT; r.checkinBy = ''; r.checkinAt = ''; r.checkoutBy = ''; r.checkoutAt = ''; r.guests = ''; ci++; } });
      pa.forEach(function (a) { a.checkin = ABSENT; });
    }
    if (backup.length) db.append('Reset_Backup', backup);
    db.save('Scores', []); db.save('Program_Status', []); db.save('Program_Assignments', pa);
    if (regs) db.save('Registrations', regs);
    rebuildLeaderboard(db, env);
    return { ok: true, scores: scores.length, statuses: status.length, done: done, checkins: ci };
  }
  function loadNames(db) { NAMES_ROWS = db.load('Program_Names'); setNames(NAMES_ROWS); }
  function customList() {
    return CUSTOM_SPORTS.map(function (n) { return { program: n, category: 'Sports' }; })
      .concat(CUSTOM_ARTS.map(function (n) { return { program: n, category: 'Arts' }; }));
  }


  // ===== Admin AI command box: Claude turns a typed request into a list of changes; admin confirms, then aiApply runs them. =====
  var AI_ACTIONS = {
    setStatus: 'Program status/note for one program+section+group. args: {program, section, group, status ("Not started"|"Happening"|"Completed"|"" to keep), note (string, or null to keep)}',
    setSetting: 'args: {key: "regOpen", value: "yes"|"no"} or {key: "min:<program>", value: minutes per child (0.5-120)}',
    renameProgram: 'Rename a program everywhere. args: {from, to}',
    updateReg: 'Edit a student. args: {chest, patch: {name?, cls?, group?, notes?, sports? (full new list), arts? (full new list)}} - only include fields that change',
    markDone: 'One child finished one program. args: {entry, done: true|false}',
    screen: 'Screening status of one entry. args: {entry, status}',
    checkin: 'Attendance. args: {chest, status: "Present"|"Not Present"|"Checked Out", note?}',
    setJudgeCode: 'New judge code. args: {program (or "All Sports"), code ("" for random)}'
  };
  function aiContext(db) {
    var regs = db.load('Registrations'), pa = db.load('Program_Assignments');
    var progs = programList(pa, null, db.load('Program_Status')).map(function (r) {
      return [r.program, r.category, r.section, r.group, r.entries + ' children', r.status, r.minutes + ' min/child', r.note].join(' | ');
    });
    var students = regs.map(function (r) { return [r.chest, r.name, r.gender, r.cls, r.group, r.checkin || ABSENT, splitItems(r.sports).concat(splitItems(r.arts)).join('; ')].join(' | '); });
    var entries = pa.map(function (a) { return [a.entry, a.chest, a.program, a.screening, a.done || 'Pending'].join(' | '); });
    return 'TODAY: ' + 'event Madrasa Meet. Registration is ' + (regOpen() ? 'OPEN' : 'CLOSED') + '.\n' +
      'SECTIONS: ' + SECTIONS.join(', ') + '\nGROUPS: ' + ALL_GROUPS.join(', ') + '\nCLASSES: ' + CLASSES.join(', ') +
      '\nSCREENING STATUSES: ' + SCREENING.join(', ') + '\nALL PROGRAMS: ' + allPrograms().join(', ') +
      '\n\nPROGRAM GROUPS (program | category | section | group | entries | status | minutes | note):\n' + progs.join('\n') +
      '\n\nSTUDENTS (chest | name | gender | class | group | attendance | items):\n' + students.join('\n') +
      '\n\nENTRIES (entry id | chest | program | screening | done):\n' + entries.join('\n');
  }
  var AI_SCHEMA = { type: 'object', additionalProperties: false, required: ['reply', 'actions'], properties: {
    reply: { type: 'string', description: 'Short answer to the admin in plain English (what you found / what the changes do / why something cannot be done).' },
    actions: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['type', 'description', 'args_json'], properties: {
      type: { type: 'string', enum: Object.keys(AI_ACTIONS) },
      description: { type: 'string', description: 'One line the admin will read before confirming, e.g. "Chest 104 Amina: class 3 -> 4".' },
      args_json: { type: 'string', description: 'The args object as a JSON string.' } } } } } };

  /** Admin: ask Claude to plan changes. Nothing is changed here. */
  function aiPlan(db, env, s, p) {
    var text = clean(p.prompt, 2000);
    if (text.length < 3) fail('Please type what you want to change.');
    if (!env.claude) fail('AI is not set up on this server.');
    var system = 'You help the admin of a school arts & sports day (Al Bahja Madrasa Meet) manage the event data. ' +
      'Turn the admin\'s request into a list of changes using ONLY these action types:\n' +
      Object.keys(AI_ACTIONS).map(function (k) { return '- ' + k + ': ' + AI_ACTIONS[k]; }).join('\n') +
      '\nRules: use exact program names, chest numbers and entry ids from the data. One action per change (e.g. "mark all Girls Quran recitation completed" = one setStatus per group). ' +
      'You cannot delete students, delete marks or reset the event - say so in reply and ask the admin to use the Admin buttons. ' +
      'If the request is only a question, answer it in reply with an empty actions list. If it is unclear which student or program is meant, ask in reply and return no actions. Keep at most 60 actions.';
    var res = env.claude({
      model: 'claude-opus-5-5', max_tokens: 16000,
      output_config: { effort: 'medium', format: { type: 'json_schema', schema: AI_SCHEMA } },
      system: system,
      messages: [{ role: 'user', content: 'EVENT DATA\n' + aiContext(db) + '\n\nADMIN REQUEST:\n' + text }]
    });
    if (!res) fail('AI key is missing. Add ANTHROPIC_API_KEY in Apps Script → Project Settings → Script Properties.');
    if (res.error) fail('AI error: ' + (res.error.message || res.error.type || 'request failed'));
    if (res.stop_reason === 'refusal') fail('The AI declined this request. Please rephrase it.');
    if (res.stop_reason === 'max_tokens') fail('The request was too big. Please split it into smaller requests.');
    var out = null;
    (res.content || []).forEach(function (b) { if (b.type === 'text' && !out) { try { out = JSON.parse(b.text); } catch (e) {} } });
    if (!out) fail('The AI reply could not be read. Please try again.');
    var actions = (out.actions || []).slice(0, 60).map(function (a) {
      var args = null; try { args = JSON.parse(a.args_json); } catch (e) {}
      return { type: a.type, description: String(a.description || ''), args: args, bad: !AI_ACTIONS[a.type] || !args || typeof args !== 'object' };
    });
    return { ok: true, reply: String(out.reply || ''), actions: actions };
  }

  /** Admin: run the confirmed changes one by one through the normal rules. */
  function aiApply(db, env, s, p) {
    var list = (p.actions || []).slice(0, 60), results = [];
    list.forEach(function (a) {
      var r;
      try {
        if (!AI_ACTIONS[a.type] || !a.args || typeof a.args !== 'object') fail('Not allowed.');
        var g = a.args, q = { token: p.token };
        if (a.type === 'setStatus') q = { program: g.program, section: g.section, group: g.group, status: g.status, note: g.note };
        else if (a.type === 'setSetting') q = { key: g.key, value: g.value };
        else if (a.type === 'renameProgram') q = { from: g.from, to: g.to };
        else if (a.type === 'updateReg') {
          var pt = {}, src = g.patch || {};
          ['name', 'cls', 'group', 'notes', 'sports', 'arts'].forEach(function (k) { if (src[k] != null) pt[k] = src[k]; });
          q = { chest: g.chest, patch: pt };
        }
        else if (a.type === 'markDone') q = { entry: g.entry, done: !!g.done };
        else if (a.type === 'screen') q = { entry: g.entry, status: g.status };
        else if (a.type === 'checkin') q = { chest: g.chest, status: g.status, note: g.note };
        else if (a.type === 'setJudgeCode') q = { program: g.program, code: g.code || '' };
        r = FNS[a.type](db, env, s, q);
      } catch (e) { r = { ok: false, error: e.userFacing ? e.message : 'Server error: ' + (e && e.message || e) }; }
      results.push({ type: a.type, description: a.description, ok: !!(r && r.ok), error: r && r.error || '' });
    });
    return { ok: true, results: results, done: results.filter(function (x) { return x.ok; }).length };
  }

  var WRITES = { register: 1, login: 1, screen: 1, checkin: 1, note: 1, score: 1, updateReg: 1, deleteReg: 1, deleteScore: 1, setStatus: 1, cleanupRawdha: 1, setGuests: 1, screenMany: 1, setJudgeCode: 1, walkIn: 1, walkOut: 1, walkDelete: 1, markDone: 1, setSetting: 1, renameProgram: 1, resetEvent: 1, aiApply: 1, setAttending: 1, callNext: 1, parentName: 1, parentDelete: 1 };
  var ROLES = {
    data: ['admin', 'teacher', 'volunteer', 'judge'],
    screen: ['admin', 'teacher'], screenMany: ['admin', 'teacher'],
    checkin: ['admin', 'volunteer'],
    note: ['admin', 'volunteer'],
    score: ['admin', 'judge', 'teacher'],
    updateReg: ['admin', 'teacher'], deleteReg: ['admin'], deleteScore: ['admin'],
    setStatus: ['admin', 'judge', 'teacher'], cleanupRawdha: ['admin'], setGuests: ['admin', 'volunteer'], setJudgeCode: ['admin'],
    markDone: ['admin', 'teacher', 'judge'], setSetting: ['admin', 'teacher'], parents: ['admin', 'teacher'], parentDelete: ['admin', 'teacher'], renameProgram: ['admin'], resetEvent: ['admin'], aiPlan: ['admin'], aiApply: ['admin'], setAttending: ['admin', 'volunteer'], callNext: ['admin', 'teacher', 'judge', 'volunteer'],
    walkIn: ['admin', 'volunteer'], walkOut: ['admin', 'volunteer'], walkDelete: ['admin', 'volunteer']
  };
  var FNS = { data: data, screen: screen, screenMany: screenMany, setJudgeCode: setJudgeCode, checkin: checkin, note: note, score: score, updateReg: updateReg, deleteReg: deleteReg, deleteScore: deleteScore, setStatus: setStatus, cleanupRawdha: cleanupRawdha, setGuests: setGuests, walkIn: walkIn, walkOut: walkOut, walkDelete: walkDelete, markDone: markDone, setSetting: setSetting, renameProgram: renameProgram, resetEvent: resetEvent, aiPlan: aiPlan, aiApply: aiApply, setAttending: setAttending, callNext: callNext, parents: parents, parentDelete: parentDelete };

  function handle(db, env, action, p) {
    p = p || {};
    try {
      var run = function () {
        loadNames(db);
        setCustom(db.load('Custom_Programs'));
        setSettings(db.load('Settings'));
        if (action === 'register') return register(db, env, p);
        if (action === 'parentName') return parentName(db, env, p);
        if (action === 'login') return login(db, env, p);
        if (action === 'scoreboard') return scoreboard(db);
        if (action === 'programs') return { ok: true, customPrograms: customList(), settings: publicSettings() };
        if (!FNS[action]) fail('Unknown action.');
        var s = p.token ? env.session.get(p.token) : null;
        if (!s) return { ok: false, auth: true, error: 'Your session has expired. Please log in again.' };
        if (ROLES[action].indexOf(s.role) < 0) return { ok: false, error: 'Your role is not allowed to do this.' };
        return FNS[action](db, env, s, p);
      };
      return WRITES[action] ? env.withLock(run) : run();
    } catch (e) {
      return { ok: false, error: e.userFacing ? e.message : 'Server error: ' + (e && e.message || e) };
    }
  }

  return {
    CLASSES: CLASSES, GROUPS: GROUPS, GENDERS: GENDERS, SPORTS: SPORTS, ARTS_BOYS: ARTS_BOYS, ARTS_GIRLS: ARTS_GIRLS, ARTS_ALL: ARTS_ALL, gendersFor: gendersFor,
    MAX_PER_CATEGORY: MAX_PER_CATEGORY, TEAM_SPORTS: TEAM_SPORTS, TEAM_ARTS: TEAM_ARTS, isTeam: isTeam, SCREENING: SCREENING, PRESENT: PRESENT, ABSENT: ABSENT, CHECKED_OUT: CHECKED_OUT, POINTS: POINTS,
    SCHEMA: SCHEMA, programCode: programCode, categoryOf: categoryOf, allPrograms: allPrograms, splitItems: splitItems,
    computeResults: computeResults, classBoard: classBoard, starBoard: starBoard, handle: handle,
    isFullName: isFullName, isSameChild: isSameChild, RAWDHA_CLASSES: RAWDHA_CLASSES, RAWDHA_GROUP: RAWDHA_GROUP, ALL_GROUPS: ALL_GROUPS,
    SECTIONS: SECTIONS, ARTS_RAWDHA: ARTS_RAWDHA, isRawdha: isRawdha, sectionOf: sectionOf, artsFor: artsFor,
    setCustom: setCustom, setNames: setNames, setSettings: setSettings, regOpen: regOpen, minutesFor: minutesFor, PROGRAM_STATUS: PROGRAM_STATUS, normStatus: normStatus, DEFAULT_MINUTES: DEFAULT_MINUTES, isSport: isSport, CUSTOM_SPORTS: CUSTOM_SPORTS, CUSTOM_ARTS: CUSTOM_ARTS, STAFF_MAX: STAFF_MAX,
    ALL_SPORTS: ALL_SPORTS, codeKey: codeKey, codeKeys: codeKeys, statusKey: statusKey, statusMap: statusMap, compGroup: compGroup, programList: programList
  };
})();
