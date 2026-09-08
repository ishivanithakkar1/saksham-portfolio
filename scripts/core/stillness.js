/**
 * Stillness.
 *
 * tokens.css declares one registered custom property, --stillness, and drops it
 * from 1 in the galleries to exactly 0 at consignment. That declaration is the
 * law. This module is what makes the law observable:
 *
 *   1. THE ATMOSPHERE. The cove gradient and the grain are presentation with no
 *      content, so they are injected here rather than written into index.html.
 *      Their opacity is the scalar, so they leave the page on their own as the
 *      visitor moves towards a price.
 *
 *   2. THE MIRROR. The scalar's numeric value is copied onto [data-stillness]
 *      so that CSS can branch on it without a style query and script can read it
 *      without a getComputedStyle call in a hot path.
 *
 *   3. THE HOUSE LIGHTS. Once per session, on first arrival at the entrance, the
 *      wall comes up over --d-lights. It is a filter and nothing else: the page
 *      is laid out, selectable, scrollable and clickable on the very first
 *      frame, and any interaction accelerates the rise to finish within
 *      --d-micro. It is illumination, never a loading screen.
 *
 *   4. THE PAUSE. Ambient work stops when the tab is hidden and when the layer
 *      it belongs to is off screen.
 *
 * WHAT HAPPENS WITHOUT @property
 *
 * Registration is what makes --stillness a typed, interpolable <number> with an
 * initial value. Without it the property is still declared on :root by
 * tokens.css and still substitutes correctly into every calc() that reads it -
 * custom property substitution is textual and needs no registration. What is
 * lost is animation between two values and the guaranteed initial value. So the
 * graceful path is not a polyfill: it is to confirm the value is readable, to
 * stop relying on interpolating it, and to say so on the root element.
 */

import { bag, $ } from './dom.js';
import { stripBase } from './router.js';
import { sessionStore } from '../lib/store.js';

/* --------------------------------------------------------------------------
   Token access

   Durations and easings belong to tokens.css, including the fact that reduced
   motion zeroes every one of them. Anything driven from script has to read them
   from there rather than carry its own copy, or a user preference expressed in
   CSS silently stops applying the moment JavaScript takes over an animation.
   ----------------------------------------------------------------------- */

/**
 * Read a duration token in milliseconds.
 * Returns `fallback` only if the token is missing or unparseable - a token that
 * has deliberately been set to 0ms returns 0, which is the whole point.
 */
export function tokenMs(name, fallback = 0, el = document.documentElement) {
  let raw = '';
  try { raw = getComputedStyle(el).getPropertyValue(name).trim(); } catch { return fallback; }
  if (!raw) return fallback;
  const n = parseFloat(raw);
  if (!Number.isFinite(n)) return fallback;
  if (raw.endsWith('ms')) return n;      // must be tested before 's'
  if (raw.endsWith('s')) return n * 1000;
  return n;
}

/** Read an easing token as a string suitable for the Web Animations API. */
export function tokenEase(name, fallback = 'ease', el = document.documentElement) {
  try {
    const raw = getComputedStyle(el).getPropertyValue(name).trim();
    return raw || fallback;
  } catch {
    return fallback;
  }
}

/** The user's stated preference, read fresh every time. It can change mid-visit. */
export function motionAllowed() {
  try { return !matchMedia('(prefers-reduced-motion: reduce)').matches; } catch { return true; }
}

/* --------------------------------------------------------------------------
   Registration support
   ----------------------------------------------------------------------- */

/**
 * True when the browser supports registered custom properties, and therefore
 * when --stillness can be animated rather than merely read.
 *
 * CSS.registerProperty and the @property at-rule shipped together in every
 * engine, so the presence of the function is a sound proxy for the at-rule.
 */
export const propertyRegistrationSupported = (() => {
  try {
    return typeof CSS !== 'undefined'
      && typeof CSS.registerProperty === 'function'
      && typeof CSS.supports === 'function';
  } catch {
    return false;
  }
})();

/**
 * The room table, duplicated from tokens.css.
 *
 * This is not a second source of truth: it is only ever consulted when the
 * computed value of --stillness comes back unreadable, which can happen if a
 * browser lacks @property AND a future edit removes the plain `--stillness: 1`
 * declaration that currently backs it. In that case the value is written inline
 * so that every calc() reading the scalar keeps working. If it is ever used it
 * is a bug in tokens.css, and the console line below says so.
 */
const ROOM_STILLNESS = {
  gallery: 1,
  catalogue: 0.55,
  bench: 0.4,
  collection: 0.25,
  consignment: 0,
};

