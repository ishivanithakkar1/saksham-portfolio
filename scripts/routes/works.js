/**
 * /works/ — THE CORRIDOR.
 *
 * The signature view. Every work in the catalogue hung on one line at TRUE
 * RELATIVE SCALE, laid out horizontally, so that moving through it reads as
 * walking past a wall rather than scrolling a grid. A 200cm canvas is genuinely
 * four times the height of a 50cm study because both are sized through --cm and
 * nothing here normalises them.
 *
 * WHAT THIS FILE OWNS, AND WHAT IT BORROWS
 *
 * It owns the ROOM: the strip and its scrolling, the keyboard model, the two
 * views, the filters, and the copy. It owns nothing about how a work is drawn
 * or how a price is worked out — `plate()` from ui/hang.js draws the object and
 * `wallLabel()` from ui/wall-label.js states the ladder, and both are used
 * exactly as documented. There is deliberately no second implementation of
 * "from" in this file: wall-label.js computes those figures with the tested
 * pricing engine and says so, and a corridor caption that disagreed with the
 * wall label by a dollar would destroy the thing the site is selling.
 *
 * THE THREE DISCIPLINES, as they land here
 *
 *   PRICE AT REST. Every caption is a wall label in its `caption` variant,
 *   which carries the IDENTICAL ladder to the full card. It is in the string
 *   render() returns. Nothing is behind a hover, a click, a disclosure or a
 *   fetch, and the filters never remove a figure — only works.
 *
 *   TWO SPEEDS. The controls are a strip of 11px chrome at the top; the wall is
 *   the page. A visitor who only wants a number reads one without touching a
 *   control, and PRICE LIST is one item away in the header.
 *
 *   MONOTONIC STILLNESS. Nothing here animates a work. The only motion is the
 *   scroll the visitor performs themselves.
 *
 * THE KEYBOARD MODEL. Twenty works are twenty links, and tabbing through all of
 * them to cross the room is the failure the brief names. So the strip is a
 * composite: one tab stop in, arrow keys along the wall, Home and End to the
 * ends, Tab out. They stay real links, so middle-click, open-in-new-tab and the
 * status bar all still work.
 */

import { works as allWorks, series as allSeries } from '/data/catalogue.js';
import { html, raw } from '../lib/store.js';
import { BASE_CURRENCY } from '../lib/pricing.js';
import { $, $$, on, bag, announce } from '../core/dom.js';
import { plate, mountPlates } from '../ui/hang.js';
import { wallLabel, mountWallLabels } from '../ui/wall-label.js';

/* =============================================================================
   One work, hung
   ========================================================================== */

/**
 * A work on the wall.
 *
 * CORRIDOR: `plate()` in hang mode, which gives the work its full-height band
 * and centres it on --centre-line, with the caption variant of the wall label
 * hung in the plate's own rail. The picture is the link and the label's action
 * links are off — in a room of twenty works, sixty links would be an obstacle
 * course, and every figure they would lead to is already printed on the label.
 *
 * LIST: the work in flow at true size with the FULL card beside it, actions and
 * all. Same works, same scale, more words.
 */
export function hungMarkup(work, {
  view = 'corridor',
  currency = BASE_CURRENCY,
  units = 'cm',
  index = 0,
  priority = false,
} = {}) {
  const href = `/works/${work.slug}/`;

  if (view === 'list') {
    const art = plate(work, {
      href,
      priority,
      mode: 'flow',
      scaleBar: true,
      // The card beside it states the facts, so the alt text describes only what
      // the work looks like rather than repeating the dimensions and the price.
      altMode: 'visual',
    });
    const card = wallLabel(work, {
      variant: 'label',
      currency,
      units,
      headingLevel: 3,
      titleLink: true,
      actions: true,
    });
    return html`<li class="hung hung--row" data-slug="${work.slug}" data-index="${index}">
      <div class="hung__art">${raw(art)}</div>
      <div class="hung__card">${raw(card)}</div>
    </li>`.value;
  }

  const caption = wallLabel(work, {
    variant: 'caption',
    currency,
    units,
    headingLevel: 3,
    actions: false,
  });

  return html`<li class="hung" data-slug="${work.slug}" data-index="${index}">
    ${raw(plate(work, { href, priority, mode: 'hang', scaleBar: true, label: caption }))}
  </li>`.value;
}

