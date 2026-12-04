/* Royal Infra Projects – Task Monitor · sign-in page
 * The public website only contains this sign-in page. After a correct sign-in the app itself is sent by the
 * private server and kept on this device (it is removed again on sign-out). On this PC (localhost) the app
 * files are loaded directly for development and the demo.
 */
(function () {
  'use strict';
  if (window.top !== window.self) {   // never inside someone else's frame (click-jacking)
    document.documentElement.style.display = 'none';
    try { window.top.location = window.location.href; } catch (e) { }
    return;
  }
  var me = document.currentScript, V = ((me && me.src.match(/[?&]v=([^&]+)/)) || [])[1] || '';
  var CFG = window.RIP_CONFIG || {}, API = String(CFG.API_URL || '').trim();
  var LOCAL = /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname);
  function add(src) { var s = document.createElement('script'); s.src = src + '?v=' + V; s.async = false; document.body.appendChild(s); }

  if (LOCAL) {   // development on this PC: plain files, demo available with ?demo
    var l = document.createElement('link'); l.rel = 'stylesheet'; l.href = 'app.css?v=' + V; document.head.appendChild(l);
    if (!API || /[?&]demo\b/.test(location.search)) add('core.js');
    add('app.js');
    return;
  }

  var TK = 'rip_token', VTK = TK + '_visitor', VCODE = VTK + '_code', CK = 'rip_cache', BK = 'rip_app';
  var $app = document.getElementById('app'), t0 = Date.now();
  function lsGet(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function lsSet(k, v) { try { if (v == null) localStorage.removeItem(k); else localStorage.setItem(k, v); return true; } catch (e) { return false; } }
  function ssGet(k) { try { return sessionStorage.getItem(k); } catch (e) { return null; } }
  function ssSet(k, v) { try { if (v == null) sessionStorage.removeItem(k); else sessionStorage.setItem(k, v); } catch (e) { } }
  function esc(v) { return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function token() { return ssGet(VTK) || lsGet(TK); }
  function forget() { [TK, CK, BK].forEach(function (k) { lsSet(k, null); }); ssSet(VTK, null); ssSet(VCODE, null); }

  function api(action, data, tok) {
    var ctl = window.AbortController ? new AbortController() : null, timer = setTimeout(function () { if (ctl) ctl.abort(); }, 45000);
    return fetch(API, { method: 'POST', body: JSON.stringify({ action: action, data: data || {}, token: tok || undefined }), redirect: 'follow', signal: ctl ? ctl.signal : undefined })
      .then(function (r) { clearTimeout(timer); if (!r.ok) throw new Error('Server error ' + r.status); return r.json(); })
      .catch(function (e) {
        clearTimeout(timer);
        throw new Error(navigator.onLine === false ? 'You are offline. Check mobile data / Wi-Fi and try again.' : 'Cannot reach the server. Please try again.');
      })
      .then(function (r) { if (!r || !r.ok) { var e = new Error((r && r.error) || 'Unknown error'); e.code = (r && r.error) || 'ERR'; throw e; } return r; });
  }

  /* ---------- the app package ---------- */
  var canUnzip = typeof DecompressionStream === 'function' && typeof Response === 'function' && typeof Blob === 'function' && !!Blob.prototype.stream;
  function unzip(b64) {
    var bin = atob(b64), u = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
    return new Response(new Blob([u]).stream().pipeThrough(new DecompressionStream('gzip'))).text().then(JSON.parse);
  }
  function unpack(p) { return p.gz ? unzip(p.gz) : Promise.resolve({ js: p.js, css: p.css }); }
  function keep(r) { var p = r.gz ? { v: r.v, gz: r.gz } : { v: r.v, js: r.js, css: r.css }; lsSet(BK, JSON.stringify(p)); return p; }
  function cached() { try { var p = JSON.parse(lsGet(BK) || 'null'); return p && p.v && (p.gz || p.js) ? p : null; } catch (e) { return null; } }
  function fetchApp(tok) { return api('appCode', canUnzip ? {} : { plain: true }, tok).then(keep); }
  var launched = false;
  function launch(p) {
    return unpack(p).then(function (b) {
      if (launched) return; launched = true;
      window.RIP_APP_VER = p.v;
      var st = document.createElement('style'); st.textContent = b.css; document.head.appendChild(st);
      var s = document.createElement('script'); s.src = URL.createObjectURL(new Blob([b.js], { type: 'text/javascript' }));
      document.body.appendChild(s);
    });
  }
  /** Started from the copy on this device; quietly fetch a newer version if there is one. */
  function checkUpdate(p, tok) {
    api('appCode', canUnzip ? { have: p.v } : { have: p.v, plain: true }, tok).then(function (r) {
      if (r.same) return;
      keep(r);
      if (Date.now() - t0 < 6000) location.reload();   // still opening: switch now
      else document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'visible') location.reload(); });
    }).catch(function () { });   // signed out or offline: the app itself shows that
  }

  /* ---------- screens ---------- */
  var brand = '<div class="brand brand-login"><img class="brand-logo" src="brand-logo.png" alt="Royal Infra Projects" width="600" height="395"><div class="brand-sub">Task Monitor · Internal, staff only</div></div>';
  function showBusy(text) { $app.innerHTML = '<div class="login-wrap"><div class="login-card" style="text-align:center">' + brand + '<div class="spinner"></div><p class="muted">' + esc(text) + '</p></div></div>'; }
  function showError(msg) {
    $app.innerHTML = '<div class="login-wrap"><div class="login-card" style="text-align:center">' + brand + '<div class="err">' + esc(msg) + '</div><button class="btn primary block" id="bRetry">Try again</button></div></div>';
    document.getElementById('bRetry').onclick = function () { location.reload(); };
  }
  function showLogin(msg, prefill, askName) {
    $app.innerHTML = '<div class="login-wrap"><div class="login-card">' + brand +
      '<h1>Task Monitor</h1><p class="muted" style="margin:0 0 18px">Sign in with your user ID and password.</p>' +
      '<form id="loginForm" autocomplete="on"><div class="err ' + (msg ? '' : 'hidden') + '">' + esc(msg || '') + '</div>' +
      '<label class="f"><span>Your e-mail (this is your User ID)</span><input type="text" name="userid" autocomplete="username" autocapitalize="off" spellcheck="false" maxlength="120" value="' + esc(prefill || '') + '" required></label>' +
      '<label class="f"><span>Password</span><input type="password" name="password" autocomplete="current-password" maxlength="200" required></label>' +
      '<label class="chk" style="margin:-4px 0 12px"><input type="checkbox" id="showpw"> Show password</label>' +
      '<label class="f hidden" id="vname"><span class="req">Your name &amp; organisation</span><input type="text" name="visitor_name" maxlength="80" placeholder="e.g. R. Shah – Client PMC"></label>' +
      '<button class="btn primary block" type="submit">Sign in</button></form>' +
      '<p class="small muted" style="margin:18px 0 0;text-align:center"><a href="/">← Back to royalinfraprojects.com</a></p></div></div>';
    var f = document.getElementById('loginForm'), vn = document.getElementById('vname');
    document.getElementById('showpw').onchange = function () { f.password.type = this.checked ? 'text' : 'password'; };
    var toggleV = function () { vn.classList.toggle('hidden', !askName && f.userid.value.trim().toLowerCase() !== 'visitor'); };
    f.userid.oninput = toggleV; toggleV();
    (f.userid.value ? f.password : f.userid).focus();
    f.onsubmit = function (e) {
      e.preventDefault();
      var btn = f.querySelector('button'), uid = f.userid.value.trim();
      btn.disabled = true; btn.textContent = 'Signing in…';
      api('login', { userid: uid, password: f.password.value, visitor_name: f.visitor_name.value }).then(function (r) {
        if (r.pending) { ssSet(VTK, r.token); ssSet(VCODE, r.code); return showWaiting(); }
        lsSet(TK, r.token);
        if (r.state) { try { var c = JSON.stringify({ t: r.token.slice(0, 16), at: Date.now(), s: r.state }); if (c.length < 3e6) lsSet(CK, c); } catch (x) { } }
        if (!location.hash) location.hash = '#dashboard';
        if (uid.toLowerCase() !== 'visitor' && window.Notification && Notification.permission === 'default') { try { Notification.requestPermission(); } catch (x) { } }
        showBusy('Opening the app…');
        return fetchApp(r.token).then(launch);
      }).catch(function (err) {
        if (err.code === 'VISITOR_NAME_REQUIRED') return showLogin('Please enter your name and organisation so the Owner knows who is requesting access.', uid, true);
        showLogin(err.message, uid);
      });
    };
  }
  var waitTimer = null;
  function showWaiting() {
    var code = ssGet(VCODE) || '—';
    $app.innerHTML = '<div class="login-wrap"><div class="login-card" style="text-align:center">' + brand +
      '<div class="spinner"></div><h1>Waiting for approval</h1>' +
      '<p class="muted">Your view-only access request has been sent to the Owner. This page opens automatically once approved.</p>' +
      '<div class="code-box">Request code <b>' + esc(code) + '</b></div>' +
      '<p class="small muted">Tell the Owner this code so the request can be identified. Access ends when you close this tab.</p>' +
      '<button class="btn" id="cancelWait">Cancel request</button></div></div>';
    document.getElementById('cancelWait').onclick = function () {
      clearInterval(waitTimer); var tk = ssGet(VTK);
      api('logout', {}, tk).catch(function () { }).then(function () { forget(); showLogin(); });
    };
    waitTimer = setInterval(function () {
      fetchApp(ssGet(VTK)).then(function (p) { clearInterval(waitTimer); location.hash = '#dashboard'; return launch(p); }).catch(function (e) {
        if (e.code === 'PENDING_APPROVAL' || !e.code) return;   // still waiting, or a network hiccup
        clearInterval(waitTimer); forget();
        showLogin(e.code === 'ACCESS_REJECTED' ? 'Access was not approved by the Owner.' : 'Your visitor access has ended. Sign in again and ask the Owner to approve.');
      });
    }, 6000);
  }

  /* ---------- start ---------- */
  if (!API) { showError('The app is not configured.'); return; }
  var tok = token();
  if (!tok) { showLogin(); return; }
  var have = cached();
  if (have) {
    launch(have).then(function () { checkUpdate(have, tok); }).catch(function () { lsSet(BK, null); location.reload(); });
    return;
  }
  showBusy('Opening the app…');
  fetchApp(tok).then(launch).catch(function (e) {
    if (e.code === 'SESSION_EXPIRED' || e.code === 'ACCESS_REJECTED') { forget(); return showLogin(e.code === 'SESSION_EXPIRED' ? 'Your session has expired. Please sign in again.' : 'Access was not approved by the Owner.'); }
    if (e.code === 'PENDING_APPROVAL') return showWaiting();
    showError(e.message);
  });
})();
