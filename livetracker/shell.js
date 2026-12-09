/* LiveTracker sign-in shell (public, published at /livetracker/). It contains NO application code, rules, rates or
 * names: it signs a person in, then asks the server for the application (delivered only with a valid session),
 * keeps it and the person's data on this device (IndexedDB) so work continues without signal, and starts it.
 * Signing out removes everything this page stored on the device.
 */
(function () {
  'use strict';
  const SERVER = "https://script.google.com/macros/s/AKfycbz6xOxtIf2VQBLF0miGgi74LWGiBvt6dJXZ9J5R1TJRGh4WaPmZvVoax8dLu_n4QlG5jQ/exec";          // the web-app address, written in by the release build
  const $ = s => document.querySelector(s);
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  function serverUrl() {
    if (/^https:\/\/script\.google\.com\/macros\/s\/[A-Za-z0-9_-]+\/exec$/.test(SERVER)) return SERVER;
    // a local test copy (never the published one) talks to the local test server on the same address
    if (/^(localhost|127\.0\.0\.1)$/.test(location.hostname)) return location.origin + '/exec';
    return '';
  }

  // ---------------------------------------------------------------- device store (IndexedDB, one key-value table)
  let dbp = null;
  const db = () => dbp || (dbp = new Promise((res, rej) => {
    const r = indexedDB.open('livetracker', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('kv');
    r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
  }));
  const tx = (mode, fn) => db().then(d => new Promise((res, rej) => { const t = d.transaction('kv', mode), st = t.objectStore('kv'); const q = fn(st); t.oncomplete = () => res(q && q.result); t.onerror = () => rej(t.error); }));
  const kv = {
    get: k => tx('readonly', st => st.get(k)),
    set: (k, v) => tx('readwrite', st => st.put(v, k)),
    clear: () => tx('readwrite', st => st.clear())
  };

  // ---------------------------------------------------------------- talking to the server
  // A network failure throws (the app then keeps the change waiting); every answer is JSON.
  async function post(body) {
    const url = serverUrl(); if (!url) throw new Error('This copy of the page is not connected to a server.');
    const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify(body), redirect: 'follow', cache: 'no-store', credentials: 'omit' });
    const t = await r.text();
    try { return JSON.parse(t); } catch (e) { return { ok: false, error: 'The server sent an unexpected answer (HTTP ' + r.status + ').' }; }
  }

  // ---------------------------------------------------------------- sign-in screens
  function view(html) { $('#view').innerHTML = html; }
  function showSignIn(msg, login, isErr) {
    view('<form id="f" autocomplete="on"><label for="l">Login</label><input id="l" name="username" autocomplete="username" required maxlength="120" value="' + esc(login || '') + '">' +
      '<label for="p">Password</label><input id="p" type="password" name="password" autocomplete="current-password" maxlength="200">' +
      '<button id="go" type="submit">Sign in</button><button class="link" type="button" id="first">First sign-in with a set-up code</button>' +
      (msg ? '<div class="' + (isErr === false ? 'ok' : 'err') + '">' + esc(msg) + '</div>' : '') + '</form>');
    $('#first').addEventListener('click', () => showFirst('', $('#l').value));
    $('#f').addEventListener('submit', async e => {
      e.preventDefault(); const l = $('#l').value.trim(), p = $('#p').value; if (!l) return;
      if (!p) { showFirst('', l); return; }
      busy(true);
      try { const r = await post({ action: 'signin', login: l, password: p }); if (r.firstSignIn) return showFirst(r.error, l); if (!r.ok) return showSignIn(r.error, l); await signedIn(l, r.token); }
      catch (err) { showSignIn('No connection to the server. Check the signal and try again.', l); }
    });
    setTimeout(() => (login ? $('#p') : $('#l')).focus(), 0);
  }
  function showFirst(msg, login) {
    view('<form id="f" autocomplete="off"><p class="muted">Use the one-time set-up code the owner gave you, and choose your own password (at least 10 characters).</p>' +
      '<label for="l">Login</label><input id="l" autocomplete="username" required maxlength="120" value="' + esc(login || '') + '">' +
      '<label for="c">Set-up code</label><input id="c" required maxlength="40" autocomplete="one-time-code">' +
      '<label for="p1">New password</label><input id="p1" type="password" autocomplete="new-password" required minlength="10" maxlength="200">' +
      '<label for="p2">New password again</label><input id="p2" type="password" autocomplete="new-password" required minlength="10" maxlength="200">' +
      '<button id="go" type="submit">Set password and sign in</button><button class="link" type="button" id="back">Back to sign-in</button>' +
      (msg ? '<div class="err">' + esc(msg) + '</div>' : '') + '</form>');
    $('#back').addEventListener('click', () => showSignIn('', $('#l').value));
    $('#f').addEventListener('submit', async e => {
      e.preventDefault(); const l = $('#l').value.trim();
      if ($('#p1').value !== $('#p2').value) return showFirst('The two passwords differ.', l);
      busy(true);
      try { const r = await post({ action: 'firstSignIn', login: l, code: $('#c').value, newPassword: $('#p1').value }); if (!r.ok) return showFirst(r.error, l); await signedIn(l, r.token); }
      catch (err) { showFirst('No connection to the server. Check the signal and try again.', l); }
    });
  }
  function busy(on) { const b = $('#go'); if (b) { b.disabled = on; b.textContent = on ? 'Please wait…' : b.textContent; } }

  // a different person signing in on this device: the previous person's copy is removed first
  async function signedIn(login, token) {
    const L = login.toLowerCase(), prev = await kv.get('session').catch(() => null);
    if (prev && prev.login !== L) {
      const waiting = ((await kv.get(prev.login + ':outbox')) || []).length;
      if (waiting && !confirm(waiting + ' change(s) by ' + prev.login + ' have not reached the server yet. Signing in as ' + L + ' removes them from this device. Continue?')) { showSignIn('Sign in as ' + prev.login + ' to send the waiting changes.', prev.login); return; }
      await kv.clear();
    }
    if (!prev || prev.login !== L) try { sessionStorage.clear(); } catch (e) { /* none */ }   // no screen state from another person
    await kv.set('session', { login: L, token });
    boot();
  }

  // ---------------------------------------------------------------- starting the application
  async function unpack(gz) {
    const bin = atob(gz), u8 = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
    const text = await new Response(new Blob([u8]).stream().pipeThrough(new DecompressionStream('gzip'))).text();
    const B = JSON.parse(text); if (!B || !Array.isArray(B.files)) throw new Error('damaged application download');
    return B;
  }
  async function boot() {
    const ses = await kv.get('session').catch(() => null);
    if (!ses) return showSignIn();
    view('<p class="muted">Opening LiveTracker…</p>');
    const k = ses.login + ':';
    let app = await kv.get('app').catch(() => null), doc = await kv.get(k + 'doc').catch(() => null), net = true;
    const project = (await kv.get(k + 'project').catch(() => null)) || undefined;   // the project this person last opened here
    try {
      const r = await post({ action: 'appCode', token: ses.token, have: app && app.v });
      if (r.signIn) return showSignIn('Your session has ended. Please sign in again.', ses.login);
      if (!r.ok) return showSignIn(r.error, ses.login);
      if (!r.unchanged) { app = await unpack(r.gz); await kv.set('app', app); }
    } catch (e) { net = false; }
    if (!app) return showSignIn('No signal, and LiveTracker is not stored on this device yet. Connect once to sign in.', ses.login);
    if (net) {
      try {
        const r = await post({ action: 'state', token: ses.token, project });
        if (r.signIn) return showSignIn('Your session has ended. Please sign in again.', ses.login);
        if (!r.ok) return showSignIn(r.error, ses.login);
        doc = { rev: r.rev, state: r.state, user: r.user, headline: r.headline, withheld: r.withheld, at: new Date().toISOString() };
        await kv.set(k + 'doc', doc);
      } catch (e) { net = false; }
    }
    if (!doc) return showSignIn('No signal, and your project is not stored on this device yet. Connect once to load it.', ses.login);
    let token = ses.token;
    window.LTBOOT = {
      login: ses.login, user: doc.user, doc, project: project || doc.state.activeProject,
      outbox: (await kv.get(k + 'outbox').catch(() => null)) || [], refused: (await kv.get(k + 'refused').catch(() => null)) || [],
      post: body => post(Object.assign({}, body, { token })),
      store: { get: x => kv.get(k + x), set: (x, v) => kv.set(k + x, v) },
      // sign out: end the session on the server if possible, then remove everything this page stored here
      signOut: async () => { try { await post({ action: 'signout', token }); } catch (e) { /* offline: the session expires by itself */ } await kv.clear(); try { sessionStorage.clear(); } catch (e) { /* none */ } location.reload(); },
      // the session ended while working: sign in again as the same person, keeping the waiting changes
      signInAgain: () => new Promise(done => {
        const o = document.createElement('div'); o.className = 'lt-overlay';
        o.innerHTML = '<div class="lt-card"><b>Please sign in again</b><p class="muted">Your session has ended. Your waiting changes are kept on this device and will be sent after you sign in.</p>' +
          '<form id="ltre"><label>Login</label><input value="' + esc(ses.login) + '" disabled><label for="ltrp">Password</label><input id="ltrp" type="password" autocomplete="current-password" required>' +
          '<button type="submit">Sign in</button><button type="button" class="link" id="ltrc">Not now</button><div id="ltrm"></div></form></div>';
        document.body.appendChild(o); o.querySelector('#ltrp').focus();
        o.querySelector('#ltrc').addEventListener('click', () => { o.remove(); done(false); });
        o.querySelector('#ltre').addEventListener('submit', async e => {
          e.preventDefault();
          try {
            const r = await post({ action: 'signin', login: ses.login, password: o.querySelector('#ltrp').value });
            if (!r.ok) { o.querySelector('#ltrm').innerHTML = '<div class="err">' + esc(r.error) + '</div>'; return; }
            token = r.token; await kv.set('session', { login: ses.login, token }); o.remove(); done(true);
          } catch (err) { o.querySelector('#ltrm').innerHTML = '<div class="err">No connection – try again.</div>'; }
        });
      })
    };
    install(app);
  }
  async function install(app) {
    document.body.className = ''; document.title = 'LiveTracker';
    document.body.innerHTML = '<div id="app" class="lb"><div class="boot">Loading LiveTracker…</div></div>';
    const urls = [];
    for (const f of app.files) {
      if (/\.css$/.test(f.name)) { const u = URL.createObjectURL(new Blob([f.text], { type: 'text/css' })); urls.push(u); const l = document.createElement('link'); l.rel = 'stylesheet'; l.href = u; document.head.appendChild(l); }
    }
    for (const f of app.files) {
      if (!/\.js$/.test(f.name)) continue;
      const u = URL.createObjectURL(new Blob([f.text + '\n//# sourceURL=' + f.name], { type: 'text/javascript' })); urls.push(u);
      await new Promise((res, rej) => { const s = document.createElement('script'); s.src = u; s.onload = res; s.onerror = () => rej(new Error(f.name)); document.body.appendChild(s); });
    }
  }

  if (!window.indexedDB || !window.DecompressionStream || !window.fetch) { view('<div class="err">This browser is too old for LiveTracker. Use a current Chrome, Edge, Safari or Firefox.</div>'); return; }
  if (!serverUrl()) { view('<div class="err">This page is not connected to a server.</div>'); return; }
  boot().catch(e => showSignIn('LiveTracker could not start (' + e.message + '). Try again.'));
})();
