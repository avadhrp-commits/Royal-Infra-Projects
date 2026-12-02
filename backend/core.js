/*
 * Royal Infra Projects - Task Planning & Monitoring
 * Core business logic. Runs unchanged in two places:
 *   1. Google Apps Script backend (data stored in Google Sheets)
 *   2. Browser demo mode (data stored in localStorage) when no API_URL is configured
 * Contains NO passwords or secrets.
 *
 * Hierarchy / roles
 *   owner    (Avadh)   - plans & executes, approves everything, approves visitor access, prints summaries
 *   manager  (Harshal) - plans & executes directly; approves sub-contractor work and requests from executors
 *   planner  (Sahil)   - may propose new tasks / edits / priority & sequence changes -> needs Owner approval
 *                        (Manager approval when a sub-contractor is involved)
 *   executor (Montu)   - ground-level execution of own tasks; may propose sub-contractors / sub-contractor work
 *                        -> needs Manager approval
 *   visitor            - view-only monitoring; every login must be approved by the Owner
 *   monitor            - Special Visitor & Monitor: read-only view of the whole team (no approval per login, no changes)
 */
var Core = (function () {
  var TABLES = {
    users: ['id', 'login', 'name', 'role', 'title', 'phone', 'email', 'active', 'salt', 'hash', 'fails', 'locked_until', 'must_change', 'created_at'],
    sessions: ['id', 'token', 'user_id', 'created_at', 'expires_at', 'status', 'visitor_name', 'code', 'approved_by', 'approved_at', 'att_date'],
    projects: ['id', 'name', 'location', 'active', 'created_at'],
    tasks: ['id', 'code', 'project_id', 'title', 'description', 'category', 'priority', 'assignee', 'assignees', 'subcontractor_id', 'seq',
      'depends_on', 'planned_start', 'due_at', 'status', 'progress', 'created_by', 'created_at', 'assigned_at',
      'acknowledged_at', 'started_at', 'completed_at', 'verified_at', 'verified_by', 'resolution', 'revision', 'completed_by', 'responses', 'difficulty', 'rating', 'reopens', 'updated_at', 'start_rule', 'dur_h'],
    updates: ['id', 'task_id', 'user_id', 'at', 'kind', 'from_status', 'to_status', 'progress', 'note'],
    revisions: ['id', 'task_id', 'project_id', 'user_id', 'at', 'field', 'old_value', 'new_value', 'reason', 'rev_no', 'approved_by'],
    reports: ['id', 'user_id', 'date', 'project_id', 'work_done', 'manpower', 'materials', 'issues', 'next_plan',
      'weather', 'created_at', 'updated_at'],
    subcontractors: ['id', 'name', 'trade', 'phone', 'supervisor', 'status', 'active', 'created_by', 'created_at', 'approved_by', 'approved_at'],
    requests: ['id', 'type', 'task_id', 'project_id', 'requested_by', 'approver_role', 'status', 'payload', 'summary', 'reason',
      'created_at', 'decided_by', 'decided_at', 'decision_note'],
    readings: ['id', 'user_id', 'date', 'at', 'project_id', 'task_id', 'subcontractor_id', 'activity', 'location', 'location_to',
      'from_val', 'to_val', 'unit', 'qty', 'details', 'images', 'recorded', 'recorded_by', 'recorded_at', 'created_at', 'updated_at'],
    settings: ['key', 'value'],
    archive_updates: ['id', 'task_id', 'user_id', 'at', 'kind', 'from_status', 'to_status', 'progress', 'note'],
    notifications: ['id', 'user_id', 'at', 'kind', 'task_id', 'title', 'body', 'read', 'emailed', 'urgent'],
    attendance: ['id', 'user_id', 'date', 'first_at', 'status', 'marked_by', 'note']
  };
  var ROLES = {
    owner: 'Owner · Planner & Execution Officer',
    manager: 'Plan & Execute · Responsible',
    planner: 'Planner (changes need approval)',
    executor: 'Ground-level Execution',
    visitor: 'Visitor · view only',
    monitor: 'Special Visitor & Monitor · read-only'
  };
  var STATUSES = ['Not Started', 'In Progress', 'On Hold', 'Completed', 'Verified', 'Cancelled'];
  var OPEN = ['Not Started', 'In Progress', 'On Hold'];
  var PRIORITIES = ['Low', 'Normal', 'High', 'Emergency'];
  var CATEGORIES = ['Site Work', 'Civil', 'Electrical', 'Plumbing', 'Material / Procurement', 'Machinery',
    'Safety', 'Quality', 'Labour', 'Billing / Accounts', 'Approvals / Liaison', 'Client', 'Other'];
  var SESSION_DAYS = 7;
  var VISITOR_PENDING_MIN = 30;   // a visitor request waits this long for approval
  var VISITOR_HOURS = 12;         // an approved visitor session lasts at most this long (or until the tab is closed)
  var HASH_ROUNDS = 1500;
  var VISITOR_ACTIONS = ['state', 'logout', 'history', 'counts', 'siteHistory'];
  var MONITOR_ACTIONS = VISITOR_ACTIONS.concat(['getImages']);
  // how much history each refresh carries (older data is fetched on demand)
  var WIN = { closedDays: 120, reportDays: 60, readingDays: 90, attDays: 100, requestDays: 30, seqRevDays: 180 };
  var ARCHIVE_DAYS = 180;
  var MAX_FAILS = 5;              // wrong passwords before a temporary lock
  var LOCK_MIN = 15;              // lock duration (minutes)
  var IMG_ID_RE = /^[A-Za-z0-9_-]{8,100}$/;

  /* ---------- helpers ---------- */
  function fail(msg) { throw new Error(msg); }
  function s(v) { return v == null ? '' : String(v).trim(); }
  function num(v) { var n = Number(v); return isFinite(n) ? n : 0; }
  function bool(v) { return v === true || v === 'true' || v === 'TRUE' || v === 1 || v === '1'; }
  function pad(n, w) { n = String(n); while (n.length < w) n = '0' + n; return n; }
  function addMs(iso, msv) { return new Date(Date.parse(iso) + msv).toISOString(); }

  function sha256(str) {
    var ascii = unescape(encodeURIComponent(str));
    function rr(v, a) { return (v >>> a) | (v << (32 - a)); }
    var maxWord = Math.pow(2, 32), i, j, result = '', words = [], bitLen = ascii.length * 8;
    var hash = [], k = [], primeCounter = 0, isComposite = {};
    for (var cand = 2; primeCounter < 64; cand++) {
      if (!isComposite[cand]) {
        for (i = 0; i < 313; i += cand) isComposite[i] = cand;
        hash[primeCounter] = (Math.pow(cand, 0.5) * maxWord) | 0;
        k[primeCounter++] = (Math.pow(cand, 1 / 3) * maxWord) | 0;
      }
    }
    hash = hash.slice(0, 8);
    ascii += '\x80';
    while (ascii.length % 64 - 56) ascii += '\x00';
    for (i = 0; i < ascii.length; i++) { j = ascii.charCodeAt(i); words[i >> 2] |= j << ((3 - i) % 4) * 8; }
    words[words.length] = ((bitLen / maxWord) | 0);
    words[words.length] = bitLen;
    for (j = 0; j < words.length;) {
      var w = words.slice(j, j += 16), old = hash;
      hash = hash.slice(0, 8);
      for (i = 0; i < 64; i++) {
        var w15 = w[i - 15], w2 = w[i - 2], a = hash[0], e = hash[4];
        var t1 = hash[7] + (rr(e, 6) ^ rr(e, 11) ^ rr(e, 25)) + ((e & hash[5]) ^ ((~e) & hash[6])) + k[i] +
          (w[i] = (i < 16) ? w[i] : (w[i - 16] + (rr(w15, 7) ^ rr(w15, 18) ^ (w15 >>> 3)) + w[i - 7] +
            (rr(w2, 17) ^ rr(w2, 19) ^ (w2 >>> 10))) | 0);
        var t2 = (rr(a, 2) ^ rr(a, 13) ^ rr(a, 22)) + ((a & hash[1]) ^ (a & hash[2]) ^ (hash[1] & hash[2]));
        hash = [(t1 + t2) | 0].concat(hash);
        hash[4] = (hash[4] + t1) | 0;
      }
      for (i = 0; i < 8; i++) hash[i] = (hash[i] + old[i]) | 0;
    }
    for (i = 0; i < 8; i++) for (j = 3; j + 1; j--) { var b = (hash[i] >> (j * 8)) & 255; result += (b < 16 ? '0' : '') + b.toString(16); }
    return result;
  }
  function hashPassword(pw, salt) {
    var h = salt + ':' + pw;
    for (var i = 0; i < HASH_ROUNDS; i++) h = sha256(salt + h);
    return h;
  }

  /* ---------- tiny table layer over a store {load(t), save(t, rows)} ---------- */
  var LOG_TABLES = { updates: 1, archive_updates: 1, revisions: 1 };   // only ever appended to
  var READ_ACTIONS = ['ping', 'state', 'counts', 'history', 'getImages', 'summary', 'siteHistory', 'exportTasks'];
  function makeDb(store, track) {
    // Tracks what changed so the backend writes as little as possible:
    //   only new rows -> append; a few edited rows -> patch those rows; deletions -> rewrite the table.
    var cache = {}, snap = {}, modified = {}, added = {}, removed = {};
    return {
      memo: {},
      all: function (t) {
        if (!cache[t]) { cache[t] = (store.load(t) || []).slice(); if (store.patch && track && !LOG_TABLES[t]) snap[t] = cache[t].map(function (r) { return JSON.stringify(r); }); }
        return cache[t];
      },
      find: function (t, id, key) { key = key || 'id'; var rows = this.all(t); for (var i = 0; i < rows.length; i++) if (String(rows[i][key]) === String(id)) return rows[i]; return null; },
      insert: function (t, row) { this.all(t).push(row); (added[t] = added[t] || []).push(row); return row; },
      touch: function (t) { modified[t] = true; },
      remove: function (t, pred) {
        var before = this.all(t).length;
        cache[t] = cache[t].filter(function (r) { return !pred(r); });
        if (cache[t].length !== before) { modified[t] = true; removed[t] = true; }
      },
      dirtyTables: function () { var o = {}; Object.keys(modified).concat(Object.keys(added)).forEach(function (t) { o[t] = 1; }); return Object.keys(o); },
      commit: function () {
        this.dirtyTables().forEach(function (t) {
          var rows = cache[t];
          if (!modified[t] && added[t] && store.append) { store.append(t, added[t], rows); return; }
          if (!removed[t] && store.patch && snap[t]) {
            var n0 = snap[t].length, changes = [];
            for (var i = 0; i < n0; i++) if (JSON.stringify(rows[i]) !== snap[t][i]) changes.push({ index: i, row: rows[i] });
            if (changes.length <= 40) { store.patch(t, changes, rows.slice(n0), rows); return; }
          }
          store.save(t, rows);
        });
        modified = {}; added = {}; removed = {};
      }
    };
  }

  /* ---------- roles & permissions ---------- */
  function role(u) { return u.role === 'officer' ? 'executor' : u.role; }
  function isTop(u) { return role(u) === 'owner'; }
  function canPlan(u) { var r = role(u); return r === 'owner' || r === 'manager'; }
  function isVisitor(u) { var r = role(u); return r === 'visitor' || r === 'monitor'; }   // read-only guests
  function isMonitor(u) { return role(u) === 'monitor'; }
  function canApprove(u, req) { return isTop(u) || (role(u) === 'manager' && req.approver_role === 'manager'); }
  function nowIso(env) { return (env.now ? env.now() : new Date()).toISOString(); }

  // level: 'plan' (owner/manager: phone + email), 'self', or anything else (no contact details)
  function publicUser(u, level) {
    var o = { id: u.id, name: u.name, role: role(u), title: u.title, active: bool(u.active), phone: '', email: '', since: u.created_at ? istDate(u.created_at) : '' };
    if (level === 'plan' || level === 'self') { o.phone = u.phone || ''; o.email = u.email || ''; o.must_change = bool(u.must_change) && !isVisitor(u); }
    if (level === 'plan') o.login = loginOf(u);
    return o;
  }
  function loginOf(u) { return s(u.login || u.id).toLowerCase(); }
  function emailsOf(u) { return s(u.email).toLowerCase().split(/[\s,;]+/).filter(Boolean); }
  function findLogin(db, uid) {
    if (!uid) return null;
    var us = db.all('users');
    for (var i = 0; i < us.length; i++) if (loginOf(us[i]) === uid || emailsOf(us[i]).indexOf(uid) >= 0) return us[i];
    return null;
  }
  /** Every user row that matches the typed login (duplicates can exist if a sheet row was edited by hand). */
  function findLogins(db, uid) {
    if (!uid) return [];
    return db.all('users').filter(function (u) { return loginOf(u) === uid || emailsOf(u).indexOf(uid) >= 0; });
  }
  /** Password rules: at least 8 characters, letters and numbers, not built from the ID / e-mail name. */
  function pwPolicy(pw, u) {
    pw = String(pw || '');
    if (pw.length < 8) return 'Use at least 8 characters.';
    if (!/[A-Za-z]/.test(pw) || !/[0-9]/.test(pw)) return 'Use both letters and numbers.';
    var low = pw.toLowerCase(), bad = [s(u.id).toLowerCase(), loginOf(u).split('@')[0]].concat(emailsOf(u).map(function (e) { return e.split('@')[0]; }));
    for (var i = 0; i < bad.length; i++) if (bad[i] && bad[i].length >= 3 && low.indexOf(bad[i]) >= 0) return 'The password must not contain your ID or e-mail name.';
    return '';
  }
  function loginTaken(db, uid, exceptId) {
    return db.all('users').some(function (u) { return u.id !== exceptId && (loginOf(u) === uid || emailsOf(u).indexOf(uid) >= 0); });
  }
  function supervisorOf(db, t) {
    if (!t.subcontractor_id) return '';
    var sc = db.find('subcontractors', t.subcontractor_id);
    return sc ? sc.supervisor : '';
  }
  function ownerIdSet(db) {
    if (db.memo && db.memo.oset) return db.memo.oset;
    var o = {}; db.all('users').forEach(function (u) { if (role(u) === 'owner') o[u.id] = 1; });
    if (db.memo) db.memo.oset = o;
    return o;
  }
  /** A task only the Owner is responsible for is private to the Owner. */
  function isOwnerPrivateTask(db, t) { var ids = assigneeIds(t), o = ownerIdSet(db); return ids.length > 0 && ids.every(function (i) { return o[i]; }); }
  function canSeeTask(db, me, t) {
    if (!isTop(me) && isOwnerPrivateTask(db, t)) return false;
    if (role(me) !== 'executor') return true;
    return isAssignee(t, me.id) || t.created_by === me.id || supervisorOf(db, t) === me.id;
  }
  function canActTask(db, me, t) { return canPlan(me) || isAssignee(t, me.id) || supervisorOf(db, t) === me.id; }

  /* ---------- multiple responsible officers ---------- */
  function listIds(v) {
    var seen = {}, out = [];
    s(v).split(',').forEach(function (x) { x = s(x); if (x && !seen[x]) { seen[x] = 1; out.push(x); } });
    return out;
  }
  function assigneeIds(t) { var a = listIds(t.assignees); return a.length ? a : (s(t.assignee) ? [s(t.assignee)] : []); }
  function isAssignee(t, uid) { return assigneeIds(t).indexOf(uid) >= 0; }
  function respMap(t) { var m = parseJson(t.responses); return (m && typeof m === 'object') ? m : {}; }
  /** confirmed | pending | denied | modify  (work already started or acknowledged counts as confirmed) */
  function respStatus(t, uid) {
    var r = respMap(t)[uid];
    if (r && r.s) return r.s;
    if (t.status !== 'Not Started') return 'confirmed';
    if (!s(t.responses) && s(t.acknowledged_at) && assigneeIds(t).length === 1) return 'confirmed';
    return 'pending';
  }
  function confirmSelf(task, me, now) {
    var m = respMap(task);
    if (!m[me.id] || m[me.id].s === 'pending') { m[me.id] = { s: 'confirmed', at: now }; task.responses = JSON.stringify(m); }
    if (!s(task.acknowledged_at)) task.acknowledged_at = now;
  }

  /* ---------- India time (IST) ---------- */
  var TZ_MIN = 330;
  var MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  function istDate(iso) { return new Date(Date.parse(iso) + TZ_MIN * 60000).toISOString().slice(0, 10); }
  function fmtIST(iso) {
    if (!iso || isNaN(Date.parse(iso))) return '';
    var d = new Date(Date.parse(iso) + TZ_MIN * 60000), h = d.getUTCHours(), ap = h >= 12 ? 'pm' : 'am';
    h = h % 12 || 12;
    return pad(d.getUTCDate(), 2) + ' ' + MON[d.getUTCMonth()] + ' ' + d.getUTCFullYear() + ', ' + h + ':' + pad(d.getUTCMinutes(), 2) + ' ' + ap;
  }
  function istDayStartMs(iso) { var t = Date.parse(iso) + TZ_MIN * 60000; return Math.floor(t / 864e5) * 864e5 - TZ_MIN * 60000; }

  /* ---------- notifications (in-app inbox; e-mailed by the backend adapter) ---------- */
  function notify(db, env, now, uid, kind, task, title, body, urgent) {
    var u = uid ? db.find('users', uid) : null;
    if (!u || !bool(u.active) || isVisitor(u)) return;
    db.insert('notifications', { id: env.uid(), user_id: uid, at: now, kind: kind, task_id: task ? task.id : '', title: title,
      body: body || '', read: '', emailed: '', urgent: urgent ? 'true' : '' });
  }
  function notifyIds(db, env, now, ids, exceptId, kind, task, title, body, urgent) {
    var seen = {};
    (ids || []).forEach(function (id) {
      if (!id || id === exceptId || seen[id]) return;
      seen[id] = 1; notify(db, env, now, id, kind, task, title, body, urgent);
    });
  }
  function leaderIds(db, includeManager) {
    return db.all('users').filter(function (u) { var r = role(u); return bool(u.active) && (r === 'owner' || (includeManager && r === 'manager')); }).map(function (u) { return u.id; });
  }
  function approverIds(db, approverRole) { return leaderIds(db, approverRole === 'manager'); }
  function nameOf(db, id) { var u = db.find('users', id); return u ? u.name : id; }
  function namesOf(db, ids) { return ids.map(function (i) { return nameOf(db, i); }).join(', '); }
  function readNotifications(db, me, d) {
    var ids = Array.isArray(d.ids) ? d.ids.map(s) : null;
    db.all('notifications').forEach(function (x) {
      if (x.user_id === me.id && !x.read && (!ids || ids.indexOf(x.id) >= 0)) x.read = 'true';
    });
    db.touch('notifications');
  }

  /* ---------- attendance (first login / first use of the app each day, IST) ---------- */
  function markAttendance(db, me, sess, env, now) {
    if (isVisitor(me) || !sess) return;
    var d = istDate(now);
    if (sess.att_date === d) return;
    sess.att_date = d; db.touch('sessions');
    var has = db.all('attendance').some(function (x) { return x.user_id === me.id && x.date === d; });
    if (!has) db.insert('attendance', { id: env.uid(), user_id: me.id, date: d, first_at: now, status: 'present', marked_by: '', note: '' });
  }
  function setAttendance(db, me, d, env, now) {
    if (!isTop(me)) fail('Only the Owner can change attendance');
    var uid = s(d.user_id), date = s(d.date), st = s(d.status);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) fail('Date is required');
    var u = db.find('users', uid);
    if (!u || isVisitor(u)) fail('Select a valid person');
    if (['present', 'absent', 'leave', 'holiday', 'clear'].indexOf(st) < 0) fail('Invalid attendance status');
    var row = db.all('attendance').filter(function (x) { return x.user_id === uid && x.date === date; })[0];
    if (st === 'clear') { if (row) db.remove('attendance', function (x) { return x.id === row.id; }); return; }
    if (row) { row.status = st; row.marked_by = me.id; row.note = s(d.note); db.touch('attendance'); }
    else db.insert('attendance', { id: env.uid(), user_id: uid, date: date, first_at: '', status: st, marked_by: me.id, note: s(d.note) });
  }

  /* ---------- setup / seeding ---------- */
  function setup(store, seedUsers, env, seedSettings) {
    env = env || {};
    var db = makeDb(store);
    var msgs = [];
    var now = nowIso(env);
    (seedUsers || []).forEach(function (su) {
      var u = db.find('users', su.id);
      if (u) {
        var ch = [];
        ['role', 'title', 'name', 'phone', 'email', 'login'].forEach(function (k) {
          if (su[k] != null && su[k] !== '' && s(u[k]) !== s(su[k])) { u[k] = su[k]; ch.push(k); }
        });
        if (ch.length) { db.touch('users'); msgs.push('Updated ' + su.id + ': ' + ch.join(', ')); } else msgs.push('User exists: ' + su.id);
        return;
      }
      if (!su.password) { msgs.push('Skipped ' + su.id + ' (no password given)'); return; }
      if (loginTaken(db, s(su.login || su.id).toLowerCase(), '')) { msgs.push('SKIPPED ' + su.id + ': its login is already used by another row in the users tab. Fix or delete the duplicate row first.'); return; }
      var salt = env.uid();
      db.insert('users', { id: su.id, login: su.login || su.id, name: su.name, role: su.role, title: su.title || '', phone: su.phone || '',
        email: su.email || '', active: 'true', salt: salt, hash: hashPassword(su.password, salt), fails: 0, locked_until: '', must_change: 'true', created_at: now });
      msgs.push('Created user: ' + su.id);
    });
    if (!db.all('projects').length) {
      db.insert('projects', { id: env.uid(), name: 'Head Office / General', location: '', active: 'true', created_at: now });
      msgs.push('Created default site "Head Office / General"');
    }
    Object.keys(seedSettings || {}).forEach(function (k) {
      var row = db.find('settings', k, 'key');
      if (!row) { db.insert('settings', { key: k, value: seedSettings[k] }); msgs.push('Setting added: ' + k); }
    });
    Object.keys(TABLES).forEach(function (t) { db.all(t); db.touch(t); });
    db.commit();
    return msgs;
  }

  /** Sets the passwords of the seed users and signs them out everywhere. Run deliberately, never automatically. */
  function resetPasswords(store, seedUsers, env) {
    var db = makeDb(store), msgs = [];
    (seedUsers || []).forEach(function (su) {
      var u = db.find('users', su.id);
      if (!u || !su.password) { msgs.push('Skipped ' + su.id); return; }
      u.salt = env.uid(); u.hash = hashPassword(su.password, u.salt); u.fails = 0; u.locked_until = ''; u.must_change = 'true';
      db.remove('sessions', function (x) { return x.user_id === u.id; });
      msgs.push('Password reset: ' + su.id);
    });
    db.touch('users');
    db.commit();
    return msgs;
  }

  /* ---------- state returned to the client ---------- */
  function taskInWindow(t, cut) { return OPEN.indexOf(t.status) >= 0 || String(t.completed_at || t.updated_at || t.created_at || '') >= cut; }
  function mapTaskFor(db, me, t) {
    var c = {}; TABLES.tasks.forEach(function (k) { c[k] = t[k] == null ? '' : t[k]; });
    c.seq = num(c.seq); c.progress = num(c.progress); c.revision = num(c.revision);
    if (!isTop(me)) {   // the Owner is not shown on tasks to anyone else
      var os = ownerIdSet(db), vids = assigneeIds(t).filter(function (i) { return !os[i]; });
      c.assignees = vids.join(','); c.assignee = vids[0] || '';
      var rm = respMap(t); Object.keys(rm).forEach(function (k) { if (os[k]) delete rm[k]; }); c.responses = JSON.stringify(rm);
    }
    return c;
  }

  function parseJson(v) { try { return v ? JSON.parse(v) : {}; } catch (e) { return {}; } }
  function state(db, me, now) {
    var r = role(me), top = isTop(me), plan = canPlan(me), vis = r === 'visitor', mon = r === 'monitor', team = plan || mon;
    var oset0 = top ? {} : ownerIdSet(db);
    var tcut = addMs(now, -WIN.closedDays * 864e5);
    var tasks = db.all('tasks').filter(function (t) { return taskInWindow(t, tcut) && canSeeTask(db, me, t); }).map(function (t) { return mapTaskFor(db, me, t); });
    var ids = {}; tasks.forEach(function (t) { ids[t.id] = 1; });
    var recent = db.all('updates').filter(function (u) { return ids[u.task_id]; })
      .sort(function (a, b) { return a.at < b.at ? 1 : -1; }).slice(0, 40);
    var cutoff = addMs(now, -WIN.requestDays * 864e5);
    var requests = (vis || mon) ? [] : db.all('requests').filter(function (q) {
      return (top || (r === 'manager' && q.approver_role === 'manager') || q.requested_by === me.id) &&
        (q.status === 'pending' || q.created_at >= cutoff);
    }).map(function (q) {
      var c = {}; TABLES.requests.forEach(function (k) { c[k] = q[k] == null ? '' : q[k]; });
      c.payload = parseJson(q.payload); return c;
    });
    var vcut = addMs(now, -3 * 864e5);
    var visitors = top ? db.all('sessions').filter(function (x) { return x.visitor_name && x.created_at >= vcut; }).map(function (x) {
      return { id: x.id, name: x.visitor_name, code: x.code, status: x.expires_at < now && x.status !== 'rejected' ? 'expired' : x.status,
        created_at: x.created_at, expires_at: x.expires_at, approved_by: x.approved_by, approved_at: x.approved_at };
    }) : [];
    var notes = vis ? [] : db.all('notifications').filter(function (x) { return x.user_id === me.id; })
      .sort(function (a, b) { return a.at < b.at ? 1 : -1; }).slice(0, 60).map(function (x) { return { id: x.id, at: x.at, kind: x.kind, task_id: x.task_id, title: x.title, body: x.body, read: x.read, urgent: x.urgent }; });
    var acut = istDate(addMs(now, -WIN.attDays * 864e5));
    var att = vis ? [] : db.all('attendance').filter(function (x) { return (team || x.user_id === me.id) && !oset0[x.user_id] && x.date >= acut; })
      .map(function (x) { return { user_id: x.user_id, date: x.date, first_at: x.first_at, status: x.status, note: x.note }; });
    var lvl = plan ? 'plan' : 'self';
    var rcut = addMs(now, -WIN.readingDays * 864e5), repCut = istDate(addMs(now, -WIN.reportDays * 864e5)), srCut = addMs(now, -WIN.seqRevDays * 864e5);
    var readings = vis ? [] : db.all('readings').filter(function (x) { return (team || x.user_id === me.id) && !oset0[x.user_id] && (x.created_at >= rcut || (top && !bool(x.recorded))); })
      .sort(function (a, b) { return a.at < b.at ? 1 : -1; }).slice(0, 400).map(function (x) {
        var c = {}; TABLES.readings.forEach(function (k) { c[k] = x[k] == null ? '' : x[k]; });
        if (!top) { c.recorded = ''; c.recorded_by = ''; c.recorded_at = ''; }   // "recorded" is for the Owner's internal use only
        return c;
      });
    var settings = {};
    if (plan) db.all('settings').forEach(function (x) { settings[x.key] = x.value; });
    return {
      me: publicUser(me, 'plan' === lvl ? 'plan' : 'self'),
      users: db.all('users').filter(function (u) { return !(vis || mon) || !isVisitor(u) || u.id === me.id; }).map(function (u) {
        if (!top && role(u) === 'owner') return { id: u.id, name: 'Management', role: 'owner', title: '', active: true, phone: '', email: '', since: '', hidden: true };
        return publicUser(u, vis ? 'none' : (plan ? 'plan' : (u.id === me.id ? 'self' : 'none')));
      }),
      readings: readings, settings: settings, notifications: notes, attendance: att,
      projects: db.all('projects').map(function (p) { return { id: p.id, name: p.name, location: p.location, active: bool(p.active) }; }),
      tasks: tasks, recent: recent,
      seqRevisions: db.all('revisions').filter(function (x) { return !x.task_id && x.at >= srCut; }),
      reports: vis ? [] : db.all('reports').filter(function (x) { return (team || x.user_id === me.id) && !oset0[x.user_id] && x.date >= repCut; }),
      scoreboard: vis ? null : scoreboard(db, now),
      subcontractors: db.all('subcontractors').filter(function (x) { return !vis || x.status === 'approved'; }).map(function (x) {
        return { id: x.id, name: x.name, trade: x.trade, phone: (vis || mon) ? '' : x.phone, supervisor: x.supervisor, status: x.status,
          active: bool(x.active), created_by: x.created_by, created_at: x.created_at, approved_by: x.approved_by };
      }),
      requests: requests, visitors: visitors, roles: ROLES, window: WIN, rev: (db.find('settings', 'data_rev', 'key') || {}).value || '',
      serverTime: now
    };
  }

  /* ---------- request handler ---------- */
  function handle(req, env) {
    var db = makeDb(env.store, READ_ACTIONS.indexOf(s(req && req.action)) < 0);
    try {
      var out = route(req || {}, db, env);
      if (db.dirtyTables().some(function (t) { return t !== 'sessions'; })) {
        var rv = db.find('settings', 'data_rev', 'key'), stamp = nowIso(env);
        if (rv) { rv.value = stamp; db.touch('settings'); } else db.insert('settings', { key: 'data_rev', value: stamp });
      }
      db.commit();
      return out;
    } catch (e) {
      return { ok: false, error: (e && e.message) ? e.message : String(e) };
    }
  }

  function route(req, db, env) {
    var action = s(req.action), data = req.data || {}, now = nowIso(env);
    if (action === 'ping') return { ok: true, pong: now };

    if (action === 'login') return login(db, data, env, now);

    var sess = req.token ? db.find('sessions', req.token, 'token') : null;
    if (!sess || sess.expires_at < now) fail('SESSION_EXPIRED');
    if (action === 'logout') { db.remove('sessions', function (x) { return x.token === req.token; }); return { ok: true }; }
    if (sess.status === 'pending') fail('PENDING_APPROVAL');
    if (sess.status === 'rejected') fail('ACCESS_REJECTED');
    var me = db.find('users', sess.user_id);
    if (!me || !bool(me.active)) fail('SESSION_EXPIRED');
    if (isMonitor(me) && MONITOR_ACTIONS.indexOf(action) < 0) fail('Read-only access: this login cannot make changes');
    if (isVisitor(me) && !isMonitor(me) && VISITOR_ACTIONS.indexOf(action) < 0) fail('Visitor access is view-only');
    if (bool(me.must_change) && !isVisitor(me) && ['state', 'counts', 'changePassword', 'logout'].indexOf(action) < 0) fail('PASSWORD_CHANGE_REQUIRED');
    markAttendance(db, me, sess, env, now);

    var result = {};
    switch (action) {
      case 'state': break;
      case 'counts': return { ok: true, counts: counts(db, me, now) };
      case 'changePassword': changePassword(db, me, data, env); break;
      case 'saveTask': result = saveTask(db, me, data, env, now); break;
      case 'deleteTask': deleteTask(db, me, data, env, now); break;
      case 'taskAction': taskAction(db, me, data, env, now); break;
      case 'respondTask': respondTask(db, me, data, env, now); break;
      case 'readNotifications': readNotifications(db, me, data); break;
      case 'setAttendance': setAttendance(db, me, data, env, now); break;
      case 'addUpdate': addUpdate(db, me, data, env, now); break;
      case 'history': return { ok: true, history: history(db, me, data) };
      case 'reorder': result = reorder(db, me, data, env, now); break;
      case 'saveReport': saveReport(db, me, data, env, now); break;
      case 'deleteReport': deleteReport(db, me, data); break;
      case 'saveProject': saveProject(db, me, data, env, now); break;
      case 'saveUser': saveUser(db, me, data, env, now); break;
      case 'saveSubcontractor': result = saveSubcontractor(db, me, data, env, now); break;
      case 'decideRequest': decideRequest(db, me, data, env, now); break;
      case 'cancelRequest': cancelRequest(db, me, data, env, now); break;
      case 'visitorDecision': visitorDecision(db, me, data, now); break;
      case 'saveReading': saveReading(db, me, data, env, now); break;
      case 'deleteReading': deleteReading(db, me, data, env); break;
      case 'recordReadings': recordReadings(db, me, data, now); break;
      case 'uploadImage': return { ok: true, image: uploadImage(me, data, env, now) };
      case 'getImages': return { ok: true, images: getImages(db, me, data, env) };
      case 'saveSettings': saveSettings(db, me, data); break;
      case 'summary': return { ok: true, summary: summary(db, me, data) };
      case 'siteHistory': return { ok: true, history: siteHistory(db, me, data) };
      case 'exportTasks': return { ok: true, tasks: exportTasks(db, me) };
      default: fail('Unknown action: ' + action);
    }
    result.ok = true;
    result.state = state(db, me, now);
    return result;
  }

  /* ---------- auth ---------- */
  function login(db, data, env, now) {
    var uid = s(data.userid).toLowerCase();
    var cands = findLogins(db, uid).filter(function (x) { return bool(x.active); });
    if (!cands.length) fail('Invalid user ID or password');
    var u = cands[0];
    if (s(u.locked_until) && s(u.locked_until) > now) {
      return { ok: false, error: 'Too many wrong attempts. Try again in ' + Math.max(1, Math.ceil((Date.parse(u.locked_until) - Date.parse(now)) / 60000)) + ' minute(s).' };
    }
    var pwIn = String(data.password || ''), hit = cands.filter(function (x) { return hashPassword(pwIn, x.salt) === x.hash; })[0];
    if (!hit) {
      u.fails = num(u.fails) + 1;
      if (u.fails >= MAX_FAILS) { u.locked_until = addMs(now, LOCK_MIN * 60000); u.fails = 0; }
      db.touch('users');
      return { ok: false, error: 'Invalid user ID or password' };
    }
    u = hit;
    if (num(u.fails) || s(u.locked_until)) { u.fails = 0; u.locked_until = ''; db.touch('users'); }
    var vcut = addMs(now, -30 * 864e5);
    db.remove('sessions', function (x) { return x.expires_at < now && (!x.visitor_name || x.created_at < vcut); });
    var token = env.uid() + env.uid();
    if (role(u) === 'visitor') {
      var name = s(data.visitor_name);
      if (!name) fail('VISITOR_NAME_REQUIRED');
      var code = String(1000 + Math.floor(Math.random() * 9000));
      db.insert('sessions', { id: env.uid(), token: token, user_id: u.id, created_at: now,
        expires_at: addMs(now, VISITOR_PENDING_MIN * 60000), status: 'pending', visitor_name: name.slice(0, 80), code: code });
      notifyIds(db, env, now, leaderIds(db, false), '', 'visitor', null, 'Visitor waiting for approval: ' + name.slice(0, 80), 'Request code ' + code + '. Open Visitor Access in the app to approve or reject.', true);
      return { ok: true, token: token, pending: true, code: code };
    }
    var sess = { id: env.uid(), token: token, user_id: u.id, created_at: now, expires_at: addMs(now, SESSION_DAYS * 864e5), status: 'active', att_date: '' };
    db.insert('sessions', sess);
    markAttendance(db, u, sess, env, now);
    return { ok: true, token: token, state: state(db, u, now) };
  }

  function counts(db, me, now) {
    return {
      visitors: isTop(me) ? db.all('sessions').filter(function (x) { return x.status === 'pending' && x.expires_at >= now; }).length : 0,
      requests: db.all('requests').filter(function (q) { return q.status === 'pending' && canApprove(me, q); }).length,
      rev: (db.find('settings', 'data_rev', 'key') || {}).value || '',
      notes: isVisitor(me) ? 0 : db.all('notifications').filter(function (x) { return x.user_id === me.id && !x.read; }).length
    };
  }

  function visitorDecision(db, me, d, now) {
    if (!isTop(me)) fail('Only the Owner can approve visitor access');
    var x = db.find('sessions', s(d.id));
    if (!x || !x.visitor_name) fail('Visitor request not found');
    var dec = s(d.decision);
    if (dec === 'approve') {
      if (x.status !== 'pending' || x.expires_at < now) fail('This request is no longer waiting - ask the visitor to log in again');
      x.status = 'active'; x.expires_at = addMs(now, VISITOR_HOURS * 3600e3);
    } else if (dec === 'reject') {
      if (x.status !== 'pending') fail('Request already decided');
      x.status = 'rejected';
    } else if (dec === 'revoke') {
      x.status = 'rejected'; x.expires_at = now;
    } else fail('Invalid decision');
    x.approved_by = me.id; x.approved_at = now;
    db.touch('sessions');
  }

  function changePassword(db, me, d, env) {
    if (hashPassword(String(d.old || ''), me.salt) !== me.hash) fail('Current password is incorrect');
    var pw = String(d.password || '');
    if (pw === String(d.old || '')) fail('The new password must be different from the current one');
    var why = pwPolicy(pw, me);
    if (why) fail(why);
    me.salt = env.uid();
    me.hash = hashPassword(pw, me.salt);
    me.must_change = '';
    db.touch('users');
  }

  function logUpdate(db, env, now, me, task, kind, from, to, note) {
    db.insert('updates', { id: env.uid(), task_id: task.id, user_id: me.id, at: now, kind: kind,
      from_status: from || '', to_status: to || '', progress: num(task.progress), note: note || '' });
  }

  /* ---------- approval requests ---------- */
  function createRequest(db, me, type, taskId, projectId, approverRole, payload, summaryText, reason, env, now) {
    var q = { id: env.uid(), type: type, task_id: taskId || '', project_id: projectId || '', requested_by: me.id,
      approver_role: approverRole, status: 'pending', payload: JSON.stringify(payload || {}), summary: summaryText || '',
      reason: reason || '', created_at: now, decided_by: '', decided_at: '', decision_note: '' };
    db.insert('requests', q);
    if (taskId) { var t = db.find('tasks', taskId); if (t) logUpdate(db, env, now, me, t, 'request', '', '', 'Change requested (waiting for ' + (approverRole === 'owner' ? 'Owner' : 'Manager') + ' approval)' + (reason ? ': ' + reason : '')); }
    notifyIds(db, env, now, approverIds(db, approverRole), me.id, 'approval', taskId ? db.find('tasks', taskId) : null,
      'Approval needed: ' + (summaryText || type), 'Requested by ' + me.name + (reason ? ' - ' + reason : '') + '. Open Approvals in the app to decide.', false);
    return { id: q.id, approver_role: approverRole };
  }

  function decideRequest(db, me, d, env, now) {
    var q = db.find('requests', s(d.id));
    if (!q) fail('Request not found');
    if (q.status !== 'pending') fail('This request was already ' + q.status);
    if (!canApprove(me, q)) fail(q.approver_role === 'owner' ? 'Only the Owner can approve this request' : 'You cannot approve this request');
    var requester = db.find('users', q.requested_by);
    if (!requester) fail('Requesting user no longer exists');
    var p = parseJson(q.payload), note = s(d.note), decision = s(d.decision);
    if (decision === 'reject') {
      q.status = 'rejected';
      if (q.type === 'subcontractor') { var sr = db.find('subcontractors', p.sub_id); if (sr) { sr.status = 'rejected'; db.touch('subcontractors'); } }
      if (q.task_id) {
        var tr = db.find('tasks', q.task_id);
        if (tr) {
          logUpdate(db, env, now, me, tr, 'rejected', '', '', 'Change request rejected' + (note ? ': ' + note : ''));
          if (q.type === 'task_modify') { var rm = respMap(tr); rm[q.requested_by] = { s: 'pending', at: now, note: 'Your change request was rejected' + (note ? ': ' + note : '') }; tr.responses = JSON.stringify(rm); db.touch('tasks'); }
        }
      }
    } else if (decision === 'approve') {
      if (q.type === 'task_new') {
        validateTask(db, p.fields, '');
        applyNewTask(db, requester, p.fields, env, now, me);
      } else if (q.type === 'task_edit') {
        var t = db.find('tasks', q.task_id);
        if (!t) fail('Task no longer exists');
        validateTask(db, p.fields, t.id);
        applyEditTask(db, requester, t, p.fields, q.reason, env, now, me);
      } else if (q.type === 'task_modify') {
        var tm = db.find('tasks', q.task_id);
        if (!tm) fail('Task no longer exists');
        var merged = taskAsFields(tm);
        if (p.fields.planned_start) merged.planned_start = p.fields.planned_start;
        if (p.fields.due_at) merged.due_at = p.fields.due_at;
        applyEditTask(db, requester, tm, merged, q.reason || 'Requested by the responsible officer', env, now, me);
        var ma = respMap(tm); ma[q.requested_by] = { s: 'confirmed', at: now, note: 'Agreed after change' }; tm.responses = JSON.stringify(ma); db.touch('tasks');
      } else if (q.type === 'reorder') {
        applyReorder(db, requester, p.project_id, p.order, q.reason, env, now, me);
      } else if (q.type === 'subcontractor') {
        var sc = db.find('subcontractors', p.sub_id);
        if (!sc) fail('Sub-contractor no longer exists');
        sc.status = 'approved'; sc.approved_by = me.id; sc.approved_at = now; db.touch('subcontractors');
      } else fail('Unknown request type');
      q.status = 'approved';
    } else fail('Invalid decision');
    q.decided_by = me.id; q.decided_at = now; q.decision_note = note;
    db.touch('requests');
    notify(db, env, now, q.requested_by === me.id ? '' : q.requested_by, 'decision', q.task_id ? db.find('tasks', q.task_id) : null,
      (q.status === 'approved' ? 'Approved: ' : 'Not approved: ') + (q.summary || q.type), 'Decided by ' + me.name + (note ? ' - ' + note : ''), false);
  }

  function cancelRequest(db, me, d) {
    var q = db.find('requests', s(d.id));
    if (!q) fail('Request not found');
    if (q.requested_by !== me.id) fail('You can only withdraw your own requests');
    if (q.status !== 'pending') fail('Request already decided');
    q.status = 'withdrawn'; db.touch('requests');
    var p = parseJson(q.payload);
    if (q.type === 'subcontractor') { var sc = db.find('subcontractors', p.sub_id); if (sc) { sc.status = 'rejected'; db.touch('subcontractors'); } }
    if (q.type === 'task_modify' && q.task_id) {
      var t = db.find('tasks', q.task_id);
      if (t) { var m = respMap(t); m[me.id] = { s: 'pending', at: '', note: 'Change request withdrawn' }; t.responses = JSON.stringify(m); db.touch('tasks'); }
    }
  }

  /* ---------- tasks ---------- */
  function dependsCycle(db, taskId, depId) {
    var seen = {}, cur = depId;
    while (cur) {
      if (cur === taskId) return true;
      if (seen[cur]) return false;
      seen[cur] = true;
      var t = db.find('tasks', cur);
      cur = t ? s(t.depends_on) : '';
    }
    return false;
  }

  /* ---------- "start after the previous task is completed" ---------- */
  var DONE_ST = ['Completed', 'Verified'];
  function laterIso(x, y) { return !x ? y : !y ? x : (x > y ? x : y); }
  /** Fills planned start / target for a chained task: the clock starts only when the previous task is completed. */
  function withClock(db, f, now, task) {
    if (f.start_rule !== 'after') return f;
    var pred = f.depends_on ? db.find('tasks', f.depends_on) : null;
    if (task && OPEN.indexOf(task.status) < 0) { f.planned_start = s(task.planned_start); f.due_at = s(task.due_at); return f; }
    if (pred && (DONE_ST.indexOf(pred.status) >= 0 || pred.status === 'Cancelled')) {
      var st = laterIso(s(pred.completed_at) || s(pred.updated_at) || now, task ? s(task.created_at) : now);
      f.planned_start = st; f.due_at = addMs(st, num(f.dur_h) * 36e5);
    } else { f.planned_start = ''; f.due_at = ''; }
    return f;
  }
  function durText(h) { h = num(h); return h >= 24 && h % 24 === 0 ? (h / 24) + ' day' + (h === 24 ? '' : 's') : h + ' hour' + (h === 1 ? '' : 's'); }
  /** The previous task finished (or was cancelled / deleted): start the clock of every task waiting for it. */
  function startDependents(db, env, now, actor, pred, why) {
    db.all('tasks').forEach(function (t) {
      if (t.depends_on !== pred.id || s(t.start_rule) !== 'after' || OPEN.indexOf(t.status) < 0 || s(t.planned_start)) return;
      t.planned_start = laterIso(now, s(t.created_at)); t.due_at = addMs(t.planned_start, num(t.dur_h) * 36e5); t.updated_at = now;
      db.touch('tasks');
      logUpdate(db, env, now, actor, t, 'clock', '', '', '⏱ Clock started: ' + pred.code + ' ' + why + '. Time allowed ' + durText(t.dur_h) + ', target ' + fmtIST(t.due_at) + '.');
      notifyIds(db, env, now, assigneeIds(t), '', 'started', t, '▶ Start now: ' + t.code + ' ' + t.title,
        pred.code + ' ' + pred.title + ' is ' + why + '. Your clock has started: ' + durText(t.dur_h) + ' allowed, target ' + fmtIST(t.due_at) + '.', t.priority === 'Emergency');
    });
  }
  /** The previous task was reopened: tasks that have not started yet go back to waiting. */
  function pauseDependents(db, env, now, actor, pred) {
    db.all('tasks').forEach(function (t) {
      if (t.depends_on !== pred.id || s(t.start_rule) !== 'after' || t.status !== 'Not Started' || !s(t.planned_start)) return;
      t.planned_start = ''; t.due_at = ''; t.updated_at = now; db.touch('tasks');
      logUpdate(db, env, now, actor, t, 'clock', '', '', '⏸ Clock reset: ' + pred.code + ' was reopened. This task waits until it is completed again.');
      notifyIds(db, env, now, assigneeIds(t), '', 'changed', t, '⏸ On hold again: ' + t.code + ' ' + t.title, pred.code + ' was reopened - wait until it is completed.', false);
    });
  }

  var TRACKED = { title: 'Title', project_id: 'Site', assignees: 'Responsible officers', subcontractor_id: 'Sub-contractor',
    priority: 'Priority', planned_start: 'Planned start', due_at: 'Target date', depends_on: 'Depends on', category: 'Category',
    start_rule: 'Start rule', dur_h: 'Time allowed (hours)' };
  var NEED_REASON = ['assignees', 'planned_start', 'due_at', 'priority'];
  var RESET_RESPONSES = ['assignees', 'planned_start', 'due_at', 'priority'];

  function taskFields(d) {
    var ids = Array.isArray(d.assignees) ? d.assignees.map(s).filter(Boolean) : listIds(d.assignees != null && d.assignees !== '' ? d.assignees : d.assignee);
    ids = listIds(ids.join(','));
    return {
      title: s(d.title), description: s(d.description), project_id: s(d.project_id), category: s(d.category) || 'Other',
      priority: s(d.priority) || 'Normal', assignee: ids[0] || '', assignees: ids.join(','), subcontractor_id: s(d.subcontractor_id),
      depends_on: s(d.depends_on), planned_start: s(d.planned_start), due_at: s(d.due_at),
      difficulty: Math.max(1, Math.min(5, Math.round(num(d.difficulty)) || 3)),
      start_rule: s(d.start_rule) === 'after' ? 'after' : '', dur_h: s(d.start_rule) === 'after' && num(d.dur_h) > 0 ? String(Math.round(num(d.dur_h) * 4) / 4) : ''
    };
  }
  function taskAsFields(t) {
    return { title: t.title, description: t.description, project_id: t.project_id, category: t.category, priority: t.priority,
      assignee: assigneeIds(t)[0] || '', assignees: assigneeIds(t).join(','), subcontractor_id: t.subcontractor_id,
      depends_on: t.depends_on, planned_start: t.planned_start, due_at: t.due_at, difficulty: num(t.difficulty) || 3,
      start_rule: s(t.start_rule), dur_h: s(t.dur_h) };
  }
  function validateTask(db, f, taskId) {
    if (!f.title) fail('Task title is required');
    if (!db.find('projects', f.project_id)) fail('Select a valid site / project');
    if (PRIORITIES.indexOf(f.priority) < 0) fail('Invalid priority');
    var ids = listIds(f.assignees);
    if (!ids.length) fail('Tick at least one responsible officer');
    ids.forEach(function (id) {
      var who = db.find('users', id);
      if (!who || !bool(who.active) || isVisitor(who)) fail('Select active responsible officers only');
    });
    if (f.depends_on && !db.find('tasks', f.depends_on)) fail('Dependency task not found');
    if (taskId && (f.depends_on === taskId || (f.depends_on && dependsCycle(db, taskId, f.depends_on)))) fail('That dependency would create a loop in the sequence');
    if (f.start_rule === 'after') {
      if (!f.depends_on) fail('Choose the previous task (Depends on) - this task starts when that one is completed');
      if (!(num(f.dur_h) > 0) || num(f.dur_h) > 24 * 366) fail('Enter the time allowed for this task (hours or days)');
    }
    if (f.subcontractor_id) {
      var sc = db.find('subcontractors', f.subcontractor_id);
      if (!sc || sc.status !== 'approved' || !bool(sc.active)) fail('Sub-contractor must be approved and active first');
    }
  }
  function curVal(task, k) { return k === 'assignees' ? assigneeIds(task).join(',') : s(task[k]); }
  function diffTask(task, f) {
    return Object.keys(TRACKED).concat(['description']).filter(function (k) { return curVal(task, k) !== s(f[k]); });
  }
  function needsReason(task, changes) {
    return changes.filter(function (k) { return NEED_REASON.indexOf(k) >= 0 && curVal(task, k); });
  }
  function approvalNote(approver) { return approver ? ' [approved by ' + approver.name + ']' : ''; }
  function taskSummaryBody(db, t, extra) {
    return 'Site: ' + (function () { var p = db.find('projects', t.project_id); return p ? p.name : ''; })() + ' · Priority: ' + t.priority +
      (t.due_at ? ' · Target: ' + fmtIST(t.due_at) : '') + (extra ? ' · ' + extra : '');
  }

  function applyNewTask(db, actor, f, env, now, approver) {
    var maxCode = 0, maxSeq = 0;
    db.all('tasks').forEach(function (t) {
      var n = parseInt(String(t.code).replace(/\D/g, ''), 10); if (n > maxCode) maxCode = n;
      if (t.project_id === f.project_id && num(t.seq) > maxSeq) maxSeq = num(t.seq);
    });
    var ids = listIds(f.assignees);
    f = withClock(db, f, now, null);
    var t = {
      id: env.uid(), code: 'T-' + pad(maxCode + 1, 4), seq: maxSeq + 1, status: 'Not Started', progress: 0,
      created_by: actor.id, created_at: now, assigned_at: now, acknowledged_at: '',
      started_at: '', completed_at: '', verified_at: '', verified_by: '', resolution: '', revision: 0, completed_by: '', responses: '{}', rating: '', reopens: 0, updated_at: now
    };
    for (var k in f) t[k] = f[k];
    t.assignee = ids[0]; t.assignees = ids.join(',');
    if (ids.indexOf(actor.id) >= 0) confirmSelf(t, actor, now);   // whoever sets the task for themselves has accepted it
    db.insert('tasks', t);
    logUpdate(db, env, now, actor, t, 'created', '', 'Not Started',
      (f.priority === 'Emergency' ? 'EMERGENCY raised. ' : '') + (f.description || '') + approvalNote(approver));
    var emg = f.priority === 'Emergency';
    notifyIds(db, env, now, ids, actor.id, 'assigned', t, (emg ? '🚨 EMERGENCY: ' : 'New task: ') + t.code + ' ' + t.title,
      taskSummaryBody(db, t, 'Assigned by ' + actor.name + (ids.length > 1 ? ' (with ' + namesOf(db, ids.filter(function (i) { return i !== actor.id; })) + ')' : '')) + '. Please open the app and Confirm, Request a change or Decline.', emg);
    if (!emg) notifyIds(db, env, now, leaderIds(db, true).filter(function (i) { var lu = db.find('users', i); return ids.indexOf(i) < 0 && lu && canSeeTask(db, lu, t); }), actor.id, 'newtask', t,
      '🆕 New task: ' + t.code + ' ' + t.title, taskSummaryBody(db, t, 'Responsible: ' + namesOf(db, ids) + ' · created by ' + actor.name + (t.start_rule === 'after' ? ' · starts when the previous task is completed' : '')), false);
    if (emg) notifyIds(db, env, now, leaderIds(db, true).filter(function (i) { return ids.indexOf(i) < 0; }), actor.id, 'emergency', t,
      '🚨 Emergency raised: ' + t.code + ' ' + t.title, taskSummaryBody(db, t, 'Responsible: ' + namesOf(db, ids)), true);
    return t;
  }

  function applyEditTask(db, actor, task, f, reason, env, now, approver) {
    f = withClock(db, f, now, task);
    var changes = diffTask(task, f);
    var needs = needsReason(task, changes);
    var tracked = changes.filter(function (k) { return TRACKED[k]; });
    if (tracked.length) {
      var rev = num(task.revision) + 1;
      tracked.forEach(function (k) {
        db.insert('revisions', { id: env.uid(), task_id: task.id, project_id: f.project_id, user_id: actor.id, at: now,
          field: TRACKED[k], old_value: curVal(task, k), new_value: s(f[k]), reason: reason, rev_no: rev, approved_by: approver ? approver.id : '' });
      });
      task.revision = rev;
      if (tracked.indexOf('assignees') >= 0) task.assigned_at = now;
      if (tracked.indexOf('project_id') >= 0) {
        var mx = 0; db.all('tasks').forEach(function (t) { if (t.project_id === f.project_id && num(t.seq) > mx) mx = num(t.seq); });
        task.seq = mx + 1;
      }
      logUpdate(db, env, now, actor, task, 'revised', '', '', 'Revision R' + rev + ': ' +
        tracked.map(function (k) { return TRACKED[k]; }).join(', ') + (reason ? ' - ' + reason : '') + approvalNote(approver));
    }
    for (var key in f) task[key] = f[key];
    var ids = listIds(task.assignees);
    task.assignee = ids[0] || task.assignee; task.assignees = ids.join(',');
    if (tracked.some(function (k) { return RESET_RESPONSES.indexOf(k) >= 0; })) {
      task.responses = '{}'; task.acknowledged_at = '';
      if (ids.indexOf(actor.id) >= 0) confirmSelf(task, actor, now);
    }
    task.updated_at = now;
    db.touch('tasks');
    if (tracked.length) notifyIds(db, env, now, ids, actor.id, 'changed', task, 'Task updated: ' + task.code + ' ' + task.title,
      tracked.map(function (k) { return TRACKED[k]; }).join(', ') + ' changed' + (reason ? ' - ' + reason : '') + '. ' + taskSummaryBody(db, task, '') + (tracked.some(function (k) { return RESET_RESPONSES.indexOf(k) >= 0; }) ? ' Please confirm again.' : ''), false);
    return task;
  }

  function saveTask(db, me, d, env, now) {
    var f = taskFields(d), r = role(me);
    if (d.id && !isTop(me)) {   // keep the Owner on a shared task even though they cannot see him in the form
      var old0 = db.find('tasks', s(d.id));
      if (old0) {
        var os = ownerIdSet(db), keepO = assigneeIds(old0).filter(function (i) { return os[i]; });
        if (keepO.length) { var ids2 = listIds(f.assignees); keepO.forEach(function (i) { if (ids2.indexOf(i) < 0) ids2.push(i); }); f.assignees = ids2.join(','); f.assignee = ids2[0]; }
      }
    }
    validateTask(db, f, d.id ? s(d.id) : '');
    f = withClock(db, f, now, d.id ? db.find('tasks', s(d.id)) : null);
    var mine = listIds(f.assignees).indexOf(me.id) >= 0;
    if (!d.id) {
      if (canPlan(me)) return { task: applyNewTask(db, me, f, env, now, null) };
      if (r === 'executor' && !mine && !f.subcontractor_id) fail('You can raise tasks only with yourself ticked, or for your sub-contractor');
      if (f.priority === 'Emergency') {
        if (r === 'executor' && !mine) fail('Raise emergencies with yourself ticked; the Manager will re-plan');
        return { task: applyNewTask(db, me, f, env, now, null) };
      }
      var ar = (r === 'planner' && !f.subcontractor_id) ? 'owner' : 'manager';
      return { request: createRequest(db, me, 'task_new', '', f.project_id, ar, { fields: f }, f.title, '', env, now) };
    }
    var task = db.find('tasks', s(d.id));
    if (!task) fail('Task not found');
    var reason = s(d.reason);
    if (canPlan(me)) return { task: applyEditTask(db, me, task, f, reason, env, now, null) };
    if (r !== 'planner') fail('Your role is execution only. Ask the Planner or Manager to change the plan, or use "Need change" on the task.');
    var changes = diffTask(task, f);
    if (!changes.length) fail('No changes to submit');
    var needs = needsReason(task, changes);
    if (db.all('requests').some(function (q) { return q.task_id === task.id && q.status === 'pending' && q.requested_by === me.id && q.type === 'task_edit'; }))
      fail('You already have a change waiting for approval on this task');
    var ar2 = (task.subcontractor_id || f.subcontractor_id) ? 'manager' : 'owner';
    return { request: createRequest(db, me, 'task_edit', task.id, task.project_id, ar2, {
      fields: f, changes: changes.map(function (k) { return { field: k, label: TRACKED[k] || 'Description', old: curVal(task, k), new: s(f[k]) }; })
    }, task.code + ' ' + task.title, reason, env, now) };
  }

  /** Officer response to an assigned task: confirm / deny / ask for a change of dates. */
  function respondTask(db, me, d, env, now) {
    var t = db.find('tasks', s(d.id));
    if (!t) fail('Task not found');
    if (!isAssignee(t, me.id)) fail('Only the responsible officers of this task can respond');
    if (OPEN.indexOf(t.status) < 0) fail('This task is no longer open');
    var kind = s(d.response), note = s(d.note), m = respMap(t), who = leaderIds(db, true);
    var base = t.code + ' ' + t.title;
    if (kind === 'confirm') {
      m[me.id] = { s: 'confirmed', at: now, note: note };
      if (!s(t.acknowledged_at)) t.acknowledged_at = now;
      logUpdate(db, env, now, me, t, 'confirmed', '', '', note || 'Confirmed the task');
      notifyIds(db, env, now, [t.created_by], me.id, 'response', t, me.name + ' confirmed: ' + base, note, false);
    } else if (kind === 'deny') {
      m[me.id] = { s: 'denied', at: now, note: note };
      logUpdate(db, env, now, me, t, 'denied', '', '', note);
      notifyIds(db, env, now, [t.created_by].concat(who), me.id, 'response', t, me.name + ' DECLINED: ' + base, note + ' Please re-assign or discuss.', true);
    } else if (kind === 'modify') {
      if (isTop(me)) fail('You are the Owner - edit the task directly');
      var due = s(d.due_at), start = s(d.planned_start), fields = {};
      if (due && isNaN(Date.parse(due))) fail('Invalid deadline'); if (start && isNaN(Date.parse(start))) fail('Invalid start date');
      if (due && due !== s(t.due_at)) fields.due_at = due;
      if (start && start !== s(t.planned_start)) fields.planned_start = start;
      if (!fields.due_at && !fields.planned_start) fail('Pick a new deadline or start date');
      if (db.all('requests').some(function (q) { return q.type === 'task_modify' && q.task_id === t.id && q.requested_by === me.id && q.status === 'pending'; })) fail('You already have a change request waiting on this task');
      var ar = role(me) === 'manager' ? 'owner' : 'manager';
      var rq = createRequest(db, me, 'task_modify', t.id, t.project_id, ar, { fields: fields, user: me.id },
        base, note, env, now);
      m[me.id] = { s: 'modify', at: now, note: note, due_at: fields.due_at || '', planned_start: fields.planned_start || '', request: rq.id };
    } else fail('Unknown response');
    t.responses = JSON.stringify(m); t.updated_at = now;
    db.touch('tasks');
  }

  function deleteTask(db, me, d, env, now) {
    if (!isTop(me)) fail('Only the Owner can delete tasks');
    var id = s(d.id);
    if (!db.find('tasks', id)) fail('Task not found');
    var gone = db.find('tasks', id);
    if (gone) startDependents(db, env, now, me, gone, 'deleted');
    db.all('tasks').forEach(function (t) { if (t.depends_on === id) { t.depends_on = ''; t.start_rule = ''; } });
    db.remove('tasks', function (t) { return t.id === id; });
    db.remove('updates', function (u) { return u.task_id === id; });
    db.remove('revisions', function (r) { return r.task_id === id; });
  }

  function taskAction(db, me, d, env, now) {
    var task = db.find('tasks', s(d.id));
    if (!task) fail('Task not found');
    if (!canActTask(db, me, task)) fail('Only the responsible officers, the sub-contractor supervisor or a Manager can update this task');
    var op = s(d.op), note = s(d.note), from = task.status, to = from;
    var need = function (cond, msg) { if (!cond) fail(msg); };
    var planOnly = function () { if (!canPlan(me)) fail('Only the Owner or Manager can do this'); };
    var mineT = isAssignee(task, me.id);
    switch (op) {
      case 'ack':
        need(!task.acknowledged_at, 'Already acknowledged');
        task.acknowledged_at = now; break;
      case 'start':
        need(from === 'Not Started' || from === 'On Hold', 'Task cannot be started from "' + from + '"');
        if (s(task.start_rule) === 'after' && !s(task.planned_start) && !canPlan(me)) {
          var pw = db.find('tasks', task.depends_on); fail('Wait for ' + (pw ? pw.code + ' ' + pw.title : 'the previous task') + ' to be completed - this task starts after it');
        }
        to = 'In Progress'; if (!task.started_at) task.started_at = now; if (mineT) confirmSelf(task, me, now); else if (!task.acknowledged_at) task.acknowledged_at = now; break;
      case 'hold':
        need(from === 'In Progress' || from === 'Not Started', 'Only active tasks can be put on hold');
        to = 'On Hold'; break;
      case 'complete':
        need(OPEN.indexOf(from) >= 0, 'Task is not open');
        to = 'Completed'; task.completed_at = now; task.completed_by = me.id; task.progress = 100; task.resolution = note || 'Completed';
        if (!task.started_at) task.started_at = now; if (mineT) confirmSelf(task, me, now); else if (!task.acknowledged_at) task.acknowledged_at = now; break;
      case 'verify':
        planOnly(); need(from === 'Completed', 'Only completed tasks can be verified');
        to = 'Verified'; task.verified_at = now; task.verified_by = me.id;
        var rt = Math.round(num(d.rating)); if (rt >= 1 && rt <= 5) task.rating = rt; break;
      case 'rate':
        planOnly(); need(from === 'Completed' || from === 'Verified', 'Only completed tasks can be rated');
        var rt2 = Math.round(num(d.rating)); need(rt2 >= 1 && rt2 <= 5, 'Choose 1 to 5 stars'); task.rating = rt2; break;
      case 'reopen':
        planOnly(); need(['Completed', 'Verified', 'Cancelled'].indexOf(from) >= 0, 'Task is already open');
        to = 'In Progress'; task.completed_at = ''; task.completed_by = ''; task.verified_at = ''; task.verified_by = ''; task.rating = ''; task.reopens = num(task.reopens) + 1; break;
      case 'cancel':
        planOnly(); need(OPEN.indexOf(from) >= 0, 'Only open tasks can be cancelled');
        to = 'Cancelled'; break;
      default: fail('Unknown task action');
    }
    task.status = to; task.updated_at = now;
    db.touch('tasks');
    logUpdate(db, env, now, me, task, op, from, to, note);
    var base = task.code + ' ' + task.title, ids = assigneeIds(task);
    if (op === 'complete') startDependents(db, env, now, me, task, 'completed');
    if (op === 'cancel') startDependents(db, env, now, me, task, 'cancelled');
    if (op === 'reopen') pauseDependents(db, env, now, me, task);
    if (op === 'complete') notifyIds(db, env, now, [task.created_by].concat(leaderIds(db, true)).concat(ids), me.id, 'completed', task, 'Completed: ' + base, 'Marked complete by ' + me.name + '. ' + note, false);
    else if (op === 'verify') notifyIds(db, env, now, ids, me.id, 'verified', task, 'Verified & closed: ' + base, 'Verified by ' + me.name + '.', false);
    else if (op === 'reopen' || op === 'cancel') notifyIds(db, env, now, ids, me.id, 'changed', task, (op === 'reopen' ? 'Reopened: ' : 'Cancelled: ') + base, note, false);
  }

  function addUpdate(db, me, d, env, now) {
    var task = db.find('tasks', s(d.id));
    if (!task) fail('Task not found');
    if (!canActTask(db, me, task)) fail('Only the responsible officers or a Manager can update this task');
    var note = s(d.note);
    if (!note) fail('Please write the update');
    if (d.progress !== '' && d.progress != null) task.progress = Math.max(0, Math.min(100, Math.round(num(d.progress))));
    if (isAssignee(task, me.id)) confirmSelf(task, me, now);
    task.updated_at = now;
    db.touch('tasks');
    logUpdate(db, env, now, me, task, 'update', '', '', note);
  }

  function history(db, me, d) {
    var id = s(d.id), t = db.find('tasks', id);
    if (!t || !canSeeTask(db, me, t)) fail('Task not found');
    return {
      updates: db.all('updates').filter(function (u) { return u.task_id === id; }).concat(
        String(t.created_at || '') < new Date(Date.now() - (ARCHIVE_DAYS - 10) * 864e5).toISOString() ? db.all('archive_updates').filter(function (u) { return u.task_id === id; }) : []),
      revisions: db.all('revisions').filter(function (r) { return r.task_id === id; })
    };
  }

  /* ---------- sequence ---------- */
  function sortedCodes(tasks) { return tasks.slice().sort(function (a, b) { return num(a.seq) - num(b.seq); }).map(function (t) { return t.code; }); }
  /** Closed work keeps its place at the front; the submitted (open) tasks follow in the new order. */
  function fullOrder(tasks, order) {
    var seen = {}, mine = (order || []).filter(function (id) { return id && !seen[id] && (seen[id] = 1); }), inSet = {};
    mine.forEach(function (id) { inSet[id] = 1; });
    var rest = tasks.filter(function (t) { return !inSet[t.id]; }).sort(function (a, b) { return num(a.seq) - num(b.seq); }).map(function (t) { return t.id; });
    var ids = {}; tasks.forEach(function (t) { ids[t.id] = 1; });
    return rest.concat(mine.filter(function (id) { return ids[id]; }));
  }
  function openCodes(tasks) { return sortedCodes(tasks.filter(function (t) { return OPEN.indexOf(t.status) >= 0; })); }
  function reorder(db, me, d, env, now) {
    var pid = s(d.project_id), order = Array.isArray(d.order) ? d.order.map(s).filter(Boolean) : [], reason = s(d.reason);
    if (!order.length) fail('Nothing to reorder');
    var tasks = db.all('tasks').filter(function (t) { return t.project_id === pid; });
    var byId = {}; tasks.forEach(function (t) { byId[t.id] = t; });
    order = fullOrder(tasks, order);
    var changed = order.some(function (id, i) { return byId[id] && num(byId[id].seq) !== i + 1; });
    if (!changed) fail('Sequence is unchanged');
    if (canPlan(me)) { applyReorder(db, me, pid, order, reason, env, now, null); return {}; }
    if (role(me) !== 'planner') fail('Only planners can change the sequence');
    var newCodes = order.filter(function (id) { return byId[id]; }).map(function (id) { return byId[id].code; });
    return { request: createRequest(db, me, 'reorder', '', pid, 'owner',
      { project_id: pid, order: order, old_order: openCodes(tasks).join(' > '), new_order: newCodes.filter(function (c) { var t = tasks.filter(function (x) { return x.code === c; })[0]; return t && OPEN.indexOf(t.status) >= 0; }).join(' > ') },
      'Sequence change', reason, env, now) };
  }
  function applyReorder(db, actor, pid, order, reason, env, now, approver) {
    var tasks = db.all('tasks').filter(function (t) { return t.project_id === pid; });
    var byId = {}; tasks.forEach(function (t) { byId[t.id] = t; });
    var oldOrder = openCodes(tasks);
    var revNo = db.all('revisions').filter(function (r) { return !r.task_id && r.project_id === pid; }).length + 1;
    var moved = 0;
    order.forEach(function (id, i) {
      var t = byId[id]; if (!t) return;
      if (num(t.seq) !== i + 1) {
        db.insert('revisions', { id: env.uid(), task_id: t.id, project_id: pid, user_id: actor.id, at: now,
          field: 'Sequence', old_value: String(t.seq), new_value: String(i + 1), reason: reason, rev_no: num(t.revision) + 1, approved_by: approver ? approver.id : '' });
        t.revision = num(t.revision) + 1; t.seq = i + 1; t.updated_at = now; moved++;
      }
    });
    if (!moved) fail('Sequence is unchanged');
    db.insert('revisions', { id: env.uid(), task_id: '', project_id: pid, user_id: actor.id, at: now, field: 'Sequence',
      old_value: oldOrder.join(' > '), new_value: openCodes(tasks).join(' > '), reason: reason, rev_no: revNo, approved_by: approver ? approver.id : '' });
    db.touch('tasks');
  }

  /* ---------- sub-contractors ---------- */
  function saveSubcontractor(db, me, d, env, now) {
    var name = s(d.name), sup = s(d.supervisor) || me.id;
    if (!name) fail('Sub-contractor name is required');
    var su = db.find('users', sup);
    if (!su || !bool(su.active) || isVisitor(su)) fail('Select a valid supervising officer');
    if (d.id) {
      if (!canPlan(me)) fail('Only the Owner or Manager can edit sub-contractors');
      var x = db.find('subcontractors', s(d.id)); if (!x) fail('Sub-contractor not found');
      x.name = name; x.trade = s(d.trade); x.phone = s(d.phone); x.supervisor = sup; x.active = bool(d.active) ? 'true' : 'false';
      db.touch('subcontractors');
      return {};
    }
    var direct = canPlan(me);
    var row = { id: env.uid(), name: name, trade: s(d.trade), phone: s(d.phone), supervisor: sup,
      status: direct ? 'approved' : 'pending', active: 'true', created_by: me.id, created_at: now,
      approved_by: direct ? me.id : '', approved_at: direct ? now : '' };
    db.insert('subcontractors', row);
    if (direct) return {};
    return { request: createRequest(db, me, 'subcontractor', '', '', 'manager', { sub_id: row.id }, 'New sub-contractor: ' + name + (row.trade ? ' (' + row.trade + ')' : ''), '', env, now) };
  }

  /* ---------- reports, sites, users ---------- */
  function saveReport(db, me, d, env, now) {
    var f = { date: s(d.date), project_id: s(d.project_id), work_done: s(d.work_done), manpower: s(d.manpower),
      materials: s(d.materials), issues: s(d.issues), next_plan: s(d.next_plan), weather: s(d.weather) };
    if (!/^\d{4}-\d{2}-\d{2}$/.test(f.date)) fail('Report date is required');
    if (!db.find('projects', f.project_id)) fail('Select a valid site / project');
    if (!f.work_done) fail('Please describe the work done');
    if (d.id) {
      var r = db.find('reports', d.id);
      if (!r) fail('Report not found');
      if (r.user_id !== me.id && !canPlan(me)) fail('You can only edit your own reports');
      for (var k in f) r[k] = f[k];
      r.updated_at = now; db.touch('reports');
      return;
    }
    var dup = db.all('reports').filter(function (x) { return x.user_id === me.id && x.date === f.date && x.project_id === f.project_id; });
    if (dup.length) fail('You already submitted a report for this site and date - edit that one instead');
    var row = { id: env.uid(), user_id: me.id, created_at: now, updated_at: now };
    for (var k2 in f) row[k2] = f[k2];
    db.insert('reports', row);
  }

  function deleteReport(db, me, d) {
    var r = db.find('reports', s(d.id));
    if (!r) fail('Report not found');
    if (r.user_id !== me.id && !canPlan(me)) fail('You can only delete your own reports');
    db.remove('reports', function (x) { return x.id === r.id; });
  }

  function saveProject(db, me, d, env, now) {
    if (!canPlan(me)) fail('Only the Owner or Manager can manage sites');
    var name = s(d.name);
    if (!name) fail('Site / project name is required');
    if (d.id) {
      var p = db.find('projects', d.id); if (!p) fail('Site not found');
      p.name = name; p.location = s(d.location); p.active = bool(d.active) ? 'true' : 'false'; db.touch('projects');
    } else {
      db.insert('projects', { id: env.uid(), name: name, location: s(d.location), active: 'true', created_at: now });
    }
  }

  function saveUser(db, me, d, env, now) {
    if (!isTop(me)) fail('Only the Owner can manage users');
    var id = s(d.id).toLowerCase(), name = s(d.name), r = s(d.role), pw = String(d.password || '');
    var login = s(d.login).toLowerCase() || id, email = s(d.email);
    if (!/^[a-z0-9._-]{2,20}$/.test(id)) fail('User ID must be 2-20 letters/numbers');
    if (!name) fail('Name is required');
    if (!ROLES[r]) fail('Invalid role');
    if (pw && pw.length < 6) fail('Password must be at least 6 characters');
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@,;]+([\s,;]+[^\s@]+@[^\s@]+\.[^\s@,;]+)*$/.test(email)) fail('Enter a valid email (several emails: separate with commas)');
    if (loginTaken(db, login, id)) fail('That login / email is already used by another user');
    var u = db.find('users', id);
    if (d.isNew) {
      if (u) fail('User ID already exists');
      if (!pw) fail('Password is required for a new user');
      var salt = env.uid();
      db.insert('users', { id: id, login: login, name: name, role: r, title: s(d.title), phone: s(d.phone), email: email, active: 'true',
        salt: salt, hash: hashPassword(pw, salt), fails: 0, locked_until: '', must_change: 'true', created_at: now });
      return;
    }
    if (!u) fail('User not found');
    var active = bool(d.active);
    if (u.id === me.id && (!active || r !== 'owner')) fail('You cannot deactivate or demote yourself');
    u.login = login; u.name = name; u.role = r; u.title = s(d.title); u.phone = s(d.phone); u.email = email; u.active = active ? 'true' : 'false';
    if (pw) { u.salt = env.uid(); u.hash = hashPassword(pw, u.salt); u.fails = 0; u.locked_until = ''; u.must_change = 'true'; db.remove('sessions', function (x) { return x.user_id === u.id; }); }
    db.touch('users');
  }

  function saveSettings(db, me, d) {
    if (!isTop(me)) fail('Only the Owner can change settings');
    var g = s(d.wa_group);
    if (g && !/^https:\/\/chat\.whatsapp\.com\/[A-Za-z0-9]+/.test(g)) fail('Enter a WhatsApp group invite link (https://chat.whatsapp.com/...)');
    var row = db.find('settings', 'wa_group', 'key');
    if (row) row.value = g; else db.insert('settings', { key: 'wa_group', value: g });
    db.touch('settings');
  }

  /* ---------- readings / activity log (with photos) ---------- */
  function parseImages(v) { var a = []; try { a = JSON.parse(v || '[]'); } catch (e) { } return Array.isArray(a) ? a : []; }
  function canSeeReading(db, me, x) { return (!isVisitor(me) || isMonitor(me)) && (isTop(me) || (!ownerIdSet(db)[x.user_id] && (canPlan(me) || isMonitor(me) || x.user_id === me.id))); }
  function dropImages(env, list) {
    if (!env.files || !env.files.remove) return;
    list.forEach(function (im) { try { env.files.remove(im.f); env.files.remove(im.t); } catch (e) { } });
  }

  function saveReading(db, me, d, env, now) {
    var date = s(d.date);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) fail('Date is required');
    var pid = s(d.project_id);
    if (!db.find('projects', pid)) fail('Select a valid site / project');
    var tid = s(d.task_id), sid = s(d.subcontractor_id);
    if (tid && !db.find('tasks', tid)) fail('Task not found');
    if (sid && !db.find('subcontractors', sid)) fail('Sub-contractor not found');
    var fv = s(d.from_val), tv = s(d.to_val), fn = fv === '' ? null : Number(fv), tn = tv === '' ? null : Number(tv);
    if ((fv !== '' && !isFinite(fn)) || (tv !== '' && !isFinite(tn))) fail('Reading values (from / to) must be numbers');
    var qty = '';
    if (fn !== null && tn !== null) qty = Math.round(Math.abs(tn - fn) * 1000) / 1000;
    else if (s(d.qty) !== '') { var qn = Number(d.qty); if (!isFinite(qn)) fail('Quantity must be a number'); qty = qn; }
    var f = { activity: s(d.activity).slice(0, 80), location: s(d.location).slice(0, 160), location_to: s(d.location_to).slice(0, 160),
      unit: s(d.unit).slice(0, 20), details: s(d.details).slice(0, 2000) };
    if (!f.details && qty === '' && !f.activity) fail('Enter the reading / work details');
    var imgs = (Array.isArray(d.images) ? d.images : []).slice(0, 6).map(function (x) { return { f: s(x && x.f), t: s(x && x.t) }; });
    imgs.forEach(function (x) { if (!IMG_ID_RE.test(x.f) || !IMG_ID_RE.test(x.t)) fail('Invalid photo reference'); });
    var vals = { date: date, project_id: pid, task_id: tid, subcontractor_id: sid, from_val: fv, to_val: tv, qty: qty, images: JSON.stringify(imgs) };
    for (var k in f) vals[k] = f[k];
    if (d.id) {
      var r = db.find('readings', s(d.id));
      if (!r) fail('Reading not found');
      if (r.user_id !== me.id && !isTop(me)) fail('You can only edit your own readings');
      if (bool(r.recorded) && !isTop(me)) fail('This reading is already recorded and locked');
      var keep = {}; imgs.forEach(function (x) { keep[x.f] = 1; });
      dropImages(env, parseImages(r.images).filter(function (x) { return !keep[x.f]; }));
      for (var k2 in vals) r[k2] = vals[k2];
      r.updated_at = now; db.touch('readings');
      return;
    }
    var row = { id: env.uid(), user_id: me.id, at: now, created_at: now, updated_at: now, recorded: '', recorded_by: '', recorded_at: '' };
    for (var k3 in vals) row[k3] = vals[k3];
    db.insert('readings', row);
  }

  function deleteReading(db, me, d, env) {
    var r = db.find('readings', s(d.id));
    if (!r) fail('Reading not found');
    if (r.user_id !== me.id && !isTop(me)) fail('You can only delete your own readings');
    if (bool(r.recorded) && !isTop(me)) fail('This reading is already recorded and locked');
    dropImages(env, parseImages(r.images));
    db.remove('readings', function (x) { return x.id === r.id; });
  }

  function recordReadings(db, me, d, now) {
    if (!isTop(me)) fail('Only the Owner can mark readings as recorded');
    var ids = Array.isArray(d.ids) ? d.ids.map(s) : [], on = d.value !== false && d.value !== 'false';
    var n = 0;
    db.all('readings').forEach(function (x) {
      if (ids.indexOf(x.id) < 0) return;
      x.recorded = on ? 'true' : ''; x.recorded_by = on ? me.id : ''; x.recorded_at = on ? now : ''; n++;
    });
    if (!n) fail('No readings selected');
    db.touch('readings');
  }

  function uploadImage(me, d, env, now) {
    if (!env.files) fail('Photo storage is not available');
    var mime = s(d.mime), full = String(d.full || ''), thumb = String(d.thumb || '');
    if (['image/jpeg', 'image/png', 'image/webp'].indexOf(mime) < 0) fail('Only JPEG, PNG or WebP photos are allowed');
    if (!full || !thumb) fail('Photo data missing');
    if (full.length > 2400000 || thumb.length > 160000) fail('Photo is too large');
    if (!/^[A-Za-z0-9+\/]+=*$/.test(full) || !/^[A-Za-z0-9+\/]+=*$/.test(thumb)) fail('Invalid photo data');
    var base = 'rip-' + now.slice(0, 10) + '-' + me.id;
    return { f: env.files.save(full, mime, base + '.jpg'), t: env.files.save(thumb, mime, base + '-thumb.jpg') };
  }

  /** Returns data-URLs for photos that belong to readings the user may see (never arbitrary file ids). */
  function getImages(db, me, d, env) {
    if (!env.files) fail('Photo storage is not available');
    var want = (Array.isArray(d.ids) ? d.ids : []).map(s).slice(0, 12), ok = {};
    db.all('readings').forEach(function (x) {
      if (!canSeeReading(db, me, x)) return;
      parseImages(x.images).forEach(function (im) { ok[im.f] = 1; ok[im.t] = 1; });
    });
    var out = {};
    want.forEach(function (id) { if (ok[id]) { try { out[id] = env.files.load(id); } catch (e) { out[id] = ''; } } });
    return out;
  }

  /* ---------- printable summary data ---------- */
  /** Everything finished on one site since day 1 (fetched when the Full history tab is opened). */
  function siteHistory(db, me, d) {
    var pid = s(d && d.project_id);
    if (!db.find('projects', pid)) fail('Site not found');
    return {
      tasks: db.all('tasks').filter(function (t) { return t.project_id === pid && OPEN.indexOf(t.status) < 0 && canSeeTask(db, me, t); }).map(function (t) { return mapTaskFor(db, me, t); }),
      revisions: db.all('revisions').filter(function (x) { return !x.task_id && x.project_id === pid; })
    };
  }
  function exportTasks(db, me) {
    if (!canPlan(me)) fail('Only the Owner or Manager can export all tasks');
    return db.all('tasks').filter(function (t) { return canSeeTask(db, me, t); }).map(function (t) { return mapTaskFor(db, me, t); });
  }
  function summary(db, me, d) {
    if (!isTop(me)) fail('Only the Owner can print summaries');
    d = d || {};
    var from = s(d.from), to = s(d.to), now0 = function () { return new Date().toISOString(); };
    if (isNaN(Date.parse(from)) || isNaN(Date.parse(to))) fail('Choose a valid period');
    var inR = function (iso) { return iso && iso >= from && iso <= to; };
    return {
      updates: db.all('updates').filter(function (u) { return inR(u.at); }),
      readings: db.all('readings').filter(function (x) { return inR(x.at); }),
      tasks: db.all('tasks').filter(function (t) { return inR(t.created_at) || inR(t.completed_at); }).map(function (t) { return mapTaskFor(db, me, t); }),
      reports: db.all('reports').filter(function (x) { return x.date >= istDate(from || now0()) && x.date <= istDate(to || now0()); }),
      revisions: db.all('revisions').filter(function (r) { return inR(r.at); }),
      requests: db.all('requests').filter(function (q) { return inR(q.created_at) || inR(q.decided_at); }).map(function (q) {
        var c = {}; TABLES.requests.forEach(function (k) { c[k] = q[k] == null ? '' : q[k]; }); c.payload = parseJson(q.payload); return c;
      })
    };
  }

  /* ---------- scoreboard: ranking out of 100 (Owner not ranked) ---------- */
  var SCORE_W = { att: 15, timely: 25, diff: 20, quality: 15, report: 10, backlog: 10, resp: 5 };
  var SCORE_LABEL = { att: 'Attendance', timely: 'Timely delivery', diff: 'Task difficulty handled', quality: 'Work acceptance & rating', report: 'Planning – daily reports', backlog: 'Clearing – no overdue backlog', resp: 'Responsiveness (confirms in 4 h)' };
  function monthRange(now, offset) {
    var d = istDate(now), y = +d.slice(0, 4), m = +d.slice(5, 7) - 1 + offset, first = new Date(Date.UTC(y, m, 1));
    return { start: Date.UTC(y, m, 1) - TZ_MIN * 60000, end: Date.UTC(y, m + 1, 1) - TZ_MIN * 60000, key: first.toISOString().slice(0, 7), label: MON[first.getUTCMonth()] + ' ' + first.getUTCFullYear() };
  }
  function eachDate(from, to, fn) {
    var d = Date.parse(from + 'T00:00:00Z'), e = Date.parse(to + 'T00:00:00Z');
    for (var i = 0; i < 400 && d <= e; i++, d += 864e5) fn(new Date(d).toISOString().slice(0, 10), new Date(d).getUTCDay());
  }
  function scoreFor(db, u, R, now, attRows, repRows) {
    var uid = u.id, today = istDate(now), nowMs = Date.parse(now);
    var inR = function (iso) { var x = Date.parse(iso); return !isNaN(x) && x >= R.start && x < R.end; };
    var T = db.all('tasks').filter(function (t) { return t.status !== 'Cancelled' && isAssignee(t, uid) && (inR(t.assigned_at) || inR(t.completed_at)); });
    var done = T.filter(function (t) { return (t.status === 'Completed' || t.status === 'Verified') && inR(t.completed_at); });
    var withDue = done.filter(function (t) { return t.due_at; });
    var timely = withDue.length ? withDue.filter(function (t) { return Date.parse(t.completed_at) <= Date.parse(t.due_at); }).length / withDue.length : null;
    var dw = function (t) { return num(t.difficulty) || 3; };
    var sumAll = T.reduce(function (a, t) { return a + dw(t); }, 0), sumDone = done.reduce(function (a, t) { return a + dw(t); }, 0);
    var diff = sumAll ? sumDone / sumAll : null;
    var judged = done.filter(function (t) { return t.status === 'Verified' || num(t.reopens) > 0; });
    var accept = judged.length ? judged.filter(function (t) { return t.status === 'Verified' && !num(t.reopens); }).length / judged.length : null;
    var rated = done.filter(function (t) { return num(t.rating) > 0; });
    var rateAvg = rated.length ? rated.reduce(function (a, t) { return a + num(t.rating); }, 0) / rated.length / 5 : null;
    var quality = (accept != null && rateAvg != null) ? (accept + rateAvg) / 2 : (accept != null ? accept : rateAvg);
    var first = istDate(new Date(R.start).toISOString()), last = istDate(new Date(Math.min(R.end - 1, nowMs)).toISOString());
    var from = u.created_at && istDate(u.created_at) > first ? istDate(u.created_at) : first, pres = 0, abs = 0, wd = 0, repDays = {};
    var amap = {}; attRows.forEach(function (a) { if (a.user_id === uid) amap[a.date] = a.status; });
    repRows.forEach(function (r) { if (r.user_id === uid) repDays[r.date] = 1; });
    var repN = 0;
    eachDate(from, last, function (d, dow) {
      if (dow === 0) return;
      wd++; if (repDays[d]) repN++;
      var st = amap[d];
      if (st === 'present') pres++; else if (st === 'absent') abs++; else if (st === 'leave' || st === 'holiday') wd--; else if (d !== today) abs++;
    });
    var att = (pres + abs) ? pres / (pres + abs) : null, report = wd > 0 ? Math.min(1, repN / Math.max(1, wd)) : null;
    var open = db.all('tasks').filter(function (t) { return OPEN.indexOf(t.status) >= 0 && isAssignee(t, uid); });
    var odN = open.filter(function (t) { return t.due_at && Date.parse(t.due_at) < nowMs; }).length;
    var backlog = open.length ? 1 - odN / open.length : (T.length ? 1 : null);
    var ta = T.filter(function (t) { return inR(t.assigned_at); }), okR = 0, denR = 0;
    ta.forEach(function (t) {
      var rr = respMap(t)[uid], at = rr && rr.at ? Date.parse(rr.at) : (assigneeIds(t).length === 1 && t.acknowledged_at ? Date.parse(t.acknowledged_at) : NaN), a0 = Math.max(Date.parse(t.assigned_at), s(t.start_rule) === 'after' && s(t.planned_start) ? Date.parse(t.planned_start) : 0);
      var good = !isNaN(at) && at - a0 <= 4 * 3600e3;
      if (good) { okR++; denR++; } else if (nowMs - a0 > 4 * 3600e3) denR++;
    });
    var resp = denR ? okR / denR : null;
    var comps = { att: att, timely: timely, diff: diff, quality: quality, report: report, backlog: backlog, resp: resp };
    var wsum = 0, acc = 0;
    Object.keys(SCORE_W).forEach(function (k) { if (comps[k] != null) { wsum += SCORE_W[k]; acc += SCORE_W[k] * comps[k]; } });
    return { user_id: uid, score: wsum ? Math.round(acc / wsum * 100) : null, comps: comps, n: { assigned: T.length, done: done.length } };
  }
  function scoreboard(db, now) {
    var users = db.all('users').filter(function (u) { return bool(u.active) && !isVisitor(u) && role(u) !== 'owner'; });
    var attRows = db.all('attendance'), repRows = db.all('reports');
    var build = function (off) {
      var R = monthRange(now, off), rows = users.map(function (u) { return scoreFor(db, u, R, now, attRows, repRows); });
      rows.sort(function (a, b) { return (b.score == null ? -1 : b.score) - (a.score == null ? -1 : a.score) || b.n.done - a.n.done; });
      rows.forEach(function (r, i) { r.rank = i + 1; });
      var star = rows.length && rows[0].score != null && rows[0].score > 0 ? rows[0].user_id : '';
      return { key: R.key, label: R.label, rows: rows, star: star };
    };
    return { cur: build(0), prev: build(-1), weights: SCORE_W, labels: SCORE_LABEL };
  }

  /* ---------- e-mail: queued notifications and the daily digest (sent by the backend adapter) ---------- */
  var DEFAULT_APP_URL = 'https://www.royalinfraprojects.com/backend/';
  function appUrlOf(db) { var r = db.find('settings', 'app_url', 'key'); return (r && s(r.value)) || DEFAULT_APP_URL; }
  function h(v) { return String(v == null ? '' : v).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
  function firstName(u) { return s(u.name).split(' ')[0] || 'there'; }
  function mailShell(title, bodyHtml, url) {
    return '<div style="font-family:Arial,Helvetica,sans-serif;max-width:620px;margin:auto;color:#1b2230">' +
      '<div style="background:#13233f;color:#fff;padding:14px 18px;border-radius:10px 10px 0 0"><b>Royal Infra Projects</b><div style="font-size:12px;color:#9fb0cc">Task Planning &amp; Monitoring</div></div>' +
      '<div style="border:1px solid #e3e6ec;border-top:0;padding:18px;border-radius:0 0 10px 10px"><h2 style="margin:0 0 12px;font-size:18px">' + h(title) + '</h2>' + bodyHtml +
      '<p style="margin:22px 0 0"><a href="' + h(url) + '" style="background:#d99a1e;color:#13233f;text-decoration:none;font-weight:bold;padding:10px 18px;border-radius:8px;display:inline-block">Open the Task Monitor</a></p></div></div>';
  }

  /** Jobs for notifications not yet e-mailed: one e-mail per person per run. */
  function prepareEmails(store, env) {
    var db = makeDb(store), now = nowIso(env), url = appUrlOf(db), by = {}, jobs = [], cutoff = addMs(now, -2 * 864e5);
    db.all('notifications').forEach(function (x) { if (!x.emailed) { if (x.at < cutoff || x.kind === 'newtask') { x.emailed = 'skipped'; db.touch('notifications'); } else (by[x.user_id] = by[x.user_id] || []).push(x); } });
    Object.keys(by).forEach(function (uid) {
      var u = db.find('users', uid), list = by[uid].sort(function (a, b) { return a.at < b.at ? -1 : 1; });
      var to = u ? emailsOf(u) : [];
      if (!u || !to.length || !bool(u.active)) { list.forEach(function (x) { x.emailed = 'skipped'; }); db.touch('notifications'); return; }
      var urgent = list.some(function (x) { return bool(x.urgent); });
      var subject = (urgent && list.length === 1 ? '' : (urgent ? '🚨 ' : '')) + (list.length === 1 ? list[0].title : 'Royal Infra: ' + list.length + ' new updates');
      var text = 'Hello ' + firstName(u) + ',\n\n' + list.map(function (x) { return '• ' + x.title + (x.body ? '\n  ' + x.body : ''); }).join('\n\n') + '\n\nOpen the Task Monitor: ' + url + '\n';
      var body = list.map(function (x) { return '<p style="margin:0 0 12px"><b>' + h(x.title) + '</b>' + (x.body ? '<br><span style="color:#667085">' + h(x.body) + '</span>' : '') + '</p>'; }).join('');
      jobs.push({ to: to.join(','), subject: subject, text: text, html: mailShell('Hello ' + firstName(u) + ',', body, url), ids: list.map(function (x) { return x.id; }) });
    });
    db.commit();
    return jobs;
  }
  function markEmailed(store, ids, value) {
    var db = makeDb(store), set = {};
    (ids || []).forEach(function (i) { set[i] = 1; });
    db.all('notifications').forEach(function (x) { if (set[x.id]) x.emailed = value || 'true'; });
    db.touch('notifications'); db.commit();
  }

  function taskLineText(t, db, viewerId) {
    return t.code + ' ' + t.title + ' - ' + (t.due_at ? 'target ' + fmtIST(t.due_at) : 'no target') + (t.priority !== 'Normal' ? ' [' + t.priority + ']' : '') +
      (assigneeIds(t).filter(function (i) { return i !== viewerId; }).length && assigneeIds(t).length > 1 ? ' (with ' + namesOf(db, assigneeIds(t).filter(function (i) { return i !== viewerId; })) + ')' : '');
  }
  function digestFor(db, u, now, url) {
    var t0 = istDayStartMs(now), tEnd = t0 + 864e5, wEnd = tEnd + 7 * 864e5, nowMs = Date.parse(now);
    var osd = isTop(u) ? {} : ownerIdSet(db);
    var open = db.all('tasks').filter(function (t) { return OPEN.indexOf(t.status) >= 0 && (isTop(u) || !isOwnerPrivateTask(db, t)); }).map(function (t) {
      if (isTop(u)) return t;
      var c = Object.assign({}, t), ids = assigneeIds(t).filter(function (i) { return !osd[i]; });
      c.assignees = ids.join(','); c.assignee = ids[0] || '';
      var rm = respMap(t); Object.keys(rm).forEach(function (k) { if (osd[k]) delete rm[k]; }); c.responses = JSON.stringify(rm);
      return c;
    });
    var lead = canPlan(u), sections = [];
    var split = function (list) {
      var b = { overdue: [], today: [], week: [] };
      list.forEach(function (t) {
        var d = Date.parse(t.due_at);
        if (isNaN(d)) return;
        if (d < nowMs) b.overdue.push(t); else if (d < tEnd) b.today.push(t); else if (d < wEnd) b.week.push(t);
      });
      Object.keys(b).forEach(function (k) { b[k].sort(function (x, y) { return Date.parse(x.due_at) - Date.parse(y.due_at); }); });
      return b;
    };
    var add = function (title, items, red) { if (items.length) sections.push({ title: title, items: items, red: !!red }); };
    var line = function (t) { return taskLineText(t, db, u.id); };
    var mine = open.filter(function (t) { return isAssignee(t, u.id); }), mb = split(mine);
    add('Waiting for your confirmation', mine.filter(function (t) { return respStatus(t, u.id) === 'pending'; }).map(line), true);
    add('Overdue (yours)', mb.overdue.map(line), true);
    add('Due today (yours)', mb.today.map(line));
    add('Upcoming - next 7 days (yours)', mb.week.map(line));
    var sbd = scoreboard(db, now), myRow = sbd.cur.rows.filter(function (r) { return r.user_id === u.id; })[0];
    if (myRow && myRow.score != null) add('Your score this month', [myRow.score + ' / 100 - rank ' + myRow.rank + ' of ' + sbd.cur.rows.length + (sbd.cur.star === u.id ? '  ⭐ Star performer so far' : '')]);
    var pendingConfirm = mine.filter(function (t) { return respStatus(t, u.id) === 'pending'; }).length;
    if (lead) {
      var all = split(open);
      var teamLine = function (t) { return line(t) + ' - ' + namesOf(db, assigneeIds(t)); };
      add('Open emergencies', open.filter(function (t) { return t.priority === 'Emergency'; }).map(teamLine), true);
      add('Team: overdue', all.overdue.map(teamLine), true);
      add('Team: due today', all.today.map(teamLine));
      add('Declined or change requested by officers', open.filter(function (t) {
        return assigneeIds(t).some(function (i) { var st = respStatus(t, i); return st === 'denied' || st === 'modify'; });
      }).map(function (t) {
        return t.code + ' ' + t.title + ' - ' + assigneeIds(t).filter(function (i) { var st = respStatus(t, i); return st === 'denied' || st === 'modify'; }).map(function (i) { return nameOf(db, i) + ' (' + respStatus(t, i) + ')'; }).join(', ');
      }), true);
      add('Waiting for officers to confirm', open.filter(function (t) { return !isAssignee(t, u.id) && assigneeIds(t).some(function (i) { return respStatus(t, i) === 'pending'; }); }).map(function (t) {
        return t.code + ' ' + t.title + ' - ' + assigneeIds(t).filter(function (i) { return respStatus(t, i) === 'pending'; }).map(function (i) { return nameOf(db, i); }).join(', ');
      }));
      add('Approvals waiting for you', db.all('requests').filter(function (q) { return q.status === 'pending' && canApprove(u, q); }).map(function (q) { return (q.summary || q.type) + ' - requested by ' + nameOf(db, q.requested_by); }), true);
      var today = istDate(now), dow = new Date(today + 'T00:00:00Z').getUTCDay();
      if (dow !== 0) {
        var absent = db.all('users').filter(function (x) {
          if (!bool(x.active) || isVisitor(x) || role(x) === 'owner' || istDate(x.created_at || now) > today) return false;
          return !db.all('attendance').some(function (a) { return a.user_id === x.id && a.date === today && a.status !== 'absent'; });
        });
        add('Not logged in today (unattended)', absent.map(function (x) { return x.name; }), true);
      }
      if (isTop(u)) { var ur = db.all('readings').filter(function (x) { return !bool(x.recorded); }).length; if (ur) add('Readings not yet recorded', [ur + ' reading(s) waiting for your tick']); }
    }
    var label = fmtIST(now).slice(0, 11);
    var text = 'Hello ' + firstName(u) + ',\n\nHere is your pending & upcoming work summary for ' + label + '.\n\n' +
      (sections.length ? sections.map(function (x) { return x.title.toUpperCase() + ' (' + x.items.length + ')\n' + x.items.map(function (i) { return '  - ' + i; }).join('\n'); }).join('\n\n') : 'Nothing pending. Well done!') +
      '\n\nOpen the Task Monitor: ' + url + '\n';
    var body = sections.length ? sections.map(function (x) {
      return '<h3 style="margin:16px 0 6px;font-size:14px;color:' + (x.red ? '#c62828' : '#13233f') + '">' + h(x.title) + ' (' + x.items.length + ')</h3><ul style="margin:0;padding-left:18px">' +
        x.items.map(function (i) { return '<li style="margin:3px 0">' + h(i) + '</li>'; }).join('') + '</ul>';
    }).join('') : '<p>Nothing pending. Well done!</p>';
    return { empty: !sections.length, subject: 'Royal Infra - pending & upcoming work, ' + label, text: text,
      html: mailShell('Pending & upcoming work · ' + label, '<p style="margin:0 0 4px">Hello ' + h(firstName(u)) + ',</p>' + body, url), pendingConfirm: pendingConfirm };
  }
  /** Daily 5 pm summary jobs: everyone gets one when something is pending; Owner/Manager always. */
  function prepareDigests(store, env) {
    var db = makeDb(store), now = nowIso(env), url = appUrlOf(db), jobs = [];
    db.all('users').forEach(function (u) {
      if (!bool(u.active) || isVisitor(u)) return;
      var to = emailsOf(u); if (!to.length) return;
      var d = digestFor(db, u, now, url);
      if (d.empty && !canPlan(u)) return;
      jobs.push({ to: to.join(','), subject: d.subject, text: d.text, html: d.html });
    });
    return jobs;
  }

  /** Run nightly by the backend: keeps the live sheets small so every request stays fast. */
  function maintenance(store, env) {
    var db = makeDb(store), now = nowIso(env), cutA = addMs(now, -ARCHIVE_DAYS * 864e5), out = {};
    var old = db.all('updates').filter(function (u) { return u.at && u.at < cutA; });
    old.forEach(function (u) { db.insert('archive_updates', u); });
    db.remove('updates', function (u) { return u.at && u.at < cutA; });
    out.archivedUpdates = old.length;
    var n0 = db.all('notifications').length, cutN = addMs(now, -45 * 864e5);
    db.remove('notifications', function (x) { return x.at < cutN; });
    out.prunedNotifications = n0 - db.all('notifications').length;
    var s0 = db.all('sessions').length, vcut = addMs(now, -30 * 864e5);
    db.remove('sessions', function (x) { return x.expires_at < now && (!x.visitor_name || x.created_at < vcut); });
    out.prunedSessions = s0 - db.all('sessions').length;
    db.commit();
    return out;
  }

  return { TABLES: TABLES, ROLES: ROLES, STATUSES: STATUSES, OPEN: OPEN, PRIORITIES: PRIORITIES, CATEGORIES: CATEGORIES,
    handle: handle, setup: setup, resetPasswords: resetPasswords, prepareEmails: prepareEmails, markEmailed: markEmailed, prepareDigests: prepareDigests, maintenance: maintenance, sha256: sha256, hashPassword: hashPassword };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = Core;
