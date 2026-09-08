/**
 * DOM helpers.
 *
 * Small, unsurprising, and few. There is no framework here, so these are the
 * primitives every view uses; anything that grows past a screenful belongs in
 * its own module instead.
 */

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

/**
 * Create an element with properties, dataset, attributes and children in one
 * call. `class` and `style` accept strings; anything else is set as a property
 * when one exists and as an attribute otherwise, which is what makes `aria-*`
 * and `data-*` work without a special case at every call site.
 */
export function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v == null || v === false) continue;
    if (k === 'class' || k === 'className') node.className = v;
    else if (k === 'style' && typeof v === 'object') Object.assign(node.style, v);
    else if (k === 'dataset') Object.assign(node.dataset, v);
    else if (k.startsWith('on') && typeof v === 'function') node.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k in node && k !== 'list' && k !== 'form') node[k] = v;
    else node.setAttribute(k, v === true ? '' : v);
  }
  append(node, children);
  return node;
}

function append(parent, children) {
  for (const c of children.flat(Infinity)) {
    if (c == null || c === false) continue;
    parent.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
}

/**
 * Delegated event binding.
 *
 * One listener on a container serves any number of matching descendants,
 * including ones added later. Views re-render whole regions, so per-element
 * listeners would have to be rebound constantly and would leak whenever a
 * cleanup was forgotten.
 *
 * Returns an unbind function.
 */
export function on(root, type, selector, handler, options) {
  if (typeof selector === 'function') { // on(root, type, handler)
    root.addEventListener(type, selector, handler);
    return () => root.removeEventListener(type, selector, handler);
  }
  const listener = (event) => {
    const target = event.target instanceof Element ? event.target.closest(selector) : null;
    if (target && root.contains(target)) handler(event, target);
  };
  root.addEventListener(type, listener, options);
  return () => root.removeEventListener(type, listener, options);
}

/**
 * Collects teardown functions so a view can be unmounted in one call.
 * Every mount() returns one of these; the router calls dispose() on navigation.
 */
export function bag() {
  const fns = [];
  const add = (fn) => { if (typeof fn === 'function') fns.push(fn); return fn; };
  add.dispose = () => {
    while (fns.length) {
      const fn = fns.pop();
      try { fn(); } catch (err) { console.error('teardown failed', err); }
    }
  };
  return add;
}

/** Run a callback when the element enters the viewport, once. */
export function onceVisible(target, callback, { rootMargin = '200px' } = {}) {
  if (typeof IntersectionObserver !== 'function') { callback(); return () => {}; }
  const io = new IntersectionObserver((entries) => {
    for (const e of entries) {
      if (e.isIntersecting) { io.disconnect(); callback(); }
    }
  }, { rootMargin });
  io.observe(target);
  return () => io.disconnect();
}

/**
 * Trap focus inside a container, for modal dialogs.
 *
 * Returns a restore function that both releases the trap and returns focus to
 * wherever it was - the second half is the part usually forgotten, and its
 * absence dumps a keyboard user back at the top of the document.
 */
export function trapFocus(container) {
  const previouslyFocused = document.activeElement;
  const selector = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

  const focusable = () => $$(selector, container).filter((n) => n.offsetParent !== null || n === document.activeElement);

  const onKey = (e) => {
    if (e.key !== 'Tab') return;
    const items = focusable();
    if (items.length === 0) { e.preventDefault(); return; }
    const first = items[0], last = items[items.length - 1];
    if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  };

  container.addEventListener('keydown', onKey);
  const initial = focusable()[0] || container;
  initial.focus?.();

  return () => {
    container.removeEventListener('keydown', onKey);
    if (previouslyFocused instanceof HTMLElement && document.contains(previouslyFocused)) {
      previouslyFocused.focus();
    }
  };
}

/**
 * Announce a message to assistive technology.
 *
 * A single shared live region, because several scattered ones compete and some
 * screen readers only reliably watch the first. `polite` for prices and status,
 * `assertive` only for errors that stop the user.
 *
 * The text is cleared first: repeating an identical string into a live region is
 * often not announced at all, and a price that changes from 49 to 49 after a
 * failed edit still needs to be heard.
 */
let liveRegion = null;
export function announce(message, priority = 'polite') {
  if (!liveRegion) {
    liveRegion = el('div', {
      class: 'visually-hidden',
      'aria-live': 'polite',
      'aria-atomic': 'true',
      id: 'live-region',
    });
    document.body.append(liveRegion);
  }
  liveRegion.setAttribute('aria-live', priority);
  liveRegion.textContent = '';
  // A frame's gap is enough for the change to register as a new announcement.
  requestAnimationFrame(() => { liveRegion.textContent = message; });
}

/** Debounce, for input handlers that drive expensive work. */
export function debounce(fn, ms = 120) {
  let t = null;
  const wrapped = (...args) => {
    clearTimeout(t);
    t = setTimeout(() => fn(...args), ms);
  };
  wrapped.cancel = () => clearTimeout(t);
  return wrapped;
}

/**
 * Throttle to one call per animation frame. For pointer handlers that write to
 * the DOM: running them more often than the screen refreshes is wasted work and
 * causes layout thrash.
 */
export function rafThrottle(fn) {
  let handle = 0, lastArgs = null;
  const wrapped = (...args) => {
    lastArgs = args;
    if (handle) return;
    handle = requestAnimationFrame(() => { handle = 0; fn(...lastArgs); });
  };
  /**
   * Drop the pending frame. The throttle stays USABLE afterwards.
   *
   * This used to be `queued = true` with nothing ever setting it back, which
   * did not cancel the scheduled callback and permanently latched the throttle
   * shut: every later call returned early forever. On the bench ruler, whose
   * pointerup handler calls cancel(), that meant the first drag worked and the
   * control was dead for the rest of the page's life.
   */
  wrapped.cancel = () => {
    if (handle) cancelAnimationFrame(handle);
    handle = 0;
    lastArgs = null;
  };
  /** Run any pending frame immediately instead of dropping it. */
  wrapped.flush = () => {
    if (!handle) return;
    cancelAnimationFrame(handle);
    handle = 0;
    if (lastArgs) fn(...lastArgs);
  };
  return wrapped;
}

/** Format a number for display with the user's locale grouping. */
export function num(value, decimals = 0) {
  return new Intl.NumberFormat(undefined, { minimumFractionDigits: decimals, maximumFractionDigits: decimals }).format(value);
}
