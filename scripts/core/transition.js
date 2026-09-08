/**
 * The walk to the wall.
 *
 * A visitor in the corridor sees a work at true scale. They click it, and on the
 * next route the same work hangs on the wall - bigger, centred, with its label.
 * Those two rectangles are the same object, and a site that simply replaces one
 * page with another asks the visitor to work that out for themselves.
 *
 * This module is what carries the object across. Three tiers, chosen by what the
 * browser can actually do, degrading in silence:
 *
 *   TIER 1  View Transitions. The corridor plate and the wall plate are given
 *           the same view-transition-name; the browser snapshots both and
 *           animates the group between them. motion.css strips the default
 *           cross-fade off the pair, so what is left is one rectangle moving.
 *
 *   TIER 2  FLIP. Measure the plate before the navigation, measure it after,
 *           invert the difference into a transform and play it out to identity.
 *           Same reading, one more frame of work, no API required beyond
 *           Element.animate.
 *
 *   TIER 3  Nothing. Under prefers-reduced-motion the work is simply where it
 *           is on the new page.
 *
 * THE GEOMETRY IS NOT THE EFFECT. Neither tier invents a scale, a rotation, a
 * tilt or a parallax. The corridor sizes the plate from --work-h-cm and so does
 * the wall; the difference between those two computed heights is the entire
 * animation, and it is arithmetically exact because both sides derive it from
 * the same real measurement in centimetres. Nothing here is animating a work as
 * a piece of spectacle - it is animating the fact that you have walked closer.
 *
 * ===========================================================================
 * THE MARKUP CONTRACT
 * ===========================================================================
 *
 * A view that wants to take part puts the work's slug in one or both of these
 * attributes, on BOTH sides of the navigation:
 *
 *   data-work-plate="<slug>"    the element holding the artwork itself
 *   data-work-label="<slug>"    the wall label / caption block, optional
 *
 * That is the whole contract. Nothing needs to be imported, nothing needs to be
 * called, and a view that does not use the attributes gets the ordinary
 * cross-fade of the whole page - which is a perfectly good second best rather
 * than a broken first.
 *
 * A view that renders its plate asynchronously, or that wants to be explicit,
 * can call pairWork(root, slug) from its mount().
 */

import { tokenMs, tokenEase, motionAllowed } from './stillness.js';
import { stripBase } from './router.js';

/* --------------------------------------------------------------------------
   The pairs
   ----------------------------------------------------------------------- */

const PAIRS = [
  { attr: 'data-work-plate', name: 'work-plate' },
  { attr: 'data-work-label', name: 'work-label' },
];

/** Routes that show a single work, and therefore have something to pair with. */
const WORK_PATH = /^\/works\/([^/]+)\/(?:print\/)?$/;

/** Extract the slug from a path, or null if it is not a single-work route. */
export function workSlugFor(pathname) {
  const clean = stripBase(pathname);
  const withSlash = clean.endsWith('/') ? clean : `${clean}/`;
  const match = WORK_PATH.exec(withSlash);
  return match ? decodeURIComponent(match[1]) : null;
}

/* --------------------------------------------------------------------------
   Capability
   ----------------------------------------------------------------------- */

export function supportsViewTransitions() {
  return typeof document !== 'undefined' && typeof document.startViewTransition === 'function';
}

function canAnimate() {
  return typeof Element !== 'undefined' && typeof Element.prototype.animate === 'function';
}

/**
 * 1 = view transitions, 2 = FLIP, 3 = nothing.
 * Read fresh on every navigation: a visitor can turn reduced motion on halfway
 * through a visit, and the answer has to change with them.
 */
export function tier() {
  if (!motionAllowed()) return 3;
  if (supportsViewTransitions()) return 1;
  if (canAnimate()) return 2;
  return 3;
}

/* --------------------------------------------------------------------------
   Naming
   ----------------------------------------------------------------------- */

/** Elements currently carrying a name we set, so we can always take it back. */
let tagged = [];

function tag(element, name) {
  element.style.setProperty('view-transition-name', name);
  tagged.push(element);
}

/**
 * Remove every name this module has assigned.
 *
 * Names must be unique in a document at capture time, so a name left behind on a
 * corridor plate would collide with the next walk and the browser would abandon
 * the transition entirely. Cleaning up is not tidiness here, it is correctness.
 */
