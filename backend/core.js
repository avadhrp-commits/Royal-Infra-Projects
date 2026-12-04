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
    users: ['id', 'login', 'name', 'role', 'title', 'phone', 'email', 'active', 'salt', 'hash', 'fails', 'locked_until', 'must_change', 'created_at', 'policy_ack'],
    sessions: ['id', 'token', 'user_id', 'created_at', 'expires_at', 'status', 'visitor_name', 'code', 'approved_by', 'approved_at', 'att_date'],
    projects: ['id', 'name', 'location', 'active', 'created_at'],
    tasks: ['id', 'code', 'project_id', 'title', 'description', 'category', 'priority', 'assignee', 'assignees', 'subcontractor_id', 'seq',
      'depends_on', 'planned_start', 'due_at', 'status', 'progress', 'created_by', 'created_at', 'assigned_at',
      'acknowledged_at', 'started_at', 'completed_at', 'verified_at', 'verified_by', 'resolution', 'revision', 'completed_by', 'responses', 'difficulty', 'rating', 'reopens', 'updated_at', 'start_rule', 'dur_h', 'esc_at'],
    updates: ['id', 'task_id', 'user_id', 'at', 'kind', 'from_status', 'to_status', 'progress', 'note'],
    revisions: ['id', 'task_id', 'project_id', 'user_id', 'at', 'field', 'old_value', 'new_value', 'reason', 'rev_no', 'approved_by'],
    reports: ['id', 'user_id', 'date', 'project_id', 'work_done', 'manpower', 'materials', 'issues', 'next_plan',
      'weather', 'created_at', 'updated_at', 'emg_notes'],
    subcontractors: ['id', 'name', 'trade', 'phone', 'supervisor', 'status', 'active', 'created_by', 'created_at', 'approved_by', 'approved_at'],
    requests: ['id', 'type', 'task_id', 'project_id', 'requested_by', 'approver_role', 'status', 'payload', 'summary', 'reason',
      'created_at', 'decided_by', 'decided_at', 'decision_note'],
    readings: ['id', 'user_id', 'date', 'at', 'project_id', 'task_id', 'subcontractor_id', 'activity', 'location', 'location_to',
      'from_val', 'to_val', 'unit', 'qty', 'details', 'images', 'recorded', 'recorded_by', 'recorded_at', 'created_at', 'updated_at'],
    settings: ['key', 'value'],
    archive_updates: ['id', 'task_id', 'user_id', 'at', 'kind', 'from_status', 'to_status', 'progress', 'note'],
    notifications: ['id', 'user_id', 'at', 'kind', 'task_id', 'title', 'body', 'read', 'emailed', 'urgent'],
    attendance: ['id', 'user_id', 'date', 'first_at', 'status', 'marked_by', 'note'],
    checkins: ['id', 'user_id', 'date', 'task_id', 'status', 'note', 'eta', 'at'],
    resources: ['id', 'kind', 'name', 'capacity', 'unit', 'active', 'created_at'],
    allocations: ['id', 'date', 'task_id', 'kind', 'ref_id', 'qty', 'note', 'by', 'at'],
    payplans: ['user_id', 'scheme', 'base', 'step', 'base_month', 'bonus_min', 'bonus_max', 'share_min', 'share_max', 'note', 'updated_at'],
    payroll: ['id', 'month', 'user_id', 'scheme', 'score', 'amount', 'bonus', 'share', 'profit', 'note', 'locked_by', 'locked_at'],
    dayreports: ['id', 'user_id', 'date', 'emergency', 'activities', 'pending', 'morning', 'resources', 'stats', 'created_at'],
    delays: ['id', 'task_id', 'project_id', 'kind', 'cause', 'party', 'from_date', 'to_date', 'days', 'note', 'status', 'eot', 'by', 'at', 'closed_by', 'closed_at'],
    materials: ['id', 'name', 'unit', 'category', 'rate', 'min_qty', 'active', 'created_at'],
    purchases: ['id', 'code', 'supplier', 'project_id', 'task_id', 'items', 'need_by', 'status', 'total', 'note', 'requested_by', 'requested_at', 'decided_by', 'decided_at', 'decision_note', 'updated_at'],
    stock: ['id', 'material_id', 'project_id', 'task_id', 'kind', 'qty', 'rate', 'purchase_id', 'ref', 'note', 'by', 'at', 'date'],
    needs: ['id', 'task_id', 'material_id', 'qty', 'note', 'by', 'at'],
    rates: ['id', 'kind', 'ref_id', 'rate', 'updated_by', 'updated_at'],
    errlog: ['id', 'at', 'user_id', 'page', 'msg', 'where', 'agent', 'ver']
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
  var WIN = { checkinDays: 14, allocBackDays: 14, allocAheadDays: 60, closedDays: 120, reportDays: 60, readingDays: 90, attDays: 100, requestDays: 30, seqRevDays: 180 };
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
  var READ_ACTIONS = ['ping', 'state', 'counts', 'history', 'getImages', 'summary', 'siteHistory', 'exportTasks', 'payroll', 'insights'];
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
        if (store.verify && this.dirtyTables().length) store.verify(this.dirtyTables());   // backend: nothing written yet if the data went stale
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
    if (level === 'plan' || level === 'self') o.policy = s(u.policy_ack);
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
    if (task && task.id && !canSeeTask(db, u, task)) return;   // never tell anyone about work they cannot see (Owner privacy)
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
    if (!sess || (isVisitor(me) && !isMonitor(me))) return;   // visitor access keeps its fixed Owner-approved window
    var d = istDate(now);
    if (sess.att_date === d) return;
    sess.att_date = d; db.touch('sessions');
    var renew = addMs(now, SESSION_DAYS * 864e5); if (s(sess.expires_at) < renew) sess.expires_at = renew;   // used daily -> never logged out
    if (isMonitor(me)) return;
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
  function setup(store, seedUsers, env, seedSettings, seedPay) {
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
    (seedPay || []).forEach(function (p) {
      var pu = db.find('users', p.user_id); if (!pu || isTop(pu) || isVisitor(pu) || db.find('payplans', p.user_id, 'user_id')) return;
      var row = {}; TABLES.payplans.forEach(function (k) { row[k] = p[k] == null ? '' : p[k]; }); row.updated_at = now;
      db.insert('payplans', row); msgs.push('Pay plan added: ' + p.user_id);
    });
    migrateAllocations(db, env, now, msgs);
    if (!db.find('settings', 'checkin_since', 'key')) { db.insert('settings', { key: 'checkin_since', value: istDate(now) }); msgs.push('Morning updates count in scores from ' + istDate(now)); }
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
    var ccut = istDate(addMs(now, -WIN.checkinDays * 864e5));
    var checkins = vis ? [] : db.all('checkins').filter(function (x) { return (team || r === 'planner' || x.user_id === me.id) && !oset0[x.user_id] && x.date >= ccut && (!x.task_id || ids[x.task_id]); });
    var aFrom = istDate(addMs(now, -WIN.allocBackDays * 864e5)), aTo = istDate(addMs(now, WIN.allocAheadDays * 864e5));
    var allocations = vis ? [] : db.all('allocations').filter(function (x) { return x.date >= aFrom && x.date <= aTo && ids[x.task_id] && !(x.kind === 'supervisor' && oset0[x.ref_id]); })
      .map(function (x) { return { id: x.id, date: x.date, task_id: x.task_id, kind: x.kind, ref_id: x.ref_id, qty: num(x.qty) || 1, note: x.note }; });
    var resources = vis ? [] : db.all('resources').map(function (x) { return { id: x.id, kind: x.kind, name: x.name, capacity: num(x.capacity) || 1, unit: x.unit, active: bool(x.active) }; });
    var rcutD = istDate(addMs(now, -WIN.checkinDays * 864e5)), seeAll = team || r === 'planner';
    var dayreports = vis ? [] : db.all('dayreports').filter(function (x) { return (seeAll || x.user_id === me.id) && !oset0[x.user_id] && x.date >= rcutD; });
    if (!vis) {
      var tdy = istDate(now), idx = dayReportIndex(db, tdy, tdy);
      db.all('users').forEach(function (u) {
        if (!bool(u.active) || isVisitor(u) || oset0[u.id] || (!seeAll && u.id !== me.id)) return;
        var lr = buildDayReport(db, u.id, tdy, now, idx); if (!hasContent(lr)) return;
        lr.id = 'live-' + u.id; lr.live = true; dayreports.push(lr);
      });
    }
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
      checkins: checkins, allocations: allocations, resources: resources, policyVer: POLICY_VER, dayreports: dayreports, plan: planData(db, me, ids, oset0, now),
      errlog: top ? db.all('errlog').filter(function (x) { return x.at >= addMs(now, -14 * 864e5); }).sort(function (a, b) { return a.at < b.at ? 1 : -1; }).slice(0, 40)
        .map(function (x) { return { at: x.at, user_id: x.user_id, page: x.page, msg: x.msg, where: x.where, ver: x.ver }; }) : [],
      serverTime: now
    };
  }

  /* ---------- request handler ---------- */
  function handle(req, env) {
    var isRead = READ_ACTIONS.indexOf(s(req && req.action)) >= 0;
    var db = makeDb(env.store, !isRead);
    try {
      var out = route(req || {}, db, env);
      if (env.readOnly && db.dirtyTables().length) return { ok: false, error: 'NEEDS_WRITE' };   // the backend repeats it the safe way
      if (db.dirtyTables().some(function (t) { return t !== 'sessions' && t !== 'errlog'; })) {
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
    if (action === 'clientError') return logClientError(db, me, data, env, now);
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
      case 'saveCheckin': saveCheckin(db, me, data, env, now); break;
      case 'saveResource': saveResource(db, me, data, env, now); break;
      case 'saveAllocation': result = saveAllocation(db, me, data, env, now); break;
      case 'deleteAllocation': deleteAllocation(db, me, data); break;
      case 'ackPolicy': ackPolicy(db, me, now); break;
      case 'payroll': return { ok: true, pay: payroll(db, me, now) };
      case 'savePayPlan': savePayPlan(db, me, data, now); break;
      case 'lockPayroll': lockPayroll(db, me, data, env, now); break;
      case 'summary': return { ok: true, summary: summary(db, me, data) };
      case 'siteHistory': return { ok: true, history: siteHistory(db, me, data) };
      case 'exportTasks': return { ok: true, tasks: exportTasks(db, me) };
      case 'insights': return { ok: true, insights: insights(db, me, data, now) };
      case 'pauseTask': pauseTask(db, me, data, env, now); break;
      case 'resumeTask': result = resumeTask(db, me, data, env, now); break;
      case 'saveDelay': saveDelay(db, me, data, env, now); break;
      case 'saveMaterial': result = saveMaterial(db, me, data, env, now); break;
      case 'savePurchase': result = savePurchase(db, me, data, env, now); break;
      case 'decidePurchase': decidePurchase(db, me, data, env, now); break;
      case 'receiveMaterial': receiveMaterial(db, me, data, env, now); break;
      case 'issueMaterial': issueMaterial(db, me, data, env, now); break;
      case 'adjustStock': adjustStock(db, me, data, env, now); break;
      case 'saveNeeds': saveNeeds(db, me, data, env, now); break;
      case 'saveRate': saveRate(db, me, data, env, now); break;
      default: fail('Unknown action: ' + action);
    }
    result.ok = true;
    result.state = state(db, me, now);
    return result;
  }

  /* ---------- app errors seen in people's browsers (Owner sees them in Admin) ---------- */
  function logClientError(db, me, d, env, now) {
    var today = istDate(now), mine = db.all('errlog').filter(function (x) { return x.user_id === me.id && istDate(x.at) === today; });
    var msg = s(d.msg).slice(0, 300);
    if (!msg || mine.length >= 20 || mine.some(function (x) { return x.msg === msg; })) return { ok: true };   // at most 20 a day, no repeats
    db.insert('errlog', { id: env.uid(), at: now, user_id: me.id, page: s(d.page).slice(0, 40), msg: msg, where: s(d.where).slice(0, 300), agent: s(d.agent).slice(0, 160), ver: s(d.ver).slice(0, 12) });
    return { ok: true };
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
    if (s(f.planned_start) && s(f.planned_start) !== s(task.planned_start)) shiftTaskAllocs(db, task, f.planned_start, now);   // machine / crew bookings move with the task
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
    db.remove('allocations', function (x) { return x.task_id === id; });
    db.remove('checkins', function (x) { return x.task_id === id; });
    db.remove('delays', function (x) { return x.task_id === id; });
    db.remove('needs', function (x) { return x.task_id === id; });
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
    if (op === 'complete' || op === 'cancel' || op === 'verify') dropFutureAllocs(db, task.id, now);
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
      materials: s(d.materials), issues: s(d.issues), next_plan: s(d.next_plan), weather: s(d.weather), emg_notes: s(d.emg_notes) };
    if (!/^\d{4}-\d{2}-\d{2}$/.test(f.date)) fail('Report date is required');
    if (!db.find('projects', f.project_id)) fail('Select a valid site / project');
    if (!f.work_done && !f.emg_notes) fail('Please describe the work done (emergency or other activities)');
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
  var SCORE_W = { att: 10, timely: 25, diff: 15, quality: 15, report: 10, checkin: 10, backlog: 10, resp: 5 };
  var SCORE_LABEL = { att: 'Attendance', timely: 'Timely delivery', diff: 'Task difficulty handled', quality: 'Work acceptance & rating', report: 'Planning – daily reports', checkin: 'Morning update on today\'s plan', backlog: 'Clearing – no overdue backlog', resp: 'Responsiveness (confirms in 4 h)' };
  function monthRange(now, offset) {
    var d = istDate(now), y = +d.slice(0, 4), m = +d.slice(5, 7) - 1 + offset, first = new Date(Date.UTC(y, m, 1));
    return { start: Date.UTC(y, m, 1) - TZ_MIN * 60000, end: Date.UTC(y, m + 1, 1) - TZ_MIN * 60000, key: first.toISOString().slice(0, 7), label: MON[first.getUTCMonth()] + ' ' + first.getUTCFullYear() };
  }
  function eachDate(from, to, fn) {
    var d = Date.parse(from + 'T00:00:00Z'), e = Date.parse(to + 'T00:00:00Z');
    for (var i = 0; i < 400 && d <= e; i++, d += 864e5) fn(new Date(d).toISOString().slice(0, 10), new Date(d).getUTCDay());
  }
  function scoreFor(db, u, R, now, attRows, repRows, ciRows) {
    ciRows = ciRows || db.all('checkins');
    var ciSince = (db.find('settings', 'checkin_since', 'key') || {}).value || '', ciDays = {};
    ciRows.forEach(function (c) { if (c.user_id === u.id) ciDays[c.date] = 1; });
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
    var repN = 0, ciWd = 0, ciN = 0;
    eachDate(from, last, function (d, dow) {
      if (dow === 0) return;
      wd++; if (repDays[d]) repN++;
      var st = amap[d], off = st === 'leave' || st === 'holiday';
      if (ciSince && d >= ciSince && !off && (d !== today || ciDays[d])) { ciWd++; if (ciDays[d]) ciN++; }
      if (st === 'present') pres++; else if (st === 'absent') abs++; else if (off) wd--; else if (d !== today) abs++;
    });
    var checkin = ciWd ? ciN / ciWd : null;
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
    var comps = { att: att, timely: timely, diff: diff, quality: quality, report: report, checkin: checkin, backlog: backlog, resp: resp };
    var wsum = 0, acc = 0;
    Object.keys(SCORE_W).forEach(function (k) { if (comps[k] != null) { wsum += SCORE_W[k]; acc += SCORE_W[k] * comps[k]; } });
    return { user_id: uid, score: wsum ? Math.round(acc / wsum * 100) : null, comps: comps, n: { assigned: T.length, done: done.length } };
  }
  function scoreboard(db, now) {
    var users = db.all('users').filter(function (u) { return bool(u.active) && !isVisitor(u) && role(u) !== 'owner'; });
    var attRows = db.all('attendance'), repRows = db.all('reports'), ciRows = db.all('checkins');
    var build = function (off) {
      var R = monthRange(now, off), rows = users.map(function (u) { return scoreFor(db, u, R, now, attRows, repRows, ciRows); });
      rows.sort(function (a, b) { return (b.score == null ? -1 : b.score) - (a.score == null ? -1 : a.score) || b.n.done - a.n.done; });
      rows.forEach(function (r, i) { r.rank = i + 1; });
      var star = rows.length && rows[0].score != null && rows[0].score > 0 ? rows[0].user_id : '';
      return { key: R.key, label: R.label, rows: rows, star: star };
    };
    return { cur: build(0), prev: build(-1), weights: SCORE_W, labels: SCORE_LABEL };
  }

  var SYSTEM = { id: '', name: 'System' };
  /* ---------- morning update on today's plan ---------- */
  var CHECKIN_ST = { working: 'Working on this today', arrived: 'Team arrived at this work', material: 'Material arrived', waiting: 'Waiting for others', planned: 'Planned later today', done_today: 'Will finish today', not_today: 'Not today' };
  var DAY_ST = { normal: 'Normal working day', arrived: 'Team arrived on site', material: 'Material arrived', waiting: 'Waiting for UGVCL / client / others', weather: 'Work stopped - weather', off: 'Site closed today' };
  function saveCheckin(db, me, d, env, now) {
    var today = istDate(now), date = s(d.date) || today;
    if (date !== today) fail('Morning updates can only be shared for today (' + today + ')');
    var items = Array.isArray(d.items) ? d.items.slice(0, 40) : [], g = d.general || {};
    var sent = db.all('checkins').filter(function (x) { return x.user_id === me.id && x.date === date; });
    if (sent.length) fail('Your morning update for ' + date + ' was already shared at ' + fmtIST(sent[0].at).slice(-8).trim() + '. It is locked and cannot be changed - report later changes as a task update.');
    var gs = stList(g.status, DAY_ST, ['off'], 'site status');
    if (!items.length && !gs.length && !s(g.note)) fail('Choose a status for at least one task, or write a note');
    var rows = [];
    items.forEach(function (it) {
      var t = db.find('tasks', s(it.task_id));
      if (!t || !canSeeTask(db, me, t)) fail('Task not found');
      var ts = stList(it.status, CHECKIN_ST, ['not_today'], t.code);
      if (!ts.length) fail('Choose a status for ' + t.code);
      if (rows.some(function (r) { return r.task_id === t.id; })) return;
      rows.push({ task_id: t.id, status: ts.join(','), note: s(it.note).slice(0, 300), eta: s(it.eta).slice(0, 30) });
    });
    if (gs.length || s(g.note)) rows.unshift({ task_id: '', status: gs.join(','), note: s(g.note).slice(0, 300), eta: s(g.eta).slice(0, 30) });
    rows.forEach(function (r) { db.insert('checkins', { id: env.uid(), user_id: me.id, date: date, task_id: r.task_id, status: r.status, note: r.note, eta: r.eta, at: now }); });
  }
  /** "a,b" -> valid, unique choices; an exclusive choice (e.g. "Not today") cannot be combined with others. */
  function stList(v, map, exclusive, what) {
    var seen = {}, out = (Array.isArray(v) ? v : s(v).split(',')).map(function (x) { return s(x); }).filter(function (x) { if (!x || seen[x]) return false; seen[x] = 1; return true; });
    out.forEach(function (x) { if (!map[x]) fail('Invalid choice for ' + what); });
    if (out.length > 1 && out.some(function (x) { return exclusive.indexOf(x) >= 0; })) fail('"' + map[out.filter(function (x) { return exclusive.indexOf(x) >= 0; })[0]] + '" cannot be combined with other choices (' + what + ')');
    return out;
  }
  /** Morning job (about 8 am India time, Mon-Sat): asks every officer for the morning update on today's plan. */
  function prepareMorning(store, env) {
    var db = makeDb(store), now = nowIso(env), today = istDate(now), n = 0;
    if (new Date(today + 'T00:00:00Z').getUTCDay() === 0) return 0;
    var endToday = new Date(istDayStartMs(now) + 864e5).toISOString();
    db.all('users').forEach(function (u) {
      if (!bool(u.active) || isVisitor(u) || role(u) === 'owner') return;
      var list = db.all('tasks').filter(function (t) {
        return OPEN.indexOf(t.status) >= 0 && isAssignee(t, u.id) && !(s(t.start_rule) === 'after' && !s(t.planned_start)) && (!s(t.planned_start) || t.planned_start < endToday);
      }).sort(function (x, y) { return (x.priority === 'Emergency' ? 0 : 1) - (y.priority === 'Emergency' ? 0 : 1) || String(x.due_at || 'z').localeCompare(String(y.due_at || 'z')); });
      var lines = list.slice(0, 8).map(function (t) { return t.code + ' ' + t.title + (t.due_at ? ' (target ' + fmtIST(t.due_at) + ')' : ''); });
      notify(db, env, now, u.id, 'morning', null, '☀ Morning update - ' + (list.length ? list.length + ' task' + (list.length > 1 ? 's' : '') + ' on today\'s plan' : 'share today\'s plan'),
        (lines.length ? 'Today: ' + lines.join('; ') + (list.length > 8 ? ' and ' + (list.length - 8) + ' more' : '') + '. ' : '') +
        'Open the app -> Today\'s Plan and tell the team: working on it, team arrived, waiting for UGVCL / client and by when. It counts in your monthly score.', false);
      n++;
    });
    db.commit();
    return n;
  }

  /** People who owe a morning update today (Mon-Sat): active staff except the Owner, minus anyone marked on leave / holiday / absent. */
  function morningDue(db, today) {
    if (new Date(today + 'T00:00:00Z').getUTCDay() === 0) return [];
    var off = {};
    db.all('attendance').forEach(function (a) { if (a.date === today && ['leave', 'holiday', 'absent'].indexOf(s(a.status)) >= 0) off[a.user_id] = 1; });
    return db.all('users').filter(function (u) { return bool(u.active) && !isVisitor(u) && role(u) !== 'owner' && !off[u.id]; });
  }
  /** About 10 am India time (Mon-Sat), once a day: reminds whoever has not shared the morning update and tells the Owner + Manager who is missing. */
  function missedMorning(store, env) {
    var db = makeDb(store), now = nowIso(env), today = istDate(now);
    var mark = db.find('settings', 'morning_missed', 'key');
    if (mark && s(mark.value) === today) return 0;   // already sent today
    var due = morningDue(db, today);
    if (!due.length) return 0;
    var sent = {}; db.all('checkins').forEach(function (x) { if (x.date === today) sent[x.user_id] = 1; });
    var missed = due.filter(function (u) { return !sent[u.id]; });
    if (mark) { mark.value = today; db.touch('settings'); } else db.insert('settings', { key: 'morning_missed', value: today });
    var endToday = new Date(istDayStartMs(now) + 864e5).toISOString();
    var planOf = function (u) {
      return db.all('tasks').filter(function (t) { return OPEN.indexOf(t.status) >= 0 && isAssignee(t, u.id) && !(s(t.start_rule) === 'after' && !s(t.planned_start)) && (!s(t.planned_start) || t.planned_start < endToday); }).length;
    };
    missed.forEach(function (u) {
      notify(db, env, now, u.id, 'morning', null, '⏰ Your morning update is still missing',
        'It is past 10 am and your morning update for today is not shared yet. Open the app -> Today\'s Plan and share it now - a missed update lowers your monthly score.', false);
    });
    if (missed.length) {
      leaderIds(db, true).forEach(function (lid) {
        var list = missed.filter(function (u) { return u.id !== lid; });
        if (!list.length) return;
        var nm = list.map(function (u) { return u.name; }).join(', ');
        notify(db, env, now, lid, 'morning_missed', null, '⏰ Morning update missing: ' + nm,
          list.length + ' of ' + due.filter(function (u) { return u.id !== lid; }).length + ' have not shared today\'s morning update by 10 am: ' +
          list.map(function (u) { var n = planOf(u); return u.name + (n ? ' (' + n + ' task' + (n > 1 ? 's' : '') + ' on today\'s plan)' : ''); }).join('; ') +
          '. They have been reminded. Open Today\'s Plan to call them or press ✆ Remind to send a WhatsApp message.', false);
      });
    }
    var rv = db.find('settings', 'data_rev', 'key');   // open apps pick up the new alerts on their next refresh
    if (rv) { rv.value = now; db.touch('settings'); }
    db.commit();
    return missed.length;
  }

  /* ---------- automatic daily report (built from what actually happened on the tasks) ---------- */
  var EV = { created: 'raised', start: 'started', update: 'update', hold: 'put on hold', complete: 'completed', verify: 'verified', reopen: 'reopened', cancel: 'cancelled', ack: 'confirmed', revised: 'plan revised', clock: 'timer started', request: 'asked for a change' };
  function hhmm(iso) { return fmtIST(iso).slice(-8).trim(); }
  function dayRange(date) { var st = Date.parse(date + 'T00:00:00+05:30'); return { from: new Date(st).toISOString(), to: new Date(st + 864e5).toISOString() }; }
  function buildDayReport(db, uid, date, now, idx) {
    var b = dayRange(date), today = istDate(now), per = {}, emg = [], act = [], pend = [], res = [], st = { events: 0, done: 0, emg: 0, open: 0 };
    var tasks = db.all('tasks'), tmap = idx ? idx.tmap : null;
    if (!tmap) { tmap = {}; tasks.forEach(function (t) { tmap[t.id] = t; }); }
    var ups = idx ? (idx.ups[uid + '|' + date] || []) : db.all('updates').filter(function (u) { return u.user_id === uid && u.at >= b.from && u.at < b.to; });
    ups.forEach(function (u) {
      var t = tmap[u.task_id]; if (!t || !EV[u.kind]) return;
      var txt = EV[u.kind] + ' ' + hhmm(u.at) + (u.kind === 'update' ? ' (' + num(u.progress) + '%)' : '') + (s(u.note) && u.kind !== 'created' ? ': ' + s(u.note).slice(0, 160) : '');
      (per[t.id] = per[t.id] || []).push(txt); st.events++;
      if (u.kind === 'complete') st.done++;
    });
    tasks.forEach(function (t) {   // work given to this person that day
      if (!isAssignee(t, uid) || !s(t.assigned_at) || t.assigned_at < b.from || t.assigned_at >= b.to || t.created_by === uid) return;
      (per[t.id] = per[t.id] || []).unshift('assigned ' + hhmm(t.assigned_at));
    });
    var tgt = function (t) {
      if (!s(t.due_at)) return '';
      var hrs = s(t.planned_start) || s(t.assigned_at) ? Math.round((Date.parse(t.due_at) - Date.parse(s(t.planned_start) || t.assigned_at)) / 36e5) : 0;
      return ' · target ' + fmtIST(t.due_at) + (hrs > 0 && hrs <= 72 ? ' (' + hrs + ' h)' : '');
    };
    Object.keys(per).forEach(function (id) {
      var t = tmap[id], quiet = per[id].every(function (x) { return x.indexOf('assigned') === 0; }) && OPEN.indexOf(t.status) >= 0, line = t.code + ' ' + t.title + ' - ' + per[id].join('; ') + (quiet ? '; no update posted' : '') + tgt(t) + (date === today && OPEN.indexOf(t.status) >= 0 ? ' · now ' + t.status + ', ' + num(t.progress) + '%' : '');
      if (t.priority === 'Emergency') { emg.push(line); st.emg++; } else act.push(line);
    });
    tasks.forEach(function (t) {   // open work with no activity that day
      if (per[t.id] || !isAssignee(t, uid) || t.status === 'Cancelled') return;
      if (s(t.start_rule) === 'after' && !s(t.planned_start)) return;
      var start = s(t.planned_start) || s(t.assigned_at) || s(t.created_at);
      if (!start || start >= b.to || (s(t.completed_at) && t.completed_at < b.from) || (!s(t.completed_at) && OPEN.indexOf(t.status) < 0)) return;
      var late = s(t.due_at) && t.due_at < b.to ? ' - OVERDUE' : '';
      var line = t.code + ' ' + t.title + ' - no update posted' + late + tgt(t) + (date === today ? ' · ' + t.status + ', ' + num(t.progress) + '%' : '');
      if (t.priority === 'Emergency') { emg.push(line); st.emg++; } else pend.push(line);
      st.open++;
    });
    var ci = db.all('checkins').filter(function (c) { return c.user_id === uid && c.date === date; });
    var stName = function (map, v) { return s(v).split(',').filter(Boolean).map(function (k) { return map[k] || k; }).join(' + '); };
    var morning = ci.length ? 'Shared ' + hhmm(ci[0].at) + ': ' + ci.map(function (c) {
      var t = c.task_id ? tmap[c.task_id] : null;
      return (t ? t.code + ' ' : 'Site ') + stName(t ? CHECKIN_ST : DAY_ST, c.status) + (c.note ? ' - ' + c.note : '') + (c.eta ? ' (by ' + c.eta + ')' : '');
    }).join('; ') : '';
    db.all('allocations').forEach(function (x) {
      var t = tmap[x.task_id]; if (x.date !== date || !t || !isAssignee(t, uid)) return;
      var r = db.find('resources', x.ref_id); if (r) res.push(r.name + (num(x.qty) > 1 ? ' x' + num(x.qty) : '') + ' -> ' + t.code);
    });
    db.all('readings').forEach(function (r) { if (r.user_id === uid && r.date === date) res.push('Reading: ' + s(r.activity) + (r.location ? ' at ' + r.location : '') + (s(r.to_val) ? ' ' + s(r.from_val) + '-' + s(r.to_val) + ' ' + s(r.unit) : '')); });
    return { user_id: uid, date: date, emergency: emg.join('\n'), activities: act.join('\n'), pending: pend.join('\n'), morning: morning, resources: res.join('\n'), stats: JSON.stringify(st) };
  }
  function dayReportIndex(db, from, to) {
    var idx = { tmap: {}, ups: {} };
    db.all('tasks').forEach(function (t) { idx.tmap[t.id] = t; });
    var f0 = dayRange(from).from, t0 = dayRange(to).to;
    db.all('updates').forEach(function (u) { if (u.user_id && u.at >= f0 && u.at < t0) { var k = u.user_id + '|' + istDate(u.at); (idx.ups[k] = idx.ups[k] || []).push(u); } });
    return idx;
  }
  function hasContent(r) { return !!(r.emergency || r.activities || r.pending || r.morning || r.resources); }
  /** Nightly: stores the automatic report of each of the last few days that is not stored yet. */
  function storeDayReports(db, env, now) {
    var today = istDate(now), made = 0, from = istDate(addMs(now, -7 * 864e5)), idx = dayReportIndex(db, from, today);
    var have = {}; db.all('dayreports').forEach(function (r) { have[r.user_id + '|' + r.date] = 1; });
    db.all('users').forEach(function (u) {
      if (!bool(u.active) || isVisitor(u)) return;
      for (var i = 7; i >= 1; i--) {
        var d = istDate(addMs(now, -i * 864e5)); if (have[u.id + '|' + d]) continue;
        var r = buildDayReport(db, u.id, d, now, idx); if (!hasContent(r)) continue;
        r.id = env.uid(); r.created_at = now; db.insert('dayreports', r); made++;
      }
    });
    return made;
  }

  /* ---------- resource planner: supervisors, machines, manpower, sub-contractors per task and day ---------- */
  var RES_KINDS = { machine: 'Machine', crew: 'Manpower crew' };
  var ALLOC_KINDS = ['supervisor', 'machine', 'crew', 'sub'];
  function canSchedule(u) { var r = role(u); return r === 'owner' || r === 'manager' || r === 'planner'; }
  function saveResource(db, me, d, env, now) {
    if (!canSchedule(me)) fail('Only the Owner, Manager or Planner can manage machines and crews');
    var kind = s(d.kind), name = s(d.name).slice(0, 80), cap = Math.max(1, Math.min(999, Math.round(num(d.capacity)) || 1));
    if (!RES_KINDS[kind]) fail('Choose machine or manpower crew');
    if (!name) fail('Name is required');
    if (s(d.id)) {
      var r = db.find('resources', s(d.id)); if (!r) fail('Not found');
      r.kind = kind; r.name = name; r.capacity = cap; r.unit = s(d.unit).slice(0, 20); r.active = d.active === false || d.active === 'false' ? 'false' : 'true'; db.touch('resources'); return;
    }
    db.insert('resources', { id: env.uid(), kind: kind, name: name, capacity: cap, unit: s(d.unit).slice(0, 20), active: 'true', created_at: now });
  }
  function saveAllocation(db, me, d, env, now) {
    if (!canSchedule(me)) fail('Only the Owner, Manager or Planner can plan resources');
    var a = s(d.id) ? db.find('allocations', s(d.id)) : null;
    if (s(d.id) && !a) fail('This plan entry was removed by someone else - refresh');
    var pick = function (k) { return d[k] != null && s(d[k]) !== '' ? s(d[k]) : (a ? s(a[k]) : ''); };
    var f = { date: pick('date'), task_id: pick('task_id'), kind: pick('kind'), ref_id: pick('ref_id'),
      qty: d.qty != null && s(d.qty) !== '' ? Math.max(1, Math.min(999, Math.round(num(d.qty)) || 1)) : (a ? num(a.qty) || 1 : 1), note: d.note != null ? s(d.note).slice(0, 200) : (a ? s(a.note) : '') };
    if (!/^\d{4}-\d{2}-\d{2}$/.test(f.date)) fail('Choose a date');
    if (f.kind === 'supervisor' || f.kind === 'sub') fail('Supervisors and sub-contractors are taken from the task itself - change the task\'s responsible officers or sub-contractor');
    if (ALLOC_KINDS.indexOf(f.kind) < 0) fail('Invalid resource type');
    var t = db.find('tasks', f.task_id);
    if (!t || !canSeeTask(db, me, t) || t.status === 'Cancelled') fail('Choose a valid task');
    if (f.kind === 'supervisor') { var su = db.find('users', f.ref_id); if (!su || !bool(su.active) || isVisitor(su)) fail('Choose an active supervisor'); }
    else if (f.kind === 'sub') { var sc = db.find('subcontractors', f.ref_id); if (!sc || sc.status !== 'approved' || !bool(sc.active)) fail('Choose an approved sub-contractor'); }
    else { var rs = db.find('resources', f.ref_id); if (!rs || rs.kind !== f.kind || !bool(rs.active)) fail('Choose an active ' + RES_KINDS[f.kind].toLowerCase()); }
    var newSup = f.kind === 'supervisor' && f.ref_id !== me.id && (!a || a.ref_id !== f.ref_id || a.date !== f.date);
    if (!a && s(d.repeat_to)) {   // book the same machine / crew for every working day up to repeat_to
      var to = s(d.repeat_to), made = 0;
      if (!/^\d{4}-\d{2}-\d{2}$/.test(to) || to < f.date) fail('Repeat-until date must be on or after the first date');
      for (var dd = f.date, n = 0; dd <= to && n < 62; dd = istDate(addMs(dd + 'T12:00:00.000Z', 864e5)), n++) {
        if (new Date(dd + 'T00:00:00Z').getUTCDay() === 0) continue;
        if (db.all('allocations').some(function (x) { return x.task_id === f.task_id && x.kind === f.kind && x.ref_id === f.ref_id && x.date === dd; })) continue;
        db.insert('allocations', { id: env.uid(), date: dd, task_id: f.task_id, kind: f.kind, ref_id: f.ref_id, qty: f.qty, note: f.note, by: me.id, at: now }); made++;
      }
      return { count: made };
    }
    if (a) { for (var k in f) a[k] = f[k]; a.by = me.id; a.at = now; db.touch('allocations'); }
    else { a = { id: env.uid(), by: me.id, at: now }; for (var k2 in f) a[k2] = f[k2]; db.insert('allocations', a); }
    if (newSup) notify(db, env, now, f.ref_id, 'plan', t, '🧭 You supervise ' + t.code + ' on ' + fmtIST(f.date + 'T03:30:00.000Z').slice(0, 11),
      t.title + ' - planned by ' + me.name + (f.note ? '. Note: ' + f.note : '') + '. See Resource Planner in the app.', false);
    return { id: a.id };
  }
  /** Work that is finished, cancelled or deleted no longer holds machines or crews on later days. */
  function dropFutureAllocs(db, taskId, now) {
    var today = istDate(now);
    db.remove('allocations', function (x) { return x.task_id === taskId && x.date > today; });
  }
  /** One-time move of v1.4 supervisor / sub-contractor bookings onto the tasks themselves. */
  function migrateAllocations(db, env, now, msgs) {
    var old = db.all('allocations').filter(function (x) { return x.kind === 'supervisor' || x.kind === 'sub'; });
    if (!old.length) return;
    old.forEach(function (x) {
      var t = db.find('tasks', x.task_id); if (!t || OPEN.indexOf(t.status) < 0) return;
      if (x.kind === 'supervisor') {
        var u = db.find('users', x.ref_id); if (!u || !bool(u.active) || isVisitor(u) || isAssignee(t, u.id)) return;
        var ids = assigneeIds(t).concat([u.id]); t.assignees = ids.join(','); t.assignee = ids[0]; t.updated_at = now; db.touch('tasks');
        logUpdate(db, env, now, SYSTEM, t, 'revised', '', '', u.name + ' added as responsible officer (was planned as supervisor in the Resource Planner)');
        notify(db, env, now, u.id, 'assigned', t, 'Added to: ' + t.code + ' ' + t.title, 'You were planned as supervisor in the Resource Planner, so you are now a responsible officer on this task.', false);
        msgs.push('Planner: ' + u.name + ' added to ' + t.code);
      } else if (!s(t.subcontractor_id)) {
        var sc = db.find('subcontractors', x.ref_id); if (!sc) return;
        t.subcontractor_id = sc.id; t.updated_at = now; db.touch('tasks');
        logUpdate(db, env, now, SYSTEM, t, 'revised', '', '', 'Sub-contractor set to ' + sc.name + ' (from the Resource Planner)');
        msgs.push('Planner: ' + sc.name + ' set on ' + t.code);
      }
    });
    db.remove('allocations', function (x) { return x.kind === 'supervisor' || x.kind === 'sub'; });
    msgs.push('Planner: ' + old.length + ' supervisor / sub-contractor bookings now come from the tasks');
  }
  function deleteAllocation(db, me, d) {
    if (!canSchedule(me)) fail('Only the Owner, Manager or Planner can plan resources');
    var a = db.find('allocations', s(d.id)); if (!a) fail('Already removed');
    var t = db.find('tasks', a.task_id); if (t && !canSeeTask(db, me, t)) fail('Already removed');   // never touch what this login cannot see
    db.remove('allocations', function (x) { return x.id === s(d.id); });
  }

  /* ================= v1.7: working days, pauses & delays, punch points, materials & purchases, day rates, task insights ================= */
  function dowD(ds) { return new Date(ds + 'T00:00:00Z').getUTCDay(); }
  function addD(ds, n) { return new Date(Date.parse(ds + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10); }
  /** Working days (Mon-Sat) from a to b, both included. */
  function wdCount(a, b) {
    if (!a || !b || b < a) return 0;
    var n = 0, d = a, guard = 0;
    while (d <= b && guard++ < 4000) { if (dowD(d) !== 0) n++; d = addD(d, 1); }
    return n;
  }
  /** The n-th working day after ds (n = 0 -> ds itself, moved off a Sunday). */
  function wdAdd(ds, n) {
    var d = ds; while (dowD(d) === 0) d = addD(d, 1);
    var step = n < 0 ? -1 : 1, k = Math.abs(n);
    while (k > 0) { d = addD(d, step); if (dowD(d) !== 0) k--; }
    return d;
  }
  function withDate(iso, ds) { var t = Date.parse(iso), base = Date.parse(istDate(iso) + 'T00:00:00+05:30'); return new Date(Date.parse(ds + 'T00:00:00+05:30') + (t - base)).toISOString(); }
  function startOf(t) { return s(t.planned_start) || s(t.assigned_at) || s(t.created_at); }
  /** When a task's start moves, its machine / crew bookings from today on move with it (same working-day offset). */
  function shiftTaskAllocs(db, task, newStart, now) {
    var os = istDate(startOf(task)), ns = istDate(newStart), today = istDate(now);
    if (!os || !ns || os === ns) return 0;
    var n = 0;
    db.all('allocations').forEach(function (x) {
      if (x.task_id !== task.id || x.date < today || x.date < os) return;
      var nd = wdAdd(ns, wdCount(os, x.date) - (dowD(x.date) === 0 ? 0 : 1));
      if (nd !== x.date) { x.date = nd; n++; }
    });
    if (n) db.touch('allocations');
    return n;
  }

  var CAUSES = {
    row: ['Client / KECL – work front (ROW / space) not given', 'client'],
    shutdown: ['UGVCL / utility – shutdown or permit not given', 'utility'],
    approval: ['Client – drawing / approval / inspection pending', 'client'],
    scope: ['Client – scope change or extra work', 'client'],
    material: ['Material not received / short', 'supplier'],
    machine: ['Machine breakdown / not available', 'us'],
    labour: ['Labour shortage', 'us'],
    sub: ['Sub-contractor delay', 'sub'],
    weather: ['Weather / rain', 'weather'],
    planning: ['Our planning / team shifted to other work', 'us'],
    other: ['Other', 'us']
  };
  var EXCUSABLE = { client: 1, utility: 1, weather: 1 };
  function canCost(u) { var r = role(u); return r === 'owner' || r === 'manager' || r === 'planner'; }
  function isStaff(u) { return u && !isVisitor(u) && !isMonitor(u); }
  function needCause(c) { if (!CAUSES[c]) fail('Choose the reason'); return c; }
  function openPause(db, taskId) { return db.all('delays').filter(function (x) { return x.task_id === taskId && x.kind === 'pause' && x.status === 'open'; })[0] || null; }

  function pauseTask(db, me, d, env, now) {
    var t = db.find('tasks', s(d.id)); if (!t || !canSeeTask(db, me, t)) fail('Task not found');
    if (!canActTask(db, me, t)) fail('Only the responsible officers or a Manager can pause this task');
    if (OPEN.indexOf(t.status) < 0) fail('Only open tasks can be paused');
    if (openPause(db, t.id)) fail(t.code + ' is already paused');
    var cause = needCause(s(d.cause)), note = s(d.note).slice(0, 400), today = istDate(now);
    if (!note) fail('Write what happened (e.g. KECL did not give the ROW at 28.300)');
    db.insert('delays', { id: env.uid(), task_id: t.id, project_id: t.project_id, kind: 'pause', cause: cause, party: CAUSES[cause][1], from_date: today, to_date: '', days: '',
      note: note, status: 'open', eot: '', by: me.id, at: now, closed_by: '', closed_at: '' });
    var from = t.status;
    if (from !== 'On Hold') { t.status = 'On Hold'; t.updated_at = now; db.touch('tasks'); }
    logUpdate(db, env, now, me, t, 'hold', from, 'On Hold', '⏸ Paused – ' + CAUSES[cause][0] + ': ' + note);
    notifyIds(db, env, now, assigneeIds(t).concat(leaderIds(db, true)), me.id, 'changed', t, '⏸ Paused: ' + t.code + ' ' + t.title, CAUSES[cause][0] + ' – ' + note, false);
  }
  function grantEot(db, me, row, t, env, now) {
    if (!canPlan(me) || !t.due_at || num(row.eot) || !num(row.days)) return 0;
    var f = taskAsFields(t), nd = wdAdd(istDate(t.due_at), num(row.days));
    f.due_at = withDate(t.due_at, nd);
    applyEditTask(db, me, t, f, 'Extension of time: paused ' + row.days + ' working day(s) – ' + CAUSES[row.cause][0], env, now, null);
    row.eot = String(row.days); db.touch('delays');
    return num(row.days);
  }
  function resumeTask(db, me, d, env, now) {
    var t = db.find('tasks', s(d.id)); if (!t || !canSeeTask(db, me, t)) fail('Task not found');
    if (!canActTask(db, me, t)) fail('Only the responsible officers or a Manager can resume this task');
    var row = openPause(db, t.id); if (!row) fail(t.code + ' is not paused');
    var today = istDate(now);
    row.to_date = today; row.days = String(Math.max(1, wdCount(row.from_date, today) - 1)); row.status = 'closed'; row.closed_by = me.id; row.closed_at = now;
    if (s(d.note)) row.note = row.note + ' | Resumed: ' + s(d.note).slice(0, 300);
    db.touch('delays');
    if (t.status === 'On Hold') { t.status = s(t.started_at) ? 'In Progress' : 'Not Started'; t.updated_at = now; db.touch('tasks'); }
    logUpdate(db, env, now, me, t, 'start', 'On Hold', t.status, '▶ Resumed after ' + row.days + ' working day(s) paused' + (s(d.note) ? ': ' + s(d.note) : ''));
    var ext = bool(d.eot) ? grantEot(db, me, row, t, env, now) : 0;
    if (bool(d.eot) && !ext && EXCUSABLE[row.party]) notifyIds(db, env, now, leaderIds(db, true), me.id, 'approval', t, 'Extension asked: ' + t.code + ' paused ' + row.days + ' day(s)', CAUSES[row.cause][0] + '. Open the task -> Delays to grant the extension.', false);
    return { days: num(row.days), extended: ext };
  }
  function saveDelay(db, me, d, env, now) {
    var id = s(d.id), row = id ? db.find('delays', id) : null;
    if (row) {   // grant extension on a closed pause, or close / reopen a punch point
      var t0 = db.find('tasks', row.task_id); if (!t0 || !canSeeTask(db, me, t0)) fail('Not found');
      if (s(d.op) === 'eot') { if (!canPlan(me)) fail('Only the Owner or Manager can extend the target'); if (row.kind !== 'pause' || row.status !== 'closed') fail('Resume the task first'); if (!grantEot(db, me, row, t0, env, now)) fail('Already extended'); return; }
      if (s(d.op) === 'delete') { if (!isTop(me) && row.by !== me.id) fail('Only the Owner or the person who wrote it can delete it'); if (row.kind === 'pause' && row.status === 'open') fail('Resume the task first'); db.remove('delays', function (x) { return x.id === row.id; }); return; }
      if (row.kind !== 'punch') fail('Nothing to change');
      if (!canActTask(db, me, t0) && !canSchedule(me)) fail('Only the task team can close punch points');
      row.status = row.status === 'open' ? 'closed' : 'open'; row.closed_by = row.status === 'closed' ? me.id : ''; row.closed_at = row.status === 'closed' ? now : ''; db.touch('delays');
      logUpdate(db, env, now, me, t0, 'update', '', '', (row.status === 'closed' ? '📌 Punch point closed: ' : '📌 Punch point reopened: ') + row.note);
      return;
    }
    var t = db.find('tasks', s(d.task_id)); if (!t || !canSeeTask(db, me, t)) fail('Task not found');
    if (!canActTask(db, me, t) && !canSchedule(me)) fail('Only the task team or the planners can add this');
    var kind = s(d.kind) === 'punch' ? 'punch' : 'delay', note = s(d.note).slice(0, 400);
    if (!note) fail(kind === 'punch' ? 'Write the punch point' : 'Write what caused the delay');
    var cause = kind === 'punch' ? (CAUSES[s(d.cause)] ? s(d.cause) : '') : needCause(s(d.cause));
    var days = kind === 'delay' ? Math.max(0, Math.min(365, Math.round(num(d.days)))) : 0;
    if (kind === 'delay' && !days) fail('How many working days were lost?');
    db.insert('delays', { id: env.uid(), task_id: t.id, project_id: t.project_id, kind: kind, cause: cause, party: cause ? CAUSES[cause][1] : '', from_date: s(d.from_date) || istDate(now), to_date: '', days: days ? String(days) : '',
      note: note, status: kind === 'punch' ? 'open' : 'closed', eot: '', by: me.id, at: now, closed_by: '', closed_at: '' });
    logUpdate(db, env, now, me, t, 'update', '', '', kind === 'punch' ? '📌 Punch point: ' + note : '⏳ Delay recorded (' + days + ' day' + (days > 1 ? 's' : '') + ') – ' + CAUSES[cause][0] + ': ' + note);
  }

  /* ---------- materials, purchase requests / POs, stock ---------- */
  function saveMaterial(db, me, d, env, now) {
    if (!canSchedule(me)) fail('Only the Owner, Manager or Planner can edit the material list');
    var name = s(d.name).slice(0, 120); if (!name) fail('Material name is required');
    var unit = s(d.unit).slice(0, 20) || 'nos';
    var dup = db.all('materials').filter(function (m) { return m.name.toLowerCase() === name.toLowerCase() && m.id !== s(d.id); })[0];
    if (dup) fail('"' + name + '" is already in the list');
    var row = d.id ? db.find('materials', s(d.id)) : null;
    if (d.id && !row) fail('Material not found');
    var v = { name: name, unit: unit, category: s(d.category).slice(0, 40), rate: String(Math.max(0, num(d.rate))), min_qty: String(Math.max(0, num(d.min_qty))), active: d.active === false || d.active === 'false' ? 'false' : 'true' };
    if (row) { for (var k in v) row[k] = v[k]; db.touch('materials'); return { id: row.id }; }
    var id = env.uid(); v.id = id; v.created_at = now; db.insert('materials', v); return { id: id };
  }
  function cleanLines(db, items, needRate) {
    var out = [], seen = {};
    (Array.isArray(items) ? items : []).slice(0, 40).forEach(function (it) {
      var m = db.find('materials', s(it.m)), q = num(it.qty);
      if (!m) fail('Choose a material on every line');
      if (!(q > 0)) fail('Enter the quantity for ' + m.name);
      if (seen[m.id]) fail(m.name + ' is on two lines'); seen[m.id] = 1;
      out.push({ m: m.id, qty: q, rate: Math.max(0, num(it.rate) || (needRate ? num(m.rate) : 0)), recv: num(it.recv) || 0 });
    });
    if (!out.length) fail('Add at least one material');
    return out;
  }
  function nextPrCode(db) { var mx = 0; db.all('purchases').forEach(function (p) { var n = parseInt(s(p.code).replace(/\D/g, ''), 10); if (n > mx) mx = n; }); return 'PR-' + pad(mx + 1, 4); }
  function savePurchase(db, me, d, env, now) {
    if (!isStaff(me)) fail('Not allowed');
    var proj = db.find('projects', s(d.project_id)); if (!proj) fail('Choose the site');
    var t = s(d.task_id) ? db.find('tasks', s(d.task_id)) : null; if (s(d.task_id) && (!t || !canSeeTask(db, me, t))) fail('Task not found');
    var lines = cleanLines(db, d.items, true), costOk = canCost(me);
    var row = d.id ? db.find('purchases', s(d.id)) : null;
    if (row) {
      if (row.status !== 'requested') fail('Only a request that is still waiting for approval can be changed');
      if (row.requested_by !== me.id && !isTop(me)) fail('Only the person who raised it or the Owner can change it');
      var old = parseJson(row.items); if (!costOk) lines.forEach(function (l) { var o = (old || []).filter(function (x) { return x.m === l.m; })[0]; l.rate = o ? o.rate : l.rate; });
    }
    var total = lines.reduce(function (a, l) { return a + l.qty * l.rate; }, 0);
    var v = { supplier: s(d.supplier).slice(0, 120), project_id: proj.id, task_id: t ? t.id : '', items: JSON.stringify(lines), need_by: s(d.need_by).slice(0, 10), total: String(Math.round(total)), note: s(d.note).slice(0, 400), updated_at: now };
    if (row) { for (var k in v) row[k] = v[k]; db.touch('purchases'); return { id: row.id, code: row.code }; }
    v.id = env.uid(); v.code = nextPrCode(db); v.status = 'requested'; v.requested_by = me.id; v.requested_at = now; v.decided_by = ''; v.decided_at = ''; v.decision_note = '';
    db.insert('purchases', v);
    var names = lines.map(function (l) { var m = db.find('materials', l.m); return m.name + ' ' + l.qty + ' ' + m.unit; }).join(', ');
    notifyIds(db, env, now, leaderIds(db, false), me.id, 'purchase', null, '🛒 Purchase request ' + v.code + ' – ' + proj.name, me.name + ' asks for: ' + names + (v.need_by ? ' (needed by ' + v.need_by + ')' : '') + (v.supplier ? ' from ' + v.supplier : '') + '. Open Materials -> Purchases to approve.', false);
    return { id: v.id, code: v.code };
  }
  function decidePurchase(db, me, d, env, now) {
    var p = db.find('purchases', s(d.id)); if (!p) fail('Purchase not found');
    var dec = s(d.decision), note = s(d.note).slice(0, 300);
    if (dec === 'approve' || dec === 'reject') {
      if (!isTop(me)) fail('Only the Owner approves purchases');
      if (p.status !== 'requested') fail('This request was already ' + p.status);
      p.status = dec === 'approve' ? 'approved' : 'rejected';
      if (s(d.supplier)) p.supplier = s(d.supplier).slice(0, 120);
    } else if (dec === 'cancel') {
      if (!(canPlan(me) || (p.requested_by === me.id && p.status === 'requested'))) fail('You cannot cancel this purchase');
      if (['requested', 'approved'].indexOf(p.status) < 0) fail('Only open purchases can be cancelled');
      p.status = 'cancelled';
    } else fail('Unknown decision');
    p.decided_by = me.id; p.decided_at = now; p.decision_note = note; p.updated_at = now; db.touch('purchases');
    notifyIds(db, env, now, [p.requested_by], me.id, 'purchase', null, '🛒 ' + p.code + ' ' + (p.status === 'approved' ? 'approved – order placed' : p.status), note, false);
  }
  function stockBal(db) {
    var bal = {};
    db.all('stock').forEach(function (x) { var k = x.project_id + '|' + x.material_id; bal[k] = (bal[k] || 0) + (x.kind === 'out' ? -num(x.qty) : num(x.qty)); });
    return bal;
  }
  function receiveMaterial(db, me, d, env, now) {
    if (!isStaff(me)) fail('Not allowed');
    var p = s(d.purchase_id) ? db.find('purchases', s(d.purchase_id)) : null, proj;
    if (s(d.purchase_id)) {
      if (!p) fail('Purchase not found');
      if (['approved', 'part'].indexOf(p.status) < 0) fail(p.code + ' is ' + p.status + ' – only approved orders can be received');
      proj = db.find('projects', p.project_id);
    } else proj = db.find('projects', s(d.project_id));
    if (!proj) fail('Choose the site');
    var got = cleanLines(db, d.items, false), plines = p ? parseJson(p.items) : null, ref = s(d.ref).slice(0, 60), date = s(d.date) || istDate(now);
    got.forEach(function (g) {
      var pl = plines ? plines.filter(function (x) { return x.m === g.m; })[0] : null;
      if (p && !pl) fail('That material is not on ' + p.code);
      var mat = db.find('materials', g.m);
      db.insert('stock', { id: env.uid(), material_id: g.m, project_id: proj.id, task_id: p ? p.task_id : '', kind: 'in', qty: String(g.qty), rate: String(pl ? pl.rate : (g.rate || num(mat.rate))),
        purchase_id: p ? p.id : '', ref: ref, note: s(d.note).slice(0, 300), by: me.id, at: now, date: date });
      if (pl) pl.recv = num(pl.recv) + g.qty;
    });
    if (p) {
      p.items = JSON.stringify(plines);
      p.status = plines.every(function (x) { return num(x.recv) >= num(x.qty); }) ? 'received' : 'part'; p.updated_at = now; db.touch('purchases');
      notifyIds(db, env, now, [p.requested_by].concat(leaderIds(db, true)), me.id, 'purchase', null, '📦 Material received at ' + proj.name + (p ? ' – ' + p.code : ''), (p.status === 'received' ? 'Fully received' : 'Part received') + (ref ? ' · challan / bill ' + ref : '') + ' · by ' + me.name, false);
    }
  }
  function issueMaterial(db, me, d, env, now) {
    if (!isStaff(me)) fail('Not allowed');
    var t = db.find('tasks', s(d.task_id)); if (!t || !canSeeTask(db, me, t)) fail('Task not found');
    var lines = cleanLines(db, d.items, false), bal = stockBal(db), back = s(d.kind) === 'return';
    lines.forEach(function (l) {
      var mat = db.find('materials', l.m), have = bal[t.project_id + '|' + l.m] || 0;
      if (!back && l.qty > have + 1e-9) fail('Only ' + have + ' ' + mat.unit + ' of ' + mat.name + ' in stock at this site – record the receipt first');
      if (back) { var used = db.all('stock').filter(function (x) { return x.task_id === t.id && x.material_id === l.m; }).reduce(function (a, x) { return a + (x.kind === 'out' ? num(x.qty) : x.kind === 'return' ? -num(x.qty) : 0); }, 0); if (l.qty > used + 1e-9) fail('Only ' + used + ' ' + mat.unit + ' of ' + mat.name + ' was issued to ' + t.code); }
      var lastIn = db.all('stock').filter(function (x) { return x.kind === 'in' && x.material_id === l.m && x.project_id === t.project_id; }).sort(function (a, b) { return a.at < b.at ? 1 : -1; })[0];
      db.insert('stock', { id: env.uid(), material_id: l.m, project_id: t.project_id, task_id: t.id, kind: back ? 'return' : 'out', qty: String(l.qty), rate: String(lastIn ? num(lastIn.rate) : num(mat.rate)),
        purchase_id: '', ref: '', note: s(d.note).slice(0, 300), by: me.id, at: now, date: istDate(now) });
    });
    logUpdate(db, env, now, me, t, 'update', '', '', (back ? '↩ Material returned: ' : '📦 Material used: ') + lines.map(function (l) { var m = db.find('materials', l.m); return m.name + ' ' + l.qty + ' ' + m.unit; }).join(', '));
  }
  function adjustStock(db, me, d, env, now) {
    if (!canSchedule(me)) fail('Only the Owner, Manager or Planner can correct stock');
    var proj = db.find('projects', s(d.project_id)), m = db.find('materials', s(d.m)), q = num(d.qty);
    if (!proj || !m) fail('Choose the site and material'); if (!q) fail('Enter + or − quantity');
    if (!s(d.note)) fail('Write why (opening stock, count difference, damage…)');
    var have = stockBal(db)[proj.id + '|' + m.id] || 0; if (have + q < -1e-9) fail('Stock cannot go below zero (now ' + have + ')');
    db.insert('stock', { id: env.uid(), material_id: m.id, project_id: proj.id, task_id: '', kind: 'adjust', qty: String(q), rate: String(num(m.rate)), purchase_id: '', ref: '', note: s(d.note).slice(0, 300), by: me.id, at: now, date: istDate(now) });
  }
  function saveNeeds(db, me, d, env, now) {
    if (!canSchedule(me)) fail('Only the Owner, Manager or Planner can set the materials a task needs');
    var t = db.find('tasks', s(d.task_id)); if (!t || !canSeeTask(db, me, t)) fail('Task not found');
    var lines = Array.isArray(d.items) && d.items.length ? cleanLines(db, d.items, false) : [];
    db.remove('needs', function (x) { return x.task_id === t.id; });
    lines.forEach(function (l) { db.insert('needs', { id: env.uid(), task_id: t.id, material_id: l.m, qty: String(l.qty), note: '', by: me.id, at: now }); });
  }
  function saveRate(db, me, d, env, now) {
    if (!canPlan(me)) fail('Only the Owner or Manager can set day rates');
    var kind = s(d.kind), ref = s(d.ref_id), rate = Math.max(0, num(d.rate));
    if (['supervisor', 'sub', 'machine', 'crew'].indexOf(kind) < 0 || !ref) fail('Choose what the rate is for');
    var row = db.all('rates').filter(function (x) { return x.kind === kind && x.ref_id === ref; })[0];
    if (row) { row.rate = String(rate); row.updated_by = me.id; row.updated_at = now; db.touch('rates'); }
    else db.insert('rates', { id: env.uid(), kind: kind, ref_id: ref, rate: String(rate), updated_by: me.id, updated_at: now });
  }

  /** v1.7 data for the app (staff only; money only for the Owner, Manager and Planner). */
  function planData(db, me, ids, oset0, now) {
    if (!isStaff(me)) return {};
    var money = canCost(me), keep = function (x) { return !x.task_id || ids[x.task_id]; }, cut = istDate(addMs(now, -120 * 864e5));
    var strip = function (o, keys) { if (!money) keys.forEach(function (k) { o[k] = ''; }); return o; };
    var mats = db.all('materials').map(function (m) { return strip({ id: m.id, name: m.name, unit: m.unit, category: m.category, rate: num(m.rate), min_qty: num(m.min_qty), active: bool(m.active) }, ['rate']); });
    var purchases = db.all('purchases').filter(function (p) { return keep(p) && (['requested', 'approved', 'part'].indexOf(p.status) >= 0 || istDate(p.updated_at || p.requested_at) >= cut); }).map(function (p) {
      var it = parseJson(p.items); it = Array.isArray(it) ? it : []; if (!money) it.forEach(function (l) { l.rate = ''; });
      return strip({ id: p.id, code: p.code, supplier: p.supplier, project_id: p.project_id, task_id: p.task_id, items: it, need_by: p.need_by, status: p.status, total: num(p.total), note: p.note,
        requested_by: oset0[p.requested_by] ? '' : p.requested_by, requested_at: p.requested_at, decided_by: oset0[p.decided_by] ? '' : p.decided_by, decided_at: p.decided_at, decision_note: p.decision_note }, ['total']);
    });
    var bal = stockBal(db), balances = Object.keys(bal).map(function (k) { var p = k.split('|'); return { project_id: p[0], m: p[1], qty: Math.round(bal[k] * 1000) / 1000 }; });
    var used = {}; db.all('stock').forEach(function (x) { if (x.task_id && (x.kind === 'out' || x.kind === 'return')) { var k = x.task_id + '|' + x.material_id; used[k] = (used[k] || 0) + (x.kind === 'out' ? num(x.qty) : -num(x.qty)); } });
    var stock = db.all('stock').filter(function (x) { return keep(x) && (x.date || istDate(x.at)) >= cut; }).sort(function (a, b) { return a.at < b.at ? 1 : -1; }).slice(0, 400).map(function (x) {
      return strip({ id: x.id, m: x.material_id, project_id: x.project_id, task_id: x.task_id, kind: x.kind, qty: num(x.qty), rate: num(x.rate), purchase_id: x.purchase_id, ref: x.ref, note: x.note, by: oset0[x.by] ? '' : x.by, at: x.at, date: x.date || istDate(x.at) }, ['rate']);
    });
    var needs = db.all('needs').filter(function (x) { return ids[x.task_id]; }).map(function (x) { return { task_id: x.task_id, m: x.material_id, qty: num(x.qty), used: used[x.task_id + '|' + x.material_id] || 0 }; });
    var delays = db.all('delays').filter(function (x) { return ids[x.task_id]; }).map(function (x) {
      return { id: x.id, task_id: x.task_id, kind: x.kind, cause: x.cause, party: x.party, from_date: x.from_date, to_date: x.to_date, days: num(x.days), note: x.note, status: x.status, eot: num(x.eot), by: oset0[x.by] ? '' : x.by, at: x.at, closed_at: x.closed_at };
    });
    var rates = money ? db.all('rates').filter(function (x) { return !(x.kind === 'supervisor' && oset0[x.ref_id]); }).map(function (x) { return { kind: x.kind, ref_id: x.ref_id, rate: num(x.rate) }; }) : [];
    var causes = {}; Object.keys(CAUSES).forEach(function (k) { causes[k] = { label: CAUSES[k][0], party: CAUSES[k][1], excusable: !!EXCUSABLE[CAUSES[k][1]] }; });
    return { materials: mats, purchases: purchases, balances: balances, stock: stock, needs: needs, delays: delays, rates: rates, causes: causes, canCost: money };
  }

  /** Task insights: who was occupied how many working days, what it cost, how late and why. */
  function insights(db, me, d, now) {
    if (!canSchedule(me)) fail('Only the Owner, Manager or Planner can open task insights');
    var money = canCost(me), today = istDate(now), oset0 = isTop(me) ? {} : ownerIdSet(db), proj = s(d && d.project_id), cut = istDate(addMs(now, -400 * 864e5));
    var rate = {}; if (money) db.all('rates').forEach(function (x) { rate[x.kind + '|' + x.ref_id] = num(x.rate); });
    var base = {}; db.all('revisions').forEach(function (r) { if (r.field === TRACKED.due_at && r.task_id && s(r.old_value)) { var b = base[r.task_id]; if (!b || r.at < b.at) base[r.task_id] = { at: r.at, v: s(r.old_value) }; } });
    var al = {}; db.all('allocations').forEach(function (x) { (al[x.task_id] = al[x.task_id] || []).push(x); });
    var mat = {}; db.all('stock').forEach(function (x) { if (x.task_id && (x.kind === 'out' || x.kind === 'return')) mat[x.task_id] = (mat[x.task_id] || 0) + (x.kind === 'out' ? 1 : -1) * num(x.qty) * num(x.rate); });
    var dl = {}; db.all('delays').forEach(function (x) { (dl[x.task_id] = dl[x.task_id] || []).push(x); });
    /* Working days a task was really being worked on: from its start to completion (or today), Sundays and paused days left out.
       A task that has not started yet has none. */
    var activeDays = function (t) {
      if (t.status === 'Not Started' && !s(t.started_at)) return [];
      var st = istDate(s(t.started_at) || startOf(t)), en = s(t.completed_at) ? istDate(t.completed_at) : today;
      if (!st || st > en) return [];
      var off = (dl[t.id] || []).filter(function (x) { return x.kind === 'pause'; }).map(function (x) { return [x.from_date, x.status === 'open' ? today : (x.to_date || x.from_date)]; });
      var out = [], d = st, guard = 0;
      while (d <= en && guard++ < 800) { if (dowD(d) !== 0 && !off.some(function (o) { return d > o[0] && d <= o[1]; })) out.push(d); d = addD(d, 1); }
      return out;
    };
    var act = {}, load = {};
    db.all('tasks').forEach(function (t) {
      if (t.status === 'Cancelled' || (s(t.completed_at) && istDate(t.completed_at) < cut)) return;
      var days = activeDays(t); act[t.id] = days;
      assigneeIds(t).forEach(function (u) { days.forEach(function (d) { load[u + '|' + d] = (load[u + '|' + d] || 0) + 1; }); });
    });
    var rows = [];
    db.all('tasks').forEach(function (t) {
      if (!canSeeTask(db, me, t) || t.status === 'Cancelled' || (proj && t.project_id !== proj)) return;
      var st = istDate(startOf(t)); if (!st) return;
      var end = s(t.completed_at) ? istDate(t.completed_at) : today, open = OPEN.indexOf(t.status) >= 0;
      if (s(t.completed_at) && end < cut) return;
      if (open && st > today) end = st;
      var bDue = base[t.id] ? istDate(base[t.id].v) : (s(t.due_at) ? istDate(t.due_at) : ''), due = s(t.due_at) ? istDate(t.due_at) : '';
      var planned = bDue ? wdCount(st, bDue) : 0, aSt = s(t.started_at) ? istDate(t.started_at) : st, actual = aSt <= today ? wdCount(aSt, end > today ? today : end) : 0;
      var lateTo = open ? today : end, late = due && lateTo > due ? wdCount(addD(due, 1), lateTo) : 0, slip = bDue && lateTo > bDue ? wdCount(addD(bDue, 1), lateTo) : 0;
      var paused = 0, byParty = {}, causes = {}, punchOpen = 0, punchAll = 0;
      (dl[t.id] || []).forEach(function (x) {
        if (x.kind === 'punch') { punchAll++; if (x.status === 'open') punchOpen++; return; }
        var n = x.kind === 'pause' && x.status === 'open' ? Math.max(1, wdCount(x.from_date, today) - 1) : num(x.days);
        if (x.kind === 'pause') paused += n;
        byParty[x.party] = (byParty[x.party] || 0) + n; causes[x.cause] = (causes[x.cause] || 0) + n;
      });
      var days = act[t.id] || [], workDays = days.length, people = [];
      if (t.status === 'Not Started' && !s(t.started_at)) actual = 0;
      assigneeIds(t).forEach(function (u) {
        if (oset0[u]) return;
        var share = days.reduce(function (a, d) { return a + 1 / (load[u + '|' + d] || 1); }, 0);
        people.push({ kind: 'supervisor', ref_id: u, days: Math.round(share * 10) / 10, full: workDays });
      });
      if (t.subcontractor_id) people.push({ kind: 'sub', ref_id: t.subcontractor_id, days: workDays });
      var res = {}; (al[t.id] || []).forEach(function (x) { if (x.date > today) return; var k = x.kind + '|' + x.ref_id; res[k] = (res[k] || 0) + (num(x.qty) || 1); });
      Object.keys(res).forEach(function (k) { var p = k.split('|'); people.push({ kind: p[0], ref_id: p[1], days: res[k] }); });
      var row = { id: t.id, code: t.code, title: t.title, project_id: t.project_id, status: t.status, progress: num(t.progress), start: st, due: due, base_due: bDue, end: open ? '' : end,
        planned: planned, actual: actual, worked: workDays, late: late, slip: slip, paused: paused, by_party: byParty, causes: causes, punch_open: punchOpen, punch_all: punchAll, revisions: num(t.revision), use: people };
      if (money) {
        var c = { supervisor: 0, sub: 0, machine: 0, crew: 0, material: Math.round(mat[t.id] || 0) };
        people.forEach(function (p) { p.cost = Math.round(p.days * (rate[p.kind + '|' + p.ref_id] || 0)); c[p.kind] += p.cost; });   // supervisor days are already shared out
        c.total = c.supervisor + c.sub + c.machine + c.crew + c.material; row.cost = c;
      }
      rows.push(row);
    });
    return { rows: rows, money: money };
  }

  /* ---------- emergencies not resolved on time: reminder every 12 hours ---------- */
  function escalateEmergencies(store, env) {
    var db = makeDb(store), now = nowIso(env), nowMs = Date.parse(now), n = 0;
    db.all('tasks').forEach(function (t) {
      if (t.priority !== 'Emergency' || OPEN.indexOf(t.status) < 0 || !s(t.due_at) || t.due_at > now) return;
      var last = Math.max(Date.parse(s(t.esc_at)) || 0, s(t.esc_at) ? (Date.parse(s(t.updated_at)) || 0) : 0);
      if (s(t.esc_at) && nowMs - last < 12 * 3600e3) return;
      var hrs = Math.round((nowMs - Date.parse(t.due_at)) / 3600e3);
      var to = assigneeIds(t).concat(leaderIds(db, true)).filter(function (id) { var u = db.find('users', id); return u && canSeeTask(db, u, t); });
      notifyIds(db, env, now, to, '', 'escalation', t, '🚨 Emergency not resolved: ' + t.code + ' ' + t.title,
        'Overdue by ' + hrs + ' h (target was ' + fmtIST(t.due_at) + '). Now: ' + t.status + ', ' + num(t.progress) + '%. Responsible: ' + namesOf(db, assigneeIds(t)) +
        '. Open the app now and update the progress, mark it complete, put it on hold with the reason, or respond. This reminder repeats every 12 hours until it is closed.', true);
      t.esc_at = now; db.touch('tasks');
      logUpdate(db, env, now, SYSTEM, t, 'escalated', '', '', '12-hour emergency reminder sent (overdue ' + hrs + ' h)');
      n++;
    });
    db.commit();
    return n;
  }

  /* ---------- performance monitoring notice ---------- */
  var POLICY_VER = '1';
  function ackPolicy(db, me, now) { me.policy_ack = POLICY_VER + '|' + now; db.touch('users'); }

  /* ---------- trial pay & incentive matrix (Owner only) ---------- */
  var PAY_SCHEMES = { increment: 'Monthly salary with increment / decrement', fixed_bonus: 'Fixed salary + performance bonus', profit_share: 'Partner profit share' };
  function roundTo(x, step) { return Math.round(x / step) * step; }
  /** The matrix: how one month's score changes pay. */
  function payBand(p, score, done) {
    var b = { delta: 0, bonus: 0, share: '', band: '' }, step = num(p.step) || 500;
    if (p.scheme === 'increment') {
      if (score == null) { b.delta = step; b.band = 'Default increment (no score data yet)'; }
      else if (score >= 85) { b.delta = step; b.bonus = step; b.band = 'Outstanding: increment + one-time star bonus'; }
      else if (score >= 60) { b.delta = step; b.band = 'Good: regular increment'; }
      else if (score >= 45) { b.delta = 0; b.band = 'Needs improvement: increment on hold'; }
      else { b.delta = -step; b.band = 'Insufficient: salary reduced'; }
    } else if (p.scheme === 'fixed_bonus') {
      var mn = num(p.bonus_min) || 500, mx = num(p.bonus_max) || 1000, mid = roundTo((mn + mx) / 2, 50);
      if (score == null) { b.band = 'No score data: no bonus'; }
      else if (score >= 85) { b.bonus = mx; b.band = 'Outstanding: full bonus'; }
      else if (score >= 75) { b.bonus = mid; b.band = 'Very good: mid bonus'; }
      else if (score >= 60) { b.bonus = mn; b.band = 'Good: base bonus'; }
      else { b.band = 'Below 60: no bonus'; }
      if (b.bonus > mn && done < 3) { b.bonus = mn; b.band += ' (capped: fewer than 3 tasks completed)'; }
    } else if (p.scheme === 'profit_share') {
      var lo = num(p.share_min) || 40, hi = num(p.share_max) || 50, r = hi - lo;
      if (score == null) { b.share = lo; b.band = 'No performance data: minimum share'; }
      else if (score >= 80) { b.share = hi; b.band = 'Excellent: full share'; }
      else if (score >= 70) { b.share = lo + r * 0.75; b.band = 'Very good'; }
      else if (score >= 60) { b.share = lo + r * 0.5; b.band = 'Good'; }
      else if (score >= 50) { b.share = lo + r * 0.25; b.band = 'Fair'; }
      else { b.share = lo; b.band = 'Low performance / resolutions: minimum share'; }
    }
    return b;
  }
  function monthKeyOf(now, off) { return monthRange(now, off).key; }
  function monthsBetween(k1, k2) { return (+k2.slice(0, 4) - +k1.slice(0, 4)) * 12 + (+k2.slice(5, 7) - +k1.slice(5, 7)); }
  function payroll(db, me, now) {
    if (!isTop(me)) fail('Only the Owner can see pay');
    var curKey = monthKeyOf(now, 0), locked = db.all('payroll'), sc = {};
    var attRows = db.all('attendance'), repRows = db.all('reports'), ciRows = db.all('checkins');
    var scoreOf = function (u, key) {
      var off = monthsBetween(curKey, key), id = u.id + '|' + key;
      if (!(id in sc)) sc[id] = scoreFor(db, u, monthRange(now, off), now, attRows, repRows, ciRows);
      return sc[id];
    };
    var lockedRow = function (uid, key) { return locked.filter(function (x) { return x.user_id === uid && x.month === key; })[0]; };
    var rowFor = function (p, key) {
      var u = db.find('users', p.user_id); if (!u) return null;
      var lr = lockedRow(u.id, key), sr = scoreOf(u, key), b = payBand(p, sr.score, sr.n.done), out = { user_id: u.id, name: u.name, scheme: p.scheme, month: key, score: sr.score, done: sr.n.done, band: b.band, bonus: b.bonus, share: b.share, delta: b.delta, locked: !!lr };
      if (p.scheme === 'increment') {
        var bm = s(p.base_month) || curKey, base = num(p.base), lb = lockedRow(u.id, bm), prev = lb && s(lb.amount) !== '' ? num(lb.amount) : base, k = bm;
        if (monthsBetween(bm, key) <= 0) { out.amount = base; out.prev = ''; out.band = 'Base salary (' + bm + ')'; out.delta = 0; out.bonus = 0; }
        else {
          for (var i = 1; i <= monthsBetween(bm, key) && i <= 36; i++) {
            k = monthKeyOf(new Date(Date.UTC(+bm.slice(0, 4), +bm.slice(5, 7) - 1 + i, 15)).toISOString(), 0);
            var lk = lockedRow(u.id, k), amt;
            if (lk && k !== key) amt = num(lk.amount);
            else { var s2 = scoreOf(u, k), b2 = payBand(p, s2.score, s2.n.done); amt = Math.max(base - 3 * (num(p.step) || 500), prev + b2.delta); }
            if (k === key) { out.prev = prev; out.amount = lr ? num(lr.amount) : amt; }
            prev = amt;
          }
        }
      } else if (p.scheme === 'fixed_bonus') { out.amount = num(p.base); }
      else { out.amount = ''; out.profit = lr ? lr.profit : ''; }
      if (lr) { if (s(lr.amount) !== '') out.amount = num(lr.amount); out.bonus = num(lr.bonus); out.share = lr.share === '' ? out.share : num(lr.share); out.lockedAt = lr.locked_at; out.lockedScore = lr.score; }
      return out;
    };
    var plans = db.all('payplans').filter(function (p) { var u = db.find('users', p.user_id); return u && bool(u.active) && !isTop(u) && !isVisitor(u); });
    return {
      plans: plans.map(function (p) { var c = {}; TABLES.payplans.forEach(function (k) { c[k] = p[k] == null ? '' : p[k]; }); return c; }),
      months: [0, -1].map(function (off) { var key = monthKeyOf(now, off); return { key: key, label: monthRange(now, off).label, rows: plans.map(function (p) { return rowFor(p, key); }).filter(Boolean) }; }),
      history: locked.slice().sort(function (x, y) { return x.month < y.month ? 1 : -1; }).slice(0, 120),
      schemes: PAY_SCHEMES
    };
  }
  function savePayPlan(db, me, d, now) {
    if (!isTop(me)) fail('Only the Owner can change pay');
    var u = db.find('users', s(d.user_id)); if (!u || isVisitor(u) || isTop(u)) fail('Choose a team member');
    if (!PAY_SCHEMES[s(d.scheme)]) fail('Choose a pay scheme');
    if (s(d.base_month) && !/^\d{4}-\d{2}$/.test(s(d.base_month))) fail('Base month must look like 2026-11');
    var p = db.find('payplans', u.id, 'user_id'), v = { scheme: s(d.scheme), base: num(d.base) || '', step: num(d.step) || '', base_month: s(d.base_month), bonus_min: num(d.bonus_min) || '', bonus_max: num(d.bonus_max) || '',
      share_min: num(d.share_min) || '', share_max: num(d.share_max) || '', note: s(d.note).slice(0, 200), updated_at: now };
    if (v.scheme !== 'profit_share' && !(num(v.base) > 0)) fail('Enter the salary amount');
    if (v.scheme === 'profit_share' && !(num(v.share_max) > 0 && num(v.share_min) > 0 && num(v.share_min) <= num(v.share_max))) fail('Enter the profit share range (min and max %)');
    if (p) { for (var k in v) p[k] = v[k]; db.touch('payplans'); }
    else { v.user_id = u.id; db.insert('payplans', v); }
  }
  function lockPayroll(db, me, d, env, now) {
    if (!isTop(me)) fail('Only the Owner can lock pay');
    var key = s(d.month), pay = payroll(db, me, now), m = pay.months.filter(function (x) { return x.key === key; })[0];
    if (!m) fail('Only this month or last month can be locked');
    var profits = d.profits || {};
    m.rows.forEach(function (r) {
      var row = db.all('payroll').filter(function (x) { return x.user_id === r.user_id && x.month === key; })[0];
      var v = { scheme: r.scheme, score: r.score == null ? '' : r.score, amount: r.amount === '' ? '' : r.amount, bonus: r.bonus || 0, share: r.share === '' ? '' : r.share,
        profit: r.scheme === 'profit_share' ? (num(profits[r.user_id]) || '') : '', note: r.band, locked_by: me.id, locked_at: now };
      if (row) { for (var k in v) row[k] = v[k]; db.touch('payroll'); }
      else { v.id = env.uid(); v.month = key; v.user_id = r.user_id; db.insert('payroll', v); }
    });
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
    var n1 = db.all('notifications').length, cutR = addMs(now, -15 * 864e5);
    db.remove('notifications', function (x) { return bool(x.read) && x.at < cutR && x.emailed !== ''; });   // read alerts: 15 days are enough
    out.prunedNotifications += n1 - db.all('notifications').length;
    out.dayReports = storeDayReports(db, env, now);
    var cutY = istDate(addMs(now, -400 * 864e5));
    db.remove('dayreports', function (x) { return x.date < cutY; });
    db.remove('checkins', function (x) { return x.date < cutY; });
    db.remove('allocations', function (x) { return x.date < cutY; });
    var e0 = db.all('errlog').length, cutE = addMs(now, -30 * 864e5);
    db.remove('errlog', function (x) { return x.at < cutE; });
    var keep = db.all('errlog').sort(function (a, b) { return a.at < b.at ? 1 : -1; }).slice(0, 300).map(function (x) { return x.id; });
    if (db.all('errlog').length > 300) db.remove('errlog', function (x) { return keep.indexOf(x.id) < 0; });
    out.prunedErrors = e0 - db.all('errlog').length;
    db.commit();
    return out;
  }

  return { TABLES: TABLES, ROLES: ROLES, STATUSES: STATUSES, OPEN: OPEN, PRIORITIES: PRIORITIES, CATEGORIES: CATEGORIES,
    handle: handle, setup: setup, resetPasswords: resetPasswords, prepareEmails: prepareEmails, markEmailed: markEmailed, prepareDigests: prepareDigests, maintenance: maintenance,
    prepareMorning: prepareMorning, missedMorning: missedMorning, escalateEmergencies: escalateEmergencies, buildDayReport: buildDayReport, READ_ACTIONS: READ_ACTIONS, payBand: payBand, wdAdd: wdAdd, wdCount: wdCount, CAUSES: CAUSES, CHECKIN_ST: CHECKIN_ST, DAY_ST: DAY_ST, SCORE_W: SCORE_W, sha256: sha256, hashPassword: hashPassword };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = Core;
