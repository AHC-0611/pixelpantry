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
      box = el('div', 'position:fixed;left:10px;bottom:10px;z-index:2147483000;font:600 12px/1.3 system-ui,-apple-system,Segoe UI,sans-serif;color:#eceaf6');
      ['keydown', 'keyup', 'keypress', 'mousedown', 'pointerdown', 'click', 'wheel'].forEach(function (t) { box.addEventListener(t, function (e) { e.stopPropagation(); }); });
      document.body.appendChild(box);
    }
    var pill = 'background:#15142a;border:2px solid #ffcc33;color:#fff;border-radius:8px;padding:0 10px;height:32px;box-sizing:border-box;display:inline-flex;align-items:center;cursor:pointer;box-shadow:3px 3px 0 #000;font:inherit;white-space:nowrap';
    var label = status === 'in' ? '🫙 ' + esc(user) + (lastSaved ? ' · saved' : '') : status === 'checking' ? '🫙 …' : status === 'offline' ? '🫙 offline' : '🫙 Log in';
    var html = '<div style="display:flex;gap:6px;align-items:center"><a href="' + HUB + '" title="Back to all the games" style="' + pill + ';text-decoration:none;display:inline-block">⬅ Pixel Pantry</a>' +
      '<button data-a="toggle" style="' + pill + '">' + label + '</button></div>';
    if (open) {
      var inner;
      if (status === 'in') {
        inner = '<b style="color:#ffcc33">PIXEL PANTRY ACCOUNT</b><div style="margin:8px 0">Logged in as <b>' + esc(user) + '</b>.<br>Your progress in this game saves to your account.</div>' +
          '<button data-a="save" style="' + pill + '">Save now</button> <button data-a="logout" style="' + pill + ';border-color:#e8344e">Log out</button>';
      } else {
        inner = '<b style="color:#ffcc33">LOG IN TO PIXEL PANTRY</b><div style="margin:6px 0 8px;opacity:.8">Keep your progress on any device.</div>' +
          '<input data-i="u" maxlength="14" placeholder="Username" autocomplete="username" style="display:block;width:100%;margin-bottom:6px;padding:7px;border-radius:6px;border:1px solid #444;background:#000;color:#fff;font:inherit">' +
          '<input data-i="c" maxlength="9" placeholder="8-character code" autocomplete="current-password" style="display:block;width:100%;margin-bottom:8px;padding:7px;border-radius:6px;border:1px solid #444;background:#000;color:#fff;font:inherit;text-transform:uppercase;letter-spacing:2px">' +
          '<button data-a="login" style="' + pill + '">Log in</button><div data-m style="margin-top:6px;color:#ff8a9a;min-height:1em"></div>' +
          '<div style="opacity:.75">No account? <a href="' + HUB + '" target="_blank" rel="noopener" style="color:#ffcc33">Sign up on Pixel Pantry</a></div>';
      }
      html += '<div style="margin-top:8px;width:230px;background:#15142a;border:2px solid #fff;border-radius:10px;padding:12px;box-shadow:4px 4px 0 #000">' + inner + '</div>';
    }
    box.innerHTML = html;
    box.style.display = 'flex'; box.style.flexDirection = 'column-reverse';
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
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', drawUI); else drawUI();

  start();
})();
