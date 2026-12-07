// Game controller support and TV mode (Xbox, or any controller on a PC).
// Buttons become the keyboard shortcuts the app already understands, so the tree, search,
// photo viewer and story panel all respond without knowing a controller exists.
//
//   D-pad      ↑ father (hold LT: mother) · ↓ child · ←/→ siblings · moves through lists in menus
//   A          select (where no browser cursor is doing it) · story panel otherwise
//   B          close what's open, else step back along your path
//   X          random relative (in search: how are we related?)
//   Y          search            View  home            Menu  story panel
//   LB / RB    previous / next view                     Right stick  scroll the story panel
//
// Edge on Xbox may also turn the controller into a cursor, arrow keys or the browser's Back
// button. Each press is acted on once whichever way it arrives.
(function () {
  const $ = s => document.querySelector(s);
  const B = { A: 0, B: 1, X: 2, Y: 3, LB: 4, RB: 5, LT: 6, RT: 7, VIEW: 8, MENU: 9, UP: 12, DOWN: 13, LEFT: 14, RIGHT: 15 };
  const DIR = { [B.UP]: 'ArrowUp', [B.DOWN]: 'ArrowDown', [B.LEFT]: 'ArrowLeft', [B.RIGHT]: 'ArrowRight' };
  const SAME = 250; // ms: a native event this close to a press is the same press
  const WAIT = 90;  // ms: how long a press waits to see whether the browser already handled it
  const params = new URLSearchParams(location.search);
  const forcedOff = params.get('tv') === '0';
  // The new Edge on Xbox may not say "Xbox" in its user agent; the controller-mode setting
  // that only Edge on Xbox has is a second sign.
  const isXbox = /xbox/i.test(navigator.userAgent) || 'gamepadInputEmulation' in navigator;

  const native = {};   // key -> time of the last real (trusted) keydown
  const ours = {};     // key -> time we last sent it ourselves
  let lastPointer = 0, lastPop = 0, suppressUntil = 0, focusArmed = false;

  // ---------- TV mode ----------
  function tv(on) {
    if (on && forcedOff) return;
    const was = document.documentElement.classList.contains('tv');
    document.documentElement.classList.toggle('tv', on);
    if (on && !was) {
      guardBack();
      // start the welcome screen with something selected, so A works straight away
      if (onWelcome() && !document.activeElement.closest('.welcome')) moveFocus(welcomeItems(), 0);
      if (window.App && App.tree) setTimeout(() => window.dispatchEvent(new Event('resize')), 50);
    }
  }

  // ---------- noticing what the browser does by itself ----------
  window.addEventListener('keydown', e => {
    if (!e.isTrusted) return;
    const k = e.key;
    // the old Edge "keyboard" emulation names controller buttons itself
    const named = { GamepadA: B.A, GamepadB: B.B, GamepadX: B.X, GamepadY: B.Y, GamepadLeftShoulder: B.LB, GamepadRightShoulder: B.RB, GamepadView: B.VIEW, GamepadMenu: B.MENU, GamepadDPadUp: B.UP, GamepadDPadDown: B.DOWN, GamepadDPadLeft: B.LEFT, GamepadDPadRight: B.RIGHT };
    if (k in named) { e.preventDefault(); e.stopImmediatePropagation(); tv(true); press(named[k], 'key'); return; }
    // we already sent this key for a controller press a moment ago: drop the duplicate
    if (performance.now() - (ours[k] || 0) < SAME) { e.preventDefault(); e.stopImmediatePropagation(); return; }
    native[k] = performance.now();
  }, true);
  for (const t of ['pointerdown', 'mousedown']) window.addEventListener(t, e => { if (e.isTrusted) lastPointer = performance.now(); }, true);

  // Edge on Xbox keeps the controller for its own cursor until the visitor allows the site
  // to use it, with a controller icon in the address bar. It reports itself as Windows Edge
  // and its cursor taps arrive as touches, so the first touch in Windows Edge before any
  // controller press brings up a pointer to that icon.
  let padSeen = false;
  window.addEventListener('pointerdown', e => {
    if (padSeen || !e.isTrusted || e.pointerType !== 'touch' || !/Edg\//.test(navigator.userAgent) || !/Windows/.test(navigator.userAgent)) return;
    try { if (sessionStorage.getItem('rootlight.padTip')) return; sessionStorage.setItem('rootlight.padTip', '1'); } catch (err) { }
    setTimeout(() => window.U && U.toast('On an Xbox? Select the 🎮 controller icon at the right of Edge’s address bar to let Rootlight use your controller, then press any button.', 9000), 400);
  }, true);
  let lastMove = null;
  window.addEventListener('pointermove', e => {
    // the cursor moved on purpose: stop showing the controller's focus ring
    if (lastMove && Math.hypot(e.clientX - lastMove[0], e.clientY - lastMove[1]) > 12) disarm();
    lastMove = [e.clientX, e.clientY];
  }, true);
  // After A selects the focused item, the cursor's own click on something else is dropped.
  window.addEventListener('click', e => {
    if (performance.now() < suppressUntil && e.isTrusted && !(document.activeElement && document.activeElement.contains(e.target))) {
      e.preventDefault(); e.stopImmediatePropagation();
    }
  }, true);

  // Edge on Xbox treats B as the browser's Back button. Keep one history entry in hand so B
  // closes things and walks back along the path instead of leaving Rootlight, unless there
  // is nothing left to go back to.
  // Chromium's Back button skips history entries a page adds before anyone has touched it,
  // so the entry is added on the first press or click instead of at load.
  let guarded = false;
  function guardBack() {
    if (guarded) return;
    const touched = navigator.userActivation ? navigator.userActivation.hasBeenActive : false;
    if (!touched) {
      const later = e => {
        if (!e.isTrusted) return;
        for (const t of ['keydown', 'pointerdown', 'click']) removeEventListener(t, later, true);
        setTimeout(guardBack, 0);
      };
      for (const t of ['keydown', 'pointerdown', 'click']) addEventListener(t, later, true);
      if (navigator.userActivation) return;
    }
    guarded = true;
    history.pushState({ rootlight: 1 }, '');
    addEventListener('popstate', () => {
      lastPop = performance.now();
      if (back()) history.pushState({ rootlight: 1 }, '');
      else history.back(); // nothing to undo: let Back leave as usual
    });
  }

  // ---------- sending keys ----------
  function key(k, opts = {}) {
    ours[k] = performance.now();
    const target = document.activeElement || document.body; // an element: handlers call target.closest()
    target.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...opts }));
  }
  const open = sel => { const el = $(sel); return el && !el.hidden; };
  const lightboxOpen = () => { const el = $('.lightbox'); return el && !el.hidden; };
  const askOpen = () => $('#app').classList.contains('ask-open');
  const onWelcome = () => !$('#welcome').hidden && $('#app').hidden;

  // B: close the top-most thing, else go back one step. Returns whether it did anything.
  function back() {
    if (lightboxOpen()) { key('Escape'); return true; }
    if (open('#palette')) { $('#palette').hidden = true; return true; }
    if (open('#photos-menu')) { key('Escape'); return true; }
    if (askOpen()) { const c = $('#ask-close'); if (c) c.click(); return true; }
    if (window.App && App.tree && App.trail.length > 1) { key('Backspace'); return true; }
    return false;
  }

  // ---------- focus ring for menus ----------
  function disarm() {
    focusArmed = false;
    document.querySelectorAll('.gp-focus').forEach(el => el.classList.remove('gp-focus'));
  }
  function moveFocus(list, step) {
    const items = list.filter(el => el && !el.hidden && el.offsetParent !== null);
    if (!items.length) return;
    const i = items.indexOf(document.activeElement);
    const next = items[i < 0 ? 0 : (i + step + items.length) % items.length];
    disarm();
    next.focus();
    next.classList.add('gp-focus');
    focusArmed = true;
  }
  const welcomeItems = () => ['#dropzone', '#try-sample', '#resume'].map($);
  const menuItems = () => [...document.querySelectorAll('#photos-menu button')];

  // ---------- what each button does ----------
  function press(b, from) {
    const now = performance.now();
    // the browser may already have acted on this press as a key, click or Back
    const handled = (keys, extra) => keys.some(k => now - (native[k] || 0) < SAME) || extra;
    const after = (check, act) => setTimeout(() => { if (!check()) act(); }, from === 'key' ? 0 : WAIT);

    if (b in DIR) {
      const k = DIR[b], step = b === B.UP || b === B.LEFT ? -1 : 1;
      if (onWelcome()) return moveFocus(welcomeItems(), step);
      if (open('#photos-menu')) return moveFocus(menuItems(), step);
      return after(() => handled([k]), () => key(k, { shiftKey: !!(held[B.LT]) }));
    }
    if (b === B.A) {
      if (focusArmed && document.activeElement && document.activeElement !== document.body) {
        suppressUntil = now + 300;
        document.activeElement.click();
        return;
      }
      if (open('#palette')) return after(() => handled(['Enter']), () => key('Enter'));
      if (lightboxOpen() || onWelcome()) return;
      // a browser cursor turns A into a click where it points; only act if nothing was clicked
      return after(() => handled(['Enter', ' '], performance.now() - lastPointer < SAME + WAIT), () => key('s'));
    }
    if (b === B.B) return after(() => handled(['Escape', 'Backspace', 'BrowserBack'], performance.now() - lastPop < SAME + WAIT), back);
    if (!window.App || !App.tree) return;
    if (b === B.X) return open('#palette') ? key('Enter', { shiftKey: true }) : key('r');
    if (b === B.Y) return open('#palette') ? undefined : key('/');
    if (b === B.VIEW) return key('h');
    if (b === B.MENU) return key('s');
    if (b === B.LB || b === B.RB) {
      if (lightboxOpen()) return key(b === B.LB ? 'ArrowLeft' : 'ArrowRight');
      const order = [...document.querySelectorAll('.views button')].map(x => x.dataset.view);
      const i = order.indexOf(App.view);
      return key(String(((i + (b === B.LB ? -1 : 1) + order.length) % order.length) + 1));
    }
  }

  // ---------- polling ----------
  const held = {}, since = {};
  const REPEAT_AFTER = 450, REPEAT_EVERY = 200;
  let running = false;

  function poll() {
    const pads = navigator.getGamepads ? [...navigator.getGamepads()].filter(Boolean) : [];
    if (!pads.length) { running = false; return; }
    const now = performance.now();
    const down = {};
    let stickY = 0;
    for (const p of pads) {
      p.buttons.forEach((btn, i) => { if (btn.pressed || btn.value > 0.5) down[i] = true; });
      if (Math.abs(p.axes[3] || 0) > Math.abs(stickY)) stickY = p.axes[3] || 0;
    }
    for (let i = 0; i <= 15; i++) {
      if (down[i] && !held[i]) {
        held[i] = true; since[i] = now + REPEAT_AFTER;
        padSeen = true;
        tv(true);
        press(i, 'pad');
      } else if (down[i] && i in DIR && now >= since[i]) {
        since[i] = now + REPEAT_EVERY; // hold the D-pad to keep going
        press(i, 'pad');
      } else if (!down[i]) held[i] = false;
    }
    if (Math.abs(stickY) > 0.25) scroll(stickY);
    requestAnimationFrame(poll);
  }
  function scroll(v) {
    const panelOpen = !$('#app').classList.contains('panel-closed');
    const el = lightboxOpen() ? null : open('#palette') ? $('#palette-results')
      : panelOpen ? $('#panel') : window.App && App.view === 'almanac' ? $('#view-almanac') : null;
    if (el) el.scrollTop += v * 22;
  }
  function start() { if (!running) { running = true; requestAnimationFrame(poll); } }
  addEventListener('gamepadconnected', start);
  // some browsers only report a controller after a button press, and don't always fire the event
  if (navigator.getGamepads && [...navigator.getGamepads()].some(Boolean)) start();
  setInterval(() => { if (!running && navigator.getGamepads && [...navigator.getGamepads()].some(Boolean)) start(); }, 1000);

  // ?tv turns TV mode on (?tv=0 keeps it off); Edge on Xbox gets it automatically
  if (params.has('tv') || isXbox) tv(true);

  // (not window.Gamepad: that name belongs to the browser)
  window.RootlightPad = { tv, press };
})();
