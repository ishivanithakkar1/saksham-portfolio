/**
 * The router.
 *
 * History-API routing with clean paths, so /works/drift-1/ is a real URL that
 * can be linked, shared and bookmarked. On a static host there is no file at
 * that path, so the host is configured to serve index.html for anything that is
 * not a real file (see _redirects, netlify.toml, 404.html and serve.js) and this
 * router takes over from there.
 *
 * =============================================================================
 * THE ROUTE CONTRACT
 * =============================================================================
 *
 * A route module default-exports one object:
 *
 *   export default {
 *     id:      'work',                     // unique, stable
 *     pattern: '/works/:slug/',            // :param segments, '*' tail
 *     room:    'gallery',                  // sets --stillness; see tokens.css
 *     title:   (ctx) => 'Drift no. 1',     // document title, string or function
 *     description: (ctx) => '...',         // meta description
 *
 *     // Return the view's markup. MUST be pure - no DOM access, no side
 *     // effects - because it also runs during prerendering.
 *     render(ctx) { return '<h1>...</h1>'; },
 *
 *     // Wire up behaviour once the markup is in the document. Return a cleanup
 *     // function, or use the `bag` helper. Optional.
 *     mount(root, ctx) { return () => {}; },
 *   };
 *
 * ctx = { params, query, path, store, signal }
 *
 *   params  matched path parameters
 *   query   URLSearchParams
 *   signal  an AbortSignal, aborted if the user navigates away mid-render;
 *           anything async MUST check it
 *
 * =============================================================================
 * THREE THINGS THIS GETS RIGHT
 * =============================================================================
 *
 * FOCUS. On navigation, browsers move focus to the top of the new document.
 * A client-side router does not, so without deliberate handling a keyboard or
 * screen-reader user clicks a link and focus stays where it was - on a link that
 * no longer exists. Focus moves to the new view's heading, and the route change
 * is announced.
 *
 * SCROLL. The browser restores scroll on back/forward for real navigations.
 * Here it has to be recorded per history entry and restored by hand, or going
 * back to a long catalogue dumps the visitor at the top.
 *
 * BASE PATH. Deployed under a subdirectory (GitHub Pages project sites), every
 * absolute path would break. The base is detected once and stripped from
 * incoming paths and added to outgoing ones.
 */

import { announce } from './dom.js';

/** Detected once from the <base> tag, if the deploy set one. */
const BASE = (() => {
  const tag = document.querySelector('base[href]');
  if (!tag) return '';
  try {
    const p = new URL(tag.href, location.origin).pathname;
    return p.endsWith('/') ? p.slice(0, -1) : p;
  } catch { return ''; }
})();

export const withBase = (path) => (BASE && !path.startsWith(BASE) ? BASE + path : path);
export const stripBase = (path) => (BASE && path.startsWith(BASE) ? path.slice(BASE.length) || '/' : path);

/**
 * Compile '/works/:slug/' into a matcher.
 *
 * Deliberately tiny. A general-purpose path-to-regexp would be more capable and
 * would also be a dependency, and this site's routes are all one of three
 * shapes: literal, one parameter, or a tail.
 */
function compile(pattern) {
  const names = [];
  const source = pattern
    .replace(/\/+$/, '')
    .split('/')
    .map((seg) => {
      if (seg === '*') { names.push('rest'); return '(?:/(.*))?'; }
      if (seg.startsWith(':')) { names.push(seg.slice(1)); return '/([^/]+)'; }
      return seg ? `/${seg.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}` : '';
    })
    .join('');
  // Trailing slash is optional on the way in and canonical on the way out.
  return { re: new RegExp(`^${source || '/'}/?$`), names };
}

