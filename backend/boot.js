// Loads the app. core.js (the business logic) is only needed in demo mode; live mode talks to the server.
(function () {
  var me = document.currentScript, V = ((me && me.src.match(/[?&]v=([^&]+)/)) || [])[1] || '';
  var demo = !((window.RIP_CONFIG || {}).API_URL) || /[?&]demo\b/.test(location.search);
  function add(src) { var s = document.createElement('script'); s.src = src + '?v=' + V; s.async = false; document.body.appendChild(s); }
  if (demo) add('core.js');
  add('app.js');
})();
