/* The Task Monitor now opens after sign-in. This only refreshes an old copy of the page. */
(function () { try { if (sessionStorage.getItem('rip_reload')) return; sessionStorage.setItem('rip_reload', '1'); } catch (e) { return; } location.reload(); })();