/** The current value of --stillness as a number, 0..1. */
export function stillnessValue(el = document.documentElement) {
  let raw = '';
  try { raw = getComputedStyle(el).getPropertyValue('--stillness').trim(); } catch { /* below */ }
  const n = parseFloat(raw);
  if (Number.isFinite(n)) return Math.min(1, Math.max(0, n));
  return ROOM_STILLNESS[el.dataset.room] ?? 1;
}

/**
 * Copy the scalar onto [data-stillness] as a short, exact string.
 *
 * "0.55" rather than "0.550000000000001", so an attribute selector written by
 * hand in a stylesheet actually matches. motion.css uses [data-stillness="0"] as
 * the universally-supported twin of its @container style() query.
 */
function mirrorStillness(root) {
  const value = stillnessValue(root);
  const text = String(Math.round(value * 1000) / 1000);
  if (root.dataset.stillness !== text) root.dataset.stillness = text;

  // The graceful path. Only reachable if the computed value did not parse.
  if (!propertyRegistrationSupported) {
    let raw = '';
    try { raw = getComputedStyle(root).getPropertyValue('--stillness').trim(); } catch { /* handled */ }
    if (!raw || !Number.isFinite(parseFloat(raw))) {
      console.warn('[stillness] --stillness is not readable; writing it inline. tokens.css should declare a plain fallback value.');
      root.style.setProperty('--stillness', text);
    }
  }
  return value;
}

/**
 * Watch for room changes and keep the mirror in step.
 * The router writes [data-room] on the documentElement on every navigation.
 */
export function onStillnessChange(callback, root = document.documentElement) {
  const observer = new MutationObserver(() => callback(mirrorStillness(root)));
  observer.observe(root, { attributes: true, attributeFilter: ['data-room', 'data-theme'] });
  return () => observer.disconnect();
}

/* --------------------------------------------------------------------------
   The atmosphere layer
   ----------------------------------------------------------------------- */

/**
 * Create the cove and the grain, once.
 *
 * aria-hidden and inert-by-construction: it contains no text, no controls and
 * nothing focusable, and it is pointer-events: none in motion.css. Appended
 * last so it never sits between the skip link and the header in DOM order.
 */
function ensureAtmosphere() {
  let layer = $('.atmos');
  if (layer) return layer;
  layer = document.createElement('div');
  layer.className = 'atmos';
  layer.setAttribute('aria-hidden', 'true');

  const cove = document.createElement('div');
  cove.className = 'atmos__cove';
  const grain = document.createElement('div');
  grain.className = 'atmos__grain';

  layer.append(cove, grain);
  document.body.append(layer);
  return layer;
}

/* --------------------------------------------------------------------------
   Ambient work

   "Ambient" means anything that repaints on its own with nobody watching: the
   grain drift here, and whatever a view registers - a slowly cycling detail
   crop, a canvas, a marquee of recent acquisitions.

   Two gates, both of which must be open for ambient work to run:
     - the tab is visible
     - the element is on screen

   The grain is gated globally through [data-ambient] on the root, because it is
   a single fixed layer and an attribute is cheaper than reaching into it. The
   second gate is genuinely load-bearing for it: at --stillness 0 the layer is
   display: none, the observer reports it as off screen, and the drift stops
   being scheduled at all rather than merely being invisible.
   ----------------------------------------------------------------------- */

const ambients = new Set();
let pageVisible = true;
let observer = null;

function refreshAmbient(record) {
  const run = pageVisible && record.onScreen && motionAllowed();
  if (run === record.running) return;
  record.running = run;
  try { run ? record.play?.() : record.pause?.(); } catch (err) {
    console.error('[stillness] ambient handler threw', err);
  }
}

function refreshAll() {
  for (const record of ambients) refreshAmbient(record);
}

function ensureObserver() {
  if (observer || typeof IntersectionObserver !== 'function') return observer;
  observer = new IntersectionObserver((entries) => {
    for (const entry of entries) {
      for (const record of ambients) {
        if (record.element !== entry.target) continue;
        record.onScreen = entry.isIntersecting;
        refreshAmbient(record);
      }
    }
  }, { rootMargin: '96px' });
  return observer;
}

/**
 * Register a piece of ambient work so it obeys the same pause discipline as the
 * grain.
 *
 * @param {Element} element   the thing whose visibility decides whether it runs
 * @param {object} handlers
 * @param {Function} [handlers.play]   called when it should be running
 * @param {Function} [handlers.pause]  called when it should stop
 * @returns {Function} unregister
 */
