/* Pixel Pantry account sync.
   Add to a game with:  <script src="https://pixelpantry.vercel.app/pp-sync.js" data-game="reelluck"></script>
   It saves that game's progress to the player's Pixel Pantry account and loads it back on any device. */
(function () {
  'use strict';
  var SCR = document.currentScript;
  if (!SCR || window.PP) return;
  var GAME = SCR.getAttribute('data-game');
  var SHOW_UI = SCR.getAttribute('data-ui') !== '0';
  var BASE = new URL(SCR.src, location.href).origin;
  // link back to the Pixel Pantry (a game on its v2/v3 site links to Pixel Pantry v2/v3)
  var VN = (location.hostname.match(/v(\d+)\.vercel\.app$/i) || [])[1];
  var HUB = 'https://pixelpantry' + (VN && +VN > 1 ? 'v' + VN : '') + '.vercel.app/';
  // which saved keys belong to each game
  var PFX = {
    pantry: ['pixelpantry_'], testsubject: ['trollparkour'], reelluck: ['reel-luck'],
    megaworm: ['worm'], fusionbowl: ['gf-', 'fb'], calciumking: ['ck_']
  }[GAME] || [];
  var MAX_KEY = 400000;
  // how the account buttons look and where they sit in each game, and which loading screen to wait for
  var THEMES = {
    testsubject: { pos: 'left:12px;bottom:12px', up: true, wait: '#loading', font: "600 13px Inter,'Segoe UI',system-ui,sans-serif",
      btn: 'background:#ffffff;color:#18181d;border:1px solid #d6d6dc;border-radius:10px;box-shadow:0 2px 10px rgba(0,0,0,.18)', hub: 'border-color:#ff6a1a;color:#ff6a1a',
      panel: 'background:#ffffff;color:#18181d;border:1px solid #d6d6dc;border-radius:14px;box-shadow:0 10px 30px rgba(0,0,0,.25)', input: 'background:#f4f4f6;color:#18181d;border:1px solid #d6d6dc;border-radius:8px', accent: '#ff6a1a' },
    reelluck: { pos: 'left:50%;top:8px;transform:translateX(-50%)', up: false, wait: '#boot', font: "11px Silkscreen,'Pixelify Sans',monospace",
      btn: 'background:#16213a;color:#ffffff;border:2px solid #5a6a8a;border-radius:3px;box-shadow:2px 2px 0 #000', hub: 'border-color:#ffcc33;color:#ffcc33',
      panel: 'background:#16213a;color:#ffffff;border:2px solid #ffcc33;border-radius:3px;box-shadow:4px 4px 0 #000', input: 'background:#0b1224;color:#fff;border:2px solid #5a6a8a;border-radius:2px', accent: '#ffcc33' },
    megaworm: { pos: 'right:12px;top:12px', up: false, wait: '', font: "700 13px system-ui,'Segoe UI',sans-serif",
      btn: 'background:#5a3416;color:#ffffff;border:0;border-radius:999px;box-shadow:0 4px 0 #3a200c', hub: 'background:#ffd447;color:#1d1008;box-shadow:0 4px 0 #8a6a00',
      panel: 'background:#fff8e6;color:#3a2410;border:3px solid #5a3416;border-radius:16px;box-shadow:0 6px 0 #3a200c', input: 'background:#ffffff;color:#3a2410;border:2px solid #5a3416;border-radius:10px', accent: '#5a3416' },
    fusionbowl: { pos: 'left:10px;bottom:10px', up: true, wait: '#loading', font: "9px 'Press Start 2P',monospace",
      btn: 'background:#000000;color:#ffffff;border:3px solid #ffffff;border-radius:0;box-shadow:4px 4px 0 #000', hub: 'border-color:#fcbc3c;color:#fcbc3c',
      panel: 'background:#141a2e;color:#ffffff;border:4px solid #fcbc3c;border-radius:0;box-shadow:6px 6px 0 #000', input: 'background:#000;color:#fff;border:2px solid #555;border-radius:0', accent: '#fcbc3c' },
    calciumking: { pos: 'left:10px;bottom:10px', up: true, wait: '', font: "700 11px 'Courier New',monospace",
      btn: 'background:#1a0f1f;color:#efe9d2;border:2px solid #efe9d2;border-radius:0;box-shadow:3px 3px 0 #000;text-transform:uppercase;letter-spacing:1px', hub: 'border-color:#ff3b4e;color:#ff3b4e',
      panel: 'background:#1a0f1f;color:#efe9d2;border:3px solid #efe9d2;border-radius:0;box-shadow:5px 5px 0 #000', input: 'background:#07040a;color:#efe9d2;border:2px solid #6e6552;border-radius:0', accent: '#ff3b4e' }
  };
  var TH = THEMES[GAME] || THEMES.fusionbowl;
  var UKEY = 'pp_user_' + GAME, TKEY = 'pp_ts_' + GAME;

  var LS = {
    get: function (k) { try { return localStorage.getItem(k); } catch (e) { return null; } },
    set: function (k, v) { try { localStorage.setItem(k, v); } catch (e) {} },
    del: function (k) { try { localStorage.removeItem(k); } catch (e) {} }
  };
  var SS = {
    get: function (k) { try { return sessionStorage.getItem(k); } catch (e) { return null; } },
    set: function (k, v) { try { sessionStorage.setItem(k, v); } catch (e) {} },
    del: function (k) { try { sessionStorage.removeItem(k); } catch (e) {} }
  };

  // a Play link from Pixel Pantry carries the login in the address (#pp=...)
  var m = location.hash.match(/[#&]pp=([a-f0-9]{48})/);
  if (m) {
    if (LS.get('pp_token') !== m[1]) LS.set('pp_token', m[1]);
    var clean = location.hash.replace(/[#&]?pp=[a-f0-9]{48}/, '');
    history.replaceState(null, '', location.pathname + location.search + (clean && clean !== '#' ? clean : ''));
  }

  var token = LS.get('pp_token'), user = null, status = token ? 'checking' : 'out', lastHash = null, listeners = [];

  function api(action, body, keep) {
    body = body || {}; body.action = action;
    var data = JSON.stringify(body);
    return fetch(BASE + '/api/account', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: data,
      keepalive: !!keep && data.length < 60000
    }).then(function (r) {
      return r.json().catch(function () { return { error: 'Server error' }; }).then(function (j) {
        if (!r.ok) { var e = new Error(j.error || 'Server error'); e.status = r.status; throw e; }
        return j;
      });
    });
  }
  function myKeys() {
    var out = [];
    try { for (var i = 0; i < localStorage.length; i++) { var k = localStorage.key(i); if (k && PFX.some(function (p) { return k.indexOf(p) === 0; })) out.push(k); } } catch (e) {}
    return out.sort();
  }
  function snapshot() {
    var o = {};
    myKeys().forEach(function (k) { var v = LS.get(k); if (v != null && v.length < MAX_KEY) o[k] = v; });
    return o;
  }
  function hashOf(o) { return JSON.stringify(Object.keys(o).sort().map(function (k) { return [k, o[k]]; })); }
  function wipeGame() { myKeys().forEach(LS.del); }
  function emit() { listeners.forEach(function (f) { try { f(api_); } catch (e) {} }); drawUI(); }
  function setStatus(s) { status = s; emit(); }

  function forgetLocal(wipe) {
    if (wipe) wipeGame();
    LS.del('pp_token'); LS.del(UKEY); LS.del(TKEY);
    token = null; user = null; lastHash = null;
  }

  function start() {
    if (!token || !GAME) { setStatus('out'); return; }
    api('load', { token: token, game: GAME }).then(function (r) {
      user = r.user;
      var localUser = LS.get(UKEY), lastTs = +LS.get(TKEY) || 0, local = snapshot();
      if (r.snap && (localUser !== r.user || r.snap.ts > lastTs)) {
        // the account has newer progress (or this device had someone else's): load it in
        if (hashOf(local) !== hashOf(r.snap.keys)) {
          wipeGame();
          Object.keys(r.snap.keys).forEach(function (k) { LS.set(k, r.snap.keys[k]); });
          LS.set(UKEY, r.user); LS.set(TKEY, String(r.snap.ts));
          if (!SS.get('pp_reloaded')) { SS.set('pp_reloaded', '1'); location.reload(); return; }
        }
        LS.set(UKEY, r.user); LS.set(TKEY, String(r.snap.ts));
        lastHash = hashOf(r.snap.keys);
      } else if (!r.snap && localUser && localUser !== r.user) {
        // new account on a device that had another player's saves: start fresh
        wipeGame(); LS.set(UKEY, r.user); LS.set(TKEY, '0');
        if (!SS.get('pp_reloaded')) { SS.set('pp_reloaded', '1'); location.reload(); return; }
      } else {
        LS.set(UKEY, r.user);
      }
      SS.del('pp_reloaded');
      setStatus('in');
      push();
    }).catch(function (e) {
      if (e.status === 401) { forgetLocal(true); setStatus('out'); if (!SS.get('pp_reloaded')) { SS.set('pp_reloaded', '1'); location.reload(); } }
      else setStatus('offline');
    });
  }

  var pushing = false;
  function push(keep) {
    if (status !== 'in' || !token || pushing) return Promise.resolve();
    var snap = snapshot(), h = hashOf(snap);
    if (h === lastHash) return Promise.resolve();
    pushing = true;
    return api('save', { token: token, game: GAME, keys: snap }, keep).then(function (r) {
      lastHash = h; LS.set(TKEY, String(r.ts)); lastSaved = Date.now(); drawUI();
    }).catch(function (e) {
      if (e.status === 401) { forgetLocal(false); setStatus('out'); }
    }).then(function () { pushing = false; });
  }
  var lastSaved = 0;
  setInterval(function () { push(); }, 15000);
  document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'hidden') push(true); });
  addEventListener('pagehide', function () { push(true); });

  function login(name, code) {
    return api('login', { username: name, code: code }).then(function (r) { return adopt(r); });
  }
  function signup(name) {
    return api('signup', { username: name }).then(function (r) { return adopt(r).then(function () { return r.code; }); });
  }
  function adopt(r) {
    token = r.token; user = r.user; LS.set('pp_token', token); SS.del('pp_reloaded');
    return new Promise(function (res) { start(); res(); });
  }
  function logout() {
    var t = token;
    return push().then(function () { return t ? api('logout', { token: t }).catch(function () {}) : null; }).then(function () {
      forgetLocal(true); setStatus('out'); location.reload();
    });
  }
  function link(url) {
    if (!token || status === 'out') return url;
    return url.split('#')[0] + '#pp=' + token;
  }

  var api_ = {
    get user() { return user; }, get status() { return status; }, get token() { return token; },
    login: login, signup: signup, logout: logout, link: link, saveNow: function () { return push(); },
    onChange: function (f) { listeners.push(f); }
  };
  window.PP = api_;

  // ---------- little account button for games ----------
  var box = null;
  function el(tag, css, html) { var e = document.createElement(tag); if (css) e.style.cssText = css; if (html != null) e.innerHTML = html; return e; }
  function esc(s) { return String(s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
  var open = false;
  function drawUI() {
    if (!SHOW_UI || !document.body) return;
    if (!box) {
      box = el('div', 'position:fixed;' + TH.pos + ';z-index:2147483001;font:' + TH.font + ';line-height:1.35');
      box.id = 'pp-box';
      setInterval(placeUI, 250);
      ['keydown', 'keyup', 'keypress', 'mousedown', 'pointerdown', 'click', 'wheel'].forEach(function (t) { box.addEventListener(t, function (e) { e.stopPropagation(); }); });
      document.body.appendChild(box);
    }
    var pill = TH.btn + ';padding:0 12px;height:32px;box-sizing:border-box;display:inline-flex;align-items:center;cursor:pointer;font:inherit;white-space:nowrap;text-decoration:none';
    var inp = TH.input + ';display:block;width:100%;box-sizing:border-box;margin-bottom:8px;padding:8px;font:inherit';
    var label = status === 'in' ? '🫙 ' + esc(user) + (lastSaved ? ' · saved' : '') : status === 'checking' ? '🫙 …' : status === 'offline' ? '🫙 offline' : '🫙 Log in';
    var html = '<div style="display:flex;gap:6px;align-items:center;justify-content:' + (/right/.test(TH.pos) ? 'flex-end' : 'flex-start') + '"><a href="' + HUB + '" title="Back to all the games" style="' + pill + ';' + TH.hub + '">⬅ Pixel Pantry</a>' +
      '<button data-a="toggle" style="' + pill + '">' + label + '</button></div>';
    if (open) {
      var inner;
      if (status === 'in') {
        inner = '<b style="color:' + TH.accent + '">PIXEL PANTRY ACCOUNT</b><div style="margin:8px 0">Logged in as <b>' + esc(user) + '</b>.<br>Your progress in this game saves to your account.</div>' +
          '<button data-a="save" style="' + pill + '">Save now</button> <button data-a="logout" style="' + pill + '">Log out</button>';
      } else {
        inner = '<b style="color:' + TH.accent + '">LOG IN TO PIXEL PANTRY</b><div style="margin:6px 0 8px;opacity:.8">Keep your progress on any device.</div>' +
          '<input data-i="u" maxlength="14" placeholder="Username" autocomplete="username" style="' + inp + '">' +
          '<input data-i="c" maxlength="9" placeholder="8-character code" autocomplete="current-password" style="' + inp + ';text-transform:uppercase;letter-spacing:2px">' +
          '<button data-a="login" style="' + pill + '">Log in</button><div data-m style="margin-top:6px;color:#e8344e;min-height:1em"></div>' +
          '<div style="opacity:.75">No account? <a href="' + HUB + '" target="_blank" rel="noopener" style="color:' + TH.accent + '">Sign up on Pixel Pantry</a></div>';
      }
      html += '<div style="margin:8px 0;width:240px;padding:12px;' + TH.panel + (/right/.test(TH.pos) ? ';align-self:flex-end' : '') + '">' + inner + '</div>';
    }
    box.innerHTML = html;
    box.style.flexDirection = TH.up ? 'column-reverse' : 'column';
    placeUI();
    box.onclick = function (e) {
      var b = e.target.closest('[data-a]'); if (!b) return;
      var a = b.getAttribute('data-a');
      if (a === 'toggle') { open = !open; drawUI(); }
      if (a === 'save') { push(); }
      if (a === 'logout') { logout(); }
      if (a === 'login') {
        var u = box.querySelector('[data-i=u]').value, c = box.querySelector('[data-i=c]').value, msg = box.querySelector('[data-m]');
        msg.textContent = 'Logging in…';
        login(u, c).then(function () { open = false; }).catch(function (err) { msg.textContent = err.message; });
      }
    };
  }
  function loadingUp() {
    if (!TH.wait) return false;
    var w = document.querySelector(TH.wait);
    if (!w || w.hidden) return false;
    var cs = getComputedStyle(w);
    return cs.display !== 'none' && cs.visibility !== 'hidden' && +cs.opacity > 0.05;
  }
  function touchPlaying() { // on phones, get out of the way of the on-screen controls while playing
    var ids = ['ppt', 'tch'];
    for (var i = 0; i < ids.length; i++) { var t = document.getElementById(ids[i]); if (t && !t.hidden && getComputedStyle(t).display !== 'none') return true; }
    return false;
  }
  function placeUI() { if (box) box.style.display = (loadingUp() || touchPlaying()) ? 'none' : 'flex'; }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', drawUI); else drawUI();

  start();
})();
