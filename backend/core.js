/*
 * Royal Infra Projects - Task Planning & Monitoring
 * Core business logic. Runs unchanged in two places:
 *   1. Google Apps Script backend (data stored in Google Sheets)
 *   2. Browser demo mode (data stored in localStorage) when no API_URL is configured
 * Contains NO passwords or secrets.
 */
var Core = (function () {
  var TABLES = {
    users: ['id', 'name', 'role', 'title', 'phone', 'active', 'salt', 'hash', 'created_at'],
    sessions: ['token', 'user_id', 'created_at', 'expires_at'],
    projects: ['id', 'name', 'location', 'active', 'created_at'],
    tasks: ['id', 'code', 'project_id', 'title', 'description', 'category', 'priority', 'assignee', 'seq',
      'depends_on', 'planned_start', 'due_at', 'status', 'progress', 'created_by', 'created_at', 'assigned_at',
      'acknowledged_at', 'started_at', 'completed_at', 'verified_at', 'verified_by', 'resolution', 'revision', 'updated_at'],
    updates: ['id', 'task_id', 'user_id', 'at', 'kind', 'from_status', 'to_status', 'progress', 'note'],
    revisions: ['id', 'task_id', 'project_id', 'user_id', 'at', 'field', 'old_value', 'new_value', 'reason', 'rev_no'],
    reports: ['id', 'user_id', 'date', 'project_id', 'work_done', 'manpower', 'materials', 'issues', 'next_plan',
      'weather', 'created_at', 'updated_at']
  };
  var STATUSES = ['Not Started', 'In Progress', 'On Hold', 'Completed', 'Verified', 'Cancelled'];
  var OPEN = ['Not Started', 'In Progress', 'On Hold'];
  var PRIORITIES = ['Low', 'Normal', 'High', 'Emergency'];
  var CATEGORIES = ['Site Work', 'Civil', 'Electrical', 'Plumbing', 'Material / Procurement', 'Machinery',
    'Safety', 'Quality', 'Labour', 'Billing / Accounts', 'Approvals / Liaison', 'Client', 'Other'];
  var SESSION_DAYS = 7;
  var HASH_ROUNDS = 1500;

  /* ---------- helpers ---------- */
  function fail(msg) { throw new Error(msg); }
  function s(v) { return v == null ? '' : String(v).trim(); }
  function num(v) { var n = Number(v); return isFinite(n) ? n : 0; }
  function bool(v) { return v === true || v === 'true' || v === 'TRUE' || v === 1 || v === '1'; }
  function pad(n, w) { n = String(n); while (n.length < w) n = '0' + n; return n; }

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

  function publicUser(u) {
    return { id: u.id, name: u.name, role: u.role, title: u.title, phone: u.phone, active: bool(u.active) };
  }
  function isOwner(u) { return u.role === 'owner'; }
  function nowIso(env) { return (env.now ? env.now() : new Date()).toISOString(); }

  /* ---------- setup / seeding ---------- */
  function setup(store, seedUsers, env) {
    env = env || {};
    var db = makeDb(store);
    var msgs = [];
    var now = nowIso(env);
    (seedUsers || []).forEach(function (su) {
      if (db.find('users', su.id)) { msgs.push('User exists: ' + su.id); return; }
      var salt = env.uid();
      db.insert('users', { id: su.id, name: su.name, role: su.role, title: su.title || '', phone: su.phone || '',
        active: 'true', salt: salt, hash: hashPassword(su.password, salt), created_at: now });
      msgs.push('Created user: ' + su.id);
    });
    if (!db.all('projects').length) {
      db.insert('projects', { id: env.uid(), name: 'Head Office / General', location: '', active: 'true', created_at: now });
      msgs.push('Created default site "Head Office / General"');
    }
    Object.keys(TABLES).forEach(function (t) { db.all(t); db.touch(t); });
    db.commit();
    return msgs;
  }

  /* ---------- state returned to the client ---------- */
  function state(db, me) {
    var owner = isOwner(me);
    var tasks = db.all('tasks').map(function (t) {
      var c = {}; TABLES.tasks.forEach(function (k) { c[k] = t[k] == null ? '' : t[k]; });
      c.seq = num(c.seq); c.progress = num(c.progress); c.revision = num(c.revision);
      return c;
    });
    var updates = db.all('updates').slice().sort(function (a, b) { return a.at < b.at ? 1 : -1; }).slice(0, 40);
    var seqRevs = db.all('revisions').filter(function (r) { return !r.task_id; });
    var reports = db.all('reports').filter(function (r) { return owner || r.user_id === me.id; });
    return {
      me: publicUser(me),
      users: db.all('users').map(publicUser),
      projects: db.all('projects').map(function (p) { return { id: p.id, name: p.name, location: p.location, active: bool(p.active) }; }),
      tasks: tasks, recent: updates, seqRevisions: seqRevs, reports: reports,
      serverTime: new Date().toISOString()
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

    if (action === 'login') {
      var uid = s(data.userid).toLowerCase();
      var u = db.find('users', uid);
      if (!u || !bool(u.active) || hashPassword(String(data.password || ''), u.salt) !== u.hash) fail('Invalid user ID or password');
      db.remove('sessions', function (x) { return x.expires_at < now; });
      var token = env.uid() + env.uid();
      var exp = new Date(Date.parse(now) + SESSION_DAYS * 864e5).toISOString();
      db.insert('sessions', { token: token, user_id: u.id, created_at: now, expires_at: exp });
      return { ok: true, token: token, state: state(db, u) };
    }

    var sess = req.token ? db.find('sessions', req.token, 'token') : null;
    if (!sess || sess.expires_at < now) fail('SESSION_EXPIRED');
    var me = db.find('users', sess.user_id);
    if (!me || !bool(me.active)) fail('SESSION_EXPIRED');

    var result = {};
    switch (action) {
      case 'state': break;
      case 'logout': db.remove('sessions', function (x) { return x.token === req.token; }); return { ok: true };
      case 'changePassword': changePassword(db, me, data); break;
      case 'saveTask': result.task = saveTask(db, me, data, env, now); break;
      case 'deleteTask': deleteTask(db, me, data); break;
      case 'taskAction': taskAction(db, me, data, env, now); break;
      case 'addUpdate': addUpdate(db, me, data, env, now); break;
      case 'history': return { ok: true, history: history(db, data) };
      case 'reorder': reorder(db, me, data, env, now); break;
      case 'saveReport': saveReport(db, me, data, env, now); break;
      case 'deleteReport': deleteReport(db, me, data); break;
      case 'saveProject': saveProject(db, me, data, env, now); break;
      case 'saveUser': saveUser(db, me, data, env, now); break;
      default: fail('Unknown action: ' + action);
    }
    result.ok = true;
    result.state = state(db, me);
    return result;
  }

  function requireOwner(me) { if (!isOwner(me)) fail('Only Owners / Planners can do this'); }

  function changePassword(db, me, d) {
    if (hashPassword(String(d.old || ''), me.salt) !== me.hash) fail('Current password is incorrect');
    if (String(d.password || '').length < 6) fail('New password must be at least 6 characters');
    me.salt = String(Math.random()).slice(2) + Date.now();
    me.hash = hashPassword(String(d.password), me.salt);
    db.touch('users');
  }

  function logUpdate(db, env, now, me, task, kind, from, to, note) {
    db.insert('updates', { id: env.uid(), task_id: task.id, user_id: me.id, at: now, kind: kind,
      from_status: from || '', to_status: to || '', progress: num(task.progress), note: note || '' });
  }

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

  var TRACKED = { title: 'Title', project_id: 'Site', assignee: 'Responsible officer', priority: 'Priority',
    planned_start: 'Planned start', due_at: 'Target date', depends_on: 'Depends on', category: 'Category' };
  var NEED_REASON = ['assignee', 'planned_start', 'due_at', 'priority'];

  function saveTask(db, me, d, env, now) {
    var owner = isOwner(me);
    var f = {
      title: s(d.title), description: s(d.description), project_id: s(d.project_id), category: s(d.category) || 'Other',
      priority: s(d.priority) || 'Normal', assignee: s(d.assignee), depends_on: s(d.depends_on),
      planned_start: s(d.planned_start), due_at: s(d.due_at)
    };
    if (!f.title) fail('Task title is required');
    if (!db.find('projects', f.project_id)) fail('Select a valid site / project');
    if (PRIORITIES.indexOf(f.priority) < 0) fail('Invalid priority');
    var who = db.find('users', f.assignee);
    if (!who || !bool(who.active)) fail('Select an active responsible officer');
    if (!owner && f.assignee !== me.id) fail('Officers can only raise tasks for themselves. An Owner can reassign later.');
    if (f.depends_on && !db.find('tasks', f.depends_on)) fail('Dependency task not found');

    if (!d.id) {
      var tasks = db.all('tasks');
      var maxCode = 0, maxSeq = 0;
      tasks.forEach(function (t) {
        var n = parseInt(String(t.code).replace(/\D/g, ''), 10); if (n > maxCode) maxCode = n;
        if (t.project_id === f.project_id && num(t.seq) > maxSeq) maxSeq = num(t.seq);
      });
      var t = {
        id: env.uid(), code: 'T-' + pad(maxCode + 1, 4), seq: maxSeq + 1, status: 'Not Started', progress: 0,
        created_by: me.id, created_at: now, assigned_at: now, acknowledged_at: f.assignee === me.id ? now : '',
        started_at: '', completed_at: '', verified_at: '', verified_by: '', resolution: '', revision: 0, updated_at: now
      };
      for (var k in f) t[k] = f[k];
      db.insert('tasks', t);
      logUpdate(db, env, now, me, t, 'created', '', 'Not Started',
        (f.priority === 'Emergency' ? 'EMERGENCY raised. ' : '') + (f.description || ''));
      return t;
    }

    var task = db.find('tasks', d.id);
    if (!task) fail('Task not found');
    if (!owner) fail('Only Owners / Planners can edit task details. Use "Add Update" to report progress.');
    if (f.depends_on === task.id || (f.depends_on && dependsCycle(db, task.id, f.depends_on))) fail('That dependency would create a loop in the sequence');
    var reason = s(d.reason), changes = [];
    Object.keys(TRACKED).forEach(function (k) { if (s(task[k]) !== f[k]) changes.push(k); });
    var needs = changes.filter(function (k) { return NEED_REASON.indexOf(k) >= 0 && s(task[k]); });
    if (needs.length && !reason) fail('Please enter a reason for revising: ' + needs.map(function (k) { return TRACKED[k]; }).join(', '));
    if (changes.length) {
      var rev = num(task.revision) + 1;
      changes.forEach(function (k) {
        db.insert('revisions', { id: env.uid(), task_id: task.id, project_id: f.project_id, user_id: me.id, at: now,
          field: TRACKED[k], old_value: s(task[k]), new_value: f[k], reason: reason, rev_no: rev });
      });
      task.revision = rev;
      if (changes.indexOf('assignee') >= 0) { task.assigned_at = now; task.acknowledged_at = f.assignee === me.id ? now : ''; }
      if (changes.indexOf('project_id') >= 0) {
        var mx = 0; db.all('tasks').forEach(function (t) { if (t.project_id === f.project_id && num(t.seq) > mx) mx = num(t.seq); });
        task.seq = mx + 1;
      }
      logUpdate(db, env, now, me, task, 'revised', '', '', 'Revision R' + rev + ': ' +
        changes.map(function (k) { return TRACKED[k]; }).join(', ') + (reason ? ' - ' + reason : ''));
    }
    for (var key in f) task[key] = f[key];
    task.updated_at = now;
    db.touch('tasks');
    return task;
  }

  function deleteTask(db, me, d) {
    requireOwner(me);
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
    var owner = isOwner(me), mine = task.assignee === me.id;
    if (!owner && !mine) fail('Only the responsible officer or an Owner can update this task');
    var op = s(d.op), note = s(d.note), from = task.status, to = from;
    var need = function (cond, msg) { if (!cond) fail(msg); };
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
        requireOwner(me); need(from === 'Completed', 'Only completed tasks can be verified');
        to = 'Verified'; task.verified_at = now; task.verified_by = me.id; break;
      case 'reopen':
        requireOwner(me); need(['Completed', 'Verified', 'Cancelled'].indexOf(from) >= 0, 'Task is already open');
        need(note, 'Please give the reason for reopening');
        to = 'In Progress'; task.completed_at = ''; task.verified_at = ''; task.verified_by = ''; break;
      case 'cancel':
        requireOwner(me); need(OPEN.indexOf(from) >= 0, 'Only open tasks can be cancelled');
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
    if (!isOwner(me) && task.assignee !== me.id) fail('Only the responsible officer or an Owner can update this task');
    var note = s(d.note);
    if (!note) fail('Please write the update');
    if (d.progress !== '' && d.progress != null) {
      var p = Math.max(0, Math.min(100, Math.round(num(d.progress))));
      task.progress = p;
    }
    if (!task.acknowledged_at && task.assignee === me.id) task.acknowledged_at = now;
    task.updated_at = now;
    db.touch('tasks');
    logUpdate(db, env, now, me, task, 'update', '', '', note);
  }

  function history(db, d) {
    var id = s(d.id);
    return {
      updates: db.all('updates').filter(function (u) { return u.task_id === id; }),
      revisions: db.all('revisions').filter(function (r) { return r.task_id === id; })
    };
  }

  function reorder(db, me, d, env, now) {
    requireOwner(me);
    var pid = s(d.project_id), order = d.order || [], reason = s(d.reason);
    if (!reason) fail('Please give the reason for revising the sequence');
    var tasks = db.all('tasks').filter(function (t) { return t.project_id === pid; });
    var byId = {}; tasks.forEach(function (t) { byId[t.id] = t; });
    var oldOrder = tasks.slice().sort(function (a, b) { return num(a.seq) - num(b.seq); }).map(function (t) { return t.code; });
    var revNo = db.all('revisions').filter(function (r) { return !r.task_id && r.project_id === pid; }).length + 1;
    var moved = 0;
    order.forEach(function (id, i) {
      var t = byId[id]; if (!t) return;
      if (num(t.seq) !== i + 1) {
        db.insert('revisions', { id: env.uid(), task_id: t.id, project_id: pid, user_id: me.id, at: now,
          field: 'Sequence', old_value: String(t.seq), new_value: String(i + 1), reason: reason, rev_no: num(t.revision) + 1 });
        t.revision = num(t.revision) + 1; t.seq = i + 1; t.updated_at = now; moved++;
      }
    });
    if (!moved) fail('Sequence is unchanged');
    var newOrder = tasks.slice().sort(function (a, b) { return num(a.seq) - num(b.seq); }).map(function (t) { return t.code; });
    db.insert('revisions', { id: env.uid(), task_id: '', project_id: pid, user_id: me.id, at: now, field: 'Sequence',
      old_value: oldOrder.join(' > '), new_value: newOrder.join(' > '), reason: reason, rev_no: revNo });
    db.touch('tasks');
  }

  function saveReport(db, me, d, env, now) {
    var f = { date: s(d.date), project_id: s(d.project_id), work_done: s(d.work_done), manpower: s(d.manpower),
      materials: s(d.materials), issues: s(d.issues), next_plan: s(d.next_plan), weather: s(d.weather) };
    if (!/^\d{4}-\d{2}-\d{2}$/.test(f.date)) fail('Report date is required');
    if (!db.find('projects', f.project_id)) fail('Select a valid site / project');
    if (!f.work_done) fail('Please describe the work done');
    if (d.id) {
      var r = db.find('reports', d.id);
      if (!r) fail('Report not found');
      if (r.user_id !== me.id && !isOwner(me)) fail('You can only edit your own reports');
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
    if (r.user_id !== me.id && !isOwner(me)) fail('You can only delete your own reports');
    db.remove('reports', function (x) { return x.id === r.id; });
  }

  function saveProject(db, me, d, env, now) {
    requireOwner(me);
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
    requireOwner(me);
    var id = s(d.id).toLowerCase(), name = s(d.name), role = s(d.role), pw = String(d.password || '');
    if (!/^[a-z0-9._-]{2,20}$/.test(id)) fail('User ID must be 2-20 letters/numbers');
    if (!name) fail('Name is required');
    if (role !== 'owner' && role !== 'officer') fail('Invalid role');
    if (pw && pw.length < 6) fail('Password must be at least 6 characters');
    var u = db.find('users', id);
    if (d.isNew) {
      if (u) fail('User ID already exists');
      if (!pw) fail('Password is required for a new user');
      var salt = env.uid();
      db.insert('users', { id: id, name: name, role: role, title: s(d.title), phone: s(d.phone), active: 'true',
        salt: salt, hash: hashPassword(pw, salt), created_at: now });
      return;
    }
    if (!u) fail('User not found');
    var active = bool(d.active);
    if (u.id === me.id && (!active || role !== 'owner')) fail('You cannot deactivate or demote yourself');
    u.name = name; u.role = role; u.title = s(d.title); u.phone = s(d.phone); u.active = active ? 'true' : 'false';
    if (pw) { u.salt = env.uid(); u.hash = hashPassword(pw, u.salt); db.remove('sessions', function (x) { return x.user_id === u.id; }); }
    db.touch('users');
  }

  return { TABLES: TABLES, STATUSES: STATUSES, OPEN: OPEN, PRIORITIES: PRIORITIES, CATEGORIES: CATEGORIES,
    handle: handle, setup: setup, sha256: sha256, hashPassword: hashPassword };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = Core;