/** The strip: the wall, in catalogue order. */
export function stripMarkup(list, opts = {}) {
  const { view = 'corridor', label = 'Works, in catalogue order' } = opts;
  const mode = view === 'list' ? 'list' : 'corridor';

  if (list.length === 0) {
    return html`<div class="strip-empty">
      <p class="prose">No work matches those filters. Nothing has been hidden and no
        price has changed — only the selection is empty. Clear a filter to put the
        wall back.</p>
    </div>`.value;
  }

  const items = list.map((w, i) => raw(hungMarkup(w, { ...opts, view: mode, index: i, priority: i < 2 })));
  return html`<ol class="strip strip--${mode}" data-strip data-view="${mode}"
      aria-label="${label}">${items}</ol>`.value;
}

/* =============================================================================
   Behaviour shared by the entrance, the corridor and the rooms
   ========================================================================== */

/**
 * Roving tabindex across the hung works.
 *
 * The links are `.plate__link` — the picture links written by ui/hang.js — so
 * this works identically wherever a plate is hung, and any other link in a
 * label keeps its own natural place in the tab order.
 */
function rovingTabindex(container, { axis = 'x' } = {}) {
  let links = [];
  let current = 0;
  let io = null;

  const apply = () => links.forEach((a, i) => { a.tabIndex = i === current ? 0 : -1; });

  const refresh = () => {
    links = $$('.plate__link', container);
    if (current >= links.length) current = Math.max(0, links.length - 1);
    apply();
  };

  const focusAt = (i) => {
    if (!links.length) return;
    current = Math.max(0, Math.min(links.length - 1, i));
    apply();
    const target = links[current];
    target.focus({ preventScroll: true });
    target.closest('.hung')?.scrollIntoView({
      block: axis === 'x' ? 'nearest' : 'center',
      inline: axis === 'x' ? 'center' : 'nearest',
    });
  };

  const forwardKeys = axis === 'x' ? ['ArrowRight', 'ArrowDown'] : ['ArrowDown', 'ArrowRight'];
  const backKeys = axis === 'x' ? ['ArrowLeft', 'ArrowUp'] : ['ArrowUp', 'ArrowLeft'];

  const onKey = (e) => {
    if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    if (links.indexOf(document.activeElement) === -1) return;
    const index = links.indexOf(document.activeElement);
    if (forwardKeys.includes(e.key)) { e.preventDefault(); focusAt(index + 1); }
    else if (backKeys.includes(e.key)) { e.preventDefault(); focusAt(index - 1); }
    else if (e.key === 'Home') { e.preventDefault(); focusAt(0); }
    else if (e.key === 'End') { e.preventDefault(); focusAt(links.length - 1); }
  };

  /* Whichever work is nearest the middle of the room is the one Tab should land
     on. Arriving at the wall and being thrown back to the first work would undo
     the visitor's own scrolling. */
  const observe = () => {
    io?.disconnect();
    if (typeof IntersectionObserver !== 'function') return;
    io = new IntersectionObserver((entries) => {
      if (container.contains(document.activeElement)) return;
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        const i = links.findIndex((a) => a.closest('.hung') === entry.target);
        if (i >= 0) { current = i; apply(); }
      }
    }, { root: axis === 'x' ? container : null, threshold: 0.6 });
    $$('.hung', container).forEach((item) => io.observe(item));
  };

  container.addEventListener('keydown', onKey);
  refresh();
  observe();

  return {
    refresh() { refresh(); observe(); },
    destroy() { container.removeEventListener('keydown', onKey); io?.disconnect(); },
  };
}

/**
 * A wheel mouse over a horizontal wall.
 *
 * A trackpad can already scroll sideways; a wheel mouse cannot, and on a view
 * whose only scroll is horizontal that leaves a large group of visitors stuck.
 * Vertical deltas are translated, but ONLY while the wall still has room to move
 * in that direction — at either end the event is left alone, so the rest of the
 * page is still reachable and the gesture never feels captured.
 */