export function registerAmbient(element, { play, pause } = {}) {
  if (!element) return () => {};
  const record = { element, play, pause, onScreen: true, running: false };
  ambients.add(record);
  const io = ensureObserver();
  if (io) { record.onScreen = false; io.observe(element); }
  refreshAmbient(record);
  return () => {
    ambients.delete(record);
    try { observer?.unobserve(element); } catch { /* already gone */ }
    if (record.running) { record.running = false; try { pause?.(); } catch { /* ignore */ } }
  };
}

function installAmbientPausing(root) {
  const dispose = bag();
  let atmosOnScreen = true;

  const setGlobal = () => {
    const live = pageVisible && atmosOnScreen && motionAllowed();
    const next = live ? 'live' : 'paused';
    if (root.dataset.ambient !== next) root.dataset.ambient = next;
  };

  const onVisibility = () => {
    pageVisible = document.visibilityState !== 'hidden';
    setGlobal();
    refreshAll();
  };
  document.addEventListener('visibilitychange', onVisibility);
  dispose(() => document.removeEventListener('visibilitychange', onVisibility));
  pageVisible = document.visibilityState !== 'hidden';

  // The atmosphere's own gate. display: none at --stillness 0 reports as not
  // intersecting, which is exactly the signal we want.
  const layer = $('.atmos');
  if (layer && typeof IntersectionObserver === 'function') {
    const io = new IntersectionObserver((entries) => {
      atmosOnScreen = entries.some((e) => e.isIntersecting);
      setGlobal();
    });
    io.observe(layer);
    dispose(() => io.disconnect());
  }

  let motionQuery = null;
  try { motionQuery = matchMedia('(prefers-reduced-motion: reduce)'); } catch { motionQuery = null; }
  if (motionQuery) {
    const onChange = () => { setGlobal(); refreshAll(); };
    motionQuery.addEventListener('change', onChange);
    dispose(() => motionQuery.removeEventListener('change', onChange));
  }

  setGlobal();
  return dispose.dispose;
}

/* --------------------------------------------------------------------------
   The house lights
   ----------------------------------------------------------------------- */

const SEEN_KEY = 'seenLights';

/** The entrance, and only the entrance. */
function atEntrance() {
  const path = stripBase(location.pathname).replace(/\/+$/, '');
  return path === '' || path === '/index.html';
}

function markSeen(store) {
  sessionStore.save(SEEN_KEY, true);
  if (store && typeof store.set === 'function') { store.set({ seenLights: true }); return; }
  // No store was handed in. app.js exports one; a dynamic import resolves
  // against the module map rather than the network, and never deadlocks because
  // nothing here awaits it.
  import('../app.js').then((m) => m.store?.set?.({ seenLights: true })).catch(() => { /* optional */ });
}

/* The two ends of the rise. Kept beside the identical declaration in
   motion.css: that one is the starting state the page paints on its first
   frame, this one is what the animation interpolates between. */
const LIGHT_FRAMES = [
  { filter: 'brightness(0.55) contrast(0.9) saturate(0.92)' },
  { filter: 'brightness(1) contrast(1) saturate(1)' },
];

const lightTargets = () => [document.getElementById('view'), $('.atmos')].filter(Boolean);

/**
 * Raise the wall.
 *
 * Driven by the Web Animations API rather than a CSS transition for one reason:
 * it must be interruptible mid-flight and land within --d-micro of the
 * interruption. Retargeting a running CSS transition means freezing the
 * interpolated value, forcing a reflow and starting a second transition, and
 * every browser gets a slightly different frame wrong doing it.
 * updatePlaybackRate does it in one call with no visible seam.
 *
 * @returns {Promise<void>} resolves when the wall is fully lit
 */
export function runHouseLights({ root = document.documentElement } = {}) {
  const duration = tokenMs('--d-lights', 900);
  const micro = tokenMs('--d-micro', 120);
  const easing = tokenEase('--ease-hang', 'cubic-bezier(0.16, 1, 0.30, 1)');

  const targets = lightTargets();

  const done = () => {
    root.removeAttribute('data-lights');
    detach();
  };

  if (duration <= 0 || targets.length === 0 || typeof targets[0].animate !== 'function') {
    done();
    return Promise.resolve();
  }

  // Build the animations first, then drop the attribute, both inside one task,
  // so no style recalculation can land between the two and flash a lit frame.
  const animations = targets.map((t) => t.animate(LIGHT_FRAMES, { duration, easing, fill: 'none' }));
  root.dataset.lights = 'rising';

  let finished = false;

  function interrupt() {
    if (finished) return;
    for (const animation of animations) {
      const played = Number(animation.currentTime) || 0;
      const remaining = Math.max(0, duration - played);
      if (micro <= 0 || remaining <= micro || typeof animation.updatePlaybackRate !== 'function') {
        animation.finish();
        continue;
      }
      // Finish whatever is left of the rise inside --d-micro.
      animation.updatePlaybackRate(remaining / micro);
    }
  }

  // Any sign of a person. Capture phase so a handler that stops propagation
  // cannot keep the lights down, passive so none of this can block a scroll.
  const events = ['pointerdown', 'touchstart', 'keydown', 'wheel', 'scroll', 'click'];
  const options = { capture: true, passive: true };
  for (const type of events) window.addEventListener(type, interrupt, options);

  function detach() {
    for (const type of events) window.removeEventListener(type, interrupt, options);
  }

  return Promise.all(animations.map((a) => a.finished.catch(() => { /* cancelled by a navigation */ })))
    .then(() => { finished = true; done(); });
}

