/* Royal Infra Projects - Task Planning & Monitoring (front end) */
(function () {
  'use strict';
  // In live mode the business logic runs on the server, so only these constants are needed here.
  var CORE = window.Core || {"OPEN":["Not Started","In Progress","On Hold"],"STATUSES":["Not Started","In Progress","On Hold","Completed","Verified","Cancelled"],"PRIORITIES":["Low","Normal","High","Emergency"],"CATEGORIES":["Site Work","Civil","Electrical","Plumbing","Material / Procurement","Machinery","Safety","Quality","Labour","Billing / Accounts","Approvals / Liaison","Client","Other"],"ROLES":{"owner":"Owner · Planner & Execution Officer","manager":"Plan & Execute · Responsible","planner":"Planner (changes need approval)","executor":"Ground-level Execution","visitor":"Visitor · view only"}};
  var FORCE_DEMO = /[?&]demo\b/.test(location.search);
  var API_URL = FORCE_DEMO ? '' : ((window.RIP_CONFIG || {}).API_URL || '').trim();
  var DEMO = !API_URL;
  var TOKEN_KEY = DEMO ? 'rip_demo_token' : 'rip_token';
  var VTOKEN_KEY = TOKEN_KEY + '_visitor';
  var token = ssGet(VTOKEN_KEY) || lsGet(TOKEN_KEY);
  var S = null;                 // server state
  var busy = 0;
  var lastCounts = null;
  var $app = document.getElementById('app');
  var baseTitle = document.title;
  var ui = {
    tasks: { q: '', project: '', who: '', sub: '', status: 'open', priority: '', overdue: false },
    seq: { project: '', order: null, reason: '', tab: 'plan' },
    reports: { tab: 'auto', autoDate: '', who: '', project: '', from: '', to: '' },
    perf: { range: 'month' },
    work: { who: '', calStart: 0 },
    summary: { period: 'today', from: '', to: '', data: null, key: '' },
    reads: { who: '', project: '', sub: '', from: '', to: '', rec: '', q: '', sel: {}, open: {} },
    bc: { tpl: 'team', project: '', text: '' },
    today: { date: '', draft: null, draftKey: '' },
    res: { kind: 'gantt', start: '', project: '', by: 'resource', span: 14, avail: 'supervisor', issues: false },
    mat: { tab: 'stock', project: '', all: false },
    ins: { project: '', sort: 'slip', data: null, at: 0, key: '' },
    pay: { data: null, at: 0, err: '', loading: false }
  };

  /* ================= utilities ================= */
  function lsGet(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function lsSet(k, v) { try { if (v == null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch (e) { } }
  function ssGet(k) { try { return sessionStorage.getItem(k); } catch (e) { return null; } }
  function ssSet(k, v) { try { if (v == null) sessionStorage.removeItem(k); else sessionStorage.setItem(k, v); } catch (e) { } }
  function esc(v) { return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function $(sel, root) { return (root || document).querySelector(sel); }
  function $$(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }
  function now() { return Date.now(); }
  function ms(iso) { return iso ? Date.parse(iso) : NaN; }
  function dayStart(t) { var d = new Date(t); d.setHours(0, 0, 0, 0); return d.getTime(); }
  var dtf = new Intl.DateTimeFormat('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  var df = new Intl.DateTimeFormat('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
  var dfs = new Intl.DateTimeFormat('en-IN', { day: '2-digit', month: 'short' });
  var wdf = new Intl.DateTimeFormat('en-IN', { weekday: 'short' });
  var mf = new Intl.DateTimeFormat('en-IN', { month: 'long', year: 'numeric' });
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
  function p2(n) { return (n < 10 ? '0' : '') + n; }
  function toLocalInput(iso) {
    if (!iso) return '';
    var d = new Date(iso); if (isNaN(d)) return '';
    return d.getFullYear() + '-' + p2(d.getMonth() + 1) + '-' + p2(d.getDate()) + 'T' + p2(d.getHours()) + ':' + p2(d.getMinutes());
  }
  function fromLocalInput(v) { if (!v) return ''; var d = new Date(v); return isNaN(d) ? '' : d.toISOString(); }
  function dateStr(t) { var d = new Date(t); return d.getFullYear() + '-' + p2(d.getMonth() + 1) + '-' + p2(d.getDate()); }
  function todayStr(offsetDays) { var d = new Date(); d.setDate(d.getDate() + (offsetDays || 0)); return dateStr(d.getTime()); }
  function toast(msg, bad) {
    var t = document.getElementById('toast');
    t.textContent = msg; t.className = 'toast show' + (bad ? ' bad' : '');
    clearTimeout(toast._t); toast._t = setTimeout(function () { t.className = 'toast'; }, 3600);
  }
  function setBusy(d) {
    busy += d;
    var el = document.querySelector('.loading-bar');
    if (busy > 0 && !el) { el = document.createElement('div'); el.className = 'loading-bar'; document.body.appendChild(el); }
    if (busy <= 0 && el) el.remove();
  }

  /* ================= data helpers ================= */
  function me() { return S.me; }
  function role() { return S ? S.me.role : ''; }
  function isTop() { return role() === 'owner'; }
  function canPlan() { return role() === 'owner' || role() === 'manager'; }
  function isVisitor() { return role() === 'visitor' || role() === 'monitor'; }   // read-only logins (no changes allowed)
  function isMonitor() { return role() === 'monitor'; }                            // Special Visitor & Monitor: sees the whole team, read-only
  function seeTeam() { return canPlan() || isMonitor(); }
  function canSchedule() { var r = role(); return r === 'owner' || r === 'manager' || r === 'planner'; }   // Resource Planner editors
  function isPlanner() { return role() === 'planner'; }
  function isExecutor() { return role() === 'executor'; }
  function user(id) { for (var i = 0; i < S.users.length; i++) if (S.users[i].id === id) return S.users[i]; return null; }
  function uname(id) { var u = user(id); return u ? u.name : (id || '—'); }
  function project(id) { for (var i = 0; i < S.projects.length; i++) if (S.projects[i].id === id) return S.projects[i]; return null; }
  function pname(id) { var p = project(id); return p ? p.name : '—'; }
  function sub(id) { for (var i = 0; i < S.subcontractors.length; i++) if (S.subcontractors[i].id === id) return S.subcontractors[i]; return null; }
  function subname(id) { var x = sub(id); return x ? x.name : ''; }
  function task(id) { for (var i = 0; i < S.tasks.length; i++) if (S.tasks[i].id === id) return S.tasks[i]; return null; }
  function idsOf(v) { return String(v || '').split(',').map(function (x) { return x.trim(); }).filter(Boolean); }
  function asgIds(t) { var a = idsOf(t.assignees); return a.length ? a : (t.assignee ? [t.assignee] : []); }
  function isMineT(t, uid) { return asgIds(t).indexOf(uid) >= 0; }
  function anamesIds(v) { return idsOf(v).map(uname).join(', ') || '—'; }
  function anames(t) { return asgIds(t).map(uname).join(', ') || '—'; }
  function respMap(t) { try { var m = JSON.parse(t.responses || '{}'); return m && typeof m === 'object' ? m : {}; } catch (e) { return {}; } }
  function respStatus(t, uid) {
    var r = respMap(t)[uid];
    if (r && r.s) return r.s;
    if (t.status !== 'Not Started') return 'confirmed';
    if (!t.responses && t.acknowledged_at && asgIds(t).length === 1) return 'confirmed';
    return 'pending';
  }
  function needConfirm(t) { return isOpen(t) && isMineT(t, me().id) && respStatus(t, me().id) === 'pending'; }
  function istToday() { return new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10); }
  function isOpen(t) { return CORE.OPEN.indexOf(t.status) >= 0; }
  function isDone(t) { return t.status === 'Completed' || t.status === 'Verified'; }
  function isOverdue(t) { return isOpen(t) && t.due_at && ms(t.due_at) < now(); }
  function staff() { return S.users.filter(function (u) { return u.active && u.role !== 'visitor' && u.role !== 'monitor' && !u.hidden; }); }
  function activeProjects() { return S.projects.filter(function (p) { return p.active; }); }
  function approvedSubs() { return S.subcontractors.filter(function (x) { return x.status === 'approved' && x.active; }); }
  function supervisorOf(t) { var x = t.subcontractor_id ? sub(t.subcontractor_id) : null; return x ? x.supervisor : ''; }
  function canAct(t) { return !isVisitor() && (canPlan() || isMineT(t, me().id) || supervisorOf(t) === me().id); }
  function roleName(r) { return (S.roles || CORE.ROLES)[r] || r; }
  function approverNames(r) { var n = S.users.filter(function (u) { return u.role === r && u.active; }).map(function (u) { return u.name.split(' ')[0]; }); return n.join(' / ') || (r === 'owner' ? 'Owner' : 'Manager'); }
  // a chained task ("starts after the previous task is completed") counts its time from when its clock started
  function isChained(t) { return t.start_rule === 'after'; }
  function isWaiting(t) { return isChained(t) && !t.planned_start && isOpen(t); }
  function clockStart(t) { var a0 = ms(t.assigned_at || t.created_at); return isChained(t) && t.planned_start ? Math.max(a0, ms(t.planned_start)) : a0; }
  function responseMs(t) { var a = ms(t.acknowledged_at || t.started_at); return isNaN(a) ? null : Math.max(0, a - clockStart(t)); }
  function resolutionMs(t) { var c = ms(t.completed_at); return isNaN(c) ? null : Math.max(0, c - clockStart(t)); }
  function durHText(h) { h = Number(h) || 0; return h >= 24 && h % 24 === 0 ? (h / 24) + ' day' + (h === 24 ? '' : 's') : h + ' h'; }
  function clockFmt(msv) {
    var s0 = Math.max(0, Math.floor(Math.abs(msv) / 1000)), d = Math.floor(s0 / 86400), h = Math.floor(s0 % 86400 / 3600), m = Math.floor(s0 % 3600 / 60), sec = s0 % 60;
    return (d ? d + 'd ' : '') + p2(h) + ':' + p2(m) + ':' + p2(sec);
  }
  /** Live countdown chip for an open task (updated every second by tickClocks). */
  function clockHtml(t) {
    if (!isOpen(t)) return '';
    if (isWaiting(t)) { var pd = task(t.depends_on); return '<span class="clk wait" title="Starts automatically when the previous task is completed">⏳ waits for ' + esc(pd ? pd.code : 'previous task') + ' · ' + durHText(t.dur_h) + '</span>'; }
    if (!t.due_at) return '';
    return '<span class="clk" data-due="' + ms(t.due_at) + '"></span>';
  }
  function tickClocks() {
    var n = now();
    $$('[data-due]').forEach(function (el) {
      var left = Number(el.getAttribute('data-due')) - n, over = left < 0;
      el.className = 'clk ' + (over ? 'over' : left < 864e5 ? 'soon' : 'run');
      el.textContent = (over ? '⚠ ' : '⏱ ') + clockFmt(left) + (over ? ' over' : ' left');
    });
    $$('[data-eta]').forEach(function (el) { el.textContent = clockFmt(Number(el.getAttribute('data-eta')) - n); });
    $$('[data-ago]').forEach(function (el) { var s0 = Math.round((n - Number(el.getAttribute('data-ago'))) / 1000); el.textContent = s0 < 5 ? 'just now' : s0 < 90 ? s0 + 's ago' : Math.round(s0 / 60) + 'm ago'; });
    var ld = $('#liveDot'); if (ld && lastSync) ld.classList.toggle('off', n - lastSync > 120000);
  }
  setInterval(tickClocks, 1000);
  function onTime(t) { return isDone(t) && (!t.due_at || ms(t.completed_at) <= ms(t.due_at)); }
  function avg(a) { return a.length ? a.reduce(function (x, y) { return x + y; }, 0) / a.length : null; }
  function pct(x) { return x == null ? '—' : Math.round(x * 100) + '%'; }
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
  function pendingFor() { return (S.requests || []).filter(function (q) { return q.status === 'pending' && (isTop() || (role() === 'manager' && q.approver_role === 'manager')); }); }
  function pendingVisitors() { return (S.visitors || []).filter(function (v) { return v.status === 'pending'; }); }

  /* ================= API ================= */
  function demoEnv() {
    return {
      store: {
        load: function (t) { try { return JSON.parse(lsGet('rip_demo_' + t) || '[]'); } catch (e) { return []; } },
        save: function (t, rows) { lsSet('rip_demo_' + t, JSON.stringify(rows)); }
      },
      files: {
        save: function (b64, mime) { var id = 'demo' + String(Math.random()).slice(2, 12) + Date.now().toString(36); lsSet('rip_demo_img_' + id, 'data:' + mime + ';base64,' + b64); return id; },
        load: function (id) { return lsGet('rip_demo_img_' + id) || ''; },
        remove: function (id) { lsSet('rip_demo_img_' + id, null); }
      },
      uid: function () { return (crypto.randomUUID ? crypto.randomUUID() : String(Math.random()).slice(2) + Date.now()).replace(/-/g, ''); }
    };
  }
  function demoReset() {
    Object.keys((window.Core || { TABLES: {} }).TABLES).forEach(function (t) { lsSet('rip_demo_' + t, null); }); lsSet('rip_demo_version', null);
    try { Object.keys(localStorage).filter(function (k) { return k.indexOf('rip_demo_img_') === 0; }).forEach(function (k) { localStorage.removeItem(k); }); } catch (e) { }
  }
  function demoSeed() {
    if (lsGet('rip_demo_version') === '12') return;
    demoReset();
    var env = demoEnv();
    Core.setup(env.store, [
      { id: 'ap', name: 'Avadh R Patel', role: 'owner', title: 'General Manager - Sales & Executions', phone: '+919999900001', email: 'ap@example.com', password: 'demo' },
      { id: 'hp', name: 'Harshal D Patel', role: 'manager', title: 'General Manager - Operations & Resource', phone: '+919999900002', email: 'hp@example.com', password: 'demo' },
      { id: 'ss', name: 'Sahil Sudani', role: 'planner', title: 'Assistant Manager - Operations', phone: '+919999900003', email: 'ss@example.com', password: 'demo' },
      { id: 'mp', name: 'Mahendra Parmar (Montu)', role: 'executor', title: 'Site In-charge', phone: '+919999900004', email: 'mp@example.com', password: 'demo' },
      { id: 'visitor', name: 'Visitor', role: 'visitor', title: 'Review / Monitoring (view only)', password: 'demo' },
      { id: 'kecl', name: 'Tracker', role: 'monitor', title: 'Special Visitor & Monitor (read-only)', password: 'demo' }
    ], env, { wa_group: 'https://chat.whatsapp.com/DEMOGROUP' }, [   // demo pay plans (sample figures only)
      { user_id: 'ss', scheme: 'increment', base: 25000, step: 500, base_month: new Date(Date.now() - 32 * 864e5).toISOString().slice(0, 7) },
      { user_id: 'mp', scheme: 'fixed_bonus', base: 15000, bonus_min: 500, bonus_max: 1000 },
      { user_id: 'hp', scheme: 'profit_share', share_min: 30, share_max: 40 }
    ]);
    var demoUsers = env.store.load('users'); demoUsers.forEach(function (u) { u.must_change = ''; }); env.store.save('users', demoUsers);
    var call = function (a, d, tk) { return Core.handle({ action: a, data: d, token: tk }, env); };
    var A = call('login', { userid: 'ap', password: 'demo' }).token;
    var H = call('login', { userid: 'hp', password: 'demo' }).token;
    var SS = call('login', { userid: 'ss', password: 'demo' }).token;
    var M = call('login', { userid: 'mp', password: 'demo' }).token;
    call('saveProject', { name: 'Sample Site - 66kV Substation', location: 'Sanand' }, A);
    var st = call('state', {}, A).state, pid = st.projects[1].id, gid = st.projects[0].id;
    call('saveSubcontractor', { name: 'Shree Ganesh Civil Works', trade: 'Civil', phone: '', supervisor: 'mp' }, H);
    var subId = call('state', {}, A).state.subcontractors[0].id;
    var H1 = 3600e3, n = now(), iso = function (o) { return new Date(n + o).toISOString(); };
    var mk = function (d, tk) { return call('saveTask', d, tk || A).task; };
    var t1 = mk({ title: 'Site survey & layout marking', project_id: pid, category: 'Site Work', priority: 'High', assignee: 'ss', planned_start: iso(-72 * H1), due_at: iso(-30 * H1), description: 'Total station survey and layout as per drawing R2.' });
    var t2 = mk({ title: 'Excavation for foundations', project_id: pid, category: 'Civil', priority: 'Normal', assignee: 'mp', subcontractor_id: subId, depends_on: t1.id, planned_start: iso(-20 * H1), due_at: iso(48 * H1) });
    var t3 = mk({ title: 'PCC below foundations', project_id: pid, category: 'Civil', priority: 'Normal', assignee: 'mp', subcontractor_id: subId, depends_on: t2.id, start_rule: 'after', dur_h: 36 });
    mk({ title: 'Foundation bolt fixing & alignment', project_id: pid, category: 'Civil', priority: 'High', assignees: ['mp', 'hp'], depends_on: t3.id, start_rule: 'after', dur_h: 48 });
    var t4 = mk({ title: 'Cement & steel procurement', project_id: pid, category: 'Material / Procurement', priority: 'High', assignee: 'hp', due_at: iso(-5 * H1) });
    mk({ title: 'Transformer delivery inspection', project_id: pid, category: 'Quality', priority: 'Normal', assignee: 'ap', due_at: iso(6 * H1) });
    mk({ title: 'Labour licence renewal', project_id: gid, category: 'Approvals / Liaison', priority: 'Low', assignee: 'ss', due_at: iso(10 * 24 * H1) });
    call('taskAction', { id: t1.id, op: 'start' }, SS);
    call('taskAction', { id: t1.id, op: 'complete', note: 'Layout completed and checked with client engineer.' }, SS);
    call('taskAction', { id: t2.id, op: 'start' }, M);
    call('addUpdate', { id: t2.id, note: '40% excavated, JCB on site.', progress: 40 }, M);
    call('taskAction', { id: t4.id, op: 'start' }, H);
    mk({ title: 'Dewatering pump breakdown at pit 3', project_id: pid, category: 'Machinery', priority: 'Emergency', assignee: 'mp', due_at: iso(4 * H1), description: 'Pump stopped; water level rising.' }, M);
    call('saveTask', { title: 'Cable trench marking for 11kV feeders', project_id: pid, category: 'Electrical', assignee: 'mp', due_at: iso(72 * H1) }, SS);
    call('saveTask', { id: t4.id, title: 'Cement & steel procurement', project_id: pid, category: 'Material / Procurement', priority: 'Emergency', assignee: 'hp', due_at: iso(-5 * H1), reason: 'Supplier delay is stopping the foundation work' }, SS);
    call('saveSubcontractor', { name: 'Om Earthing Solutions', trade: 'Earthing', supervisor: 'mp' }, M);
    call('saveReport', { date: todayStr(-1), project_id: pid, work_done: 'Layout marking completed. Excavation started.', manpower: '1 JCB, 8 labour', materials: 'Lime 10 bags', issues: '', next_plan: 'Continue excavation', weather: 'Clear' }, SS);
    call('saveReport', { date: todayStr(-1), project_id: pid, work_done: 'Excavation F1-F6.', manpower: '6 labour', materials: '', issues: 'Pump breakdown at pit 3', next_plan: 'Repair pump', weather: 'Clear' }, M);
    call('saveSubcontractor', { name: 'Sujitbhai Cable', trade: 'HDD / cable laying', phone: '+919999900011', supervisor: 'mp' }, H);
    call('saveSubcontractor', { name: 'Mahesh Overhead', trade: 'Overhead line', phone: '+919999900012', supervisor: 'mp' }, H);
    var subs2 = call('state', {}, A).state.subcontractors, cab = subs2.filter(function (x) { return x.name === 'Sujitbhai Cable'; })[0].id, ovh = subs2.filter(function (x) { return x.name === 'Mahesh Overhead'; })[0].id;
    call('saveReading', { date: todayStr(), project_id: pid, subcontractor_id: cab, activity: 'Cable laying – HDD', location: 'Location A', location_to: 'Location B', from_val: '0', to_val: '240', unit: 'm', details: '6 Open + 10 Loop', images: [] }, M);
    call('saveReading', { date: todayStr(), project_id: pid, subcontractor_id: ovh, activity: 'Switch / tapping work', location: 'X location', details: 'AB Switch & Tapping added by Montu', images: [] }, SS);
    call('taskAction', { id: t1.id, op: 'verify', rating: 4 }, A);
    mk({ title: 'HT line stringing – span 4 to 9', project_id: pid, category: 'Electrical', priority: 'High', assignees: ['hp', 'ss'], due_at: iso(60 * H1), description: 'Joint work of Harshal and Sahil.' });
    mk({ title: 'Earthing pit & tape laying', project_id: pid, category: 'Electrical', priority: 'Normal', assignees: ['ss', 'mp'], due_at: iso(100 * H1) });
    // v1.4 samples: machines & crews, resource plan, morning updates, accepted monitoring notice
    call('saveResource', { kind: 'machine', name: 'JCB 3DX', capacity: 1 }, H);
    call('saveResource', { kind: 'machine', name: 'Hydra crane 14T', capacity: 1 }, H);
    call('saveResource', { kind: 'machine', name: 'Tractor + auger', capacity: 1 }, H);
    call('saveResource', { kind: 'crew', name: 'Line gang A', capacity: 8, unit: 'men' }, H);
    call('saveResource', { kind: 'crew', name: 'Civil labour', capacity: 10, unit: 'men' }, H);
    var rs = call('state', {}, A).state.resources, rid = function (nm) { return rs.filter(function (x) { return x.name === nm; })[0].id; };
    var ts = call('state', {}, A).state.tasks, tid = function (re) { return ts.filter(function (x) { return re.test(x.title); })[0].id; };
    var tEx = tid(/Excavation/), tStr = tid(/stringing/), tEar = tid(/Earthing pit/), tTr = tid(/procurement/);
    var al = function (dd, t, k, r, q, note) { call('saveAllocation', { date: todayStr(dd), task_id: t, kind: k, ref_id: r, qty: q || 1, note: note || '' }, H); };
    al(0, tEx, 'machine', rid('JCB 3DX')); al(0, tTr, 'machine', rid('JCB 3DX'), 1, 'after 3 pm'); al(1, tEx, 'machine', rid('JCB 3DX'));
    al(0, tStr, 'machine', rid('Hydra crane 14T')); al(2, tEar, 'machine', rid('Tractor + auger'));
    al(0, tStr, 'crew', rid('Line gang A'), 8); al(0, tEx, 'crew', rid('Civil labour'), 6); al(1, tEx, 'crew', rid('Civil labour'), 12); al(1, tStr, 'crew', rid('Line gang A'), 4);
    call('saveAllocation', { date: todayStr(2), repeat_to: todayStr(6), task_id: tStr, kind: 'crew', ref_id: rid('Line gang A'), qty: 6 }, H);
    call('saveCheckin', { general: { status: 'normal,arrived,material', note: 'Team of 8 reached site at 8:30', eta: '' }, items: [{ task_id: tEx, status: 'arrived,working', note: 'F7–F9 today', eta: '6 PM' }, { task_id: tEar, status: 'planned', note: 'Pits 4-6 after lunch' }] }, M);
    call('saveCheckin', { general: { status: 'normal,waiting', note: 'UGVCL staff will come for shutdown', eta: '2 PM' }, items: [{ task_id: tStr, status: 'material,waiting', note: 'Stringing after shutdown', eta: '2 PM' }] }, H);
    call('ackPolicy', {}, H);
    // v1.7 demo: materials, a purchase, stock, a pause, punch points, day rates (made-up figures)
    var S2 = call('login', { userid: 'ss', password: 'demo' }).token, M2 = call('login', { userid: 'mp', password: 'demo' }).token, pid0 = ts.filter(function (x) { return x.id === tStr; })[0].project_id;
    [['ACSR Dog conductor', 'km', 'Conductor', 48000, 2], ['PSC pole 9 m', 'nos', 'Pole', 3200, 10], ['GI earthing pipe 40 mm', 'nos', 'Pipe', 650, 20], ['Disc insulator 70 kN', 'nos', 'Hardware', 420, 30]].forEach(function (x) { call('saveMaterial', { name: x[0], unit: x[1], category: x[2], rate: x[3], min_qty: x[4] }, S2); });
    var mats = call('state', {}, A).state.plan.materials, mid = function (re) { return mats.filter(function (x) { return re.test(x.name); })[0].id; };
    call('adjustStock', { project_id: pid0, m: mid(/pole/), qty: 24, note: 'Opening stock' }, H); call('adjustStock', { project_id: pid0, m: mid(/insulator/), qty: 60, note: 'Opening stock' }, H);
    call('saveNeeds', { task_id: tStr, items: [{ m: mid(/ACSR/), qty: 6 }, { m: mid(/insulator/), qty: 48 }] }, S2);
    call('saveNeeds', { task_id: tEar, items: [{ m: mid(/GI/), qty: 16 }] }, S2);
    var pr1 = call('savePurchase', { project_id: pid0, task_id: tStr, supplier: 'Demo Cables Pvt Ltd', need_by: todayStr(3), items: [{ m: mid(/ACSR/), qty: 6, rate: 47500 }] }, H);
    call('decidePurchase', { id: pr1.id, decision: 'approve' }, A); call('receiveMaterial', { purchase_id: pr1.id, items: [{ m: mid(/ACSR/), qty: 2 }], ref: 'CH-1024' }, H);
    call('savePurchase', { project_id: pid0, task_id: tEar, supplier: '', need_by: todayStr(4), items: [{ m: mid(/GI/), qty: 16, rate: 640 }] }, M2);
    call('issueMaterial', { task_id: tStr, items: [{ m: mid(/insulator/), qty: 12 }] }, H);
    call('pauseTask', { id: tTr, cause: 'row', note: 'KECL has not given the work front near the RHS – their engineer to confirm' }, H);
    call('saveDelay', { task_id: tStr, kind: 'punch', note: 'Jumper at location 12 to be tightened' }, H);
    call('saveDelay', { task_id: tStr, kind: 'punch', note: 'Danger boards at 3 poles' }, H);
    call('saveRate', { kind: 'supervisor', ref_id: 'mp', rate: 900 }, H); call('saveRate', { kind: 'supervisor', ref_id: 'hp', rate: 1500 }, H);
    rs.forEach(function (r) { call('saveRate', { kind: r.kind, ref_id: r.id, rate: r.kind === 'crew' ? 550 : 6000 }, H); });
    lsSet('rip_demo_sessions', '[]');
    lsSet('rip_demo_version', '12');
  }
  var READ_ONLY = ['state', 'counts', 'history', 'getImages', 'summary', 'siteHistory', 'exportTasks', 'ping', 'insights'];
  function netCall(action, data, retries) {
    var ctl = window.AbortController ? new AbortController() : null, timer = setTimeout(function () { if (ctl) ctl.abort(); }, 45000);
    return fetch(API_URL, { method: 'POST', body: JSON.stringify({ action: action, data: data || {}, token: token }), redirect: 'follow', signal: ctl ? ctl.signal : undefined })
      .then(function (r) { clearTimeout(timer); if (!r.ok) throw new Error('Server error ' + r.status); return r.json(); })
      .catch(function (e) {
        clearTimeout(timer);
        if (retries > 0 && navigator.onLine !== false) return new Promise(function (res) { setTimeout(res, 1500); }).then(function () { return netCall(action, data, retries - 1); });
        if (navigator.onLine === false) throw new Error('You are offline. Check mobile data / Wi-Fi and try again.');
        throw new Error(e && e.name === 'AbortError' ? 'The server is taking too long. Please try again.' : /fetch|network|Server error|Load failed/i.test(e.message) ? 'Cannot reach the server. Check internet connection.' : e.message);
      });
  }
  var CACHE_KEY = 'rip_cache';
  function saveCache() {
    if (DEMO || !S || !token || role() === 'visitor') return;
    try { var str = JSON.stringify({ t: token.slice(0, 16), at: Date.now(), s: S }); if (str.length < 3e6) localStorage.setItem(CACHE_KEY, str); } catch (e) { }
  }
  function loadCache() {
    try { var c = JSON.parse(localStorage.getItem(CACHE_KEY) || 'null'); if (c && token && c.t === token.slice(0, 16) && Date.now() - c.at < 7 * 864e5) return c.s; } catch (e) { }
    return null;
  }
  function api(action, data, quiet) {
    if (!quiet) setBusy(1);
    var p;
    if (DEMO) {
      p = new Promise(function (res) { setTimeout(function () { res(JSON.parse(JSON.stringify(Core.handle({ action: action, data: data || {}, token: token }, demoEnv())))); }, 120); });
    } else {
      p = netCall(action, data, READ_ONLY.indexOf(action) >= 0 ? 1 : 0);
    }
    return p.then(function (res) {
      if (!quiet) setBusy(-1);
      if (!res.ok) {
        if (res.error === 'SESSION_EXPIRED') { localLogout(ssGet(VTOKEN_KEY) ? 'Your visitor access has ended. Log in again and ask the Owner to approve.' : 'Your session has expired. Please log in again.'); throw new Error('Session expired'); }
        if (res.error === 'PENDING_APPROVAL') { renderWaiting(); var e1 = new Error('PENDING_APPROVAL'); e1.silent = true; throw e1; }
        if (res.error === 'ACCESS_REJECTED') { localLogout('Access was not approved by the Owner.'); throw new Error('Access rejected'); }
        if (res.error === 'PASSWORD_CHANGE_REQUIRED') { if (S) S.me.must_change = true; forceChangePassword(); throw new Error('Please set your new password first'); }
        throw new Error(res.error || 'Unknown error');
      }
      if (res.state) { S = res.state; saveCache(); lastSync = Date.now(); }
      return res;
    }, function (e) { if (!quiet) setBusy(-1); throw e; });
  }
  function clearToken() { lsSet(CACHE_KEY, null); token = null; lsSet(TOKEN_KEY, null); ssSet(VTOKEN_KEY, null); ssSet(VTOKEN_KEY + '_code', null); }
  function localLogout(msg) { clearToken(); S = null; lastCounts = null; document.title = baseTitle; closeAllModals(); renderLogin(msg); }

  /* ================= modal ================= */
  var modals = [];
  function openModal(opts) {
    var ov = document.createElement('div');
    ov.className = 'overlay' + (opts.locked ? ' locked' : '');
    ov.innerHTML = '<div class="modal ' + (opts.wide ? 'wide' : '') + '" role="dialog" aria-modal="true">' +
      '<div class="modal-head"><h2>' + opts.title + '</h2><button class="modal-close" aria-label="Close">×</button></div>' +
      '<form novalidate><div class="modal-body"><div class="err hidden"></div>' + opts.body + '</div>' +
      (opts.foot !== false ? '<div class="modal-foot">' + (opts.foot || '<button type="button" class="btn" data-close>Cancel</button><button class="btn primary" type="submit">' + (opts.submit || 'Save') + '</button>') + '</div>' : '') +
      '</form></div>';
    document.body.appendChild(ov);
    document.body.style.overflow = 'hidden';
    var m = { el: ov, form: $('form', ov), close: function () { ov.remove(); var i = modals.indexOf(m); if (i >= 0) modals.splice(i, 1); if (!modals.length) document.body.style.overflow = ''; if (opts.onClose) opts.onClose(); if (!modals.length) catchUp(); } };
    modals.push(m);
    $('.modal-close', ov).onclick = m.close;
    $$('[data-close]', ov).forEach(function (b) { b.onclick = m.close; });
    if (opts.locked) $('.modal-close', ov).classList.add('hidden');
    ov.addEventListener('mousedown', function (e) { if (e.target === ov && !opts.locked) m.close(); });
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
    var first = $('input:not([type=hidden]):not([readonly]),select,textarea', ov); if (first && !opts.noFocus) setTimeout(function () { first.focus(); }, 30);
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

  /* ================= login / visitor waiting ================= */
  var brandHtml = '<div class="brand brand-login"><img class="brand-logo" src="brand-logo.png" alt="Royal Infra Projects" width="600" height="395"><div class="brand-sub">Task Monitor · Internal, staff only</div></div>';
  function renderLogin(msg, prefill) {
    stopWaiting();
    $app.innerHTML =
      '<div class="login-wrap"><div class="login-card">' + brandHtml +
      '<h1>Task Monitor</h1><p class="muted" style="margin:0 0 18px">Sign in with your user ID and password.</p>' +
      (DEMO ? '<div class="note-box"><b>Demo mode</b> – sample data in this browser only. User IDs <b>ap</b>, <b>hp</b>, <b>ss</b>, <b>mp</b>, <b>visitor</b> · password <b>demo</b>.</div>' : '') +
      '<form id="loginForm"><div class="err ' + (msg ? '' : 'hidden') + '">' + esc(msg || '') + '</div>' +
      '<label class="f"><span>Your e-mail (this is your User ID)</span><input type="text" name="userid" autocomplete="username" autocapitalize="off" spellcheck="false" value="' + esc(prefill || '') + '" required></label>' +
      '<label class="f"><span>Password</span><input type="password" name="password" autocomplete="current-password" required></label>' +
      '<label class="chk" style="margin:-4px 0 12px"><input type="checkbox" id="showpw"> Show password</label>' +
      '<label class="f hidden" id="vname"><span class="req">Your name &amp; organisation</span><input type="text" name="visitor_name" maxlength="80" placeholder="e.g. R. Shah – Client PMC"></label>' +
      '<button class="btn primary block" type="submit">Sign in</button></form>' +
      '<p class="small muted" style="margin:18px 0 0;text-align:center"><a href="/">← Back to royalinfraprojects.com</a></p>' +
      '</div></div>';
    var f = $('#loginForm');
    $('#showpw').onchange = function () { f.password.type = this.checked ? 'text' : 'password'; };
    var toggleV = function () { $('#vname').classList.toggle('hidden', f.userid.value.trim().toLowerCase() !== 'visitor'); };
    f.userid.oninput = toggleV; toggleV();
    (f.userid.value ? f.password : f.userid).focus();
    f.onsubmit = function (e) {
      e.preventDefault();
      var btn = $('button', f); btn.disabled = true; btn.textContent = 'Signing in…';
      var uid = f.userid.value;
      if (uid.trim().toLowerCase() !== 'visitor') askAlerts();
      api('login', { userid: uid, password: f.password.value, visitor_name: f.visitor_name.value }).then(function (r) {
        if (r.pending) {
          token = r.token; ssSet(VTOKEN_KEY, token); ssSet(VTOKEN_KEY + '_code', r.code);
          renderWaiting();
          return;
        }
        token = r.token; lsSet(TOKEN_KEY, token);
        if (!location.hash) location.hash = '#dashboard';
        render();
      }).catch(function (err) {
        if (err.message === 'VISITOR_NAME_REQUIRED') { renderLogin('Please enter your name and organisation so the Owner knows who is requesting access.', uid); $('#vname').classList.remove('hidden'); return; }
        renderLogin(err.message, uid);
      });
    };
  }
  var waitTimer = null;
  function stopWaiting() { if (waitTimer) { clearInterval(waitTimer); waitTimer = null; } }
  function renderWaiting() {
    if (waitTimer) return;
    var code = ssGet(VTOKEN_KEY + '_code') || '—';
    $app.innerHTML = '<div class="login-wrap"><div class="login-card" style="text-align:center">' + brandHtml +
      '<div class="spinner"></div><h1>Waiting for approval</h1>' +
      '<p class="muted">Your view-only access request has been sent to <b>Avadh R Patel</b>. This page opens automatically once approved.</p>' +
      '<div class="code-box">Request code <b>' + esc(code) + '</b></div>' +
      '<p class="small muted">Tell Avadh this code so he can identify your request. Access ends when you close this tab.</p>' +
      '<button class="btn" id="cancelWait">Cancel request</button></div></div>';
    $('#cancelWait').onclick = function () { stopWaiting(); api('logout', {}, true).catch(function () { }).then(function () { localLogout(); }); };
    waitTimer = setInterval(function () {
      api('state', {}, true).then(function () { stopWaiting(); location.hash = '#dashboard'; render(); toast('Access approved – view only'); })
        .catch(function (e) { if (!e.silent) stopWaiting(); });
    }, 6000);
  }

  /* ================= shell ================= */
  // Grouped and trimmed per role so nobody sees pages they do not need (v1.5)
  var NAV = [
    { id: 'dashboard', label: 'Dashboard', ic: '▦', who: 'all', grp: 'Daily' },
    { id: 'today', label: 'Today\'s Plan', ic: '☀', who: 'team', grp: 'Daily' },
    { id: 'mywork', label: 'My Work', ic: '◷', who: 'staff', grp: 'Daily' },
    { id: 'tasks', label: 'Tasks', ic: '☰', who: 'all', grp: 'Daily' },
    { id: 'emergency', label: 'Emergency', ic: '⚠', who: 'all', grp: 'Daily' },
    { id: 'reports', label: 'Daily Reports', ic: '✎', who: 'team', grp: 'Daily' },
    { id: 'notifications', label: 'Notifications', ic: '🔔', who: 'staff', grp: 'Daily' },
    { id: 'resources', label: 'Resource Planner', ic: '▤', who: 'sched', grp: 'Planning' },
    { id: 'materials', label: 'Materials & Purchases', ic: '📦', who: 'staff', grp: 'Planning' },
    { id: 'insights', label: 'Task Insights', ic: '📊', who: 'cost', grp: 'Planning' },
    { id: 'approvals', label: 'Approvals', ic: '✓', who: 'staff', grp: 'Planning', onlyIf: 'approvals' },
    { id: 'sequence', label: 'Sequence Plan', ic: '⇅', who: 'all', grp: 'Planning', adv: true },
    { id: 'eta', label: 'Live Completion', ic: '⏱', who: 'all', grp: 'Planning', adv: true },
    { id: 'readings', label: 'Readings', ic: '⌖', who: 'team', grp: 'Records' },
    { id: 'subs', label: 'Sub-contractors', ic: '⚒', who: 'team', grp: 'Records' },
    { id: 'attendance', label: 'Attendance', ic: '✓', who: 'team', grp: 'Records' },
    { id: 'performance', label: 'Performance', ic: '◔', who: 'team', grp: 'Records' },
    { id: 'training', label: 'Training', ic: '🎓', who: 'team', grp: 'Records' },
    { id: 'broadcast', label: 'WhatsApp', ic: '✆', who: 'plan', grp: 'Owner & admin' },
    { id: 'pay', label: 'Pay & Incentives', ic: '₹', who: 'owner', grp: 'Owner & admin' },
    { id: 'summary', label: 'Print Summary', ic: '⎙', who: 'owner', grp: 'Owner & admin' },
    { id: 'access', label: 'Visitor Access', ic: '⚿', who: 'owner', grp: 'Owner & admin' },
    { id: 'admin', label: 'Admin', ic: '⚙', who: 'owner', grp: 'Owner & admin' }
  ];
  function navAllowed(n) {
    var ok = n.who === 'all' || (n.who === 'staff' && !isVisitor()) || (n.who === 'team' && (!isVisitor() || isMonitor())) || (n.who === 'plan' && canPlan()) || (n.who === 'sched' && (canSchedule() || isMonitor())) || (n.who === 'owner' && isTop()) || (n.who === 'cost' && !!(S && S.plan && S.plan.canCost));
    if (!ok || !S) return ok;
    var site = role() === 'executor';   // site staff: only what they use every day
    if (n.adv && site) return false;
    if (n.onlyIf === 'approvals' && site) return pendingFor().length > 0 || (S.requests || []).some(function (q) { return q.status === 'pending' && q.requested_by === me().id; }) || (location.hash || '').indexOf('#approvals') === 0;
    return true;
  }
  function route() {
    var h = (location.hash || '#dashboard').slice(1).split('?')[0];
    var n = NAV.filter(function (x) { return x.id === h; })[0];
    return n && navAllowed(n) ? h : 'dashboard';
  }
  function navCount(id) {
    if (!S) return '';
    if (id === 'notifications') { var un = unreadCount(); return un ? un : ''; }
    if (id === 'materials') { var pr = isTop() ? (PD().purchases || []).filter(function (p) { return p.status === 'requested'; }).length : 0; return pr ? pr : ''; }
    if (id === 'mywork') { var pc = S.tasks.filter(needConfirm).length; return pc ? pc : ''; }
    if (id === 'today') return needsMorning() ? 1 : '';
    if (id === 'emergency') { var em = S.tasks.filter(function (t) { return t.priority === 'Emergency' && isOpen(t); }).length; return em ? em : ''; }
    if (id === 'approvals') { var pa = pendingFor().length; return pa ? pa : ''; }
    if (id === 'access') { var pv = pendingVisitors().length; return pv ? pv : ''; }
    return '';
  }
  function bottomNav(cur) {
    var ids = isMonitor() ? ['dashboard', 'tasks', 'emergency', 'performance'] : isVisitor() ? ['dashboard', 'tasks', 'emergency', 'sequence'] : isTop() ? ['dashboard', 'mywork', 'tasks', 'notifications'] : ['dashboard', 'today', 'mywork', 'tasks'];
    var items = ids.map(function (id) { return NAV.filter(function (n) { return n.id === id && navAllowed(n); })[0]; }).filter(Boolean);
    var label = { dashboard: 'Home', today: 'Today', mywork: 'My Work', tasks: 'Tasks', notifications: 'Alerts', emergency: 'Emergency', sequence: 'Sequence', performance: 'Ranking' };
    var other = NAV.filter(function (n) { return navAllowed(n) && ids.indexOf(n.id) < 0; });
    var otherCount = other.reduce(function (s0, n) { return s0 + (Number(navCount(n.id)) || 0); }, 0);
    return '<nav class="bnav" aria-label="Main">' + items.map(function (n) {
      var c = navCount(n.id);
      return '<a href="#' + n.id + '" class="' + (n.id === cur ? 'on' : '') + '"><span class="bi">' + n.ic + (c ? '<i class="bdot">' + c + '</i>' : '') + '</span><span>' + label[n.id] + '</span></a>';
    }).join('') + (other.length ? '<a href="#" data-more class="' + (ids.indexOf(cur) < 0 ? 'on' : '') + '"><span class="bi">⋯' + (otherCount ? '<i class="bdot">' + otherCount + '</i>' : '') + '</span><span>More</span></a>' : '') + '</nav>';
  }
  function moreSheet(cur) {
    var items = NAV.filter(navAllowed);
    openModal({
      title: 'All pages', foot: false, noFocus: true,
      body: '<div class="more-list">' + items.map(function (n, i) {
        var c = navCount(n.id), gh = !i || items[i - 1].grp !== n.grp ? '<div class="more-grp">' + esc(n.grp) + '</div>' : '';
        return gh + '<a href="#' + n.id + '" class="' + (n.id === cur ? 'on' : '') + '"><span class="ic">' + n.ic + '</span>' + n.label + (c ? '<span class="count red">' + c + '</span>' : '') + '</a>';
      }).join('') + '</div><div class="row" style="margin-top:14px">' + (isVisitor() ? '' : '<button type="button" class="btn" data-mpw>Change password</button>') + '<button type="button" class="btn ghost-danger" data-mlo>Log out</button></div>',
      onOpen: function (m) {
        $$('.more-list a', m.el).forEach(function (l) { l.onclick = function () { m.close(); }; });
        if ($('[data-mpw]', m.el)) $('[data-mpw]', m.el).onclick = function () { m.close(); changePassword(false); };
        if ($('[data-mal]', m.el)) $('[data-mal]', m.el).onclick = function () { askAlerts().then(function () { m.close(); render(); }); };
        $('[data-mlo]', m.el).onclick = function () { m.close(); logout(); };
      }
    });
  }
  function liveHtml() {
    return '<button type="button" class="live-dot" id="liveDot" data-live title="Changes by others appear here automatically. Tap to refresh now."><i></i>Live <span class="small" id="liveAgo" data-ago="' + (lastSync || Date.now()) + '"></span></button>';
  }
  function profileBtn(compact) {
    var u = me(), first = esc(u.name.split(' ')[0]);
    return '<button type="button" class="pf-btn' + (compact ? ' pf-compact' : '') + '" data-profile aria-label="My profile – ' + esc(u.name) + '"><img class="avatar' + (compact ? ' sm' : '') + '" src="emblem.png" alt="">' +
      '<span class="pf-txt"><b>' + (compact ? first : esc(u.name)) + '</b>' + (compact ? '' : '<small>' + esc(u.title || roleName(role())) + '</small>') + '</span><span class="pf-chev" aria-hidden="true">▾</span></button>';
  }
  function profileSheet(cur) {
    var u = me(), ids = ['mywork', 'today', 'notifications', 'performance', 'attendance', 'reports', 'readings', 'training'];
    var items = ids.map(function (id) { return NAV.filter(function (n) { return n.id === id && navAllowed(n); })[0]; }).filter(Boolean);
    var mine = S.tasks.filter(function (t) { return isOpen(t) && isMineT(t, u.id); });
    var sb = S.scoreboard, my = sb && sb.cur ? sb.cur.rows.filter(function (r) { return r.user_id === u.id; })[0] : null;
    var stats = isVisitor() ? '' : '<div class="pf-stats"><div><b>' + mine.length + '</b><span>Open tasks</span></div><div><b' + (mine.filter(isOverdue).length ? ' style="color:var(--red)"' : '') + '>' + mine.filter(isOverdue).length + '</b><span>Overdue</span></div>' +
      '<div><b>' + S.tasks.filter(needConfirm).length + '</b><span>To confirm</span></div>' + (my && my.score != null ? '<div><b>' + my.score + '</b><span>Score /100</span></div>' : '') + '</div>';
    openModal({
      title: 'My profile', foot: false, noFocus: true,
      body: '<div class="pf-head"><img class="avatar" src="emblem.png" alt=""><div><div class="pf-name">' + esc(u.name) + '</div><div class="small muted">' + esc(u.title || roleName(role())) + '</div>' +
        '<div class="small muted">' + (isVisitor() ? (isMonitor() ? 'Read-only access – no changes allowed' : 'View-only visitor') : 'Login: ' + esc(u.email || u.id)) + '</div></div></div>' + stats +
        (items.length ? '<div class="more-list">' + items.map(function (n) {
          var c = navCount(n.id);
          return '<a href="#' + n.id + '" class="' + (n.id === cur ? 'on' : '') + '"><span class="ic">' + n.ic + '</span>' + n.label + (c ? '<span class="count red">' + c + '</span>' : '') + '</a>';
        }).join('') + '</div>' : '') +
        (isVisitor() || !alertsSupported() ? '' : '<div class="small muted" style="margin-top:12px">🔔 Device alerts: <b>' + ({ granted: 'on', denied: 'blocked – allow notifications for this site in the browser settings', 'default': 'off' }[Notification.permission] || 'off') + '</b>' + (Notification.permission === 'default' ? ' <button type="button" class="btn sm" data-mal>Turn on</button>' : '') + '</div>') +
        '<div class="row" style="margin-top:14px">' + (isVisitor() ? '' : '<button type="button" class="btn" data-mpw>🔒 Change password</button>') + '<button type="button" class="btn ghost-danger" data-mlo>Log out</button></div>',
      onOpen: function (m) {
        $$('.more-list a', m.el).forEach(function (l) { l.onclick = function () { m.close(); }; });
        if ($('[data-mpw]', m.el)) $('[data-mpw]', m.el).onclick = function () { m.close(); changePassword(false); };
        $('[data-mlo]', m.el).onclick = function () { m.close(); logout(); };
      }
    });
  }
  function navHtml(cur) {
    var emg = S.tasks.filter(function (t) { return t.priority === 'Emergency' && isOpen(t); }).length;
    var mine = S.tasks.filter(function (t) { return isOpen(t) && (canPlan() || isVisitor() || isMineT(t, me().id)); });
    var od = mine.filter(isOverdue).length;
    var pend = pendingFor().length, myPend = (S.requests || []).filter(function (q) { return q.status === 'pending' && q.requested_by === me().id; }).length;
    var vis = pendingVisitors().length;
    var lastGrp = '';
    return '<nav class="nav">' + NAV.filter(navAllowed).map(function (n) {
      var c = '', gh = n.grp !== lastGrp ? '<div class="nav-grp">' + esc(n.grp) + '</div>' : ''; lastGrp = n.grp;
      if (n.id === 'emergency' && emg) c = '<span class="count red">' + emg + '</span>';
      if (n.id === 'tasks') c = '<span class="count' + (od ? ' red' : '') + '">' + (od ? od + ' overdue' : mine.length) + '</span>';
      if (n.id === 'approvals' && (pend || myPend)) c = '<span class="count' + (pend ? ' red' : '') + '">' + (pend || myPend) + '</span>';
      if (n.id === 'access' && vis) c = '<span class="count red">' + vis + '</span>';
      if (n.id === 'notifications') { var un = unreadCount(); if (un) c = '<span class="count red">' + un + '</span>'; }
      if (n.id === 'mywork') { var pc = S.tasks.filter(needConfirm).length; if (pc) c = '<span class="count red">' + pc + ' to confirm</span>'; }
      if (n.id === 'today' && needsMorning()) c = '<span class="count red">update</span>';
      if (n.id === 'readings' && isTop()) { var ur = (S.readings || []).filter(function (x) { return !x.recorded; }).length; if (ur) c = '<span class="count">' + ur + ' new</span>'; }
      return gh + '<a href="#' + n.id + '" class="' + (n.id === cur ? 'on' : '') + '"><span class="ic">' + n.ic + '</span>' + n.label + c + '</a>';
    }).join('') + '</nav>';
  }
  function render() {
    if (!S) return;
    stopWaiting();
    var cur = route();
    var scrollY = window.scrollY;
    var brand = '<div class="brand brand-app"><img class="brand-logo" src="brand-logo-dark.png" alt="Royal Infra Projects" width="600" height="395"><div class="brand-sub">Task Planning &amp; Monitoring</div></div>';
    var vis = isVisitor();
    $app.innerHTML =
      '<div class="shell">' +
      '<aside class="side">' + brand + profileBtn(false) + liveHtml() + navHtml(cur) + '</aside>' +
      '<div class="main">' +
      '<header class="topbar"><div class="row tb-row">' + profileBtn(true) + brand + '<span class="spacer"></span>' + liveHtml() + '</div>' + navHtml(cur) + '</header>' +
      (DEMO ? '<div class="demo-banner no-print"><b>Demo mode:</b> sample data saved only in this browser.</div>' : '') + alertsBanner() +
      (vis ? '<div class="demo-banner no-print" style="background:var(--blue-soft);color:var(--blue);border-color:#c9daf6">' + (isMonitor() ? '<b>Read-only monitoring access</b> · Special Visitor &amp; Monitor. You can view everything shared with you; nothing can be changed from this login.' : '<b>View-only access</b> approved by the Owner. It ends when you close this tab.') + '</div>' : '') +
      '<div class="content" id="view"></div></div></div>' + bottomNav(cur);
    $$('[data-act=logout]').forEach(function (b) { b.onclick = logout; });
    $$('[data-more]').forEach(function (b) { b.onclick = function (e) { e.preventDefault(); moreSheet(cur); }; });
    $$('[data-act=pw]').forEach(function (b) { b.onclick = function () { changePassword(false); }; });
    $$('[data-profile]').forEach(function (b) { b.onclick = function () { profileSheet(cur); }; });
    $$('[data-live]').forEach(function (b) { b.onclick = function () { b.classList.add('spin'); checkForChanges(true); quietRefresh().then(function () { toast('Up to date'); }); }; });
    $$('[data-alerts]').forEach(function (b) { b.onclick = function () { askAlerts().then(function () { render(); }); }; });
    $$('[data-alerts-hide]').forEach(function (b) { b.onclick = function () { lsSet('rip_alerts_hide', '1'); render(); }; });
    tickClocks();
    var v = $('#view');
    ({ dashboard: viewDashboard, mywork: viewMyWork, today: viewToday, resources: viewResources, pay: viewPay, tasks: viewTasks, emergency: viewEmergency, sequence: viewSequence, eta: viewEta, subs: viewSubs,
      readings: viewReadings, broadcast: viewBroadcast, notifications: viewNotifications, attendance: viewAttendance, training: viewTraining, approvals: viewApprovals, reports: viewReports, materials: viewMaterials, insights: viewInsights, performance: viewPerformance, summary: viewSummary, access: viewAccess, admin: viewAdmin })[cur](v);
    if (render._last === cur) window.scrollTo(0, scrollY);
    render._last = cur;
    updateTitle();
    if (S.me.must_change) forceChangePassword();
    else if (needsPolicy()) policyNotice();
  }
  function updateTitle() {
    var n = (S ? pendingVisitors().length + pendingFor().length + unreadCount() : 0);
    document.title = (n ? '(' + n + ') ' : '') + baseTitle;
  }
  function logout() { api('logout').catch(function () { }).then(function () { localLogout(); }); }
  function changePassword(forced) {
    openModal({
      title: forced ? '🔒 Set your own password to continue' : 'Change password', locked: !!forced,
      body: (forced ? '<div class="note-box">Your password was set for you. Choose your own now – the app stays locked until you do.</div>' : '') +
        '<label class="f"><span>Current password</span><input type="password" name="old" autocomplete="current-password"></label>' +
        '<label class="f"><span>New password</span><input type="password" name="password" autocomplete="new-password"></label>' +
        '<div class="small muted" style="margin:-6px 0 12px">At least 8 characters with letters and numbers. Do not use your name, e-mail or ID.</div>' +
        '<label class="f"><span>Repeat new password</span><input type="password" name="password2" autocomplete="new-password"></label>',
      submit: 'Save password',
      foot: forced ? '<button class="btn primary" type="submit">Save password</button>' : undefined,
      onSubmit: function (d) {
        if (d.password !== d.password2) throw new Error('New passwords do not match');
        return api('changePassword', d).then(function () { if (S) S.me.must_change = false; toast('Password changed'); });
      }
    });
  }
  function requestToast(r, what) {
    if (r.request) toast((what || 'Request') + ' sent to ' + approverNames(r.request.approver_role) + ' for approval');
    else toast((what || 'Saved') + ' – done');
  }

  /* ================= dashboard ================= */
  function viewDashboard(v) {
    var wide = canPlan() || isVisitor();
    var scope = S.tasks.filter(function (t) { return wide || isMineT(t, me().id) || supervisorOf(t) === me().id; });
    var open = scope.filter(isOpen), od = open.filter(isOverdue);
    var emg = open.filter(function (t) { return t.priority === 'Emergency'; });
    var weekAgo = now() - 7 * 864e5;
    var doneWeek = scope.filter(function (t) { return isDone(t) && ms(t.completed_at) >= weekAgo; });
    var avgRes = avg(doneWeek.map(resolutionMs).filter(function (x) { return x != null; }));
    var toVerify = scope.filter(function (t) { return t.status === 'Completed'; });
    var soon = open.filter(function (t) { return t.due_at && !isOverdue(t) && ms(t.due_at) - now() < 3 * 864e5; });
    var hour = new Date().getHours();
    var greet = hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';
    var kp = function (val, label, cls, href) { return '<div class="card kpi ' + (cls || '') + '" data-href="' + href + '"><div class="v">' + val + '</div><div class="l">' + label + '</div></div>'; };
    var h = '<div class="page-head"><div><h2>' + greet + ', ' + esc(me().name.split(' ')[0]) + '</h2><div class="sub">' +
      (wide ? 'Company-wide overview' : 'Your tasks overview') + ' · ' + esc(df.format(new Date())) + ' · ' + esc(roleName(role())) + '</div></div><div class="spacer"></div>' +
      (canPlan() ? '<button class="btn" id="teamRep">📊 Team report</button>' : '') + (isVisitor() ? '' : '<button class="btn" data-new="Emergency" style="color:var(--red)">⚠ Raise Emergency</button><button class="btn primary" data-new="">+ New Task</button>') + '</div>';
    var pend = pendingFor(), pv = pendingVisitors(), prq = isTop() ? (PD().purchases || []).filter(function (p) { return p.status === 'requested'; }).length : 0;
    if (pend.length || pv.length || prq) {
      h += '<div class="card card-pad attn" style="margin-bottom:16px"><div class="row"><b>Needs your decision:</b>' +
        (pend.length ? '<a class="btn sm gold" href="#approvals">' + pend.length + ' approval request' + (pend.length > 1 ? 's' : '') + '</a>' : '') +
        (pv.length ? '<a class="btn sm danger" href="#access">' + pv.length + ' visitor waiting</a>' : '') +
        (prq ? '<button type="button" class="btn sm gold" data-act="purchases">🛒 ' + prq + ' purchase request' + (prq > 1 ? 's' : '') + '</button>' : '') + '</div></div>';
    }
    h += confirmBlock();
    h += morningPromptHtml();
    h += scoreboardHtml();
    h += '<div class="kpis">' +
      kp(open.length, 'Open tasks', '', 'tasks') +
      kp(emg.length, 'Open emergencies', emg.length ? 'red' : '', 'emergency') +
      kp(od.length, 'Overdue', od.length ? 'red' : '', 'tasks?overdue') +
      kp(soon.length, 'Due in 3 days', soon.length ? 'amber' : '', 'tasks') +
      kp(doneWeek.length, 'Completed (7 days)', 'green', 'tasks?done') +
      kp(avgRes == null ? '—' : dur(avgRes), 'Avg resolution (7d)', '', isVisitor() ? 'tasks?done' : 'performance') + '</div>';
    if (emg.length) {
      h += '<div class="card" style="margin-bottom:16px;border-color:#f3c0c0"><div class="card-head" style="background:var(--red-soft)"><h3 style="color:var(--red)"><span class="pulse"></span>Active emergencies</h3><a href="#emergency" class="small">Open board →</a></div>' +
        emg.map(taskLi).join('') + '</div>';
    }
    h += '<div class="cols">';
    h += '<div class="card"><div class="card-head"><h3>Overdue &amp; due soon</h3><a href="#tasks" class="small">All tasks →</a></div>' +
      (od.concat(soon).length ? sortTasks(od.concat(soon)).slice(0, 8).map(taskLi).join('') : '<div class="empty">Nothing overdue or due in the next 3 days 👍</div>') + '</div>';
    if (wide) {
      h += '<div class="card"><div class="card-head"><h3>Team workload (open tasks)</h3>' + (isVisitor() ? '' : '<a href="#mywork" class="small">Calendar →</a>') + '</div><div class="card-pad">' + workloadHtml() + '</div>' +
        (canPlan() && toVerify.length ? '<div class="card-head" style="border-top:1px solid var(--line)"><h3>Awaiting verification (' + toVerify.length + ')</h3></div>' + toVerify.slice(0, 5).map(taskLi).join('') : '') + '</div>';
    } else {
      var notStarted = open.filter(function (t) { return t.status === 'Not Started'; });
      h += '<div class="card"><div class="card-head"><h3>Not started yet (' + notStarted.length + ')</h3><a href="#mywork" class="small">My Work →</a></div>' +
        (notStarted.length ? sortTasks(notStarted).slice(0, 8).map(taskLi).join('') : '<div class="empty">All your tasks are under way.</div>') + reportReminder() + '</div>';
    }
    h += '</div>';
    h += '<div class="card"><div class="card-head"><h3>Recent activity</h3></div>' + activityHtml(S.recent.filter(function (u) { return wide || isMineT(task(u.task_id) || {}, me().id) || u.user_id === me().id; }).slice(0, 12)) + '</div>';
    v.innerHTML = h;
    $$('[data-href]', v).forEach(function (el) { el.onclick = function () { applyHref(el.getAttribute('data-href')); }; });
    $$('[data-score]', v).forEach(function (el) { el.onclick = function () { scoreCard(el.getAttribute('data-score')); }; });
    if ($('#teamRep')) $('#teamRep').onclick = function () { openShare({ title: '📊 Daily team report', text: teamReportMsg() }); };
    bindCommon(v);
  }
  function applyHref(href) {
    var parts = href.split('?');
    if (parts[0] === 'tasks') {
      ui.tasks = { q: '', project: '', who: (canPlan() || isVisitor()) ? '' : me().id, sub: '', status: parts[1] === 'done' ? 'done' : 'open', priority: '', overdue: parts[1] === 'overdue' };
    }
    location.hash = '#' + parts[0];
  }
  function reportReminder() {
    var has = S.reports.some(function (r) { return r.user_id === me().id && r.date === todayStr(); });
    return '<div class="card-pad" style="border-top:1px solid var(--line)">' + (has ? '<span class="chip ok">✓ Today\'s daily report submitted</span>' :
      '<div class="row"><span class="chip no">Today\'s daily report is pending</span><button class="btn sm gold" data-report-new>Submit now</button></div>') + '</div>';
  }
  function workloadHtml() {
    var users = staff().filter(function (u) { return u.role !== 'owner' || S.tasks.some(function (t) { return isMineT(t, u.id) && isOpen(t); }); });
    var max = 1, rows = users.map(function (u) {
      var open = S.tasks.filter(function (t) { return isMineT(t, u.id) && isOpen(t); });
      var c = { od: open.filter(isOverdue).length, ip: open.filter(function (t) { return t.status === 'In Progress' && !isOverdue(t); }).length,
        oh: open.filter(function (t) { return t.status === 'On Hold' && !isOverdue(t); }).length, ns: open.filter(function (t) { return t.status === 'Not Started' && !isOverdue(t); }).length };
      max = Math.max(max, open.length);
      return { u: u, c: c, n: open.length };
    });
    if (!rows.length) return '<div class="empty">No team members yet.</div>';
    var key = function (col, l) { return '<span><i class="key" style="background:' + col + '"></i> ' + l + '</span>'; };
    return rows.map(function (r) {
      var seg = function (n, col, label) { return n ? '<i title="' + label + ': ' + n + '" style="width:' + (n / max * 100) + '%;background:' + col + '"></i>' : ''; };
      return '<div style="margin-bottom:12px"><div class="row" style="margin-bottom:4px"><b>' + esc(r.u.name) + '</b><span class="spacer"></span><span class="small muted">' + r.n + ' open' + (r.c.od ? ' · <span style="color:var(--red)">' + r.c.od + ' overdue</span>' : '') + '</span></div>' +
        '<div class="bar">' + seg(r.c.od, 'var(--red)', 'Overdue') + seg(r.c.ip, 'var(--blue)', 'In progress') + seg(r.c.oh, '#e0a33a', 'On hold') + seg(r.c.ns, '#b8c0cc', 'Not started') + '</div></div>';
    }).join('') + '<div class="row small muted" style="gap:14px">' + key('var(--red)', 'Overdue') + key('var(--blue)', 'In progress') + key('#e0a33a', 'On hold') + key('#b8c0cc', 'Not started') + '</div>';
  }
  var KIND = { escalated: 'sent a 12-hour emergency reminder', clock: '⏱ timer', created: 'created the task', update: 'posted an update', start: 'started work', hold: 'put on hold', complete: 'marked completed', verify: 'verified', reopen: 'reopened', cancel: 'cancelled', ack: 'acknowledged', revised: 'revised the plan', request: 'requested a change', rejected: 'rejected a change request' };
  function activityHtml(list) {
    if (!list.length) return '<div class="empty">No activity yet.</div>';
    return list.map(function (u) {
      var t = task(u.task_id);
      return '<div class="li" data-task="' + esc(u.task_id) + '"><div class="grow"><div><b>' + esc(u.user_id ? uname(u.user_id) : 'System') + '</b> ' + esc(KIND[u.kind] || u.kind) +
        (t ? ' · <span class="code">' + esc(t.code) + '</span> ' + esc(t.title) : '') + '</div>' +
        (u.note ? '<div class="small muted" style="white-space:pre-wrap">' + esc(u.note.length > 160 ? u.note.slice(0, 160) + '…' : u.note) + '</div>' : '') +
        '</div><div class="small muted nowrap" title="' + esc(fmtDT(u.at)) + '">' + rel(u.at) + '</div></div>';
    }).join('');
  }
  function taskLi(t) {
    var od = isOverdue(t);
    return '<div class="li" data-task="' + esc(t.id) + '"><div class="grow"><div><span class="code">' + esc(t.code) + '</span> <b>' + esc(t.title) + '</b></div>' +
      '<div class="small muted">' + esc(pname(t.project_id)) + ' · ' + esc(anames(t)) + (t.subcontractor_id ? ' · ⚒ ' + esc(subname(t.subcontractor_id)) : '') + '</div></div>' +
      '<div class="right"><div>' + statusBadge(t.status) + '</div><div class="small ' + (od ? '' : 'muted') + '" style="' + (od ? 'color:var(--red);font-weight:600' : '') + '">' +
      (t.due_at ? (od ? 'Overdue ' + rel(t.due_at).replace(' ago', '') : (isOpen(t) ? 'Due ' + rel(t.due_at) : fmtD(t.completed_at || t.due_at))) : 'No target') + '</div></div></div>';
  }
  function bindCommon(root) {
    $$('[data-task]', root).forEach(function (el) { el.onclick = function (e) { if (e.target.closest('button,a,input,select')) return; openTask(el.getAttribute('data-task')); }; });
    $$('[data-qconf]', root).forEach(function (b) { b.onclick = function (e) { e.stopPropagation(); b.disabled = true; api('respondTask', { id: b.getAttribute('data-qconf'), response: 'confirm' }).then(function () { toast('Confirmed – thank you'); render(); }).catch(function (er) { b.disabled = false; toast(er.message, true); }); }; });
    $$('[data-new]', root).forEach(function (b) { b.onclick = function () { taskForm(null, { priority: b.getAttribute('data-new') || 'Normal' }); }; });
    $$('[data-report-new]', root).forEach(function (b) { b.onclick = function () { reportForm(null); }; });
  }

  /* ================= My Work & calendar ================= */
  function buckets(list) {
    var t0 = dayStart(now()), tEnd = t0 + 864e5, wEnd = tEnd + 7 * 864e5;
    var b = { overdue: [], today: [], upcoming: [], later: [], nodate: [] };
    list.filter(isOpen).forEach(function (t) {
      var due = ms(t.due_at), st = ms(t.planned_start);
      if (isOverdue(t)) b.overdue.push(t);
      else if ((!isNaN(due) && due < tEnd) || t.status === 'In Progress' || (!isNaN(st) && st < tEnd)) b.today.push(t);
      else if (!isNaN(due) && due < wEnd) b.upcoming.push(t);
      else if (!isNaN(due)) b.later.push(t);
      else b.nodate.push(t);
    });
    for (var k in b) b[k] = sortTasks(b[k]);
    return b;
  }
  function viewMyWork(v) {
    var w = ui.work, plan = canPlan();
    var who = plan ? (w.who || me().id) : me().id;
    var people = staff();
    var h = '<div class="page-head"><div><h2>' + (who === 'all' ? 'Team Work &amp; Calendar' : (who === me().id ? 'My Work' : esc(uname(who)) + ' – Work')) + '</h2><div class="sub">Today, upcoming workload and 2-week calendar' + (plan ? ' · you can view everyone' : ' · only your own work is shown') + '</div></div><div class="spacer"></div>' +
      (plan && who !== 'all' ? '<button class="btn green" id="wkWa">✆ Send plan</button>' : '') + (plan ? '<select id="ww" style="width:auto;min-width:200px">' + opts([{ v: 'all', l: 'Everyone (team calendar)' }].concat(people.map(function (u) { return { v: u.id, l: u.name + (u.id === me().id ? ' (me)' : '') }; })), who) + '</select>' : '') +
      (isVisitor() ? '' : '<button class="btn primary" data-new="">+ New Task</button>') + '</div>';
    if (who === 'all') {
      h += '<div class="card" style="margin-bottom:16px"><div class="tbl-wrap"><table class="tbl"><thead><tr><th>Person</th><th>Role</th><th class="num">Overdue</th><th class="num">Today</th><th class="num">Next 7 days</th><th class="num">Later</th><th class="num">In progress</th><th></th></tr></thead><tbody>' +
        people.map(function (u) {
          var b = buckets(S.tasks.filter(function (t) { return isMineT(t, u.id); }));
          var ip = S.tasks.filter(function (t) { return isMineT(t, u.id) && t.status === 'In Progress'; }).length;
          return '<tr><td><b>' + esc(u.name) + '</b></td><td class="small muted">' + esc(roleName(u.role)) + '</td><td class="num"' + (b.overdue.length ? ' style="color:var(--red);font-weight:700"' : '') + '>' + b.overdue.length + '</td><td class="num">' + b.today.length + '</td><td class="num">' + b.upcoming.length + '</td><td class="num">' + (b.later.length + b.nodate.length) + '</td><td class="num">' + ip + '</td><td class="right"><button class="btn sm" data-who="' + esc(u.id) + '">Open</button></td></tr>';
        }).join('') + '</tbody></table></div></div>';
      h += calendarCard(people);
    } else {
      var mine = S.tasks.filter(function (t) { return isMineT(t, who); });
      var b = buckets(mine);
      var supervised = sortTasks(S.tasks.filter(function (t) { return isOpen(t) && !isMineT(t, who) && supervisorOf(t) === who; }));
      var doneWeek = mine.filter(function (t) { return isDone(t) && ms(t.completed_at) >= now() - 7 * 864e5; }).length;
      var kp = function (val, label, cls) { return '<div class="card kpi ' + (cls || '') + '" style="cursor:default"><div class="v">' + val + '</div><div class="l">' + label + '</div></div>'; };
      h += '<div class="kpis">' + kp(b.overdue.length, 'Overdue', b.overdue.length ? 'red' : '') + kp(b.today.length, 'Today', b.today.length ? 'amber' : '') +
        kp(b.upcoming.length, 'Next 7 days') + kp(b.later.length + b.nodate.length, 'Later / no date') +
        kp(mine.filter(function (t) { return t.status === 'In Progress'; }).length, 'In progress') + kp(doneWeek, 'Done (7 days)', 'green') + '</div>';
      var sec = function (title, list, cls) { return '<div class="card" style="margin-bottom:16px"><div class="card-head"' + (cls ? ' style="background:' + cls + '"' : '') + '><h3>' + title + ' (' + list.length + ')</h3></div>' + (list.length ? list.map(taskLi).join('') : '<div class="empty">Nothing here.</div>') + '</div>'; };
      h += '<div class="cols"><div>' + (b.overdue.length ? sec('⚠ Overdue', b.overdue, 'var(--red-soft)') : '') + sec('Today', b.today, 'var(--gold-soft)') + '</div><div>' +
        sec('Upcoming – next 7 days', b.upcoming) + (b.later.length ? sec('Later', b.later) : '') + (b.nodate.length ? sec('No target date', b.nodate) : '') + '</div></div>';
      if (supervised.length) h += sec('⚒ Sub-contractor work I supervise', supervised);
      if (who === me().id && !isTop()) h += '<div class="card" style="margin-bottom:16px">' + reportReminder() + '</div>';
      h += calendarCard([user(who)]);
    }
    v.innerHTML = h;
    if ($('#ww')) $('#ww').onchange = function () { ui.work.who = this.value; viewMyWork(v); };
    if ($('#wkWa')) $('#wkWa').onclick = function () { openShare({ title: '✆ Send work plan · ' + uname(who), text: workMsg(who), suggest: ['u:' + who] }); };
    $$('[data-who]', v).forEach(function (b2) { b2.onclick = function () { ui.work.who = b2.getAttribute('data-who'); viewMyWork(v); window.scrollTo(0, 0); }; });
    $$('[data-cal]', v).forEach(function (b2) { b2.onclick = function () { var d = +b2.getAttribute('data-cal'); ui.work.calStart = d === 0 ? 0 : ui.work.calStart + d; viewMyWork(v); }; });
    bindCommon(v);
  }
  function calendarCard(people) {
    var days = 14, start = dayStart(now()) + ui.work.calStart * 864e5, today = dayStart(now());
    var cols = 'grid-template-columns:150px repeat(' + days + ', minmax(92px, 1fr))';
    var h = '<div class="card"><div class="card-head"><h3>Calendar · ' + esc(dfs.format(new Date(start))) + ' – ' + esc(dfs.format(new Date(start + (days - 1) * 864e5))) + '</h3>' +
      '<button class="btn sm" data-cal="-7">◀ Week</button><button class="btn sm" data-cal="0">Today</button><button class="btn sm" data-cal="7">Week ▶</button></div>';
    h += '<div class="tbl-wrap"><div class="cal" style="' + cols + '"><div class="cal-h cal-name"></div>';
    for (var i = 0; i < days; i++) {
      var d = start + i * 864e5, dt = new Date(d);
      h += '<div class="cal-h' + (d === today ? ' is-today' : '') + (dt.getDay() === 0 ? ' is-sun' : '') + '"><div>' + esc(wdf.format(dt)) + '</div><b>' + esc(dfs.format(dt)) + '</b></div>';
    }
    people.forEach(function (p) {
      if (!p) return;
      var list = S.tasks.filter(function (t) { return isMineT(t, p.id) && t.status !== 'Cancelled'; });
      h += '<div class="cal-name"><b>' + esc(p.name) + '</b><div class="small muted">' + list.filter(isOpen).length + ' open</div></div>';
      for (var j = 0; j < days; j++) {
        var day = start + j * 864e5;
        var items = list.filter(function (t) {
          if (isOverdue(t) && day === today) return true;
          var s0 = ms(t.planned_start), e0 = ms(t.due_at);
          if (isNaN(s0) && isNaN(e0)) return false;
          if (isNaN(s0)) s0 = e0; if (isNaN(e0)) e0 = s0; if (s0 > e0) s0 = e0;
          return dayStart(s0) <= day && day <= dayStart(e0);
        });
        h += '<div class="cal-c' + (day === today ? ' is-today' : '') + (new Date(day).getDay() === 0 ? ' is-sun' : '') + '">' + items.slice(0, 4).map(function (t) {
          var cls = isDone(t) ? 'done' : isOverdue(t) ? 'od' : t.priority === 'Emergency' ? 'emg' : t.status === 'In Progress' ? 'ip' : 'ns';
          var due = t.due_at && dayStart(ms(t.due_at)) === day;
          return '<div class="chipx ' + cls + '" data-task="' + esc(t.id) + '" title="' + esc(t.code + ' ' + t.title + ' · ' + t.status + (t.due_at ? ' · target ' + fmtDT(t.due_at) : '')) + '">' + (due ? '◆ ' : '') + esc(t.title) + '</div>';
        }).join('') + (items.length > 4 ? '<div class="small muted">+' + (items.length - 4) + ' more</div>' : '') + '</div>';
      }
    });
    h += '</div></div><div class="card-pad small muted row" style="gap:14px"><span><i class="key" style="background:var(--blue)"></i> In progress</span><span><i class="key" style="background:#b8c0cc"></i> Planned</span><span><i class="key" style="background:var(--red)"></i> Overdue / emergency</span><span><i class="key" style="background:var(--green)"></i> Done</span><span>◆ = target date</span></div></div>';
    return h;
  }

  /* ================= tasks ================= */
  function viewTasks(v) {
    var f = ui.tasks;
    var list = S.tasks.filter(function (t) {
      if (f.project && t.project_id !== f.project) return false;
      if (f.who && !isMineT(t, f.who)) return false;
      if (f.sub && t.subcontractor_id !== f.sub) return false;
      if (f.priority && t.priority !== f.priority) return false;
      if (f.status === 'open' && !isOpen(t)) return false;
      if (f.status === 'done' && !isDone(t)) return false;
      if (f.status && ['open', 'done', 'all'].indexOf(f.status) < 0 && t.status !== f.status) return false;
      if (f.overdue && !isOverdue(t)) return false;
      if (f.q) { var q = f.q.toLowerCase(); if ((t.code + ' ' + t.title + ' ' + t.description + ' ' + t.category + ' ' + subname(t.subcontractor_id)).toLowerCase().indexOf(q) < 0) return false; }
      return true;
    });
    list = sortTasks(list);
    var subs = S.subcontractors.filter(function (x) { return x.status === 'approved'; });
    var h = '<div class="page-head"><div><h2>Tasks</h2><div class="sub">' + list.length + ' shown · tap a task to view details' + (isVisitor() ? '' : ', update status or see history') + '</div></div><div class="spacer"></div>' +
      (canPlan() ? '<button class="btn" id="csvTasks">⇩ Export CSV</button>' : '') + (isVisitor() ? '' : '<button class="btn primary" data-new="">+ New Task</button>') + '</div>';
    h += '<div class="card"><div class="filters" style="grid-template-columns:2fr repeat(' + (subs.length ? 5 : 4) + ', 1fr) auto">' +
      '<input class="search" type="search" id="fq" placeholder="Search code, title, description…" value="' + esc(f.q) + '">' +
      '<select id="fp">' + opts(S.projects.map(function (p) { return { v: p.id, l: p.name }; }), f.project, 'All sites') + '</select>' +
      '<select id="fw">' + opts(staff().map(function (u) { return { v: u.id, l: u.name }; }), f.who, 'All officers') + '</select>' +
      (subs.length ? '<select id="fsub">' + opts(subs.map(function (x) { return { v: x.id, l: x.name }; }), f.sub, 'All sub-contractors') + '</select>' : '') +
      '<select id="fs">' + opts([{ v: 'open', l: 'Open (active)' }, { v: 'done', l: 'Completed + Verified' }, { v: 'all', l: 'All statuses' }].concat(CORE.STATUSES.map(function (s) { return { v: s, l: s }; })), f.status) + '</select>' +
      '<select id="fr">' + opts(CORE.PRIORITIES, f.priority, 'All priorities') + '</select>' +
      '<label class="chk"><input type="checkbox" id="fo"' + (f.overdue ? ' checked' : '') + '> Overdue only</label></div>';
    h += '<div class="tl-row tl-head"><div>Code</div><div>Task</div><div>Responsible</div><div>Priority</div><div>Status</div><div>Target</div></div>';
    var shown = list.slice(0, ui.tasks.limit || 150);
    if (f.status !== 'open') h += '<div class="small muted" style="padding:8px 16px;border-bottom:1px solid var(--line)">Showing closed work from the last ' + ((S.window && S.window.closedDays) || 120) + ' days. Older work: Sequence Plan → Full history, or Admin → export all tasks.</div>';
    h += shown.length ? shown.map(function (t) {
      var od = isOverdue(t), dep = t.depends_on ? task(t.depends_on) : null;
      return '<div class="tl-row' + (t.priority === 'Emergency' && isOpen(t) ? ' emg' : '') + (od ? ' od' : '') + '" data-task="' + esc(t.id) + '">' +
        '<div class="c-code code">' + esc(t.code) + '</div>' +
        '<div class="c-title" style="min-width:0"><div class="tl-title">' + esc(t.title) + '</div><div class="tl-meta">' + esc(pname(t.project_id)) + ' · #' + t.seq + ' · ' + esc(t.category) +
        (t.subcontractor_id ? ' · ⚒ ' + esc(subname(t.subcontractor_id)) : '') + (t.revision ? ' · R' + t.revision : '') +
        (dep && !isDone(dep) && isOpen(t) && !isChained(t) ? ' · <span style="color:var(--amber)">waits on ' + esc(dep.code) + '</span>' : '') + '</div></div>' +
        '<div class="c-who">' + esc(anames(t)) + '</div>' +
        '<div class="c-pr">' + prBadge(t.priority) + '</div>' +
        '<div class="c-st">' + statusBadge(t.status) + (needConfirm(t) ? ' <span class="b b-oh">Confirm?</span>' : '') + '<div class="prog' + (isDone(t) ? ' done' : '') + '"><i style="width:' + t.progress + '%"></i></div></div>' +
        '<div class="c-due small"><div class="due">' + (t.due_at ? fmtDT(t.due_at) : (isWaiting(t) ? 'after ' + esc(dep ? dep.code : 'previous') : '—')) + '</div><div>' + (isOpen(t) ? clockHtml(t) : '') + '</div></div></div>';
    }).join('') : '<div class="empty">No tasks match these filters.</div>';
    if (list.length > shown.length) h += '<div class="card-pad"><button class="btn block" id="moreTasks">Show more (' + (list.length - shown.length) + ' more)</button></div>';
    h += '</div>';
    v.innerHTML = h;
    var upd = function () {
      ui.tasks = { q: $('#fq').value, project: $('#fp').value, who: $('#fw').value, sub: $('#fsub') ? $('#fsub').value : '', status: $('#fs').value, priority: $('#fr').value, overdue: $('#fo').checked };
      viewTasks(v);
    };
    $('#fq').oninput = function () { clearTimeout(upd._t); upd._t = setTimeout(function () { upd(); var q = $('#fq'); q.focus(); q.setSelectionRange(q.value.length, q.value.length); }, 300); };
    ['#fp', '#fw', '#fsub', '#fs', '#fr', '#fo'].forEach(function (s) { if ($(s)) $(s).onchange = upd; });
    if ($('#csvTasks')) $('#csvTasks').onclick = function () { exportTasks(list); };
    if ($('#moreTasks')) $('#moreTasks').onclick = function () { ui.tasks.limit = (ui.tasks.limit || 150) + 150; viewTasks(v); };
    bindCommon(v);
  }

  // Default deadline from priority, counted from the planned start: Low 1 month, Normal 10 days, High 3 days, Emergency tomorrow
  var DEADLINE_DAYS = { Low: 30, Normal: 10, High: 3, Emergency: 1 };
  function defaultDue(priority, startLocal) {
    var s0 = startLocal ? new Date(startLocal) : new Date();
    if (isNaN(s0)) s0 = new Date();
    return toLocalInput(new Date(s0.getTime() + (DEADLINE_DAYS[priority] || 10) * 864e5).toISOString());
  }
  function taskForm(t, preset) {
    var isNew = !t; t = t || {};
    preset = preset || {};
    var plan = canPlan(), planner = isPlanner(), exec = isExecutor();
    var projects = activeProjects();
    var pid = t.project_id || preset.project_id || ui.tasks.project || (projects[projects.length - 1] || {}).id;
    var assignees = exec ? [user(me().id)] : staff();
    var subs = approvedSubs();
    var depOptions = function (projectId) {
      return opts(S.tasks.filter(function (x) { return x.project_id === projectId && x.id !== t.id && x.status !== 'Cancelled'; })
        .sort(function (a, b) { return a.seq - b.seq; }).map(function (x) { return { v: x.id, l: '#' + x.seq + ' ' + x.code + ' – ' + x.title }; }), t.depends_on, '— none —');
    };
    var picked = idsOf(t.assignees || t.assignee || (preset.assignees ? preset.assignees.join(',') : '') || (exec ? me().id : ''));
    var asgBoxes = staff().map(function (u) {
      return '<label class="asg"><input type="checkbox" class="asg-cb" data-uid="' + esc(u.id) + '"' + (picked.indexOf(u.id) >= 0 ? ' checked' : '') + '> <img class="avatar sm" src="emblem.png" alt=""> <span><b>' + esc(u.name) + '</b><span class="small muted"> ' + esc(roleName(u.role)) + '</span></span></label>';
    }).join('');
    var pri = t.priority || preset.priority || 'Normal';
    var startNow = toLocalInput(new Date(Math.floor(now() / 60000) * 60000).toISOString());
    var note = '';
    if (!plan) {
      if (pri === 'Emergency' && isNew) note = 'Emergencies are raised immediately – no approval needed.';
      else if (planner) note = isNew ? 'New tasks are sent to <b>' + esc(approverNames('owner')) + '</b> for approval (to <b>' + esc(approverNames('manager')) + '</b> if a sub-contractor does the work).' :
        'Your changes are sent to <b>' + esc(approverNames('owner')) + '</b> for approval (<b>' + esc(approverNames('manager')) + '</b> for sub-contractor work) before they apply.';
      else if (exec) note = 'New work is sent to <b>' + esc(approverNames('manager')) + '</b> for approval. Emergencies are raised immediately.';
    }
    var projList = projects.slice(); if (t.project_id && project(t.project_id) && !project(t.project_id).active) projList.push(project(t.project_id));
    var curSub = t.subcontractor_id || preset.subcontractor_id || '';
    var chained = t.start_rule === 'after' || preset.start_rule === 'after';
    var durH0 = Number(t.dur_h) || (DEADLINE_DAYS[pri] || 10) * 24, durU = durH0 % 24 === 0 ? 'd' : 'h', durN = durU === 'd' ? durH0 / 24 : durH0;
    if (curSub && !subs.some(function (x) { return x.id === curSub; }) && sub(curSub)) subs = subs.concat([sub(curSub)]);
    openModal({
      title: isNew ? (pri === 'Emergency' ? '⚠ Raise Emergency' : 'New Task') : (plan ? 'Edit ' : 'Propose change to ') + esc(t.code),
      body:
        (pri === 'Emergency' && isNew ? '<div class="err">Emergency tasks are pinned on top of everyone\'s dashboard until resolved.</div>' : '') +
        (note ? '<div class="note-box">' + note + '</div>' : '') +
        '<label class="f"><span class="req">Task / issue title</span><input type="text" name="title" maxlength="160" value="' + esc(t.title) + '" placeholder="e.g. Stringing of 11kV line span 4–9"></label>' +
        '<div class="grid2"><label class="f"><span class="req">Site / Project</span><select name="project_id" id="tfProject">' + opts(projList.map(function (p) { return { v: p.id, l: p.name }; }), pid) + '</select></label>' +
        '<label class="f"><span>Category</span><select name="category">' + opts(CORE.CATEGORIES, t.category || 'Site Work') + '</select></label></div>' +
        '<div class="f"><span class="req" style="display:block;font-size:12px;font-weight:600;color:#344054;margin-bottom:4px">Responsible officers – tick one or more</span><div class="asg-grid" id="tfAsg">' + asgBoxes + '</div><div class="small muted" style="margin-top:4px">Any ticked person can update the task, mark it complete, or ask for a change – within their own role limits. Each person is asked to confirm.</div></div>' +
        '<div class="grid2"><label class="f"><span>Sub-contractor (executes the work)</span><select name="subcontractor_id" id="tfSub">' + opts(subs.map(function (x) { return { v: x.id, l: x.name + (x.trade ? ' – ' + x.trade : '') }; }), curSub, '— own team —') + '</select></label>' +
        '<label class="f"><span>Depends on (previous step)</span><select name="depends_on" id="tfDep">' + depOptions(pid) + '</select></label></div>' +
        '<label class="f"><span>When does this task start?</span><select name="start_rule" id="tfRule">' + opts([{ v: '', l: '📅 On the planned start date' }, { v: 'after', l: '⏱ Only after the previous task (Depends on) is completed' }], chained ? 'after' : '') + '</select></label>' +
        '<div class="grid2' + (chained ? '' : ' hidden') + '" id="tfDurRow"><label class="f"><span class="req">Time allowed once it starts</span><input type="number" name="dur_n" id="tfDurN" min="0.5" step="0.5" value="' + durN + '"></label>' +
        '<label class="f"><span>Unit</span><select name="dur_u" id="tfDurU">' + opts([{ v: 'h', l: 'hours' }, { v: 'd', l: 'days' }], durU) + '</select></label></div>' +
        '<div class="note-box' + (chained ? '' : ' hidden') + '" id="tfDurNote">The timer for this task starts only when the previous task is marked completed. Start and target are then set automatically and the responsible officers are alerted.</div>' +
        '<div class="grid3"><label class="f"><span>Priority</span><select name="priority" id="tfPri">' + opts(CORE.PRIORITIES, pri) + '</select></label>' +
        '<label class="f' + (chained ? ' hidden' : '') + '" id="tfStartL"><span>Planned start</span><input type="datetime-local" name="planned_start" id="tfStart" value="' + esc(isNew ? startNow : toLocalInput(t.planned_start)) + '"></label>' +
        '<label class="f' + (chained ? ' hidden' : '') + '" id="tfDueL"><span>Target completion' + (isNew ? ' <span class="muted">(auto from priority – change if needed)</span>' : '') + '</span><input type="datetime-local" name="due_at" id="tfDue" value="' + esc(isNew ? defaultDue(pri, startNow) : toLocalInput(t.due_at)) + '"></label></div>' +
        (isNew ? '<div class="small muted" style="margin:-6px 0 12px">Default deadline: Low – 1 month · Normal – 10 days · High – 3 days · Emergency – tomorrow.</div>' : '') +
        (exec ? '' : '<label class="f"><span>Difficulty – 1 easy … 5 hard (used for scoring)</span><select name="difficulty">' + opts([1, 2, 3, 4, 5].map(function (n) { return { v: n, l: n + (n === 1 ? ' – easy' : n === 3 ? ' – medium' : n === 5 ? ' – very hard' : '') }; }), t.difficulty || 3) + '</select></label>') +
        '<label class="f"><span>Description / instructions</span><textarea name="description" rows="4">' + esc(t.description) + '</textarea></label>' +
        (!isNew ? '<label class="f"><span>Reason for revision <span class="muted">(optional)</span></span><input type="text" name="reason" placeholder="e.g. Material delayed by supplier"></label>' : ''),
      submit: isNew ? (pri === 'Emergency' ? 'Raise Emergency' : (plan ? 'Create Task' : 'Send for approval')) : (plan ? 'Save changes' : 'Send for approval'),
      onOpen: function (m) {
        $('#tfProject', m.el).onchange = function () { $('#tfDep', m.el).innerHTML = depOptions(this.value); };
        var ruleEl = $('#tfRule', m.el), durTouched = !isNew;
        var showRule = function () {
          var on = ruleEl.value === 'after';
          ['#tfDurRow', '#tfDurNote'].forEach(function (s0) { $(s0, m.el).classList.toggle('hidden', !on); });
          ['#tfStartL', '#tfDueL'].forEach(function (s0) { $(s0, m.el).classList.toggle('hidden', on); });
        };
        ruleEl.onchange = showRule;
        $('#tfDurN', m.el).oninput = function () { durTouched = true; };
        $('#tfPri', m.el).addEventListener('change', function () { if (!durTouched) { $('#tfDurN', m.el).value = DEADLINE_DAYS[this.value] || 10; $('#tfDurU', m.el).value = 'd'; } });
        $('#tfSub', m.el).onchange = function () { var x = sub(this.value); if (x && !exec && !$$('.asg-cb:checked', m.el).length) { var cb = $('.asg-cb[data-uid="' + x.supervisor + '"]', m.el); if (cb) cb.checked = true; } };
        if (isNew) {
          var dueEdited = false, dueEl = $('#tfDue', m.el), startEl = $('#tfStart', m.el), priEl = $('#tfPri', m.el);
          var refreshDue = function () { if (!dueEdited) dueEl.value = defaultDue(priEl.value, startEl.value); };
          dueEl.oninput = function () { dueEdited = true; };
          priEl.onchange = refreshDue; startEl.onchange = refreshDue;
        }
      },
      onSubmit: function (d, m) {
        if (!isNew) d.id = t.id;
        d.assignees = $$('.asg-cb:checked', m.el).map(function (c) { return c.getAttribute('data-uid'); });
        if (!d.assignees.length) throw new Error('Tick at least one responsible officer');
        if (d.start_rule === 'after') {
          if (!d.depends_on) throw new Error('Choose the previous task in "Depends on" – this task starts when that one is completed');
          var dn = Number(d.dur_n); if (!(dn > 0)) throw new Error('Enter the time allowed for this task');
          d.dur_h = d.dur_u === 'd' ? dn * 24 : dn; d.planned_start = ''; d.due_at = '';
        } else d.dur_h = '';
        delete d.dur_n; delete d.dur_u;
        return api('saveTask', d).then(function (r) {
          if (r.request) requestToast(r, isNew ? 'New task' : 'Change');
          else toast(isNew ? 'Task ' + r.task.code + ' created' : 'Task updated');
          if (!isNew) setTimeout(function () { openTask(t.id); }, 0);
          if (isNew && r.task && canPlan()) setTimeout(function () { openShare(taskShare(task(r.task.id) || r.task, 'New task')); }, 80);
        });
      }
    });
  }

  function openTask(id) {
    var t = task(id); if (!t) return toast('Task not found', true);
    var plan = canPlan(), act = canAct(t), vis = isVisitor();
    var dep = t.depends_on ? task(t.depends_on) : null;
    var nexts = S.tasks.filter(function (x) { return x.depends_on === t.id; });
    var sc = t.subcontractor_id ? sub(t.subcontractor_id) : null;
    var pend = (S.requests || []).filter(function (q) { return q.task_id === t.id && q.status === 'pending'; });
    var info = function (k, v) { return '<div><div class="k">' + k + '</div><div class="v">' + v + '</div></div>'; };
    var b = '<div class="row" style="margin-bottom:12px">' + statusBadge(t.status) + prBadge(t.priority) + (isOverdue(t) ? '<span class="b b-od">Overdue</span>' : '') +
      (t.revision ? '<span class="b b-role">Revision R' + t.revision + '</span>' : '') + '</div>';
    if (isWaiting(t)) b += '<div class="note-box">⏳ <b>Starts after ' + esc(dep ? dep.code + ' ' + dep.title : 'the previous task') + '</b> is completed' + (dep ? ' (now ' + esc(dep.status) + (isOpen(dep) ? ', ' + dep.progress + '%' : '') + ')' : '') + '. Time allowed once it starts: <b>' + durHText(t.dur_h) + '</b>. The timer starts automatically and everyone responsible is alerted.</div>';
    else if (isChained(t) && isOpen(t) && t.due_at) b += '<div class="note-box" style="background:var(--blue-soft);border-color:#c9daf6">⏱ Timer started ' + fmtDT(t.planned_start) + ' when ' + esc(dep ? dep.code : 'the previous task') + ' was completed · ' + durHText(t.dur_h) + ' allowed · ' + clockHtml(t) + '</div>';
    else if (isOpen(t) && t.due_at) b += '<div class="row" style="margin:-4px 0 10px">' + clockHtml(t) + '</div>';
    if (pend.length) b += '<div class="note-box">⏳ ' + pend.length + ' change request' + (pend.length > 1 ? 's' : '') + ' waiting for approval by ' + esc(approverNames(pend[0].approver_role)) + '. <a href="#approvals">View</a></div>';
    b += '<div class="info-grid">' +
      info('Site / Project', esc(pname(t.project_id))) + info('Responsible', esc(anames(t))) + info('Category', esc(t.category)) +
      (sc ? info('Sub-contractor', '⚒ ' + esc(sc.name) + '<div class="small muted">supervised by ' + esc(uname(sc.supervisor)) + '</div>') : '') +
      info('Sequence', '#' + t.seq) + info(isChained(t) ? 'Timer started' : 'Planned start', isWaiting(t) ? '<span style="color:var(--amber)">after ' + esc(dep ? dep.code : 'previous task') + '</span>' : fmtDT(t.planned_start)) + info('Target', fmtDT(t.due_at) + (isOpen(t) && t.due_at ? '<div class="small muted">' + rel(t.due_at) + '</div>' : '')) +
      info('Assigned', fmtDT(t.assigned_at) + '<div class="small muted">by ' + esc(uname(t.created_by)) + '</div>') +
      info('Acknowledged', t.acknowledged_at ? fmtDT(t.acknowledged_at) + '<div class="small muted">response ' + dur(responseMs(t)) + '</div>' : '<span style="color:var(--amber)">Not yet</span>') +
      info('Started', fmtDT(t.started_at)) +
      info('Completed', t.completed_at ? fmtDT(t.completed_at) + '<div class="small" style="color:' + (onTime(t) ? 'var(--green)' : 'var(--red)') + '">' + (onTime(t) ? 'On time' : 'Late by ' + dur(ms(t.completed_at) - ms(t.due_at))) + '</div>' : '—') +
      info('Resolution time', t.completed_at ? dur(resolutionMs(t)) : (isOpen(t) ? (isWaiting(t) ? '<span class="muted">not started – waiting</span>' : '<span class="muted">running ' + dur(now() - clockStart(t)) + '</span>') : '—')) +
      info('Verified', t.verified_at ? fmtDT(t.verified_at) + '<div class="small muted">by ' + esc(uname(t.verified_by)) + '</div>' : '—') +
      info('Difficulty', starsHtml(Number(t.difficulty) || 3)) + info('Completed by', t.completed_by ? esc(uname(t.completed_by)) : '—') +
      info('Rating / efficiency', (Number(t.rating) ? starsHtml(t.rating) : '<span class="muted">not rated</span>') + (isDone(t) && efficiency(t) != null ? '<div class="small" style="color:' + (efficiency(t) >= 100 ? 'var(--green)' : 'var(--red)') + '">efficiency ' + efficiency(t) + '%</div>' : '')) + '</div>';
    b += '<div class="row small" style="margin-bottom:4px"><b>Progress ' + t.progress + '%</b></div><div class="prog' + (isDone(t) ? ' done' : '') + '" style="height:8px"><i style="width:' + t.progress + '%"></i></div>';
    if (dep || nexts.length) {
      b += '<div class="section-t">Sequence links</div>';
      if (dep) b += '<div>After: <a href="#" data-goto="' + dep.id + '"><span class="code">' + esc(dep.code) + '</span> ' + esc(dep.title) + '</a> ' + statusBadge(dep.status) + (!isDone(dep) && isOpen(t) ? ' <span class="seq-warn">⚠ previous step not finished</span>' : '') + '</div>';
      nexts.forEach(function (n) { b += '<div>Before: <a href="#" data-goto="' + n.id + '"><span class="code">' + esc(n.code) + '</span> ' + esc(n.title) + '</a> ' + statusBadge(n.status) + '</div>'; });
    }
    var tAl = (S.allocations || []).filter(function (x) { return x.task_id === t.id; }).sort(function (x, y) { return x.date < y.date ? -1 : x.date > y.date ? 1 : 0; });
    if (tAl.length || (canSchedule() && isOpen(t))) {
      b += '<div class="section-t">Planned resources</div>' + (tAl.length ? '<div class="chips" style="margin-bottom:6px">' + tAl.map(function (x) {
        return '<span class="st-tag" title="' + esc(x.note || '') + '">' + esc(fmtD(x.date)) + ' · ' + ALLOC_KIND[x.kind][0] + ' ' + esc(resName(x.kind, x.ref_id)) + (x.qty > 1 ? ' ×' + x.qty : '') + '</span>';
      }).join('') + '</div>' : '<div class="small muted">No supervisor, machine or crew planned yet.</div>') +
        (canSchedule() && isOpen(t) ? '<button type="button" class="btn sm" data-plan-res>+ Plan supervisor / machine / crew</button>' : '');
    }
    if (t.description) b += '<div class="section-t">Description</div><div class="desc">' + esc(t.description) + '</div>';
    if (t.resolution) b += '<div class="section-t">Resolution</div><div class="desc" style="background:var(--green-soft);border-color:#bfe3cc">' + esc(t.resolution) + '</div>';

    b += confirmHtml(t);
    var A = [];
    if (act && (t.status === 'Not Started' || t.status === 'On Hold') && (!isWaiting(t) || plan)) A.push(pauseOf(t.id) ? '<button type="button" class="btn primary" data-resume>▶ Resume work</button>' : '<button type="button" class="btn primary" data-op="start">▶ ' + (t.status === 'On Hold' ? 'Resume' : 'Start work') + '</button>');
    if (act && (t.status === 'In Progress' || t.status === 'Not Started')) A.push(PD().causes ? '<button type="button" class="btn" data-pause>⏸ Pause</button>' : '<button type="button" class="btn" data-op="hold">❚❚ Hold</button>');
    if (act && isOpen(t)) A.push('<button type="button" class="btn green" data-op="complete">✔ Mark complete</button>');
    if (plan && t.status === 'Completed') A.push('<button type="button" class="btn green" data-op="verify">★ Verify &amp; close</button>');
    if (plan && (t.status === 'Completed' || t.status === 'Verified')) A.push('<button type="button" class="btn" data-rate>☆ ' + (Number(t.rating) ? 'Change rating' : 'Rate work') + '</button>');
    if (plan && !isOpen(t)) A.push('<button type="button" class="btn" data-op="reopen">↺ Reopen</button>');
    if (plan) A.push('<button type="button" class="btn" data-edit>✎ Edit / revise</button>');
    else if (isPlanner()) A.push('<button type="button" class="btn" data-edit>✎ Propose change</button>');
    if (plan && isOpen(t)) A.push('<button type="button" class="btn ghost-danger" data-op="cancel">Cancel task</button>');
    if (plan) A.push('<button type="button" class="btn green" data-wa>✆ Send on WhatsApp</button>');
    else if (!vis) A.push('<a class="btn" target="_blank" rel="noopener" href="https://wa.me/?text=' + encodeURIComponent(waText(t)) + '">Share on WhatsApp</a>');
    if (isTop()) A.push('<button type="button" class="btn ghost-danger" data-del>Delete</button>');
    if (A.length) b += '<div class="actions">' + A.join('') + '</div>';

    if (act && isOpen(t)) {
      b += '<div class="section-t">Add progress update</div><div class="card card-pad" style="box-shadow:none">' +
        '<textarea name="note" id="upNote" rows="3" placeholder="What was done, issues faced, material/labour status…"></textarea>' +
        '<div class="row" style="margin-top:8px"><span class="small">Progress</span><input type="range" min="0" max="100" step="5" id="upProg" value="' + t.progress + '" style="flex:1;min-width:120px"><b id="upProgV" style="width:40px">' + t.progress + '%</b>' +
        '<button type="button" class="btn primary sm" id="upSend">Post update</button></div></div>';
    }
    b += taskPlanHtml(t);
    b += '<div class="section-t">History &amp; revisions</div><div id="hist" class="muted">Loading…</div>';

    var m = openModal({ title: '<span class="code">' + esc(t.code) + '</span> ' + esc(t.title), body: b, foot: false, wide: true, noFocus: true });
    if ($('[data-plan-res]', m.el)) $('[data-plan-res]', m.el).onclick = function () { m.close(); allocForm(null, { task_id: t.id, date: istToday(), kind: 'supervisor' }); };
    var reopen = function () { m.close(); render(); openTask(t.id); };
    bindTaskPlan(t, m, reopen);
    $$('[data-goto]', m.el).forEach(function (a) { a.onclick = function (e) { e.preventDefault(); m.close(); openTask(a.getAttribute('data-goto')); }; });
    bindConfirm(m, t, reopen);
    if ($('[data-edit]', m.el)) $('[data-edit]', m.el).onclick = function () { m.close(); taskForm(t); };
    if ($('[data-wa]', m.el)) $('[data-wa]', m.el).onclick = function () { openShare(taskShare(t)); };
    if ($('[data-rate]', m.el)) $('[data-rate]', m.el).onclick = function () { ratingModal(t, 'rate', reopen); };
    if ($('[data-del]', m.el)) $('[data-del]', m.el).onclick = function () {
      if (!confirm('Permanently delete ' + t.code + ' "' + t.title + '" and its history? This cannot be undone. (Tip: use "Cancel task" to keep a record.)')) return;
      api('deleteTask', { id: t.id }).then(function () { m.close(); render(); toast('Task deleted'); }).catch(function (e) { toast(e.message, true); });
    };
    $$('[data-op]', m.el).forEach(function (btn) {
      btn.onclick = function () {
        var op = btn.getAttribute('data-op');
        var prompts = { hold: ['Put on hold', 'Reason (optional)', false, 'Put on hold'], complete: ['Mark complete', 'What was done (optional)', false, 'Mark complete', 'green'],
          reopen: ['Reopen task', 'Reason (optional)', false, 'Reopen'], cancel: ['Cancel task', 'Reason (optional)', false, 'Cancel task', 'danger'] };
        var go = function (note) {
          if (note === null) return;
          api('taskAction', { id: t.id, op: op, note: note || '' }).then(function () { toast('Task updated'); reopen(); }).catch(function (e) { toast(e.message, true); });
        };
        if (op === 'verify') { ratingModal(t, 'verify', reopen); return; }
        if (prompts[op]) promptNote.apply(null, prompts[op]).then(go); else go('');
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
      el.className = '';
      el.innerHTML = historyHtml(r.history.updates, r.history.revisions);
    }).catch(function (e) { var el = $('#hist', m.el); if (el) el.textContent = e.message; });
  }
  function historyHtml(updates, revisions) {
    var items = updates.map(function (u) { return { at: u.at, cls: ['complete', 'verify', 'start'].indexOf(u.kind) >= 0 ? 'st' : '', h: esc(u.user_id ? uname(u.user_id) : 'System') + ' ' + esc(KIND[u.kind] || u.kind) + (u.to_status && u.from_status ? ' (' + esc(u.from_status) + ' → ' + esc(u.to_status) + ')' : '') + (u.kind === 'update' ? ' · ' + esc(u.progress) + '%' : ''), b: u.note }; })
      .concat(revisions.map(function (x) { return { at: x.at, cls: 'rev', h: 'R' + esc(x.rev_no) + ' · ' + esc(uname(x.user_id)) + ' revised <b>' + esc(x.field) + '</b>' + (x.approved_by ? ' · approved by ' + esc(uname(x.approved_by)) : ''), b: revVal(x.field, x.old_value) + '  →  ' + revVal(x.field, x.new_value) + (x.reason ? '\nReason: ' + x.reason : '') }; }))
      .sort(function (a, b) { return a.at < b.at ? 1 : a.at > b.at ? -1 : (a.cls === 'rev' ? -1 : 1); });
    return items.length ? '<ul class="timeline">' + items.map(function (i) { return '<li class="' + i.cls + '"><div class="t-h">' + fmtDT(i.at) + ' · ' + i.h + '</div>' + (i.b ? '<div class="t-b">' + esc(i.b) + '</div>' : '') + '</li>'; }).join('') + '</ul>' : '<div class="muted">No history.</div>';
  }
  function revVal(field, v) {
    if (field === 'Start rule') return v === 'after' ? 'After the previous task is completed' : 'On the planned start date';
    if (field === 'Time allowed (hours)') return v ? durHText(v) : '(blank)';
    if (!v) return '(blank)';
    if (/date|start/i.test(field)) return fmtDT(v);
    if (field === 'Responsible officer') return uname(v);
    if (field === 'Responsible officers') return anamesIds(v);
    if (field === 'Site') return pname(v);
    if (field === 'Sub-contractor') return subname(v) || v;
    if (field === 'Depends on') { var t = task(v); return t ? t.code : v; }
    if (field === 'Sequence') return '#' + v;
    return v;
  }
  function waText(t) { return taskMsg(t); }

  /* ================= emergency ================= */
  function viewEmergency(v) {
    var em = S.tasks.filter(function (t) { return t.priority === 'Emergency'; });
    var open = sortTasks(em.filter(isOpen)), closed = em.filter(function (t) { return !isOpen(t); }).sort(function (a, b) { return a.completed_at < b.completed_at ? 1 : -1; });
    var h = '<div class="page-head"><div><h2>Emergency Board</h2><div class="sub">Breakdowns, safety incidents, urgent client or site issues. Acknowledge immediately and post updates until resolved.</div></div>' +
      '<div class="spacer"></div>' + (isVisitor() ? '' : '<button class="btn danger" data-new="Emergency">⚠ Raise Emergency</button>') + '</div>';
    h += '<div class="card" style="margin-bottom:16px"><div class="card-head"><h3>Active (' + open.length + ')</h3></div><div class="card-pad">';
    h += open.length ? open.map(function (t) {
      return '<div class="card emg-card" data-task="' + esc(t.id) + '"><div class="row"><span class="pulse"></span><span class="code">' + esc(t.code) + '</span><b>' + esc(t.title) + '</b><span class="spacer"></span>' + (canPlan() ? '<button class="btn sm green" data-alert="' + esc(t.id) + '">✆ Alert team</button>' : '') + statusBadge(t.status) + '</div>' +
        '<div class="small muted" style="margin:4px 0">' + esc(pname(t.project_id)) + ' · Responsible: <b>' + esc(anames(t)) + '</b> · raised by ' + esc(uname(t.created_by)) + ' ' + rel(t.created_at) + '</div>' +
        '<div class="row small"><span>Open for <span class="timer">' + dur(now() - ms(t.created_at)) + '</span></span>' +
        (t.acknowledged_at ? '<span class="muted">· acknowledged in ' + dur(responseMs(t)) + '</span>' : '<span class="b b-od">NOT ACKNOWLEDGED</span>') +
        (t.due_at ? '<span class="muted">· target ' + fmtDT(t.due_at) + '</span>' : '') + (isOverdue(t) ? '<span class="b b-od">Overdue</span>' : '') +
        '<span class="muted">· ' + t.progress + '%</span></div></div>';
    }).join('') : '<div class="empty">No active emergencies.</div>';
    h += '</div></div>';
    h += '<div class="card"><div class="card-head"><h3>Resolved emergencies</h3></div><div class="tbl-wrap"><table class="tbl"><thead><tr><th>Code</th><th>Emergency</th><th>Site</th><th>Responsible</th><th>Raised</th><th class="num">Response</th><th class="num">Resolved in</th><th>Status</th></tr></thead><tbody>' +
      (closed.length ? closed.map(function (t) {
        return '<tr data-task="' + esc(t.id) + '" style="cursor:pointer"><td class="code">' + esc(t.code) + '</td><td>' + esc(t.title) + '</td><td>' + esc(pname(t.project_id)) + '</td><td>' + esc(anames(t)) + '</td><td class="nowrap">' + fmtDT(t.created_at) + '</td><td class="num">' + dur(responseMs(t)) + '</td><td class="num">' + dur(resolutionMs(t)) + '</td><td>' + statusBadge(t.status) + '</td></tr>';
      }).join('') : '<tr><td colspan="8" class="empty">None yet.</td></tr>') + '</tbody></table></div></div>';
    v.innerHTML = h;
    $$('[data-alert]', v).forEach(function (b) { b.onclick = function (e) { e.stopPropagation(); openShare(taskShare(task(b.getAttribute('data-alert')), 'EMERGENCY')); }; });
    bindCommon(v);
  }

  /* ================= sub-contractors ================= */
  function viewSubs(v) {
    var plan = canPlan();
    var list = S.subcontractors.slice().sort(function (a, b) { return a.status === b.status ? a.name.localeCompare(b.name) : (a.status === 'pending' ? -1 : 1); });
    var h = '<div class="page-head"><div><h2>Sub-contractors</h2><div class="sub">Sub-contractors work under a supervising officer and must follow the plan. ' +
      (plan ? '' : 'New sub-contractors and their work are approved by ' + esc(approverNames('manager')) + '.') + '</div></div><div class="spacer"></div>' +
      (isVisitor() ? '' : '<button class="btn primary" id="addSub">+ Add sub-contractor</button>') + '</div>';
    h += '<div class="card"><div class="tbl-wrap"><table class="tbl"><thead><tr><th>Sub-contractor</th><th>Trade</th><th>Supervisor</th><th>Status</th><th class="num">Open</th><th class="num">Overdue</th><th class="num">Done</th><th class="num">On-time</th><th>Plan compliance</th><th></th></tr></thead><tbody>' +
      (list.length ? list.map(function (x) {
        var ts = S.tasks.filter(function (t) { return t.subcontractor_id === x.id && t.status !== 'Cancelled'; });
        var open = ts.filter(isOpen), od = open.filter(isOverdue), done = ts.filter(isDone);
        var withDue = done.filter(function (t) { return t.due_at; });
        var ot = withDue.length ? withDue.filter(onTime).length / withDue.length : null;
        var comp = ts.length ? Math.round(((withDue.length ? ot : 1) * 0.6 + (open.length ? 1 - od.length / open.length : 1) * 0.4) * 100) : null;
        var col = comp == null ? '#b8c0cc' : comp >= 80 ? 'var(--green)' : comp >= 60 ? 'var(--gold)' : 'var(--red)';
        return '<tr><td><b>' + esc(x.name) + '</b>' + (x.phone ? '<div class="small muted">' + esc(x.phone) + '</div>' : '') + '</td><td>' + esc(x.trade) + '</td><td>' + esc(uname(x.supervisor)) + '</td>' +
          '<td>' + (x.status === 'approved' ? (x.active ? '<span class="b b-co">Approved</span>' : '<span class="b b-ca">Inactive</span>') : x.status === 'pending' ? '<span class="b b-oh">Pending approval</span>' : '<span class="b b-od">Rejected</span>') + '</td>' +
          '<td class="num">' + open.length + '</td><td class="num"' + (od.length ? ' style="color:var(--red);font-weight:700"' : '') + '>' + od.length + '</td><td class="num">' + done.length + '</td><td class="num">' + pct(ot) + '</td>' +
          '<td><div class="score"><div class="bar"><i style="width:' + (comp || 0) + '%;background:' + col + '"></i></div><b>' + (comp == null ? '—' : comp) + '</b></div></td>' +
          '<td class="right nowrap">' + (plan && x.status === 'approved' && x.active ? '<button class="btn sm green" data-subwa="' + esc(x.id) + '">✆</button> ' : '') + (x.status === 'approved' && x.active && !isVisitor() ? '<button class="btn sm" data-subwork="' + esc(x.id) + '">+ Work</button> ' : '') +
          '<button class="btn sm" data-subtasks="' + esc(x.id) + '">Tasks</button>' + (plan ? ' <button class="btn sm" data-subedit="' + esc(x.id) + '">Edit</button>' : '') + '</td></tr>';
      }).join('') : '<tr><td colspan="10" class="empty">No sub-contractors yet.</td></tr>') + '</tbody></table></div></div>';
    h += '<div class="card card-pad small muted" style="margin-top:16px"><b style="color:var(--ink)">Plan compliance</b> = 60% on-time completion + 40% open work not past target. Assign every piece of sub-contractor work as a task with a target date so it can be tracked.</div>';
    v.innerHTML = h;
    if ($('#addSub')) $('#addSub').onclick = function () { subForm(null); };
    $$('[data-subedit]', v).forEach(function (b) { b.onclick = function () { subForm(sub(b.getAttribute('data-subedit'))); }; });
    $$('[data-subwork]', v).forEach(function (b) { b.onclick = function () { var x = sub(b.getAttribute('data-subwork')); taskForm(null, { subcontractor_id: x.id, assignees: [isExecutor() ? me().id : x.supervisor] }); }; });
    $$('[data-subwa]', v).forEach(function (b) { b.onclick = function () { var id = b.getAttribute('data-subwa'); openShare({ title: '✆ Send work plan · ' + subname(id), text: subMsg(id), suggest: ['s:' + id] }); }; });
    $$('[data-subtasks]', v).forEach(function (b) { b.onclick = function () { ui.tasks = { q: '', project: '', who: '', sub: b.getAttribute('data-subtasks'), status: 'all', priority: '', overdue: false }; location.hash = '#tasks'; }; });
  }
  function subForm(x) {
    var isNew = !x; x = x || { active: true, supervisor: me().id };
    var plan = canPlan();
    openModal({
      title: isNew ? 'Add sub-contractor' : 'Edit sub-contractor',
      body: (isNew && !plan ? '<div class="note-box">This will be sent to <b>' + esc(approverNames('manager')) + '</b> for approval before work can be assigned.</div>' : '') +
        '<label class="f"><span class="req">Name / firm</span><input type="text" name="name" value="' + esc(x.name) + '" placeholder="e.g. Shree Ganesh Civil Works"></label>' +
        '<div class="grid2"><label class="f"><span>Trade</span><input type="text" name="trade" value="' + esc(x.trade) + '" placeholder="Civil / Electrical / Erection…"></label>' +
        '<label class="f"><span>WhatsApp number</span><input type="text" name="phone" value="' + esc(x.phone) + '" placeholder="+91 98XXXXXXXX"></label></div>' +
        '<label class="f"><span class="req">Supervising officer</span><select name="supervisor">' + opts(staff().map(function (u) { return { v: u.id, l: u.name }; }), x.supervisor) + '</select></label>' +
        (isNew ? '' : '<label class="chk"><input type="checkbox" name="active"' + (x.active ? ' checked' : '') + '> Active</label>'),
      submit: isNew && !plan ? 'Send for approval' : 'Save',
      onSubmit: function (d) { if (!isNew) d.id = x.id; return api('saveSubcontractor', d).then(function (r) { requestToast(r, 'Sub-contractor'); }); }
    });
  }

  /* ================= approvals ================= */
  var REQ_TYPE = { task_new: 'New task', task_edit: 'Task change', task_modify: 'Officer asks for change', reorder: 'Sequence change', subcontractor: 'New sub-contractor' };
  function reqStatus(q) {
    var c = { pending: 'b-oh', approved: 'b-co', rejected: 'b-od', withdrawn: 'b-ca' }[q.status] || 'b-ns';
    return '<span class="b ' + c + '">' + esc(q.status.charAt(0).toUpperCase() + q.status.slice(1)) + '</span>';
  }
  function requestCard(q, canDecide) {
    var p = q.payload || {}, body = '';
    var fieldRow = function (k, v) { return v ? '<tr><td class="muted">' + k + '</td><td>' + v + '</td></tr>' : ''; };
    if (q.type === 'task_new' && p.fields) {
      var f = p.fields;
      body = '<table class="tbl compact"><tbody>' + fieldRow('Title', '<b>' + esc(f.title) + '</b>') + fieldRow('Site', esc(pname(f.project_id))) + fieldRow('Responsible', esc(anamesIds(f.assignees || f.assignee))) +
        fieldRow('Sub-contractor', esc(subname(f.subcontractor_id))) + fieldRow('Priority', esc(f.priority)) + fieldRow('Category', esc(f.category)) + fieldRow('Planned start', f.planned_start ? fmtDT(f.planned_start) : '') +
        fieldRow('Starts', f.start_rule === 'after' ? '⏱ after ' + esc(revVal('Depends on', f.depends_on)) + ' is completed · ' + durHText(f.dur_h) + ' allowed' : '') + fieldRow('Target', f.due_at ? fmtDT(f.due_at) : '') + fieldRow('Depends on', f.depends_on ? esc(revVal('Depends on', f.depends_on)) : '') + fieldRow('Description', esc(f.description)) + '</tbody></table>';
    } else if (q.type === 'task_edit' && p.changes) {
      body = '<table class="tbl compact"><thead><tr><th>Field</th><th>Current</th><th>Proposed</th></tr></thead><tbody>' + p.changes.map(function (c) {
        return '<tr><td>' + esc(c.label) + '</td><td class="muted">' + esc(revVal(c.label, c.old)) + '</td><td><b>' + esc(revVal(c.label, c.new)) + '</b></td></tr>';
      }).join('') + '</tbody></table>';
    } else if (q.type === 'reorder') {
      body = '<div class="small"><div class="muted">Site: ' + esc(pname(q.project_id)) + '</div><div class="muted">Current: ' + esc(p.old_order) + '</div><div><b>Proposed: ' + esc(p.new_order) + '</b></div></div>';
    } else if (q.type === 'task_modify' && p.fields) {
      var tq = q.task_id ? task(q.task_id) : null, row2 = function (label, cur, nw) { return nw ? '<tr><td>' + label + '</td><td class="muted">' + (cur ? fmtDT(cur) : '—') + '</td><td><b>' + fmtDT(nw) + '</b></td></tr>' : ''; };
      body = '<table class="tbl compact"><thead><tr><th>Field</th><th>Current</th><th>Requested</th></tr></thead><tbody>' + row2('Planned start', tq && tq.planned_start, p.fields.planned_start) + row2('Target date', tq && tq.due_at, p.fields.due_at) + '</tbody></table>';
    } else if (q.type === 'subcontractor') {
      var x = sub(p.sub_id);
      body = x ? '<div><b>' + esc(x.name) + '</b>' + (x.trade ? ' · ' + esc(x.trade) : '') + (x.phone ? ' · ' + esc(x.phone) : '') + '<div class="small muted">Supervisor: ' + esc(uname(x.supervisor)) + '</div></div>' : '';
    }
    var t = q.task_id ? task(q.task_id) : null;
    return '<div class="req-card' + (q.status === 'pending' ? ' pending' : '') + '"><div class="row"><span class="b b-role">' + esc(REQ_TYPE[q.type] || q.type) + '</span>' +
      (t ? '<a href="#" data-goto="' + esc(t.id) + '"><span class="code">' + esc(t.code) + '</span> ' + esc(t.title) + '</a>' : '<b>' + esc(q.summary) + '</b>') + '<span class="spacer"></span>' + reqStatus(q) + '</div>' +
      '<div class="small muted" style="margin:4px 0 8px">Requested by <b>' + esc(uname(q.requested_by)) + '</b> · ' + fmtDT(q.created_at) + ' · approver: ' + esc(approverNames(q.approver_role)) + '</div>' +
      body + (q.reason ? '<div class="small" style="margin-top:6px"><b>Reason:</b> ' + esc(q.reason) + '</div>' : '') +
      (q.decided_at ? '<div class="small muted" style="margin-top:6px">' + esc(q.status) + ' by ' + esc(uname(q.decided_by)) + ' · ' + fmtDT(q.decided_at) + (q.decision_note ? ' – ' + esc(q.decision_note) : '') + '</div>' : '') +
      (q.status === 'pending' && (canDecide || q.requested_by === me().id) ? '<div class="actions">' +
        (canDecide ? '<button class="btn green sm" data-approve="' + esc(q.id) + '">✔ Approve</button><button class="btn ghost-danger sm" data-reject="' + esc(q.id) + '">✗ Reject</button>' : '') +
        (q.requested_by === me().id ? '<button class="btn sm" data-withdraw="' + esc(q.id) + '">Withdraw</button>' : '') + '</div>' : '') + '</div>';
  }
  function viewApprovals(v) {
    var reqs = (S.requests || []).slice().sort(function (a, b) { return a.created_at < b.created_at ? 1 : -1; });
    var mineToDecide = pendingFor();
    var myReqs = reqs.filter(function (q) { return q.requested_by === me().id; });
    var decided = reqs.filter(function (q) { return q.status !== 'pending' && q.requested_by !== me().id; });
    var h = '<div class="page-head"><div><h2>Approvals</h2><div class="sub">' + approvalRules() + '</div></div></div>';
    if (canPlan()) {
      h += '<div class="card" style="margin-bottom:16px"><div class="card-head"><h3>Waiting for your approval (' + mineToDecide.length + ')</h3></div><div class="card-pad">' +
        (mineToDecide.length ? mineToDecide.map(function (q) { return requestCard(q, true); }).join('') : '<div class="empty">Nothing waiting. 👍</div>') + '</div></div>';
      var others = reqs.filter(function (q) { return q.status === 'pending' && mineToDecide.indexOf(q) < 0 && q.requested_by !== me().id; });
      if (others.length) h += '<div class="card" style="margin-bottom:16px"><div class="card-head"><h3>Pending with others (' + others.length + ')</h3></div><div class="card-pad">' + others.map(function (q) { return requestCard(q, false); }).join('') + '</div></div>';
    }
    if (!isTop()) h += '<div class="card" style="margin-bottom:16px"><div class="card-head"><h3>My requests (' + myReqs.length + ')</h3></div><div class="card-pad">' +
      (myReqs.length ? myReqs.map(function (q) { return requestCard(q, false); }).join('') : '<div class="empty">You have not sent any requests.</div>') + '</div></div>';
    if (canPlan() && decided.length) h += '<div class="card"><div class="card-head"><h3>Recent decisions (60 days)</h3></div><div class="card-pad">' + decided.slice(0, 30).map(function (q) { return requestCard(q, false); }).join('') + '</div></div>';
    v.innerHTML = h;
    $$('[data-goto]', v).forEach(function (a) { a.onclick = function (e) { e.preventDefault(); openTask(a.getAttribute('data-goto')); }; });
    $$('[data-approve]', v).forEach(function (b) {
      b.onclick = function () { b.disabled = true; api('decideRequest', { id: b.getAttribute('data-approve'), decision: 'approve' }).then(function () { toast('Approved and applied'); render(); }).catch(function (e) { b.disabled = false; toast(e.message, true); }); };
    });
    $$('[data-reject]', v).forEach(function (b) {
      b.onclick = function () {
        promptNote('Reject request', 'Reason (optional)', false, 'Reject', 'danger').then(function (note) {
          if (note === null) return;
          api('decideRequest', { id: b.getAttribute('data-reject'), decision: 'reject', note: note }).then(function () { toast('Request rejected'); render(); }).catch(function (e) { toast(e.message, true); });
        });
      };
    });
    $$('[data-withdraw]', v).forEach(function (b) {
      b.onclick = function () { api('cancelRequest', { id: b.getAttribute('data-withdraw') }).then(function () { toast('Request withdrawn'); render(); }).catch(function (e) { toast(e.message, true); }); };
    });
  }
  function approvalRules() {
    var o = approverNames('owner'), m = approverNames('manager');
    return 'Planner changes (new tasks, edits, priority &amp; sequence) → ' + esc(o) + '. Sub-contractors and sub-contractor work → ' + esc(m) + '. Ground-execution requests → ' + esc(m) + '. ' + esc(o) + ' can decide any request.';
  }

  /* ================= daily reports ================= */
  /* ================= automatic daily report (built by the server from task activity) ================= */
  function repTabs(cur) {
    return '<div class="seg-tabs no-print"><button type="button" data-rtab="auto" class="' + (cur === 'auto' ? 'on' : '') + '">🤖 Automatic daily report</button><button type="button" data-rtab="manual" class="' + (cur === 'manual' ? 'on' : '') + '">✍ Submitted site reports</button></div>';
  }
  function bindRepTabs(v) { $$('[data-rtab]', v).forEach(function (b) { b.onclick = function () { ui.reports.tab = b.getAttribute('data-rtab'); render(); }; }); }
  function autoRepText(r) {
    var L = ['📋 *Daily report – ' + uname(r.user_id) + '*', fmtD(r.date) + (r.live ? ' (so far)' : '')];
    var sec = function (t, txt) { if (txt) { L.push('', t); txt.split('\n').forEach(function (x) { L.push('• ' + x); }); } };
    sec('🚨 Emergency', r.emergency); sec('📋 Activities', r.activities); sec('⏳ Open work without an update', r.pending); sec('☀ Morning update', r.morning); sec('🚜 Machines, crews & readings', r.resources);
    L.push('', appUrl());
    return L.join('\n');
  }
  function viewAutoReports(v) {
    var today = istToday(), f = ui.reports, d = f.autoDate || today, team = seeTeam() || isPlanner();
    var dates = []; for (var i = 0; i < 14; i++) { var dd = addDays(today, -i); dates.push({ v: dd, l: (i === 0 ? 'Today (live) · ' : i === 1 ? 'Yesterday · ' : '') + fmtD(dd) }); }
    var list = (S.dayreports || []).filter(function (r) { return r.date === d && (!f.who || r.user_id === f.who); })
      .sort(function (a, b) { return uname(a.user_id) < uname(b.user_id) ? -1 : 1; });
    var h = '<div class="page-head"><div><h2>Daily Reports</h2><div class="sub">Prepared automatically from what happened on the tasks: assignments, starts, progress updates, completions, emergencies, morning update, machines and readings. Today\'s report updates live; each day is saved automatically at night.</div></div><div class="spacer"></div>' +
      '<button class="btn no-print" data-act="print">⎙ Print</button></div>' + repTabs('auto');
    h += '<div class="card card-pad no-print" style="margin-bottom:12px"><div class="row"><select id="arDate" style="width:auto">' + opts(dates, d) + '</select>' +
      (team ? '<select id="arWho" style="width:auto">' + opts(staff().filter(function (u) { return u.role !== 'owner' || isTop(); }).map(function (u) { return { v: u.id, l: u.name }; }), f.who, 'All officers') + '</select>' : '') + '</div></div>';
    if (team) {
      var ppl = staff().filter(function (u) { return u.role !== 'owner'; });
      h += '<div class="card card-pad" style="margin-bottom:12px"><div class="chips">' + ppl.map(function (u) {
        var r = list.filter(function (x) { return x.user_id === u.id; })[0], st = r ? parseJsonSafe(r.stats) : null;
        return '<span class="chip ' + (r && (st.events || r.morning) ? 'ok' : 'no') + '">' + esc(u.name) + (r ? ' · ' + (st.events || 0) + ' update' + (st.events === 1 ? '' : 's') + (st.emg ? ' · 🚨' + st.emg : '') : ' · no activity') + '</span>';
      }).join('') + '</div></div>';
    }
    var sec = function (title, txt, cls) { return txt ? '<div class="dr-sec">' + title + '</div>' + txt.split('\n').map(function (x) { return '<div class="dr-line ' + (cls || '') + '">' + esc(x) + '</div>'; }).join('') : ''; };
    h += list.length ? list.map(function (r) {
      var st = parseJsonSafe(r.stats), mine = r.user_id === me().id;
      return '<div class="card card-pad" style="margin-bottom:12px"><div class="row"><b>' + esc(uname(r.user_id)) + '</b><span class="muted">· ' + esc(fmtD(r.date)) + '</span>' +
        (r.live ? '<span class="chip">● live – updates as work is posted</span>' : '<span class="chip ok">✓ saved automatically</span>') +
        '<span class="small muted">' + (st.events || 0) + ' updates · ' + (st.done || 0) + ' completed' + (st.open ? ' · ' + st.open + ' without update' : '') + '</span><span class="spacer"></span>' +
        '<button type="button" class="btn sm green no-print" data-arwa="' + esc(r.id) + '">✆ WhatsApp</button>' + (mine && !isVisitor() ? '<button type="button" class="btn sm no-print" data-arfill="' + esc(r.id) + '">✍ Site report from this</button>' : '') + '</div>' +
        sec('🚨 Emergency', r.emergency, 'emg') + sec('📋 Activities', r.activities) + sec('⏳ Open work without an update', r.pending, 'pend') + sec('☀ Morning update', r.morning) + sec('🚜 Machines, crews & readings', r.resources) + '</div>';
    }).join('') : '<div class="card"><div class="empty">No activity recorded for ' + esc(fmtD(d)) + (f.who ? ' for ' + esc(uname(f.who)) : '') + '. Every task update, start, completion and morning update appears here automatically.</div></div>';
    v.innerHTML = h;
    bindRepTabs(v);
    $('#arDate').onchange = function () { ui.reports.autoDate = this.value; viewAutoReports(v); };
    if ($('#arWho')) $('#arWho').onchange = function () { ui.reports.who = this.value; viewAutoReports(v); };
    var byId = function (id) { return (S.dayreports || []).filter(function (x) { return x.id === id; })[0]; };
    $$('[data-arwa]', v).forEach(function (b) { b.onclick = function () { var r = byId(b.getAttribute('data-arwa')); if (r) window.open('https://wa.me/?text=' + encodeURIComponent(autoRepText(r)), '_blank', 'noopener'); }; });
    $$('[data-arfill]', v).forEach(function (b) {
      b.onclick = function () {
        var r = byId(b.getAttribute('data-arfill')); if (!r) return;
        var have = S.reports.filter(function (x) { return x.user_id === me().id && x.date === r.date; })[0];
        if (have) { toast('You already submitted a report for ' + fmtD(r.date) + ' – opening it'); return reportForm(have); }
        reportForm({ date: r.date, emg_notes: r.emergency, work_done: [r.activities, r.pending ? 'Pending: ' + r.pending.replace(/\n/g, '; ') : ''].filter(Boolean).join('\n'), manpower: r.resources.replace(/\n/g, '; ') });
      };
    });
    $$('[data-task]', v).forEach(function (el) { el.onclick = function () { openTask(el.getAttribute('data-task')); }; });
  }
  function parseJsonSafe(x) { try { return JSON.parse(x || '{}') || {}; } catch (e) { return {}; } }

  function viewReports(v) {
    if ((ui.reports.tab || 'auto') === 'auto' && (!isVisitor() || isMonitor())) return viewAutoReports(v);
    var plan = canPlan(), team = seeTeam(), f = ui.reports;
    var list = S.reports.filter(function (r) {
      if (f.who && r.user_id !== f.who) return false;
      if (f.project && r.project_id !== f.project) return false;
      if (f.from && r.date < f.from) return false;
      if (f.to && r.date > f.to) return false;
      return true;
    }).sort(function (a, b) { return a.date < b.date ? 1 : a.date > b.date ? -1 : (a.created_at < b.created_at ? 1 : -1); });
    var h = '<div class="page-head"><div><h2>Daily Site Reports</h2><div class="sub">One report per site per day: work done, manpower, material, hindrances and next-day plan.</div></div><div class="spacer"></div>' +
      (plan ? '<button class="btn" id="csvRep">⇩ Export CSV</button>' : '') + (isVisitor() ? '' : '<button class="btn primary" data-report-new>+ Submit report</button>') + '</div>' + (isVisitor() && !isMonitor() ? '' : repTabs('manual'));
    if (team) {
      var today = todayStr();
      h += '<div class="card card-pad" style="margin-bottom:16px"><div class="row" style="margin-bottom:8px"><b>Today\'s reporting status</b><span class="small muted">' + esc(fmtD(today)) + '</span></div><div class="chips">' +
        staff().filter(function (u) { return u.role !== 'owner'; }).map(function (u) {
          var n = S.reports.filter(function (r) { return r.user_id === u.id && r.date === today; }).length;
          return '<span class="chip ' + (n ? 'ok' : 'no') + '">' + (n ? '✓ ' : '✗ ') + esc(u.name) + (n > 1 ? ' (' + n + ')' : '') + '</span>';
        }).join('') + '</div></div>';
    } else {
      h += '<div class="card" style="margin-bottom:16px">' + reportReminder() + '</div>';
    }
    h += '<div class="card"><div class="filters" style="grid-template-columns:repeat(4,1fr) auto">' +
      (team ? '<select id="rw">' + opts(staff().map(function (u) { return { v: u.id, l: u.name }; }), f.who, 'All officers') + '</select>' : '<span></span>') +
      '<select id="rp">' + opts(S.projects.map(function (p) { return { v: p.id, l: p.name }; }), f.project, 'All sites') + '</select>' +
      '<input type="date" id="rf" value="' + esc(f.from) + '" title="From date">' +
      '<input type="date" id="rt" value="' + esc(f.to) + '" title="To date"><button class="btn sm" id="rclr">Clear</button></div>';
    h += list.length ? list.slice(0, 200).map(function (r) {
      var mine = r.user_id === me().id;
      var row = function (k, val, cls) { return val ? '<dt>' + k + '</dt><dd class="' + (cls || '') + '">' + esc(val) + '</dd>' : ''; };
      return '<div class="rep"><div class="row"><b>' + esc(fmtD(r.date)) + '</b><span class="muted">·</span><span>' + esc(uname(r.user_id)) + '</span><span class="muted">· ' + esc(pname(r.project_id)) + '</span>' +
        (r.emg_notes ? '<span class="b b-od">🚨 Emergency</span>' : '') + (r.issues ? '<span class="b b-od">Hindrance reported</span>' : '') + '<span class="spacer"></span>' +
        ((mine || plan) ? '<button class="btn sm" data-redit="' + esc(r.id) + '">Edit</button><button class="btn sm ghost-danger" data-rdel="' + esc(r.id) + '">Delete</button>' : '') + '</div>' +
        '<dl>' + row('🚨 Emergency work', r.emg_notes, 'issue') + row(r.emg_notes ? 'Other activities' : 'Work done', r.work_done) + row('Manpower / machinery', r.manpower) + row('Material', r.materials) + row('Hindrances / issues', r.issues, 'issue') + row('Plan for next day', r.next_plan) + row('Weather', r.weather) + '</dl>' +
        '<div class="small muted" style="margin-top:6px">Submitted ' + fmtDT(r.created_at) + (r.updated_at && r.updated_at !== r.created_at ? ' · edited ' + fmtDT(r.updated_at) : '') + '</div></div>';
    }).join('') : '<div class="empty">No reports found.</div>';
    h += '</div>';
    v.innerHTML = h;
    bindRepTabs(v);
    var upd = function () { ui.reports = { tab: 'manual', autoDate: ui.reports.autoDate, who: $('#rw') ? $('#rw').value : '', project: $('#rp').value, from: $('#rf').value, to: $('#rt').value }; viewReports(v); };
    ['#rw', '#rp', '#rf', '#rt'].forEach(function (s) { if ($(s)) $(s).onchange = upd; });
    $('#rclr').onclick = function () { ui.reports = { tab: 'manual', who: '', project: '', from: '', to: '' }; viewReports(v); };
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
    var isNew = !r || !r.id; r = r || {};
    var myOpen = S.tasks.filter(function (t) { return isMineT(t, me().id) && isOpen(t); });
    var defProject = r.project_id || (myOpen[0] || {}).project_id || (activeProjects()[0] || {}).id;
    openModal({
      title: isNew ? 'Submit daily report' : 'Edit daily report',
      body: '<div class="grid2"><label class="f"><span class="req">Date</span><input type="date" name="date" value="' + esc(r.date || todayStr()) + '" max="' + todayStr(1) + '"></label>' +
        '<label class="f"><span class="req">Site / Project</span><select name="project_id">' + opts(activeProjects().map(function (p) { return { v: p.id, l: p.name }; }), defProject) + '</select></label></div>' +
        emgReportHtml(r) +
        '<label class="f"><span>📋 Other activities – work done today</span><textarea name="work_done" rows="4" placeholder="Activities completed, quantities, locations…">' + esc(r.work_done) + '</textarea></label>' +
        '<div class="grid2"><label class="f"><span>Manpower / machinery / sub-contractors</span><input type="text" name="manpower" value="' + esc(r.manpower) + '" placeholder="e.g. 12 labour, 2 mason, 1 JCB"></label>' +
        '<label class="f"><span>Material received / used</span><input type="text" name="materials" value="' + esc(r.materials) + '" placeholder="e.g. Cement 50 bags received"></label></div>' +
        '<label class="f"><span>Hindrances / issues</span><textarea name="issues" rows="2" placeholder="Anything blocking work, shortages, safety, client queries…">' + esc(r.issues) + '</textarea></label>' +
        '<label class="f"><span>Plan for next day</span><textarea name="next_plan" rows="2">' + esc(r.next_plan) + '</textarea></label>' +
        '<label class="f"><span>Weather</span><select name="weather">' + opts(['Clear', 'Cloudy', 'Rain', 'Heavy rain', 'Extreme heat', 'Windy'], r.weather || 'Clear') + '</select></label>',
      submit: isNew ? 'Submit report' : 'Save',
      onOpen: function (m) { $$('[data-emgins]', m.el).forEach(function (b) { b.onclick = function () { var ta = m.form.emg_notes; ta.value = (ta.value ? ta.value.replace(/\s*$/, '') + '\n' : '') + b.getAttribute('data-emgins'); ta.focus(); }; }); },
      onSubmit: function (d) { if (!d.work_done.trim() && !d.emg_notes.trim()) throw new Error('Write the emergency work or the other activities done today'); if (!isNew) d.id = r.id; return api('saveReport', d).then(function () { toast(isNew ? 'Daily report submitted' : 'Report updated'); }); }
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
    var mine = S.tasks.filter(function (t) { return isMineT(t, u.id) && t.status !== 'Cancelled' && ms(t.assigned_at || t.created_at) >= from; });
    var done = mine.filter(isDone), open = mine.filter(isOpen);
    var withDue = done.filter(function (t) { return t.due_at; });
    var resp = mine.map(responseMs).filter(function (x) { return x != null; });
    var res = done.map(resolutionMs).filter(function (x) { return x != null; });
    var od = open.filter(isOverdue).length;
    var reps = S.reports.filter(function (r) { return r.user_id === u.id && Date.parse(r.date + 'T00:00:00') >= from; });
    var repDays = {}; reps.forEach(function (r) { repDays[r.date] = 1; });
    var repStart = from || Math.min.apply(null, reps.map(function (r) { return Date.parse(r.date + 'T00:00:00'); }).concat(mine.map(function (t) { return ms(t.assigned_at || t.created_at); })).concat([to]));
    var wd = workDays(repStart, to);
    var m = {
      assigned: mine.length, done: done.length, open: open.length, overdue: od,
      emergencies: done.filter(function (t) { return t.priority === 'Emergency'; }).length,
      completion: mine.length ? done.length / mine.length : null,
      onTime: withDue.length ? withDue.filter(onTime).length / withDue.length : null,
      avgResp: avg(resp), avgRes: avg(res),
      reports: Object.keys(repDays).length, reportRate: u.role !== 'owner' && wd ? Math.min(1, Object.keys(repDays).length / wd) : null,
      overdueFree: open.length ? 1 - od / open.length : (mine.length ? 1 : null)
    };
    var parts = [[m.onTime, 40], [m.completion, 25], [m.reportRate, 20], [m.overdueFree, 15]].filter(function (p) { return p[0] != null; });
    var wsum = parts.reduce(function (a, p) { return a + p[1]; }, 0);
    m.att = attPct(u.id, from);
    m.score = wsum ? Math.round(parts.reduce(function (a, p) { return a + p[0] * p[1]; }, 0) / wsum * 100) : null;
    return m;
  }
  function viewPerformance(v) {
    var plan = canPlan(), key = ui.perf.range, from = rangeStart(key);
    var users = seeTeam() ? staff().filter(function (u) { return u.role !== 'owner' || S.tasks.some(function (t) { return isMineT(t, u.id); }); }) : [me()];
    var rows = users.map(function (u) { return { u: u, m: perfFor(u, from) }; }).sort(function (a, b) { return (b.m.score || -1) - (a.m.score || -1); });
    var h = '<div class="page-head"><div><h2>Employee Performance</h2><div class="sub">' + (seeTeam() ? 'Whole team' : 'Your performance') + ' · tasks assigned in the selected period</div></div><div class="spacer"></div>' +
      '<select id="pr" style="width:auto">' + opts([{ v: 'month', l: 'This month' }, { v: '30', l: 'Last 30 days' }, { v: '90', l: 'Last 90 days' }], key) + '</select>' +
      (plan ? '<button class="btn" id="csvPerf">⇩ Export CSV</button>' : '') + '</div>';
    h += '<div class="card" style="margin-bottom:16px"><div class="tbl-wrap"><table class="tbl"><thead><tr><th>Person</th><th>Score</th><th class="num">Assigned</th><th class="num">Completed</th><th class="num">Open</th><th class="num">Overdue</th><th class="num">On-time</th><th class="num">Avg response</th><th class="num">Avg resolution</th><th class="num">Emergencies closed</th><th class="num">Report days</th><th class="num">Reporting</th><th class="num">Attendance</th></tr></thead><tbody>' +
      (rows.length ? rows.map(function (r) {
        var m = r.m, sc = m.score, col = sc == null ? '#b8c0cc' : sc >= 80 ? 'var(--green)' : sc >= 60 ? 'var(--gold)' : 'var(--red)';
        return '<tr><td><b>' + esc(r.u.name) + '</b><div class="small muted">' + esc(roleName(r.u.role)) + '</div></td>' +
          '<td><div class="score"><div class="bar"><i style="width:' + (sc || 0) + '%;background:' + col + '"></i></div><b>' + (sc == null ? '—' : sc) + '</b></div></td>' +
          '<td class="num">' + m.assigned + '</td><td class="num">' + m.done + '</td><td class="num">' + m.open + '</td><td class="num"' + (m.overdue ? ' style="color:var(--red);font-weight:700"' : '') + '>' + m.overdue + '</td>' +
          '<td class="num">' + pct(m.onTime) + '</td><td class="num">' + dur(m.avgResp) + '</td><td class="num">' + dur(m.avgRes) + '</td><td class="num">' + m.emergencies + '</td><td class="num">' + m.reports + '</td><td class="num">' + pct(m.reportRate) + '</td><td class="num"' + (m.att != null && m.att < 0.8 ? ' style="color:var(--red);font-weight:700"' : '') + '>' + pct(m.att) + '</td></tr>';
      }).join('') : '<tr><td colspan="13" class="empty">No data.</td></tr>') + '</tbody></table></div></div>';
    h += '<div class="card card-pad small muted"><b style="color:var(--ink)">How the score is calculated (0–100)</b><br>' +
      '40% on-time completion · 25% completion rate · 20% daily-report discipline (days reported ÷ working days Mon–Sat) · 15% no-overdue factor. ' +
      'Parts with no data are left out and the rest re-weighted. <b>Response</b> = assigned → acknowledged/started. <b>Resolution</b> = assigned → completed.</div>';
    v.innerHTML = h;
    $('#pr').onchange = function () { ui.perf.range = this.value; viewPerformance(v); };
    if ($('#csvPerf')) $('#csvPerf').onclick = function () {
      csv('performance-' + key + '-' + todayStr() + '.csv', [['Person', 'Role', 'Score', 'Assigned', 'Completed', 'Open', 'Overdue', 'On-time %', 'Avg response (h)', 'Avg resolution (h)', 'Emergencies closed', 'Report days', 'Reporting %']].concat(rows.map(function (r) {
        var m = r.m;
        return [r.u.name, roleName(r.u.role), m.score == null ? '' : m.score, m.assigned, m.done, m.open, m.overdue, m.onTime == null ? '' : Math.round(m.onTime * 100), hrs(m.avgResp), hrs(m.avgRes), m.emergencies, m.reports, m.reportRate == null ? '' : Math.round(m.reportRate * 100)];
      })));
    };
  }

  /* ================= printable summary ================= */
  function periodRange(sm) {
    var t0 = dayStart(now()), d = new Date();
    if (sm.period === 'today') return { from: t0, to: now(), label: 'Today · ' + df.format(d) };
    if (sm.period === '7d') return { from: t0 - 6 * 864e5, to: now(), label: 'Last 7 days · ' + df.format(new Date(t0 - 6 * 864e5)) + ' – ' + df.format(d) };
    if (sm.period === 'month') { var s = new Date(d.getFullYear(), d.getMonth() - 1, 1).getTime(), e = new Date(d.getFullYear(), d.getMonth(), 1).getTime() - 1; return { from: s, to: e, label: 'Last month · ' + mf.format(new Date(s)) }; }
    var f = sm.from ? Date.parse(sm.from + 'T00:00:00') : t0, tt = sm.to ? Date.parse(sm.to + 'T00:00:00') + 864e5 - 1 : now();
    return { from: f, to: tt, label: 'Custom · ' + df.format(new Date(f)) + ' – ' + df.format(new Date(tt)) };
  }
  function viewSummary(v) {
    var sm = ui.summary, pr = periodRange(sm);
    var key = pr.from + '-' + pr.to;
    var h = '<div class="page-head no-print"><div><h2>Print Summary</h2><div class="sub">Task summary for printing or saving as PDF</div></div><div class="spacer"></div>' +
      '<div class="seg">' + [['today', 'Today'], ['7d', 'Last 7 Days'], ['month', 'Last Month'], ['custom', 'Custom']].map(function (p) { return '<button class="btn sm' + (sm.period === p[0] ? ' primary' : '') + '" data-per="' + p[0] + '">' + p[1] + '</button>'; }).join('') + '</div>' +
      (sm.period === 'custom' ? '<input type="date" id="smf" value="' + esc(sm.from) + '" style="width:auto"><input type="date" id="smt" value="' + esc(sm.to) + '" style="width:auto">' : '') +
      '<button class="btn gold" id="smPrint">⎙ Print / Save PDF</button></div>';
    h += '<div id="smBody">' + (sm.data && sm.key === key ? summaryHtml(pr, sm.data) : '<div class="card empty">Loading…</div>') + '</div>';
    v.innerHTML = h;
    $$('[data-per]', v).forEach(function (b) { b.onclick = function () { sm.period = b.getAttribute('data-per'); if (sm.period === 'custom' && !sm.from) { sm.from = todayStr(-30); sm.to = todayStr(); } viewSummary(v); }; });
    if ($('#smf')) { $('#smf').onchange = function () { sm.from = this.value; viewSummary(v); }; $('#smt').onchange = function () { sm.to = this.value; viewSummary(v); }; }
    $('#smPrint').onclick = function () { window.print(); };
    if (!(sm.data && sm.key === key)) {
      api('summary', { from: new Date(pr.from).toISOString(), to: new Date(pr.to).toISOString() }, true).then(function (r) {
        sm.data = r.summary; sm.key = key;
        if (route() === 'summary' && $('#smBody')) $('#smBody').innerHTML = summaryHtml(pr, sm.data);
      }).catch(function (e) { if ($('#smBody')) $('#smBody').innerHTML = '<div class="card empty">' + esc(e.message) + '</div>'; });
    }
  }
  function summaryHtml(pr, data) {
    var inR = function (iso) { var x = ms(iso); return !isNaN(x) && x >= pr.from && x <= pr.to; };
    var dIn = function (ds) { var x = Date.parse(ds + 'T12:00:00'); return x >= dayStart(pr.from) && x <= pr.to + 1; };
    var byId = {}; S.tasks.concat(data.tasks || []).forEach(function (t) { byId[t.id] = t; });
    var all = Object.keys(byId).map(function (k) { return byId[k]; });
    var created = all.filter(function (t) { return inR(t.created_at); });
    var completed = all.filter(function (t) { return isDone(t) && inR(t.completed_at); });
    var withDue = completed.filter(function (t) { return t.due_at; });
    var ot = withDue.length ? withDue.filter(onTime).length / withDue.length : null;
    var open = all.filter(isOpen), od = open.filter(isOverdue);
    var emgR = all.filter(function (t) { return t.priority === 'Emergency' && inR(t.created_at); });
    var emgC = completed.filter(function (t) { return t.priority === 'Emergency'; });
    var reports = (data.reports || S.reports).filter(function (r) { return dIn(r.date); });
    var taskRevs = data.revisions.filter(function (r) { return r.task_id; }), seqRevs = data.revisions.filter(function (r) { return !r.task_id; });
    var decided = data.requests.filter(function (q) { return q.status !== 'pending' && inR(q.decided_at); });
    var avgRes = avg(completed.map(resolutionMs).filter(function (x) { return x != null; }));
    var kp = function (val, label, cls) { return '<div class="card kpi ' + (cls || '') + '" style="cursor:default"><div class="v">' + val + '</div><div class="l">' + label + '</div></div>'; };
    var h = '<div class="print-head"><div class="brand brand-print"><img class="brand-logo" src="brand-logo.png" alt="Royal Infra Projects" width="600" height="395"><div class="brand-sub">Task Planning &amp; Monitoring</div></div>' +
      '<div class="right"><h2>Task Summary</h2><div><b>' + esc(pr.label) + '</b></div><div class="small muted">Prepared by ' + esc(me().name) + ' · ' + fmtDT(new Date().toISOString()) + '</div></div></div>';
    h += '<div class="kpis">' + kp(created.length, 'Tasks created') + kp(completed.length, 'Completed', 'green') + kp(pct(ot), 'On-time completion') +
      kp(avgRes == null ? '—' : dur(avgRes), 'Avg resolution') + kp(emgR.length + ' / ' + emgC.length, 'Emergencies raised / closed', emgR.length ? 'red' : '') +
      kp(od.length, 'Overdue now', od.length ? 'red' : '') + kp(open.length, 'Open now') + kp(reports.length, 'Daily reports') +
      kp(taskRevs.length + seqRevs.length, 'Plan revisions') + kp(decided.length, 'Approvals decided') + '</div>';
    // per person
    var people = staff();
    h += '<div class="card print-block" style="margin-bottom:16px"><div class="card-head"><h3>By person</h3></div><div class="tbl-wrap"><table class="tbl"><thead><tr><th>Person</th><th>Role</th><th class="num">New assigned</th><th class="num">Completed</th><th class="num">On-time</th><th class="num">Updates posted</th><th class="num">Report days</th><th class="num">Open now</th><th class="num">Overdue now</th></tr></thead><tbody>' +
      people.map(function (u) {
        var c = completed.filter(function (t) { return isMineT(t, u.id); }), cd = c.filter(function (t) { return t.due_at; });
        var rd = {}; reports.filter(function (r) { return r.user_id === u.id; }).forEach(function (r) { rd[r.date] = 1; });
        var o = open.filter(function (t) { return isMineT(t, u.id); });
        return '<tr><td><b>' + esc(u.name) + '</b></td><td class="small muted">' + esc(roleName(u.role)) + '</td><td class="num">' + all.filter(function (t) { return isMineT(t, u.id) && inR(t.assigned_at || t.created_at); }).length + '</td>' +
          '<td class="num">' + c.length + '</td><td class="num">' + pct(cd.length ? cd.filter(onTime).length / cd.length : null) + '</td><td class="num">' + data.updates.filter(function (x) { return x.user_id === u.id && x.kind === 'update'; }).length + '</td>' +
          '<td class="num">' + Object.keys(rd).length + '</td><td class="num">' + o.length + '</td><td class="num"' + (o.filter(isOverdue).length ? ' style="color:var(--red);font-weight:700"' : '') + '>' + o.filter(isOverdue).length + '</td></tr>';
      }).join('') + '</tbody></table></div></div>';
    // per site
    h += '<div class="card print-block" style="margin-bottom:16px"><div class="card-head"><h3>By site / project</h3></div><div class="tbl-wrap"><table class="tbl"><thead><tr><th>Site</th><th class="num">Created</th><th class="num">Completed</th><th class="num">Open now</th><th class="num">Overdue now</th><th>Overall progress</th></tr></thead><tbody>' +
      S.projects.filter(function (p) { return S.tasks.some(function (t) { return t.project_id === p.id; }); }).map(function (p) {
        var ts = all.filter(function (t) { return t.project_id === p.id && t.status !== 'Cancelled'; }), dn = ts.filter(isDone).length;
        return '<tr><td><b>' + esc(p.name) + '</b></td><td class="num">' + created.filter(function (t) { return t.project_id === p.id; }).length + '</td><td class="num">' + completed.filter(function (t) { return t.project_id === p.id; }).length + '</td>' +
          '<td class="num">' + ts.filter(isOpen).length + '</td><td class="num">' + ts.filter(isOverdue).length + '</td><td><div class="score"><div class="bar"><i style="width:' + (ts.length ? dn / ts.length * 100 : 0) + '%;background:var(--green)"></i></div><b>' + (ts.length ? Math.round(dn / ts.length * 100) : 0) + '%</b></div></td></tr>';
      }).join('') + '</tbody></table></div></div>';
    var taskTable = function (title, list, cols) {
      if (!list.length) return '<div class="card print-block" style="margin-bottom:16px"><div class="card-head"><h3>' + title + ' (0)</h3></div><div class="empty">None.</div></div>';
      return '<div class="card print-block" style="margin-bottom:16px"><div class="card-head"><h3>' + title + ' (' + list.length + ')</h3></div><div class="tbl-wrap"><table class="tbl"><thead><tr><th>Code</th><th>Task</th><th>Site</th><th>Responsible</th>' + cols.map(function (c) { return '<th>' + c[0] + '</th>'; }).join('') + '</tr></thead><tbody>' +
        list.map(function (t) { return '<tr><td class="code">' + esc(t.code) + '</td><td>' + esc(t.title) + (t.subcontractor_id ? '<div class="small muted">⚒ ' + esc(subname(t.subcontractor_id)) + '</div>' : '') + '</td><td>' + esc(pname(t.project_id)) + '</td><td>' + esc(anames(t)) + '</td>' + cols.map(function (c) { return '<td class="nowrap">' + c[1](t) + '</td>'; }).join('') + '</tr>'; }).join('') + '</tbody></table></div></div>';
    };
    h += taskTable('Completed in period', sortTasks(completed), [['Completed', function (t) { return fmtDT(t.completed_at); }], ['Time taken', function (t) { return dur(resolutionMs(t)); }], ['On time', function (t) { return onTime(t) ? '<span style="color:var(--green)">Yes</span>' : '<span style="color:var(--red)">Late ' + dur(ms(t.completed_at) - ms(t.due_at)) + '</span>'; }]]);
    h += taskTable('Overdue right now', sortTasks(od), [['Target', function (t) { return fmtDT(t.due_at); }], ['Late by', function (t) { return '<span style="color:var(--red)">' + dur(now() - ms(t.due_at)) + '</span>'; }], ['Status', function (t) { return esc(t.status) + ' · ' + t.progress + '%'; }]]);
    h += taskTable('New tasks created', sortTasks(created), [['Priority', function (t) { return esc(t.priority); }], ['Target', function (t) { return fmtDT(t.due_at); }], ['Status', function (t) { return esc(t.status); }]]);
    if (emgR.length) h += taskTable('Emergencies raised', emgR, [['Raised', function (t) { return fmtDT(t.created_at); }], ['Response', function (t) { return dur(responseMs(t)); }], ['Status', function (t) { return esc(t.status); }]]);
    if (taskRevs.length || seqRevs.length) {
      h += '<div class="card print-block" style="margin-bottom:16px"><div class="card-head"><h3>Plan revisions (' + (taskRevs.length + seqRevs.length) + ')</h3></div><div class="tbl-wrap"><table class="tbl"><thead><tr><th>When</th><th>Task / site</th><th>Change</th><th>Reason</th><th>By</th></tr></thead><tbody>' +
        taskRevs.concat(seqRevs).sort(function (a, b) { return a.at < b.at ? 1 : -1; }).map(function (r) {
          var t = r.task_id ? task(r.task_id) : null;
          return '<tr><td class="nowrap">' + fmtDT(r.at) + '</td><td>' + (t ? '<span class="code">' + esc(t.code) + '</span> ' + esc(t.title) : esc(pname(r.project_id)) + ' (sequence)') + '</td><td class="small"><b>' + esc(r.field) + ':</b> ' + esc(revVal(r.field, r.old_value)) + ' → ' + esc(revVal(r.field, r.new_value)) + '</td><td>' + esc(r.reason) + '</td><td>' + esc(uname(r.user_id)) + (r.approved_by ? '<div class="small muted">approved ' + esc(uname(r.approved_by)) + '</div>' : '') + '</td></tr>';
        }).join('') + '</tbody></table></div></div>';
    }
    var hind = reports.filter(function (r) { return r.issues; });
    if (hind.length) {
      h += '<div class="card print-block" style="margin-bottom:16px"><div class="card-head"><h3>Hindrances reported (' + hind.length + ')</h3></div><div class="tbl-wrap"><table class="tbl"><thead><tr><th>Date</th><th>Officer</th><th>Site</th><th>Hindrance</th></tr></thead><tbody>' +
        hind.map(function (r) { return '<tr><td class="nowrap">' + fmtD(r.date) + '</td><td>' + esc(uname(r.user_id)) + '</td><td>' + esc(pname(r.project_id)) + '</td><td>' + esc(r.issues) + '</td></tr>'; }).join('') + '</tbody></table></div></div>';
    }
    if (decided.length) {
      h += '<div class="card print-block" style="margin-bottom:16px"><div class="card-head"><h3>Approval decisions (' + decided.length + ')</h3></div><div class="tbl-wrap"><table class="tbl"><thead><tr><th>Decided</th><th>Type</th><th>Item</th><th>Requested by</th><th>Decision</th></tr></thead><tbody>' +
        decided.map(function (q) { return '<tr><td class="nowrap">' + fmtDT(q.decided_at) + '</td><td>' + esc(REQ_TYPE[q.type] || q.type) + '</td><td>' + esc(q.summary) + '</td><td>' + esc(uname(q.requested_by)) + '</td><td>' + esc(q.status) + ' by ' + esc(uname(q.decided_by)) + '</td></tr>'; }).join('') + '</tbody></table></div></div>';
    }
    var rds = (data.readings || []).slice().sort(function (a, b) { return a.date < b.date ? 1 : -1; });
    if (rds.length) {
      h += '<div class="card print-block" style="margin-bottom:16px"><div class="card-head"><h3>Readings &amp; activity (' + rds.length + ') · ' + rds.filter(function (x) { return x.recorded; }).length + ' recorded</h3></div><div class="tbl-wrap"><table class="tbl"><thead><tr><th>Date</th><th>By</th><th>Site / sub-contractor</th><th>Work &amp; location</th><th class="num">Quantity</th><th>Details</th><th>Rec.</th></tr></thead><tbody>' +
        rds.map(function (r) {
          return '<tr><td class="nowrap">' + fmtD(r.date) + '</td><td>' + esc(uname(r.user_id)) + '</td><td>' + esc(pname(r.project_id)) + (r.subcontractor_id ? '<div class="small muted">⚒ ' + esc(subname(r.subcontractor_id)) + '</div>' : '') + '</td><td>' + esc(r.activity) + (r.location ? '<div class="small muted">' + esc(r.location) + (r.location_to ? ' → ' + esc(r.location_to) : '') + '</div>' : '') + '</td>' +
            '<td class="num">' + (r.qty !== '' ? esc(r.qty) + ' ' + esc(r.unit) : '') + '</td><td>' + esc(r.details) + '</td><td>' + (r.recorded ? '✔' : '') + '</td></tr>';
        }).join('') + '</tbody></table></div></div>';
    }
    h += '<div class="small muted print-foot">Royal Infra Projects · Internal document · generated from the Task Monitor</div>';
    return h;
  }

  /* ================= visitor access ================= */
  function viewAccess(v) {
    var vs = (S.visitors || []).slice().sort(function (a, b) { return a.created_at < b.created_at ? 1 : -1; });
    var pending = vs.filter(function (x) { return x.status === 'pending'; });
    var active = vs.filter(function (x) { return x.status === 'active'; });
    var past = vs.filter(function (x) { return x.status !== 'pending' && x.status !== 'active'; });
    var link = location.origin + location.pathname;
    var h = '<div class="page-head"><div><h2>Visitor Access</h2><div class="sub">View-only review access. Every visitor login must be approved here, and it ends when the visitor closes the tab or after ' + 12 + ' hours.</div></div><div class="spacer"></div><button class="btn" id="accRefresh">↻ Refresh</button></div>';
    h += '<div class="card card-pad" style="margin-bottom:16px"><div class="row"><div class="grow"><b>Review link to share</b><div class="code" style="font-size:14px;margin-top:4px">' + esc(link) + '</div><div class="small muted">User ID: <b>visitor</b> · password as set (change it under Admin → Users). Visitors see Dashboard, Tasks, Emergency and Sequence Plan – read only.</div></div>' +
      '<button class="btn sm" id="accCopy">Copy link</button><a class="btn sm" target="_blank" rel="noopener" href="https://wa.me/?text=' + encodeURIComponent('Royal Infra Projects – task status review\n' + link + '\nUser ID: visitor\n(Password shared separately. Access is approved per login.)') + '">Share on WhatsApp</a></div></div>';
    h += '<div class="card" style="margin-bottom:16px"><div class="card-head"' + (pending.length ? ' style="background:var(--red-soft)"' : '') + '><h3>' + (pending.length ? '<span class="pulse"></span>' : '') + 'Waiting for approval (' + pending.length + ')</h3></div>' +
      (pending.length ? pending.map(function (x) {
        return '<div class="li" style="cursor:default"><div class="grow"><div><b>' + esc(x.name) + '</b></div><div class="small muted">Requested ' + rel(x.created_at) + ' · ' + fmtDT(x.created_at) + '</div></div>' +
          '<div class="code-box sm">Code <b>' + esc(x.code) + '</b></div><button class="btn green sm" data-vok="' + esc(x.id) + '">Approve</button><button class="btn ghost-danger sm" data-vno="' + esc(x.id) + '">Reject</button></div>';
      }).join('') : '<div class="empty">No one is waiting.</div>') + '</div>';
    h += '<div class="card" style="margin-bottom:16px"><div class="card-head"><h3>Active visitors (' + active.length + ')</h3></div>' +
      (active.length ? active.map(function (x) {
        return '<div class="li" style="cursor:default"><div class="grow"><b>' + esc(x.name) + '</b><div class="small muted">Approved ' + fmtDT(x.approved_at) + ' · ends ' + fmtDT(x.expires_at) + ' or when the tab closes</div></div><button class="btn ghost-danger sm" data-vrev="' + esc(x.id) + '">Revoke now</button></div>';
      }).join('') : '<div class="empty">No active visitors.</div>') + '</div>';
    h += '<div class="card"><div class="card-head"><h3>Recent (3 days)</h3></div><div class="tbl-wrap"><table class="tbl"><thead><tr><th>Visitor</th><th>Requested</th><th>Code</th><th>Result</th></tr></thead><tbody>' +
      (past.length ? past.map(function (x) { return '<tr><td>' + esc(x.name) + '</td><td class="nowrap">' + fmtDT(x.created_at) + '</td><td class="code">' + esc(x.code) + '</td><td>' + esc(x.status) + (x.approved_at ? ' · ' + fmtDT(x.approved_at) : '') + '</td></tr>'; }).join('') : '<tr><td colspan="4" class="empty">Nothing yet.</td></tr>') + '</tbody></table></div></div>';
    v.innerHTML = h;
    $('#accRefresh').onclick = function () { api('state').then(render).catch(function (e) { toast(e.message, true); }); };
    $('#accCopy').onclick = function () { try { navigator.clipboard.writeText(link).then(function () { toast('Link copied'); }); } catch (e) { toast(link); } };
    var decide = function (id, decision, msg) { api('visitorDecision', { id: id, decision: decision }).then(function () { toast(msg); render(); }).catch(function (e) { toast(e.message, true); }); };
    $$('[data-vok]', v).forEach(function (b) { b.onclick = function () { decide(b.getAttribute('data-vok'), 'approve', 'Visitor approved'); }; });
    $$('[data-vno]', v).forEach(function (b) { b.onclick = function () { decide(b.getAttribute('data-vno'), 'reject', 'Visitor rejected'); }; });
    $$('[data-vrev]', v).forEach(function (b) { b.onclick = function () { if (confirm('End this visitor\'s access now?')) decide(b.getAttribute('data-vrev'), 'revoke', 'Access revoked'); }; });
  }

  /* ================= admin ================= */
  function viewAdmin(v) {
    var h = '<div class="page-head"><div><h2>Admin</h2><div class="sub">Users, hierarchy, sites / projects and data export</div></div></div>';
    var seenL = {}, dupL = []; S.users.forEach(function (u) { var k = String(u.login || u.id).toLowerCase(); if (seenL[k]) dupL.push(k); seenL[k] = 1; });
    if (dupL.length) h += '<div class="err"><b>Duplicate login found:</b> ' + esc(dupL.join(', ')) + '. Two rows in the Sheet’s <i>users</i> tab share this login – delete the extra row (keep the one with the original ID) so passwords cannot get mixed up.</div>';
    h += '<div class="card card-pad" style="margin-bottom:16px"><h3 style="margin-bottom:8px">Hierarchy &amp; permissions</h3><div class="tbl-wrap"><table class="tbl compact"><thead><tr><th>Level</th><th>Role</th><th>Can do</th></tr></thead><tbody>' +
      '<tr><td>1</td><td><b>Owner</b> · ' + esc(approverNames('owner')) + '</td><td>Plan &amp; execute everything, approve all requests, approve visitor logins, print summaries, manage users</td></tr>' +
      '<tr><td>2</td><td><b>Manager</b> · ' + esc(approverNames('manager')) + '</td><td>Plan &amp; execute directly, sees everyone\'s calendar, approves sub-contractors &amp; sub-contractor work</td></tr>' +
      '<tr><td>3</td><td><b>Planner</b> · ' + esc(S.users.filter(function (u) { return u.role === 'planner'; }).map(function (u) { return u.name; }).join(', ') || '—') + '</td><td>Proposes new tasks, edits, priority &amp; sequence changes → applied after Owner approval</td></tr>' +
      '<tr><td>4</td><td><b>Execution</b> · ' + esc(S.users.filter(function (u) { return u.role === 'executor'; }).map(function (u) { return u.name; }).join(', ') || '—') + '</td><td>Executes own tasks, posts updates &amp; daily reports, raises emergencies, proposes sub-contractor work → Manager approval</td></tr>' +
      '<tr><td>–</td><td><b>Visitor</b></td><td>View-only review; each login approved by the Owner under Visitor Access</td></tr></tbody></table></div></div>';
    h += '<div class="card" style="margin-bottom:16px"><div class="card-head"><h3>Users</h3><button class="btn sm primary" id="addUser">+ Add user</button></div><div class="tbl-wrap"><table class="tbl"><thead><tr><th>Name</th><th>Login</th><th>Role</th><th>WhatsApp</th><th>Status</th><th></th></tr></thead><tbody>' +
      S.users.map(function (u) {
        return '<tr><td><div class="row" style="flex-wrap:nowrap;gap:8px"><img class="avatar sm" src="emblem.png" alt=""><div><b>' + esc(u.name) + '</b><div class="small muted">' + esc(u.title) + '</div></div></div></td><td class="small">' + esc(u.login || u.id) + (u.email && u.email.toLowerCase() !== (u.login || '').toLowerCase() ? '<div class="muted">' + esc(u.email) + '</div>' : '') + '</td><td><span class="b ' + (u.role === 'owner' ? 'b-role' : (u.role === 'visitor' || u.role === 'monitor') ? 'b-ns' : 'b-ip') + '">' + esc(roleName(u.role)) + '</span></td><td class="nowrap">' + (u.phone ? esc(u.phone) : '<span class="muted">—</span>') + '</td><td>' + (u.active ? 'Active' : '<span class="muted">Inactive</span>') + (u.role !== 'owner' && u.role !== 'visitor' && u.role !== 'monitor' ? '<div class="small" style="color:' + (u.policy ? 'var(--green)' : 'var(--amber)') + '">' + (u.policy ? '✓ Monitoring notice accepted ' + esc(fmtD(String(u.policy).split('|')[1] || '')) : '⏳ Monitoring notice not accepted yet') + '</div>' : '') + '</td><td class="right"><button class="btn sm" data-uedit="' + esc(u.id) + '">Edit</button></td></tr>';
      }).join('') + '</tbody></table></div></div>';
    h += '<div class="card card-pad" style="margin-bottom:16px"><h3 style="margin-bottom:8px">WhatsApp team group</h3><div class="row"><input type="text" id="waGroup" value="' + esc(groupLink()) + '" placeholder="https://chat.whatsapp.com/..." style="flex:1;min-width:240px"><button class="btn primary" id="waGroupSave">Save</button></div>' +
      '<div class="small muted" style="margin-top:6px">Used by the “Team group” buttons. Stored in the Google Sheet, not in the public website files.</div></div>';
    h += '<div class="card" style="margin-bottom:16px"><div class="card-head"><h3>Sites / Projects</h3><button class="btn sm primary" id="addProj">+ Add site</button></div><div class="tbl-wrap"><table class="tbl"><thead><tr><th>Name</th><th>Location</th><th class="num">Open tasks</th><th class="num">Total tasks</th><th>Status</th><th></th></tr></thead><tbody>' +
      S.projects.map(function (p) {
        var ts = S.tasks.filter(function (t) { return t.project_id === p.id; });
        return '<tr><td><b>' + esc(p.name) + '</b></td><td>' + esc(p.location) + '</td><td class="num">' + ts.filter(isOpen).length + '</td><td class="num">' + ts.length + '</td><td>' + (p.active ? 'Active' : '<span class="muted">Closed</span>') + '</td><td class="right"><button class="btn sm" data-pedit="' + esc(p.id) + '">Edit</button></td></tr>';
      }).join('') + '</tbody></table></div></div>';
    h += '<div class="card card-pad"><h3 style="margin-bottom:8px">Export &amp; backup</h3><div class="row"><button class="btn" id="exT">⇩ All tasks (CSV)</button><button class="btn" id="exR">⇩ All daily reports (CSV)</button></div>' +
      '<p class="small muted" style="margin:10px 0 0">' + (DEMO ? 'Running in <b>demo mode</b> (browser storage only). <button class="btn sm" id="resetDemo">Reset demo data</button>' : 'Live data is stored in your Google Sheet; Google Drive keeps its version history.') + '</p></div>';
    if (isTop() && (S.errlog || []).length) h += '<div class="card" style="margin-top:16px"><div class="card-head"><h3>⚠ App errors seen in browsers (last 14 days)</h3></div><div class="tbl-wrap"><table class="tbl compact"><thead><tr><th>When</th><th>Who</th><th>Page</th><th>Error</th></tr></thead><tbody>' +
      S.errlog.map(function (x) { return '<tr><td class="nowrap">' + esc(fmtDT(x.at)) + '</td><td>' + esc(uname(x.user_id)) + '</td><td>' + esc(x.page) + '</td><td><div>' + esc(x.msg) + '</div>' + (x.where ? '<div class="small muted">' + esc(x.where) + (x.ver ? ' · v' + esc(x.ver) : '') + '</div>' : '') + '</td></tr>'; }).join('') + '</tbody></table></div></div>';
    v.innerHTML = h;
    $('#addUser').onclick = function () { userForm(null); };
    $('#waGroupSave').onclick = function () { api('saveSettings', { wa_group: $('#waGroup').value }).then(function () { toast('Group link saved'); }).catch(function (e) { toast(e.message, true); }); };
    $('#addProj').onclick = function () { projectForm(null); };
    $$('[data-uedit]', v).forEach(function (b) { b.onclick = function () { userForm(user(b.getAttribute('data-uedit'))); }; });
    $$('[data-pedit]', v).forEach(function (b) { b.onclick = function () { projectForm(project(b.getAttribute('data-pedit'))); }; });
    $('#exT').onclick = function () { api('exportTasks').then(function (r) { exportTasks(r.tasks); }).catch(function (e) { toast(e.message, true); }); };
    $('#exR').onclick = function () { exportReports(S.reports); };
    if ($('#resetDemo')) $('#resetDemo').onclick = function () {
      if (!confirm('Erase all demo data in this browser and start fresh?')) return;
      demoReset(); demoSeed(); localLogout();
    };
  }
  function userForm(u) {
    var isNew = !u; u = u || { role: 'executor', active: true };
    openModal({
      title: isNew ? 'Add user' : 'Edit user ' + esc(u.id),
      body: '<div class="grid2"><label class="f"><span class="req">Short ID (internal)</span><input type="text" name="id" value="' + esc(u.id) + '"' + (isNew ? '' : ' readonly') + ' autocapitalize="off"></label>' +
        '<label class="f"><span class="req">Full name</span><input type="text" name="name" value="' + esc(u.name) + '"></label></div>' +
        '<div class="grid2"><label class="f"><span>Login (what they type as User ID – usually email)</span><input type="text" name="login" value="' + esc(u.login || (isNew ? '' : u.id)) + '" autocapitalize="off" spellcheck="false" placeholder="name@gmail.com"></label>' +
        '<label class="f"><span>Email(s) – extra emails also work for login, separate with commas</span><input type="text" name="email" value="' + esc(u.email) + '" placeholder="a@gmail.com, b@gmail.com"></label></div>' +
        '<div class="grid2"><label class="f"><span>Role</span><select name="role">' + opts(Object.keys(S.roles || CORE.ROLES).map(function (r) { return { v: r, l: roleName(r) }; }), u.role) + '</select></label>' +
        '<label class="f"><span>Designation</span><input type="text" name="title" value="' + esc(u.title) + '" placeholder="e.g. Site Engineer"></label></div>' +
        '<div class="small muted" style="margin:-6px 0 10px">Project Manager: choose role “Manager” and write “Project Manager” as the designation.</div>' +
        '<div class="grid2"><label class="f"><span>WhatsApp number</span><input type="text" name="phone" value="' + esc(u.phone) + '" placeholder="+91 98XXXXXXXX"></label>' +
        '<label class="f"><span class="' + (isNew ? 'req' : '') + '">' + (isNew ? 'Password (min 6)' : 'Reset password (leave blank to keep)') + '</span><input type="text" name="password" autocomplete="off"></label></div>' +
        (isNew ? '' : '<label class="chk"><input type="checkbox" name="active"' + (u.active ? ' checked' : '') + '> Active (untick to block login)</label>'),
      onSubmit: function (d) { d.isNew = isNew; if (isNew) d.active = true; return api('saveUser', d).then(function () { toast('User saved'); }); }
    });
  }
  function projectForm(p) {
    var isNew = !p; p = p || { active: true };
    openModal({
      title: isNew ? 'Add site / project' : 'Edit site',
      body: '<label class="f"><span class="req">Name</span><input type="text" name="name" value="' + esc(p.name) + '" placeholder="e.g. 66kV Substation – Sanand"></label>' +
        '<label class="f"><span>Location</span><input type="text" name="location" value="' + esc(p.location) + '"></label>' +
        (isNew ? '' : '<label class="chk"><input type="checkbox" name="active"' + (p.active ? ' checked' : '') + '> Active (untick when the site is closed)</label>'),
      onSubmit: function (d) { if (!isNew) d.id = p.id; else d.active = true; return api('saveProject', d).then(function () { toast('Site saved'); }); }
    });
  }

  /* ================= CSV ================= */
  function csv(name, rows) {
    var text = '﻿' + rows.map(function (r) { return r.map(function (c) { c = c == null ? '' : String(c); if (/^[=+\-@\t\r]/.test(c) && !/^-?\d+(\.\d+)?$/.test(c)) c = "'" + c; return /[",\n]/.test(c) ? '"' + c.replace(/"/g, '""') + '"' : c; }).join(','); }).join('\r\n');
    var a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }));
    a.download = name; document.body.appendChild(a); a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 500);
  }
  function hrs(x) { return x == null ? '' : (x / 3600e3).toFixed(1); }
  function exportTasks(list) {
    csv('tasks-' + todayStr() + '.csv', [['Code', 'Seq', 'Site', 'Title', 'Category', 'Priority', 'Responsible', 'Sub-contractor', 'Status', 'Progress %', 'Depends on', 'Planned start', 'Target', 'Assigned at', 'Acknowledged at', 'Started at', 'Completed at', 'Verified at', 'Verified by', 'Response (h)', 'Resolution (h)', 'On time', 'Overdue now', 'Revision', 'Created by', 'Description', 'Resolution notes']].concat(
      list.map(function (t) {
        var d = t.depends_on ? task(t.depends_on) : null;
        return [t.code, t.seq, pname(t.project_id), t.title, t.category, t.priority, anames(t), subname(t.subcontractor_id), t.status, t.progress, d ? d.code : '', fmtDT(t.planned_start), fmtDT(t.due_at), fmtDT(t.assigned_at), fmtDT(t.acknowledged_at), fmtDT(t.started_at), fmtDT(t.completed_at), fmtDT(t.verified_at), t.verified_by ? uname(t.verified_by) : '', hrs(responseMs(t)), hrs(resolutionMs(t)), isDone(t) ? (onTime(t) ? 'Yes' : 'No') : '', isOverdue(t) ? 'Yes' : '', t.revision, uname(t.created_by), t.description, t.resolution];
      })));
  }
  function exportReports(list) {
    csv('daily-reports-' + todayStr() + '.csv', [['Date', 'Officer', 'Site', 'Emergency work', 'Other activities / work done', 'Manpower / machinery', 'Material', 'Hindrances', 'Next day plan', 'Weather', 'Submitted at']].concat(
      list.map(function (r) { return [r.date, uname(r.user_id), pname(r.project_id), r.emg_notes || '', r.work_done, r.manpower, r.materials, r.issues, r.next_plan, r.weather, fmtDT(r.created_at)]; })));
  }

  /* ================= WhatsApp sharing & broadcast ================= */
  function waNum(p) {
    var d = String(p || '').replace(/[^0-9]/g, '');
    if (d.indexOf('00') === 0) d = d.slice(2);
    if (d.length === 10) d = '91' + d;
    return d.length >= 11 ? d : '';
  }
  function waLink(num, text) { return 'https://wa.me/' + num + '?text=' + encodeURIComponent(text || ''); }
  function groupLink() { return ((S && S.settings) || {}).wa_group || ''; }
  function appUrl() { return location.origin + location.pathname; }
  function legacyCopy(text) {
    var ta = document.createElement('textarea'); ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0';
    document.body.appendChild(ta); ta.select(); try { document.execCommand('copy'); } catch (e) { } ta.remove();
  }
  function copyText(text) {
    try { if (navigator.clipboard && navigator.clipboard.writeText) { navigator.clipboard.writeText(text).catch(function () { legacyCopy(text); }); return; } } catch (e) { }
    legacyCopy(text);
  }
  function waContacts() {
    var list = [];
    staff().forEach(function (u) { var n = waNum(u.phone); if (n && u.id !== me().id) list.push({ key: 'u:' + u.id, name: u.name, sub: roleName(u.role), phone: u.phone, num: n }); });
    S.subcontractors.forEach(function (x) { var n = waNum(x.phone); if (n && x.status === 'approved' && x.active) list.push({ key: 's:' + x.id, name: x.name, sub: 'Sub-contractor' + (x.trade ? ' · ' + x.trade : ''), phone: x.phone, num: n }); });
    return list;
  }
  function recipientsHtml(sug) {
    var contacts = waContacts().sort(function (a, b) { return (sug.indexOf(b.key) >= 0) - (sug.indexOf(a.key) >= 0); });
    var gl = groupLink();
    return '<div class="row" style="margin-bottom:8px">' +
      (gl ? '<button type="button" class="btn green" data-sh="group">👥 Team group – copy &amp; open</button>' : '') +
      '<button type="button" class="btn" data-sh="copy">Copy message</button></div>' +
      (gl ? '<div class="small muted" style="margin:0 0 10px">WhatsApp cannot pre-fill a group message: the text is copied and the group opens – just paste and send.</div>' : '<div class="small muted" style="margin:0 0 10px">Owner can add the team group link under Admin.</div>') +
      '<div class="section-t">Send to a person</div>' + (contacts.length ? contacts.map(function (c) {
        return '<div class="li" style="cursor:default' + (sug.indexOf(c.key) >= 0 ? ';background:var(--gold-soft)' : '') + '"><img class="avatar sm" src="emblem.png" alt=""><div class="grow"><b>' + esc(c.name) + '</b>' +
          (sug.indexOf(c.key) >= 0 ? ' <span class="b b-role">suggested</span>' : '') + '<div class="small muted">' + esc(c.sub) + ' · ' + esc(c.phone) + '</div></div><button type="button" class="btn sm green" data-wa-to="' + esc(c.num) + '">✆ WhatsApp</button></div>';
      }).join('') : '<div class="empty">No WhatsApp numbers saved yet – add them in Admin → Users and in Sub-contractors.</div>') +
      '<div class="row" style="margin-top:10px"><input type="text" data-sh-other placeholder="Any other number, e.g. 98XXXXXXXX" style="flex:1;min-width:180px"><button type="button" class="btn sm" data-sh="other">✆ WhatsApp</button></div>';
  }
  function bindRecipients(root, getMsg) {
    var g = $('[data-sh=group]', root);
    if (g) g.onclick = function () { copyText(getMsg()); window.open(groupLink(), '_blank', 'noopener'); toast('Message copied – paste it in the group and send'); };
    $('[data-sh=copy]', root).onclick = function () { copyText(getMsg()); toast('Message copied'); };
    $$('[data-wa-to]', root).forEach(function (b) { b.onclick = function () { window.open(waLink(b.getAttribute('data-wa-to'), getMsg()), '_blank', 'noopener'); }; });
    $('[data-sh=other]', root).onclick = function () {
      var n = waNum($('[data-sh-other]', root).value);
      if (!n) { toast('Enter a valid WhatsApp number', true); return; }
      window.open(waLink(n, getMsg()), '_blank', 'noopener');
    };
  }
  function openShare(o) {
    var body = '<label class="f"><span>Message – you can edit it before sending</span><textarea data-sh-msg rows="11">' + esc(o.text) + '</textarea></label>' + recipientsHtml(o.suggest || []);
    var m = openModal({ title: o.title, body: body, foot: false, wide: true, noFocus: true });
    bindRecipients(m.el, function () { return $('[data-sh-msg]', m.el).value; });
  }
  function taskMsg(t, head) {
    var L = [], dep = t.depends_on ? task(t.depends_on) : null;
    L.push((t.priority === 'Emergency' ? '🚨 *EMERGENCY* ' : '📋 ') + '*' + t.code + ': ' + t.title + '*' + (head ? '  (' + head + ')' : ''));
    L.push('Site: ' + pname(t.project_id));
    L.push('Responsible: ' + anames(t));
    if (t.subcontractor_id) L.push('Sub-contractor: ' + subname(t.subcontractor_id));
    L.push('Priority: ' + t.priority + ' | Status: ' + t.status + ' (' + t.progress + '%)');
    if (t.planned_start) L.push('Start: ' + fmtDT(t.planned_start));
    if (t.due_at) L.push('Target: ' + fmtDT(t.due_at));
    if (dep) L.push('After: ' + dep.code + ' ' + dep.title);
    if (t.description) L.push('', t.description);
    L.push('', 'Update status: ' + appUrl(), '– Royal Infra Projects');
    return L.join('\n');
  }
  function taskShare(t, head) {
    return { title: '✆ Send on WhatsApp · ' + t.code, text: taskMsg(t, head), suggest: asgIds(t).map(function (i) { return 'u:' + i; }).concat(t.subcontractor_id ? ['s:' + t.subcontractor_id] : []) };
  }
  function planMsg(pid) {
    var L = ['📍 *Work plan – ' + pname(pid) + '*  (' + df.format(new Date()) + ')'];
    S.tasks.filter(function (t) { return t.project_id === pid && t.status !== 'Cancelled'; }).sort(function (a, b) { return a.seq - b.seq; }).forEach(function (t, i) {
      L.push((i + 1) + '. ' + (isDone(t) ? '✅ ' : t.priority === 'Emergency' ? '🚨 ' : '') + t.code + ' ' + t.title + ' – ' + anames(t) + (t.subcontractor_id ? ' / ' + subname(t.subcontractor_id) : '') +
        (t.due_at && isOpen(t) ? ' – by ' + fmtDT(t.due_at) : '') + ' [' + t.status + ']');
    });
    if (L.length === 1) L.push('No tasks yet.');
    L.push('', appUrl(), '– Royal Infra Projects');
    return L.join('\n');
  }
  function workLines(L, list) {
    var b = buckets(list);
    b.overdue.forEach(function (t) { L.push('⚠ ' + t.code + ' ' + t.title + ' (overdue ' + dur(now() - ms(t.due_at)) + ')'); });
    b.today.forEach(function (t) { L.push('• ' + t.code + ' ' + t.title + (t.due_at ? ' – by ' + fmtDT(t.due_at) : '')); });
    b.upcoming.forEach(function (t) { L.push('› ' + t.code + ' ' + t.title + ' – ' + fmtDT(t.due_at)); });
    return b.overdue.length + b.today.length + b.upcoming.length;
  }
  function workMsg(uid) {
    var L = ['👷 *Work for ' + uname(uid) + '* – ' + df.format(new Date()), '(⚠ overdue · • today · › next 7 days)'];
    if (!workLines(L, S.tasks.filter(function (t) { return isMineT(t, uid); }))) L.push('', 'No open work. 👍');
    L.push('', appUrl(), '– Royal Infra Projects');
    return L.join('\n');
  }
  function subMsg(sid) {
    var x = sub(sid), L = ['⚒ *Work plan for ' + (x ? x.name : 'Sub-contractor') + '* – ' + df.format(new Date())];
    var ts = S.tasks.filter(function (t) { return t.subcontractor_id === sid && isOpen(t); });
    if (!workLines(L, ts)) L.push('', 'No open work.');
    if (x && x.supervisor) L.push('', 'Supervisor: ' + uname(x.supervisor));
    L.push('', '– Royal Infra Projects');
    return L.join('\n');
  }
  function digestToday() {
    var L = ['📣 *Royal Infra Projects – plan for ' + df.format(new Date()) + '*', '(⚠ overdue · • today · › next 7 days)'], any = false;
    staff().forEach(function (u) {
      var tmp = []; if (workLines(tmp, S.tasks.filter(function (t) { return isMineT(t, u.id); }))) { any = true; L.push('', '👷 *' + u.name + '*'); tmp.forEach(function (x) { L.push(x); }); }
    });
    if (!any) L.push('', 'No open work. 👍');
    L.push('', appUrl());
    return L.join('\n');
  }
  function digestEmergency() {
    var em = sortTasks(S.tasks.filter(function (t) { return t.priority === 'Emergency' && isOpen(t); }));
    var L = ['🚨 *Open emergencies – ' + df.format(new Date()) + '*'];
    if (!em.length) L.push('', 'None. 👍');
    em.forEach(function (t) { L.push('', '*' + t.code + ' ' + t.title + '*', pname(t.project_id) + ' · ' + anames(t) + ' · ' + t.status + ' (' + t.progress + '%)' + (t.acknowledged_at ? '' : ' · NOT ACKNOWLEDGED') + ' · open ' + dur(now() - ms(t.created_at))); });
    L.push('', appUrl());
    return L.join('\n');
  }
  function digestOverdue() {
    var od = sortTasks(S.tasks.filter(isOverdue));
    var L = ['⚠ *Overdue tasks – ' + df.format(new Date()) + '*'];
    if (!od.length) L.push('', 'Nothing overdue. 👍');
    od.forEach(function (t) { L.push('', '*' + t.code + ' ' + t.title + '*', pname(t.project_id) + ' · ' + anames(t) + ' · late by ' + dur(now() - ms(t.due_at)) + ' · ' + t.status + ' (' + t.progress + '%)'); });
    L.push('', appUrl());
    return L.join('\n');
  }
  function bcText(b) {
    if (b.tpl === 'team') return teamReportMsg();
    if (b.tpl === 'emergency') return digestEmergency();
    if (b.tpl === 'overdue') return digestOverdue();
    if (b.tpl === 'site') return planMsg(b.project);
    if (b.tpl === 'custom') return '📣 *Royal Infra Projects*\n\n';
    return digestToday();
  }
  function viewBroadcast(v) {
    var b = ui.bc;
    if (!b.project || !project(b.project)) { var ap = activeProjects(); b.project = (ap[ap.length - 1] || S.projects[0] || {}).id; }
    if (b.text === '') b.text = bcText(b);
    var h = '<div class="page-head"><div><h2>WhatsApp Broadcast</h2><div class="sub">Pick what to send, edit the message, then send it to the team group or to people in one click.</div></div></div>';
    h += '<div class="cols"><div class="card card-pad"><div class="grid2"><label class="f"><span>What to send</span><select id="bcTpl">' + opts([
      { v: 'team', l: '📊 Daily team report (auto)' }, { v: 'today', l: 'Today\'s plan – everyone' }, { v: 'emergency', l: 'Open emergencies' }, { v: 'overdue', l: 'Overdue tasks' }, { v: 'site', l: 'Work plan of a site' }, { v: 'custom', l: 'Custom message' }], b.tpl) + '</select></label>' +
      (b.tpl === 'site' ? '<label class="f"><span>Site</span><select id="bcSite">' + opts(S.projects.map(function (p) { return { v: p.id, l: p.name }; }), b.project) + '</select></label>' : '<div></div>') + '</div>' +
      '<label class="f"><span>Message – you can edit it</span><textarea id="bcText" rows="16">' + esc(b.text) + '</textarea></label>' +
      '<button class="btn sm" id="bcRegen">↻ Refresh from latest data</button></div>' +
      '<div class="card card-pad">' + recipientsHtml([]) + '</div></div>';
    v.innerHTML = h;
    $('#bcTpl').onchange = function () { b.tpl = this.value; b.text = ''; viewBroadcast(v); };
    if ($('#bcSite')) $('#bcSite').onchange = function () { b.project = this.value; b.text = ''; viewBroadcast(v); };
    $('#bcText').oninput = function () { b.text = this.value; };
    $('#bcRegen').onclick = function () { b.text = ''; viewBroadcast(v); };
    bindRecipients(v, function () { return $('#bcText').value; });
  }

  /* ================= readings / activity log (with photos) ================= */
  var imgCache = {};
  var ACTIVITIES = ['Cable laying – HDD', 'Cable laying – open trench', 'Overhead line work', 'Switch / tapping work', 'Pole erection', 'Earthing', 'Civil work', 'Testing / commissioning', 'Survey / marking', 'Material received', 'Other'];
  var UNITS = ['m', 'nos', 'kg', 'loop', 'pole', 'set', 'sqm', 'cum'];
  function imgsOf(r) { try { var a = JSON.parse(r.images || '[]'); return Array.isArray(a) ? a : []; } catch (e) { return []; } }
  function loadImages(ids) {
    var need = ids.filter(function (i) { return i && !imgCache[i]; }), chunks = [];
    for (var i = 0; i < need.length; i += 12) chunks.push(need.slice(i, i + 12));
    return chunks.reduce(function (p, c) {
      return p.then(function () { return api('getImages', { ids: c }, true).then(function (r) { for (var k in r.images) imgCache[k] = r.images[k]; }); });
    }, Promise.resolve());
  }
  function viaImg(file) {
    return new Promise(function (res, rej) {
      var u = URL.createObjectURL(file), im = new Image();
      im.onload = function () { URL.revokeObjectURL(u); res(im); };
      im.onerror = function () { URL.revokeObjectURL(u); rej(new Error('Could not read this photo')); };
      im.src = u;
    });
  }
  function loadBitmap(file) { return window.createImageBitmap ? createImageBitmap(file).catch(function () { return viaImg(file); }) : viaImg(file); }
  function shrink(bmp, maxDim, q) {
    var k = Math.min(1, maxDim / Math.max(bmp.width, bmp.height)), c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(bmp.width * k)); c.height = Math.max(1, Math.round(bmp.height * k));
    c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
    return c.toDataURL('image/jpeg', q);
  }
  function processPhoto(file) {
    if (!/^image\//.test(file.type)) return Promise.reject(new Error('Please choose a photo (image file)'));
    return loadBitmap(file).then(function (bmp) {
      var thumb = shrink(bmp, 240, 0.6);
      return { full: shrink(bmp, 1280, 0.72).split(',')[1], thumb: thumb.split(',')[1], preview: thumb };
    });
  }
  function openPhoto(im) {
    var m = openModal({ title: 'Photo', body: '<div class="photo-box"><div class="muted">Loading…</div></div>', foot: false, wide: true, noFocus: true });
    loadImages([im.f]).then(function () { var b = $('.photo-box', m.el); if (b) b.innerHTML = imgCache[im.f] ? '<img src="' + imgCache[im.f] + '" alt="Reading photo">' : '<div class="muted">Photo not available</div>'; })
      .catch(function (e) { var b = $('.photo-box', m.el); if (b) b.textContent = e.message; });
  }
  function readingMsg(r) {
    var L = ['📊 *Reading / activity – ' + fmtD(r.date) + '*', 'Site: ' + pname(r.project_id), 'By: ' + uname(r.user_id)];
    if (r.subcontractor_id) L.push('Sub-contractor: ' + subname(r.subcontractor_id));
    if (r.activity) L.push('Work: ' + r.activity);
    if (r.location) L.push('Location: ' + r.location + (r.location_to ? ' → ' + r.location_to : ''));
    if (r.from_val !== '' || r.to_val !== '') L.push('Reading: ' + r.from_val + ' → ' + r.to_val + (r.unit ? ' ' + r.unit : '') + (r.qty !== '' ? '  = ' + r.qty + (r.unit ? ' ' + r.unit : '') : ''));
    else if (r.qty !== '') L.push('Quantity: ' + r.qty + (r.unit ? ' ' + r.unit : ''));
    if (r.details) L.push('', r.details);
    var n = imgsOf(r).length; if (n) L.push('', '📷 ' + n + ' photo' + (n > 1 ? 's' : '') + ' in the app');
    L.push('', '– Royal Infra Projects');
    return L.join('\n');
  }

  function readingForm(r) {
    var isNew = !r; r = r || {};
    var projects = activeProjects();
    var pid = r.project_id || ui.reads.project || (projects[projects.length - 1] || {}).id;
    var keep = imgsOf(r), added = [];
    var subs = approvedSubs(); if (r.subcontractor_id && !subs.some(function (x) { return x.id === r.subcontractor_id; }) && sub(r.subcontractor_id)) subs = subs.concat([sub(r.subcontractor_id)]);
    var taskOpts = function (p) {
      return opts(S.tasks.filter(function (t) { return t.project_id === p && t.status !== 'Cancelled'; }).sort(function (a, b) { return a.seq - b.seq; }).map(function (t) { return { v: t.id, l: t.code + ' – ' + t.title }; }), r.task_id, '— not linked to a task —');
    };
    var m = openModal({
      title: isNew ? 'Add reading / activity' : 'Edit reading / activity',
      wide: true,
      body: '<div class="grid3"><label class="f"><span class="req">Date</span><input type="date" name="date" value="' + esc(r.date || todayStr()) + '" max="' + todayStr(1) + '"></label>' +
        '<label class="f"><span class="req">Site / Project</span><select name="project_id" id="rdProject">' + opts(projects.map(function (p) { return { v: p.id, l: p.name }; }), pid) + '</select></label>' +
        '<label class="f"><span>Sub-contractor</span><select name="subcontractor_id">' + opts(subs.map(function (x) { return { v: x.id, l: x.name + (x.trade ? ' – ' + x.trade : '') }; }), r.subcontractor_id, '— own team —') + '</select></label></div>' +
        '<div class="grid2"><label class="f"><span>Work / activity</span><input type="text" name="activity" list="rdActs" maxlength="80" value="' + esc(r.activity) + '" placeholder="e.g. Cable laying – HDD"><datalist id="rdActs">' + ACTIVITIES.map(function (a) { return '<option value="' + esc(a) + '">'; }).join('') + '</datalist></label>' +
        '<label class="f"><span>Linked task (optional)</span><select name="task_id" id="rdTask">' + taskOpts(pid) + '</select></label></div>' +
        '<div class="grid2"><label class="f"><span>Location / from</span><input type="text" name="location" maxlength="160" value="' + esc(r.location) + '" placeholder="e.g. Location A"></label>' +
        '<label class="f"><span>To (optional)</span><input type="text" name="location_to" maxlength="160" value="' + esc(r.location_to) + '" placeholder="e.g. Location B"></label></div>' +
        '<div class="grid3"><label class="f"><span>Reading from</span><input type="number" step="any" name="from_val" id="rdFrom" value="' + esc(r.from_val) + '" placeholder="0"></label>' +
        '<label class="f"><span>Reading to</span><input type="number" step="any" name="to_val" id="rdTo" value="' + esc(r.to_val) + '" placeholder="240"></label>' +
        '<label class="f"><span>Unit</span><input type="text" name="unit" list="rdUnits" maxlength="20" value="' + esc(r.unit) + '" placeholder="m / nos"><datalist id="rdUnits">' + UNITS.map(function (a) { return '<option value="' + esc(a) + '">'; }).join('') + '</datalist></label></div>' +
        '<div class="small muted" id="rdQty" style="margin:-6px 0 12px"></div>' +
        '<label class="f"><span>Details</span><textarea name="details" rows="3" placeholder="e.g. 6 Open + 10 Loop · AB switch &amp; tapping added at X">' + esc(r.details) + '</textarea></label>' +
        '<div class="f"><span style="display:block;font-size:12px;font-weight:600;color:#344054;margin-bottom:4px">Photos (up to 6)</span><div class="thumbs" id="rdThumbs"></div>' +
        '<input type="file" id="rdFile" accept="image/*" multiple></div>',
      submit: isNew ? 'Save reading' : 'Save changes',
      onOpen: function (mm) {
        var paint = function () {
          var h = keep.map(function (im, i) { return '<div class="th-wrap"><img class="th" src="' + (imgCache[im.t] || 'logo.png') + '" alt=""><button type="button" class="th-x" data-rmk="' + i + '" aria-label="Remove photo">×</button></div>'; }).join('') +
            added.map(function (ph, i) { return '<div class="th-wrap"><img class="th" src="' + ph.preview + '" alt=""><button type="button" class="th-x" data-rma="' + i + '" aria-label="Remove photo">×</button></div>'; }).join('');
          $('#rdThumbs', mm.el).innerHTML = h;
          $$('[data-rmk]', mm.el).forEach(function (b) { b.onclick = function () { keep.splice(+b.getAttribute('data-rmk'), 1); paint(); }; });
          $$('[data-rma]', mm.el).forEach(function (b) { b.onclick = function () { added.splice(+b.getAttribute('data-rma'), 1); paint(); }; });
        };
        var qty = function () {
          var f = $('#rdFrom', mm.el).value, t = $('#rdTo', mm.el).value, u = $('[name=unit]', mm.el).value;
          $('#rdQty', mm.el).innerHTML = (f !== '' && t !== '' && isFinite(+f) && isFinite(+t)) ? 'Quantity = <b>' + (Math.round(Math.abs(t - f) * 1000) / 1000) + (u ? ' ' + esc(u) : '') + '</b>' : 'Enter "from" and "to" readings to calculate the quantity automatically.';
        };
        ['#rdFrom', '#rdTo'].forEach(function (s) { $(s, mm.el).oninput = qty; }); $('[name=unit]', mm.el).oninput = qty; qty();
        $('#rdProject', mm.el).onchange = function () { $('#rdTask', mm.el).innerHTML = taskOpts(this.value); };
        $('#rdFile', mm.el).onchange = function () {
          var files = Array.prototype.slice.call(this.files || []), inp = this;
          var room = 6 - keep.length - added.length;
          if (files.length > room) { toast('Only ' + Math.max(room, 0) + ' more photo(s) can be added', true); files = files.slice(0, Math.max(room, 0)); }
          files.reduce(function (p, f) { return p.then(function () { return processPhoto(f).then(function (ph) { added.push(ph); paint(); }); }); }, Promise.resolve())
            .catch(function (e) { toast(e.message, true); }).then(function () { inp.value = ''; });
        };
        paint();
        if (keep.length) loadImages(keep.map(function (im) { return im.t; })).then(function () { if ($('#rdThumbs', mm.el)) paint(); }).catch(function () { });
      },
      onSubmit: function (d) {
        d.images = keep.slice(); if (!isNew) d.id = r.id;
        var chain = Promise.resolve();
        added.forEach(function (ph, i) {
          chain = chain.then(function () {
            if (ph.id) { d.images.push(ph.id); return; }
            toast('Uploading photo ' + (i + 1) + ' of ' + added.length + '…');
            return api('uploadImage', { mime: 'image/jpeg', full: ph.full, thumb: ph.thumb }).then(function (x) { ph.id = x.image; d.images.push(x.image); });
          });
        });
        return chain.then(function () { return api('saveReading', d); }).then(function () { toast(isNew ? 'Reading saved' : 'Reading updated'); });
      }
    });
  }

  function viewReadings(v) {
    var f = ui.reads, top = isTop(), plan = seeTeam();
    var list = S.readings.filter(function (r) {
      if (f.who && r.user_id !== f.who) return false;
      if (f.project && r.project_id !== f.project) return false;
      if (f.sub && r.subcontractor_id !== f.sub) return false;
      if (f.from && r.date < f.from) return false;
      if (f.to && r.date > f.to) return false;
      if (top && f.rec === 'no' && r.recorded) return false;
      if (top && f.rec === 'yes' && !r.recorded) return false;
      if (f.q) { var q = f.q.toLowerCase(); if ((r.activity + ' ' + r.location + ' ' + r.location_to + ' ' + r.details + ' ' + subname(r.subcontractor_id)).toLowerCase().indexOf(q) < 0) return false; }
      return true;
    }).sort(function (a, b) { return a.date < b.date ? 1 : a.date > b.date ? -1 : (a.at < b.at ? 1 : -1); });
    var totals = {}; list.forEach(function (r) { if (r.qty !== '' && r.unit) totals[r.unit] = (totals[r.unit] || 0) + Number(r.qty); });
    var subs = S.subcontractors.filter(function (x) { return x.status === 'approved'; });
    var h = '<div class="page-head"><div><h2>Readings &amp; Activity</h2><div class="sub">' + (plan ? 'Site readings, quantities and photos logged by the team and sub-contractors.' : 'Log what you did or captured with sub-contractors – readings, quantities and photos.') + '</div></div><div class="spacer"></div>' +
      (canPlan() ? '<button class="btn" id="csvRd">⇩ Export CSV</button>' : '') + (isVisitor() ? '' : '<button class="btn primary" id="addRd">+ Add reading</button>') + '</div>';
    var nSelects = 1 + (plan ? 2 : 0) + (top ? 1 : 0);
    h += '<div class="card"><div class="filters" style="grid-template-columns:2fr repeat(' + nSelects + ', 1fr) auto">' +
      '<input class="search" type="search" id="rq" placeholder="Search work, location, details…" value="' + esc(f.q) + '">' +
      (plan ? '<select id="rw">' + opts(staff().map(function (u) { return { v: u.id, l: u.name }; }), f.who, 'All officers') + '</select>' : '') +
      '<select id="rp">' + opts(S.projects.map(function (p) { return { v: p.id, l: p.name }; }), f.project, 'All sites') + '</select>' +
      (plan ? '<select id="rsub">' + opts(subs.map(function (x) { return { v: x.id, l: x.name }; }), f.sub, 'All sub-contractors') + '</select>' : '') +
      (top ? '<select id="rrec">' + opts([{ v: 'no', l: 'Not yet recorded' }, { v: 'yes', l: 'Recorded by me' }], f.rec, 'Recorded or not') + '</select>' : '') +
      '<button class="btn sm" id="rclr">Clear</button></div>' +
      '<div class="filters" style="grid-template-columns:auto auto 1fr;border-top:0;padding-top:0"><input type="date" id="rf" value="' + esc(f.from) + '" title="From date"><input type="date" id="rt" value="' + esc(f.to) + '" title="To date">' +
      '<div class="small muted">' + list.length + ' reading' + (list.length === 1 ? '' : 's') + (Object.keys(totals).length ? ' · Totals: ' + Object.keys(totals).map(function (u) { return '<b>' + (Math.round(totals[u] * 1000) / 1000) + ' ' + esc(u) + '</b>'; }).join(', ') : '') + '</div></div>';
    if (top) {
      var nSel = Object.keys(f.sel).filter(function (k) { return f.sel[k]; }).length;
      h += '<div class="rd-bar"><label class="chk"><input type="checkbox" id="rdAll"> Select all shown</label><span class="small muted">' + nSel + ' selected</span><span class="spacer"></span>' +
        '<button class="btn sm green" id="rdMark"' + (nSel ? '' : ' disabled') + '>✔ Mark as recorded (my internal use)</button><button class="btn sm" id="rdUnmark"' + (nSel ? '' : ' disabled') + '>Unmark</button></div>';
    }
    h += list.length ? list.slice(0, 150).map(function (r) {
      var imgs = imgsOf(r), mine = r.user_id === me().id, t = r.task_id ? task(r.task_id) : null;
      var loc = r.location ? esc(r.location) + (r.location_to ? ' → ' + esc(r.location_to) : '') : '';
      var rd = (r.from_val !== '' || r.to_val !== '') ? esc(r.from_val) + ' → ' + esc(r.to_val) + (r.unit ? ' ' + esc(r.unit) : '') : '';
      return '<div class="rd-card' + (top && r.recorded ? ' rec' : '') + '"><div class="row">' + (top ? '<input type="checkbox" data-sel="' + esc(r.id) + '"' + (f.sel[r.id] ? ' checked' : '') + ' aria-label="Select reading">' : '') +
        '<b>' + esc(fmtD(r.date)) + '</b><span class="muted">·</span><span>' + esc(uname(r.user_id)) + '</span><span class="muted">· ' + esc(pname(r.project_id)) + '</span>' +
        (r.subcontractor_id ? '<span class="b b-role">⚒ ' + esc(subname(r.subcontractor_id)) + '</span>' : '') + '<span class="spacer"></span>' +
        (top ? (r.recorded ? '<span class="b b-co" title="' + esc(fmtDT(r.recorded_at)) + '">✔ Recorded</span>' : '<span class="b b-ns">Not recorded</span>') : '') + '</div>' +
        ((r.activity || loc) ? '<div class="rd-main">' + (r.activity ? '<b>' + esc(r.activity) + '</b>' : '') + (loc ? (r.activity ? ' <span class="muted">·</span> ' : '') + '📍 ' + loc : '') + '</div>' : '') +
        ((rd || r.qty !== '') ? '<div class="rd-read">' + (rd ? '<span>' + rd + '</span>' : '') + (r.qty !== '' ? '<span class="rd-qty">= ' + esc(r.qty) + (r.unit ? ' ' + esc(r.unit) : '') + '</span>' : '') + '</div>' : '') +
        (r.details ? '<div class="rd-det">' + esc(r.details) + '</div>' : '') +
        (t ? '<div class="small muted">Task: <a href="#" data-goto="' + esc(t.id) + '"><span class="code">' + esc(t.code) + '</span> ' + esc(t.title) + '</a></div>' : '') +
        (imgs.length ? '<div class="thumbs" data-thumbs="' + esc(r.id) + '">' + (f.open[r.id] ? '<span class="small muted">Loading photos…</span>' : '<button class="btn sm" data-showph="' + esc(r.id) + '">📷 ' + imgs.length + ' photo' + (imgs.length > 1 ? 's' : '') + '</button>') + '</div>' : '') +
        '<div class="actions">' + ((mine || top) ? '<button class="btn sm" data-redit="' + esc(r.id) + '">Edit</button><button class="btn sm ghost-danger" data-rdel="' + esc(r.id) + '">Delete</button>' : '') +
        (canPlan() ? '<button class="btn sm green" data-rwa="' + esc(r.id) + '">✆ WhatsApp</button>' : '') + '</div></div>';
    }).join('') : '<div class="empty">No readings yet. Tap “+ Add reading” to log your work.</div>';
    h += '</div>';
    v.innerHTML = h;
    var byId = function (id) { return S.readings.filter(function (r) { return r.id === id; })[0]; };
    var upd = function () {
      ui.reads.q = $('#rq').value; ui.reads.project = $('#rp').value; ui.reads.who = $('#rw') ? $('#rw').value : ''; ui.reads.sub = $('#rsub') ? $('#rsub').value : '';
      ui.reads.rec = $('#rrec') ? $('#rrec').value : ''; ui.reads.from = $('#rf').value; ui.reads.to = $('#rt').value; viewReadings(v);
    };
    $('#rq').oninput = function () { clearTimeout(upd._t); upd._t = setTimeout(function () { upd(); var q = $('#rq'); q.focus(); q.setSelectionRange(q.value.length, q.value.length); }, 300); };
    ['#rw', '#rp', '#rsub', '#rrec', '#rf', '#rt'].forEach(function (s) { if ($(s)) $(s).onchange = upd; });
    $('#rclr').onclick = function () { ui.reads = { who: '', project: '', sub: '', from: '', to: '', rec: '', q: '', sel: {}, open: ui.reads.open }; viewReadings(v); };
    if ($('#addRd')) $('#addRd').onclick = function () { readingForm(null); };
    if ($('#csvRd')) $('#csvRd').onclick = function () { exportReadings(list); };
    $$('[data-goto]', v).forEach(function (a) { a.onclick = function (e) { e.preventDefault(); openTask(a.getAttribute('data-goto')); }; });
    $$('[data-redit]', v).forEach(function (b) { b.onclick = function () { readingForm(byId(b.getAttribute('data-redit'))); }; });
    $$('[data-rdel]', v).forEach(function (b) {
      b.onclick = function () {
        if (!confirm('Delete this reading and its photos? This cannot be undone.')) return;
        api('deleteReading', { id: b.getAttribute('data-rdel') }).then(function () { toast('Reading deleted'); render(); }).catch(function (e) { toast(e.message, true); });
      };
    });
    $$('[data-rwa]', v).forEach(function (b) { b.onclick = function () { openShare({ title: '✆ Send reading on WhatsApp', text: readingMsg(byId(b.getAttribute('data-rwa'))) }); }; });
    var paintThumbs = function () {
      $$('[data-thumbs]', v).forEach(function (box) {
        var id = box.getAttribute('data-thumbs'); if (!f.open[id]) return;
        var r = byId(id), ims = imgsOf(r);
        loadImages(ims.map(function (x) { return x.t; })).then(function () {
          if (!box.isConnected) return;
          box.innerHTML = ims.map(function (x, i) { return imgCache[x.t] ? '<img class="th" src="' + imgCache[x.t] + '" data-ph="' + i + '" alt="Reading photo">' : '<span class="th missing">?</span>'; }).join('');
          $$('[data-ph]', box).forEach(function (im) { im.onclick = function () { openPhoto(ims[+im.getAttribute('data-ph')]); }; });
        }).catch(function (e) { if (box.isConnected) box.textContent = e.message; });
      });
    };
    $$('[data-showph]', v).forEach(function (b) { b.onclick = function () { f.open[b.getAttribute('data-showph')] = 1; b.parentNode.innerHTML = '<span class="small muted">Loading photos…</span>'; paintThumbs(); }; });
    paintThumbs();
    if (top) {
      $$('[data-sel]', v).forEach(function (c) { c.onchange = function () { f.sel[c.getAttribute('data-sel')] = c.checked; viewReadings(v); }; });
      $('#rdAll').onchange = function () { var on = this.checked; list.forEach(function (r) { f.sel[r.id] = on; }); viewReadings(v); };
      var rec = function (on) {
        var ids = Object.keys(f.sel).filter(function (k) { return f.sel[k]; });
        api('recordReadings', { ids: ids, value: on }).then(function () { f.sel = {}; toast(on ? ids.length + ' reading(s) marked as recorded' : 'Unmarked'); render(); }).catch(function (e) { toast(e.message, true); });
      };
      $('#rdMark').onclick = function () { rec(true); };
      $('#rdUnmark').onclick = function () { rec(false); };
    }
  }
  function exportReadings(list) {
    var top = isTop();
    csv('readings-' + todayStr() + '.csv', [['Date', 'Officer', 'Site', 'Sub-contractor', 'Work / activity', 'Location from', 'Location to', 'Reading from', 'Reading to', 'Unit', 'Quantity', 'Details', 'Linked task', 'Photos', 'Logged at'].concat(top ? ['Recorded (Owner)', 'Recorded at'] : [])].concat(
      list.map(function (r) {
        var t = r.task_id ? task(r.task_id) : null;
        return [r.date, uname(r.user_id), pname(r.project_id), subname(r.subcontractor_id), r.activity, r.location, r.location_to, r.from_val, r.to_val, r.unit, r.qty, r.details, t ? t.code : '', imgsOf(r).length, fmtDT(r.at)].concat(top ? [r.recorded ? 'Yes' : 'No', r.recorded ? fmtDT(r.recorded_at) : ''] : []);
      })));
  }

  /* ================= notifications ================= */
  function unreadCount() { return ((S && S.notifications) || []).filter(function (n) { return !n.read; }).length; }
  var NOTE_ICON = { assigned: '📋', changed: '✎', approval: '✓', decision: '⚖', response: '💬', completed: '✔', verified: '★', emergency: '🚨', visitor: '👤', morning: '☀', morning_missed: '⏰', escalation: '🚨', plan: '🧭', newtask: '🆕', started: '▶', purchase: '🛒' };
  function viewNotifications(v) {
    var list = S.notifications || [], un = unreadCount();
    var h = '<div class="page-head"><div><h2>Notifications</h2><div class="sub">New tasks, approvals and responses for you. The same messages are e-mailed to you within a minute.</div></div><div class="spacer"></div>' +
      (window.Notification && Notification.permission === 'default' ? '<button class="btn" id="ntEnable">🔔 Enable alerts on this device</button>' : '') +
      '<button class="btn" id="ntAll"' + (un ? '' : ' disabled') + '>Mark all as read</button></div>';
    h += '<div class="card">' + (list.length ? list.map(function (n) {
      return '<div class="li note' + (n.read ? '' : ' unread') + (n.urgent ? ' urgent' : '') + '" data-note="' + esc(n.id) + '" data-ntask="' + esc(n.task_id) + '"><div class="note-ic">' + (NOTE_ICON[n.kind] || '•') + '</div><div class="grow"><div><b>' + esc(n.title) + '</b></div>' +
        (n.body ? '<div class="small muted">' + esc(n.body) + '</div>' : '') + '</div><div class="small muted nowrap" title="' + esc(fmtDT(n.at)) + '">' + rel(n.at) + '</div></div>';
    }).join('') : '<div class="empty">No notifications yet.</div>') + '</div>';
    h += '<div class="card card-pad small muted" style="margin-top:16px"><b style="color:var(--ink)">Getting alerts on your phone</b><br>E-mails arrive in your Gmail app within about a minute – keep Gmail notifications on. Open this page in Chrome and choose <b>⋮ → Add to Home screen</b> for an app icon; tap <b>Enable alerts</b> to also get pop-ups while the app is open.</div>';
    v.innerHTML = h;
    $$('[data-note]', v).forEach(function (el) {
      el.onclick = function () {
        var id = el.getAttribute('data-note'), tid = el.getAttribute('data-ntask');
        el.classList.remove('unread');
        api('readNotifications', { ids: [id] }, true).then(function () { updateTitle(); }).catch(function () { });
        var n = (S.notifications || []).filter(function (x) { return x.id === id; })[0]; if (n) n.read = 'true';
        if (tid && task(tid)) openTask(tid);
        else if (n && (n.kind === 'morning' || n.kind === 'morning_missed')) location.hash = '#today';
        else if (n && n.kind === 'purchase' && PD().causes) { ui.mat.tab = 'purchases'; location.hash = '#materials'; }
      };
    });
    if ($('#ntAll')) $('#ntAll').onclick = function () { api('readNotifications', { all: true }).then(function () { render(); }).catch(function (e) { toast(e.message, true); }); };
    if ($('#ntEnable')) $('#ntEnable').onclick = function () { Notification.requestPermission().then(function (p) { toast(p === 'granted' ? 'Alerts enabled on this device' : 'Alerts not allowed in this browser'); render(); }); };
  }

  /* ================= confirmation of assigned tasks ================= */
  var RESP_LABEL = { confirmed: ['✓ Confirmed', 'b-co'], pending: ['⏳ Waiting', 'b-oh'], denied: ['✗ Declined', 'b-od'], modify: ['✎ Wants a change', 'b-role'] };
  function confirmHtml(t) {
    var ids = asgIds(t); if (!ids.length) return '';
    var m = respMap(t), mine = isMineT(t, me().id) && isOpen(t) && !isVisitor();
    var b = '<div class="section-t">Responsible officers &amp; confirmation</div><div class="conf-list">' + ids.map(function (id) {
      var st = respStatus(t, id), r = m[id] || {}, lab = RESP_LABEL[st] || RESP_LABEL.pending;
      var extra = '';
      if (st === 'modify') extra = '<div class="small">Asked for: ' + (r.planned_start ? 'start ' + esc(fmtDT(r.planned_start)) + ' ' : '') + (r.due_at ? 'target ' + esc(fmtDT(r.due_at)) : '') + ' <span class="muted">(waiting for approval)</span></div>';
      return '<div class="conf-row"><img class="avatar sm" src="emblem.png" alt=""><div class="grow"><b>' + esc(uname(id)) + '</b>' + (id === t.completed_by ? ' <span class="b b-co">completed it</span>' : '') +
        (r.note ? '<div class="small muted">“' + esc(r.note) + '”</div>' : '') + extra + '</div><span class="b ' + lab[1] + '">' + lab[0] + '</span>' + (r.at && st !== 'pending' ? '<span class="small muted nowrap">' + esc(rel(r.at)) + '</span>' : '') + '</div>';
    }).join('') + '</div>';
    if (mine) {
      var my = respStatus(t, me().id), open2 = my === 'pending' || (ui.changeResp && ui.changeResp[t.id]);
      if (open2) {
        b += '<div class="conf-box' + (my === 'pending' ? ' need' : '') + '"><b>' + (my === 'pending' ? 'Did you get this task? Please respond' : 'Change your response') + '</b><div class="actions" style="margin:8px 0 0">' +
          '<button type="button" class="btn green" data-resp="confirm">✓ Confirm – I will do it</button>' +
          (isTop() ? '' : '<button type="button" class="btn" data-resp="modify">✎ Need a change in task / deadline</button>') +
          '<button type="button" class="btn ghost-danger" data-resp="deny">✗ Decline</button></div></div>';
      } else {
        b += '<div class="conf-box" style="padding:8px 14px">' + (my === 'confirmed' ? '✓ <b>You confirmed this task.</b>' : my === 'denied' ? '✗ <b>You declined this task.</b>' : '✎ <b>Your change request is waiting for approval.</b>') + ' <a href="#" data-resp-change class="small">Change my response</a></div>';
      }
    }
    return b;
  }
  function bindConfirm(m, t, reopen) {
    $$('[data-resp-change]', m.el).forEach(function (l) { l.onclick = function (e) { e.preventDefault(); ui.changeResp = ui.changeResp || {}; ui.changeResp[t.id] = 1; reopen(); }; });
    $$('[data-resp]', m.el).forEach(function (btn) {
      btn.onclick = function () {
        var kind = btn.getAttribute('data-resp');
        var send = function (extra) {
          return api('respondTask', Object.assign({ id: t.id, response: kind }, extra || {})).then(function () {
            toast(kind === 'confirm' ? 'Confirmed – thank you' : kind === 'deny' ? 'Declined – the planner has been told' : 'Change request sent for approval');
            if (ui.changeResp) delete ui.changeResp[t.id];
            reopen();
          });
        };
        if (kind === 'confirm') { btn.disabled = true; send().catch(function (e) { btn.disabled = false; toast(e.message, true); }); return; }
        if (kind === 'deny') { promptNote('Decline this task', 'Reason (optional)', false, 'Decline', 'danger').then(function (note) { if (note === null) return; send({ note: note }).catch(function (e) { toast(e.message, true); }); }); return; }
        openModal({
          title: 'Ask for a change – ' + esc(t.code),
          body: '<div class="note-box">Your request goes to <b>' + esc(approverNames(role() === 'manager' ? 'owner' : 'manager')) + '</b> for approval. Until it is decided the original dates stay.</div>' +
            '<div class="grid2"><label class="f"><span>New start (optional)</span><input type="datetime-local" name="planned_start" value="' + esc(toLocalInput(t.planned_start)) + '"></label>' +
            '<label class="f"><span>New target date</span><input type="datetime-local" name="due_at" value="' + esc(toLocalInput(t.due_at)) + '"></label></div>' +
            '<label class="f"><span>What should change, and why? (optional)</span><textarea name="note" rows="3" placeholder="e.g. Material arrives on 8th, need 3 more days"></textarea></label>',
          submit: 'Send request',
          onSubmit: function (d) {
            return api('respondTask', { id: t.id, response: 'modify', note: d.note, due_at: d.due_at, planned_start: d.planned_start }).then(function () {
              toast('Change request sent for approval'); setTimeout(reopen, 60);
            });
          }
        });
      };
    });
  }
  function confirmBlock() {
    if (isVisitor()) return '';
    var mine = sortTasks(S.tasks.filter(needConfirm)), h = '';
    if (mine.length) {
      h += '<div class="card" style="margin-bottom:16px;border-color:#f0d9a6"><div class="card-head" style="background:var(--gold-soft)"><h3>⏳ Waiting for your confirmation (' + mine.length + ')</h3></div>' +
        mine.map(function (t) {
          return '<div class="li" data-task="' + esc(t.id) + '"><div class="grow"><div><span class="code">' + esc(t.code) + '</span> <b>' + esc(t.title) + '</b>' + prBadge(t.priority) + '</div>' +
            '<div class="small muted">' + esc(pname(t.project_id)) + ' · from ' + esc(uname(t.created_by)) + (t.due_at ? ' · target ' + esc(fmtDT(t.due_at)) : '') + (asgIds(t).length > 1 ? ' · with ' + esc(asgIds(t).filter(function (i) { return i !== me().id; }).map(uname).join(', ')) : '') + '</div></div>' +
            '<div class="li-act"><button class="btn sm green" data-qconf="' + esc(t.id) + '">✓ Confirm</button><span class="small muted hide-m">or open to ask for a change / decline</span></div></div>';
        }).join('') + '</div>';
    }
    if (canPlan()) {
      var bad = S.tasks.filter(function (t) { return isOpen(t) && asgIds(t).some(function (i) { var st = respStatus(t, i); return st === 'denied' || st === 'modify'; }); });
      if (bad.length) h += '<div class="card" style="margin-bottom:16px;border-color:#f3c0c0"><div class="card-head" style="background:var(--red-soft)"><h3 style="color:var(--red)">Officers need your attention (' + bad.length + ')</h3></div>' +
        bad.map(function (t) {
          var who = asgIds(t).filter(function (i) { var st = respStatus(t, i); return st === 'denied' || st === 'modify'; }).map(function (i) { return uname(i) + ' – ' + (respStatus(t, i) === 'denied' ? 'declined' : 'wants a change'); }).join('; ');
          return '<div class="li" data-task="' + esc(t.id) + '"><div class="grow"><div><span class="code">' + esc(t.code) + '</span> <b>' + esc(t.title) + '</b></div><div class="small" style="color:var(--red)">' + esc(who) + '</div></div>' + (pendingFor().some(function (q) { return q.task_id === t.id && q.type === 'task_modify'; }) ? '<a class="btn sm gold" href="#approvals">Decide</a>' : '<span class="small muted">open to re-assign</span>') + '</div>';
        }).join('') + '</div>';
      var waiting = S.tasks.filter(function (t) { return isOpen(t) && t.status === 'Not Started' && asgIds(t).some(function (i) { return respStatus(t, i) === 'pending'; }) && !isMineT(t, me().id); });
      if (waiting.length) h += '<div class="card card-pad small" style="margin-bottom:16px"><b>' + waiting.length + ' task' + (waiting.length > 1 ? 's' : '') + ' not yet confirmed:</b> ' + waiting.slice(0, 6).map(function (t) { return '<a href="#" data-gotoc="' + esc(t.id) + '">' + esc(t.code) + '</a> (' + esc(asgIds(t).filter(function (i) { return respStatus(t, i) === 'pending'; }).map(function (i) { return uname(i).split(' ')[0]; }).join(', ')) + ')'; }).join(' · ') + (waiting.length > 6 ? ' …' : '') + '</div>';
    }
    return h;
  }

  /* ================= attendance ================= */
  function dateIST(ms0) { return new Date(ms0 + 330 * 60000).toISOString().slice(0, 10); }
  function timeIST(iso) { if (!iso) return ''; var d = new Date(Date.parse(iso) + 330 * 60000), h = d.getUTCHours(), ap = h >= 12 ? 'pm' : 'am'; h = h % 12 || 12; return h + ':' + p2(d.getUTCMinutes()) + ap; }
  function attMap() { var m = {}; (S.attendance || []).forEach(function (a) { m[a.user_id + '|' + a.date] = a; }); return m; }
  function attStatus(u, d, today, map) {
    if (new Date(d + 'T00:00:00Z').getUTCDay() === 0) return 'off';
    if (d > today) return 'future';
    var a = map[u.id + '|' + d];
    if (a) return a.status;
    if (u.since && d < u.since) return 'na';
    return d === today ? 'today' : 'absent';
  }
  function attCount(u, fromDate, toDate) {
    var map = attMap(), today = istToday(), c = { present: 0, absent: 0, leave: 0, holiday: 0 }, d = fromDate;
    for (var i = 0; i < 800 && d <= toDate; i++) {
      var st = attStatus(u, d, today, map); if (c[st] != null) c[st]++;
      d = dateIST(Date.parse(d + 'T00:00:00Z') + 864e5 - 330 * 60000 + 1);
    }
    return c;
  }
  function attPct(uid, fromMs) {
    var u = user(uid); if (!u) return null;
    var today = istToday(), from = fromMs ? dateIST(fromMs) : (u.since || dateIST(Date.now() - 400 * 864e5));
    var back = dateIST(Date.now() - 400 * 864e5); if (from < back) from = back;
    var c = attCount(u, from, today), tot = c.present + c.absent;
    return tot ? c.present / tot : null;
  }
  var ATT_LAB = { present: 'P', absent: 'A', leave: 'L', holiday: 'H', off: '', future: '', na: '–', today: '…' };
  function viewAttendance(v) {
    ui.att = ui.att || { month: istToday().slice(0, 7) };
    var mo = ui.att.month, today = istToday(), plan = canPlan(), top = isTop();
    var people = seeTeam() ? staff() : [me()];
    var y = +mo.slice(0, 4), mth = +mo.slice(5, 7), nd = new Date(Date.UTC(y, mth, 0)).getUTCDate(), map = attMap();
    var days = []; for (var i = 1; i <= nd; i++) days.push(mo + '-' + p2(i));
    var prev = dateIST(Date.UTC(y, mth - 2, 1)).slice(0, 7), next = dateIST(Date.UTC(y, mth, 1)).slice(0, 7);
    var h = '<div class="page-head"><div><h2>Attendance</h2><div class="sub">Counted when a person logs in or first opens the app each day (India time). Sundays are off. No login on a working day = <b style="color:var(--red)">Unattended</b>.' + (top ? ' Tap a cell to mark leave / holiday.' : '') + '</div></div><div class="spacer"></div>' +
      '<button class="btn sm" data-month="' + prev + '">◀</button><b>' + esc(mf.format(new Date(Date.UTC(y, mth - 1, 15)))) + '</b><button class="btn sm" data-month="' + next + '"' + (next > today.slice(0, 7) ? ' disabled' : '') + '>▶</button></div>';
    if (seeTeam()) {
      h += '<div class="card card-pad" style="margin-bottom:16px"><div class="row" style="margin-bottom:8px"><b>Today</b><span class="small muted">' + esc(fmtD(today)) + '</span></div><div class="chips">' + people.map(function (u) {
        var a = map[u.id + '|' + today];
        return '<span class="chip ' + (a && a.status !== 'absent' ? 'ok' : 'no') + '">' + (a && a.status !== 'absent' ? '✓ ' : '✗ ') + esc(u.name) + (a && a.first_at ? ' · ' + esc(timeIST(a.first_at)) : (a && a.status === 'leave' ? ' · leave' : ' · not logged in yet')) + '</span>';
      }).join('') + '</div></div>';
    }
    h += '<div class="card"><div class="tbl-wrap"><table class="att"><thead><tr><th class="att-name">Person</th>' + days.map(function (d) {
      var dt = new Date(d + 'T00:00:00Z');
      return '<th class="' + (dt.getUTCDay() === 0 ? 'sun' : '') + (d === today ? ' tod' : '') + '">' + (+d.slice(8)) + '<small>' + 'SMTWTFS'.charAt(dt.getUTCDay()) + '</small></th>';
    }).join('') + '<th class="sum">P</th><th class="sum">A</th><th class="sum">L/H</th><th class="sum">%</th></tr></thead><tbody>' + people.map(function (u) {
      var c = { present: 0, absent: 0, leave: 0, holiday: 0 };
      var cells = days.map(function (d) {
        var st = attStatus(u, d, today, map), a = map[u.id + '|' + d];
        if (c[st] != null) c[st]++;
        var tip = esc(u.name + ' · ' + fmtD(d) + ' · ' + (st === 'absent' ? 'Unattended' : st) + (a && a.first_at ? ' · first login ' + timeIST(a.first_at) : '') + (a && a.note ? ' · ' + a.note : ''));
        return '<td class="at at-' + st + '" title="' + tip + '"' + (top && st !== 'future' && st !== 'off' && st !== 'na' ? ' data-att="' + esc(u.id) + '|' + d + '"' : '') + '>' + ATT_LAB[st] + (st === 'present' && a && a.first_at ? '<small>' + esc(timeIST(a.first_at)) + '</small>' : '') + '</td>';
      }).join('');
      var tot = c.present + c.absent;
      return '<tr><td class="att-name"><img class="avatar sm" src="emblem.png" alt=""> <b>' + esc(u.name.split(' ')[0]) + '</b></td>' + cells + '<td class="sum">' + c.present + '</td><td class="sum"' + (c.absent ? ' style="color:var(--red);font-weight:700"' : '') + '>' + c.absent + '</td><td class="sum">' + (c.leave + c.holiday) + '</td><td class="sum">' + (tot ? Math.round(c.present / tot * 100) + '%' : '—') + '</td></tr>';
    }).join('') + '</tbody></table></div><div class="card-pad small muted row" style="gap:14px"><span><i class="key" style="background:var(--green)"></i> P present</span><span><i class="key" style="background:var(--red)"></i> A unattended (no login)</span><span><i class="key" style="background:#e0a33a"></i> L leave · H holiday</span><span>… today, not logged in yet</span></div></div>';
    v.innerHTML = h;
    $$('[data-month]', v).forEach(function (b) { b.onclick = function () { ui.att.month = b.getAttribute('data-month'); viewAttendance(v); }; });
    $$('[data-att]', v).forEach(function (td) {
      td.onclick = function () {
        var parts = td.getAttribute('data-att').split('|'), u = user(parts[0]), d = parts[1], a = map[parts[0] + '|' + d];
        openModal({
          title: 'Attendance – ' + esc(u.name) + ' · ' + esc(fmtD(d)),
          body: '<label class="f"><span>Status</span><select name="status">' + opts([{ v: 'present', l: 'Present' }, { v: 'absent', l: 'Unattended / absent' }, { v: 'leave', l: 'Leave' }, { v: 'holiday', l: 'Holiday' }, { v: 'clear', l: 'Clear (back to automatic)' }], a ? a.status : 'present') + '</select></label>' +
            '<label class="f"><span>Note</span><input type="text" name="note" value="' + esc(a ? a.note : '') + '" placeholder="e.g. sick leave, site visit without phone"></label>',
          onSubmit: function (dd) { return api('setAttendance', { user_id: u.id, date: d, status: dd.status, note: dd.note }).then(function () { toast('Attendance updated'); }); }
        });
      };
    });
  }

  /* ================= ratings, ranking, team report ================= */
  function starsHtml(n) { n = Math.max(0, Math.min(5, Math.round(Number(n) || 0))); return '<span class="stars-ro" title="' + n + ' of 5">' + '★'.repeat(n) + '<span class="off">' + '★'.repeat(5 - n) + '</span></span>'; }
  function ratingModal(t, op, done) {
    var cur = Number(t.rating) || 0;
    openModal({
      title: (op === 'verify' ? 'Verify & close – ' : 'Rate – ') + esc(t.code),
      body: '<p class="small muted" style="margin-top:0">Rate the quality of the work (optional). The rating feeds the employee score.</p>' +
        '<div class="star-pick" id="starPick">' + [1, 2, 3, 4, 5].map(function (i) { return '<button type="button" class="sp' + (i <= cur ? ' on' : '') + '" data-star="' + i + '" aria-label="' + i + ' stars">★</button>'; }).join('') + '<span class="small muted" id="starTxt" style="margin-left:8px">' + (cur ? cur + ' / 5' : 'no rating') + '</span></div>' +
        '<input type="hidden" name="rating" value="' + cur + '">' +
        '<label class="f" style="margin-top:12px"><span>Remarks (optional)</span><textarea name="note" rows="2"></textarea></label>',
      submit: op === 'verify' ? 'Verify & close' : 'Save rating',
      onOpen: function (m) {
        $$('[data-star]', m.el).forEach(function (b) {
          b.onclick = function () {
            var n = +b.getAttribute('data-star'); $('[name=rating]', m.el).value = n; $('#starTxt', m.el).textContent = n + ' / 5';
            $$('[data-star]', m.el).forEach(function (x) { x.classList.toggle('on', +x.getAttribute('data-star') <= n); });
          };
        });
      },
      onSubmit: function (d) {
        if (op === 'rate' && !Number(d.rating)) throw new Error('Tap the stars to rate');
        return api('taskAction', { id: t.id, op: op, note: d.note || '', rating: Number(d.rating) || '' }).then(function () { toast(op === 'verify' ? 'Verified & closed' : 'Rating saved'); setTimeout(done, 60); });
      }
    });
  }
  function medal(i) { return ['🥇', '🥈', '🥉'][i] || (i + 1) + '.'; }
  function scoreColor(sc) { return sc == null ? '#b8c0cc' : sc >= 80 ? 'var(--green)' : sc >= 60 ? 'var(--gold)' : 'var(--red)'; }
  function scoreboardHtml() {
    var sb = S.scoreboard; if (!sb || (isVisitor() && !isMonitor())) return '';
    var cur = sb.cur, prev = sb.prev, rows = cur.rows;
    var sRow = rows.filter(function (r) { return r.user_id === cur.star; })[0], pRow = prev.rows.filter(function (r) { return r.user_id === prev.star; })[0];
    var h = '<div class="card" style="margin-bottom:16px"><div class="card-head"><h3>🏆 Team ranking · ' + esc(cur.label) + '</h3><span class="small muted">Score out of 100 · tap a name for the score card</span></div>';
    if (sRow || pRow) h += '<div class="star-row">' +
      (sRow ? '<div class="star"><div class="star-ic">⭐</div><div><div class="small muted">Star performer – ' + esc(cur.label) + ' (so far)</div><b style="font-size:16px">' + esc(uname(sRow.user_id)) + '</b> <span class="b b-co">' + sRow.score + ' / 100</span></div></div>' : '') +
      (pRow ? '<div class="star prev"><div class="star-ic">🏅</div><div><div class="small muted">Star of ' + esc(prev.label) + '</div><b>' + esc(uname(pRow.user_id)) + '</b> <span class="b b-ns">' + pRow.score + ' / 100</span></div></div>' : '') + '</div>';
    h += rows.length ? rows.map(function (r, i) {
      return '<div class="li rank-row" data-score="' + esc(r.user_id) + '"><div class="rank-no">' + medal(i) + '</div><img class="avatar sm" src="emblem.png" alt=""><div class="grow"><b>' + esc(uname(r.user_id)) + '</b>' + (r.user_id === me().id ? ' <span class="b b-role">you</span>' : '') +
        '<div class="small muted">' + r.n.done + ' of ' + r.n.assigned + ' tasks done · attendance ' + pct(r.comps.att) + ' · on-time ' + pct(r.comps.timely) + (r.comps.checkin != null ? ' · morning updates ' + pct(r.comps.checkin) : '') + '</div><div class="bar" style="height:6px;margin-top:4px"><i style="width:' + (r.score || 0) + '%;background:' + scoreColor(r.score) + '"></i></div></div>' +
        '<div class="rank-sc" style="color:' + scoreColor(r.score) + '">' + (r.score == null ? '—' : r.score) + '</div></div>';
    }).join('') : '<div class="empty">No data yet this month.</div>';
    return h + '</div>';
  }
  function scoreCard(uid) {
    var sb = S.scoreboard, row = sb.cur.rows.filter(function (r) { return r.user_id === uid; })[0]; if (!row) return;
    var tot = 0, used = 0;
    Object.keys(sb.weights).forEach(function (k) { if (row.comps[k] != null) used += sb.weights[k]; });
    var trs = Object.keys(sb.weights).map(function (k) {
      var v = row.comps[k], pts = v == null ? null : sb.weights[k] * v / (used || 1) * 100 * (used ? 1 : 0);
      if (pts != null) tot += pts;
      return '<tr><td>' + esc(sb.labels[k]) + '</td><td class="num">' + sb.weights[k] + '</td><td class="num">' + (v == null ? '<span class="muted">no data</span>' : pct(v)) + '</td><td class="num"><b>' + (pts == null ? '—' : (Math.round(pts * 10) / 10)) + '</b></td></tr>';
    }).join('');
    openModal({
      title: '🏆 Score card – ' + esc(uname(uid)) + ' · ' + esc(sb.cur.label), foot: false, noFocus: true,
      body: '<div class="row" style="margin-bottom:8px"><div class="rank-sc" style="font-size:34px;color:' + scoreColor(row.score) + '">' + (row.score == null ? '—' : row.score) + '</div><div><b>/ 100</b><div class="small muted">Rank ' + row.rank + ' of ' + sb.cur.rows.length + ' · ' + row.n.done + ' of ' + row.n.assigned + ' tasks done</div></div></div>' +
        '<div class="tbl-wrap"><table class="tbl compact"><thead><tr><th>Measure</th><th class="num">Weight</th><th class="num">Result</th><th class="num">Points</th></tr></thead><tbody>' + trs + '</tbody></table></div>' +
        '<p class="small muted">Measures without data this month are left out and the others are re-weighted to 100. Difficulty: tasks are weighted 1 (easy) to 5 (hard). Acceptance: verified without being reopened, plus the Owner/Manager star rating. Responsiveness: confirmed within 4 hours. Morning update: working days (Mon–Sat) with a morning update on Today\'s Plan.</p>'
    });
  }
  function teamReportMsg() {
    var today = istToday(), t0 = Date.parse(today + 'T00:00:00+05:30'), nowT = now(), e3 = nowT + 3 * 864e5;
    var sb = S.scoreboard && S.scoreboard.cur, att = {}; (S.attendance || []).forEach(function (a) { if (a.date === today) att[a.user_id] = a; });
    var L = ['📊 *Royal Infra Projects – daily team report*', fmtD(today) + ', ' + timeIST(new Date().toISOString())];
    var open = S.tasks.filter(isOpen), od = open.filter(isOverdue), doneToday = S.tasks.filter(function (t) { return isDone(t) && ms(t.completed_at) >= t0; });
    L.push('', '*Today:* ✅ ' + doneToday.length + ' completed · ⏳ ' + open.length + ' open · ⚠ ' + od.length + ' overdue · 🚨 ' + open.filter(function (t) { return t.priority === 'Emergency'; }).length + ' emergency');
    if (sb && sb.star) L.push('⭐ Star performer so far: *' + uname(sb.star) + '* (' + sb.rows.filter(function (r) { return r.user_id === sb.star; })[0].score + '/100)');
    staff().filter(function (u) { return u.role !== 'owner'; }).forEach(function (u) {
      var mine = S.tasks.filter(function (t) { return isMineT(t, u.id); }), o = mine.filter(isOpen), row = sb && sb.rows.filter(function (r) { return r.user_id === u.id; })[0];
      var a = att[u.id];
      L.push('', '👷 *' + u.name + '*' + (row && row.score != null ? ' – score ' + row.score + '/100 (#' + row.rank + ')' : '') + ' ' + (a && a.status !== 'absent' ? '✓ logged in' + (a.first_at ? ' ' + timeIST(a.first_at) : '') : '✗ not logged in'));
      var d = mine.filter(function (t) { return isDone(t) && ms(t.completed_at) >= t0; });
      if (d.length) L.push('  ✅ Done: ' + d.map(function (t) { return t.code + ' ' + t.title; }).join('; '));
      var odm = o.filter(isOverdue); if (odm.length) L.push('  ⚠ Overdue: ' + odm.map(function (t) { return t.code + ' ' + t.title; }).join('; '));
      var pend = o.filter(function (t) { return !isOverdue(t); }); if (pend.length) L.push('  ⏳ Pending: ' + pend.slice(0, 5).map(function (t) { return t.code + ' ' + t.title + (t.due_at ? ' (' + fmtD(t.due_at) + ')' : ''); }).join('; ') + (pend.length > 5 ? ' +' + (pend.length - 5) + ' more' : ''));
      var up = o.filter(function (t) { return t.due_at && ms(t.due_at) >= nowT && ms(t.due_at) < e3; }); if (up.length) L.push('  📅 Next 3 days: ' + up.map(function (t) { return t.code + ' ' + t.title; }).join('; '));
      if (!d.length && !o.length) L.push('  – no open work');
    });
    L.push('', appUrl(), '– Royal Infra Projects');
    return L.join('\n');
  }
  function timeIST(iso) { if (!iso) return ''; var d = new Date(Date.parse(iso) + 330 * 60000), h = d.getUTCHours(), ap = h >= 12 ? 'pm' : 'am'; h = h % 12 || 12; return h + ':' + p2(d.getUTCMinutes()) + ap; }

  /* ================= v1.4 shared helpers ================= */
  var CHECKIN_ST = { working: ['🔨', 'Working on this today'], arrived: ['👷', 'Team arrived'], material: ['📦', 'Material arrived'], waiting: ['⏳', 'Waiting for others'], planned: ['🗓', 'Later today'], done_today: ['🏁', 'Will finish today'], not_today: ['⏸', 'Not today'] };
  var DAY_ST = { normal: ['✅', 'Normal working day'], arrived: ['👷', 'Team arrived on site'], material: ['📦', 'Material arrived'], waiting: ['⏳', 'Waiting for UGVCL / client / others'], weather: ['🌧', 'Stopped – weather'], off: ['⛔', 'Site closed today'] };
  var ALLOC_KIND = { supervisor: ['🧑‍💼', 'Supervisors', 'Supervisor'], machine: ['🚜', 'Machines', 'Machine'], crew: ['👷', 'Manpower', 'Manpower crew'], sub: ['⚒', 'Sub-contractors', 'Sub-contractor'] };
  var DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  var rpDrag = null;
  function addDays(ds, n) { return new Date(Date.parse(ds + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10); }
  function dowOf(ds) { return new Date(ds + 'T00:00:00Z').getUTCDay(); }
  function mondayOf(ds) { return addDays(ds, -((dowOf(ds) + 6) % 7)); }
  function ciOf(uid, date) { return (S.checkins || []).filter(function (c) { return c.user_id === uid && c.date === date; }); }
  function needsMorning() { if (!S || isVisitor() || isTop()) return false; var d = istToday(); return dowOf(d) !== 0 && !ciOf(me().id, d).length; }
  function todayTasks(uid) {
    var end = Date.parse(istToday() + 'T00:00:00+05:30') + 864e5;
    return sortTasks(S.tasks.filter(function (t) { return isOpen(t) && isMineT(t, uid) && !isWaiting(t) && (!t.planned_start || ms(t.planned_start) < end); }));
  }
  function resName(kind, ref) {
    if (kind === 'supervisor') return uname(ref);
    if (kind === 'sub') return subname(ref) || '—';
    var r = (S.resources || []).filter(function (x) { return x.id === ref; })[0]; return r ? r.name : '—';
  }
  function stTag(map, k) { return String(k || '').split(',').map(function (k1) { var x = map[k1]; return x ? '<span class="st-tag ' + esc(k1) + '">' + x[0] + ' ' + esc(x[1]) + '</span>' : ''; }).join(' '); }
  function timeOf(iso) { return iso ? timeIST(iso) : ''; }

  /* ================= monitoring notice (every officer accepts once) ================= */
  function needsPolicy() { return S && S.policyVer && !isVisitor() && !isTop() && !S.me.policy && !S.me.must_change; }
  function policyNotice() {
    if (document.querySelector('.overlay.locked')) return;
    openModal({
      title: '📋 You are under the performance monitoring system', locked: true, noFocus: true,
      body: '<p style="margin-top:0">Dear ' + esc(me().name.split(' ')[0]) + ', all work of Royal Infra Projects is now planned and tracked in this Task Monitor.</p>' +
        '<ul class="policy-list">' +
        '<li>Your tasks, confirmations, start &amp; completion times, <b>morning updates</b>, daily reports, attendance and <b>emergency response</b> are recorded automatically.</li>' +
        '<li>These make your <b>monthly overall score</b> (out of 100), shown in Team ranking.</li>' +
        '<li><b>Increments, bonus, leaves and promotions will depend solely on your overall monthly performance score.</b></li>' +
        '<li>Start every working day with the morning update on <b>Today\'s Plan</b>, post progress honestly, and close emergencies on time – an unresolved emergency sends a reminder e-mail every 12 hours.</li></ul>' +
        '<p class="small muted">Tap the button to confirm that you have read and understood this notice. The Owner can see when you accepted it.</p>',
      foot: '<button class="btn primary" type="submit">I have read and accept</button>',
      onSubmit: function () { return api('ackPolicy', {}).then(function () { if (S && !S.me.policy) S.me.policy = '1|' + new Date().toISOString(); toast('Thank you – notice accepted'); }); }
    });
  }

  /* ================= Today's Plan: morning update ================= */
  /** Who owes a morning update on day d: active staff except the Owner, minus anyone marked leave / holiday / absent (same rule as the 10 am alert). */
  function offOn(uid, d) { return (S.attendance || []).some(function (a) { return a.user_id === uid && a.date === d && ['leave', 'holiday', 'absent'].indexOf(a.status) >= 0; }); }
  function morningOwed(d) { return dowOf(d) === 0 ? [] : staff().filter(function (u) { return u.role !== 'owner' && !offOn(u.id, d); }); }
  function istHour() { return new Date(Date.now() + 330 * 60000).getUTCHours(); }
  var MISSED_HOUR = 10;
  function remindBtn(u) {
    return u.phone ? '<a class="btn sm" target="_blank" rel="noopener" href="https://wa.me/' + esc(waNum(u.phone)) + '?text=' + encodeURIComponent('Good morning ' + u.name.split(' ')[0] + ', please share your morning update on Today\'s Plan: ' + appUrl() + '#today') + '">✆ Remind</a>' : '';
  }
  function morningPromptHtml() {
    var d = istToday(), h = '';
    if (needsMorning()) h += '<div class="card card-pad attn" style="margin-bottom:16px"><div class="row"><b>☀ Your morning update is pending</b><span class="small muted">Tell the team what you are working on today, who has arrived and what you are waiting for. It counts in your monthly score.</span><span class="spacer"></span><a class="btn sm gold" href="#today">Share now</a></div></div>';
    if (seeTeam() || isPlanner()) {
      var ppl = morningOwed(d), done = ppl.filter(function (u) { return ciOf(u.id, d).length; });
      var miss = ppl.filter(function (u) { return !ciOf(u.id, d).length && u.id !== me().id; }), late = miss.length && istHour() >= MISSED_HOUR;
      var waiting = (S.checkins || []).filter(function (c) { return c.date === d && hasSt(c.status, 'waiting'); }).length;
      if (ppl.length) h += '<div class="card card-pad' + (late ? ' attn miss-card' : '') + '" style="margin-bottom:16px"><div class="row"><b>' + (late ? '⏰ Morning update missing' : '☀ Morning updates today') + '</b><span class="chip ' + (done.length === ppl.length ? 'ok' : 'no') + '">' + done.length + ' of ' + ppl.length + ' received</span>' +
        (waiting ? '<span class="st-tag waiting">⏳ ' + waiting + ' waiting for others</span>' : '') + '<span class="spacer"></span><a class="btn sm" href="#today">Open Today\'s Plan</a></div>' +
        (late ? '<div class="miss-list">' + miss.map(function (u) { return '<div class="miss-row"><b>' + esc(u.name) + '</b><span class="small muted">no update after ' + MISSED_HOUR + ' am</span><span class="spacer"></span>' + remindBtn(u) + '</div>'; }).join('') + '</div>' : '') +
        '</div>';
    }
    return h;
  }
  function stList(v) { return Array.isArray(v) ? v : String(v || '').split(',').filter(Boolean); }
  function hasSt(v, k) { return stList(v).indexOf(k) >= 0; }
  var CI_EXCL = { day: 'off', task: 'not_today' };
  function ciDraft(d) {
    var key = me().id + '|' + d;
    if (ui.today.draftKey !== key || !ui.today.draft) { ui.today.draft = { general: { status: [], note: '', eta: '' }, items: {} }; ui.today.draftKey = key; }
    return ui.today.draft;
  }
  function ciOpts(map, grp, cur) {
    return '<div class="ci-opts" data-g="' + esc(grp) + '">' + Object.keys(map).map(function (k) { return '<button type="button" data-v="' + k + '" aria-pressed="' + (cur.indexOf(k) >= 0) + '" class="' + (cur.indexOf(k) >= 0 ? 'on' : '') + '">' + map[k][0] + ' ' + esc(map[k][1]) + '</button>'; }).join('') + '</div>';
  }
  function sentMorningHtml(rows) {
    var g = rows.filter(function (x) { return !x.task_id; })[0], items = rows.filter(function (x) { return x.task_id; });
    return (g ? '<div class="mb-item">' + stTag(DAY_ST, g.status) + (g.note ? ' ' + esc(g.note) : '') + (g.eta ? ' <b>· by ' + esc(g.eta) + '</b>' : '') + '</div>' : '') +
      items.map(function (x) { var t = task(x.task_id); return '<div class="mb-item" data-task="' + esc(x.task_id) + '" style="cursor:pointer"><span class="code">' + esc(t ? t.code : '') + '</span> ' + esc(t ? t.title : '') + '<div>' + stTag(CHECKIN_ST, x.status) + (x.note ? ' ' + esc(x.note) : '') + (x.eta ? ' <b>· by ' + esc(x.eta) + '</b>' : '') + '</div></div>'; }).join('');
  }
  function myMorningHtml(d) {
    var sent = ciOf(me().id, d);
    if (sent.length) {
      var at = sent.reduce(function (m0, x) { return !m0 || x.at < m0 ? x.at : m0; }, '');
      return '<div class="card card-pad" style="margin-bottom:16px"><div class="row"><h3 style="margin:0">My morning update</h3><span class="chip ok">🔒 Shared ' + esc(timeOf(at)) + '</span><span class="spacer"></span><button type="button" class="btn sm green" id="ciWa">✆ Share on WhatsApp</button></div>' +
        '<div class="small muted" style="margin:4px 0 8px">A shared morning update is locked. Report anything that changes later as a task update – it goes into today\'s automatic daily report.</div>' + sentMorningHtml(sent) + '</div>';
    }
    var dr = ciDraft(d), list = todayTasks(me().id);
    var h = '<div class="card card-pad" style="margin-bottom:16px"><div class="row"><h3 style="margin:0">My morning update</h3><span class="chip no">Not sent yet</span></div>' +
      '<div class="small muted" style="margin:4px 0 10px">Tap <b>all</b> that apply (e.g. Normal working day + Material arrived), add a short note and by when. Once sent it is locked for the day.</div>' +
      '<div class="section-t" style="margin-top:4px">Site status today</div>' + ciOpts(DAY_ST, '', dr.general.status) +
      '<div class="ci-in"><input type="text" data-cin="" maxlength="300" placeholder="Note – e.g. team of 8 arrived, cement truck expected" value="' + esc(dr.general.note) + '"><input type="text" data-cie="" maxlength="30" placeholder="By when – e.g. 2 PM" value="' + esc(dr.general.eta) + '"></div>' +
      '<div class="section-t">My tasks on today\'s plan (' + list.length + ')</div>';
    h += list.length ? list.map(function (t) {
      var it = dr.items[t.id] || { status: [] }, emg = t.priority === 'Emergency';
      return '<div class="ci-task' + (emg ? ' emg' : '') + '"><div><span class="code">' + esc(t.code) + '</span> <b>' + esc(t.title) + '</b>' + (emg ? ' <span class="b b-od">Emergency</span>' : '') +
        '<div class="small muted">' + esc(pname(t.project_id)) + (t.due_at ? ' · target ' + esc(fmtDT(t.due_at)) : '') + ' · ' + esc(t.status) + ', ' + t.progress + '%</div></div>' +
        ciOpts(CHECKIN_ST, t.id, it.status) +
        '<div class="ci-in"><input type="text" data-cin="' + esc(t.id) + '" maxlength="300" placeholder="Today we plan to…" value="' + esc(it.note || '') + '"><input type="text" data-cie="' + esc(t.id) + '" maxlength="30" placeholder="By when" value="' + esc(it.eta || '') + '"></div></div>';
    }).join('') : '<div class="empty" style="padding:12px">No open task on your plan today. Use the site status and note above to tell the team what you are doing.</div>';
    h += '<div class="row" style="margin-top:12px"><button type="button" class="btn primary" id="ciSave">☀ Send morning update</button><button type="button" class="btn green" id="ciWa">✆ Share on WhatsApp</button></div></div>';
    return h;
  }
  function morningWaText(d) {
    var sent = ciOf(me().id, d), L = ['☀ *Morning update – ' + me().name + '*', fmtD(d)];
    var names = function (map, v) { return stList(v).map(function (k) { return map[k] ? map[k][0] + ' ' + map[k][1] : ''; }).join(', '); };
    var rows = sent.length ? sent : (function () { var dr = ciDraft(d), r = [{ task_id: '', status: dr.general.status, note: dr.general.note, eta: dr.general.eta }]; Object.keys(dr.items).forEach(function (id) { var it = dr.items[id]; r.push({ task_id: id, status: it.status, note: it.note, eta: it.eta }); }); return r; })();
    rows.forEach(function (x) {
      if (!x.task_id) { if (stList(x.status).length || x.note) L.push('Site: ' + names(DAY_ST, x.status) + (x.note ? ' – ' + x.note : '') + (x.eta ? ' (by ' + x.eta + ')' : '')); return; }
      var t = task(x.task_id); if (!t || !stList(x.status).length) return;
      L.push('• ' + t.code + ' ' + t.title + ': ' + names(CHECKIN_ST, x.status) + (x.note ? ' – ' + x.note : '') + (x.eta ? ' (by ' + x.eta + ')' : ''));
    });
    L.push('', appUrl());
    return L.join('\n');
  }
  function teamMorningHtml(d) {
    var ppl = staff().filter(function (u) { return u.role !== 'owner' || ciOf(u.id, d).length; }), owed = morningOwed(d);
    var sent = owed.filter(function (u) { return ciOf(u.id, d).length; });
    var dayRows = (S.checkins || []).filter(function (c) { return c.date === d; });
    var cnt = function (k) { return dayRows.filter(function (c) { return hasSt(c.status, k); }).length; };
    var kp = function (val, label, cls) { return '<div class="card kpi ' + (cls || '') + '" style="cursor:default"><div class="v">' + val + '</div><div class="l">' + label + '</div></div>'; };
    var h = '<div class="kpis k4">' + kp(sent.length + '/' + owed.length, 'Updates received', sent.length < owed.length ? (d === istToday() && istHour() < MISSED_HOUR ? 'amber' : 'red') : 'green') +
      kp(cnt('arrived') + cnt('material'), 'Team / material arrived', '') + kp(cnt('waiting'), 'Waiting for others', 'amber') +
      kp(dayRows.filter(function (c) { return c.task_id && (hasSt(c.status, 'working') || hasSt(c.status, 'done_today')); }).length, 'Tasks being worked on', 'green') + '</div>';
    h += '<div class="mb-grid">' + ppl.map(function (u) {
      var rows = ciOf(u.id, d), first = rows.reduce(function (m0, x) { return !m0 || x.at < m0 ? x.at : m0; }, '');
      return '<div class="card mb-card ' + (rows.length ? 'done' : 'none') + '"><div class="row"><b>' + esc(u.name) + '</b><span class="spacer"></span>' + (rows.length ? '<span class="chip ok">✓ ' + esc(timeOf(first)) + '</span>' : offOn(u.id, d) ? '<span class="chip">🏖 On leave / off</span>' : '<span class="chip no">✗ No update yet</span>') + '</div>' +
        sentMorningHtml(rows) +
        (!rows.length && d === istToday() && u.phone && !offOn(u.id, d) ? '<div class="mb-item">' + remindBtn(u) + '</div>' : '') +
        '</div>';
    }).join('') + '</div>';
    return h;
  }
  function dayResourcesHtml(d) {
    var al = (S.allocations || []).filter(function (x) { return x.date === d && (x.kind === 'machine' || x.kind === 'crew'); });
    if (!al.length) return '';
    var by = {}; al.forEach(function (x) { var k = x.kind + '|' + x.ref_id; (by[k] = by[k] || []).push(x); });
    return '<div class="card" style="margin-top:16px"><div class="card-head"><h3>🚜 Machines &amp; crews planned</h3>' + (canSchedule() || isMonitor() ? '<a class="btn sm" href="#resources">Resource Planner</a>' : '') + '</div>' +
      Object.keys(by).map(function (k) {
        var xs = by[k], kind = xs[0].kind;
        return '<div class="li"><div class="grow"><b>' + ALLOC_KIND[kind][0] + ' ' + esc(resName(kind, xs[0].ref_id)) + '</b><div class="small muted">' + xs.map(function (x) { var t = task(x.task_id); return esc(t ? t.code + ' ' + t.title : '') + (x.qty > 1 ? ' ×' + x.qty : '') + (x.note ? ' (' + esc(x.note) + ')' : ''); }).join(' · ') + '</div></div></div>';
      }).join('') + '</div>';
  }
  function viewToday(v) {
    var today = istToday(), team = seeTeam() || isPlanner();
    var d = team && ui.today.date ? ui.today.date : today, mine = !isVisitor();
    var dates = []; for (var i = 0; i < 14; i++) { var dd = addDays(today, -i); dates.push({ v: dd, l: (i === 0 ? 'Today · ' : i === 1 ? 'Yesterday · ' : '') + fmtD(dd) }); }
    var h = '<div class="page-head"><div><h2>☀ Today\'s Plan</h2><div class="sub">Morning update from every officer: what we work on today, who has arrived, what we wait for and by when · ' + esc(fmtD(d)) + '</div></div><div class="spacer"></div>' +
      (team ? '<select id="tdDate" style="width:auto">' + opts(dates, d) + '</select>' : '') + '</div>';
    if (mine && d === today) h += myMorningHtml(d);
    if (team) h += '<h3 style="margin:4px 0 10px">Team updates · ' + esc(fmtD(d)) + '</h3>' + teamMorningHtml(d);
    h += dayResourcesHtml(d);
    v.innerHTML = h;
    if ($('#tdDate')) $('#tdDate').onchange = function () { ui.today.date = this.value; viewToday(v); };
    if ($('#ciWa')) $('#ciWa').onclick = function () { window.open('https://wa.me/?text=' + encodeURIComponent(morningWaText(d)), '_blank', 'noopener'); };
    if ($('#ciSave')) {
      var dr = ciDraft(d);
      $$('.ci-opts', v).forEach(function (g) {
        var grp = g.getAttribute('data-g'), excl = grp ? CI_EXCL.task : CI_EXCL.day;
        $$('button', g).forEach(function (b) {
          b.onclick = function () {
            var val = b.getAttribute('data-v'), tgt = grp ? (dr.items[grp] = dr.items[grp] || { status: [], note: '', eta: '' }) : dr.general;
            var cur = tgt.status.slice(), at = cur.indexOf(val);
            if (at >= 0) cur.splice(at, 1);
            else if (val === excl) cur = [val];
            else { cur = cur.filter(function (x) { return x !== excl; }); cur.push(val); }
            tgt.status = cur;
            $$('button', g).forEach(function (x) { var on = cur.indexOf(x.getAttribute('data-v')) >= 0; x.classList.toggle('on', on); x.setAttribute('aria-pressed', on); });
          };
        });
      });
      $$('[data-cin],[data-cie]', v).forEach(function (inp) {
        inp.oninput = function () {
          var grp = inp.getAttribute('data-cin') != null ? inp.getAttribute('data-cin') : inp.getAttribute('data-cie'), field = inp.hasAttribute('data-cin') ? 'note' : 'eta';
          var tgt = grp ? (dr.items[grp] = dr.items[grp] || { status: [], note: '', eta: '' }) : dr.general; tgt[field] = inp.value;
        };
      });
      $('#ciSave').onclick = function () {
        var items = [], bad = '';
        Object.keys(dr.items).forEach(function (id) { var it = dr.items[id], t = task(id); if (!t) return; if (it.status.length) items.push({ task_id: id, status: it.status.join(','), note: it.note, eta: it.eta }); else if (it.note.trim() || it.eta.trim()) bad = bad || t.code; });
        if (bad) return toast('Choose a status for ' + bad + ' (tap one or more buttons)', true);
        if (!items.length && !dr.general.status.length && !dr.general.note.trim()) return toast('Choose the site status or a status for at least one task', true);
        if (!confirm('Send your morning update now? Once shared it is locked and cannot be changed for today.')) return;
        var btn = this; btn.disabled = true;
        api('saveCheckin', { date: d, general: { status: dr.general.status.join(','), note: dr.general.note, eta: dr.general.eta }, items: items })
          .then(function () { toast('Morning update shared – thank you'); ui.today.draft = null; render(); })
          .catch(function (e) { btn.disabled = false; toast(e.message, true); if (/locked/.test(e.message)) { ui.today.draft = null; quietRefresh(); } });
      };
    }
    bindCommon(v);
  }

  /* ================= Resource Planner: supervisors & sub-contractors come from the tasks; machines & crews are booked per day ================= */
  function istOf(iso) { return iso ? new Date(Date.parse(iso) + 330 * 60000).toISOString().slice(0, 10) : ''; }
  /** The days a task occupies its officers and sub-contractor: planned start (or assignment) to target; open late work runs to today. */
  function taskSpan(t) {
    if (isWaiting(t) || t.status === 'Cancelled') return null;
    var from = istOf(t.planned_start || t.assigned_at || t.created_at), to = t.due_at ? istOf(t.due_at) : from, today = istToday();
    if (!from) return null;
    if (isOpen(t)) { if (to < today) to = today; } else if (t.completed_at) to = istOf(t.completed_at);
    if (to < from) to = from;
    return { from: from, to: to };
  }
  var PL = null;   // derived bookings of the week on screen
  function derivedAl(days) {
    var out = [], a = days[0], b = days[days.length - 1];
    S.tasks.forEach(function (t) {
      var sp = taskSpan(t); if (!sp || sp.to < a || sp.from > b) return;
      days.forEach(function (d) {
        if (d < sp.from || d > sp.to || (dowOf(d) === 0 && d !== sp.from)) return;
        var base = { task_id: t.id, date: d, qty: 1, v: true, done: !isOpen(t) };
        asgIds(t).forEach(function (u) { out.push(Object.assign({ id: 'v|supervisor|' + t.id + '|' + u + '|' + d, kind: 'supervisor', ref_id: u }, base)); });
        if (t.subcontractor_id) out.push(Object.assign({ id: 'v|sub|' + t.id + '|' + t.subcontractor_id + '|' + d, kind: 'sub', ref_id: t.subcontractor_id }, base));
      });
    });
    return out;
  }
  function resRows(kind) {
    if (kind === 'supervisor') return staff().filter(function (u) { return u.role !== 'owner' || isTop(); }).map(function (u) { return { id: u.id, name: u.name, cap: 3, unit: 'tasks', sub: roleName(u.role).split(' ·')[0] }; });
    if (kind === 'sub') return approvedSubs().map(function (x) { return { id: x.id, name: x.name, cap: 2, unit: 'tasks', sub: x.trade || '' }; });
    return (S.resources || []).filter(function (r) { return r.kind === kind && r.active; }).map(function (r) { return { id: r.id, name: r.name, cap: r.capacity || 1, unit: kind === 'crew' ? (r.unit || 'men') : (r.capacity > 1 ? 'units' : 'unit'), sub: '' }; });
  }
  function bookings(kind) { return kind === 'supervisor' || kind === 'sub' ? (PL ? PL.al : []) : (S.allocations || []); }
  function allocLoad(kind, ref, date) {
    return bookings(kind).filter(function (x) { return x.kind === kind && x.ref_id === ref && x.date === date && !x.done; })
      .reduce(function (n, x) { return n + (kind === 'machine' || kind === 'crew' ? (x.qty || 1) : 1); }, 0);
  }
  function capOf(kind, ref) { var r = resRows(kind).filter(function (x) { return x.id === ref; })[0]; return r ? r.cap : 1; }
  function loadCls(load, cap, sun) { return sun && !load ? 'sun' : !load ? 'L-idle' : load > cap ? 'L-over' : load <= cap / 2 && cap > 1 ? 'L-low' : 'L-ok'; }
  function planTasks(proj, days) {
    var inWeek = {}; (S.allocations || []).forEach(function (x) { if (x.date >= days[0] && x.date <= days[6]) inWeek[x.task_id] = 1; });
    return sortTasks(S.tasks.filter(function (t) {
      if (proj && t.project_id !== proj) return false;
      var sp = taskSpan(t);
      return inWeek[t.id] || (isOpen(t) && (!sp || (sp.from <= days[6] && sp.to >= days[0]))) || (sp && !isOpen(t) && sp.to >= days[0] && sp.to <= days[6]);
    }));
  }
  function shiftIso(iso, n) { return iso ? new Date(Date.parse(iso) + n * 864e5).toISOString() : ''; }
  function taskPayload(t) {
    return { id: t.id, title: t.title, description: t.description, project_id: t.project_id, category: t.category, priority: t.priority, assignees: asgIds(t).slice(),
      subcontractor_id: t.subcontractor_id || '', depends_on: t.depends_on || '', planned_start: t.planned_start || '', due_at: t.due_at || '', difficulty: t.difficulty || 3, start_rule: t.start_rule || '', dur_h: t.dur_h || '' };
  }
  /** One change from the planner, applied to the task itself (so it shows the same everywhere). Planner role: goes for approval. */
  function planChange(t, ch) {
    if (!t) return;
    if (!isOpen(t)) return toast(t.code + ' is ' + t.status.toLowerCase() + ' – it cannot be re-planned', true);
    var p = taskPayload(t), lines = [], warn = [];
    if (ch.addOfficer || ch.toOfficer) {
      var ids = p.assignees.filter(function (i) { return i !== ch.fromOfficer; }), nu = ch.toOfficer || ch.addOfficer;
      if (ids.indexOf(nu) < 0) ids.push(nu);
      if (ch.toOfficer) lines.push('Responsible officer: <b>' + esc(uname(ch.fromOfficer)) + '</b> → <b>' + esc(uname(nu)) + '</b>');
      else lines.push('Add <b>' + esc(uname(nu)) + '</b> as responsible officer');
      p.assignees = ids;
    }
    if (ch.sub != null) { lines.push('Sub-contractor: <b>' + esc(subname(t.subcontractor_id) || 'none') + '</b> → <b>' + esc(subname(ch.sub) || 'none') + '</b>'); p.subcontractor_id = ch.sub; }
    if (ch.days) {
      if (isChained(t)) return toast(t.code + ' starts after another task – move that task instead', true);
      if (!t.due_at && !t.planned_start) return toast(t.code + ' has no dates yet – open the task to set them', true);
      if (t.planned_start) p.planned_start = shiftIso(t.planned_start, ch.days);
      else if (t.status === 'Not Started') p.planned_start = shiftIso(t.assigned_at || t.created_at, ch.days);
      if (t.due_at) p.due_at = shiftIso(t.due_at, ch.days);
      lines.push('Dates moved ' + (ch.days > 0 ? 'later' : 'earlier') + ' by <b>' + Math.abs(ch.days) + ' day' + (Math.abs(ch.days) > 1 ? 's' : '') + '</b>' + (p.planned_start ? ' · start ' + esc(fmtDT(p.planned_start)) : '') + (p.due_at ? ' · target ' + esc(fmtDT(p.due_at)) : ''));
    }
    if (ch.start || ch.due) {
      if (isChained(t) && !t.planned_start && ch.start) return toast(t.code + ' starts after another task – move that task instead', true);
      if (ch.start) p.planned_start = ch.start;
      if (ch.due) p.due_at = ch.due;
      var s0 = istOf(p.planned_start || t.assigned_at || t.created_at), e0 = p.due_at ? istOf(p.due_at) : s0, wd = wdCountC(s0, e0);
      lines.push((ch.start ? 'New plan: <b>' : 'New target: <b>') + esc(fmtD(s0)) + ' → ' + esc(fmtD(e0)) + '</b> · ' + wd + ' working day' + (wd > 1 ? 's' : '') + ' (Sundays skipped)');
      if (ch.start && (S.allocations || []).some(function (x) { return x.task_id === t.id && x.date >= istToday(); })) lines.push('Machine / crew bookings of this task move with it');
    }
    if (lines.length) warn = planWarnings(t, p);
    if (!lines.length) return;
    var approval = !canPlan();
    openModal({
      title: '▤ Re-plan ' + esc(t.code),
      body: '<div style="margin-bottom:8px"><b>' + esc(t.title) + '</b><div class="small muted">' + esc(pname(t.project_id)) + '</div></div>' +
        '<ul class="policy-list" style="margin:0 0 10px">' + lines.map(function (l) { return '<li>' + l + '</li>'; }).join('') + '</ul>' +
        (warn.length ? '<div class="pc-warn"><b>⚠ Check before saving</b><ul>' + warn.map(function (w) { return '<li>' + w + '</li>'; }).join('') + '</ul></div>' : '') +
        '<label class="f"><span' + (approval ? ' class="req"' : '') + '>Reason</span><input type="text" name="reason" maxlength="300" placeholder="e.g. Montu shifted to the emergency at Ankleshwar"></label>' +
        '<div class="small muted">The task itself is changed, so Today\'s Plan, My Tasks, the daily report and the officers\' alerts all show the new plan.' + (approval ? ' As Planner, this goes to the Owner / Manager for approval first.' : '') + '</div>',
      submit: approval ? 'Send for approval' : 'Save change',
      onSubmit: function (d) {
        if (approval && !String(d.reason || '').trim()) throw new Error('Write the reason for this change');
        p.reason = 'Resource Planner: ' + (String(d.reason || '').trim() || 're-planned');
        return api('saveTask', p).then(function (r) { toast(r.request ? 'Sent for approval' : 'Re-planned – updated everywhere'); });
      }
    });
  }
  function giveWorkForm(kind, ref, date) {
    var list = sortTasks(S.tasks.filter(function (t) { return isOpen(t) && (kind === 'supervisor' ? !isMineT(t, ref) : t.subcontractor_id !== ref); }));
    openModal({
      title: (kind === 'supervisor' ? '🧑‍💼 Give work to ' : '⚒ Give work to ') + esc(resName(kind, ref)),
      body: '<label class="f"><span class="req">Task / activity</span><select name="task_id">' + opts(list.map(function (t) { return { v: t.id, l: t.code + ' ' + t.title + ' · ' + pname(t.project_id) + (kind === 'sub' && t.subcontractor_id ? ' (now ' + subname(t.subcontractor_id) + ')' : '') }; }), '', 'Choose task') + '</select></label>' +
        '<div class="small muted">' + (kind === 'supervisor' ? esc(resName(kind, ref)) + ' is added as a responsible officer of the task (the others stay). To hand a task over instead, drag its card from one person to another.' : 'The task\'s sub-contractor is set to ' + esc(resName(kind, ref)) + '.') + ' Dates stay as planned on the task' + (date ? ' (you clicked ' + esc(fmtD(date)) + ')' : '') + '.</div>',
      submit: 'Next',
      onSubmit: function (d) {
        var t = task(d.task_id); if (!t) throw new Error('Choose the task');
        setTimeout(function () { planChange(t, kind === 'supervisor' ? { addOfficer: ref } : { sub: ref }); }, 0);
      }
    });
  }
  function viewResources(v) {
    if (ui.res.kind === 'gantt') return viewTimeline(v);
    var R = ui.res, edit = canSchedule(), today = istToday();
    if (!R.start) R.start = addDays(today, -1);
    var days = []; for (var i = 0; i < 7; i++) days.push(addDays(R.start, i));
    PL = { al: derivedAl(days) };
    var kind = R.kind, byTask = R.by === 'task', rows = resRows(kind), derived = kind === 'supervisor' || kind === 'sub';
    var inProj = function (x) { return !R.project || (task(x.task_id) || {}).project_id === R.project; };
    var weekAl = bookings(kind).filter(function (x) { return x.kind === kind && x.date >= days[0] && x.date <= days[6] && inProj(x); });
    var resAl = (S.allocations || []).filter(function (x) { return x.date >= days[0] && x.date <= days[6] && inProj(x); });
    var chip = function (x, showRes) {
      var t = task(x.task_id), over = !x.done && allocLoad(x.kind, x.ref_id, x.date) > capOf(x.kind, x.ref_id), late = t && isOpen(t) && t.due_at && istOf(t.due_at) < x.date;
      var lbl = showRes ? ALLOC_KIND[x.kind][0] + ' ' + resName(x.kind, x.ref_id) : (t ? t.code + ' ' + t.title : '?');
      var drag = edit && (!x.v || (t && isOpen(t)));
      return '<div class="rp-chip' + (t && t.priority === 'Emergency' ? ' emg' : '') + (x.done ? ' done' : '') + (late ? ' late' : '') + (over && !showRes ? ' over' : '') + (drag ? '' : ' ro') + '" data-al="' + esc(x.id) + '" title="' + esc((t ? t.code + ' ' + t.title + ' · ' + t.status : '') + ' · ' + resName(x.kind, x.ref_id) + (x.qty > 1 ? ' ×' + x.qty : '') + (x.note ? ' · ' + x.note : '') + (late ? ' · past its target' : '') + (over ? ' · OVERLOADED this day' : '')) + '">' +
        esc(lbl) + (x.qty > 1 ? ' <b>×' + x.qty + '</b>' : '') + '</div>';
    };
    var over = 0, idle = 0, busy = 0;
    rows.forEach(function (r) { days.forEach(function (d) { if (dowOf(d) === 0) return; var l = allocLoad(kind, r.id, d); if (!l) idle++; else if (l > r.cap) over++; else busy++; }); });
    var openT = planTasks(R.project, days).filter(isOpen);
    var noRes = kind === 'supervisor' ? [] : kind === 'sub' ? openT.filter(function (t) { return !t.subcontractor_id; })
      : openT.filter(function (t) { return !isWaiting(t) && !resAl.some(function (x) { return x.task_id === t.id && x.kind === kind; }); });
    var lateN = openT.filter(isOverdue).length;
    var kp = function (val, label, cls) { return '<div class="card kpi ' + (cls || '') + '" style="cursor:default"><div class="v">' + val + '</div><div class="l">' + label + '</div></div>'; };
    var h = '<div class="page-head"><div><h2>▤ Resource Planner</h2><div class="sub">' + (derived ? 'Supervisors and sub-contractors are taken live from every task (its officers, sub-contractor, start and target). ' : 'Machines and crews booked day by day. ') +
      (edit ? (derived ? 'Drag a card to another person to hand the task over, or to another day to move its dates – the task changes everywhere.' : 'Drag a card to another day or machine; tap a card to edit.') : 'Read-only view.') + '</div></div><div class="spacer"></div>' +
      (edit ? '<button class="btn" id="rpRes">⚙ Machines &amp; crews</button>' + (derived ? '' : '<button class="btn primary" id="rpAdd">+ Book</button>') : '') + '</div>';
    h += plannerTabs(kind);
    h += '<div class="card card-pad" style="margin-bottom:12px"><div class="row"><button class="btn sm" id="rpPrev">◀</button><b>' + esc(fmtD(days[0])) + ' – ' + esc(fmtD(days[6])) + '</b><button class="btn sm" id="rpNext">▶</button><button class="btn sm" id="rpNow">From today</button>' +
      '<span class="spacer"></span><select id="rpProj" style="width:auto">' + opts(S.projects.map(function (p) { return { v: p.id, l: p.name }; }), R.project, 'All sites') + '</select>' +
      '<select id="rpBy" style="width:auto">' + opts([{ v: 'resource', l: 'Rows: ' + ALLOC_KIND[kind][1] }, { v: 'task', l: 'Rows: Tasks (timeline)' }], R.by) + '</select></div></div>';
    h += '<div class="kpis k4">' + kp(over, 'Overloaded days', over ? 'red' : 'green') + kp(busy, 'Well-loaded days', 'green') + kp(idle, 'Idle days (Mon–Sat)', idle ? 'amber' : '') +
      (kind === 'supervisor' ? kp(lateN, 'Open tasks past target', lateN ? 'red' : 'green') : kp(noRes.length, 'Open tasks without ' + ALLOC_KIND[kind][2].toLowerCase(), noRes.length ? 'amber' : '')) + '</div>';
    var head = '<thead><tr><th class="rp-res">' + (byTask ? 'Task / activity' : ALLOC_KIND[kind][2]) + '</th>' + days.map(function (d) { return '<th class="' + (d === today ? 'is-today' : '') + '">' + DOW[dowOf(d)] + ' ' + d.slice(8) + (d === today ? ' · today' : '') + '</th>'; }).join('') + '</tr></thead>';
    var body = '';
    if (!byTask) {
      body = rows.map(function (r) {
        var wk = days.reduce(function (n, d) { return n + allocLoad(kind, r.id, d); }, 0);
        return '<tr><th class="rp-res"><b>' + esc(r.name) + '</b><div class="small muted">' + (r.sub ? esc(r.sub) + ' · ' : '') + 'max ' + r.cap + ' ' + esc(r.unit) + '/day · week ' + wk + '</div></th>' + days.map(function (d) {
          var list = weekAl.filter(function (x) { return x.ref_id === r.id && x.date === d; }), l = allocLoad(kind, r.id, d);
          return '<td class="rp-cell ' + loadCls(l, r.cap, dowOf(d) === 0) + '" data-cell data-date="' + d + '" data-ref="' + esc(r.id) + '"><div class="rp-load"><span>' + (l ? l + '/' + r.cap : '') + '</span>' + (l > r.cap ? '<span>⚠ over</span>' : '') + '</div>' +
            list.map(function (x) { return chip(x, false); }).join('') + (edit ? '<button type="button" class="rp-add" data-add aria-label="Add work">+</button>' : '') + '</td>';
        }).join('') + '</tr>';
      }).join('') || '<tr><td colspan="8" class="empty">' + (derived ? (kind === 'sub' ? 'No approved sub-contractors.' : 'No team members.') : 'No ' + ALLOC_KIND[kind][1].toLowerCase() + ' added yet.' + (edit ? ' Use "⚙ Machines & crews" to add them.' : '')) + '</td></tr>';
    } else {
      body = planTasks(R.project, days).map(function (t) {
        var sp = taskSpan(t), first = true, cls = t.priority === 'Emergency' ? ' emg' : !isOpen(t) ? ' done' : (t.due_at && istOf(t.due_at) < today ? ' late' : '');
        return '<tr><th class="rp-res" data-task="' + esc(t.id) + '" style="cursor:pointer"><span class="code">' + esc(t.code) + '</span> <b>' + esc(t.title) + '</b><div class="small muted">' + esc(t.status) + ', ' + t.progress + '%' + (t.due_at ? ' · target ' + esc(fmtD(t.due_at)) : isWaiting(t) ? ' · waits for earlier task' : '') + '</div></th>' + days.map(function (d) {
          var inSpan = sp && d >= sp.from && d <= sp.to, list = resAl.filter(function (x) { return x.task_id === t.id && x.date === d; }).sort(function (x, y) { return Object.keys(ALLOC_KIND).indexOf(x.kind) - Object.keys(ALLOC_KIND).indexOf(y.kind); });
          var who = '';
          if (inSpan && first) { first = false; who = '<div class="rp-who">🧑‍💼 ' + esc(anames(t)) + (t.subcontractor_id ? '<br>⚒ ' + esc(subname(t.subcontractor_id)) : '') + '</div>'; }
          return '<td class="rp-cell' + (inSpan ? ' rp-span' + cls : '') + (dowOf(d) === 0 && !list.length && !inSpan ? ' sun' : '') + '" data-cell data-date="' + d + '" data-tid="' + esc(t.id) + '">' + who + list.map(function (x) { return chip(x, true); }).join('') + (edit && isOpen(t) ? '<button type="button" class="rp-add" data-add aria-label="Book machine or crew">+</button>' : '') + '</td>';
        }).join('') + '</tr>';
      }).join('') || '<tr><td colspan="8" class="empty">No tasks in this week.</td></tr>';
    }
    h += '<div class="card" style="margin-bottom:12px"><div class="rp-wrap"><table class="rp">' + head + '<tbody>' + body + '</tbody></table></div>' +
      '<div class="row small muted rp-legend" style="padding:8px 12px;gap:14px">' + (byTask ? '<span><i style="background:#e8f0fb"></i>Planned span (start → target)</span><span><i style="background:#fdeeee"></i>Emergency / past target</span><span><i style="background:#eef6f0"></i>Done</span>'
        : '<span><i style="background:#f1f6fe"></i>Under-loaded</span><span><i style="background:#f0f8f3"></i>Well loaded</span><span><i style="background:#fdeeee"></i>Overloaded</span><span><i style="background:#fafbfc"></i>Idle</span>') +
      '<span>Daily capacity: supervisor 3 tasks · sub-contractor 2 tasks · machines &amp; crews as set</span></div></div>';
    if (edit && !byTask && kind !== 'supervisor') {
      var tray = noRes.map(function (t) { return '<div class="rp-chip' + (t.priority === 'Emergency' ? ' emg' : '') + '" data-newtask="' + esc(t.id) + '" title="' + esc(t.code + ' ' + t.title) + '">' + esc(t.code + ' ' + t.title) + '</div>'; }).join('');
      h += '<div class="card card-pad"><div class="row" style="margin-bottom:8px"><b>Open tasks without a ' + ALLOC_KIND[kind][2].toLowerCase() + (kind === 'sub' ? '' : ' this week') + ' – drag onto a ' + ALLOC_KIND[kind][2].toLowerCase() + (kind === 'sub' ? '' : ' and day') + '</b></div><div class="rp-tray">' + (tray || '<span class="small muted">Every open task has a ' + ALLOC_KIND[kind][2].toLowerCase() + '. 👍</span>') + '</div></div>';
    }
    v.innerHTML = h;
    $$('[data-kind]', v).forEach(function (b) { b.onclick = function () { R.kind = b.getAttribute('data-kind'); render(); }; });
    $('#rpPrev').onclick = function () { R.start = addDays(R.start, -7); viewResources(v); };
    $('#rpNext').onclick = function () { R.start = addDays(R.start, 7); viewResources(v); };
    $('#rpNow').onclick = function () { R.start = addDays(today, -1); viewResources(v); };
    $('#rpProj').onchange = function () { R.project = this.value; viewResources(v); };
    $('#rpBy').onchange = function () { R.by = this.value; viewResources(v); };
    if ($('#rpRes')) $('#rpRes').onclick = resourceManager;
    if ($('#rpAdd')) $('#rpAdd').onclick = function () { allocForm(null, { kind: kind, date: today >= days[0] && today <= days[6] ? today : days[0] }); };
    $$('[data-add]', v).forEach(function (b) {
      b.onclick = function (e) {
        e.stopPropagation(); var c = b.closest('[data-cell]'), ref = c.getAttribute('data-ref');
        if (derived && ref) return giveWorkForm(kind, ref, c.getAttribute('data-date'));
        allocForm(null, { kind: derived ? 'machine' : kind, date: c.getAttribute('data-date'), ref_id: derived ? '' : ref || '', task_id: c.getAttribute('data-tid') || '' });
      };
    });
    $$('[data-task]', v).forEach(function (el) { el.onclick = function () { openTask(el.getAttribute('data-task')); }; });
    bindPlannerDrag(v, kind);
  }
  function bindPlannerDrag(v, kind) {
    var findAl = function (id) {
      if (id.indexOf('v|') === 0) { var p = id.split('|'); return { v: true, kind: p[1], task_id: p[2], ref_id: p[3], date: p[4] }; }
      return (S.allocations || []).filter(function (x) { return x.id === id; })[0];
    };
    var clickChip = function (el) {
      var al = el.getAttribute('data-al');
      if (al) { var x = findAl(al); if (!x) return; if (!x.v && canSchedule()) allocForm(x); else openTask(x.task_id); }
      else if (el.getAttribute('data-newtask')) openTask(el.getAttribute('data-newtask'));
    };
    $$('[data-al],[data-newtask]', v).forEach(function (el) {
      if (!canSchedule() || el.classList.contains('ro')) { el.onclick = function () { clickChip(el); }; return; }
      el.addEventListener('pointerdown', function (e) {
        if (e.button) return;
        rpDrag = { el: el, x: e.clientX, y: e.clientY, moved: false, over: null };
        try { el.setPointerCapture(e.pointerId); } catch (er) { }
      });
      el.addEventListener('pointermove', function (e) {
        var g = rpDrag; if (!g || g.el !== el) return;
        if (!g.moved && Math.abs(e.clientX - g.x) + Math.abs(e.clientY - g.y) < 6) return;
        if (!g.moved) { g.moved = true; g.ghost = el.cloneNode(true); g.ghost.classList.add('rp-ghost'); g.ghost.style.width = el.offsetWidth + 'px'; document.body.appendChild(g.ghost); el.classList.add('rp-dragging'); }
        g.ghost.style.left = (e.clientX + 6) + 'px'; g.ghost.style.top = (e.clientY + 6) + 'px';
        var under = document.elementFromPoint(e.clientX, e.clientY), cell = under && under.closest ? under.closest('[data-cell]') : null;
        if (g.over && g.over !== cell) g.over.classList.remove('rp-over');
        if (cell) cell.classList.add('rp-over'); g.over = cell;
        var wrap = $('.rp-wrap', v); if (wrap) { var rc = wrap.getBoundingClientRect(); if (e.clientX > rc.right - 30) wrap.scrollLeft += 12; else if (e.clientX < rc.left + 150) wrap.scrollLeft -= 12; }
        if (e.clientY > window.innerHeight - 40) window.scrollBy(0, 12); else if (e.clientY < 40) window.scrollBy(0, -12);
      });
      var end = function (e, cancel) {
        var g = rpDrag; if (!g || g.el !== el) return;
        rpDrag = null;
        if (g.ghost) g.ghost.remove(); el.classList.remove('rp-dragging'); if (g.over) g.over.classList.remove('rp-over');
        if (cancel) return catchUp();
        if (!g.moved) return clickChip(el);
        var cell = g.over; if (!cell) return catchUp();
        var date = cell.getAttribute('data-date'), ref = cell.getAttribute('data-ref'), tid = cell.getAttribute('data-tid'), p;
        var al = el.getAttribute('data-al'), nt = el.getAttribute('data-newtask');
        if (al) {
          var x = findAl(al); if (!x) return catchUp();
          if (x.v) {   // a task's own officer / sub-contractor: change the task itself
            var t = task(x.task_id); if (!t || tid) return catchUp();
            var ch = {}, days = Math.round((Date.parse(date) - Date.parse(x.date)) / 864e5);
            if (days) ch.days = days;
            if (ref && ref !== x.ref_id) { if (x.kind === 'supervisor') { ch.fromOfficer = x.ref_id; ch.toOfficer = ref; } else ch.sub = ref; }
            catchUp(); if (Object.keys(ch).length) planChange(t, ch);
            return;
          }
          var d0 = { id: al, date: date }; if (ref) d0.ref_id = ref; if (tid) d0.task_id = tid;
          if (x.date === date && (!ref || x.ref_id === ref) && (!tid || x.task_id === tid)) return catchUp();
          p = api('saveAllocation', d0).then(function () { toast('Moved to ' + (ref ? resName(x.kind, ref) + ', ' : tid ? (task(tid) || {}).code + ', ' : '') + fmtD(date)); });
        } else if (nt) {
          if (kind === 'sub') { catchUp(); if (ref) planChange(task(nt), { sub: ref }); return; }
          var d1 = { date: date, kind: kind, task_id: nt, ref_id: ref, qty: 1 };
          if (!d1.ref_id) return catchUp();
          if (kind === 'crew') { allocForm(null, d1); return; }
          p = api('saveAllocation', d1).then(function () { toast('Booked: ' + resName(kind, d1.ref_id) + ' → ' + ((task(d1.task_id) || {}).code || '') + ', ' + fmtD(date)); });
        }
        if (p) p.then(function () { render(); }).catch(function (er) { toast(er.message, true); render(); });
      };
      el.addEventListener('pointerup', function (e) { end(e, false); });
      el.addEventListener('pointercancel', function (e) { end(e, true); });
    });
  }
  function allocForm(a, preset) {
    var isNew = !a; a = a || preset || {};
    var kind0 = a.kind === 'crew' ? 'crew' : 'machine';
    var taskOpts = sortTasks(S.tasks.filter(function (t) { return isOpen(t) || t.id === a.task_id; })).map(function (t) { return { v: t.id, l: t.code + ' ' + t.title + ' · ' + pname(t.project_id) }; });
    var refOpts = function (k) { return resRows(k).map(function (r) { return { v: r.id, l: r.name + ' (max ' + r.cap + ' ' + r.unit + '/day)' }; }); };
    openModal({
      title: isNew ? 'Book a machine or crew' : 'Edit booking',
      body: '<label class="f"><span class="req">Task / activity</span><select name="task_id">' + opts(taskOpts, a.task_id, 'Choose task') + '</select></label>' +
        '<div class="grid2"><label class="f"><span class="req">Type</span><select name="kind">' + opts(['machine', 'crew'].map(function (k) { return { v: k, l: ALLOC_KIND[k][0] + ' ' + ALLOC_KIND[k][2] }; }), kind0) + '</select></label>' +
        '<label class="f"><span class="req">Which</span><select name="ref_id">' + opts(refOpts(kind0), a.ref_id, 'Choose') + '</select></label></div>' +
        '<div class="grid2"><label class="f"><span class="req">' + (isNew ? 'From date' : 'Date') + '</span><input type="date" name="date" value="' + esc(a.date || istToday()) + '"></label>' +
        (isNew ? '<label class="f"><span>Every working day until (optional)</span><input type="date" name="repeat_to" value=""></label>' : '<span></span>') + '</div>' +
        '<div class="grid2"><label class="f" id="afQty"><span>Quantity (men / units)</span><input type="number" name="qty" min="1" max="999" value="' + esc(a.qty || 1) + '"></label>' +
        '<label class="f"><span>Note</span><input type="text" name="note" maxlength="200" value="' + esc(a.note || '') + '" placeholder="e.g. morning only"></label></div>' +
        (isNew ? '<div class="small muted" id="afSpan"></div>' : '') + '<div class="small muted" id="afLoad"></div>',
      foot: (isNew ? '' : '<button type="button" class="btn ghost-danger" data-adel>Remove</button><span class="spacer"></span>') + '<button type="button" class="btn" data-close>Cancel</button><button class="btn primary" type="submit">' + (isNew ? 'Book' : 'Save') + '</button>',
      onOpen: function (m) {
        var f = m.form;
        var showLoad = function () {
          var k = f.kind.value, r = f.ref_id.value, d = f.date.value;
          if (!r || !d) { $('#afLoad', m.el).textContent = ''; return; }
          var l = allocLoad(k, r, d) - (!isNew && a.kind === k && a.ref_id === r && a.date === d ? a.qty || 1 : 0), cap = capOf(k, r);
          $('#afLoad', m.el).innerHTML = 'Already booked that day: <b>' + l + ' / ' + cap + '</b>' + (l >= cap ? ' <span style="color:var(--red)">– this will overload ' + esc(resName(k, r)) + '</span>' : '');
        };
        var showSpan = function () {
          var el = $('#afSpan', m.el); if (!el) return;
          var t = task(f.task_id.value), s0 = t ? taskSpan(t) : null;
          el.innerHTML = s0 ? 'Task runs ' + esc(fmtD(s0.from)) + ' → ' + esc(fmtD(s0.to)) + ' · <a href="#" data-fill>book for the whole task</a>' : '';
          var fl = $('[data-fill]', m.el); if (fl) fl.onclick = function (e) { e.preventDefault(); f.date.value = s0.from < istToday() ? istToday() : s0.from; f.repeat_to.value = s0.to; showLoad(); };
        };
        f.kind.onchange = function () { f.ref_id.innerHTML = opts(refOpts(f.kind.value), '', 'Choose'); showLoad(); };
        f.ref_id.onchange = showLoad; f.date.onchange = showLoad; f.task_id.onchange = showSpan; showLoad(); showSpan();
        if ($('[data-adel]', m.el)) $('[data-adel]', m.el).onclick = function () {
          api('deleteAllocation', { id: a.id }).then(function () { m.close(); toast('Removed'); render(); }).catch(function (e) { m.error(e.message); });
        };
      },
      onSubmit: function (d) {
        if (!d.task_id) throw new Error('Choose the task'); if (!d.ref_id) throw new Error('Choose which ' + ALLOC_KIND[d.kind][2].toLowerCase());
        if (!isNew) { d.id = a.id; delete d.repeat_to; } else if (!d.repeat_to) delete d.repeat_to;
        return api('saveAllocation', d).then(function (r) { toast(isNew ? (r.count != null ? 'Booked for ' + r.count + ' day' + (r.count === 1 ? '' : 's') : 'Booked') : 'Booking updated'); });
      }
    });
  }
  /* ================= v1.7: timeline planner, pauses & delays, punch points, materials & purchases, task insights ================= */
  function PD() { return (S && S.plan) || {}; }
  function mat(id) { return (PD().materials || []).filter(function (m) { return m.id === id; })[0] || null; }
  function matName(id) { var m = mat(id); return m ? m.name : '?'; }
  function matUnit(id) { var m = mat(id); return m ? m.unit : ''; }
  function q3(n) { return Math.round(Number(n || 0) * 1000) / 1000; }
  function balOf(proj, m) { var b = (PD().balances || []).filter(function (x) { return x.project_id === proj && x.m === m; })[0]; return b ? b.qty : 0; }
  function poQty(proj, m, sts) {
    return (PD().purchases || []).filter(function (p) { return p.project_id === proj && sts.indexOf(p.status) >= 0; })
      .reduce(function (a, p) { return a + p.items.filter(function (l) { return l.m === m; }).reduce(function (b, l) { return b + Math.max(0, l.qty - (l.recv || 0)); }, 0); }, 0);
  }
  function needsOf(tid) { return (PD().needs || []).filter(function (x) { return x.task_id === tid; }); }
  function delaysOf(tid, kind) { return (PD().delays || []).filter(function (x) { return x.task_id === tid && (!kind || x.kind === kind); }); }
  function pauseOf(tid) { return delaysOf(tid, 'pause').filter(function (x) { return x.status === 'open'; })[0] || null; }
  function causeOf(c) { var x = (PD().causes || {})[c]; return x ? x.label : (c || ''); }
  function excusable(party) { return party === 'client' || party === 'utility' || party === 'weather'; }
  var PARTY = { client: 'Client / KECL', utility: 'UGVCL / utility', supplier: 'Supplier', us: 'Our side', sub: 'Sub-contractor', weather: 'Weather' };
  function causeOpts(sel) { var c = PD().causes || {}; return '<option value="">Choose the reason</option>' + Object.keys(c).map(function (k) { return '<option value="' + k + '"' + (k === sel ? ' selected' : '') + '>' + esc(c[k].label) + '</option>'; }).join(''); }
  function canActC(t) { return canPlan() || asgIds(t).indexOf(me().id) >= 0 || supervisorOf(t) === me().id; }
  function wdCountC(a, b) { var n = 0, d = a, g = 0; if (!a || !b || b < a) return 0; while (d <= b && g++ < 4000) { if (dowOf(d) !== 0) n++; d = addDays(d, 1); } return n; }
  function wdAddC(ds, n) { var d = ds; while (dowOf(d) === 0) d = addDays(d, 1); var st = n < 0 ? -1 : 1, k = Math.abs(n); while (k > 0) { d = addDays(d, st); if (dowOf(d) !== 0) k--; } return d; }
  function isoOnDate(iso, ds) { var base = Date.parse(istOf(iso) + 'T00:00:00+05:30'); return new Date(Date.parse(ds + 'T00:00:00+05:30') + (Date.parse(iso) - base)).toISOString(); }
  function isoAt(ds, hh) { return new Date(Date.parse(ds + 'T' + hh + ':00+05:30')).toISOString(); }
  /** Material position of a task: ok (all at site) / coming (on order) / short. */
  function matState(t) {
    var ns = needsOf(t.id); if (!ns.length) return { st: '', lines: [] };
    var worst = 'ok', lines = ns.map(function (n) {
      var rem = Math.max(0, n.qty - n.used), have = balOf(t.project_id, n.m), coming = poQty(t.project_id, n.m, ['approved', 'part']), asked = poQty(t.project_id, n.m, ['requested']);
      var st = rem <= have + 1e-9 ? 'ok' : rem <= have + coming + 1e-9 ? 'coming' : 'short';
      if (st === 'short' || (st === 'coming' && worst === 'ok')) worst = st;
      return { m: n.m, need: n.qty, used: n.used, rem: q3(rem), have: have, coming: coming, asked: asked, st: st };
    });
    return { st: worst, lines: lines };
  }
  var MAT_ST = { ok: ['📦', 'Material at site', 'ok'], coming: ['🚚', 'Material on order', 'amber'], short: ['⛔', 'Material short', 'red'] };

  /* ---------- timeline (Gantt) ---------- */
  function gSpan(t) {
    if (t.status === 'Cancelled' || (isWaiting(t) && !t.planned_start)) return null;
    var from = istOf(t.planned_start || t.assigned_at || t.created_at); if (!from) return null;
    var to = t.due_at ? istOf(t.due_at) : from, today = istToday(); if (to < from) to = from;
    var g = { from: from, to: to, late: '' };
    if (!isOpen(t) && t.completed_at) { var c = istOf(t.completed_at); if (c > to) g.late = c; else g.to = c < from ? from : c; }
    else if (isOpen(t) && to < today) g.late = today;
    return g;
  }
  function clashDays(t, a, b) {
    var out = [], d = a, g = 0;
    while (d <= b && g++ < 400) {
      if (dowOf(d) !== 0) asgIds(t).forEach(function (u) { var l = allocLoad('supervisor', u, d); if (l > 3) out.push(uname(u) + ' ' + DOW[dowOf(d)] + ' ' + d.slice(8)); });
      d = addDays(d, 1);
    }
    return out;
  }
  function plannerTabs(kind) {
    return '<div class="seg-tabs"><button type="button" data-kind="gantt" class="' + (kind === 'gantt' ? 'on' : '') + '">📅 Timeline</button>' + Object.keys(ALLOC_KIND).map(function (k) { return '<button type="button" data-kind="' + k + '" class="' + (k === kind ? 'on' : '') + '">' + ALLOC_KIND[k][0] + ' ' + ALLOC_KIND[k][1] + '</button>'; }).join('') + '</div>';
  }
  function viewTimeline(v) {
    var R = ui.res, edit = canSchedule(), today = istToday(), N = R.span || 14;
    if (!R.start) R.start = addDays(today, -2);
    var days = []; for (var i = 0; i < N; i++) days.push(addDays(R.start, i));
    var a = days[0], z = days[N - 1];
    PL = { al: derivedAl(days) };
    var all = sortTasks(S.tasks.filter(function (t) {
      if (R.project && t.project_id !== R.project) return false;
      var g = gSpan(t); if (!g) return isOpen(t);
      return g.from <= z && (g.late || g.to) >= a;
    }));
    var info = {};
    all.forEach(function (t) {
      var g = gSpan(t), ms0 = matState(t), pz = pauseOf(t.id), cl = g && isOpen(t) ? clashDays(t, g.from < a ? a : g.from, (g.late || g.to) > z ? z : (g.late || g.to)) : [];
      info[t.id] = { g: g, ms: ms0, pz: pz, cl: cl, punch: delaysOf(t.id, 'punch').filter(function (x) { return x.status === 'open'; }).length,
        issue: isOpen(t) && (!g || !!g.late || !!pz || ms0.st === 'short' || cl.length > 0) };
    });
    var list = R.issues ? all.filter(function (t) { return info[t.id].issue; }) : all;
    var openT = all.filter(isOpen), cnt = function (f) { return openT.filter(function (t) { return f(info[t.id]); }).length; };
    var kp = function (val, label, cls, flt) { return '<div class="card kpi ' + (cls || '') + '"' + (flt ? ' data-issues style="cursor:pointer"' : ' style="cursor:default"') + '><div class="v">' + val + '</div><div class="l">' + label + '</div></div>'; };
    var h = '<div class="page-head"><div><h2>▤ Resource Planner</h2><div class="sub">' + (edit ? 'Drag a bar to move a task – it keeps its working days and skips Sundays; drag its right edge to make it longer or shorter. Machine and crew bookings move with it. Tap a bar to open the task.' : 'Read-only view of the plan.') + '</div></div><div class="spacer"></div>' +
      (edit ? '<button class="btn" id="rpRes">⚙ Machines &amp; crews</button>' : '') + (PD().causes ? '<a class="btn" href="#materials">📦 Materials</a>' : '') + (PD().canCost ? '<a class="btn" href="#insights">📊 Insights</a>' : '') + '</div>';
    h += plannerTabs('gantt');
    h += '<div class="card card-pad" style="margin-bottom:12px"><div class="row"><button class="btn sm" id="rpPrev">◀</button><b>' + esc(fmtD(a)) + ' – ' + esc(fmtD(z)) + '</b><button class="btn sm" id="rpNext">▶</button><button class="btn sm" id="rpNow">Today</button>' +
      '<select id="gtSpan" style="width:auto">' + opts([{ v: 7, l: '1 week' }, { v: 14, l: '2 weeks' }, { v: 28, l: '4 weeks' }], N) + '</select>' +
      '<span class="spacer"></span><label class="small row" style="gap:6px;cursor:pointer"><input type="checkbox" id="gtIssues"' + (R.issues ? ' checked' : '') + '> Only tasks with problems</label>' +
      '<select id="rpProj" style="width:auto">' + opts(S.projects.map(function (p) { return { v: p.id, l: p.name }; }), R.project, 'All sites') + '</select></div></div>';
    h += '<div class="kpis k5">' + kp(openT.length, 'Open tasks in view', '') + kp(cnt(function (x) { return x.g && x.g.late; }), 'Past target', cnt(function (x) { return x.g && x.g.late; }) ? 'red' : 'green', true) +
      kp(cnt(function (x) { return x.pz; }), 'Paused', cnt(function (x) { return x.pz; }) ? 'amber' : '', true) + kp(cnt(function (x) { return x.ms.st === 'short'; }), 'Material short', cnt(function (x) { return x.ms.st === 'short'; }) ? 'red' : 'green', true) +
      kp(cnt(function (x) { return x.cl.length; }), 'People double-booked', cnt(function (x) { return x.cl.length; }) ? 'red' : 'green', true) + '</div>';
    var head = '<div class="tp-row tp-head"><div class="tp-lab"><b>Task / activity</b></div><div class="tp-track tp-hd">' + days.map(function (d) {
      return '<span class="' + (dowOf(d) === 0 ? 'sun' : '') + (d === today ? ' tdy' : '') + '">' + DOW[dowOf(d)].slice(0, N > 14 ? 1 : 3) + '<b>' + d.slice(8) + '</b></span>';
    }).join('') + '</div></div>';
    var bg = '<div class="tp-days">' + days.map(function (d) { return '<i class="' + (dowOf(d) === 0 ? 'sun' : '') + (d === today ? ' tdy' : '') + '" data-day="' + d + '"></i>'; }).join('') + '</div>';
    var seg = function (from, to, cls, inner, attrs) {
      if (!from || !to || to < a || from > z) return '';
      var i0 = from < a ? 0 : days.indexOf(from), i1 = to > z ? N - 1 : days.indexOf(to);
      if (i0 < 0 || i1 < 0) return '';
      return '<div class="tp-bar ' + cls + (from < a ? ' cut-l' : '') + (to > z ? ' cut-r' : '') + '" style="left:' + (i0 / N * 100) + '%;width:' + ((i1 - i0 + 1) / N * 100) + '%"' + (attrs || '') + '>' + (inner || '') + '</div>';
    };
    var rows = list.map(function (t) {
      var x = info[t.id], g = x.g, open = isOpen(t), mv = edit && open && !(isChained(t) && !t.planned_start);
      var cls = t.priority === 'Emergency' ? 'emg' : !open ? 'done' : x.pz ? 'hold' : t.status === 'In Progress' ? 'ip' : 'ns';
      var icons = (x.pz ? '<span title="Paused: ' + esc(causeOf(x.pz.cause)) + '">⏸</span>' : '') + (x.ms.st ? '<span title="' + MAT_ST[x.ms.st][1] + '">' + MAT_ST[x.ms.st][0] + '</span>' : '') +
        (x.cl.length ? '<span title="Double-booked: ' + esc(x.cl.join(', ')) + '">⚠</span>' : '') + (x.punch ? '<span title="' + x.punch + ' open punch point(s)">📌' + x.punch + '</span>' : '');
      var lab = '<div class="tp-lab" data-task="' + esc(t.id) + '" tabindex="0" role="button"><div><span class="code">' + esc(t.code) + '</span> <b>' + esc(t.title) + '</b></div><div class="small muted">' + esc(pname(t.project_id)) + ' · 🧑‍💼 ' + esc(anames(t)) + (t.subcontractor_id ? ' · ⚒ ' + esc(subname(t.subcontractor_id)) : '') + '</div>' +
        '<div class="tp-tags">' + statusBadge(x.pz ? 'On Hold' : t.status) + (g ? '<span class="small muted">' + wdCountC(g.from, g.to) + ' working day' + (wdCountC(g.from, g.to) > 1 ? 's' : '') + (g.late && open ? ' · <b style="color:var(--red)">' + wdCountC(addDays(g.to, 1), g.late) + ' late</b>' : '') + '</span>' : '<span class="small" style="color:var(--amber)">' + (isWaiting(t) ? 'waits for earlier task' : 'no dates – tap a day to place it') + '</span>') + (x.ms.st && x.ms.st !== 'ok' ? '<span class="chip ' + (x.ms.st === 'short' ? 'no' : '') + '">' + MAT_ST[x.ms.st][0] + ' ' + MAT_ST[x.ms.st][1] + '</span>' : '') + '</div></div>';
      var track = '<div class="tp-track" data-tid="' + esc(t.id) + '"' + (!g && edit && open && !isWaiting(t) ? ' data-place' : '') + '>' + bg;
      if (g) {
        var who = asgIds(t).map(function (u) { return uname(u).split(' ')[0]; }).join(', ');
        track += seg(g.from, g.to, 'main ' + cls + (mv ? ' mv' : ''), '<i class="tp-p" style="width:' + (open ? t.progress : 100) + '%"></i><span class="tp-t">' + esc(t.code) + ' · ' + esc(who) + '</span><span class="tp-ic">' + icons + '</span>' + (mv && t.due_at ? '<i class="tp-h" data-rs title="Drag to change the target"></i>' : ''), ' data-bar="' + esc(t.id) + '"');
        if (g.late) track += seg(addDays(g.to, 1), g.late, 'late', open ? '<span class="tp-t">' + wdCountC(addDays(g.to, 1), g.late) + 'd late</span>' : '');
        delaysOf(t.id, 'pause').forEach(function (p) { var to = p.status === 'open' ? today : addDays(p.to_date, -1); if (to < p.from_date) to = p.from_date; track += seg(p.from_date, to, 'pause', '', ' title="Paused: ' + esc(causeOf(p.cause) + ' – ' + p.note) + '"'); });
      }
      return '<div class="tp-row' + (x.issue ? ' issue' : '') + '">' + lab + track + '</div></div>';
    }).join('');
    var ti = days.indexOf(today);
    h += '<div class="card tp-card" style="margin-bottom:12px"><div class="tp-wrap"><div class="tp" style="--n:' + N + '">' + head + (rows || '<div class="empty" style="padding:20px">' + (R.issues ? 'No problems in this period 👍' : 'No tasks in this period.') + '</div>') +
      (ti >= 0 ? '<div class="tp-now" style="left:calc(var(--lab) + (100% - var(--lab)) * ' + ((ti + 0.5) / N) + ')"></div>' : '') + '</div></div>' +
      '<div class="row small muted rp-legend" style="padding:8px 12px;gap:14px"><span><i class="lg ns"></i>Not started</span><span><i class="lg ip"></i>In progress</span><span><i class="lg emg"></i>Emergency</span><span><i class="lg late"></i>Past target</span><span><i class="lg pause"></i>Paused</span><span><i class="lg done"></i>Done</span><span>📦 at site · 🚚 on order · ⛔ short · ⚠ double-booked · 📌 punch points</span></div></div>';
    // who is free
    var ak = R.avail || 'supervisor', rr = resRows(ak), derived = ak === 'supervisor' || ak === 'sub';
    h += '<div class="card" style="margin-bottom:12px"><div class="card-head"><h3>🟢 Who is free</h3><div class="row" style="gap:6px">' + Object.keys(ALLOC_KIND).map(function (k) { return '<button type="button" class="btn sm' + (k === ak ? ' primary' : '') + '" data-avail="' + k + '">' + ALLOC_KIND[k][0] + ' ' + ALLOC_KIND[k][1] + '</button>'; }).join('') + '</div></div>' +
      '<div class="tp-wrap"><div class="tp tp-av" style="--n:' + N + '">' + head.replace('<b>Task / activity</b>', '<b>' + ALLOC_KIND[ak][2] + '</b>') + (rr.map(function (r) {
        return '<div class="tp-row"><div class="tp-lab"><b>' + esc(r.name) + '</b><div class="small muted">' + (r.sub ? esc(r.sub) + ' · ' : '') + 'max ' + r.cap + ' ' + esc(r.unit) + '/day</div></div><div class="tp-track tp-cells">' + days.map(function (d) {
          var l = allocLoad(ak, r.id, d), sun = dowOf(d) === 0;
          return '<span class="av ' + loadCls(l, r.cap, sun) + (d === today ? ' tdy' : '') + '"' + (edit && !sun ? ' data-free="' + esc(r.id) + '" data-date="' + d + '"' : '') + ' title="' + esc(r.name + ' · ' + fmtD(d) + ' · ' + (l ? l + ' of ' + r.cap : 'free')) + '">' + (sun ? '' : l ? (l > r.cap ? '⚠' : '') + l + '/' + r.cap : 'free') + '</span>';
        }).join('') + '</div></div>';
      }).join('') || '<div class="empty" style="padding:14px">' + (derived ? 'Nobody to show.' : 'No ' + ALLOC_KIND[ak][1].toLowerCase() + ' added yet – use ⚙ Machines & crews.') + '</div>') + '</div></div>' +
      (edit ? '<div class="small muted" style="padding:8px 12px">Tap a day to give work (supervisor / sub-contractor) or to book the machine / crew.</div>' : '') + '</div>';
    v.innerHTML = h;
    $$('[data-kind]', v).forEach(function (b) { b.onclick = function () { R.kind = b.getAttribute('data-kind'); render(); }; });
    $$('[data-avail]', v).forEach(function (b) { b.onclick = function () { R.avail = b.getAttribute('data-avail'); viewTimeline(v); }; });
    $('#rpPrev').onclick = function () { R.start = addDays(R.start, -Math.max(7, Math.round(N / 2))); viewTimeline(v); };
    $('#rpNext').onclick = function () { R.start = addDays(R.start, Math.max(7, Math.round(N / 2))); viewTimeline(v); };
    $('#rpNow').onclick = function () { R.start = addDays(today, -2); viewTimeline(v); };
    $('#gtSpan').onchange = function () { R.span = Number(this.value); viewTimeline(v); };
    $('#gtIssues').onchange = function () { R.issues = this.checked; viewTimeline(v); };
    $$('[data-issues]', v).forEach(function (k) { k.onclick = function () { R.issues = !R.issues; viewTimeline(v); }; });
    $('#rpProj').onchange = function () { R.project = this.value; viewTimeline(v); };
    if ($('#rpRes')) $('#rpRes').onclick = resourceManager;
    $$('[data-task]', v).forEach(function (el) { el.onclick = function () { openTask(el.getAttribute('data-task')); }; });
    $$('[data-free]', v).forEach(function (el) {
      el.onclick = function () { var ref = el.getAttribute('data-free'), d = el.getAttribute('data-date'); if (derived) giveWorkForm(ak, ref, d); else allocForm(null, { kind: ak, date: d, ref_id: ref }); };
    });
    $$('[data-place]', v).forEach(function (tr) {
      tr.onclick = function (e) { var c = e.target.closest('[data-day]'); if (!c) return; var t = task(tr.getAttribute('data-tid')), d = c.getAttribute('data-day'); if (dowOf(d) === 0) d = addDays(d, 1); planChange(t, { start: isoAt(d, '09:00'), due: isoAt(d, '18:00') }); };
    });
    bindGantt(v, days);
  }
  function bindGantt(v, days) {
    var N = days.length, tip = null;
    $$('[data-bar]', v).forEach(function (bar) {
      var t = task(bar.getAttribute('data-bar')), g = gSpan(t), mv = bar.classList.contains('mv');
      // keyboard: Enter opens the task; arrows move it one working day; Shift + arrows change the target
      bar.tabIndex = 0; bar.setAttribute('role', 'button');
      bar.setAttribute('aria-label', t.code + ' ' + t.title + ', ' + fmtD(g.from) + ' to ' + fmtD(g.to) + (mv ? '. Arrow keys move it by one working day, Shift + arrow changes the target.' : ''));
      bar.addEventListener('keydown', function (e) {
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openTask(t.id); return; }
        if (!mv || (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight')) return;
        e.preventDefault(); var dir = e.key === 'ArrowRight' ? 1 : -1;
        if (e.shiftKey) { if (!t.due_at) return; var ne = wdAddC(g.to, dir); if (ne < g.from) return; planChange(t, { due: isoOnDate(t.due_at, ne) }); return; }
        var ns = wdAddC(g.from, dir), ne2 = wdAddC(ns, Math.max(1, wdCountC(g.from, g.to)) - 1);
        planChange(t, { start: t.planned_start ? isoOnDate(t.planned_start, ns) : isoAt(ns, '09:00'), due: t.due_at ? isoOnDate(t.due_at, ne2) : '' });
      });
      bar.addEventListener('pointerdown', function (e) {
        if (e.button) return;
        var rs = !!e.target.closest('[data-rs]'), track = bar.closest('.tp-track'), w = track.getBoundingClientRect().width / N;
        var st = { x: e.clientX, moved: false, rs: rs, w: w, dx: 0, w0: bar.offsetWidth };
        try { bar.setPointerCapture(e.pointerId); } catch (er) { }
        var calc = function (dd) {
          if (st.rs) { var ne = addDays(g.to, dd); if (dowOf(ne) === 0) ne = addDays(ne, dd > 0 ? 1 : -1); if (ne < g.from) ne = g.from; return { s: g.from, e: ne }; }
          var ns = addDays(g.from, dd); if (dowOf(ns) === 0) ns = addDays(ns, dd > 0 ? 1 : -1);
          return { s: ns, e: wdAddC(ns, Math.max(1, wdCountC(g.from, g.to)) - 1) };
        };
        var move = function (ev) {
          if (!mv) return;
          var dx = ev.clientX - st.x; if (!st.moved && Math.abs(dx) < 6) return;
          if (!st.moved) { st.moved = true; bar.classList.add('dragging'); tip = document.createElement('div'); tip.className = 'tp-tip'; document.body.appendChild(tip); }
          var dd = Math.round(dx / st.w); st.dd = dd;
          if (st.rs) bar.style.width = Math.max(st.w * 0.8, st.w0 + dd * st.w) + 'px'; else bar.style.transform = 'translateX(' + (dd * st.w) + 'px)';
          var r = calc(dd); st.r = r;
          tip.innerHTML = '<b>' + esc(t.code) + '</b> ' + esc(fmtD(r.s)) + ' → ' + esc(fmtD(r.e)) + ' · ' + wdCountC(r.s, r.e) + ' working day' + (wdCountC(r.s, r.e) > 1 ? 's' : '');
          tip.style.left = (ev.clientX + 12) + 'px'; tip.style.top = (ev.clientY + 14) + 'px';
          var wrap = bar.closest('.tp-wrap'); if (wrap) { var rc = wrap.getBoundingClientRect(); if (ev.clientX > rc.right - 30) wrap.scrollLeft += 12; else if (ev.clientX < rc.left + 30) wrap.scrollLeft -= 12; }
        };
        var up = function (ev, cancel) {
          bar.removeEventListener('pointermove', move); bar.removeEventListener('pointerup', upH); bar.removeEventListener('pointercancel', cancelH);
          if (tip) { tip.remove(); tip = null; }
          bar.classList.remove('dragging'); bar.style.transform = ''; bar.style.width = '';
          if (cancel) return;
          if (!st.moved) return openTask(t.id);
          if (!st.dd || !st.r) return;
          if (st.rs) planChange(t, { due: t.due_at ? isoOnDate(t.due_at, st.r.e) : isoAt(st.r.e, '18:00') });
          else planChange(t, { start: t.planned_start ? isoOnDate(t.planned_start, st.r.s) : isoAt(st.r.s, '09:00'), due: t.due_at ? isoOnDate(t.due_at, st.r.e) : '' });
        };
        var upH = function (ev) { up(ev, false); }, cancelH = function (ev) { up(ev, true); };
        bar.addEventListener('pointermove', move); bar.addEventListener('pointerup', upH); bar.addEventListener('pointercancel', cancelH);
      });
    });
  }
  /** Warnings shown before a re-plan is saved: double-booked people, machines, material, pause. */
  function planWarnings(t, p) {
    var w = [], from = istOf(p.planned_start || t.assigned_at || t.created_at), to = p.due_at ? istOf(p.due_at) : from;
    if (!from) return w;
    if (to < from) to = from;
    var days = [], d = from, g = 0; while (d <= to && g++ < 120) { days.push(d); d = addDays(d, 1); }
    var al = derivedAl(days).filter(function (x) { return x.task_id !== t.id && !x.done; });
    var busy = {};
    (p.assignees || []).forEach(function (u) { days.forEach(function (dd) { if (dowOf(dd) === 0) return; var n = al.filter(function (x) { return x.kind === 'supervisor' && x.ref_id === u && x.date === dd; }).length; if (n >= 3) (busy[u] = busy[u] || []).push(DOW[dowOf(dd)] + ' ' + dd.slice(8)); }); });
    Object.keys(busy).forEach(function (u) { w.push('<b>' + esc(uname(u)) + '</b> already has 3+ tasks on ' + esc(busy[u].slice(0, 6).join(', ')) + (busy[u].length > 6 ? ' …' : '')); });
    if (p.subcontractor_id) { var sb = days.filter(function (dd) { return dowOf(dd) !== 0 && al.filter(function (x) { return x.kind === 'sub' && x.ref_id === p.subcontractor_id && x.date === dd; }).length >= 2; }); if (sb.length) w.push('<b>' + esc(subname(p.subcontractor_id)) + '</b> already has 2 tasks on ' + esc(sb.slice(0, 6).map(function (dd) { return DOW[dowOf(dd)] + ' ' + dd.slice(8); }).join(', '))); }
    var os = istOf(t.planned_start || t.assigned_at || t.created_at), today = istToday();
    if (os && os !== from) (S.allocations || []).filter(function (x) { return x.task_id === t.id && x.date >= today && x.date >= os; }).forEach(function (x) {
      var nd = wdAddC(from, wdCountC(os, x.date) - (dowOf(x.date) === 0 ? 0 : 1)), cap = capOf(x.kind, x.ref_id);
      var used = (S.allocations || []).filter(function (y) { return y.task_id !== t.id && y.kind === x.kind && y.ref_id === x.ref_id && y.date === nd; }).reduce(function (n, y) { return n + (y.qty || 1); }, 0);
      if (used + (x.qty || 1) > cap) w.push('<b>' + esc(resName(x.kind, x.ref_id)) + '</b> is already booked on ' + esc(fmtD(nd)) + ' (' + used + ' of ' + cap + ')');
    });
    var ms0 = matState(t); if (ms0.st === 'short') w.push('Material short: ' + esc(ms0.lines.filter(function (l) { return l.st === 'short'; }).map(function (l) { return matName(l.m) + ' ' + q3(l.rem - l.have - l.coming) + ' ' + matUnit(l.m); }).join(', ')));
    if (pauseOf(t.id)) w.push('This task is paused (' + esc(causeOf(pauseOf(t.id).cause)) + ') – resume it when work can start');
    return w;
  }

  /* ---------- task window: pauses & delays, punch points, materials, summary ---------- */
  function taskPlanHtml(t) {
    if (!PD().causes) return '';
    var act = canActC(t), sched = canSchedule(), b = '', pz = pauseOf(t.id), open = isOpen(t);
    var dl = delaysOf(t.id).filter(function (x) { return x.kind !== 'punch'; }).sort(function (x, y) { return x.at < y.at ? 1 : -1; });
    b += '<div class="section-t">⏸ Pauses &amp; delays</div><div class="card card-pad" style="box-shadow:none">';
    if (pz) b += '<div class="pz-now"><b>⏸ Paused since ' + esc(fmtD(pz.from_date)) + '</b> – ' + esc(causeOf(pz.cause)) + '<div class="small">' + esc(pz.note) + '</div></div>';
    b += dl.length ? dl.map(function (x) {
      var days = x.kind === 'pause' && x.status === 'open' ? Math.max(1, wdCountC(x.from_date, istToday()) - 1) : x.days;
      return '<div class="dl-row"><span>' + (x.kind === 'pause' ? '⏸' : '⏳') + '</span><div class="grow"><b>' + esc(causeOf(x.cause)) + '</b> <span class="chip ' + (excusable(x.party) ? '' : 'no') + '">' + esc(PARTY[x.party] || x.party) + '</span> <span class="small muted">' + esc(fmtD(x.from_date)) + (x.to_date ? ' → ' + esc(fmtD(x.to_date)) : x.kind === 'pause' ? ' → now' : '') + ' · <b>' + days + ' working day' + (days > 1 ? 's' : '') + '</b>' + (x.by ? ' · ' + esc(uname(x.by)) : '') + '</span><div class="small">' + esc(x.note) + '</div>' +
        (x.eot ? '<span class="chip ok">Target extended +' + x.eot + ' day' + (x.eot > 1 ? 's' : '') + '</span>' : '') + '</div>' +
        (x.kind === 'pause' && x.status === 'closed' && !x.eot && canPlan() && t.due_at && open ? '<button type="button" class="btn sm" data-eot="' + esc(x.id) + '">Extend target +' + x.days + 'd</button>' : '') +
        ((isTop() || x.by === me().id) && !(x.kind === 'pause' && x.status === 'open') ? '<button type="button" class="btn sm ghost-danger" data-dldel="' + esc(x.id) + '" title="Delete">×</button>' : '') + '</div>';
    }).join('') : '<div class="small muted">No pause or delay recorded. When work stops for a reason (e.g. KECL did not give the work front), press Pause so it is on record.</div>';
    b += '<div class="row" style="margin-top:8px">' + (act && open && !pz ? '<button type="button" class="btn sm" data-pause>⏸ Pause with reason</button>' : '') + (act && pz ? '<button type="button" class="btn sm primary" data-resume>▶ Resume work</button>' : '') +
      ((act || sched) ? '<button type="button" class="btn sm" data-delay>⏳ Record a delay reason</button>' : '') + '</div></div>';
    var pp = delaysOf(t.id, 'punch').sort(function (x, y) { return (x.status === 'open' ? 0 : 1) - (y.status === 'open' ? 0 : 1) || (x.at < y.at ? -1 : 1); });
    b += '<div class="section-t">📌 Punch points</div><div class="card card-pad" style="box-shadow:none">' + (pp.length ? pp.map(function (x) {
      return '<label class="pp-row' + (x.status === 'closed' ? ' done' : '') + '"><input type="checkbox" data-pp="' + esc(x.id) + '"' + (x.status === 'closed' ? ' checked' : '') + ((act || sched) ? '' : ' disabled') + '><span class="grow">' + esc(x.note) + '<span class="small muted"> · ' + esc(uname(x.by)) + ', ' + esc(fmtD(x.at)) + '</span></span></label>';
    }).join('') : '<div class="small muted">No punch points. Add snags / pending small works here – the task is not really finished until all are ticked.</div>') +
      ((act || sched) ? '<div class="row" style="margin-top:8px"><input type="text" id="ppNew" maxlength="300" placeholder="e.g. Jumper at loc. 12 to be tightened" style="flex:1;min-width:160px"><button type="button" class="btn sm" id="ppAdd">+ Add</button></div>' : '') + '</div>';
    var ms0 = matState(t);
    b += '<div class="section-t">📦 Materials</div><div class="card card-pad" style="box-shadow:none">' + (ms0.lines.length ? '<table class="tbl mini"><thead><tr><th>Material</th><th>Needed</th><th>Used</th><th>At site</th><th>On order</th><th></th></tr></thead><tbody>' + ms0.lines.map(function (l) {
      var u = matUnit(l.m);
      return '<tr><td>' + esc(matName(l.m)) + '</td><td>' + l.need + ' ' + esc(u) + '</td><td>' + q3(l.used) + '</td><td>' + q3(l.have) + '</td><td>' + q3(l.coming) + (l.asked ? ' <span class="small muted">(+' + q3(l.asked) + ' asked)</span>' : '') + '</td><td><span class="chip ' + (l.st === 'ok' ? 'ok' : l.st === 'short' ? 'no' : '') + '">' + MAT_ST[l.st][0] + ' ' + (l.st === 'short' ? 'short ' + q3(l.rem - l.have - l.coming) : MAT_ST[l.st][1].replace('Material ', '')) + '</span></td></tr>';
    }).join('') + '</tbody></table>' : '<div class="small muted">No materials listed for this task.' + (sched ? ' Set what it needs and the planner shows if the material is at site, on order or short.' : '') + '</div>') +
      '<div class="row" style="margin-top:8px">' + (sched && open ? '<button type="button" class="btn sm" data-needs>✎ Materials needed</button>' : '') + '<button type="button" class="btn sm" data-issue>📦 Use on this task</button><button type="button" class="btn sm" data-ret>↩ Return</button><button type="button" class="btn sm" data-buy>🛒 Purchase request</button></div></div>';
    if (sched) b += '<div class="section-t">📊 Task summary</div><div id="tIns" class="card card-pad muted" style="box-shadow:none">Loading…</div>';
    return b;
  }
  function hasRate(k, r) { return (PD().rates || []).some(function (x) { return x.kind === k && x.ref_id === r && x.rate > 0; }); }
  function dd(n) { return n + ' working day' + (n === 1 ? '' : 's'); }
  function insRowHtml(r) {
    var money = PD().canCost && r.cost, kv = function (k, v, cls) { return '<div><div class="k">' + k + '</div><div class="v ' + (cls || '') + '">' + v + '</div></div>'; };
    var parties = Object.keys(r.by_party || {}).map(function (k) { return esc(PARTY[k] || k) + ' ' + r.by_party[k] + 'd'; }).join(' · ');
    var h = '<div class="info-grid">' + kv('Planned', dd(r.planned)) + kv('Actual so far', dd(r.actual) + (r.worked != null && r.worked !== r.actual ? ' <span class="small muted">(' + r.worked + ' worked)</span>' : '')) + kv('Late vs target', r.late ? r.late + ' days' : 'on time', r.late ? 'red' : 'green') +
      kv('Slip vs first target', r.slip ? r.slip + ' days' + (r.base_due && r.base_due !== r.due ? ' (first ' + esc(fmtD(r.base_due)) + ')' : '') : '—', r.slip ? 'red' : '') + kv('Paused', r.paused ? dd(r.paused) : '—') + kv('Revisions', r.revisions || '0') + '</div>';
    if (parties) h += '<div class="small" style="margin:6px 0">Days lost by: ' + parties + '</div>';
    if (r.use.length) h += '<table class="tbl mini"><thead><tr><th>Who / what</th><th>Days</th>' + (money ? '<th>Cost</th>' : '') + '</tr></thead><tbody>' + r.use.map(function (u) {
      return '<tr><td>' + ALLOC_KIND[u.kind][0] + ' ' + esc(u.kind === 'supervisor' ? uname(u.ref_id) : resName(u.kind, u.ref_id)) + '</td><td>' + u.days + (u.full != null && u.full !== u.days ? ' <span class="small muted" title="On this task ' + u.full + ' working days, shared with other tasks on the same days">of ' + u.full + ' (shared)</span>' : '') + '</td>' + (money ? '<td>' + (u.cost || hasRate(u.kind, u.ref_id) ? inr(u.cost) : '<span class="muted">no rate</span>') + '</td>' : '') + '</tr>';
    }).join('') + (money ? '<tr><td>📦 Material used</td><td></td><td>' + inr(r.cost.material) + '</td></tr><tr class="tot"><td><b>Total cost</b></td><td></td><td><b>' + inr(r.cost.total) + '</b></td></tr>' : '') + '</tbody></table>';
    return h;
  }
  function getInsights(force) {
    var I = ui.ins;
    if (!force && I.data && Date.now() - I.at < 60000 && I.key === (I.project || '')) return Promise.resolve(I.data);
    return api('insights', { project_id: I.project || '' }, true).then(function (r) { I.data = r.insights; I.at = Date.now(); I.key = I.project || ''; return I.data; });
  }
  function bindTaskPlan(t, m, reopen) {
    if (!PD().causes) return;
    var el = m.el, go = function (p, msg) { return p.then(function (r) { toast(msg); ui.ins.at = 0; reopen(); return r; }).catch(function (e) { toast(e.message, true); }); };
    $$('[data-pause]', el).forEach(function (b) { b.onclick = function () { pauseForm(t, reopen); }; });
    $$('[data-resume]', el).forEach(function (b) { b.onclick = function () { resumeForm(t, reopen); }; });
    if ($('[data-delay]', el)) $('[data-delay]', el).onclick = function () { delayForm(t, reopen); };
    $$('[data-eot]', el).forEach(function (b) { b.onclick = function () { if (confirm('Extend the target of ' + t.code + ' by the paused days? It is recorded as a revision.')) go(api('saveDelay', { id: b.getAttribute('data-eot'), op: 'eot' }), 'Target extended'); }; });
    $$('[data-dldel]', el).forEach(function (b) { b.onclick = function () { if (confirm('Delete this record?')) go(api('saveDelay', { id: b.getAttribute('data-dldel'), op: 'delete' }), 'Deleted'); }; });
    $$('[data-pp]', el).forEach(function (c) { c.onchange = function () { go(api('saveDelay', { id: c.getAttribute('data-pp') }), c.checked ? 'Punch point closed' : 'Punch point reopened'); }; });
    if ($('#ppAdd', el)) $('#ppAdd', el).onclick = function () { var v = $('#ppNew', el).value.trim(); if (!v) return toast('Write the punch point', true); go(api('saveDelay', { task_id: t.id, kind: 'punch', note: v }), 'Punch point added'); };
    if ($('[data-needs]', el)) $('[data-needs]', el).onclick = function () { needsForm(t, reopen); };
    $('[data-issue]', el).onclick = function () { issueForm(t, 'out', reopen); };
    $('[data-ret]', el).onclick = function () { issueForm(t, 'return', reopen); };
    $('[data-buy]', el).onclick = function () {
      var ms0 = matState(t), short = ms0.lines.filter(function (l) { return l.st === 'short'; }).map(function (l) { return { m: l.m, qty: q3(l.rem - l.have - l.coming - l.asked) }; }).filter(function (l) { return l.qty > 0; });
      purchaseForm(null, { project_id: t.project_id, task_id: t.id, items: short });
    };
    if ($('#tIns', el)) getInsights().then(function (d) { var r = d.rows.filter(function (x) { return x.id === t.id; })[0], box = $('#tIns', el); if (!box) return; box.classList.remove('muted'); box.innerHTML = r ? insRowHtml(r) : '<span class="muted">No summary for this task yet.</span>'; })
      .catch(function (e) { var box = $('#tIns', el); if (box) box.textContent = e.message; });
  }
  function pauseForm(t, after) {
    openModal({
      title: '⏸ Pause ' + esc(t.code), body: '<div style="margin-bottom:8px"><b>' + esc(t.title) + '</b></div><label class="f"><span class="req">Why has work stopped?</span><select name="cause">' + causeOpts('') + '</select></label>' +
        '<label class="f"><span class="req">What happened</span><textarea name="note" rows="3" maxlength="400" placeholder="e.g. KECL did not give the ROW / space at 28.300 – their engineer will confirm on Monday"></textarea></label>' +
        '<div class="small muted">The task goes On Hold and the days are counted until you resume. Client / UGVCL / weather pauses can extend the target.</div>',
      submit: 'Pause task',
      onSubmit: function (d) { if (!d.cause) throw new Error('Choose the reason'); return api('pauseTask', { id: t.id, cause: d.cause, note: d.note }).then(function () { toast(t.code + ' paused'); ui.ins.at = 0; if (after) setTimeout(after, 0); }); }
    });
  }
  function resumeForm(t, after) {
    var pz = pauseOf(t.id); if (!pz) return;
    var days = Math.max(1, wdCountC(pz.from_date, istToday()) - 1), exc = excusable(pz.party);
    openModal({
      title: '▶ Resume ' + esc(t.code), body: '<div style="margin-bottom:8px">Paused since <b>' + esc(fmtD(pz.from_date)) + '</b> – ' + esc(causeOf(pz.cause)) + ' · <b>' + days + ' working day' + (days > 1 ? 's' : '') + '</b> lost</div>' +
        '<label class="f"><span>Note (optional)</span><input type="text" name="note" maxlength="300" placeholder="e.g. ROW given by KECL today"></label>' +
        (t.due_at ? '<label class="row" style="gap:8px;cursor:pointer"><input type="checkbox" name="eot"' + (exc ? ' checked' : '') + '> ' + (canPlan() ? 'Extend the target by ' + days + ' working day' + (days > 1 ? 's' : '') : 'Ask the Manager to extend the target by ' + days + ' day' + (days > 1 ? 's' : '')) + '</label>' : ''),
      submit: 'Resume work',
      onSubmit: function (d) { return api('resumeTask', { id: t.id, note: d.note, eot: !!d.eot }).then(function (r) { toast('Resumed' + (r.extended ? ' – target extended by ' + r.extended + ' day(s)' : '')); ui.ins.at = 0; if (after) setTimeout(after, 0); }); }
    });
  }
  function delayForm(t, after) {
    openModal({
      title: '⏳ Delay reason – ' + esc(t.code), body: '<label class="f"><span class="req">Reason</span><select name="cause">' + causeOpts('') + '</select></label>' +
        '<div class="grid2"><label class="f"><span class="req">Working days lost</span><input type="number" name="days" min="1" max="365" step="1" value="1"></label><label class="f"><span>From date</span><input type="date" name="from_date" value="' + istToday() + '"></label></div>' +
        '<label class="f"><span class="req">Details</span><textarea name="note" rows="3" maxlength="400" placeholder="e.g. Conductor delivery came 2 days late"></textarea></label><div class="small muted">Use this when work went slower without stopping. If work stops completely, use Pause instead.</div>',
      submit: 'Save',
      onSubmit: function (d) { return api('saveDelay', { task_id: t.id, kind: 'delay', cause: d.cause, days: d.days, from_date: d.from_date, note: d.note }).then(function () { toast('Delay recorded'); ui.ins.at = 0; if (after) setTimeout(after, 0); }); }
    });
  }
  /* line editor for materials */
  function matOpts(sel) { return opts((PD().materials || []).filter(function (m) { return m.active || m.id === sel; }).map(function (m) { return { v: m.id, l: m.name + ' (' + m.unit + ')' }; }), sel, 'Choose material'); }
  function lineRow(l, rate) { return '<div class="ln"><select data-lm>' + matOpts(l.m || '') + '</select><input type="number" data-lq min="0" step="any" placeholder="Qty" value="' + (l.qty || '') + '">' + (rate ? '<input type="number" data-lr min="0" step="any" placeholder="Rate ₹" value="' + (l.rate || '') + '">' : '') + '<button type="button" class="btn sm ghost-danger" data-ldel>×</button></div>'; }
  function linesHtml(lines, rate) { lines = lines && lines.length ? lines : [{}]; return '<div class="lines" data-rate="' + (rate ? 1 : '') + '">' + lines.map(function (l) { return lineRow(l, rate); }).join('') + '</div><button type="button" class="btn sm" data-ladd>+ Add line</button>'; }
  function bindLines(el) {
    var box = $('.lines', el), rate = !!box.getAttribute('data-rate');
    var wire = function () { $$('[data-ldel]', el).forEach(function (b) { b.onclick = function () { if ($$('.ln', el).length > 1) b.closest('.ln').remove(); else { b.closest('.ln').querySelectorAll('input').forEach(function (i) { i.value = ''; }); } }; }); };
    $('[data-ladd]', el).onclick = function () { box.insertAdjacentHTML('beforeend', lineRow({}, rate)); wire(); };
    wire();
    if (!(PD().materials || []).length) box.insertAdjacentHTML('beforebegin', '<div class="small" style="color:var(--amber);margin-bottom:6px">No materials in the list yet – ' + (canSchedule() ? 'add them in Materials → Material list.' : 'ask the Planner to add them.') + '</div>');
  }
  function readLines(el) {
    return $$('.ln', el).map(function (r) { return { m: $('[data-lm]', r).value, qty: $('[data-lq]', r).value, rate: $('[data-lr]', r) ? $('[data-lr]', r).value : '' }; }).filter(function (l) { return l.m || l.qty; });
  }
  function needsForm(t, after) {
    openModal({ title: '✎ Materials needed – ' + esc(t.code), body: '<div class="small muted" style="margin-bottom:8px">Total quantity this task needs. The planner then shows if it is at site, on order or short.</div>' + linesHtml(needsOf(t.id).map(function (n) { return { m: n.m, qty: n.qty }; }), false),
      onOpen: function (m) { bindLines(m.el); },
      onSubmit: function (d, m) { return api('saveNeeds', { task_id: t.id, items: readLines(m.el) }).then(function () { toast('Saved'); if (after) setTimeout(after, 0); }); } });
  }
  function issueForm(t, kind, after) {
    var pre = matState(t).lines.filter(function (l) { return kind === 'out' ? l.rem > 0 && l.have > 0 : l.used > 0; }).map(function (l) { return { m: l.m, qty: kind === 'out' ? Math.min(l.rem, l.have) : l.used }; });
    openModal({ title: (kind === 'out' ? '📦 Material used on ' : '↩ Material returned from ') + esc(t.code), body: '<div class="small muted" style="margin-bottom:8px">' + esc(pname(t.project_id)) + ' · stock at this site is reduced' + (kind === 'out' ? '' : ' / increased') + ' immediately.</div>' + linesHtml(pre, false) + '<label class="f" style="margin-top:8px"><span>Note</span><input type="text" name="note" maxlength="300"></label>',
      onOpen: function (m) { bindLines(m.el); },
      onSubmit: function (d, m) { return api('issueMaterial', { task_id: t.id, kind: kind, items: readLines(m.el), note: d.note }).then(function () { toast('Recorded'); ui.ins.at = 0; if (after) setTimeout(after, 0); }); } });
  }
  function purchaseForm(p, pre) {
    p = p || {}; pre = pre || {};
    var money = PD().canCost, proj = p.project_id || pre.project_id || ui.mat.project || '', tid = p.task_id || pre.task_id || '';
    var tOpts = sortTasks(S.tasks.filter(function (t) { return isOpen(t) || t.id === tid; })).map(function (t) { return { v: t.id, l: t.code + ' ' + t.title }; });
    openModal({ title: p.id ? '🛒 Edit ' + esc(p.code) : '🛒 Purchase request', wide: true,
      body: '<div class="grid2"><label class="f"><span class="req">Site</span><select name="project_id">' + opts(S.projects.filter(function (x) { return x.active || x.id === proj; }).map(function (x) { return { v: x.id, l: x.name }; }), proj, 'Choose site') + '</select></label>' +
        '<label class="f"><span>For task (optional)</span><select name="task_id">' + opts(tOpts, tid, '— general stock —') + '</select></label>' +
        '<label class="f"><span>Supplier</span><input type="text" name="supplier" maxlength="120" value="' + esc(p.supplier || '') + '" placeholder="e.g. ABC Cables, Vadodara"></label>' +
        '<label class="f"><span>Needed at site by</span><input type="date" name="need_by" value="' + esc(p.need_by || '') + '"></label></div>' +
        '<div class="section-t" style="margin-top:4px">Items</div>' + linesHtml(p.items || pre.items || [], money) +
        '<label class="f" style="margin-top:8px"><span>Note</span><input type="text" name="note" maxlength="400" value="' + esc(p.note || '') + '" placeholder="Make / size / spec"></label>' +
        '<div class="small muted">' + (isTop() ? 'Saved as a request – approve it in Purchases to place the order.' : 'Goes to the Owner for approval. You get a notice when it is approved.') + '</div>',
      submit: p.id ? 'Save' : 'Send request', onOpen: function (m) { bindLines(m.el); },
      onSubmit: function (d, m) { d.items = readLines(m.el); if (p.id) d.id = p.id; return api('savePurchase', d).then(function (r) { toast((r.code || 'Request') + ' sent' + (isTop() ? '' : ' for approval')); }); } });
  }
  function receiveForm(p) {
    var lines = p ? p.items.filter(function (l) { return l.qty - (l.recv || 0) > 0; }).map(function (l) { return { m: l.m, qty: q3(l.qty - (l.recv || 0)) }; }) : [];
    openModal({ title: '📥 Receive material' + (p ? ' – ' + esc(p.code) : ''),
      body: (p ? '<div style="margin-bottom:8px"><b>' + esc(pname(p.project_id)) + '</b>' + (p.supplier ? ' · ' + esc(p.supplier) : '') + '</div>' : '<label class="f"><span class="req">Site</span><select name="project_id">' + opts(S.projects.filter(function (x) { return x.active; }).map(function (x) { return { v: x.id, l: x.name }; }), ui.mat.project || '', 'Choose site') + '</select></label><div class="small muted" style="margin-bottom:6px">Without a purchase order (e.g. material from another site or client-supplied).</div>') +
        linesHtml(lines, false) + '<div class="grid2" style="margin-top:8px"><label class="f"><span>Challan / bill no.</span><input type="text" name="ref" maxlength="60"></label><label class="f"><span>Date</span><input type="date" name="date" value="' + istToday() + '"></label></div>' +
        '<label class="f"><span>Note</span><input type="text" name="note" maxlength="300" placeholder="Condition, short / damaged, vehicle no."></label>',
      submit: 'Save receipt', onOpen: function (m) { bindLines(m.el); },
      onSubmit: function (d, m) { d.items = readLines(m.el); if (p) d.purchase_id = p.id; return api('receiveMaterial', d).then(function () { toast('Material received – stock updated'); }); } });
  }
  function useAnyForm() {
    var list = sortTasks(S.tasks.filter(isOpen)).map(function (t) { return { v: t.id, l: t.code + ' ' + t.title }; });
    openModal({ title: '📦 Material used on a task', body: '<label class="f"><span class="req">Task</span><select name="task_id">' + opts(list, '', 'Choose task') + '</select></label>', submit: 'Next',
      onSubmit: function (d) { var t = task(d.task_id); if (!t) throw new Error('Choose the task'); setTimeout(function () { issueForm(t, 'out'); }, 0); } });
  }
  function adjustForm() {
    openModal({ title: '± Stock correction', body: '<div class="grid2"><label class="f"><span class="req">Site</span><select name="project_id">' + opts(S.projects.map(function (x) { return { v: x.id, l: x.name }; }), ui.mat.project || '', 'Choose site') + '</select></label>' +
      '<label class="f"><span class="req">Material</span><select name="m">' + matOpts('') + '</select></label><label class="f"><span class="req">Quantity (+ add / − remove)</span><input type="number" name="qty" step="any"></label></div>' +
      '<label class="f"><span class="req">Why</span><input type="text" name="note" maxlength="300" placeholder="Opening stock / physical count / damaged / sent to other site"></label>',
      onSubmit: function (d) { return api('adjustStock', d).then(function () { toast('Stock corrected'); }); } });
  }
  function materialForm(m0) {
    var m = m0 || { active: true }, money = PD().canCost;
    openModal({ title: m0 ? '✎ ' + esc(m.name) : '+ Material', body: '<div class="grid2"><label class="f"><span class="req">Name</span><input type="text" name="name" maxlength="120" value="' + esc(m.name || '') + '" placeholder="e.g. ACSR Dog conductor"></label>' +
      '<label class="f"><span class="req">Unit</span><input type="text" name="unit" maxlength="20" value="' + esc(m.unit || '') + '" placeholder="km / nos / MT / m"></label>' +
      '<label class="f"><span>Category</span><input type="text" name="category" maxlength="40" value="' + esc(m.category || '') + '" placeholder="Conductor / Pole / Pipe / Hardware"></label>' +
      '<label class="f"><span>Minimum stock at site</span><input type="number" name="min_qty" min="0" step="any" value="' + (m.min_qty || '') + '"></label>' +
      (money ? '<label class="f"><span>Usual rate ₹ / unit</span><input type="number" name="rate" min="0" step="any" value="' + (m.rate || '') + '"></label>' : '') + '</div>' +
      '<label class="row" style="gap:8px"><input type="checkbox" name="active"' + (m.active ? ' checked' : '') + '> In use</label>',
      onSubmit: function (d) { if (m0) d.id = m0.id; if (!money) d.rate = m0 ? m0.rate : 0; return api('saveMaterial', d).then(function () { toast('Saved'); }); } });
  }

  /* ---------- Materials & Purchases page ---------- */
  var PO_ST = { requested: ['⏳', 'Waiting for approval', 'amber'], approved: ['✅', 'Approved – ordered', 'ok'], part: ['📦', 'Part received', 'amber'], received: ['✔', 'Received', 'ok'], rejected: ['✗', 'Rejected', 'no'], cancelled: ['—', 'Cancelled', ''] };
  function viewMaterials(v) {
    var M = ui.mat, P = PD(), sched = canSchedule(), money = P.canCost, tab = M.tab || 'stock';
    if (!P.causes) { v.innerHTML = '<div class="empty">Not available for this login.</div>'; return; }
    var inProj = function (x) { return !M.project || x.project_id === M.project; };
    var pend = (P.purchases || []).filter(function (p) { return p.status === 'requested'; }).length;
    var h = '<div class="page-head"><div><h2>📦 Materials &amp; Purchases</h2><div class="sub">Purchase requests → Owner approval → order → receipt at site → used on tasks. Stock at every site is kept from these records.</div></div><div class="spacer"></div>' +
      '<button class="btn primary" id="mtBuy">🛒 Purchase request</button><button class="btn" id="mtRecv">📥 Receive</button><button class="btn" id="mtUse">📦 Use on task</button>' + (sched ? '<button class="btn" id="mtAdj">± Correction</button>' : '') + '</div>';
    h += '<div class="seg-tabs">' + [['stock', '📊 Stock at sites'], ['purchases', '🛒 Purchases' + (pend ? ' (' + pend + ')' : '')], ['moves', '↔ Movements'], ['list', '📋 Material list']].map(function (x) { return '<button type="button" data-mt="' + x[0] + '" class="' + (tab === x[0] ? 'on' : '') + '">' + x[1] + '</button>'; }).join('') + '</div>';
    h += '<div class="card card-pad" style="margin-bottom:12px"><div class="row"><select id="mtProj" style="width:auto">' + opts(S.projects.map(function (p) { return { v: p.id, l: p.name }; }), M.project, 'All sites') + '</select></div></div>';
    if (tab === 'stock') {
      var keys = {};
      (P.balances || []).forEach(function (b) { if (inProj(b)) keys[b.project_id + '|' + b.m] = 1; });
      (P.needs || []).forEach(function (n) { var t = task(n.task_id); if (t && isOpen(t) && inProj(t)) keys[t.project_id + '|' + n.m] = 1; });
      (P.purchases || []).forEach(function (p) { if (['requested', 'approved', 'part'].indexOf(p.status) >= 0 && inProj(p)) p.items.forEach(function (l) { keys[p.project_id + '|' + l.m] = 1; }); });
      var rows = Object.keys(keys).map(function (k) {
        var pr = k.split('|')[0], m = k.split('|')[1], have = balOf(pr, m), mm = mat(m) || {};
        var need = (P.needs || []).filter(function (n) { var t = task(n.task_id); return n.m === m && t && isOpen(t) && t.project_id === pr; }).reduce(function (a, n) { return a + Math.max(0, n.qty - n.used); }, 0);
        var coming = poQty(pr, m, ['approved', 'part']), asked = poQty(pr, m, ['requested']), short = q3(need - have - coming);
        var st = short > 0 ? ['no', '⛔ Short ' + short] : need > have ? ['', '🚚 Covered by orders'] : mm.min_qty && have < mm.min_qty ? ['', '⚠ Below minimum'] : ['ok', '✓ OK'];
        return { pr: pr, m: m, have: have, need: q3(need), coming: coming, asked: asked, st: st, short: short };
      }).sort(function (x, y) { return y.short - x.short || matName(x.m).localeCompare(matName(y.m)); });
      h += '<div class="card"><table class="tbl"><thead><tr><th>Material</th><th>Site</th><th>At site</th><th>Needed by open tasks</th><th>On order</th><th>Asked</th><th>Status</th></tr></thead><tbody>' + (rows.map(function (r) {
        var u = esc(matUnit(r.m));
        return '<tr><td><b>' + esc(matName(r.m)) + '</b></td><td>' + esc(pname(r.pr)) + '</td><td>' + q3(r.have) + ' ' + u + '</td><td>' + r.need + ' ' + u + '</td><td>' + q3(r.coming) + '</td><td>' + q3(r.asked) + '</td><td><span class="chip ' + r.st[0] + '">' + r.st[1] + '</span></td></tr>';
      }).join('') || '<tr><td colspan="7" class="empty">No stock, needs or orders yet. Start with the Material list, then record opening stock with ± Correction.</td></tr>') + '</tbody></table></div>';
    } else if (tab === 'purchases') {
      var ps = (P.purchases || []).filter(inProj).filter(function (p) { return M.all || ['requested', 'approved', 'part'].indexOf(p.status) >= 0; }).sort(function (x, y) { return (x.status === 'requested' ? 0 : 1) - (y.status === 'requested' ? 0 : 1) || (x.requested_at < y.requested_at ? 1 : -1); });
      h += '<div class="row" style="margin-bottom:8px"><label class="small row" style="gap:6px"><input type="checkbox" id="mtAll"' + (M.all ? ' checked' : '') + '> Show closed too</label></div>';
      h += ps.map(function (p) {
        var s0 = PO_ST[p.status] || ['', p.status, ''], t = p.task_id ? task(p.task_id) : null;
        var A = [];
        if (p.status === 'requested' && isTop()) A.push('<button type="button" class="btn sm green" data-po-ok="' + p.id + '">✓ Approve</button><button type="button" class="btn sm ghost-danger" data-po-no="' + p.id + '">Reject</button>');
        if (p.status === 'approved' || p.status === 'part') A.push('<button type="button" class="btn sm primary" data-po-recv="' + p.id + '">📥 Receive</button>');
        if (p.status === 'requested' && (p.requested_by === me().id || isTop())) A.push('<button type="button" class="btn sm" data-po-edit="' + p.id + '">✎ Edit</button>');
        if ((p.status === 'requested' && p.requested_by === me().id) || (canPlan() && (p.status === 'requested' || p.status === 'approved'))) A.push('<button type="button" class="btn sm ghost-danger" data-po-cancel="' + p.id + '">Cancel</button>');
        return '<div class="card card-pad po-card"><div class="row"><b>' + esc(p.code) + '</b><span class="chip ' + s0[2] + '">' + s0[0] + ' ' + s0[1] + '</span><span class="small muted">' + esc(pname(p.project_id)) + (t ? ' · ' + esc(t.code) : '') + (p.supplier ? ' · ' + esc(p.supplier) : '') + (p.need_by ? ' · needed by ' + esc(fmtD(p.need_by)) : '') + '</span><span class="spacer"></span>' + (money && p.total ? '<b>' + inr(p.total) + '</b>' : '') + '</div>' +
          '<table class="tbl mini" style="margin:8px 0"><thead><tr><th>Material</th><th>Ordered</th><th>Received</th>' + (money ? '<th>Rate</th>' : '') + '</tr></thead><tbody>' + p.items.map(function (l) { return '<tr><td>' + esc(matName(l.m)) + '</td><td>' + l.qty + ' ' + esc(matUnit(l.m)) + '</td><td>' + q3(l.recv || 0) + '</td>' + (money ? '<td>' + inr(l.rate) + '</td>' : '') + '</tr>'; }).join('') + '</tbody></table>' +
          '<div class="small muted">Asked by ' + esc(uname(p.requested_by)) + ', ' + esc(fmtDT(p.requested_at)) + (p.decided_at ? ' · ' + esc(s0[1].toLowerCase()) + ' by ' + esc(uname(p.decided_by)) + (p.decision_note ? ': ' + esc(p.decision_note) : '') : '') + (p.note ? ' · ' + esc(p.note) : '') + '</div>' + (A.length ? '<div class="row" style="margin-top:8px">' + A.join('') + '</div>' : '') + '</div>';
      }).join('') || '<div class="card empty">No open purchases.</div>';
    } else if (tab === 'moves') {
      var KN = { in: '📥 In', out: '📦 Used', 'return': '↩ Returned', adjust: '± Correction' };
      var mv = (P.stock || []).filter(inProj);
      h += '<div class="card"><table class="tbl"><thead><tr><th>Date</th><th>Type</th><th>Material</th><th>Qty</th><th>Site</th><th>Task / order</th><th>By</th><th>Note</th>' + (money ? '<th>Value</th>' : '') + '</tr></thead><tbody>' + (mv.map(function (x) {
        var t = x.task_id ? task(x.task_id) : null, po = x.purchase_id ? (P.purchases || []).filter(function (p) { return p.id === x.purchase_id; })[0] : null;
        return '<tr><td>' + esc(fmtD(x.date)) + '</td><td>' + (KN[x.kind] || x.kind) + '</td><td>' + esc(matName(x.m)) + '</td><td>' + x.qty + ' ' + esc(matUnit(x.m)) + '</td><td>' + esc(pname(x.project_id)) + '</td><td>' + (t ? '<a href="#" data-goto-t="' + t.id + '">' + esc(t.code) + '</a> ' : '') + (po ? esc(po.code) : '') + (x.ref ? ' · ' + esc(x.ref) : '') + '</td><td>' + esc(uname(x.by)) + '</td><td class="small">' + esc(x.note) + '</td>' + (money ? '<td>' + inr(Math.abs(x.qty * x.rate)) + '</td>' : '') + '</tr>';
      }).join('') || '<tr><td colspan="9" class="empty">No movements in the last 120 days.</td></tr>') + '</tbody></table></div>';
    } else {
      h += (sched ? '<div class="row" style="margin-bottom:8px"><button class="btn primary sm" id="mtNew">+ Material</button></div>' : '') + '<div class="card"><table class="tbl"><thead><tr><th>Material</th><th>Unit</th><th>Category</th><th>Min. stock</th>' + (money ? '<th>Rate</th>' : '') + '<th></th></tr></thead><tbody>' +
        ((P.materials || []).slice().sort(function (x, y) { return x.name.localeCompare(y.name); }).map(function (m) { return '<tr' + (m.active ? '' : ' class="muted"') + '><td><b>' + esc(m.name) + '</b>' + (m.active ? '' : ' (not in use)') + '</td><td>' + esc(m.unit) + '</td><td>' + esc(m.category) + '</td><td>' + (m.min_qty || '') + '</td>' + (money ? '<td>' + (m.rate ? inr(m.rate) : '') + '</td>' : '') + '<td>' + (sched ? '<button type="button" class="btn sm" data-mt-edit="' + m.id + '">✎</button>' : '') + '</td></tr>'; }).join('') || '<tr><td colspan="6" class="empty">No materials yet.</td></tr>') + '</tbody></table></div>';
    }
    v.innerHTML = h;
    var po = function (id) { return (P.purchases || []).filter(function (p) { return p.id === id; })[0]; };
    var dec = function (id, decision, label) { promptNote(label, 'Note (optional)', false, label).then(function (n) { if (n === null) return; api('decidePurchase', { id: id, decision: decision, note: n || '' }).then(function () { toast('Done'); render(); }).catch(function (e) { toast(e.message, true); }); }); };
    $$('[data-mt]', v).forEach(function (b) { b.onclick = function () { M.tab = b.getAttribute('data-mt'); viewMaterials(v); }; });
    $('#mtProj').onchange = function () { M.project = this.value; viewMaterials(v); };
    if ($('#mtAll')) $('#mtAll').onchange = function () { M.all = this.checked; viewMaterials(v); };
    $('#mtBuy').onclick = function () { purchaseForm(null, {}); };
    $('#mtRecv').onclick = function () { receiveForm(null); };
    $('#mtUse').onclick = useAnyForm;
    if ($('#mtAdj')) $('#mtAdj').onclick = adjustForm;
    if ($('#mtNew')) $('#mtNew').onclick = function () { materialForm(null); };
    $$('[data-mt-edit]', v).forEach(function (b) { b.onclick = function () { materialForm(mat(b.getAttribute('data-mt-edit'))); }; });
    $$('[data-po-ok]', v).forEach(function (b) { b.onclick = function () { dec(b.getAttribute('data-po-ok'), 'approve', 'Approve & place order'); }; });
    $$('[data-po-no]', v).forEach(function (b) { b.onclick = function () { dec(b.getAttribute('data-po-no'), 'reject', 'Reject request'); }; });
    $$('[data-po-cancel]', v).forEach(function (b) { b.onclick = function () { dec(b.getAttribute('data-po-cancel'), 'cancel', 'Cancel purchase'); }; });
    $$('[data-po-recv]', v).forEach(function (b) { b.onclick = function () { receiveForm(po(b.getAttribute('data-po-recv'))); }; });
    $$('[data-po-edit]', v).forEach(function (b) { b.onclick = function () { purchaseForm(po(b.getAttribute('data-po-edit'))); }; });
    $$('[data-goto-t]', v).forEach(function (a) { a.onclick = function (e) { e.preventDefault(); openTask(a.getAttribute('data-goto-t')); }; });
  }

  /* ---------- Task Insights page ---------- */
  function viewInsights(v) {
    var I = ui.ins, money = PD().canCost;
    v.innerHTML = '<div class="page-head"><div><h2>📊 Task Insights</h2><div class="sub">Who was occupied how many working days, what each task cost, how late it ran and why.</div></div></div><div class="card card-pad muted">Loading…</div>';
    getInsights().then(function (d) {
      if (location.hash.indexOf('#insights') !== 0) return;
      var rows = d.rows.slice(), sortK = I.sort || 'slip';
      rows.sort(function (x, y) { return sortK === 'cost' ? ((y.cost || {}).total || 0) - ((x.cost || {}).total || 0) : sortK === 'paused' ? y.paused - x.paused : y.slip - x.slip || y.late - x.late; });
      var closed = rows.filter(function (r) { return r.end; }), onTime = closed.filter(function (r) { return !r.late; }).length;
      var lost = { exc: 0, ours: 0 }, causes = {}, use = {};
      rows.forEach(function (r) {
        Object.keys(r.by_party).forEach(function (p) { lost[excusable(p) ? 'exc' : 'ours'] += r.by_party[p]; });
        Object.keys(r.causes).forEach(function (c) { causes[c] = (causes[c] || 0) + r.causes[c]; });
        r.use.forEach(function (u) { var k = u.kind + '|' + u.ref_id; use[k] = use[k] || { kind: u.kind, ref: u.ref_id, days: 0, cost: 0, tasks: 0 }; use[k].days += u.days; use[k].cost += u.cost || 0; use[k].tasks++; });
      });
      var tot = rows.reduce(function (a, r) { return a + ((r.cost || {}).total || 0); }, 0), avgSlip = rows.length ? Math.round(rows.reduce(function (a, r) { return a + r.slip; }, 0) / rows.length * 10) / 10 : 0;
      var kp = function (val, label, cls) { return '<div class="card kpi ' + (cls || '') + '" style="cursor:default"><div class="v">' + val + '</div><div class="l">' + label + '</div></div>'; };
      var h = '<div class="page-head"><div><h2>📊 Task Insights</h2><div class="sub">Who was occupied how many working days, what each task cost, how late it ran and why (last 13 months).</div></div><div class="spacer"></div>' +
        '<select id="insProj" style="width:auto">' + opts(S.projects.map(function (p) { return { v: p.id, l: p.name }; }), I.project || '', 'All sites') + '</select>' +
        '<select id="insSort" style="width:auto">' + opts([{ v: 'slip', l: 'Sort: most late' }, { v: 'paused', l: 'Sort: most paused' }].concat(money ? [{ v: 'cost', l: 'Sort: highest cost' }] : []), sortK) + '</select>' +
        '<button class="btn" id="insCsv">⬇ CSV</button>' + (canPlan() ? '<button class="btn" id="insRates">₹ Day rates</button>' : '') + '<button class="btn" id="insRe">↻</button></div>';
      h += '<div class="kpis k5">' + kp(rows.length, 'Tasks') + kp(closed.length ? Math.round(onTime / closed.length * 100) + '%' : '—', 'Finished on time', closed.length && onTime / closed.length < 0.7 ? 'red' : 'green') + kp(avgSlip + 'd', 'Avg slip vs first target', avgSlip > 2 ? 'amber' : '') +
        kp(lost.exc + 'd / ' + lost.ours + 'd', 'Days lost: client-side / our side', lost.ours > lost.exc ? 'red' : 'amber') + (money ? kp(inr(tot), 'Cost booked') : kp(Object.keys(use).length, 'People & machines used')) + '</div>';
      var ck = Object.keys(causes).sort(function (x, y) { return causes[y] - causes[x]; }), mx = ck.length ? causes[ck[0]] : 1;
      h += '<div class="cols"><div class="card"><div class="card-head"><h3>Why work was lost (working days)</h3></div><div class="card-pad">' + (ck.map(function (c) {
        var party = ((PD().causes || {})[c] || {}).party;
        return '<div class="bar-row"><span class="bl">' + esc(causeOf(c)) + '</span><span class="bt"><i class="' + (excusable(party) ? 'exc' : 'ours') + '" style="width:' + Math.max(4, causes[c] / mx * 100) + '%"></i></span><b>' + causes[c] + '</b></div>';
      }).join('') || '<div class="muted small">No pauses or delays recorded yet.</div>') + '<div class="small muted" style="margin-top:6px"><i class="lg exc"></i> client / utility / weather (target can be extended) · <i class="lg ours"></i> our side / supplier / sub-contractor</div></div></div>';
      var uk = Object.keys(use).sort(function (x, y) { return use[y].days - use[x].days; });
      h += '<div class="card"><div class="card-head"><h3>Who / what was occupied</h3></div><table class="tbl mini"><thead><tr><th>Name</th><th>Tasks</th><th>Working days</th>' + (money ? '<th>Cost</th>' : '') + '</tr></thead><tbody>' + (uk.map(function (k) {
        var u = use[k]; return '<tr><td>' + ALLOC_KIND[u.kind][0] + ' ' + esc(u.kind === 'supervisor' ? uname(u.ref) : resName(u.kind, u.ref)) + '</td><td>' + u.tasks + '</td><td>' + Math.round(u.days * 10) / 10 + '</td>' + (money ? '<td>' + (u.cost ? inr(u.cost) : '<span class="muted">no rate</span>') + '</td>' : '') + '</tr>';
      }).join('') || '<tr><td colspan="4" class="empty">Nothing yet.</td></tr>') + '</tbody></table></div></div>';
      h += '<div class="card" style="margin-top:16px"><div class="card-head"><h3>Tasks</h3></div><div class="tbl-wrap"><table class="tbl"><thead><tr><th>Task</th><th>Site</th><th>Status</th><th>Planned</th><th>Actual</th><th>Late</th><th>Slip</th><th>Paused</th><th>Main reason</th><th>📌</th>' + (money ? '<th>Cost</th>' : '') + '</tr></thead><tbody>' +
        (rows.map(function (r) {
          var mc = Object.keys(r.causes).sort(function (x, y) { return r.causes[y] - r.causes[x]; })[0];
          return '<tr data-ins="' + r.id + '" style="cursor:pointer"><td><span class="code">' + esc(r.code) + '</span> ' + esc(r.title) + '</td><td>' + esc(pname(r.project_id)) + '</td><td>' + statusBadge(r.status) + '</td><td>' + r.planned + 'd</td><td>' + r.actual + 'd</td><td' + (r.late ? ' style="color:var(--red);font-weight:700"' : '') + '>' + (r.late ? r.late + 'd' : '—') + '</td><td>' + (r.slip ? r.slip + 'd' : '—') + '</td><td>' + (r.paused ? r.paused + 'd' : '—') + '</td><td class="small">' + (mc ? esc(causeOf(mc)) : '') + '</td><td>' + (r.punch_all ? r.punch_open + '/' + r.punch_all : '') + '</td>' + (money ? '<td>' + inr(r.cost.total) + '</td>' : '') + '</tr>';
        }).join('') || '<tr><td colspan="11" class="empty">No tasks.</td></tr>') + '</tbody></table></div></div>';
      v.innerHTML = h;
      $('#insProj').onchange = function () { I.project = this.value; viewInsights(v); };
      $('#insSort').onchange = function () { I.sort = this.value; viewInsights(v); };
      $('#insRe').onclick = function () { I.at = 0; viewInsights(v); };
      if ($('#insRates')) $('#insRates').onclick = ratesForm;
      $$('[data-ins]', v).forEach(function (tr) { tr.onclick = function () { if (task(tr.getAttribute('data-ins'))) openTask(tr.getAttribute('data-ins')); else toast('This task is older than the app window'); }; });
      $('#insCsv').onclick = function () {
        csv('task-insights', [['Code', 'Task', 'Site', 'Status', 'Start', 'Target', 'First target', 'Planned days', 'Actual days', 'Late days', 'Slip days', 'Paused days', 'Client-side days', 'Our-side days', 'Main reason', 'Punch open', 'Punch total'].concat(money ? ['Supervision', 'Sub-contractor', 'Machines', 'Crews', 'Material', 'Total'] : [])].concat(rows.map(function (r) {
          var mc = Object.keys(r.causes).sort(function (x, y) { return r.causes[y] - r.causes[x]; })[0], ex = 0, ou = 0; Object.keys(r.by_party).forEach(function (p) { if (excusable(p)) ex += r.by_party[p]; else ou += r.by_party[p]; });
          return [r.code, r.title, pname(r.project_id), r.status, r.start, r.due, r.base_due, r.planned, r.actual, r.late, r.slip, r.paused, ex, ou, mc ? causeOf(mc) : '', r.punch_open, r.punch_all].concat(money ? [r.cost.supervisor, r.cost.sub, r.cost.machine, r.cost.crew, r.cost.material, r.cost.total] : []);
        })));
      };
    }).catch(function (e) { v.innerHTML = '<div class="card card-pad">' + esc(e.message) + '</div>'; });
  }
  function ratesForm() {
    var rate = function (k, r) { var x = (PD().rates || []).filter(function (y) { return y.kind === k && y.ref_id === r; })[0]; return x ? x.rate : ''; };
    var groups = Object.keys(ALLOC_KIND).map(function (k) { return { k: k, rows: resRows(k) }; });
    openModal({ title: '₹ Day rates', wide: true, body: '<div class="small muted" style="margin-bottom:8px">Cost per working day used for task costs (not the salary records). Machines / crews: per unit per day.</div>' + groups.map(function (g) {
      return '<div class="section-t">' + ALLOC_KIND[g.k][0] + ' ' + ALLOC_KIND[g.k][1] + '</div>' + (g.rows.map(function (r) { return '<div class="row rate-row"><span class="grow">' + esc(r.name) + '</span><input type="number" min="0" step="any" data-rk="' + g.k + '" data-rr="' + esc(r.id) + '" data-r0="' + rate(g.k, r.id) + '" value="' + rate(g.k, r.id) + '" placeholder="₹/day" style="width:130px"></div>'; }).join('') || '<div class="small muted">None</div>');
    }).join(''),
      onSubmit: function (d, m) {
        var ch = $$('[data-rk]', m.el).filter(function (i) { return i.value !== i.getAttribute('data-r0'); });
        return ch.reduce(function (p, i) { return p.then(function () { return api('saveRate', { kind: i.getAttribute('data-rk'), ref_id: i.getAttribute('data-rr'), rate: i.value || 0 }, true); }); }, Promise.resolve())
          .then(function () { ui.ins.at = 0; toast(ch.length ? 'Rates saved' : 'No change'); });
      } });
  }
  function resourceManager() {
    var list = (S.resources || []).slice().sort(function (x, y) { return x.kind < y.kind ? -1 : x.kind > y.kind ? 1 : x.name < y.name ? -1 : 1; });
    openModal({
      title: '⚙ Machines & manpower crews', foot: false, wide: true, noFocus: true,
      body: '<div class="small muted" style="margin-bottom:8px">Supervisors come from the team list and sub-contractors from Sub-contractors. Add machines (JCB, crane, tractor…) and manpower crews here with their daily capacity.</div>' +
        '<div class="tbl-wrap"><table class="tbl compact"><thead><tr><th>Type</th><th>Name</th><th class="num">Daily capacity</th><th>Status</th><th></th></tr></thead><tbody>' +
        (list.length ? list.map(function (r) { return '<tr><td>' + ALLOC_KIND[r.kind][0] + ' ' + esc(ALLOC_KIND[r.kind][2]) + '</td><td><b>' + esc(r.name) + '</b></td><td class="num">' + r.capacity + ' ' + esc(r.kind === 'crew' ? r.unit || 'men' : 'unit' + (r.capacity > 1 ? 's' : '')) + '</td><td>' + (r.active ? 'Active' : '<span class="muted">Inactive</span>') + '</td><td class="right"><button type="button" class="btn sm" data-redit="' + esc(r.id) + '">Edit</button></td></tr>'; }).join('') : '<tr><td colspan="5" class="empty">None yet.</td></tr>') +
        '</tbody></table></div><div class="row" style="margin-top:12px"><button type="button" class="btn primary" data-radd="machine">+ Add machine</button><button type="button" class="btn" data-radd="crew">+ Add manpower crew</button></div>',
      onOpen: function (m) {
        $$('[data-radd]', m.el).forEach(function (b) { b.onclick = function () { m.close(); resourceForm({ kind: b.getAttribute('data-radd'), capacity: b.getAttribute('data-radd') === 'crew' ? 8 : 1, active: true }); }; });
        $$('[data-redit]', m.el).forEach(function (b) { b.onclick = function () { m.close(); resourceForm((S.resources || []).filter(function (x) { return x.id === b.getAttribute('data-redit'); })[0]); }; });
      }
    });
  }
  function resourceForm(r) {
    var isNew = !r.id;
    openModal({
      title: (isNew ? 'Add ' : 'Edit ') + ALLOC_KIND[r.kind][2].toLowerCase(),
      body: '<input type="hidden" name="kind" value="' + esc(r.kind) + '"><label class="f"><span class="req">Name</span><input type="text" name="name" maxlength="80" value="' + esc(r.name || '') + '" placeholder="' + (r.kind === 'crew' ? 'e.g. Line gang A' : 'e.g. JCB 3DX (GJ-01-XX-1234)') + '"></label>' +
        '<div class="grid2"><label class="f"><span class="req">' + (r.kind === 'crew' ? 'Crew size (men available per day)' : 'Units available per day') + '</span><input type="number" name="capacity" min="1" max="999" value="' + esc(r.capacity || 1) + '"></label>' +
        (r.kind === 'crew' ? '<label class="f"><span>Unit</span><input type="text" name="unit" maxlength="20" value="' + esc(r.unit || 'men') + '"></label>' : '<span></span>') + '</div>' +
        (isNew ? '' : '<label class="chk"><input type="checkbox" name="active"' + (r.active ? ' checked' : '') + '> Active (untick when sold / not available)</label>'),
      onSubmit: function (d) { if (!isNew) d.id = r.id; else d.active = true; return api('saveResource', d).then(function () { toast('Saved'); }); }
    });
  }

  /* ================= Pay & incentives (Owner only, trial) ================= */
  var PAY_SCHEME = { increment: 'Salary + monthly increment / decrement', fixed_bonus: 'Fixed salary + performance bonus', profit_share: 'Partner profit share' };
  function inr(n) { return n === '' || n == null || isNaN(Number(n)) ? '—' : '₹' + Number(n).toLocaleString('en-IN', { maximumFractionDigits: 0 }); }
  function loadPay(v, force) {
    var P = ui.pay;
    if (P.loading || (!force && P.data && Date.now() - P.at < 300000)) return false;
    P.loading = true; P.err = '';
    api('payroll', {}, true).then(function (r) { P.data = r.pay; P.at = Date.now(); }).catch(function (e) { P.err = e.message; })
      .then(function () { P.loading = false; if (route() === 'pay') viewPay($('#view') || v); });
    return true;
  }
  function viewPay(v) {
    var P = ui.pay;
    if (!P.data) { loadPay(v); v.innerHTML = '<div class="page-head"><div><h2>₹ Pay &amp; Incentives</h2></div></div>' + (P.err ? '<div class="err">' + esc(P.err) + ' <button class="btn sm" id="payRetry">Retry</button></div>' : '<div class="card card-pad muted">Calculating from this month\'s scores…</div>'); if ($('#payRetry')) $('#payRetry').onclick = function () { P.err = ''; loadPay(v, true); viewPay(v); }; return; }
    loadPay(v);
    var D = P.data, planOf = function (uid) { return D.plans.filter(function (p) { return p.user_id === uid; })[0]; };
    var h = '<div class="page-head"><div><h2>₹ Pay &amp; Incentives <span class="b b-role">Trial</span></h2><div class="sub">Visible only to you (Owner). Pay follows each person\'s monthly overall score from Team ranking. This month is provisional until you lock it.</div></div><div class="spacer"></div><button class="btn" id="payRef">↻ Recalculate</button></div>';
    D.months.forEach(function (M, mi) {
      var anyLocked = M.rows.some(function (r) { return r.locked; });
      h += '<div class="card" style="margin-bottom:16px"><div class="card-head"><h3>' + esc(M.label) + (mi === 0 ? ' · so far' : '') + '</h3>' + (anyLocked ? '<span class="b b-co">🔒 Locked</span>' : '') + '<span class="spacer"></span><button class="btn sm' + (mi === 1 && !anyLocked ? ' gold' : '') + '" data-lock="' + esc(M.key) + '">🔒 ' + (anyLocked ? 'Re-lock' : 'Lock') + ' ' + esc(M.label) + '</button></div>' +
        '<div class="tbl-wrap"><table class="tbl pay-tbl"><thead><tr><th>Person</th><th>Plan</th><th class="num">Score</th><th>Result</th><th class="num">Salary</th><th class="num">Bonus</th><th class="num">Share</th><th class="num">Payable</th></tr></thead><tbody>' +
        (M.rows.length ? M.rows.map(function (r) {
          var sal = '', pay = '';
          if (r.scheme === 'increment') {
            var dl = r.prev !== '' && r.prev != null ? r.amount - r.prev : 0;
            sal = inr(r.amount) + (r.prev !== '' && r.prev != null ? '<div class="small ' + (dl > 0 ? 'pay-up' : dl < 0 ? 'pay-down' : 'muted') + '">' + (dl > 0 ? '▲ +' : dl < 0 ? '▼ ' : '= ') + inr(Math.abs(dl)).replace('₹', '₹') + ' vs ' + inr(r.prev) + '</div>' : '');
            pay = inr(Number(r.amount) + Number(r.bonus || 0));
          } else if (r.scheme === 'fixed_bonus') { sal = inr(r.amount); pay = inr(Number(r.amount) + Number(r.bonus || 0)); }
          else {
            var prof = r.profit || '';
            sal = '<span class="muted">partner</span>';
            pay = '<input type="number" min="0" step="1000" class="pay-profit" data-profit="' + esc(r.user_id) + '" data-share="' + esc(r.share) + '" value="' + esc(prof) + '" placeholder="Profit ₹" style="width:120px"><div class="small muted" data-shareamt="' + esc(r.user_id) + '">' + (prof ? inr(prof * r.share / 100) : 'enter profit') + '</div>';
          }
          return '<tr><td><b>' + esc(r.name) + '</b>' + (r.locked ? ' 🔒' : '') + '</td><td class="small">' + esc(PAY_SCHEME[r.scheme]) + '</td><td class="num"><b style="color:' + scoreColor(r.score) + '">' + (r.score == null ? '—' : r.score) + '</b><div class="small muted">' + r.done + ' done</div></td>' +
            '<td class="small" style="white-space:normal;min-width:180px">' + esc(r.band) + '</td><td class="num">' + sal + '</td><td class="num">' + (r.bonus ? inr(r.bonus) : '—') + '</td><td class="num">' + (r.scheme === 'profit_share' ? '<b>' + (Math.round(r.share * 10) / 10) + '%</b>' : '—') + '</td><td class="num"><b>' + pay + '</b></td></tr>';
        }).join('') : '<tr><td colspan="8" class="empty">No pay plans yet – add one below.</td></tr>') + '</tbody></table></div></div>';
    });
    h += '<div class="card" style="margin-bottom:16px"><div class="card-head"><h3>Pay plans</h3></div>' + staff().filter(function (u) { return u.role !== 'owner'; }).map(function (u) {
      var p = planOf(u.id), txt = !p ? '<span class="muted">No plan</span>' : p.scheme === 'increment' ? inr(p.base) + ' in ' + esc(p.base_month || '—') + ', step ' + inr(p.step || 500) + '/month' :
        p.scheme === 'fixed_bonus' ? inr(p.base) + ' fixed + bonus ' + inr(p.bonus_min || 500) + '–' + inr(p.bonus_max || 1000) : (p.share_min || 40) + '–' + (p.share_max || 50) + '% of profit';
      return '<div class="li"><div class="grow"><b>' + esc(u.name) + '</b><div class="small muted">' + (p ? esc(PAY_SCHEME[p.scheme]) + ' · ' : '') + txt + (p && p.note ? ' · ' + esc(p.note) : '') + '</div></div><button class="btn sm" data-pplan="' + esc(u.id) + '">' + (p ? 'Edit' : '+ Add plan') + '</button></div>';
    }).join('') + '</div>';
    h += '<div class="card card-pad small" style="margin-bottom:16px"><h3 style="margin:0 0 8px">Increment &amp; decrement matrix (trial)</h3><div class="tbl-wrap"><table class="tbl compact"><thead><tr><th>Monthly score</th><th>Salary + increment</th><th>Fixed + bonus</th><th>Partner share</th></tr></thead><tbody>' +
      '<tr><td><b>85 – 100</b> outstanding</td><td>+1 step &amp; one-time star bonus (= 1 step)</td><td>Full bonus (max)</td><td rowspan="1">Full share (max)</td></tr>' +
      '<tr><td><b>75 – 84</b> very good</td><td>+1 step</td><td>Mid bonus</td><td>80+: max · 70–79: 75% of range</td></tr>' +
      '<tr><td><b>60 – 74</b> good</td><td>+1 step</td><td>Base bonus (min)</td><td>60–69: middle of range</td></tr>' +
      '<tr><td><b>45 – 59</b> needs improvement</td><td>Increment on hold (same as last month)</td><td>No bonus</td><td>50–59: 25% of range</td></tr>' +
      '<tr><td><b>Below 45</b> insufficient</td><td>−1 step (floor: base − 3 steps)</td><td>No bonus</td><td>Below 50: minimum share</td></tr>' +
      '<tr><td>No score data yet</td><td>+1 step (default)</td><td>No bonus</td><td>Minimum share</td></tr></tbody></table></div>' +
      '<p class="muted" style="margin:8px 0 0">Bonus above the minimum needs at least 3 completed tasks in the month. Each month builds on the previous month\'s salary; a locked month is final and later months build on it. The score has 8 parts: attendance 10, timely delivery 25, difficulty handled 15, acceptance &amp; rating 15, daily reports 10, morning update 10, no overdue backlog 10, responsiveness 5.</p></div>';
    if (D.history.length) h += '<div class="card"><div class="card-head"><h3>Locked months</h3></div><div class="tbl-wrap"><table class="tbl compact"><thead><tr><th>Month</th><th>Person</th><th class="num">Score</th><th class="num">Salary</th><th class="num">Bonus</th><th class="num">Share</th><th class="num">Profit</th><th>Locked</th></tr></thead><tbody>' +
      D.history.map(function (x) { return '<tr><td>' + esc(x.month) + '</td><td>' + esc(uname(x.user_id)) + '</td><td class="num">' + esc(x.score === '' ? '—' : x.score) + '</td><td class="num">' + inr(x.amount) + '</td><td class="num">' + (Number(x.bonus) ? inr(x.bonus) : '—') + '</td><td class="num">' + (x.share !== '' ? esc(x.share) + '%' : '—') + '</td><td class="num">' + (x.profit !== '' ? inr(x.profit) : '—') + '</td><td class="small muted">' + esc(fmtD(x.locked_at)) + '</td></tr>'; }).join('') + '</tbody></table></div></div>';
    v.innerHTML = h;
    $('#payRef').onclick = function () { loadPay(v, true); toast('Recalculating…'); };
    $$('[data-profit]', v).forEach(function (inp) { inp.oninput = function () { var o = $$('[data-shareamt="' + inp.getAttribute('data-profit') + '"]', inp.closest('tr'))[0]; if (o) o.textContent = inp.value ? inr(inp.value * Number(inp.getAttribute('data-share')) / 100) : 'enter profit'; }; });
    $$('[data-lock]', v).forEach(function (b) {
      b.onclick = function () {
        var key = b.getAttribute('data-lock'), card = b.closest('.card'), profits = {};
        $$('[data-profit]', card).forEach(function (inp) { if (inp.value) profits[inp.getAttribute('data-profit')] = inp.value; });
        if (!confirm('Lock pay for ' + key + ' with the amounts shown? Later months will build on these figures. You can re-lock while it is this month or last month.')) return;
        api('lockPayroll', { month: key, profits: profits }).then(function () { toast('Pay locked for ' + key); loadPay(v, true); }).catch(function (e) { toast(e.message, true); });
      };
    });
    $$('[data-pplan]', v).forEach(function (b) { b.onclick = function () { payPlanForm(b.getAttribute('data-pplan'), planOf(b.getAttribute('data-pplan'))); }; });
  }
  function payPlanForm(uid, p) {
    p = p || { scheme: 'increment', step: 500, base_month: istToday().slice(0, 7), bonus_min: 500, bonus_max: 1000, share_min: 40, share_max: 50 };
    openModal({
      title: 'Pay plan – ' + esc(uname(uid)),
      body: '<label class="f"><span class="req">Scheme</span><select name="scheme">' + opts(Object.keys(PAY_SCHEME).map(function (k) { return { v: k, l: PAY_SCHEME[k] }; }), p.scheme) + '</select></label>' +
        '<div class="grid2" data-for="increment fixed_bonus"><label class="f"><span class="req">Salary (₹ per month)</span><input type="number" name="base" min="0" step="500" value="' + esc(p.base || '') + '"></label>' +
        '<label class="f" data-for="increment"><span>Salary applies from month</span><input type="month" name="base_month" value="' + esc(p.base_month || '') + '"></label></div>' +
        '<div class="grid2" data-for="increment"><label class="f"><span>Monthly increment step (₹)</span><input type="number" name="step" min="0" step="100" value="' + esc(p.step || 500) + '"></label><span></span></div>' +
        '<div class="grid2" data-for="fixed_bonus"><label class="f"><span>Bonus minimum (₹)</span><input type="number" name="bonus_min" min="0" step="100" value="' + esc(p.bonus_min || 500) + '"></label><label class="f"><span>Bonus maximum (₹)</span><input type="number" name="bonus_max" min="0" step="100" value="' + esc(p.bonus_max || 1000) + '"></label></div>' +
        '<div class="grid2" data-for="profit_share"><label class="f"><span>Share minimum (% of profit)</span><input type="number" name="share_min" min="0" max="100" step="0.5" value="' + esc(p.share_min || 40) + '"></label><label class="f"><span>Share maximum (% of profit)</span><input type="number" name="share_max" min="0" max="100" step="0.5" value="' + esc(p.share_max || 50) + '"></label></div>' +
        '<label class="f"><span>Note</span><input type="text" name="note" maxlength="200" value="' + esc(p.note || '') + '"></label>',
      onOpen: function (m) {
        var sync = function () { var sc = m.form.scheme.value; $$('[data-for]', m.el).forEach(function (el) { el.classList.toggle('hidden', el.getAttribute('data-for').split(' ').indexOf(sc) < 0); }); };
        m.form.scheme.onchange = sync; sync();
      },
      onSubmit: function (d) { d.user_id = uid; return api('savePayPlan', d).then(function () { toast('Pay plan saved'); ui.pay.at = 0; }); }
    });
  }

  /* ================= daily report: Emergency section ================= */
  function emgReportHtml(r) {
    var day = r.date || todayStr();
    var myEmg = S.tasks.filter(function (t) { return t.priority === 'Emergency' && isMineT(t, me().id) && (isOpen(t) || (t.completed_at && dateStr(ms(t.completed_at)) === day)); });
    return '<div class="emg-sec"><label class="f"><span>🚨 Emergency work</span><textarea name="emg_notes" rows="3" placeholder="Emergency attended: fault, cause, action taken, restored at… Leave blank if none.">' + esc(r.emg_notes || '') + '</textarea></label>' +
      (myEmg.length ? '<div class="small muted" style="margin:-4px 0 6px">Your emergencies – tap to add:</div><div class="chips" style="margin-bottom:6px">' + myEmg.map(function (t) {
        return '<button type="button" class="btn sm" data-emgins="' + esc(t.code + ' ' + t.title + (isOpen(t) ? ' (' + t.status + ', ' + t.progress + '%)' : ' (completed)') + ': ') + '">+ ' + esc(t.code) + ' ' + esc(t.title) + '</button>';
      }).join('') + '</div>' : '') + '</div>';
  }

  /* ================= passwords ================= */
  function forceChangePassword() {
    if (document.querySelector('.overlay.locked')) return;
    changePassword(true);
  }

  /* ================= sequence (open work only, drag to reorder) + full history ================= */
  function efficiency(t) {
    var allowed = ms(t.due_at) - ms(t.planned_start || t.assigned_at), actual = ms(t.completed_at) - ms(t.started_at || t.assigned_at);
    if (isNaN(allowed) || isNaN(actual) || allowed <= 0) return null;
    return Math.min(200, Math.round(allowed / Math.max(actual, 60000) * 100));
  }
  function viewSequence(v) {
    var mayMove = canPlan() || isPlanner(), sq = ui.seq;
    var projects = S.projects.filter(function (p) { return p.active || S.tasks.some(function (t) { return t.project_id === p.id; }); });
    if (!sq.project || !project(sq.project)) {
      var withTasks = projects.filter(function (p) { return S.tasks.some(function (t) { return t.project_id === p.id; }); });
      sq.project = (withTasks[withTasks.length - 1] || projects[0] || {}).id; sq.order = null;
    }
    var site = S.tasks.filter(function (t) { return t.project_id === sq.project; });
    var openT = site.filter(isOpen).sort(function (a, b) { return a.seq - b.seq; });
    var saved = openT.map(function (t) { return t.id; });
    if (!sq.order || sq.order.length !== saved.length || sq.order.some(function (id) { return saved.indexOf(id) < 0; })) sq.order = saved.slice();
    var changed = sq.order.join() !== saved.join(), pos = {}; sq.order.forEach(function (id, i) { pos[id] = i; });
    var pendSeq = (S.requests || []).filter(function (q) { return q.type === 'reorder' && q.status === 'pending' && q.project_id === sq.project; });
    sq.hist = sq.hist || {};
    var HX = sq.hist[sq.project];
    var closed = HX ? HX.tasks : site.filter(function (t) { return !isOpen(t); });
    var h = '<div class="page-head"><div><h2>Sequence Plan</h2><div class="sub">' + (sq.tab === 'history' ? 'Everything finished on this site since day 1, with who did it, how efficiently and how it was rated.' :
      'Upcoming &amp; pending work in order. ' + (mayMove ? 'Drag the <b>⠿</b> handle to move a task, then confirm.' : 'Planned by the Owner / Manager.')) + '</div></div><div class="spacer"></div>' +
      '<select id="sqp" style="width:auto;min-width:220px">' + opts(projects.map(function (p) { return { v: p.id, l: p.name }; }), sq.project) + '</select>' +
      (canPlan() ? '<button class="btn" id="sqWa">✆ Share plan</button>' : '') + (isVisitor() ? '' : '<button class="btn primary" id="sqNew">+ Add step</button>') + '</div>';
    h += '<div class="seg-tabs"><button class="' + (sq.tab !== 'history' ? 'on' : '') + '" data-tab="plan">Upcoming &amp; pending (' + openT.length + ')</button><button class="' + (sq.tab === 'history' ? 'on' : '') + '" data-tab="history">Full history (' + closed.length + ' done)</button></div>';
    if (sq.tab !== 'history') {
      if (pendSeq.length) h += '<div class="note-box">⏳ A sequence change for this site is waiting for approval. <a href="#approvals">View</a></div>';
      h += '<div class="card" style="margin-bottom:16px"><div class="card-head"><h3>' + esc(pname(sq.project)) + '</h3><span class="small muted">' + closed.length + ' finished · ' + openT.length + ' to go</span></div>';
      h += sq.order.length ? sq.order.map(function (id, i) {
        var t = task(id), dep = t.depends_on ? task(t.depends_on) : null, warn = '';
        if (dep && dep.project_id === t.project_id && pos[dep.id] != null && pos[dep.id] > i) warn = '⚠ placed before its dependency ' + dep.code;
        else if (dep && !isDone(dep) && t.status === 'In Progress') warn = '⚠ started before ' + dep.code + ' finished';
        return '<div class="seq-row' + (t.seq !== undefined && saved[i] !== id ? ' moved' : '') + '" data-id="' + esc(t.id) + '" data-task="' + esc(t.id) + '" style="cursor:pointer">' +
          '<div class="seq-lead">' + (mayMove ? '<span class="drag" title="Drag to move" aria-label="Drag to reorder">⠿</span>' : '') + '<div class="seq-no">' + (i + 1) + '</div></div><div class="c-code code">' + esc(t.code) + '</div>' +
          '<div style="min-width:0"><div class="tl-title">' + esc(t.title) + '</div><div class="tl-meta">' + (dep ? 'after ' + esc(dep.code) + ' · ' : '') + esc(t.category) + (t.subcontractor_id ? ' · ⚒ ' + esc(subname(t.subcontractor_id)) : '') + (t.priority !== 'Normal' ? ' · ' + esc(t.priority) : '') + '</div>' + (warn ? '<div class="seq-warn">' + esc(warn) + '</div>' : '') + '</div>' +
          '<div class="c-who small">' + esc(anames(t)) + '</div><div class="c-st">' + statusBadge(t.status) + '</div><div class="c-due small' + (isOverdue(t) ? '" style="color:var(--red)' : ' muted') + '">' + (t.due_at ? fmtD(t.due_at) : '—') + '</div></div>';
      }).join('') : '<div class="empty">Nothing upcoming or pending on this site. 🎉</div>';
      if (mayMove && changed) h += '<div class="savebar"><b>New order not saved</b><input type="text" id="sqReason" placeholder="Reason (optional)" value="' + esc(sq.reason) + '"><button class="btn" id="sqUndo">Discard</button><button class="btn gold" id="sqSave">' + (canPlan() ? '✔ Confirm new order' : 'Send for approval') + '</button></div>';
      h += '</div>';
    } else {
      var hist = closed.slice().sort(function (a, b) { return (ms(a.completed_at) || ms(a.updated_at)) - (ms(b.completed_at) || ms(b.updated_at)); });
      h += '<div class="card" style="margin-bottom:16px"><div class="card-head"><h3>Timeline – ' + esc(pname(sq.project)) + '</h3><span class="small muted">Efficiency = time allowed ÷ time taken (100 % = exactly on plan)</span></div><div class="tbl-wrap"><table class="tbl"><thead><tr><th>#</th><th>Task</th><th>Responsible</th><th>Completed by</th><th>Finished</th><th class="num">Taken</th><th class="num">Efficiency</th><th>Rating</th><th>Acceptance</th></tr></thead><tbody>' +
        (hist.length ? hist.map(function (t, i) {
          var ef = isDone(t) ? efficiency(t) : null, acc = t.status === 'Verified' ? (Number(t.reopens) ? '✔ verified (reopened ' + t.reopens + '×)' : '✔ verified') : t.status === 'Completed' ? '⏳ awaiting check' : '— cancelled';
          return '<tr data-task="' + esc(t.id) + '" style="cursor:pointer"><td>' + (i + 1) + '</td><td><b>' + esc(t.title) + '</b><div class="small muted code">' + esc(t.code) + (t.subcontractor_id ? ' · ⚒ ' + esc(subname(t.subcontractor_id)) : '') + '</div></td><td class="small">' + esc(anames(t)) + '</td><td>' + (t.completed_by ? esc(uname(t.completed_by)) : '—') + '</td>' +
            '<td class="nowrap small">' + (t.completed_at ? fmtDT(t.completed_at) : fmtDT(t.updated_at)) + '</td><td class="num">' + (isDone(t) ? dur(resolutionMs(t)) : '—') + '</td><td class="num"' + (ef != null ? ' style="color:' + (ef >= 100 ? 'var(--green)' : 'var(--red)') + ';font-weight:700"' : '') + '>' + (ef == null ? '—' : ef + '%') + '</td>' +
            '<td>' + (Number(t.rating) ? starsHtml(t.rating) : '<span class="muted">—</span>') + '</td><td class="small">' + acc + '</td></tr>';
        }).join('') : '<tr><td colspan="9" class="empty">Nothing finished on this site yet.</td></tr>') + '</tbody></table></div></div>';
      var revs = (HX ? HX.revisions : S.seqRevisions).filter(function (r) { return r.project_id === sq.project; }).sort(function (a, b) { return a.at < b.at ? 1 : -1; });
      h += '<div class="card"><div class="card-head"><h3>Sequence change log</h3></div><div class="tbl-wrap"><table class="tbl"><thead><tr><th>Rev</th><th>Date</th><th>By</th><th>Reason</th><th>Old order → New order</th></tr></thead><tbody>' +
        (revs.length ? revs.map(function (r) { return '<tr><td><b>R' + esc(r.rev_no) + '</b></td><td class="nowrap">' + fmtDT(r.at) + '</td><td>' + esc(uname(r.user_id)) + (r.approved_by ? '<div class="small muted">approved by ' + esc(uname(r.approved_by)) + '</div>' : '') + '</td><td>' + esc(r.reason || '—') + '</td><td class="small"><div class="muted">' + esc(r.old_value) + '</div><div>→ ' + esc(r.new_value) + '</div></td></tr>'; }).join('')
          : '<tr><td colspan="5" class="empty">No changes yet – original sequence.</td></tr>') + '</tbody></table></div></div>';
    }
    v.innerHTML = h;
    $('#sqp').onchange = function () { sq.project = this.value; sq.order = null; sq.reason = ''; viewSequence(v); };
    $$('[data-tab]', v).forEach(function (b) { b.onclick = function () { sq.tab = b.getAttribute('data-tab'); if (sq.tab === 'history') delete sq.hist[sq.project]; viewSequence(v); }; });
    if (sq.tab === 'history' && !HX) { var hpid = sq.project; api('siteHistory', { project_id: hpid }, true).then(function (r) { sq.hist[hpid] = r.history; if (route() === 'sequence' && sq.project === hpid) viewSequence(v); }).catch(function (e) { toast(e.message, true); }); }
    if ($('#sqNew')) $('#sqNew').onclick = function () { taskForm(null, { project_id: sq.project }); };
    if ($('#sqWa')) $('#sqWa').onclick = function () { openShare({ title: '✆ Share work plan · ' + pname(sq.project), text: planMsg(sq.project) }); };
    $$('.drag', v).forEach(function (hd) {
      hd.onclick = function (e) { e.stopPropagation(); };
      hd.onpointerdown = function (e) {
        if (e.button) return; e.preventDefault(); e.stopPropagation();
        var row = hd.closest('.seq-row'), rows = $$('.seq-row', v), id = row.getAttribute('data-id'), y0 = e.clientY;
        row.classList.add('dragging'); try { hd.setPointerCapture(e.pointerId); } catch (x) { }
        hd.onpointermove = function (ev) { row.style.transform = 'translateY(' + (ev.clientY - y0) + 'px)'; };
        hd.onpointerup = hd.onpointercancel = function () {
          hd.onpointermove = hd.onpointerup = hd.onpointercancel = null;
          var r = row.getBoundingClientRect(), cy = r.top + r.height / 2, idx = 0;
          row.classList.remove('dragging'); row.style.transform = '';
          rows.forEach(function (x) { if (x !== row) { var b = x.getBoundingClientRect(); if (b.top + b.height / 2 < cy) idx++; } });
          var rs = $('#sqReason'); if (rs) sq.reason = rs.value;
          var cur = sq.order.indexOf(id); sq.order.splice(cur, 1); sq.order.splice(idx, 0, id);
          viewSequence(v);
        };
      };
    });
    if ($('#sqUndo')) $('#sqUndo').onclick = function () { sq.order = null; sq.reason = ''; viewSequence(v); };
    if ($('#sqSave')) $('#sqSave').onclick = function () {
      api('reorder', { project_id: sq.project, order: sq.order, reason: $('#sqReason').value.trim() }).then(function (r) { sq.order = null; sq.reason = ''; requestToast(r, 'Sequence change'); render(); }).catch(function (e) { toast(e.message, true); });
    };
    bindCommon(v);
  }

  /* ================= training (in the portal) ================= */
  var TRAIN_ROLES = {
    owner: ['Owner (Avadh)', ['Dashboard: clear “Needs your decision” – approvals and waiting visitors.', 'Watch Emergency, overdue and the team ranking.', 'Tick readings as recorded (Readings tab, only you see it).', 'Attendance: mark leave / holiday. 5 pm: read the summary; print reports from Print Summary.', 'Your own tasks and details are visible only to you.']],
    manager: ['Manager / Project Manager', ['Approvals: decide sub-contractor work and officers’ change requests.', 'Dashboard → “Officers need your attention”: re-assign declined tasks.', 'Verify completed tasks and give 1–5 stars.', 'Send the plan or the daily team report on WhatsApp in one click.', 'Review readings, daily reports, sequence and sub-contractor compliance.']],
    planner: ['Planner (Sahil)', ['Confirm your tasks first thing.', 'Propose new tasks / edits / sequence changes (they go for approval).', 'Keep daily reports and readings up to date.', 'Check sub-contractor progress and the sequence.']],
    monitor: ['Special Visitor & Monitor (read-only)', ['Dashboard: open work, emergencies, overdue and the team ranking.', 'Tasks: filter by site, officer or status; tap a task for its full history.', 'Sequence Plan: upcoming order of work and the full history of each site.', 'Readings, Daily Reports, Attendance and Performance show the whole team.', 'This login cannot add, edit, approve or delete anything.']],
    executor: ['Execution (Montu)', ['Confirm each task: ✓ Confirm, ✎ Need a change, or ✗ Decline.', 'Start work, post updates with %, complete with a note.', 'Add readings with photos. Raise an emergency at once if needed.', 'Submit the daily report before leaving site.']]
  };
  var TRAIN_PROCS = [
    ['Log in & attendance', 'Use your e-mail and password. The first login of the day marks you present; no login on a Mon–Sat = Unattended. New or reset passwords must be changed at first login (8+ characters, letters and numbers).'],
    ['Create a task', 'Dashboard → + New Task → title, site, tick the responsible officers (one or more), sub-contractor, priority (deadline fills in: Low 1 month · Normal 10 days · High 3 days · Emergency tomorrow), difficulty (1–5), description → Create. Owner/Manager: send on WhatsApp straight away.'],
    ['Confirm / change / decline', 'Open the task → under “Responsible officers & confirmation”: ✓ Confirm, ✎ Need a change (propose new dates; approver decides) or ✗ Decline. Reasons are optional. Once confirmed the buttons collapse; use “Change my response” if needed.'],
    ['Execute & complete', 'Start work → post updates (what was done, %) → Mark complete (note optional). Owner/Manager verify and give stars; a reopened task lowers the acceptance score.'],
    ['Emergency', 'Dashboard → ⚠ Raise Emergency → officers + details. Everyone responsible and the management get an urgent alert; confirm at once and post updates.'],
    ['Approvals', 'Planner changes → Owner. Sub-contractors, execution requests and officers’ date-change requests → Manager (Owner can decide anything). Approve or reject (reason optional); the requester is notified.'],
    ['Sequence plan', 'Shows only upcoming & pending work. Drag ⠿ to move a task, then “Confirm new order” (reason optional). Finished work moves into Full history with who completed it, efficiency and stars.'],
    ['Readings & photos', 'Readings → + Add reading: site, sub-contractor, work, location A → B, reading from/to (quantity is calculated), details, up to 6 photos. Only Avadh sees the “recorded” tick.'],
    ['WhatsApp', 'Owner/Manager: ✆ buttons on tasks, emergencies, plans, people, sub-contractors and readings; the WhatsApp tab and Dashboard “📊 Team report” send the auto-generated daily report. Group: text is copied, then paste.'],
    ['Notifications & 5 pm summary', 'In-app Notifications and e-mails within ~1 minute; a daily summary around 5 pm India time with pending, upcoming, your score and (for management) who has not logged in.'],
    ['Daily report', 'Daily Reports → Submit: work done, manpower, material, hindrances, next-day plan. One per site per day; it counts in your score.'],
    ['Score & ranking', 'Dashboard ranking is out of 100: Attendance 15 · Timely delivery 25 · Difficulty handled 20 · Acceptance & rating 15 · Daily reports 10 · No overdue backlog 10 · Responsiveness 5. The best score is the month’s Star Performer.'],
    ['Visitors', 'Visitor logs in, enters name, waits; Avadh approves under Visitor Access. View-only; ends when the tab closes.']
  ];
  var TRAIN_PM = [
    ['Daily rhythm (15 min)', ['Morning: Dashboard → decisions, emergencies, overdue, unconfirmed tasks.', 'Midday: call each site lead; check photos/readings logged.', '5 pm: read the summary e-mail; re-plan tomorrow; send the Team report.']],
    ['Weekly planning meeting', ['Review the Sequence: what finished (history), what is at risk (overdue, declined, change requests).', 'Build a 2-week look-ahead: every activity gets an owner, sub-contractor, start, target, difficulty.', 'Agree material and manpower needs against each upcoming task.']],
    ['Control items to use now', ['RAG per site: Green = on plan; Amber = overdue or change request open; Red = emergency or sequence blocked.', 'Efficiency & acceptance in Sequence history: re-allot work that repeatedly overruns or gets reopened.', 'Readings: measure progress by quantity (m, nos), not by opinion; compare to plan weekly.', 'Sub-contractor compliance: review monthly; stop assigning to firms below 60 %.']],
    ['Recommended next additions', ['Material requisition & delivery tracker (request → approval → delivery → received).', 'Risk & issue log with owner and due date (feeds the RAG).', 'Quality checklist / hold-points with photo evidence before “Complete”.', 'Safety: toolbox-talk register, incident log, permit-to-work.', 'Billing milestones linked to verified readings; variation / change register.', 'Handover punch-list and lessons-learned at site close.']]
  ];
  function viewTraining(v) {
    var mine = TRAIN_ROLES[role()] || TRAIN_ROLES.executor;
    var h = '<div class="page-head"><div><h2>Training &amp; Quick Guides</h2><div class="sub">Fast-forward guides for every role. Open a card for the steps.</div></div><div class="spacer"></div><a class="btn gold" href="training.pdf" target="_blank" rel="noopener">⇩ Full guide (PDF)</a></div>';
    h += '<div class="card card-pad" style="margin-bottom:16px;border-color:#f0d9a6;background:var(--gold-soft)"><h3 style="margin-bottom:6px">⚡ Your day at a glance – ' + esc(mine[0]) + '</h3><ol style="margin:0 0 0 18px">' + mine[1].map(function (x) { return '<li>' + esc(x) + '</li>'; }).join('') + '</ol></div>';
    h += '<div class="card" style="margin-bottom:16px"><div class="card-head"><h3>Processes – step by step</h3></div>' + TRAIN_PROCS.map(function (p, i) { return '<details class="tr-card"' + (i === 0 ? ' open' : '') + '><summary>' + esc(p[0]) + '</summary><div>' + esc(p[1]) + '</div></details>'; }).join('') + '</div>';
    if (canPlan()) h += '<div class="card" style="margin-bottom:16px"><div class="card-head"><h3>🧭 Project Manager playbook</h3></div>' + TRAIN_PM.map(function (p) { return '<details class="tr-card"><summary>' + esc(p[0]) + '</summary><ul>' + p[1].map(function (x) { return '<li>' + esc(x) + '</li>'; }).join('') + '</ul></details>'; }).join('') + '</div>';
    h += '<div class="card card-pad small muted"><b style="color:var(--ink)">Roles in one line</b><br>Owner: everything + approvals · Manager / Project Manager: plans, executes, approves officers & sub-contractors · Planner: proposes, needs approval · Execution: own tasks, readings, reports · Visitor: view-only, approved per login · Special Visitor &amp; Monitor: read-only view of the whole team.</div>';
    v.innerHTML = h;
  }

  /* ================= live completion forecast ================= */
  function plannedDurMs(t) {
    if (isChained(t)) return (Number(t.dur_h) || 0) * 36e5;
    var st = ms(t.planned_start || t.assigned_at || t.created_at), du = ms(t.due_at);
    if (!isNaN(st) && !isNaN(du) && du > st) return du - st;
    return (DEADLINE_DAYS[t.priority] || 10) * 864e5;
  }
  /** Projected start / finish of every task, following the "depends on" chains (all times in ms). */
  function forecastAll() {
    var n = now(), memo = {}, busyIds = {};
    function fin(t) {
      if (memo[t.id]) return memo[t.id];
      if (busyIds[t.id]) return { start: n, end: n };   // safety against a loop
      busyIds[t.id] = 1;
      var r;
      if (!isOpen(t)) {
        var e0 = ms(t.completed_at || t.updated_at); r = { start: clockStart(t), end: isNaN(e0) ? n : e0, done: true };
      } else {
        var pred = t.depends_on ? task(t.depends_on) : null, pe = pred && pred.status !== 'Cancelled' ? fin(pred) : null, d0 = plannedDurMs(t);
        var start, end;
        if (isWaiting(t)) { start = Math.max(pe ? pe.end : n, n); end = start + d0; }
        else {
          start = isChained(t) ? ms(t.planned_start) : ms(t.planned_start || t.assigned_at || t.created_at);
          if (isNaN(start)) start = n;
          end = t.due_at ? ms(t.due_at) : start + d0;
          if (pe && !pe.done && pe.end > start && t.status === 'Not Started') { end = pe.end + (end - start); start = pe.end; }
        }
        r = { start: start, end: Math.max(end, n), late: end < n, pred: pe ? pred.id : '' };
      }
      memo[t.id] = r; return r;
    }
    S.tasks.forEach(function (t) { if (t.status !== 'Cancelled') fin(t); });
    return memo;
  }
  function viewEta(v) {
    var n = now(), F = forecastAll(), sel = ui.eta || (ui.eta = { project: '' });
    var all = S.tasks.filter(function (t) { return t.status !== 'Cancelled' && (!sel.project || t.project_id === sel.project); });
    var open = all.filter(isOpen), done = all.filter(isDone);
    var waiting = open.filter(isWaiting), running = open.filter(function (t) { return !isWaiting(t); }), late = open.filter(function (t) { return F[t.id] && F[t.id].late; });
    var finish = open.reduce(function (m0, t) { return Math.max(m0, F[t.id].end); }, n);
    var plannedFinish = open.reduce(function (m0, t) { return t.due_at ? Math.max(m0, ms(t.due_at)) : m0; }, 0);
    var spent = done.reduce(function (s0, t) { var f0 = F[t.id]; return s0 + Math.max(0, f0.end - f0.start); }, 0);
    var plannedDone = done.reduce(function (s0, t) { return s0 + plannedDurMs(t); }, 0);
    var h = '<div class="page-head"><div><h2>⏱ Live Completion</h2><div class="sub">How much time we actually need to finish all open work – projected live from targets, the "starts after" chains and what is already late. Updates on its own.</div></div><div class="spacer"></div>' +
      '<select id="etaP" style="width:auto">' + opts(S.projects.map(function (p) { return { v: p.id, l: p.name }; }), sel.project, 'All sites') + '</select></div>';
    h += '<div class="eta-hero card"><div><div class="small muted">All open activity completes in</div><div class="eta-big">' + (open.length ? '<span data-eta="' + finish + '">' + clockFmt(finish - n) + '</span>' : '✔ Nothing open') + '</div>' +
      (open.length ? '<div class="small">Projected finish <b>' + fmtDT(new Date(finish).toISOString()) + '</b>' + (plannedFinish ? ' · plan said ' + fmtDT(new Date(plannedFinish).toISOString()) + (finish > plannedFinish + 6e4 ? ' · <span style="color:var(--red)">slipping ' + dur(finish - plannedFinish) + '</span>' : ' · <span style="color:var(--green)">on plan</span>') : '') + '</div>' : '') + '</div>' +
      '<div class="eta-kpis"><div><b>' + running.length + '</b><span>running</span></div><div><b>' + waiting.length + '</b><span>⏳ waiting for previous</span></div><div><b style="color:' + (late.length ? 'var(--red)' : 'inherit') + '">' + late.length + '</b><span>past target</span></div><div><b>' + done.length + '</b><span>completed</span></div>' +
      '<div><b>' + dur(spent) + '</b><span>actual time on completed work</span></div><div><b>' + (plannedDone && spent >= 30 * 60000 ? Math.min(999, Math.round(plannedDone / spent * 100)) + '%' : '—') + '</b><span>speed vs plan</span></div></div></div>';
    // per-site summary
    var sites = S.projects.filter(function (p) { return (!sel.project || p.id === sel.project) && all.some(function (t) { return t.project_id === p.id; }); });
    h += '<div class="card" style="margin-bottom:16px"><div class="card-head"><h3>By site</h3><span class="small muted">countdown to the last open task on each site</span></div><div class="tbl-wrap"><table class="tbl"><thead><tr><th>Site</th><th>Progress</th><th class="num">Open</th><th class="num">Waiting</th><th class="num">Late</th><th>Time still needed</th><th>Projected finish</th><th>Critical chain</th></tr></thead><tbody>' +
      sites.map(function (p) {
        var ts = all.filter(function (t) { return t.project_id === p.id; }), op = ts.filter(isOpen), dn = ts.filter(isDone).length;
        var fe = op.reduce(function (m0, t) { return F[t.id].end > m0.e ? { e: F[t.id].end, t: t } : m0; }, { e: n, t: null });
        var chain = []; var c = fe.t; while (c && chain.length < 8) { chain.unshift(c); c = c.depends_on ? task(c.depends_on) : null; if (c && !isOpen(c)) c = null; }
        var pc = ts.length ? Math.round(dn / ts.length * 100) : 0;
        return '<tr><td><b>' + esc(p.name) + '</b></td><td style="min-width:120px"><div class="score"><div class="bar"><i style="width:' + pc + '%;background:var(--green)"></i></div><b>' + pc + '%</b></div></td>' +
          '<td class="num">' + op.length + '</td><td class="num">' + op.filter(isWaiting).length + '</td><td class="num"' + (op.some(function (t) { return F[t.id].late; }) ? ' style="color:var(--red);font-weight:700"' : '') + '>' + op.filter(function (t) { return F[t.id].late; }).length + '</td>' +
          '<td class="nowrap">' + (op.length ? '<b data-eta="' + fe.e + '">' + clockFmt(fe.e - n) + '</b>' : '<span class="b b-co">Done</span>') + '</td><td class="nowrap small">' + (op.length ? fmtDT(new Date(fe.e).toISOString()) : '—') + '</td>' +
          '<td class="small">' + chain.map(function (x) { return '<a href="#" data-goto="' + esc(x.id) + '" class="code">' + esc(x.code) + '</a>'; }).join(' → ') + '</td></tr>';
      }).join('') + (sites.length ? '' : '<tr><td colspan="8" class="empty">No tasks yet.</td></tr>') + '</tbody></table></div></div>';
    // timeline of open work
    var rows = open.slice().sort(function (x, y) { return F[x.id].start - F[y.id].start || F[x.id].end - F[y.id].end; }).slice(0, 80);
    var span = Math.max(finish - n, 36e5);
    h += '<div class="card"><div class="card-head"><h3>Open work timeline</h3><span class="small muted">now → projected finish · bars move as work finishes</span></div>' +
      (rows.length ? rows.map(function (t) {
        var f0 = F[t.id], l = Math.max(0, (Math.max(f0.start, n) - n) / span * 100), w = Math.max(1.5, (f0.end - Math.max(f0.start, n)) / span * 100);
        if (l + w > 100) w = 100 - l;
        var cls = f0.late ? 'late' : isWaiting(t) ? 'wait' : t.status === 'In Progress' ? 'run' : 'plan';
        return '<div class="gt-row" data-task="' + esc(t.id) + '"><div class="gt-lab"><span class="code">' + esc(t.code) + '</span> ' + esc(t.title) + '<div class="small muted">' + esc(anames(t)) + ' · ' + esc(pname(t.project_id)) + '</div></div>' +
          '<div class="gt-bar"><i class="' + cls + '" style="left:' + l.toFixed(2) + '%;width:' + w.toFixed(2) + '%"></i></div><div class="gt-clk">' + clockHtml(t) + '</div></div>';
      }).join('') : '<div class="empty">No open work. 🎉</div>') +
      '<div class="card-pad small muted row" style="gap:14px"><span><i class="key" style="background:var(--blue)"></i> running</span><span><i class="key" style="background:#98a2b3"></i> planned</span><span><i class="key" style="background:#e0a33a"></i> waiting for previous task</span><span><i class="key" style="background:var(--red)"></i> past target (finish unknown)</span></div></div>';
    h += '<div class="card card-pad small muted" style="margin-top:16px"><b style="color:var(--ink)">How it is calculated</b><br>Each open task ends at its target. A task that "starts after" another begins when that one is projected to finish and then takes its allowed time. A task already past its target is counted as finishing now and shown in red. "Speed vs plan" = planned time ÷ actual time for completed work (over 100% = faster than planned).</div>';
    v.innerHTML = h;
    $('#etaP').onchange = function () { ui.eta.project = this.value; viewEta(v); };
    $$('[data-goto]', v).forEach(function (x) { x.onclick = function (e) { e.preventDefault(); openTask(x.getAttribute('data-goto')); }; });
    $$('.gt-row', v).forEach(function (r) { r.onclick = function () { openTask(r.getAttribute('data-task')); }; });
    tickClocks();
  }

  /* ================= boot & polling ================= */
  function typing() { return document.activeElement && /INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName); }
  var staleView = false;
  function safeRender() {   // never redraw under someone who is typing or has a form open; catch up as soon as they finish
    if (!S) return;
    if (!modals.length && !typing() && !rpDrag && route() !== 'summary') { staleView = false; render(); } else { staleView = true; updateTitle(); }
  }
  function catchUp() { if (staleView) setTimeout(function () { if (staleView && !modals.length && !typing() && !rpDrag) safeRender(); }, 250); }
  document.addEventListener('focusout', catchUp);
  function quietRefresh() {
    if (!S || document.hidden) return Promise.resolve();
    return api('state', {}, true).then(function () { lastSync = Date.now(); safeRender(); }).catch(function () { });
  }
  function nativeAlert(n) {
    if (!window.Notification || Notification.permission !== 'granted') return;
    var o = { body: n.body || '', icon: 'logo.png', badge: 'favicon.png', tag: n.id, renotify: true, vibrate: [200, 100, 200], requireInteraction: !!n.urgent, data: { url: location.pathname + (n.task_id ? '#tasks' : '#notifications') } };
    var plain = function () { try { new Notification(n.title, o); } catch (e) { } };
    try { if (swReg && swReg.showNotification) swReg.showNotification(n.title, o).catch(plain); else plain(); } catch (e) { plain(); }
  }
  var audioCtx = null;
  document.addEventListener('pointerdown', function () { try { if (!audioCtx && (window.AudioContext || window.webkitAudioContext)) audioCtx = new (window.AudioContext || window.webkitAudioContext)(); if (audioCtx && audioCtx.state === 'suspended') audioCtx.resume(); } catch (e) { } }, { passive: true });
  function bell() {   // short two-tone chime for new alerts while the app is open
    try {
      if (!audioCtx) return;
      [880, 1320].forEach(function (f0, i) {
        var o = audioCtx.createOscillator(), g = audioCtx.createGain(), t0 = audioCtx.currentTime + i * 0.18;
        o.frequency.value = f0; o.type = 'sine'; g.gain.setValueAtTime(0.0001, t0); g.gain.exponentialRampToValueAtTime(0.25, t0 + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.35);
        o.connect(g); g.connect(audioCtx.destination); o.start(t0); o.stop(t0 + 0.4);
      });
      if (navigator.vibrate) navigator.vibrate([150, 80, 150]);
    } catch (e) { }
  }
  var swReg = null;
  document.addEventListener('keydown', function (e) { var el = e.target; if ((e.key === 'Enter' || e.key === ' ') && el && el.getAttribute && el.getAttribute('role') === 'button' && el.tagName !== 'BUTTON' && !el.hasAttribute('data-bar')) { e.preventDefault(); el.click(); } });
  // Unexpected errors are sent (quietly, at most 5 per visit) to the Owner's Admin page so problems on phones are not missed.
  var APP_VER = (((document.querySelector('script[src*="app.js"]') || {}).src || '').match(/[?&]v=([^&]+)/) || [])[1] || '';
  var errSent = 0, errSeen = {};
  function reportError(msg, where) {
    msg = String(msg || '').slice(0, 300); if (!msg || !token || errSeen[msg] || errSent >= 5 || /Script error|ResizeObserver/.test(msg)) return;
    errSeen[msg] = 1; errSent++;
    try { api('clientError', { msg: msg, where: String(where || '').slice(0, 300), page: (location.hash || '#').slice(0, 40), agent: navigator.userAgent.slice(0, 160), ver: APP_VER }, true).catch(function () { }); } catch (e) { }
  }
  window.addEventListener('error', function (e) { reportError(e.message, (e.filename || '').split('/').pop().split('?')[0] + ':' + e.lineno + ':' + e.colno); });
  window.addEventListener('unhandledrejection', function (e) { var r = e.reason; if (r && (r.silent || /SESSION_EXPIRED|offline|reach the server|too long/i.test(r.message || ''))) return; reportError(r && r.message ? r.message : r, r && r.stack ? String(r.stack).split(String.fromCharCode(10))[1] : ''); });
  // CSP-safe page actions (no inline handlers)
  document.addEventListener('click', function (e) { var b = e.target.closest && e.target.closest('[data-act]'); if (!b) return; if (b.getAttribute('data-act') === 'print') window.print(); else if (b.getAttribute('data-act') === 'reload') location.reload(); else if (b.getAttribute('data-act') === 'purchases') { ui.mat.tab = 'purchases'; if (location.hash === '#materials') render(); else location.hash = '#materials'; } });
  if ('serviceWorker' in navigator && !DEMO && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').then(function (r) { swReg = r; }).catch(function () { });
  else if ('serviceWorker' in navigator && DEMO) navigator.serviceWorker.register('sw.js').then(function (r) { swReg = r; }).catch(function () { });
  function alertsSupported() { return !!window.Notification; }
  function isIOS() { return /iPhone|iPad|iPod/.test(navigator.userAgent) && !window.MSStream; }
  function askAlerts() {   // must run inside a tap / click (the browser shows its own Allow / Block question)
    try { if (alertsSupported() && Notification.permission === 'default') return Notification.requestPermission().then(function (p) { if (p === 'granted') toast('🔔 Alerts are on for this device'); return p; }); } catch (e) { }
    return Promise.resolve(alertsSupported() ? Notification.permission : 'unsupported');
  }
  function alertsBanner() {
    if (!S || isVisitor() || lsGet('rip_alerts_hide') === '1') return '';
    if (alertsSupported() && Notification.permission === 'default') return '<div class="demo-banner no-print alerts-ban">🔔 <b>Get a ping for every new task and approval on this device.</b> <button class="btn sm primary" data-alerts>Turn on alerts</button> <button class="btn sm" data-alerts-hide>Later</button></div>';
    if (!alertsSupported() && isIOS() && !navigator.standalone) return '<div class="demo-banner no-print alerts-ban">🔔 <b>iPhone alerts:</b> tap Share → <b>Add to Home Screen</b>, open the app from there and turn on alerts. <button class="btn sm" data-alerts-hide>OK</button></div>';
    return '';
  }
  window.addEventListener('hashchange', function () { if (S) { closeAllModals(); render(); } });
  var checking = false, lastSync = 0, lastHiddenCheck = 0;
  function checkForChanges(force) {
    if (!S || checking) return;
    if (busy && !force) return;
    if (document.hidden && !force) {   // in the background: check about once a minute so alerts still arrive
      if (Date.now() - lastHiddenCheck < 55000) return;
      lastHiddenCheck = Date.now();
    }
    checking = true;
    api('counts', {}, true).then(function (r) {
      lastSync = Date.now(); var ago = $('#liveAgo'); if (ago) ago.setAttribute('data-ago', lastSync);
      var c = r.counts, known = { visitors: canPlan() ? pendingVisitors().length : 0, requests: canPlan() ? pendingFor().length : 0, notes: unreadCount() };
      var changed = (c.rev && c.rev !== S.rev) || c.visitors !== known.visitors || c.requests !== known.requests || c.notes !== known.notes;
      if (!changed) return;
      var seen = {}; (S.notifications || []).forEach(function (n) { seen[n.id] = 1; });
      return api('state', {}, true).then(function () {
        var fresh = (S.notifications || []).filter(function (n) { return !n.read && !seen[n.id]; });
        fresh.slice(0, 3).forEach(nativeAlert);
        if (fresh.length) { bell(); toast('🔔 ' + fresh[0].title + (fresh.length > 1 ? '  (+' + (fresh.length - 1) + ' more)' : '')); }
        else if (c.visitors > known.visitors) { bell(); toast('🔔 A visitor is waiting for your approval'); }
        safeRender();
      });
    }).catch(function () { }).then(function () { checking = false; });
  }
  setInterval(checkForChanges, 8000);
  document.addEventListener('visibilitychange', function () { if (!document.hidden) { checkForChanges(true); catchUp(); } });
  window.addEventListener('focus', function () { checkForChanges(true); });
  window.addEventListener('online', function () { checkForChanges(true); });

  if (DEMO) demoSeed();
  if (!token) renderLogin();
  else if (!DEMO && loadCache()) {   // instant start from the last copy, then refresh in the background
    S = loadCache(); render();
    api('state', {}, true).then(function () { if (!modals.length && !typing()) render(); }).catch(function (e) { if (!e.silent && token) toast(e.message, true); });
  }
  else api('state').then(function () { render(); }).catch(function (e) {
    if (e.silent || !token) return;
    $app.innerHTML = '<div class="boot">' + esc(e.message) + ' <button class="btn" data-act="reload">Retry</button></div>';
  });
})();