function wheelToHorizontal(strip) {
  const onWheel = (e) => {
    if (e.ctrlKey) return;                        // pinch-zoom
    if (Math.abs(e.deltaY) <= Math.abs(e.deltaX)) return;
    const max = strip.scrollWidth - strip.clientWidth;
    if (max <= 1) return;
    if (strip.scrollLeft <= 0 && e.deltaY < 0) return;
    if (strip.scrollLeft >= max - 1 && e.deltaY > 0) return;
    e.preventDefault();
    strip.scrollLeft += e.deltaY;
  };
  strip.addEventListener('wheel', onWheel, { passive: false });
  return () => strip.removeEventListener('wheel', onWheel);
}

/**
 * Everything a hung view needs: the plates' own enhancements, the labels' own
 * currency switch, the keyboard model and the wheel.
 *
 * @param {HTMLElement} root
 * @param {object} opts
 * @param {object} opts.store
 * @param {Function} [opts.rerender] redraw the strip (used when the unit
 *        preference changes — currency is handled in place by the labels).
 * @returns {Function & {rebind: Function}} cleanup, with a rebind for views that
 *        replace their strip.
 */
export function mountHang(root, { store, rerender } = {}) {
  const cleanup = bag();
  let roving = null;
  let wheel = null;
  let plates = null;
  let labels = null;

  const bind = () => {
    roving?.destroy();
    wheel?.();
    plates?.();
    labels?.();
    plates = mountPlates(root);
    labels = mountWallLabels(root, { store });

    const strip = $('[data-strip]', root);
    if (!strip) { roving = null; wheel = null; return; }
    const axis = strip.dataset.view === 'list' ? 'y' : 'x';
    roving = rovingTabindex(strip, { axis });
    wheel = axis === 'x' ? wheelToHorizontal(strip) : null;
  };

  bind();
  cleanup(() => { roving?.destroy(); wheel?.(); plates?.(); labels?.(); });

  if (store && typeof rerender === 'function') {
    // Currency is rewritten in place by mountWallLabels. Units change which
    // measurement is printed first, which is markup, so that one is a redraw.
    cleanup(store.subscribe((s) => s.units, () => { rerender(); bind(); }));
  }

  return Object.assign(() => cleanup.dispose(), { rebind: bind });
}

/* =============================================================================
   Filtering — four facets, none of which hides a price
   ========================================================================== */

export const SIZE_BANDS = [
  { id: 'intimate', name: 'Intimate', note: 'to 50 cm', test: (l) => l <= 50 },
  { id: 'medium', name: 'Medium', note: '50 to 110 cm', test: (l) => l > 50 && l <= 110 },
  { id: 'large', name: 'Large', note: '110 to 180 cm', test: (l) => l > 110 && l <= 180 },
  { id: 'monumental', name: 'Monumental', note: 'over 180 cm', test: (l) => l > 180 },
];

export const AVAILABILITY = [
  { id: 'original', name: 'Original available', test: (w) => Boolean(w.original?.available) },
  { id: 'numbered', name: 'Numbered edition', test: (w) => w.edition?.size != null },
  { id: 'open', name: 'Open edition', test: (w) => w.edition?.size == null },
];

export const ORIENTATIONS = [
  { id: 'portrait', name: 'Portrait', test: (w) => w.dimensionsCm.height > w.dimensionsCm.width * 1.04 },
  { id: 'landscape', name: 'Landscape', test: (w) => w.dimensionsCm.width > w.dimensionsCm.height * 1.04 },
  { id: 'square', name: 'Square', test: (w) => Math.abs(1 - w.dimensionsCm.width / w.dimensionsCm.height) <= 0.04 },
];

const longEdge = (w) => Math.max(w.dimensionsCm.width, w.dimensionsCm.height);

function matches(work, state, { skip = null } = {}) {
  if (skip !== 'series' && state.series.length && !state.series.includes(work.seriesId)) return false;
  if (skip !== 'availability' && state.availability !== 'any') {
    const rule = AVAILABILITY.find((a) => a.id === state.availability);
    if (rule && !rule.test(work)) return false;
  }
  if (skip !== 'size' && state.size !== 'any') {
    const band = SIZE_BANDS.find((b) => b.id === state.size);
    if (band && !band.test(longEdge(work))) return false;
  }
  if (skip !== 'orientation' && state.orientation !== 'any') {
    const rule = ORIENTATIONS.find((o) => o.id === state.orientation);
    if (rule && !rule.test(work)) return false;
  }
  return true;
}