/**
 * Decide whether the lights run at all, and start them once there is something
 * on the wall to light.
 */
function maybeRunHouseLights(root, store) {
  if (!motionAllowed()) return;                                  // stated preference wins outright
  if (!atEntrance()) return;                                     // the entrance only
  if (sessionStore.load(SEEN_KEY, false) === true) return;       // once per session
  if (typeof Element === 'undefined' || typeof Element.prototype.animate !== 'function') return;
  if (tokenMs('--d-lights', 900) <= 0) return;

  markSeen(store);

  // The starting state goes on immediately, before the router has rendered, so
  // the first frame the visitor sees is already dim and rises from there. The
  // alternative - waiting, then dimming - is a flash.
  root.dataset.lights = 'dim';

  // An interruption during the render window has to work too, otherwise a fast
  // click on the header lands in the dim state and stays there.
  let cancelled = false;
  const events = ['pointerdown', 'touchstart', 'keydown', 'wheel', 'scroll', 'click'];
  const options = { capture: true, passive: true };
  const abandon = () => {
    if (cancelled) return;
    cancelled = true;
    // Come up over --d-micro rather than snapping. The view may still be empty
    // at this point, but the cove behind it is not, and a gradient that jumps
    // brightness in one frame reads as a glitch.
    const micro = tokenMs('--d-micro', 120);
    if (micro > 0) {
      for (const target of lightTargets()) {
        if (typeof target.animate === 'function') {
          target.animate(LIGHT_FRAMES, { duration: micro, easing: 'linear', fill: 'none' });
        }
      }
    }
    root.removeAttribute('data-lights');
    for (const type of events) window.removeEventListener(type, abandon, options);
  };
  for (const type of events) window.addEventListener(type, abandon, options);

  const view = document.getElementById('view');
  let frames = 0;
  const waitForContent = () => {
    if (cancelled) return;
    // Give up after roughly half a second. If the first view has not rendered by
    // then something is wrong, and a dim page is the wrong way to find out.
    if (frames++ > 32 || !view) { abandon(); return; }
    if (!view.firstElementChild) { requestAnimationFrame(waitForContent); return; }
    if (!atEntrance()) { abandon(); return; }
    for (const type of events) window.removeEventListener(type, abandon, options);
    runHouseLights({ root });
  };
  requestAnimationFrame(waitForContent);
}

/* --------------------------------------------------------------------------
   Install
   ----------------------------------------------------------------------- */

let installed = false;

/**
 * Called once from app.js, before the router starts.
 *
 * @param {object} [options]
 * @param {object} [options.store]  the app store, so `seenLights` stays in sync.
 *                                  Optional: the authoritative record is
 *                                  sessionStorage, so that a reload inside the
 *                                  same tab does not replay the lights.
 * @returns {Function} teardown
 */
export function installStillness({ store = null, root = document.documentElement } = {}) {
  if (installed) return () => {};
  installed = true;

  const dispose = bag();

  if (!propertyRegistrationSupported) {
    // Not a failure, and not something to apologise for in the UI. It only means
    // the scalar is read rather than animated, and anything that wanted to
    // interpolate it should check this attribute first.
    root.dataset.registeredProperties = 'unsupported';
  }

  ensureAtmosphere();
  mirrorStillness(root);
  dispose(onStillnessChange(() => {}, root));
  dispose(installAmbientPausing(root));

  // The walk to the wall. core/transition.js installs itself on import and
  // statically imports this module for its duration tokens, so the import has to
  // be dynamic to keep the dependency acyclic. It resolves on the next microtask,
  // long before anyone can click a work. A static side-effect import in app.js
  // would be marginally tidier and is the one line this module would ask for.
  import('./transition.js').then((m) => dispose(m.installTransitions())).catch((err) => {
    console.error('[stillness] the walk could not be installed', err);
  });

  maybeRunHouseLights(root, store);

  dispose(() => {
    installed = false;
    root.removeAttribute('data-lights');
    $('.atmos')?.remove();
  });

  return dispose.dispose;
}
