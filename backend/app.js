/* Royal Infra Projects - Task Planning & Monitoring (front end) */
(function () {
  'use strict';
  var API_URL = ((window.RIP_CONFIG || {}).API_URL || '').trim();
  var DEMO = !API_URL;
  var TOKEN_KEY = DEMO ? 'rip_demo_token' : 'rip_token';
  var token = lsGet(TOKEN_KEY);
  var S = null;                 // server state
  var busy = 0;
  var $app = document.getElementById('app');
  var ui = {
    tasks: { q: '', project: '', who: '', status: 'open', priority: '', overdue: false },
    seq: { project: '', order: null, reason: '' },
    reports: { who: '', project: '', from: '', to: '' },
    perf: { range: 'month' }
  };

  /* ================= utilities ================= */
  function lsGet(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function lsSet(k, v) { try { if (v == null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch (e) { } }
  function esc(v) { return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function $(sel, root) { return (root || document).querySelector(sel); }
  function $$(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }
  function now() { return Date.now(); }
  function ms(iso) { return iso ? Date.parse(iso) : NaN; }
  var dtf = new Intl.DateTimeFormat('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  var df = new Intl.DateTimeFormat('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
  function fmtDT(iso) { return iso && !isNaN(ms(iso)) ? dtf.format(new Date(iso)) : '—'; }
  function fmtD(iso) { return iso ? df.format(new Date(iso.length === 10 ? iso + 'T00:00:00' : iso)) : '—'; }
  function dur(msv) {
    if (msv == null || isNaN(msv)) return '—';
    var m = Math.max(0, Math.round(msv / 60000));
    if (m < 60) return m + 'm';
    var h = Math.floor(m / 60); if (h < 24) return h + 'h ' + (m % 60) + 'm';
    var d = Math.floor(h / 24); return d + 'd ' + (h % 24) + 'h';
  }
  function rel(iso) {
    if (!iso) return '';
    var diff = ms(iso) - now(), a = Math.abs(diff);
    var t = a < 3600e3 ? Math.round(a / 60e3) + 'm' : a < 86400e3 ? Math.round(a / 3600e3) + 'h' : Math.round(a / 86400e3) + 'd';
    return diff < 0 ? t + ' ago' : 'in ' + t;
  }
  function toLocalInput(iso) {
    if (!iso) return '';
    var d = new Date(iso); if (isNaN(d)) return '';
    var p = function (n) { return (n < 10 ? '0' : '') + n; };
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + 'T' + p(d.getHours()) + ':' + p(d.getMinutes());
  }
  function fromLocalInput(v) { if (!v) return ''; var d = new Date(v); return isNaN(d) ? '' : d.toISOString(); }
  function todayStr(offsetDays) {
    var d = new Date(); d.setDate(d.getDate() + (offsetDays || 0));
    var p = function (n) { return (n < 10 ? '0' : '') + n; };
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
  }
  function toast(msg, bad) {
    var t = document.getElementById('toast');
    t.textContent = msg; t.className = 'toast show' + (bad ? ' bad' : '');
    clearTimeout(toast._t); toast._t = setTimeout(function () { t.className = 'toast'; }, 3200);
  }
  function setBusy(d) {
    busy += d;
    var el = document.querySelector('.loading-bar');
    if (busy > 0 && !el) { el = document.createElement('div'); el.className = 'loading-bar'; document.body.appendChild(el); }
    if (busy <= 0 && el) el.remove();
  }

  /* ================= data helpers ================= */
  function me() { return S.me; }
  function isOwner() { return S && S.me.role === 'owner'; }
  function user(id) { for (var i = 0; i < S.users.length; i++) if (S.users[i].id === id) return S.users[i]; return null; }
  function uname(id) { var u = user(id); return u ? u.name : (id || '—'); }
  function project(id) { for (var i = 0; i < S.projects.length; i++) if (S.projects[i].id === id) return S.projects[i]; return null; }
  function pname(id) { var p = project(id); return p ? p.name : '—'; }
  function task(id) { for (var i = 0; i < S.tasks.length; i++) if (S.tasks[i].id === id) return S.tasks[i]; return null; }
  function isOpen(t) { return Core.OPEN.indexOf(t.status) >= 0; }
  function isDone(t) { return t.status === 'Completed' || t.status === 'Verified'; }
  function isOverdue(t) { return isOpen(t) && t.due_at && ms(t.due_at) < now(); }
  function activeUsers() { return S.users.filter(function (u) { return u.active; }); }
  function activeProjects() { return S.projects.filter(function (p) { return p.active; }); }
  function canAct(t) { return isOwner() || t.assignee === me().id; }
  function responseMs(t) { var a = ms(t.acknowledged_at || t.started_at); return isNaN(a) ? null : a - ms(t.assigned_at || t.created_at); }
  function resolutionMs(t) { var c = ms(t.completed_at); return isNaN(c) ? null : c - ms(t.assigned_at || t.created_at); }
  function onTime(t) { return isDone(t) && (!t.due_at || ms(t.completed_at) <= ms(t.due_at)); }
  function statusBadge(st) {
    var c = { 'Not Started': 'ns', 'In Progress': 'ip', 'On Hold': 'oh', 'Completed': 'co', 'Verified': 've', 'Cancelled': 'ca' }[st] || 'ns';
    return '<span class="b b-' + c + '">' + esc(st) + '</span>';
  }
  function prBadge(p) { return '<span class="b b-pr-' + esc(p) + '">' + esc(p === 'Emergency' ? '⚠ Emergency' : p) + '</span>'; }
  function sortTasks(list) {
    var pr = { Emergency: 0, High: 1, Normal: 2, Low: 3 };
    return list.slice().sort(function (a, b) {
      var ao = isOpen(a) ? 0 : 1, bo = isOpen(b) ? 0 : 1; if (ao !== bo) return ao - bo;
      var ae = a.priority === 'Emergency' && isOpen(a) ? 0 : 1, be = b.priority === 'Emergency' && isOpen(b) ? 0 : 1; if (ae !== be) return ae - be;
      var ad = isOverdue(a) ? 0 : 1, bd = isOverdue(b) ? 0 : 1; if (ad !== bd) return ad - bd;
      var ax = ms(a.due_at) || 9e15, bx = ms(b.due_at) || 9e15; if (ax !== bx) return ax - bx;
      return (pr[a.priority] - pr[b.priority]) || (a.seq - b.seq);
    });
  }

  /* ================= API ================= */
  function demoEnv() {
    return {
      store: {
        load: function (t) { try { return JSON.parse(lsGet('rip_demo_' + t) || '[]'); } catch (e) { return []; } },
        save: function (t, rows) { lsSet('rip_demo_' + t, JSON.stringify(rows)); }
      },
      uid: function () { return (crypto.randomUUID ? crypto.randomUUID() : String(Math.random()).slice(2) + Date.now()).replace(/-/g, ''); }
    };
  }
  function demoSeed() {
    if (lsGet('rip_demo_users')) return;
    var env = demoEnv();
    Core.setup(env.store, [
      { id: 'ap', name: 'Avadh R Patel', role: 'owner', title: 'Owner & Planner', password: 'demo' },
      { id: 'hp', name: 'Harshal D Patel', role: 'owner', title: 'Owner & Planner', password: 'demo' },
      { id: 'ss', name: 'Sahil Sudani', role: 'officer', title: 'Responsible Officer 1', password: 'demo' },
      { id: 'mp', name: 'Montu', role: 'officer', title: 'Responsible Officer 2', password: 'demo' }
    ], env);
    var call = function (a, d, tk) { return Core.handle({ action: a, data: d, token: tk }, env); };
    var A = call('login', { userid: 'ap', password: 'demo' });
    call('saveProject', { name: 'Sample Site - Residential Block A', location: 'Sample location' }, A.token);
    var st = call('state', {}, A.token).state, pid = st.projects[1].id, gid = st.projects[0].id;
    var H = 3600e3, n = now(), iso = function (o) { return new Date(n + o).toISOString(); };
    var mk = function (d) { return call('saveTask', d, A.token).task; };
    var t1 = mk({ title: 'Site survey & layout marking', project_id: pid, category: 'Site Work', priority: 'High', assignee: 'ss', due_at: iso(-30 * H), description: 'Total station survey and layout as per drawing R2.' });
    var t2 = mk({ title: 'Excavation for footings', project_id: pid, category: 'Civil', priority: 'Normal', assignee: 'ss', depends_on: t1.id, due_at: iso(48 * H) });
    mk({ title: 'PCC below footings', project_id: pid, category: 'Civil', priority: 'Normal', assignee: 'mp', depends_on: t2.id, due_at: iso(96 * H) });
    var t4 = mk({ title: 'Cement & steel procurement for foundation', project_id: pid, category: 'Material / Procurement', priority: 'High', assignee: 'mp', due_at: iso(-5 * H) });
    mk({ title: 'Dewatering pump breakdown at pit 3', project_id: pid, category: 'Machinery', priority: 'Emergency', assignee: 'mp', due_at: iso(4 * H), description: 'Pump stopped; water level rising in pit 3.' });
    mk({ title: 'Labour licence renewal', project_id: gid, category: 'Approvals / Liaison', priority: 'Low', assignee: 'ss', due_at: iso(10 * 24 * H) });
    var S1 = call('login', { userid: 'ss', password: 'demo' }), M1 = call('login', { userid: 'mp', password: 'demo' });
    call('taskAction', { id: t1.id, op: 'start' }, S1.token);
    call('taskAction', { id: t1.id, op: 'complete', note: 'Layout completed and checked with client engineer.' }, S1.token);
    call('taskAction', { id: t2.id, op: 'start' }, S1.token);
    call('addUpdate', { id: t2.id, note: '40% footings excavated, JCB on site.', progress: 40 }, S1.token);
    call('taskAction', { id: t4.id, op: 'start' }, M1.token);
    call('saveReport', { date: todayStr(-1), project_id: pid, work_done: 'Layout marking completed. Excavation started for F1-F6.', manpower: '1 JCB, 8 labour', materials: 'Lime 10 bags', issues: '', next_plan: 'Continue excavation F7-F12', weather: 'Clear' }, S1.token);
    ['ss', 'mp'].forEach(function () { });
    lsSet('rip_demo_sessions', '[]');
  }
  function api(action, data, quiet) {
    if (!quiet) setBusy(1);
    var p;
    if (DEMO) {
      p = new Promise(function (res) { setTimeout(function () { res(JSON.parse(JSON.stringify(Core.handle({ action: action, data: data || {}, token: token }, demoEnv())))); }, 120); });
    } else {
      p = fetch(API_URL, { method: 'POST', body: JSON.stringify({ action: action, data: data || {}, token: token }), redirect: 'follow' })
        .then(function (r) { if (!r.ok) throw new Error('Server error ' + r.status); return r.json(); })
        .catch(function (e) { throw new Error(/fetch|network|Server error/i.test(e.message) ? 'Cannot reach the server. Check internet connection.' : e.message); });
    }
    return p.then(function (res) {
      if (!quiet) setBusy(-1);
      if (!res.ok) {
        if (res.error === 'SESSION_EXPIRED') { localLogout(); throw new Error('Your session has expired. Please log in again.'); }
        throw new Error(res.error || 'Unknown error');
      }
      if (res.state) S = res.state;
      return res;
    }, function (e) { if (!quiet) setBusy(-1); throw e; });
  }
  function localLogout() { token = null; lsSet(TOKEN_KEY, null); S = null; closeAllModals(); renderLogin(); }

  /* ================= modal ================= */
  var modals = [];
  function openModal(opts) {
    var ov = document.createElement('div');
    ov.className = 'overlay';
    ov.innerHTML = '<div class="modal ' + (opts.wide ? 'wide' : '') + '" role="dialog" aria-modal="true">' +
      '<div class="modal-head"><h2>' + opts.title + '</h2><button class="modal-close" aria-label="Close">×</button></div>' +
      '<form novalidate><div class="modal-body"><div class="err hidden"></div>' + opts.body + '</div>' +
      (opts.foot !== false ? '<div class="modal-foot">' + (opts.foot || '<button type="button" class="btn" data-close>Cancel</button><button class="btn primary" type="submit">' + (opts.submit || 'Save') + '</button>') + '</div>' : '') +
      '</form></div>';
    document.body.appendChild(ov);
    document.body.style.overflow = 'hidden';
    var m = { el: ov, form: $('form', ov), close: function () { ov.remove(); modals.splice(modals.indexOf(m), 1); if (!modals.length) document.body.style.overflow = ''; if (opts.onClose) opts.onClose(); } };
    modals.push(m);
    $('.modal-close', ov).onclick = m.close;
    $$('[data-close]', ov).forEach(function (b) { b.onclick = m.close; });
    ov.addEventListener('mousedown', function (e) { if (e.target === ov) m.close(); });
    m.error = function (msg) { var e = $('.err', ov); e.textContent = msg; e.classList.toggle('hidden', !msg); if (msg) e.scrollIntoView({ block: 'nearest' }); };
    m.form.onsubmit = function (e) {
      e.preventDefault();
      if (!opts.onSubmit) return;
      var btns = $$('button[type=submit]', ov); btns.forEach(function (b) { b.disabled = true; });
      m.error('');
      Promise.resolve().then(function () { return opts.onSubmit(formData(m.form), m); })
        .then(function (r) { if (r !== false) { m.close(); render(); } })
        .catch(function (err) { m.error(err.message); })
        .then(function () { btns.forEach(function (b) { b.disabled = false; }); });
    };
    if (opts.onOpen) opts.onOpen(m);
    var first = $('input:not([type=hidden]),select,textarea', ov); if (first && !opts.noFocus) setTimeout(function () { first.focus(); }, 30);
    return m;
  }
  function closeAllModals() { while (modals.length) modals[modals.length - 1].close(); }
  function formData(form) {
    var o = {};
    $$('input,select,textarea', form).forEach(function (el) {
      if (!el.name) return;
      if (el.type === 'checkbox') o[el.name] = el.checked;
      else if (el.type === 'datetime-local') o[el.name] = fromLocalInput(el.value);
      else o[el.name] = el.value;
    });
    return o;
  }
  function opts(list, sel, blank) {
    return (blank != null ? '<option value="">' + esc(blank) + '</option>' : '') + list.map(function (x) {
      var v = typeof x === 'object' ? x.v : x, l = typeof x === 'object' ? x.l : x;
      return '<option value="' + esc(v) + '"' + (String(v) === String(sel) ? ' selected' : '') + '>' + esc(l) + '</option>';
    }).join('');
  }
  function promptNote(title, label, required, submitText, cls) {
    return new Promise(function (resolve) {
      var done = false;
      openModal({
        title: esc(title),
        body: '<label class="f"><span class="' + (required ? 'req' : '') + '">' + esc(label) + '</span><textarea name="note" rows="4"></textarea></label>',
        foot: '<button type="button" class="btn" data-close>Cancel</button><button class="btn ' + (cls || 'primary') + '" type="submit">' + esc(submitText || 'Confirm') + '</button>',
        onSubmit: function (d) { if (required && !d.note.trim()) throw new Error(label + ' is required'); done = true; resolve(d.note); },
        onClose: function () { if (!done) resolve(null); }
      });
    });
  }

  /* ================= login ================= */
  function renderLogin(msg) {
    $app.innerHTML =
      '<div class="login-wrap"><div class="login-card">' +
      '<div class="brand"><div class="brand-mark">RIP</div><div><div class="brand-name">Royal Infra Projects</div><div class="brand-sub">Internal · Staff only</div></div></div>' +
      '<h1>Task Monitor</h1><p class="muted" style="margin:0 0 18px">Sign in with your user ID and password.</p>' +
      (DEMO ? '<div class="note-box"><b>Demo mode</b> – backend not connected yet. Use user ID <b>ap</b>, <b>hp</b>, <b>ss</b> or <b>mp</b> with password <b>demo</b>.</div>' : '') +
      '<form id="loginForm"><div class="err ' + (msg ? '' : 'hidden') + '">' + esc(msg || '') + '</div>' +
      '<label class="f"><span>User ID</span><input type="text" name="userid" autocomplete="username" autocapitalize="off" spellcheck="false" required></label>' +
      '<label class="f"><span>Password</span><input type="password" name="password" autocomplete="current-password" required></label>' +
      '<button class="btn primary block" type="submit">Sign in</button></form>' +
      '<p class="small muted" style="margin:18px 0 0;text-align:center"><a href="/">← Back to royalinfraprojects.com</a></p>' +
      '</div></div>';
    var f = $('#loginForm');
    f.userid.focus();
    f.onsubmit = function (e) {
      e.preventDefault();
      var btn = $('button', f); btn.disabled = true; btn.textContent = 'Signing in…';
      api('login', { userid: f.userid.value, password: f.password.value }).then(function (r) {
        token = r.token; lsSet(TOKEN_KEY, token);
        if (!location.hash) location.hash = '#dashboard';
        render();
      }).catch(function (err) { renderLogin(err.message); });
    };
  }

  /* ================= shell ================= */
  var NAV = [
    { id: 'dashboard', label: 'Dashboard', ic: '▦' },
    { id: 'tasks', label: 'Tasks', ic: '☰' },
    { id: 'emergency', label: 'Emergency', ic: '⚠' },
    { id: 'sequence', label: 'Sequence Plan', ic: '⇅' },
    { id: 'reports', label: 'Daily Reports', ic: '✎' },
    { id: 'performance', label: 'Performance', ic: '◔' },
    { id: 'admin', label: 'Admin', ic: '⚙', owner: true }
  ];
  function route() { var h = (location.hash || '#dashboard').slice(1).split('?')[0]; return NAV.some(function (n) { return n.id === h; }) ? h : 'dashboard'; }
  function navHtml(cur) {
    var emg = S.tasks.filter(function (t) { return t.priority === 'Emergency' && isOpen(t); }).length;
    var mine = S.tasks.filter(function (t) { return isOpen(t) && (isOwner() || t.assignee === me().id); });
    var od = mine.filter(isOverdue).length;
    return '<nav class="nav">' + NAV.filter(function (n) { return !n.owner || isOwner(); }).map(function (n) {
      var c = '';
      if (n.id === 'emergency' && emg) c = '<span class="count red">' + emg + '</span>';
      if (n.id === 'tasks') c = '<span class="count' + (od ? ' red' : '') + '">' + (od ? od + ' overdue' : mine.length) + '</span>';
      return '<a href="#' + n.id + '" class="' + (n.id === cur ? 'on' : '') + '"><span class="ic">' + n.ic + '</span>' + n.label + c + '</a>';
    }).join('') + '</nav>';
  }
  function render() {
    if (!S) return;
    var cur = route();
    if (cur === 'admin' && !isOwner()) { location.hash = '#dashboard'; return; }
    var scrollY = window.scrollY;
    var brand = '<div class="brand"><div class="brand-mark">RIP</div><div><div class="brand-name">Royal Infra Projects</div><div class="brand-sub">Task Planning &amp; Monitoring</div></div></div>';
    $app.innerHTML =
      '<div class="shell">' +
      '<aside class="side">' + brand + navHtml(cur) +
      '<div class="side-foot"><div class="who">' + esc(me().name) + '</div><div class="muted small" style="color:#9fb0cc">' + esc(me().title || me().role) + '</div>' +
      '<div class="links"><button data-act="pw">Change password</button><button data-act="logout">Log out</button></div></div></aside>' +
      '<div class="main">' +
      '<header class="topbar"><div class="row" style="flex-wrap:nowrap">' + brand + '<div class="tb-user">' + esc(me().name.split(' ')[0]) +
      '<br><button data-act="pw">Password</button><button data-act="logout">Log out</button></div></div>' + navHtml(cur) + '</header>' +
      (DEMO ? '<div class="demo-banner"><b>Demo mode:</b> data is saved only in this browser. Connect the Google Sheet backend in <code>config.js</code> to go live (see README).</div>' : '') +
      '<div class="content" id="view"></div></div></div>';
    $$('[data-act=logout]').forEach(function (b) { b.onclick = logout; });
    $$('[data-act=pw]').forEach(function (b) { b.onclick = changePassword; });
    var v = $('#view');
    ({ dashboard: viewDashboard, tasks: viewTasks, emergency: viewEmergency, sequence: viewSequence, reports: viewReports, performance: viewPerformance, admin: viewAdmin })[cur](v);
    if (render._last === cur) window.scrollTo(0, scrollY);
    render._last = cur;
  }
  function logout() { api('logout').catch(function () { }).then(localLogout); }
  function changePassword() {
    openModal({
      title: 'Change password',
      body: '<label class="f"><span>Current password</span><input type="password" name="old" autocomplete="current-password"></label>' +
        '<label class="f"><span>New password (min 6 characters)</span><input type="password" name="password" autocomplete="new-password"></label>' +
        '<label class="f"><span>Repeat new password</span><input type="password" name="password2" autocomplete="new-password"></label>',
      submit: 'Change password',
      onSubmit: function (d) {
        if (d.password !== d.password2) throw new Error('New passwords do not match');
        return api('changePassword', d).then(function () { toast('Password changed'); });
      }
    });
  }

  /* ================= dashboard ================= */
  function viewDashboard(v) {
    var owner = isOwner();
    var scope = S.tasks.filter(function (t) { return owner || t.assignee === me().id; });
    var open = scope.filter(isOpen), od = open.filter(isOverdue);
    var emg = open.filter(function (t) { return t.priority === 'Emergency'; });
    var weekAgo = now() - 7 * 864e5;
    var doneWeek = scope.filter(function (t) { return isDone(t) && ms(t.completed_at) >= weekAgo; });
    var res = doneWeek.map(resolutionMs).filter(function (x) { return x != null; });
    var avgRes = res.length ? res.reduce(function (a, b) { return a + b; }, 0) / res.length : null;
    var toVerify = scope.filter(function (t) { return t.status === 'Completed'; });
    var soon = open.filter(function (t) { return t.due_at && !isOverdue(t) && ms(t.due_at) - now() < 3 * 864e5; });
    var hour = new Date().getHours();
    var greet = hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';

    var kp = function (val, label, cls, href) { return '<div class="card kpi ' + (cls || '') + '" data-href="' + href + '"><div class="v">' + val + '</div><div class="l">' + label + '</div></div>'; };
    var h = '<div class="page-head"><div><h2>' + greet + ', ' + esc(me().name.split(' ')[0]) + '</h2><div class="sub">' +
      (owner ? 'Company-wide overview' : 'Your tasks overview') + ' · ' + esc(df.format(new Date())) + '</div></div><div class="spacer"></div>' +
      '<button class="btn" data-new="Emergency" style="color:var(--red)">⚠ Raise Emergency</button><button class="btn primary" data-new="">+ New Task</button></div>';
    h += '<div class="kpis">' +
      kp(open.length, 'Open tasks', '', 'tasks') +
      kp(emg.length, 'Open emergencies', emg.length ? 'red' : '', 'emergency') +
      kp(od.length, 'Overdue', od.length ? 'red' : '', 'tasks?overdue') +
      kp(soon.length, 'Due in 3 days', soon.length ? 'amber' : '', 'tasks') +
      kp(doneWeek.length, 'Completed (7 days)', 'green', 'tasks?done') +
      kp(avgRes == null ? '—' : dur(avgRes), 'Avg resolution (7d)', '', 'performance') + '</div>';

    if (emg.length) {
      h += '<div class="card" style="margin-bottom:16px;border-color:#f3c0c0"><div class="card-head" style="background:var(--red-soft)"><h3 style="color:var(--red)"><span class="pulse"></span>Active emergencies</h3><a href="#emergency" class="small">Open board →</a></div>' +
        emg.map(taskLi).join('') + '</div>';
    }
    h += '<div class="cols">';
    h += '<div class="card"><div class="card-head"><h3>Overdue &amp; due soon</h3><a href="#tasks" class="small">All tasks →</a></div>' +
      (od.concat(soon).length ? sortTasks(od.concat(soon)).slice(0, 8).map(taskLi).join('') : '<div class="empty">Nothing overdue or due in the next 3 days 👍</div>') + '</div>';
    if (owner) {
      h += '<div class="card"><div class="card-head"><h3>Officer workload (open tasks)</h3><a href="#performance" class="small">Performance →</a></div><div class="card-pad">' + workloadHtml() + '</div>' +
        (toVerify.length ? '<div class="card-head" style="border-top:1px solid var(--line)"><h3>Awaiting your verification (' + toVerify.length + ')</h3></div>' + toVerify.slice(0, 5).map(taskLi).join('') : '') + '</div>';
    } else {
      var notStarted = open.filter(function (t) { return t.status === 'Not Started'; });
      h += '<div class="card"><div class="card-head"><h3>Not started yet (' + notStarted.length + ')</h3></div>' +
        (notStarted.length ? sortTasks(notStarted).slice(0, 8).map(taskLi).join('') : '<div class="empty">All your tasks are under way.</div>') + reportReminder() + '</div>';
    }
    h += '</div>';
    h += '<div class="card"><div class="card-head"><h3>Recent activity</h3></div>' + activityHtml(S.recent.filter(function (u) { return owner || (task(u.task_id) || {}).assignee === me().id || u.user_id === me().id; }).slice(0, 12)) + '</div>';
    v.innerHTML = h;
    $$('[data-href]', v).forEach(function (el) { el.onclick = function () { applyHref(el.getAttribute('data-href')); }; });
    bindCommon(v);
  }
  function applyHref(href) {
    var parts = href.split('?');
    if (parts[0] === 'tasks') {
      ui.tasks = { q: '', project: '', who: isOwner() ? '' : me().id, status: parts[1] === 'done' ? 'done' : 'open', priority: '', overdue: parts[1] === 'overdue' };
    }
    location.hash = '#' + parts[0];
  }
  function reportReminder() {
    var has = S.reports.some(function (r) { return r.user_id === me().id && r.date === todayStr(); });
    return '<div class="card-pad" style="border-top:1px solid var(--line)">' + (has ? '<span class="chip ok">✓ Today\'s daily report submitted</span>' :
      '<div class="row"><span class="chip no">Today\'s daily report is pending</span><button class="btn sm gold" data-report-new>Submit now</button></div>') + '</div>';
  }
  function workloadHtml() {
    var users = activeUsers().filter(function (u) { return u.role === 'officer' || S.tasks.some(function (t) { return t.assignee === u.id && isOpen(t); }); });
    var max = 1, rows = users.map(function (u) {
      var open = S.tasks.filter(function (t) { return t.assignee === u.id && isOpen(t); });
      var c = { od: open.filter(isOverdue).length, ip: open.filter(function (t) { return t.status === 'In Progress' && !isOverdue(t); }).length,
        oh: open.filter(function (t) { return t.status === 'On Hold' && !isOverdue(t); }).length, ns: open.filter(function (t) { return t.status === 'Not Started' && !isOverdue(t); }).length };
      max = Math.max(max, open.length);
      return { u: u, c: c, n: open.length };
    });
    if (!rows.length) return '<div class="empty">No officers yet.</div>';
    return rows.map(function (r) {
      var seg = function (n, col, label) { return n ? '<i title="' + label + ': ' + n + '" style="width:' + (n / max * 100) + '%;background:' + col + '"></i>' : ''; };
      return '<div style="margin-bottom:12px"><div class="row" style="margin-bottom:4px"><b>' + esc(r.u.name) + '</b><span class="spacer"></span><span class="small muted">' + r.n + ' open' + (r.c.od ? ' · <span style="color:var(--red)">' + r.c.od + ' overdue</span>' : '') + '</span></div>' +
        '<div class="bar">' + seg(r.c.od, 'var(--red)', 'Overdue') + seg(r.c.ip, 'var(--blue)', 'In progress') + seg(r.c.oh, '#e0a33a', 'On hold') + seg(r.c.ns, '#b8c0cc', 'Not started') + '</div></div>';
    }).join('') + '<div class="row small muted" style="gap:14px"><span><i style="display:inline-block;width:10px;height:10px;border-radius:2px;background:var(--red)"></i> Overdue</span><span><i style="display:inline-block;width:10px;height:10px;border-radius:2px;background:var(--blue)"></i> In progress</span><span><i style="display:inline-block;width:10px;height:10px;border-radius:2px;background:#e0a33a"></i> On hold</span><span><i style="display:inline-block;width:10px;height:10px;border-radius:2px;background:#b8c0cc"></i> Not started</span></div>';
  }
  var KIND = { created: 'created the task', update: 'posted an update', start: 'started work', hold: 'put on hold', complete: 'marked completed', verify: 'verified', reopen: 'reopened', cancel: 'cancelled', ack: 'acknowledged', revised: 'revised the plan' };
  function activityHtml(list) {
    if (!list.length) return '<div class="empty">No activity yet.</div>';
    return list.map(function (u) {
      var t = task(u.task_id);
      return '<div class="li" data-task="' + esc(u.task_id) + '"><div class="grow"><div><b>' + esc(uname(u.user_id)) + '</b> ' + esc(KIND[u.kind] || u.kind) +
        (t ? ' · <span class="code">' + esc(t.code) + '</span> ' + esc(t.title) : '') + '</div>' +
        (u.note ? '<div class="small muted" style="white-space:pre-wrap">' + esc(u.note.length > 160 ? u.note.slice(0, 160) + '…' : u.note) + '</div>' : '') +
        '</div><div class="small muted nowrap" title="' + esc(fmtDT(u.at)) + '">' + rel(u.at) + '</div></div>';
    }).join('');
  }
  function taskLi(t) {
    var od = isOverdue(t);
    return '<div class="li" data-task="' + esc(t.id) + '"><div class="grow"><div><span class="code">' + esc(t.code) + '</span> <b>' + esc(t.title) + '</b></div>' +
      '<div class="small muted">' + esc(pname(t.project_id)) + ' · ' + esc(uname(t.assignee)) + '</div></div>' +
      '<div class="right"><div>' + statusBadge(t.status) + '</div><div class="small ' + (od ? '' : 'muted') + '" style="' + (od ? 'color:var(--red);font-weight:600' : '') + '">' +
      (t.due_at ? (od ? 'Overdue ' + rel(t.due_at).replace(' ago', '') : (isOpen(t) ? 'Due ' + rel(t.due_at) : fmtD(t.completed_at || t.due_at))) : 'No target') + '</div></div></div>';
  }
  function bindCommon(root) {
    $$('[data-task]', root).forEach(function (el) { el.onclick = function (e) { if (e.target.closest('button,a,input,select')) return; openTask(el.getAttribute('data-task')); }; });
    $$('[data-new]', root).forEach(function (b) { b.onclick = function () { taskForm(null, { priority: b.getAttribute('data-new') || 'Normal' }); }; });
    $$('[data-report-new]', root).forEach(function (b) { b.onclick = function () { reportForm(null); }; });
  }

  /* ================= tasks ================= */
  function viewTasks(v) {
    var f = ui.tasks;
    var list = S.tasks.filter(function (t) {
      if (f.project && t.project_id !== f.project) return false;
      if (f.who && t.assignee !== f.who) return false;
      if (f.priority && t.priority !== f.priority) return false;
      if (f.status === 'open' && !isOpen(t)) return false;
      if (f.status === 'done' && !isDone(t)) return false;
      if (f.status && ['open', 'done', 'all'].indexOf(f.status) < 0 && t.status !== f.status) return false;
      if (f.overdue && !isOverdue(t)) return false;
      if (f.q) { var q = f.q.toLowerCase(); if ((t.code + ' ' + t.title + ' ' + t.description + ' ' + t.category).toLowerCase().indexOf(q) < 0) return false; }
      return true;
    });
    list = sortTasks(list);
    var h = '<div class="page-head"><div><h2>Tasks</h2><div class="sub">' + list.length + ' shown · tap a task to view details, update status or see history</div></div><div class="spacer"></div>' +
      (isOwner() ? '<button class="btn" id="csvTasks">⇩ Export CSV</button>' : '') + '<button class="btn primary" data-new="">+ New Task</button></div>';
    h += '<div class="card"><div class="filters">' +
      '<input class="search" type="search" id="fq" placeholder="Search code, title, description…" value="' + esc(f.q) + '">' +
      '<select id="fp">' + opts(S.projects.map(function (p) { return { v: p.id, l: p.name }; }), f.project, 'All sites') + '</select>' +
      '<select id="fw">' + opts(S.users.map(function (u) { return { v: u.id, l: u.name }; }), f.who, 'All officers') + '</select>' +
      '<select id="fs">' + opts([{ v: 'open', l: 'Open (active)' }, { v: 'done', l: 'Completed + Verified' }, { v: 'all', l: 'All statuses' }].concat(Core.STATUSES.map(function (s) { return { v: s, l: s }; })), f.status) + '</select>' +
      '<select id="fr">' + opts(Core.PRIORITIES, f.priority, 'All priorities') + '</select>' +
      '<label class="chk"><input type="checkbox" id="fo"' + (f.overdue ? ' checked' : '') + '> Overdue only</label></div>';
    h += '<div class="tl-row tl-head"><div>Code</div><div>Task</div><div>Responsible</div><div>Priority</div><div>Status</div><div>Target</div></div>';
    h += list.length ? list.map(function (t) {
      var od = isOverdue(t), dep = t.depends_on ? task(t.depends_on) : null;
      return '<div class="tl-row' + (t.priority === 'Emergency' && isOpen(t) ? ' emg' : '') + (od ? ' od' : '') + '" data-task="' + esc(t.id) + '">' +
        '<div class="c-code code">' + esc(t.code) + '</div>' +
        '<div class="c-title" style="min-width:0"><div class="tl-title">' + esc(t.title) + '</div><div class="tl-meta">' + esc(pname(t.project_id)) + ' · #' + t.seq + ' · ' + esc(t.category) +
        (t.revision ? ' · R' + t.revision : '') + (dep && !isDone(dep) && isOpen(t) ? ' · <span style="color:var(--amber)">waits on ' + esc(dep.code) + '</span>' : '') + '</div></div>' +
        '<div class="c-who">' + esc(uname(t.assignee)) + '</div>' +
        '<div class="c-pr">' + prBadge(t.priority) + '</div>' +
        '<div class="c-st">' + statusBadge(t.status) + '<div class="prog' + (isDone(t) ? ' done' : '') + '"><i style="width:' + t.progress + '%"></i></div></div>' +
        '<div class="c-due small"><div class="due">' + (t.due_at ? fmtDT(t.due_at) : '—') + '</div><div class="muted">' + (od ? '<span style="color:var(--red)">overdue ' + rel(t.due_at).replace(' ago', '') + '</span>' : (isOpen(t) && t.due_at ? rel(t.due_at) : '')) + '</div></div></div>';
    }).join('') : '<div class="empty">No tasks match these filters.</div>';
    h += '</div>';
    v.innerHTML = h;
    var upd = function () {
      ui.tasks = { q: $('#fq').value, project: $('#fp').value, who: $('#fw').value, status: $('#fs').value, priority: $('#fr').value, overdue: $('#fo').checked };
      viewTasks(v); var q = $('#fq'); if (document.activeElement !== q && ui.tasks.q && upd.fromSearch) { q.focus(); q.setSelectionRange(q.value.length, q.value.length); }
    };
    $('#fq').oninput = function () { clearTimeout(upd._t); upd._t = setTimeout(function () { upd.fromSearch = true; upd(); upd.fromSearch = false; }, 250); };
    ['#fp', '#fw', '#fs', '#fr', '#fo'].forEach(function (s) { $(s).onchange = upd; });
    if ($('#csvTasks')) $('#csvTasks').onclick = function () { exportTasks(list); };
    bindCommon(v);
  }

  function taskForm(t, preset) {
    var isNew = !t; t = t || {};
    preset = preset || {};
    var owner = isOwner();
    var projects = activeProjects();
    var pid = t.project_id || preset.project_id || (ui.tasks.project) || (projects[projects.length - 1] || {}).id;
    var assignees = owner ? activeUsers() : [me()];
    var depOptions = function (projectId) {
      return opts(S.tasks.filter(function (x) { return x.project_id === projectId && x.id !== t.id && x.status !== 'Cancelled'; })
        .sort(function (a, b) { return a.seq - b.seq; }).map(function (x) { return { v: x.id, l: '#' + x.seq + ' ' + x.code + ' – ' + x.title }; }), t.depends_on, '— none —');
    };
    var pri = t.priority || preset.priority || 'Normal';
    openModal({
      title: isNew ? (pri === 'Emergency' ? '⚠ Raise Emergency' : 'New Task') : 'Edit ' + esc(t.code),
      body:
        (pri === 'Emergency' && isNew ? '<div class="err">Emergency tasks are pinned on top of everyone\'s dashboard until resolved.</div>' : '') +
        (!owner ? '<div class="note-box">As a Responsible Officer you can raise tasks/issues for yourself. Owners can re-plan or reassign them.</div>' : '') +
        '<label class="f"><span class="req">Task / issue title</span><input type="text" name="title" maxlength="160" value="' + esc(t.title) + '" placeholder="e.g. Shuttering for slab S2"></label>' +
        '<div class="grid2"><label class="f"><span class="req">Site / Project</span><select name="project_id" id="tfProject">' + opts(projects.concat(t.project_id && !project(t.project_id).active ? [project(t.project_id)] : []).map(function (p) { return { v: p.id, l: p.name }; }), pid) + '</select></label>' +
        '<label class="f"><span>Category</span><select name="category">' + opts(Core.CATEGORIES, t.category || 'Site Work') + '</select></label></div>' +
        '<div class="grid2"><label class="f"><span class="req">Responsible officer</span><select name="assignee">' + opts(assignees.map(function (u) { return { v: u.id, l: u.name + ' (' + (u.title || u.role) + ')' }; }), t.assignee || (owner ? '' : me().id), owner ? 'Select…' : null) + '</select></label>' +
        '<label class="f"><span>Priority</span><select name="priority">' + opts(Core.PRIORITIES, pri) + '</select></label></div>' +
        '<div class="grid2"><label class="f"><span>Planned start</span><input type="datetime-local" name="planned_start" value="' + esc(toLocalInput(t.planned_start)) + '"></label>' +
        '<label class="f"><span>Target completion</span><input type="datetime-local" name="due_at" value="' + esc(toLocalInput(t.due_at || (isNew && pri === 'Emergency' ? new Date(now() + 4 * 3600e3).toISOString() : ''))) + '"></label></div>' +
        '<label class="f"><span>Depends on (previous step in sequence)</span><select name="depends_on" id="tfDep">' + depOptions(pid) + '</select></label>' +
        '<label class="f"><span>Description / instructions</span><textarea name="description" rows="4">' + esc(t.description) + '</textarea></label>' +
        (!isNew ? '<label class="f"><span>Reason for revision <span class="muted">(required if target date, start date, officer or priority changes)</span></span><input type="text" name="reason" placeholder="e.g. Material delayed by supplier"></label>' : ''),
      submit: isNew ? (pri === 'Emergency' ? 'Raise Emergency' : 'Create Task') : 'Save changes',
      onOpen: function (m) { $('#tfProject', m.el).onchange = function () { $('#tfDep', m.el).innerHTML = depOptions(this.value); }; },
      onSubmit: function (d) {
        if (!isNew) d.id = t.id;
        return api('saveTask', d).then(function (r) { toast(isNew ? 'Task ' + r.task.code + ' created' : 'Task updated'); if (!isNew) setTimeout(function () { openTask(t.id); }, 0); });
      }
    });
  }

  function openTask(id) {
    var t = task(id); if (!t) return toast('Task not found', true);
    var owner = isOwner(), act = canAct(t);
    var dep = t.depends_on ? task(t.depends_on) : null;
    var nexts = S.tasks.filter(function (x) { return x.depends_on === t.id; });
    var info = function (k, v) { return '<div><div class="k">' + k + '</div><div class="v">' + v + '</div></div>'; };
    var b = '<div class="row" style="margin-bottom:12px">' + statusBadge(t.status) + prBadge(t.priority) + (isOverdue(t) ? '<span class="b b-od">Overdue</span>' : '') +
      (t.revision ? '<span class="b b-role">Revision R' + t.revision + '</span>' : '') + '</div>';
    b += '<div class="info-grid">' +
      info('Site / Project', esc(pname(t.project_id))) + info('Responsible', esc(uname(t.assignee))) + info('Category', esc(t.category)) +
      info('Sequence', '#' + t.seq) + info('Planned start', fmtDT(t.planned_start)) + info('Target', fmtDT(t.due_at) + (isOpen(t) && t.due_at ? '<div class="small muted">' + rel(t.due_at) + '</div>' : '')) +
      info('Assigned', fmtDT(t.assigned_at) + '<div class="small muted">by ' + esc(uname(t.created_by)) + '</div>') +
      info('Acknowledged', t.acknowledged_at ? fmtDT(t.acknowledged_at) + '<div class="small muted">response ' + dur(responseMs(t)) + '</div>' : '<span style="color:var(--amber)">Not yet</span>') +
      info('Started', fmtDT(t.started_at)) +
      info('Completed', t.completed_at ? fmtDT(t.completed_at) + '<div class="small" style="color:' + (onTime(t) ? 'var(--green)' : 'var(--red)') + '">' + (onTime(t) ? 'On time' : 'Late by ' + dur(ms(t.completed_at) - ms(t.due_at))) + '</div>' : '—') +
      info('Resolution time', t.completed_at ? dur(resolutionMs(t)) : (isOpen(t) ? '<span class="muted">running ' + dur(now() - ms(t.assigned_at || t.created_at)) + '</span>' : '—')) +
      info('Verified', t.verified_at ? fmtDT(t.verified_at) + '<div class="small muted">by ' + esc(uname(t.verified_by)) + '</div>' : '—') + '</div>';
    b += '<div class="row small" style="margin-bottom:4px"><b>Progress ' + t.progress + '%</b></div><div class="prog' + (isDone(t) ? ' done' : '') + '" style="height:8px"><i style="width:' + t.progress + '%"></i></div>';
    if (dep || nexts.length) {
      b += '<div class="section-t">Sequence links</div>';
      if (dep) b += '<div>After: <a href="#" data-goto="' + dep.id + '"><span class="code">' + esc(dep.code) + '</span> ' + esc(dep.title) + '</a> ' + statusBadge(dep.status) + (!isDone(dep) && isOpen(t) ? ' <span class="seq-warn">⚠ previous step not finished</span>' : '') + '</div>';
      nexts.forEach(function (n) { b += '<div>Before: <a href="#" data-goto="' + n.id + '"><span class="code">' + esc(n.code) + '</span> ' + esc(n.title) + '</a> ' + statusBadge(n.status) + '</div>'; });
    }
    if (t.description) b += '<div class="section-t">Description</div><div class="desc">' + esc(t.description) + '</div>';
    if (t.resolution) b += '<div class="section-t">Resolution</div><div class="desc" style="background:var(--green-soft);border-color:#bfe3cc">' + esc(t.resolution) + '</div>';

    var A = [];
    if (act && isOpen(t) && !t.acknowledged_at && t.assignee === me().id) A.push('<button type="button" class="btn" data-op="ack">✓ Acknowledge</button>');
    if (act && (t.status === 'Not Started' || t.status === 'On Hold')) A.push('<button type="button" class="btn primary" data-op="start">▶ ' + (t.status === 'On Hold' ? 'Resume' : 'Start work') + '</button>');
    if (act && (t.status === 'In Progress' || t.status === 'Not Started')) A.push('<button type="button" class="btn" data-op="hold">❚❚ Hold</button>');
    if (act && isOpen(t)) A.push('<button type="button" class="btn green" data-op="complete">✔ Mark complete</button>');
    if (owner && t.status === 'Completed') A.push('<button type="button" class="btn green" data-op="verify">★ Verify &amp; close</button>');
    if (owner && !isOpen(t)) A.push('<button type="button" class="btn" data-op="reopen">↺ Reopen</button>');
    if (owner) A.push('<button type="button" class="btn" data-edit>✎ Edit / revise</button>');
    if (owner && isOpen(t)) A.push('<button type="button" class="btn ghost-danger" data-op="cancel">Cancel task</button>');
    A.push('<a class="btn" target="_blank" rel="noopener" href="https://wa.me/?text=' + encodeURIComponent(waText(t)) + '">Share on WhatsApp</a>');
    if (owner) A.push('<button type="button" class="btn ghost-danger" data-del>Delete</button>');
    b += '<div class="actions">' + A.join('') + '</div>';

    if (act && isOpen(t)) {
      b += '<div class="section-t">Add progress update</div><div class="card card-pad" style="box-shadow:none">' +
        '<textarea name="note" id="upNote" rows="3" placeholder="What was done, issues faced, material/labour status…"></textarea>' +
        '<div class="row" style="margin-top:8px"><span class="small">Progress</span><input type="range" min="0" max="100" step="5" id="upProg" value="' + t.progress + '" style="flex:1;min-width:120px"><b id="upProgV" style="width:40px">' + t.progress + '%</b>' +
        '<button type="button" class="btn primary sm" id="upSend">Post update</button></div></div>';
    }
    b += '<div class="section-t">History &amp; revisions</div><div id="hist" class="muted">Loading…</div>';

    var m = openModal({ title: '<span class="code">' + esc(t.code) + '</span> ' + esc(t.title), body: b, foot: false, wide: true, noFocus: true });
    var reopen = function () { m.close(); render(); openTask(t.id); };
    $$('[data-goto]', m.el).forEach(function (a) { a.onclick = function (e) { e.preventDefault(); m.close(); openTask(a.getAttribute('data-goto')); }; });
    if ($('[data-edit]', m.el)) $('[data-edit]', m.el).onclick = function () { m.close(); taskForm(t); };
    if ($('[data-del]', m.el)) $('[data-del]', m.el).onclick = function () {
      if (!confirm('Permanently delete ' + t.code + ' "' + t.title + '" and its history? This cannot be undone. (Tip: use "Cancel task" to keep a record.)')) return;
      api('deleteTask', { id: t.id }).then(function () { m.close(); render(); toast('Task deleted'); }).catch(function (e) { toast(e.message, true); });
    };
    $$('[data-op]', m.el).forEach(function (btn) {
      btn.onclick = function () {
        var op = btn.getAttribute('data-op');
        var prompts = { hold: ['Put on hold', 'Reason for hold', true, 'Put on hold'], complete: ['Mark complete', 'Resolution / work done', true, 'Mark complete', 'green'],
          reopen: ['Reopen task', 'Reason for reopening', true, 'Reopen'], cancel: ['Cancel task', 'Reason for cancelling', true, 'Cancel task', 'danger'],
          start: ['Start work', 'Note (optional)', false, 'Start'], verify: ['Verify & close', 'Remarks (optional)', false, 'Verify', 'green'] };
        var go = function (note) {
          if (note === null) return;
          api('taskAction', { id: t.id, op: op, note: note || '' }).then(function () { toast('Task updated'); reopen(); }).catch(function (e) { toast(e.message, true); });
        };
        if (prompts[op] && op !== 'start' && op !== 'verify') promptNote.apply(null, prompts[op]).then(go); else go('');
      };
    });
    if ($('#upSend', m.el)) {
      $('#upProg', m.el).oninput = function () { $('#upProgV', m.el).textContent = this.value + '%'; };
      $('#upSend', m.el).onclick = function () {
        var note = $('#upNote', m.el).value.trim();
        if (!note) { toast('Please write the update first', true); return; }
        this.disabled = true;
        api('addUpdate', { id: t.id, note: note, progress: $('#upProg', m.el).value }).then(function () { toast('Update posted'); reopen(); })
          .catch(function (e) { toast(e.message, true); }).then(function () { var b2 = $('#upSend', m.el); if (b2) b2.disabled = false; });
      };
    }
    api('history', { id: t.id }, true).then(function (r) {
      var el = $('#hist', m.el); if (!el) return;
      var items = r.history.updates.map(function (u) { return { at: u.at, cls: ['complete', 'verify', 'start'].indexOf(u.kind) >= 0 ? 'st' : '', h: esc(uname(u.user_id)) + ' ' + esc(KIND[u.kind] || u.kind) + (u.to_status && u.from_status ? ' (' + esc(u.from_status) + ' → ' + esc(u.to_status) + ')' : '') + (u.kind === 'update' ? ' · ' + esc(u.progress) + '%' : ''), b: u.note }; })
        .concat(r.history.revisions.map(function (x) { return { at: x.at, cls: 'rev', h: 'R' + esc(x.rev_no) + ' · ' + esc(uname(x.user_id)) + ' revised <b>' + esc(x.field) + '</b>', b: revVal(x.field, x.old_value) + '  →  ' + revVal(x.field, x.new_value) + (x.reason ? '\nReason: ' + x.reason : '') }; }))
        .sort(function (a, b) { return a.at < b.at ? 1 : a.at > b.at ? -1 : (a.cls === 'rev' ? -1 : 1); });
      el.className = '';
      el.innerHTML = items.length ? '<ul class="timeline">' + items.map(function (i) { return '<li class="' + i.cls + '"><div class="t-h">' + fmtDT(i.at) + ' · ' + i.h + '</div>' + (i.b ? '<div class="t-b">' + esc(i.b) + '</div>' : '') + '</li>'; }).join('') + '</ul>' : '<div class="muted">No history.</div>';
    }).catch(function (e) { var el = $('#hist', m.el); if (el) el.textContent = e.message; });
  }
  function revVal(field, v) {
    if (!v) return '(blank)';
    if (/date|start/i.test(field)) return fmtDT(v);
    if (field === 'Responsible officer') return uname(v);
    if (field === 'Site') return pname(v);
    if (field === 'Depends on') { var t = task(v); return t ? t.code : v; }
    if (field === 'Sequence') return '#' + v;
    return v;
  }
  function waText(t) {
    return '*' + t.code + ': ' + t.title + '*\nSite: ' + pname(t.project_id) + '\nResponsible: ' + uname(t.assignee) + '\nPriority: ' + t.priority +
      '\nStatus: ' + t.status + ' (' + t.progress + '%)' + (t.due_at ? '\nTarget: ' + fmtDT(t.due_at) : '') + (t.description ? '\n\n' + t.description : '') + '\n\n– Royal Infra Projects Task Monitor';
  }

  /* ================= emergency ================= */
  function viewEmergency(v) {
    var em = S.tasks.filter(function (t) { return t.priority === 'Emergency'; });
    var open = sortTasks(em.filter(isOpen)), closed = em.filter(function (t) { return !isOpen(t); }).sort(function (a, b) { return a.completed_at < b.completed_at ? 1 : -1; });
    var h = '<div class="page-head"><div><h2>Emergency Board</h2><div class="sub">Breakdowns, safety incidents, urgent client or site issues. Officers acknowledge immediately and post updates until resolved.</div></div>' +
      '<div class="spacer"></div><button class="btn danger" data-new="Emergency">⚠ Raise Emergency</button></div>';
    h += '<div class="card" style="margin-bottom:16px"><div class="card-head"><h3>Active (' + open.length + ')</h3></div><div class="card-pad">';
    h += open.length ? open.map(function (t) {
      var since = now() - ms(t.created_at);
      return '<div class="card emg-card" data-task="' + esc(t.id) + '"><div class="row"><span class="pulse"></span><span class="code">' + esc(t.code) + '</span><b>' + esc(t.title) + '</b><span class="spacer"></span>' + statusBadge(t.status) + '</div>' +
        '<div class="small muted" style="margin:4px 0">' + esc(pname(t.project_id)) + ' · Responsible: <b>' + esc(uname(t.assignee)) + '</b> · raised by ' + esc(uname(t.created_by)) + ' ' + rel(t.created_at) + '</div>' +
        '<div class="row small"><span>Open for <span class="timer">' + dur(since) + '</span></span>' +
        (t.acknowledged_at ? '<span class="muted">· acknowledged in ' + dur(responseMs(t)) + '</span>' : '<span class="b b-od">NOT ACKNOWLEDGED</span>') +
        (t.due_at ? '<span class="muted">· target ' + fmtDT(t.due_at) + '</span>' : '') + (isOverdue(t) ? '<span class="b b-od">Overdue</span>' : '') +
        '<span class="muted">· ' + t.progress + '%</span></div></div>';
    }).join('') : '<div class="empty">No active emergencies.</div>';
    h += '</div></div>';
    h += '<div class="card"><div class="card-head"><h3>Resolved emergencies</h3></div><div class="tbl-wrap"><table class="tbl"><thead><tr><th>Code</th><th>Emergency</th><th>Site</th><th>Responsible</th><th>Raised</th><th class="num">Response</th><th class="num">Resolved in</th><th>Status</th></tr></thead><tbody>' +
      (closed.length ? closed.map(function (t) {
        return '<tr data-task="' + esc(t.id) + '" style="cursor:pointer"><td class="code">' + esc(t.code) + '</td><td>' + esc(t.title) + '</td><td>' + esc(pname(t.project_id)) + '</td><td>' + esc(uname(t.assignee)) + '</td><td class="nowrap">' + fmtDT(t.created_at) + '</td><td class="num">' + dur(responseMs(t)) + '</td><td class="num">' + dur(resolutionMs(t)) + '</td><td>' + statusBadge(t.status) + '</td></tr>';
      }).join('') : '<tr><td colspan="8" class="empty">None yet.</td></tr>') + '</tbody></table></div></div>';
    v.innerHTML = h;
    bindCommon(v);
  }

  /* ================= sequence ================= */
  function viewSequence(v) {
    var owner = isOwner(), sq = ui.seq;
    var projects = S.projects.filter(function (p) { return p.active || S.tasks.some(function (t) { return t.project_id === p.id; }); });
    if (!sq.project || !project(sq.project)) {
      var withTasks = projects.filter(function (p) { return S.tasks.some(function (t) { return t.project_id === p.id; }); });
      sq.project = (withTasks[withTasks.length - 1] || projects[0] || {}).id;
      sq.order = null;
    }
    var all = S.tasks.filter(function (t) { return t.project_id === sq.project && t.status !== 'Cancelled'; }).sort(function (a, b) { return a.seq - b.seq; });
    var saved = all.map(function (t) { return t.id; });
    if (!sq.order || sq.order.length !== saved.length || sq.order.some(function (id) { return saved.indexOf(id) < 0; })) sq.order = saved.slice();
    var changed = sq.order.join() !== saved.join();
    var pos = {}; sq.order.forEach(function (id, i) { pos[id] = i; });
    var h = '<div class="page-head"><div><h2>Sequence Plan</h2><div class="sub">Order of execution for each site. ' + (owner ? 'Use ▲▼ to re-sequence; every change is saved as a numbered revision with a reason.' : 'Planned by Owners.') + '</div></div><div class="spacer"></div>' +
      '<select id="sqp" style="width:auto;min-width:220px">' + opts(projects.map(function (p) { return { v: p.id, l: p.name }; }), sq.project) + '</select>' +
      (owner ? '<button class="btn primary" id="sqNew">+ Add step</button>' : '') + '</div>';
    var done = all.filter(isDone).length;
    h += '<div class="card" style="margin-bottom:16px"><div class="card-head"><h3>' + esc(pname(sq.project)) + '</h3><span class="small muted">' + done + ' / ' + all.length + ' steps done</span></div>';
    h += '<div class="card-pad" style="padding-bottom:4px"><div class="bar" style="height:8px;margin-bottom:12px"><i style="width:' + (all.length ? done / all.length * 100 : 0) + '%;background:var(--green)"></i></div></div>';
    h += sq.order.length ? sq.order.map(function (id, i) {
      var t = task(id), dep = t.depends_on ? task(t.depends_on) : null, warn = '';
      if (dep && dep.project_id === t.project_id && pos[dep.id] != null && pos[dep.id] > i) warn = '⚠ placed before its dependency ' + dep.code;
      else if (dep && !isDone(dep) && (t.status === 'In Progress' || isDone(t))) warn = '⚠ started before ' + dep.code + ' finished';
      return '<div class="seq-row' + (isDone(t) ? ' done' : '') + (t.seq !== i + 1 ? ' moved' : '') + '" data-task="' + esc(t.id) + '" style="cursor:pointer">' +
        '<div><div class="seq-no">' + (i + 1) + '</div></div><div class="c-code code">' + esc(t.code) + '</div>' +
        '<div style="min-width:0"><div class="tl-title">' + esc(t.title) + '</div><div class="tl-meta">' + (dep ? 'after ' + esc(dep.code) + ' · ' : '') + esc(t.category) + (t.priority !== 'Normal' ? ' · ' + esc(t.priority) : '') + '</div>' + (warn ? '<div class="seq-warn">' + esc(warn) + '</div>' : '') + '</div>' +
        '<div class="c-who small">' + esc(uname(t.assignee)) + '</div><div class="c-st">' + statusBadge(t.status) + '</div><div class="c-due small' + (isOverdue(t) ? '" style="color:var(--red)' : ' muted') + '">' + (t.due_at ? fmtD(t.due_at) : '—') + '</div>' +
        '<div class="right nowrap">' + (owner ? '<button class="icon-btn" data-mv="-1" data-i="' + i + '"' + (i === 0 ? ' disabled' : '') + ' aria-label="Move up">▲</button> <button class="icon-btn" data-mv="1" data-i="' + i + '"' + (i === sq.order.length - 1 ? ' disabled' : '') + ' aria-label="Move down">▼</button>' : '') + '</div></div>';
    }).join('') : '<div class="empty">No tasks in this site yet.</div>';
    if (owner && changed) {
      h += '<div class="savebar"><b>Unsaved sequence change</b><input type="text" id="sqReason" placeholder="Reason for revision (required) e.g. Client changed priority of Block B" value="' + esc(sq.reason) + '">' +
        '<button class="btn" id="sqUndo">Discard</button><button class="btn gold" id="sqSave">Save as revision</button></div>';
    }
    h += '</div>';
    var revs = S.seqRevisions.filter(function (r) { return r.project_id === sq.project; }).sort(function (a, b) { return a.at < b.at ? 1 : -1; });
    h += '<div class="card"><div class="card-head"><h3>Sequence revision history</h3></div><div class="tbl-wrap"><table class="tbl"><thead><tr><th>Rev</th><th>Date</th><th>By</th><th>Reason</th><th>Old order → New order</th></tr></thead><tbody>' +
      (revs.length ? revs.map(function (r) { return '<tr><td><b>R' + esc(r.rev_no) + '</b></td><td class="nowrap">' + fmtDT(r.at) + '</td><td>' + esc(uname(r.user_id)) + '</td><td>' + esc(r.reason) + '</td><td class="small"><div class="muted">' + esc(r.old_value) + '</div><div>→ ' + esc(r.new_value) + '</div></td></tr>'; }).join('')
        : '<tr><td colspan="5" class="empty">No revisions yet – original sequence.</td></tr>') + '</tbody></table></div></div>';
    v.innerHTML = h;
    $('#sqp').onchange = function () { sq.project = this.value; sq.order = null; sq.reason = ''; viewSequence(v); };
    if ($('#sqNew')) $('#sqNew').onclick = function () { taskForm(null, { project_id: sq.project }); };
    $$('[data-mv]', v).forEach(function (b) {
      b.onclick = function (e) {
        e.stopPropagation();
        var i = +b.getAttribute('data-i'), j = i + (+b.getAttribute('data-mv'));
        var r = $('#sqReason'); if (r) sq.reason = r.value;
        var tmp = sq.order[i]; sq.order[i] = sq.order[j]; sq.order[j] = tmp;
        viewSequence(v);
      };
    });
    if ($('#sqUndo')) $('#sqUndo').onclick = function () { sq.order = null; sq.reason = ''; viewSequence(v); };
    if ($('#sqSave')) $('#sqSave').onclick = function () {
      var reason = $('#sqReason').value.trim();
      if (!reason) { toast('Please enter the reason for this revision', true); $('#sqReason').focus(); return; }
      api('reorder', { project_id: sq.project, order: sq.order, reason: reason }).then(function () { sq.order = null; sq.reason = ''; toast('Sequence revision saved'); render(); }).catch(function (e) { toast(e.message, true); });
    };
    bindCommon(v);
  }

  /* ================= daily reports ================= */
  function viewReports(v) {
    var owner = isOwner(), f = ui.reports;
    var list = S.reports.filter(function (r) {
      if (f.who && r.user_id !== f.who) return false;
      if (f.project && r.project_id !== f.project) return false;
      if (f.from && r.date < f.from) return false;
      if (f.to && r.date > f.to) return false;
      return true;
    }).sort(function (a, b) { return a.date < b.date ? 1 : a.date > b.date ? -1 : (a.created_at < b.created_at ? 1 : -1); });
    var h = '<div class="page-head"><div><h2>Daily Site Reports</h2><div class="sub">Officers submit one report per site per day: work done, manpower, material, hindrances and next-day plan.</div></div><div class="spacer"></div>' +
      (owner ? '<button class="btn" id="csvRep">⇩ Export CSV</button>' : '') + '<button class="btn primary" data-report-new>+ Submit report</button></div>';
    if (owner) {
      var today = todayStr();
      h += '<div class="card card-pad" style="margin-bottom:16px"><div class="row" style="margin-bottom:8px"><b>Today\'s reporting status</b><span class="small muted">' + esc(fmtD(today)) + '</span></div><div class="chips">' +
        activeUsers().filter(function (u) { return u.role === 'officer'; }).map(function (u) {
          var n = S.reports.filter(function (r) { return r.user_id === u.id && r.date === today; }).length;
          return '<span class="chip ' + (n ? 'ok' : 'no') + '">' + (n ? '✓ ' : '✗ ') + esc(u.name) + (n > 1 ? ' (' + n + ')' : '') + '</span>';
        }).join('') + '</div></div>';
    } else {
      h += '<div class="card" style="margin-bottom:16px">' + reportReminder() + '</div>';
    }
    h += '<div class="card"><div class="filters" style="grid-template-columns:repeat(4,1fr) auto">' +
      (owner ? '<select id="rw">' + opts(S.users.map(function (u) { return { v: u.id, l: u.name }; }), f.who, 'All officers') + '</select>' : '<span></span>') +
      '<select id="rp">' + opts(S.projects.map(function (p) { return { v: p.id, l: p.name }; }), f.project, 'All sites') + '</select>' +
      '<input type="date" id="rf" value="' + esc(f.from) + '" title="From date">' +
      '<input type="date" id="rt" value="' + esc(f.to) + '" title="To date"><button class="btn sm" id="rclr">Clear</button></div>';
    h += list.length ? list.slice(0, 200).map(function (r) {
      var mine = r.user_id === me().id;
      var row = function (k, val, cls) { return val ? '<dt>' + k + '</dt><dd class="' + (cls || '') + '">' + esc(val) + '</dd>' : ''; };
      return '<div class="rep"><div class="row"><b>' + esc(fmtD(r.date)) + '</b><span class="muted">·</span><span>' + esc(uname(r.user_id)) + '</span><span class="muted">· ' + esc(pname(r.project_id)) + '</span>' +
        (r.issues ? '<span class="b b-od">Hindrance reported</span>' : '') + '<span class="spacer"></span>' +
        ((mine || owner) ? '<button class="btn sm" data-redit="' + esc(r.id) + '">Edit</button><button class="btn sm ghost-danger" data-rdel="' + esc(r.id) + '">Delete</button>' : '') + '</div>' +
        '<dl>' + row('Work done', r.work_done) + row('Manpower / machinery', r.manpower) + row('Material', r.materials) + row('Hindrances / issues', r.issues, 'issue') + row('Plan for next day', r.next_plan) + row('Weather', r.weather) + '</dl>' +
        '<div class="small muted" style="margin-top:6px">Submitted ' + fmtDT(r.created_at) + (r.updated_at && r.updated_at !== r.created_at ? ' · edited ' + fmtDT(r.updated_at) : '') + '</div></div>';
    }).join('') : '<div class="empty">No reports found.</div>';
    h += '</div>';
    v.innerHTML = h;
    var upd = function () { ui.reports = { who: $('#rw') ? $('#rw').value : '', project: $('#rp').value, from: $('#rf').value, to: $('#rt').value }; viewReports(v); };
    ['#rw', '#rp', '#rf', '#rt'].forEach(function (s) { if ($(s)) $(s).onchange = upd; });
    $('#rclr').onclick = function () { ui.reports = { who: '', project: '', from: '', to: '' }; viewReports(v); };
    if ($('#csvRep')) $('#csvRep').onclick = function () { exportReports(list); };
    $$('[data-redit]', v).forEach(function (b) { b.onclick = function () { reportForm(S.reports.filter(function (r) { return r.id === b.getAttribute('data-redit'); })[0]); }; });
    $$('[data-rdel]', v).forEach(function (b) {
      b.onclick = function () {
        if (!confirm('Delete this daily report? This cannot be undone.')) return;
        api('deleteReport', { id: b.getAttribute('data-rdel') }).then(function () { toast('Report deleted'); render(); }).catch(function (e) { toast(e.message, true); });
      };
    });
    bindCommon(v);
  }
  function reportForm(r) {
    var isNew = !r; r = r || {};
    var myOpen = S.tasks.filter(function (t) { return t.assignee === me().id && isOpen(t); });
    var defProject = r.project_id || (myOpen[0] || {}).project_id || (activeProjects()[0] || {}).id;
    openModal({
      title: isNew ? 'Submit daily report' : 'Edit daily report',
      body: '<div class="grid2"><label class="f"><span class="req">Date</span><input type="date" name="date" value="' + esc(r.date || todayStr()) + '" max="' + todayStr(1) + '"></label>' +
        '<label class="f"><span class="req">Site / Project</span><select name="project_id">' + opts(activeProjects().map(function (p) { return { v: p.id, l: p.name }; }), defProject) + '</select></label></div>' +
        '<label class="f"><span class="req">Work done today</span><textarea name="work_done" rows="4" placeholder="Activities completed, quantities, locations…">' + esc(r.work_done) + '</textarea></label>' +
        '<div class="grid2"><label class="f"><span>Manpower / machinery</span><input type="text" name="manpower" value="' + esc(r.manpower) + '" placeholder="e.g. 12 labour, 2 mason, 1 JCB"></label>' +
        '<label class="f"><span>Material received / used</span><input type="text" name="materials" value="' + esc(r.materials) + '" placeholder="e.g. Cement 50 bags received"></label></div>' +
        '<label class="f"><span>Hindrances / issues</span><textarea name="issues" rows="2" placeholder="Anything blocking work, shortages, safety, client queries…">' + esc(r.issues) + '</textarea></label>' +
        '<label class="f"><span>Plan for next day</span><textarea name="next_plan" rows="2">' + esc(r.next_plan) + '</textarea></label>' +
        '<label class="f"><span>Weather</span><select name="weather">' + opts(['Clear', 'Cloudy', 'Rain', 'Heavy rain', 'Extreme heat', 'Windy'], r.weather || 'Clear') + '</select></label>',
      submit: isNew ? 'Submit report' : 'Save',
      onSubmit: function (d) { if (!isNew) d.id = r.id; return api('saveReport', d).then(function () { toast(isNew ? 'Daily report submitted' : 'Report updated'); }); }
    });
  }

  /* ================= performance ================= */
  function rangeStart(key) {
    var d = new Date(); d.setHours(0, 0, 0, 0);
    if (key === 'month') { d.setDate(1); return d.getTime(); }
    if (key === '30') return d.getTime() - 29 * 864e5;
    if (key === '90') return d.getTime() - 89 * 864e5;
    if (key === 'year') { d.setMonth(0, 1); return d.getTime(); }
    return 0;
  }
  function workDays(fromMs, toMs) {
    var n = 0, d = new Date(fromMs); d.setHours(0, 0, 0, 0);
    while (d.getTime() <= toMs) { if (d.getDay() !== 0) n++; d.setDate(d.getDate() + 1); }
    return n;
  }
  function perfFor(u, from) {
    var to = now();
    var mine = S.tasks.filter(function (t) { return t.assignee === u.id && t.status !== 'Cancelled' && ms(t.assigned_at || t.created_at) >= from; });
    var done = mine.filter(isDone), open = mine.filter(isOpen);
    var withDue = done.filter(function (t) { return t.due_at; });
    var onT = withDue.filter(onTime).length;
    var resp = mine.map(responseMs).filter(function (x) { return x != null; });
    var res = done.map(resolutionMs).filter(function (x) { return x != null; });
    var avg = function (a) { return a.length ? a.reduce(function (x, y) { return x + y; }, 0) / a.length : null; };
    var od = open.filter(isOverdue).length;
    var reps = S.reports.filter(function (r) { return r.user_id === u.id && Date.parse(r.date + 'T00:00:00') >= from; });
    var repDays = {}; reps.forEach(function (r) { repDays[r.date] = 1; });
    var repStart = from || Math.min.apply(null, reps.map(function (r) { return Date.parse(r.date + 'T00:00:00'); }).concat(mine.map(function (t) { return ms(t.assigned_at || t.created_at); })).concat([to]));
    var wd = workDays(repStart, to);
    var m = {
      assigned: mine.length, done: done.length, open: open.length, overdue: od,
      emergencies: done.filter(function (t) { return t.priority === 'Emergency'; }).length,
      completion: mine.length ? done.length / mine.length : null,
      onTime: withDue.length ? onT / withDue.length : null,
      avgResp: avg(resp), avgRes: avg(res),
      reports: Object.keys(repDays).length, reportRate: u.role === 'officer' && wd ? Math.min(1, Object.keys(repDays).length / wd) : null,
      overdueFree: open.length ? 1 - od / open.length : (mine.length ? 1 : null)
    };
    var parts = [[m.onTime, 40], [m.completion, 25], [m.reportRate, 20], [m.overdueFree, 15]].filter(function (p) { return p[0] != null; });
    var wsum = parts.reduce(function (a, p) { return a + p[1]; }, 0);
    m.score = wsum ? Math.round(parts.reduce(function (a, p) { return a + p[0] * p[1]; }, 0) / wsum * 100) : null;
    return m;
  }
  function pct(x) { return x == null ? '—' : Math.round(x * 100) + '%'; }
  function viewPerformance(v) {
    var owner = isOwner(), key = ui.perf.range, from = rangeStart(key);
    var users = owner ? S.users.filter(function (u) { return u.active && (u.role === 'officer' || S.tasks.some(function (t) { return t.assignee === u.id; })); }) : [me()];
    var rows = users.map(function (u) { return { u: u, m: perfFor(u, from) }; }).sort(function (a, b) { return (b.m.score || -1) - (a.m.score || -1); });
    var h = '<div class="page-head"><div><h2>Employee Performance</h2><div class="sub">' + (owner ? 'All responsible officers' : 'Your performance') + ' · tasks assigned in the selected period</div></div><div class="spacer"></div>' +
      '<select id="pr" style="width:auto">' + opts([{ v: 'month', l: 'This month' }, { v: '30', l: 'Last 30 days' }, { v: '90', l: 'Last 90 days' }, { v: 'year', l: 'This year' }, { v: 'all', l: 'All time' }], key) + '</select>' +
      (owner ? '<button class="btn" id="csvPerf">⇩ Export CSV</button>' : '') + '</div>';
    h += '<div class="card" style="margin-bottom:16px"><div class="tbl-wrap"><table class="tbl"><thead><tr><th>Officer</th><th>Score</th><th class="num">Assigned</th><th class="num">Completed</th><th class="num">Open</th><th class="num">Overdue</th><th class="num">On-time</th><th class="num">Avg response</th><th class="num">Avg resolution</th><th class="num">Emergencies closed</th><th class="num">Report days</th><th class="num">Reporting</th></tr></thead><tbody>' +
      (rows.length ? rows.map(function (r) {
        var m = r.m, sc = m.score, col = sc == null ? '#b8c0cc' : sc >= 80 ? 'var(--green)' : sc >= 60 ? 'var(--gold)' : 'var(--red)';
        return '<tr><td><b>' + esc(r.u.name) + '</b><div class="small muted">' + esc(r.u.title || r.u.role) + '</div></td>' +
          '<td><div class="score"><div class="bar"><i style="width:' + (sc || 0) + '%;background:' + col + '"></i></div><b>' + (sc == null ? '—' : sc) + '</b></div></td>' +
          '<td class="num">' + m.assigned + '</td><td class="num">' + m.done + '</td><td class="num">' + m.open + '</td><td class="num"' + (m.overdue ? ' style="color:var(--red);font-weight:700"' : '') + '>' + m.overdue + '</td>' +
          '<td class="num">' + pct(m.onTime) + '</td><td class="num">' + dur(m.avgResp) + '</td><td class="num">' + dur(m.avgRes) + '</td><td class="num">' + m.emergencies + '</td><td class="num">' + m.reports + '</td><td class="num">' + pct(m.reportRate) + '</td></tr>';
      }).join('') : '<tr><td colspan="12" class="empty">No data.</td></tr>') + '</tbody></table></div></div>';
    h += '<div class="card card-pad small muted"><b style="color:var(--ink)">How the score is calculated (0–100)</b><br>' +
      '40% on-time completion (completed on or before target) · 25% completion rate (completed ÷ assigned) · 20% daily-report discipline (days reported ÷ working days Mon–Sat) · 15% no-overdue factor (open tasks not past target). ' +
      'Parts with no data are left out and the rest re-weighted. <b>Response</b> = assigned → acknowledged/started. <b>Resolution</b> = assigned → completed.</div>';
    v.innerHTML = h;
    $('#pr').onchange = function () { ui.perf.range = this.value; viewPerformance(v); };
    if ($('#csvPerf')) $('#csvPerf').onclick = function () {
      csv('performance-' + key + '-' + todayStr() + '.csv', [['Officer', 'Score', 'Assigned', 'Completed', 'Open', 'Overdue', 'On-time %', 'Avg response (h)', 'Avg resolution (h)', 'Emergencies closed', 'Report days', 'Reporting %']].concat(rows.map(function (r) {
        var m = r.m, hrs = function (x) { return x == null ? '' : (x / 3600e3).toFixed(1); };
        return [r.u.name, m.score == null ? '' : m.score, m.assigned, m.done, m.open, m.overdue, m.onTime == null ? '' : Math.round(m.onTime * 100), hrs(m.avgResp), hrs(m.avgRes), m.emergencies, m.reports, m.reportRate == null ? '' : Math.round(m.reportRate * 100)];
      })));
    };
  }

  /* ================= admin ================= */
  function viewAdmin(v) {
    var h = '<div class="page-head"><div><h2>Admin</h2><div class="sub">Users, sites / projects and data export</div></div></div>';
    h += '<div class="card" style="margin-bottom:16px"><div class="card-head"><h3>Users</h3><button class="btn sm primary" id="addUser">+ Add user</button></div><div class="tbl-wrap"><table class="tbl"><thead><tr><th>User ID</th><th>Name</th><th>Role</th><th>Designation</th><th>Phone</th><th>Status</th><th></th></tr></thead><tbody>' +
      S.users.map(function (u) {
        return '<tr><td class="code">' + esc(u.id) + '</td><td><b>' + esc(u.name) + '</b></td><td><span class="b ' + (u.role === 'owner' ? 'b-role' : 'b-ip') + '">' + (u.role === 'owner' ? 'Owner / Planner' : 'Responsible Officer') + '</span></td><td>' + esc(u.title) + '</td><td>' + esc(u.phone) + '</td><td>' + (u.active ? 'Active' : '<span class="muted">Inactive</span>') + '</td><td class="right"><button class="btn sm" data-uedit="' + esc(u.id) + '">Edit</button></td></tr>';
      }).join('') + '</tbody></table></div></div>';
    h += '<div class="card" style="margin-bottom:16px"><div class="card-head"><h3>Sites / Projects</h3><button class="btn sm primary" id="addProj">+ Add site</button></div><div class="tbl-wrap"><table class="tbl"><thead><tr><th>Name</th><th>Location</th><th class="num">Open tasks</th><th class="num">Total tasks</th><th>Status</th><th></th></tr></thead><tbody>' +
      S.projects.map(function (p) {
        var ts = S.tasks.filter(function (t) { return t.project_id === p.id; });
        return '<tr><td><b>' + esc(p.name) + '</b></td><td>' + esc(p.location) + '</td><td class="num">' + ts.filter(isOpen).length + '</td><td class="num">' + ts.length + '</td><td>' + (p.active ? 'Active' : '<span class="muted">Closed</span>') + '</td><td class="right"><button class="btn sm" data-pedit="' + esc(p.id) + '">Edit</button></td></tr>';
      }).join('') + '</tbody></table></div></div>';
    h += '<div class="card card-pad"><h3 style="margin-bottom:8px">Export &amp; backup</h3><div class="row"><button class="btn" id="exT">⇩ All tasks (CSV)</button><button class="btn" id="exR">⇩ All daily reports (CSV)</button></div>' +
      '<p class="small muted" style="margin:10px 0 0">' + (DEMO ? 'Running in <b>demo mode</b> (browser storage only). <button class="btn sm" id="resetDemo">Reset demo data</button>' : 'Live data is stored in your Google Sheet; it is backed up automatically by Google Drive version history.') + '</p></div>';
    v.innerHTML = h;
    $('#addUser').onclick = function () { userForm(null); };
    $('#addProj').onclick = function () { projectForm(null); };
    $$('[data-uedit]', v).forEach(function (b) { b.onclick = function () { userForm(user(b.getAttribute('data-uedit'))); }; });
    $$('[data-pedit]', v).forEach(function (b) { b.onclick = function () { projectForm(project(b.getAttribute('data-pedit'))); }; });
    $('#exT').onclick = function () { exportTasks(S.tasks); };
    $('#exR').onclick = function () { exportReports(S.reports); };
    if ($('#resetDemo')) $('#resetDemo').onclick = function () {
      if (!confirm('Erase all demo data in this browser and start fresh?')) return;
      Object.keys(Core.TABLES).forEach(function (t) { lsSet('rip_demo_' + t, null); });
      demoSeed(); localLogout();
    };
  }
  function userForm(u) {
    var isNew = !u; u = u || { role: 'officer', active: true };
    openModal({
      title: isNew ? 'Add user' : 'Edit user ' + esc(u.id),
      body: '<div class="grid2"><label class="f"><span class="req">User ID (login)</span><input type="text" name="id" value="' + esc(u.id) + '"' + (isNew ? '' : ' readonly') + ' autocapitalize="off"></label>' +
        '<label class="f"><span class="req">Full name</span><input type="text" name="name" value="' + esc(u.name) + '"></label></div>' +
        '<div class="grid2"><label class="f"><span>Role</span><select name="role">' + opts([{ v: 'officer', l: 'Responsible Officer' }, { v: 'owner', l: 'Owner / Planner (full access)' }], u.role) + '</select></label>' +
        '<label class="f"><span>Designation</span><input type="text" name="title" value="' + esc(u.title) + '" placeholder="e.g. Site Engineer"></label></div>' +
        '<div class="grid2"><label class="f"><span>Phone</span><input type="text" name="phone" value="' + esc(u.phone) + '"></label>' +
        '<label class="f"><span class="' + (isNew ? 'req' : '') + '">' + (isNew ? 'Password (min 6)' : 'Reset password (leave blank to keep)') + '</span><input type="text" name="password" autocomplete="off"></label></div>' +
        (isNew ? '' : '<label class="chk"><input type="checkbox" name="active"' + (u.active ? ' checked' : '') + '> Active (untick to block login)</label>'),
      onSubmit: function (d) { d.isNew = isNew; if (isNew) d.active = true; return api('saveUser', d).then(function () { toast('User saved'); }); }
    });
  }
  function projectForm(p) {
    var isNew = !p; p = p || { active: true };
    openModal({
      title: isNew ? 'Add site / project' : 'Edit site',
      body: '<label class="f"><span class="req">Name</span><input type="text" name="name" value="' + esc(p.name) + '" placeholder="e.g. NH-48 Bridge Package 3"></label>' +
        '<label class="f"><span>Location</span><input type="text" name="location" value="' + esc(p.location) + '"></label>' +
        (isNew ? '' : '<label class="chk"><input type="checkbox" name="active"' + (p.active ? ' checked' : '') + '> Active (untick when the site is closed)</label>'),
      onSubmit: function (d) { if (!isNew) d.id = p.id; else d.active = true; return api('saveProject', d).then(function () { toast('Site saved'); }); }
    });
  }

  /* ================= CSV ================= */
  function csv(name, rows) {
    var text = '﻿' + rows.map(function (r) { return r.map(function (c) { c = c == null ? '' : String(c); return /[",\n]/.test(c) ? '"' + c.replace(/"/g, '""') + '"' : c; }).join(','); }).join('\r\n');
    var a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }));
    a.download = name; document.body.appendChild(a); a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 500);
  }
  function hrs(x) { return x == null ? '' : (x / 3600e3).toFixed(1); }
  function exportTasks(list) {
    csv('tasks-' + todayStr() + '.csv', [['Code', 'Seq', 'Site', 'Title', 'Category', 'Priority', 'Responsible', 'Status', 'Progress %', 'Depends on', 'Planned start', 'Target', 'Assigned at', 'Acknowledged at', 'Started at', 'Completed at', 'Verified at', 'Verified by', 'Response (h)', 'Resolution (h)', 'On time', 'Overdue now', 'Revision', 'Created by', 'Description', 'Resolution notes']].concat(
      list.map(function (t) {
        var d = t.depends_on ? task(t.depends_on) : null;
        return [t.code, t.seq, pname(t.project_id), t.title, t.category, t.priority, uname(t.assignee), t.status, t.progress, d ? d.code : '', fmtDT(t.planned_start), fmtDT(t.due_at), fmtDT(t.assigned_at), fmtDT(t.acknowledged_at), fmtDT(t.started_at), fmtDT(t.completed_at), fmtDT(t.verified_at), t.verified_by ? uname(t.verified_by) : '', hrs(responseMs(t)), hrs(resolutionMs(t)), isDone(t) ? (onTime(t) ? 'Yes' : 'No') : '', isOverdue(t) ? 'Yes' : '', t.revision, uname(t.created_by), t.description, t.resolution];
      })));
  }
  function exportReports(list) {
    csv('daily-reports-' + todayStr() + '.csv', [['Date', 'Officer', 'Site', 'Work done', 'Manpower / machinery', 'Material', 'Hindrances', 'Next day plan', 'Weather', 'Submitted at']].concat(
      list.map(function (r) { return [r.date, uname(r.user_id), pname(r.project_id), r.work_done, r.manpower, r.materials, r.issues, r.next_plan, r.weather, fmtDT(r.created_at)]; })));
  }

  /* ================= boot ================= */
  window.addEventListener('hashchange', function () { if (S) { closeAllModals(); render(); } });
  setInterval(function () {
    if (!S || modals.length || document.hidden || busy) return;
    if (document.activeElement && /INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName)) return;
    api('state', {}, true).then(render).catch(function () { });
  }, 60000);
  document.addEventListener('visibilitychange', function () { if (!document.hidden && S && !modals.length) api('state', {}, true).then(render).catch(function () { }); });

  if (DEMO) demoSeed();
  if (!token) renderLogin();
  else api('state').then(function () { render(); }).catch(function (e) { if (token) { $app.innerHTML = '<div class="boot">' + esc(e.message) + ' <button class="btn" onclick="location.reload()">Retry</button></div>'; } else renderLogin(e.message); });
})();