export const filterWorks = (state) => allWorks.filter((w) => matches(w, state));

/** How many works an option would leave, given every OTHER facet. */
function facetCount(state, facet, predicate) {
  return allWorks.filter((w) => matches(w, state, { skip: facet }) && predicate(w)).length;
}

function readState(query) {
  const series = (query.get('series') || '')
    .split(',').map((s) => s.trim()).filter((s) => allSeries.some((x) => x.id === s));
  const one = (key, allowed) => {
    const v = (query.get(key) || 'any').trim();
    return allowed.includes(v) ? v : 'any';
  };
  return {
    series,
    availability: one('availability', AVAILABILITY.map((a) => a.id)),
    size: one('size', SIZE_BANDS.map((b) => b.id)),
    orientation: one('orientation', ORIENTATIONS.map((o) => o.id)),
    view: query.get('view') === 'list' ? 'list' : (query.get('view') === 'corridor' ? 'corridor' : null),
  };
}

function toQuery(state) {
  const q = new URLSearchParams();
  if (state.series.length) q.set('series', state.series.join(','));
  if (state.availability !== 'any') q.set('availability', state.availability);
  if (state.size !== 'any') q.set('size', state.size);
  if (state.orientation !== 'any') q.set('orientation', state.orientation);
  if (state.view === 'list') q.set('view', 'list');
  const s = q.toString();
  return s ? `?${s}` : '';
}

function summarise(state, count) {
  const parts = [];
  if (state.series.length) {
    parts.push(state.series.map((id) => allSeries.find((s) => s.id === id)?.name || id).join(', '));
  }
  if (state.availability !== 'any') parts.push(AVAILABILITY.find((a) => a.id === state.availability).name.toLowerCase());
  if (state.size !== 'any') parts.push(`${SIZE_BANDS.find((b) => b.id === state.size).name.toLowerCase()} scale`);
  if (state.orientation !== 'any') parts.push(ORIENTATIONS.find((o) => o.id === state.orientation).name.toLowerCase());
  return `${count} of ${allWorks.length} works — ${parts.length ? parts.join(' · ') : 'everything'}`;
}

/* =============================================================================
   The controls
   ========================================================================== */

function option(type, name, value, text, count, checked, note) {
  return html`<label class="wall-filters__opt${count === 0 ? ' wall-filters__opt--empty' : ''}">
    <input type="${type}" name="${name}" value="${value}"${raw(checked ? ' checked' : '')}>
    <span class="wall-filters__opt-name">${text}${note ? html` <span class="wall-filters__opt-note">${note}</span>` : raw('')}</span>
    <span class="wall-filters__opt-count num" aria-hidden="true">${count}</span>
    <span class="visually-hidden">, ${count} work${count === 1 ? '' : 's'}</span>
  </label>`;
}

function filtersMarkup(state) {
  const seriesOpts = allSeries.map((s) => option(
    'checkbox', 'series', s.id, s.name,
    facetCount(state, 'series', (w) => w.seriesId === s.id),
    state.series.includes(s.id),
  ));

  const group = (facet, list, testOf) => [
    option('radio', facet, 'any', 'Any', facetCount(state, facet, () => true), state[facet] === 'any'),
    ...list.map((item) => option(
      'radio', facet, item.id, item.name,
      facetCount(state, facet, testOf(item)), state[facet] === item.id, item.note,
    )),
  ];

  return html`<form class="wall-filters" id="works-filters" data-filters hidden>
    <fieldset class="wall-filters__group">
      <legend class="label">Series</legend>
      <div class="wall-filters__opts">${seriesOpts}</div>
    </fieldset>
    <fieldset class="wall-filters__group">
      <legend class="label">Availability</legend>
      <div class="wall-filters__opts">${group('availability', AVAILABILITY, (a) => a.test)}</div>
    </fieldset>
    <fieldset class="wall-filters__group">
      <legend class="label">Size, long edge</legend>
      <div class="wall-filters__opts">${group('size', SIZE_BANDS, (b) => (w) => b.test(longEdge(w)))}</div>
    </fieldset>
    <fieldset class="wall-filters__group">
      <legend class="label">Orientation</legend>
      <div class="wall-filters__opts">${group('orientation', ORIENTATIONS, (o) => o.test)}</div>
    </fieldset>
    <div class="wall-filters__actions">
      <button type="button" class="wall-filters__clear" data-clear>Clear filters</button>
      <p class="wall-filters__note">Filtering changes which works are on the wall. It never
        hides a figure: every price is printed on every label, filtered or not.</p>
    </div>
  </form>`;
}