export function clearMarks() {
  for (const element of tagged) {
    try { element.style.removeProperty('view-transition-name'); } catch { /* detached */ }
  }
  tagged = [];
}

/**
 * Slugs arrive from the URL bar, so a selector built from one has to be escaped.
 * The value sits inside a quoted attribute selector, which is a CSS string, so
 * the only two characters that can end it early are the quote and the backslash.
 * CSS.escape is the wrong tool here - it escapes for an identifier, not a
 * string, and over-escapes anything beginning with a digit.
 */
function escapeAttr(value) {
  return String(value).replace(/["\\]/g, '\\$&');
}

function findPaired(scope, slug) {
  const found = [];
  for (const pair of PAIRS) {
    const selector = `[${pair.attr}="${escapeAttr(slug)}"]`;
    let element = null;
    try { element = scope.querySelector(selector); } catch { element = null; }
    if (element) found.push({ element, name: pair.name });
  }
  return found;
}

/**
 * Give the elements for `slug` inside `scope` their paired names.
 *
 * Safe to call more than once and safe to call from a route's mount(): if the
 * observer below has already done it, this is a no-op.
 *
 * @returns {boolean} whether anything was named
 */
export function pairWork(scope, slug) {
  if (!scope || !slug || tier() !== 1) return false;
  const found = findPaired(scope, slug);
  for (const { element, name } of found) {
    if (element.style.getPropertyValue('view-transition-name') === name) continue;
    tag(element, name);
  }
  return found.length > 0;
}

/* --------------------------------------------------------------------------
   FLIP
   ----------------------------------------------------------------------- */

/**
 * Play one element from where it was to where it is.
 *
 * `first` is a DOMRect captured before the DOM changed. Both rects are
 * viewport-relative, which is what we want: the router resets the scroll
 * position as part of the navigation, and the visitor's eye follows what is on
 * the screen rather than what is in the document.
 *
 * @returns {Animation|null}
 */
export function flip(element, first, { duration, easing } = {}) {
  if (!element || !first || !canAnimate()) return null;
  const last = element.getBoundingClientRect();
  if (!last.width || !last.height || !first.width || !first.height) return null;

  const dx = first.left - last.left;
  const dy = first.top - last.top;
  const sx = first.width / last.width;
  const sy = first.height / last.height;

  // Sub-pixel differences are not worth a composited layer.
  if (Math.abs(dx) < 1 && Math.abs(dy) < 1 && Math.abs(sx - 1) < 0.01 && Math.abs(sy - 1) < 0.01) return null;

  return element.animate(
    [
      { transformOrigin: 'top left', transform: `translate(${dx}px, ${dy}px) scale(${sx}, ${sy})` },
      { transformOrigin: 'top left', transform: 'none' },
    ],
    {
      duration: duration ?? tokenMs('--d-walk', 620),
      easing: easing ?? tokenEase('--ease-hang', 'cubic-bezier(0.16, 1, 0.30, 1)'),
      fill: 'none',
    }
  );
}

/* --------------------------------------------------------------------------
   The walk
   ----------------------------------------------------------------------- */

let pending = null;      // { slug, tier, rects, observer, timer }

function abandon() {
  if (!pending) return;
  try { pending.observer?.disconnect(); } catch { /* already gone */ }
  clearTimeout(pending.timer);
  pending = null;
}

/**
 * Called once the new view's markup is in the document, and before the browser
 * has had a chance to paint it.
 *
 * For tier 1 this is the last moment at which a name can be given to the
 * incoming element and still be picked up by the new snapshot. For tier 2 it is
 * the "last" measurement of the FLIP.
 */
function arrive(outlet, { slug, walk, rects }) {
  const found = findPaired(outlet, slug);
  if (found.length === 0) return;    // the destination does not use the contract

  if (walk === 1) {
    for (const { element, name } of found) tag(element, name);
    // Names have to come off once the transition has finished, and this module
    // does not own the ViewTransition object - the router creates it. A timer
    // just past the longest group animation is the honest way to do that;
    // clearMarks() is also called at the start of the next walk, so a missed
    // timer can never leave a collision behind.
    setTimeout(clearMarks, tokenMs('--d-walk', 620) + 240);
    return;
  }

  if (walk === 2) {
    for (const { element, name } of found) {
      const first = rects[name];
      if (first) flip(element, first);
    }
  }
}

/**
 * Begin a walk: remember where the work is now, and arrange for the arrival.
 *
 * @param {Element} scope   where to look for the source elements (usually document)
 * @param {string} slug
 */
export function beginWalk(scope, slug) {
  clearMarks();
  abandon();

  const walk = tier();
  if (walk === 3) return;

  const outlet = document.getElementById('view');
  if (!outlet) return;

  const sources = findPaired(scope || document, slug);
  if (sources.length === 0) return;

  const rects = {};
  for (const { element, name } of sources) {
    if (walk === 1) tag(element, name);
    else rects[name] = element.getBoundingClientRect();
  }

  const observer = new MutationObserver(() => {
    // The router replaces the outlet's children in one assignment, so the first
    // childList record is the new view. This callback is a microtask, which puts
    // it after the markup has landed and before the browser takes the new
    // snapshot or paints - the only window in which either tier can act.
    const held = pending;
    if (!held) return;
    abandon();          // one navigation, one arrival
    arrive(outlet, held);
  });
  observer.observe(outlet, { childList: true });

  // If the navigation is cancelled, or the destination never renders, nothing
  // should be left behind.
  const timer = setTimeout(() => { clearMarks(); abandon(); }, 4000);

  pending = { slug, walk, rects, observer, timer };
}

/**
 * Navigate to a work, taking its plate with you.
 *
 * Link clicks are handled automatically by the listener below; this exists for
 * the places that navigate in script - a search result chosen from the index, a
 * "next work" control, a redirect after adding to the collection.
 */
export function walkTo(path, { scope = document } = {}) {
  const slug = workSlugFor(new URL(path, location.href).pathname);
  if (slug) beginWalk(scope, slug);
  const router = window.__router;
  if (router) router.navigate(path);
  else location.assign(path);
}

/* --------------------------------------------------------------------------
   Install
   ----------------------------------------------------------------------- */

/**
 * The click listener runs in the CAPTURE phase.
 *
 * The router's own listener is on the document in the bubble phase, and by the
 * time it runs the navigation is already under way. Capture is the only ordering
 * guarantee available that does not depend on which module happened to be
 * imported first.
 *
 * The guards mirror the router's exactly. Anything the router will let behave
 * like an ordinary link - a modified click, an external origin, a download, an
 * explicit target - must not be marked up for a transition that will never run.
 */
function onClickCapture(event) {
  if (event.defaultPrevented || event.button !== 0) return;
  if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;

  const link = event.target instanceof Element ? event.target.closest('a[href]') : null;
  if (!link) return;
  if (link.target && link.target !== '_self') return;
  if (link.hasAttribute('download') || link.hasAttribute('data-native')) return;
  if (link.getAttribute('rel')?.includes('external')) return;

  const href = link.getAttribute('href');
  if (!href || href.startsWith('#') || href.startsWith('mailto:') || href.startsWith('tel:')) return;

  let url;
  try { url = new URL(href, location.href); } catch { return; }
  if (url.origin !== location.origin) return;

  const slug = workSlugFor(url.pathname);
  if (!slug) { clearMarks(); abandon(); return; }

  beginWalk(document, slug);
}

let teardown = null;

/**
 * Idempotent, and returns the SAME teardown every time so that a second caller
 * can still shut the listener down rather than being handed a no-op.
 *
 * Called on import, so that a view only has to write the two attributes and
 * nothing has to be wired up anywhere. Exported as well, because a module that
 * wants to be explicit about its side effects should be able to be.
 */
export function installTransitions() {
  if (teardown) return teardown;
  if (typeof document === 'undefined') return () => {};

  document.addEventListener('click', onClickCapture, true);

  // Back/forward through the bfcache restores a page whose marks may be stale.
  const onPageShow = () => { clearMarks(); abandon(); };
  window.addEventListener('pageshow', onPageShow);

  teardown = () => {
    document.removeEventListener('click', onClickCapture, true);
    window.removeEventListener('pageshow', onPageShow);
    clearMarks();
    abandon();
    teardown = null;
  };
  return teardown;
}

if (typeof document !== 'undefined') installTransitions();