export function createRouter({ routes, outlet, store, onBeforeNavigate, onAfterNavigate, notFound }) {
  const compiled = routes.map((r) => ({ route: r, ...compile(r.pattern) }));
  const scrollPositions = new Map();

  let current = null;       // { route, ctx, cleanup }
  let controller = null;    // AbortController for the in-flight render
  let navToken = 0;

  function resolve(path) {
    const clean = stripBase(path.split('?')[0].split('#')[0]);
    for (const c of compiled) {
      const m = c.re.exec(clean.replace(/\/+$/, '') || '/');
      if (!m) continue;
      const params = {};
      c.names.forEach((n, i) => {
        const v = m[i + 1];
        params[n] = v == null ? '' : decodeURIComponent(v);
      });
      return { route: c.route, params };
    }
    return null;
  }

  /** Where should focus land, and what should be announced? */
  function focusView(root, title) {
    const heading = root.querySelector('h1, [data-focus-target]');
    const target = heading || root;
    if (!target.hasAttribute('tabindex')) target.setAttribute('tabindex', '-1');
    // preventScroll, because the scroll position is restored separately and the
    // two fighting each other produces a visible jump.
    target.focus({ preventScroll: true });
    announce(title ? `${title}. Page loaded.` : 'Page loaded.');
  }

  async function run(path, { replace = false, restoreScroll = null, initial = false } = {}) {
    const token = ++navToken;
    const match = resolve(path) || (notFound ? { route: notFound, params: {} } : null);
    if (!match) { location.href = path; return; }

    if (onBeforeNavigate) {
      const proceed = await onBeforeNavigate(match, current);
      if (proceed === false || token !== navToken) return;
    }

    // Abandon any render still in flight for the previous destination.
    controller?.abort();
    controller = new AbortController();

    const url = new URL(path, location.origin);
    const ctx = {
      params: match.params,
      query: url.searchParams,
      path: stripBase(url.pathname),
      store,
      signal: controller.signal,
    };

    const resolveText = (v) => (typeof v === 'function' ? v(ctx) : v);

    let markup;
    try {
      markup = await match.route.render(ctx);
    } catch (err) {
      if (ctx.signal.aborted || token !== navToken) return;
      console.error(`route "${match.route.id}" failed to render`, err);
      markup = `<section class="pad"><h1 class="title">Something went wrong</h1>
        <p class="prose">This page could not be built. The rest of the site is unaffected.</p>
        <p class="prose"><a href="${withBase('/')}">Return to the entrance</a></p></section>`;
    }
    if (token !== navToken) return;   // a newer navigation won while we waited

    // Record where we were, so Back returns to it.
    if (current && !initial) scrollPositions.set(location.href, window.scrollY);

    // Tear the old view down only once the new markup is ready, so a failed
    // render never leaves a blank page.
    try { current?.cleanup?.(); } catch (err) { console.error('view cleanup failed', err); }

    outlet.innerHTML = markup;

    const title = resolveText(match.route.title) || 'Saksham';
    document.title = title === 'Saksham' ? 'Saksham' : `${title} — Saksham`;
    setMeta('description', resolveText(match.route.description) || '');
    setCanonical(url.pathname);

    // The room drives --stillness: galleries keep their atmosphere, the
    // commercial rooms shed it entirely.
    document.documentElement.dataset.room = match.route.room || 'gallery';

    let cleanup = null;
    try {
      cleanup = match.route.mount?.(outlet, ctx) || null;
    } catch (err) {
      console.error(`route "${match.route.id}" failed to mount`, err);
    }
    current = { route: match.route, ctx, cleanup };

    if (restoreScroll != null) window.scrollTo(0, restoreScroll);
    else if (!initial) window.scrollTo(0, 0);

    if (!initial) focusView(outlet, title);
    onAfterNavigate?.(match, ctx);
  }

  /**
   * Navigate, with a cross-document-style View Transition where supported.
   *
   * The API is progressive: where it is missing the callback simply runs, and
   * the site works identically without the animation.
   */
  async function navigate(path, opts = {}) {
    const full = withBase(path);
    if (!opts.replace && full === location.pathname + location.search) return;

    const commit = () => {
      if (opts.replace) history.replaceState({ path: full }, '', full);
      else history.pushState({ path: full }, '', full);
      return run(full, opts);
    };

    const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (!document.startViewTransition || reduced || opts.instant) {
      await commit();
      return;
    }
    // startViewTransition takes a snapshot, runs the callback, then cross-fades
    // between the old and new frames, matching any element pairs that share a
    // view-transition-name. That pairing is what lets a work glide from the
    // corridor to the wall instead of being replaced.
    const transition = document.startViewTransition(commit);
    try { await transition.finished; } catch { /* interrupted by another navigation */ }
  }

  function setMeta(name, content) {
    let tag = document.querySelector(`meta[name="${name}"]`);
    if (!tag) {
      tag = document.createElement('meta');
      tag.setAttribute('name', name);
      document.head.append(tag);
    }
    tag.setAttribute('content', content);
  }

  function setCanonical(pathname) {
    let link = document.querySelector('link[rel="canonical"]');
    if (!link) {
      link = document.createElement('link');
      link.rel = 'canonical';
      document.head.append(link);
    }
    link.href = new URL(pathname, location.origin).href;
  }

  /**
   * Intercept in-app link clicks.
   *
   * Everything that should still behave like a normal link is allowed through:
   * modified clicks (new tab), external origins, downloads, explicit targets,
   * and anything opting out with data-native.
   */
  function onClick(event) {
    if (event.defaultPrevented || event.button !== 0) return;
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const link = event.target.closest?.('a[href]');
    if (!link) return;
    if (link.target && link.target !== '_self') return;
    if (link.hasAttribute('download') || link.hasAttribute('data-native')) return;
    if (link.getAttribute('rel')?.includes('external')) return;

    const href = link.getAttribute('href');
    if (!href || href.startsWith('#') || href.startsWith('mailto:') || href.startsWith('tel:')) return;

    const url = new URL(href, location.href);
    if (url.origin !== location.origin) return;

    event.preventDefault();
    navigate(url.pathname + url.search);
  }

  function onPopState() {
    const restore = scrollPositions.get(location.href) ?? 0;
    run(location.pathname + location.search, { restoreScroll: restore });
  }

  return {
    start() {
      document.addEventListener('click', onClick);
      window.addEventListener('popstate', onPopState);
      history.replaceState({ path: location.pathname }, '', location.pathname + location.search);
      return run(location.pathname + location.search, { initial: true });
    },
    navigate,
    resolve,
    current: () => current,
    stop() {
      document.removeEventListener('click', onClick);
      window.removeEventListener('popstate', onPopState);
      controller?.abort();
      current?.cleanup?.();
    },
  };
}