/* =============================================================================
   The page
   ========================================================================== */

function pageMarkup(state, { currency, units }) {
  const list = filterWorks(state);
  const view = state.view === 'list' ? 'list' : 'corridor';

  return html`<section class="corridor" data-corridor data-view="${view}">
    <header class="corridor__head">
      <div class="corridor__heading">
        <h1 class="corridor__title">The wall</h1>
        <p class="corridor__orient">Every work at true relative scale, on one line, with
          the price on the label.
          <span class="corridor__hint">Arrow keys move along the wall; Home and End reach its ends.</span></p>
      </div>

      <div class="corridor__controls">
        <div class="viewpick" role="radiogroup" aria-label="How the works are shown" data-viewpick>
          <button type="button" class="viewpick__opt" role="radio" data-view-choice="corridor"
            aria-checked="${view === 'corridor' ? 'true' : 'false'}"
            tabindex="${view === 'corridor' ? '0' : '-1'}">Corridor</button>
          <button type="button" class="viewpick__opt" role="radio" data-view-choice="list"
            aria-checked="${view === 'list' ? 'true' : 'false'}"
            tabindex="${view === 'list' ? '0' : '-1'}">List</button>
        </div>

        <button type="button" class="corridor__filters-toggle" data-filters-toggle
          aria-expanded="false" aria-controls="works-filters">Filters</button>

        <p class="corridor__count" data-count aria-live="polite">${summarise(state, list.length)}</p>
      </div>

      ${filtersMarkup(state)}
    </header>

    <div class="corridor__wall">
      ${raw(stripMarkup(list, { view, currency, units }))}
    </div>
  </section>`.value;
}

