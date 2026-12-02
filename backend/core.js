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
 */
var Core = (function () {
  var TABLES = {
    users: ['id', 'login', 'name', 'role', 'title', 'phone', 'email', 'active', 'salt', 'hash', 'fails', 'locked_until', 'created_at'],
    sessions: ['id', 'token', 'user_id', 'created_at', 'expires_at', 'status', 'visitor_name', 'code', 'approved_by', 'approved_at'],
    projects: ['id', 'name', 'location', 'active', 'created_at'],
    tasks: ['id', 'code', 'project_id', 'title', 'description', 'category', 'priority', 'assignee', 'subcontractor_id', 'seq',
      'depends_on', 'planned_start', 'due_at', 'status', 'progress', 'created_by', 'created_at', 'assigned_at',
      'acknowledged_at', 'started_at', 'completed_at', 'verified_at', 'verified_by', 'resolution', 'revision', 'updated_at'],
    updates: ['id', 'task_id', 'user_id', 'at', 'kind', 'from_status', 'to_status', 'progress', 'note'],
    revisions: ['id', 'task_id', 'project_id', 'user_id', 'at', 'field', 'old_value', 'new_value', 'reason', 'rev_no', 'approved_by'],
    reports: ['id', 'user_id', 'date', 'project_id', 'work_done', 'manpower', 'materials', 'issues', 'next_plan',
      'weather', 'created_at', 'updated_at'],
    subcontractors: ['id', 'name', 'trade', 'phone', 'supervisor', 'status', 'active', 'created_by', 'created_at', 'approved_by', 'approved_at'],
    requests: ['id', 'type', 'task_id', 'project_id', 'requested_by', 'approver_role', 'status', 'payload', 'summary', 'reason',
      'created_at', 'decided_by', 'decided_at', 'decision_note'],
    readings: ['id', 'user_id', 'date', 'at', 'project_id', 'task_id', 'subcontractor_id', 'activity', 'location', 'location_to',
      'from_val', 'to_val', 'unit', 'qty', 'details', 'images', 'recorded', 'recorded_by', 'recorded_at', 'created_at', 'updated_at'],
    settings: ['key', 'value']
  };
  var ROLES = {
    owner: 'Owner · Planner & Execution Officer',
    manager: 'Plan & Execute · Responsible',
    planner: 'Planner (changes need approval)',
    executor: 'Ground-level Execution',
    visitor: 'Visitor · view only'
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
  var VISITOR_ACTIONS = ['state', 'logout', 'history', 'counts'];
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
  function makeDb(store) {
    var cache = {}, dirty = {};
    return {
      all: function (t) { if (!cache[t]) cache[t] = (store.load(t) || []).slice(); return cache[t]; },
      find: function (t, id, key) { key = key || 'id'; var rows = this.all(t); for (var i = 0; i < rows.length; i++) if (String(rows[i][key]) === String(id)) return rows[i]; return null; },
      insert: function (t, row) { this.all(t).push(row); dirty[t] = true; return row; },
      touch: function (t) { dirty[t] = true; },
      remove: function (t, pred) { cache[t] = this.all(t).filter(function (r) { return !pred(r); }); dirty[t] = true; },
      commit: function () { for (var t in dirty) store.save(t, cache[t]); dirty = {}; }
    };
  }

  /* ---------- roles & permissions ---------- */
  function role(u) { return u.role === 'officer' ? 'executor' : u.role; }
  function isTop(u) { return role(u) === 'owner'; }
  function canPlan(u) { var r = role(u); return r === 'owner' || r === 'manager'; }
  function isVisitor(u) { return role(u) === 'visitor'; }
  function canApprove(u, req) { return isTop(u) || (role(u) === 'manager' && req.approver_role === 'manager'); }
  function nowIso(env) { return (env.now ? env.now() : new Date()).toISOString(); }

  // level: 'plan' (owner/manager: phone + email), 'self', or anything else (no contact details)
  function publicUser(u, level) {
    var o = { id: u.id, name: u.name, role: role(u), title: u.title, active: bool(u.active), phone: '', email: '' };
    if (level === 'plan' || level === 'self') { o.phone = u.phone || ''; o.email = u.email || ''; }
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
  function loginTaken(db, uid, exceptId) {
    return db.all('users').some(function (u) { return u.id !== exceptId && (loginOf(u) === uid || emailsOf(u).indexOf(uid) >= 0); });
  }
  function supervisorOf(db, t) {
    if (!t.subcontractor_id) return '';
    var sc = db.find('subcontractors', t.subcontractor_id);
    return sc ? sc.supervisor : '';
  }
  function canSeeTask(db, me, t) {
    if (role(me) !== 'executor') return true;
    return t.assignee === me.id || t.created_by === me.id || supervisorOf(db, t) === me.id;
  }
  function canActTask(db, me, t) { return canPlan(me) || t.assignee === me.id || supervisorOf(db, t) === me.id; }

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
      var salt = env.uid();
      db.insert('users', { id: su.id, login: su.login || su.id, name: su.name, role: su.role, title: su.title || '', phone: su.phone || '',
        email: su.email || '', active: 'true', salt: salt, hash: hashPassword(su.password, salt), fails: 0, locked_until: '', created_at: now });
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
      u.salt = env.uid(); u.hash = hashPassword(su.password, u.salt); u.fails = 0; u.locked_until = '';
      db.remove('sessions', function (x) { return x.user_id === u.id; });
      msgs.push('Password reset: ' + su.id);
    });
    db.touch('users');
    db.commit();
    return msgs;
  }

  /* ---------- state returned to the client ---------- */
  function parseJson(v) { try { return v ? JSON.parse(v) : {}; } catch (e) { return {}; } }
  function state(db, me, now) {
    var r = role(me), top = isTop(me), plan = canPlan(me), vis = r === 'visitor';
    var tasks = db.all('tasks').filter(function (t) { return canSeeTask(db, me, t); }).map(function (t) {
      var c = {}; TABLES.tasks.forEach(function (k) { c[k] = t[k] == null ? '' : t[k]; });
      c.seq = num(c.seq); c.progress = num(c.progress); c.revision = num(c.revision);
      return c;
    });
    var ids = {}; tasks.forEach(function (t) { ids[t.id] = 1; });
    var recent = db.all('updates').filter(function (u) { return ids[u.task_id]; })
      .sort(function (a, b) { return a.at < b.at ? 1 : -1; }).slice(0, 40);
    var cutoff = addMs(now, -60 * 864e5);
    var requests = vis ? [] : db.all('requests').filter(function (q) {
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
    var lvl = plan ? 'plan' : 'self';
    var rcut = addMs(now, -150 * 864e5);
    var readings = vis ? [] : db.all('readings').filter(function (x) { return (plan || x.user_id === me.id) && (x.created_at >= rcut || (top && !bool(x.recorded))); })
      .sort(function (a, b) { return a.at < b.at ? 1 : -1; }).slice(0, 400).map(function (x) {
        var c = {}; TABLES.readings.forEach(function (k) { c[k] = x[k] == null ? '' : x[k]; });
        if (!top) { c.recorded = ''; c.recorded_by = ''; c.recorded_at = ''; }   // "recorded" is for the Owner's internal use only
        return c;
      });
    var settings = {};
    if (plan) db.all('settings').forEach(function (x) { settings[x.key] = x.value; });
    return {
      me: publicUser(me, 'plan' === lvl ? 'plan' : 'self'),
      users: db.all('users').filter(function (u) { return !vis || !isVisitor(u); }).map(function (u) { return publicUser(u, vis ? 'none' : (plan ? 'plan' : (u.id === me.id ? 'self' : 'none'))); }),
      readings: readings, settings: settings,
      projects: db.all('projects').map(function (p) { return { id: p.id, name: p.name, location: p.location, active: bool(p.active) }; }),
      tasks: tasks, recent: recent,
      seqRevisions: db.all('revisions').filter(function (x) { return !x.task_id; }),
      reports: vis ? [] : db.all('reports').filter(function (x) { return plan || x.user_id === me.id; }),
      subcontractors: db.all('subcontractors').filter(function (x) { return !vis || x.status === 'approved'; }).map(function (x) {
        return { id: x.id, name: x.name, trade: x.trade, phone: vis ? '' : x.phone, supervisor: x.supervisor, status: x.status,
          active: bool(x.active), created_by: x.created_by, created_at: x.created_at, approved_by: x.approved_by };
      }),
      requests: requests, visitors: visitors, roles: ROLES,
      serverTime: now
    };
  }

  /* ---------- request handler ---------- */
  function handle(req, env) {
    var db = makeDb(env.store);
    try {
      var out = route(req || {}, db, env);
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
    if (isVisitor(me) && VISITOR_ACTIONS.indexOf(action) < 0) fail('Visitor access is view-only');

    var result = {};
    switch (action) {
      case 'state': break;
      case 'counts': return { ok: true, counts: counts(db, me, now) };
      case 'changePassword': changePassword(db, me, data, env); break;
      case 'saveTask': result = saveTask(db, me, data, env, now); break;
      case 'deleteTask': deleteTask(db, me, data); break;
      case 'taskAction': taskAction(db, me, data, env, now); break;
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
      default: fail('Unknown action: ' + action);
    }
    result.ok = true;
    result.state = state(db, me, now);
    return result;
  }

  /* ---------- auth ---------- */
  function login(db, data, env, now) {
    var uid = s(data.userid).toLowerCase();
    var u = findLogin(db, uid);
    if (!u || !bool(u.active)) fail('Invalid user ID or password');
    if (s(u.locked_until) && s(u.locked_until) > now) {
      return { ok: false, error: 'Too many wrong attempts. Try again in ' + Math.max(1, Math.ceil((Date.parse(u.locked_until) - Date.parse(now)) / 60000)) + ' minute(s).' };
    }
    if (hashPassword(String(data.password || ''), u.salt) !== u.hash) {
      u.fails = num(u.fails) + 1;
      if (u.fails >= MAX_FAILS) { u.locked_until = addMs(now, LOCK_MIN * 60000); u.fails = 0; }
      db.touch('users');
      return { ok: false, error: 'Invalid user ID or password' };
    }
    if (num(u.fails) || s(u.locked_until)) { u.fails = 0; u.locked_until = ''; db.touch('users'); }
    var vcut = addMs(now, -30 * 864e5);
    db.remove('sessions', function (x) { return x.expires_at < now && (!x.visitor_name || x.created_at < vcut); });
    var token = env.uid() + env.uid();
    if (isVisitor(u)) {
      var name = s(data.visitor_name);
      if (!name) fail('VISITOR_NAME_REQUIRED');
      var code = String(1000 + Math.floor(Math.random() * 9000));
      db.insert('sessions', { id: env.uid(), token: token, user_id: u.id, created_at: now,
        expires_at: addMs(now, VISITOR_PENDING_MIN * 60000), status: 'pending', visitor_name: name.slice(0, 80), code: code });
      return { ok: true, token: token, pending: true, code: code };
    }
    db.insert('sessions', { id: env.uid(), token: token, user_id: u.id, created_at: now,
      expires_at: addMs(now, SESSION_DAYS * 864e5), status: 'active' });
    return { ok: true, token: token, state: state(db, u, now) };
  }

  function counts(db, me, now) {
    return {
      visitors: isTop(me) ? db.all('sessions').filter(function (x) { return x.status === 'pending' && x.expires_at >= now; }).length : 0,
      requests: db.all('requests').filter(function (q) { return q.status === 'pending' && canApprove(me, q); }).length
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
    if (String(d.password || '').length < 6) fail('New password must be at least 6 characters');
    me.salt = env.uid();
    me.hash = hashPassword(String(d.password), me.salt);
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
    return { id: q.id, approver_role: approverRole };
  }

  function decideRequest(db, me, d, env, now) {
    var q = db.find('requests', s(d.id));
    if (!q) fail('Request not found');
    if (q.status !== 'pending') fail('This request was already ' + q.status);
    if (!canApprove(me, q)) fail(q.approver_role === 'owner' ? 'Only the Owner can approve this request' : 'You cannot approve this request');
    var requester = db.find('users', q.requested_by);
    if (!requester) fail('Requesting user no longer exists');
    var p = parseJson(q.payload), note = s(d.note);
    if (s(d.decision) === 'reject') {
      q.status = 'rejected';
      if (q.type === 'subcontractor') { var sr = db.find('subcontractors', p.sub_id); if (sr) { sr.status = 'rejected'; db.touch('subcontractors'); } }
      if (q.task_id) { var tr = db.find('tasks', q.task_id); if (tr) logUpdate(db, env, now, me, tr, 'rejected', '', '', 'Change request rejected' + (note ? ': ' + note : '')); }
    } else if (s(d.decision) === 'approve') {
      if (q.type === 'task_new') {
        validateTask(db, p.fields, '');
        applyNewTask(db, requester, p.fields, env, now, me);
      } else if (q.type === 'task_edit') {
        var t = db.find('tasks', q.task_id);
        if (!t) fail('Task no longer exists');
        validateTask(db, p.fields, t.id);
        applyEditTask(db, requester, t, p.fields, q.reason, env, now, me);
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
  }

  function cancelRequest(db, me, d) {
    var q = db.find('requests', s(d.id));
    if (!q) fail('Request not found');
    if (q.requested_by !== me.id) fail('You can only withdraw your own requests');
    if (q.status !== 'pending') fail('Request already decided');
    q.status = 'withdrawn'; db.touch('requests');
    if (q.type === 'subcontractor') { var sc = db.find('subcontractors', parseJson(q.payload).sub_id); if (sc) { sc.status = 'rejected'; db.touch('subcontractors'); } }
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

  var TRACKED = { title: 'Title', project_id: 'Site', assignee: 'Responsible officer', subcontractor_id: 'Sub-contractor',
    priority: 'Priority', planned_start: 'Planned start', due_at: 'Target date', depends_on: 'Depends on', category: 'Category' };
  var NEED_REASON = ['assignee', 'planned_start', 'due_at', 'priority'];

  function taskFields(d) {
    return {
      title: s(d.title), description: s(d.description), project_id: s(d.project_id), category: s(d.category) || 'Other',
      priority: s(d.priority) || 'Normal', assignee: s(d.assignee), subcontractor_id: s(d.subcontractor_id),
      depends_on: s(d.depends_on), planned_start: s(d.planned_start), due_at: s(d.due_at)
    };
  }
  function validateTask(db, f, taskId) {
    if (!f.title) fail('Task title is required');
    if (!db.find('projects', f.project_id)) fail('Select a valid site / project');
    if (PRIORITIES.indexOf(f.priority) < 0) fail('Invalid priority');
    var who = db.find('users', f.assignee);
    if (!who || !bool(who.active) || isVisitor(who)) fail('Select an active responsible officer');
    if (f.depends_on && !db.find('tasks', f.depends_on)) fail('Dependency task not found');
    if (taskId && (f.depends_on === taskId || (f.depends_on && dependsCycle(db, taskId, f.depends_on)))) fail('That dependency would create a loop in the sequence');
    if (f.subcontractor_id) {
      var sc = db.find('subcontractors', f.subcontractor_id);
      if (!sc || sc.status !== 'approved' || !bool(sc.active)) fail('Sub-contractor must be approved and active first');
    }
  }
  function diffTask(task, f) {
    return Object.keys(TRACKED).concat(['description']).filter(function (k) { return s(task[k]) !== s(f[k]); });
  }
  function needsReason(task, changes) {
    return changes.filter(function (k) { return NEED_REASON.indexOf(k) >= 0 && s(task[k]); });
  }
  function approvalNote(approver) { return approver ? ' [approved by ' + approver.name + ']' : ''; }

  function applyNewTask(db, actor, f, env, now, approver) {
    var maxCode = 0, maxSeq = 0;
    db.all('tasks').forEach(function (t) {
      var n = parseInt(String(t.code).replace(/\D/g, ''), 10); if (n > maxCode) maxCode = n;
      if (t.project_id === f.project_id && num(t.seq) > maxSeq) maxSeq = num(t.seq);
    });
    var t = {
      id: env.uid(), code: 'T-' + pad(maxCode + 1, 4), seq: maxSeq + 1, status: 'Not Started', progress: 0,
      created_by: actor.id, created_at: now, assigned_at: now, acknowledged_at: f.assignee === actor.id && !approver ? now : '',
      started_at: '', completed_at: '', verified_at: '', verified_by: '', resolution: '', revision: 0, updated_at: now
    };
    for (var k in f) t[k] = f[k];
    db.insert('tasks', t);
    logUpdate(db, env, now, actor, t, 'created', '', 'Not Started',
      (f.priority === 'Emergency' ? 'EMERGENCY raised. ' : '') + (f.description || '') + approvalNote(approver));
    return t;
  }

  function applyEditTask(db, actor, task, f, reason, env, now, approver) {
    var changes = diffTask(task, f);
    var needs = needsReason(task, changes);
    if (needs.length && !reason) fail('Please enter a reason for revising: ' + needs.map(function (k) { return TRACKED[k]; }).join(', '));
    var tracked = changes.filter(function (k) { return TRACKED[k]; });
    if (tracked.length) {
      var rev = num(task.revision) + 1;
      tracked.forEach(function (k) {
        db.insert('revisions', { id: env.uid(), task_id: task.id, project_id: f.project_id, user_id: actor.id, at: now,
          field: TRACKED[k], old_value: s(task[k]), new_value: f[k], reason: reason, rev_no: rev, approved_by: approver ? approver.id : '' });
      });
      task.revision = rev;
      if (tracked.indexOf('assignee') >= 0) { task.assigned_at = now; task.acknowledged_at = f.assignee === actor.id && !approver ? now : ''; }
      if (tracked.indexOf('project_id') >= 0) {
        var mx = 0; db.all('tasks').forEach(function (t) { if (t.project_id === f.project_id && num(t.seq) > mx) mx = num(t.seq); });
        task.seq = mx + 1;
      }
      logUpdate(db, env, now, actor, task, 'revised', '', '', 'Revision R' + rev + ': ' +
        tracked.map(function (k) { return TRACKED[k]; }).join(', ') + (reason ? ' - ' + reason : '') + approvalNote(approver));
    }
    for (var key in f) task[key] = f[key];
    task.updated_at = now;
    db.touch('tasks');
    return task;
  }

  function saveTask(db, me, d, env, now) {
    var f = taskFields(d), r = role(me);
    validateTask(db, f, d.id ? s(d.id) : '');
    if (!d.id) {
      if (canPlan(me)) return { task: applyNewTask(db, me, f, env, now, null) };
      if (r === 'executor' && f.assignee !== me.id && !f.subcontractor_id) fail('You can raise tasks only for yourself or for your sub-contractor');
      if (f.priority === 'Emergency') {
        if (r === 'executor' && f.assignee !== me.id) fail('Raise emergencies for yourself; the Manager will re-plan');
        return { task: applyNewTask(db, me, f, env, now, null) };
      }
      var ar = (r === 'planner' && !f.subcontractor_id) ? 'owner' : 'manager';
      return { request: createRequest(db, me, 'task_new', '', f.project_id, ar, { fields: f }, f.title, '', env, now) };
    }
    var task = db.find('tasks', s(d.id));
    if (!task) fail('Task not found');
    var reason = s(d.reason);
    if (canPlan(me)) return { task: applyEditTask(db, me, task, f, reason, env, now, null) };
    if (r !== 'planner') fail('Your role is execution only. Ask the Planner or Manager to change the plan.');
    var changes = diffTask(task, f);
    if (!changes.length) fail('No changes to submit');
    var needs = needsReason(task, changes);
    if (needs.length && !reason) fail('Please enter a reason for revising: ' + needs.map(function (k) { return TRACKED[k]; }).join(', '));
    if (db.all('requests').some(function (q) { return q.task_id === task.id && q.status === 'pending' && q.requested_by === me.id; }))
      fail('You already have a change waiting for approval on this task');
    var ar2 = (task.subcontractor_id || f.subcontractor_id) ? 'manager' : 'owner';
    return { request: createRequest(db, me, 'task_edit', task.id, task.project_id, ar2, {
      fields: f, changes: changes.map(function (k) { return { field: k, label: TRACKED[k] || 'Description', old: s(task[k]), new: f[k] }; })
    }, task.code + ' ' + task.title, reason, env, now) };
  }

  function deleteTask(db, me, d) {
    if (!isTop(me)) fail('Only the Owner can delete tasks');
    var id = s(d.id);
    if (!db.find('tasks', id)) fail('Task not found');
    db.all('tasks').forEach(function (t) { if (t.depends_on === id) t.depends_on = ''; });
    db.remove('tasks', function (t) { return t.id === id; });
    db.remove('updates', function (u) { return u.task_id === id; });
    db.remove('revisions', function (r) { return r.task_id === id; });
  }

  function taskAction(db, me, d, env, now) {
    var task = db.find('tasks', s(d.id));
    if (!task) fail('Task not found');
    if (!canActTask(db, me, task)) fail('Only the responsible officer, the sub-contractor supervisor or a Manager can update this task');
    var op = s(d.op), note = s(d.note), from = task.status, to = from;
    var need = function (cond, msg) { if (!cond) fail(msg); };
    var planOnly = function () { if (!canPlan(me)) fail('Only the Owner or Manager can do this'); };
    switch (op) {
      case 'ack':
        need(!task.acknowledged_at, 'Already acknowledged');
        task.acknowledged_at = now; break;
      case 'start':
        need(from === 'Not Started' || from === 'On Hold', 'Task cannot be started from "' + from + '"');
        to = 'In Progress'; if (!task.started_at) task.started_at = now; if (!task.acknowledged_at) task.acknowledged_at = now; break;
      case 'hold':
        need(from === 'In Progress' || from === 'Not Started', 'Only active tasks can be put on hold');
        need(note, 'Please give the reason for hold'); to = 'On Hold'; break;
      case 'complete':
        need(OPEN.indexOf(from) >= 0, 'Task is not open');
        need(note, 'Please describe the resolution / work done');
        to = 'Completed'; task.completed_at = now; task.progress = 100; task.resolution = note;
        if (!task.started_at) task.started_at = now; if (!task.acknowledged_at) task.acknowledged_at = now; break;
      case 'verify':
        planOnly(); need(from === 'Completed', 'Only completed tasks can be verified');
        to = 'Verified'; task.verified_at = now; task.verified_by = me.id; break;
      case 'reopen':
        planOnly(); need(['Completed', 'Verified', 'Cancelled'].indexOf(from) >= 0, 'Task is already open');
        need(note, 'Please give the reason for reopening');
        to = 'In Progress'; task.completed_at = ''; task.verified_at = ''; task.verified_by = ''; break;
      case 'cancel':
        planOnly(); need(OPEN.indexOf(from) >= 0, 'Only open tasks can be cancelled');
        need(note, 'Please give the reason for cancelling'); to = 'Cancelled'; break;
      default: fail('Unknown task action');
    }
    task.status = to; task.updated_at = now;
    db.touch('tasks');
    logUpdate(db, env, now, me, task, op, from, to, note);
  }

  function addUpdate(db, me, d, env, now) {
    var task = db.find('tasks', s(d.id));
    if (!task) fail('Task not found');
    if (!canActTask(db, me, task)) fail('Only the responsible officer or a Manager can update this task');
    var note = s(d.note);
    if (!note) fail('Please write the update');
    if (d.progress !== '' && d.progress != null) task.progress = Math.max(0, Math.min(100, Math.round(num(d.progress))));
    if (!task.acknowledged_at && task.assignee === me.id) task.acknowledged_at = now;
    task.updated_at = now;
    db.touch('tasks');
    logUpdate(db, env, now, me, task, 'update', '', '', note);
  }

  function history(db, me, d) {
    var id = s(d.id), t = db.find('tasks', id);
    if (!t || !canSeeTask(db, me, t)) fail('Task not found');
    return {
      updates: db.all('updates').filter(function (u) { return u.task_id === id; }),
      revisions: db.all('revisions').filter(function (r) { return r.task_id === id; })
    };
  }

  /* ---------- sequence ---------- */
  function sortedCodes(tasks) { return tasks.slice().sort(function (a, b) { return num(a.seq) - num(b.seq); }).map(function (t) { return t.code; }); }
  function reorder(db, me, d, env, now) {
    var pid = s(d.project_id), order = d.order || [], reason = s(d.reason);
    if (!reason) fail('Please give the reason for revising the sequence');
    var tasks = db.all('tasks').filter(function (t) { return t.project_id === pid; });
    var byId = {}; tasks.forEach(function (t) { byId[t.id] = t; });
    var changed = order.some(function (id, i) { return byId[id] && num(byId[id].seq) !== i + 1; });
    if (!changed) fail('Sequence is unchanged');
    if (canPlan(me)) { applyReorder(db, me, pid, order, reason, env, now, null); return {}; }
    if (role(me) !== 'planner') fail('Only planners can change the sequence');
    var newCodes = order.filter(function (id) { return byId[id]; }).map(function (id) { return byId[id].code; });
    return { request: createRequest(db, me, 'reorder', '', pid, 'owner',
      { project_id: pid, order: order, old_order: sortedCodes(tasks).join(' > '), new_order: newCodes.join(' > ') },
      'Sequence change', reason, env, now) };
  }
  function applyReorder(db, actor, pid, order, reason, env, now, approver) {
    var tasks = db.all('tasks').filter(function (t) { return t.project_id === pid; });
    var byId = {}; tasks.forEach(function (t) { byId[t.id] = t; });
    var oldOrder = sortedCodes(tasks);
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
      old_value: oldOrder.join(' > '), new_value: sortedCodes(tasks).join(' > '), reason: reason, rev_no: revNo, approved_by: approver ? approver.id : '' });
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
        salt: salt, hash: hashPassword(pw, salt), fails: 0, locked_until: '', created_at: now });
      return;
    }
    if (!u) fail('User not found');
    var active = bool(d.active);
    if (u.id === me.id && (!active || r !== 'owner')) fail('You cannot deactivate or demote yourself');
    u.login = login; u.name = name; u.role = r; u.title = s(d.title); u.phone = s(d.phone); u.email = email; u.active = active ? 'true' : 'false';
    if (pw) { u.salt = env.uid(); u.hash = hashPassword(pw, u.salt); u.fails = 0; u.locked_until = ''; db.remove('sessions', function (x) { return x.user_id === u.id; }); }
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
  function canSeeReading(me, x) { return !isVisitor(me) && (canPlan(me) || x.user_id === me.id); }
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
      if (!canSeeReading(me, x)) return;
      parseImages(x.images).forEach(function (im) { ok[im.f] = 1; ok[im.t] = 1; });
    });
    var out = {};
    want.forEach(function (id) { if (ok[id]) { try { out[id] = env.files.load(id); } catch (e) { out[id] = ''; } } });
    return out;
  }

  /* ---------- printable summary data ---------- */
  function summary(db, me, d) {
    if (!isTop(me)) fail('Only the Owner can print summaries');
    var from = s(d.from), to = s(d.to);
    var inR = function (iso) { return iso && iso >= from && iso <= to; };
    return {
      updates: db.all('updates').filter(function (u) { return inR(u.at); }),
      readings: db.all('readings').filter(function (x) { return inR(x.at); }),
      revisions: db.all('revisions').filter(function (r) { return inR(r.at); }),
      requests: db.all('requests').filter(function (q) { return inR(q.created_at) || inR(q.decided_at); }).map(function (q) {
        var c = {}; TABLES.requests.forEach(function (k) { c[k] = q[k] == null ? '' : q[k]; }); c.payload = parseJson(q.payload); return c;
      })
    };
  }

  return { TABLES: TABLES, ROLES: ROLES, STATUSES: STATUSES, OPEN: OPEN, PRIORITIES: PRIORITIES, CATEGORIES: CATEGORIES,
    handle: handle, setup: setup, resetPasswords: resetPasswords, sha256: sha256, hashPassword: hashPassword };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = Core;