export default {
  id: 'works',
  pattern: '/works/',
  room: 'gallery',
  title: 'Works',
  description: (ctx) => {
    const n = filterWorks(readState(ctx.query)).length;
    return `${n} works by Saksham, hung at true scale, each with its original, edition and licence price on the label.`;
  },

  render(ctx) {
    const { currency = BASE_CURRENCY, units = 'cm', worksView } = ctx.store.get();
    const state = readState(ctx.query);
    // A shared link opens as it was shared; otherwise the visitor's own last
    // choice stands.
    if (state.view === null) state.view = worksView === 'list' ? 'list' : 'corridor';
    return pageMarkup(state, { currency, units });
  },

  mount(root, ctx) {
    const cleanup = bag();
    const store = ctx.store;
    const state = readState(ctx.query);
    if (state.view === null) state.view = store.get().worksView === 'list' ? 'list' : 'corridor';

    const wall = $('.corridor__wall', root);
    const section = $('[data-corridor]', root);
    const countEl = $('[data-count]', root);
    const toggle = $('[data-filters-toggle]', root);
    const form = $('[data-filters]', root);

    let hang = null;

    const draw = ({ announceCount = false } = {}) => {
      const { currency = BASE_CURRENCY, units = 'cm' } = store.get();
      const list = filterWorks(state);
      wall.innerHTML = stripMarkup(list, { view: state.view, currency, units });
      if (countEl) countEl.textContent = summarise(state, list.length);
      hang?.rebind?.();
      if (announceCount) {
        announce(list.length === 0
          ? 'No works match those filters.'
          : `${list.length} work${list.length === 1 ? '' : 's'} shown.`);
      }
    };

    hang = mountHang(root, { store, rerender: () => draw() });
    cleanup(hang);

    /* --- the URL is the filter state --------------------------------------
       history.replaceState rather than router.navigate: navigating would tear
       the view down and rebuild it, losing the open filter panel and the focus
       inside it. The URL still ends up linkable, which is the whole point of
       putting the filters there. */
    const syncUrl = () => {
      const url = `${location.pathname}${toQuery(state)}`;
      history.replaceState({ path: url }, '', url);
    };

    /* --- the view toggle: an ARIA radiogroup with roving tabindex ---------- */
    const setView = (next, { moveFocus = false } = {}) => {
      if (next !== 'corridor' && next !== 'list') return;
      const changed = next !== state.view;
      state.view = next;
      store.set({ worksView: next });
      if (section) section.dataset.view = next;
      $$('[data-view-choice]', root).forEach((btn) => {
        const chosen = btn.dataset.viewChoice === next;
        btn.setAttribute('aria-checked', chosen ? 'true' : 'false');
        btn.tabIndex = chosen ? 0 : -1;
        if (chosen && moveFocus) btn.focus();
      });
      if (!changed) return;
      syncUrl();
      draw();
      announce(next === 'list'
        ? 'List view. The full wall label for each work, still at true scale.'
        : 'Corridor view. Arrow keys move along the wall.');
    };

    cleanup(on(root, 'click', '[data-view-choice]', (e, btn) => {
      e.preventDefault();
      setView(btn.dataset.viewChoice);
    }));

    cleanup(on(root, 'keydown', '[data-viewpick]', (e) => {
      if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(e.key)) return;
      const opts = $$('[data-view-choice]', root);
      const i = opts.indexOf(document.activeElement);
      if (i === -1) return;
      e.preventDefault();
      let n;
      if (e.key === 'Home') n = 0;
      else if (e.key === 'End') n = opts.length - 1;
      else {
        const forward = e.key === 'ArrowRight' || e.key === 'ArrowDown';
        n = (i + (forward ? 1 : opts.length - 1)) % opts.length;
      }
      setView(opts[n].dataset.viewChoice, { moveFocus: true });
    }));

    /* --- the filters ------------------------------------------------------ */
    if (toggle && form) {
      // Counts are rewritten in place rather than by redrawing the panel, so the
      // control the visitor just used keeps its focus.
      const updateCounts = () => {
        const write = (input, n) => {
          const label = input.closest('.wall-filters__opt');
          if (!label) return;
          const count = $('.wall-filters__opt-count', label);
          const spoken = $('.visually-hidden', label);
          if (count) count.textContent = String(n);
          if (spoken) spoken.textContent = `, ${n} work${n === 1 ? '' : 's'}`;
          label.classList.toggle('wall-filters__opt--empty', n === 0);
        };
        $$('input[name="series"]', form).forEach((i) =>
          write(i, facetCount(state, 'series', (w) => w.seriesId === i.value)));
        const single = (facet, list, testOf) => $$(`input[name="${facet}"]`, form).forEach((i) => {
          const item = list.find((x) => x.id === i.value);
          write(i, facetCount(state, facet, item ? testOf(item) : () => true));
        });
        single('availability', AVAILABILITY, (a) => a.test);
        single('size', SIZE_BANDS, (b) => (w) => b.test(longEdge(w)));
        single('orientation', ORIENTATIONS, (o) => o.test);
      };

      cleanup(on(toggle, 'click', () => {
        const open = toggle.getAttribute('aria-expanded') === 'true';
        toggle.setAttribute('aria-expanded', open ? 'false' : 'true');
        form.hidden = open;
        if (!open) $('input', form)?.focus();
      }));

      cleanup(on(form, 'change', () => {
        state.series = $$('input[name="series"]:checked', form).map((i) => i.value);
        state.availability = $('input[name="availability"]:checked', form)?.value || 'any';
        state.size = $('input[name="size"]:checked', form)?.value || 'any';
        state.orientation = $('input[name="orientation"]:checked', form)?.value || 'any';
        syncUrl();
        draw({ announceCount: true });
        updateCounts();
      }));

      cleanup(on(form, 'click', '[data-clear]', () => {
        state.series = [];
        state.availability = 'any';
        state.size = 'any';
        state.orientation = 'any';
        $$('input[type="checkbox"]', form).forEach((i) => { i.checked = false; });
        $$('input[value="any"]', form).forEach((i) => { i.checked = true; });
        syncUrl();
        draw({ announceCount: true });
        updateCounts();
        toggle.focus();
      }));

      // Escape closes the panel from inside it, and focus goes back to the
      // control that opened it rather than to the top of the document.
      cleanup(on(form, 'keydown', (e) => {
        if (e.key !== 'Escape') return;
        toggle.setAttribute('aria-expanded', 'false');
        form.hidden = true;
        toggle.focus();
      }));
    }

    return () => cleanup.dispose();
  },
};
