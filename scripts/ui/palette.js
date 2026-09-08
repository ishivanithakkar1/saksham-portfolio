/**
 * THE INDEX — Cmd-K / Ctrl-K.
 *
 * A registrar's index, not a fuzzy toy. It answers three questions and nothing
 * else: where is that work, what does it cost, and how do I get to that page.
 *
 * WHY IT SHOWS PRICES
 * Because this site never hides one. An index that lists twenty works without
 * their prices would be the one place on the site where a buyer has to click to
 * find out, and the whole discipline would be broken by the search box.
 *
 * WHY IT INDEXES ROUTES TOO
 * Cmd-K is the fastest navigation on any site that has it. Typing "checkout" and
 * pressing Enter should go to Consignment, not return no results because the
 * word "checkout" does not appear in a painting's title.
 *
 * THE ARIA, IN FULL (APG combobox with listbox popup)
 *   input   role="combobox", aria-expanded, aria-controls, aria-autocomplete
 *           ="list", aria-activedescendant pointing at the active option
 *   list    role="listbox" with an accessible name
 *   option  role="option", aria-selected, a stable id
 * Focus never leaves the input. The active option is moved with the arrow keys
 * and reported through aria-activedescendant, which is what lets a screen reader
 * read the option while the caret stays where the user is typing.
 *
 * Focus is trapped while the dialog is open and restored to whatever opened it
 * when it closes. Because aria-modal hides the rest of the document from
 * assistive technology, the result count is announced by a role="status" region
 * INSIDE the dialog rather than by the shared live region, which would be
 * outside it and therefore silent.
 */

import { html, raw } from '../lib/store.js';
import { search, tokenize, highlight, indexEntries } from '../core/search.js';
import { formatMoney, convert, CURRENCIES, BASE_CURRENCY } from '../lib/pricing.js';
import { $, el, on, bag, trapFocus } from '../core/dom.js';

/**
 * The single open instance. Opening the index twice must not stack two dialogs,
 * and the second Cmd-K should feel like a no-op with the caret already waiting.
 */
let current = null;

const LIST_ID = 'index-listbox';
const INPUT_ID = 'index-input';
const optionId = (i) => `index-option-${i}`;

const KIND_LABEL = { work: 'Work', room: 'Room', page: 'Page' };

// ---------------------------------------------------------------------------
// Prices on a result row
// ---------------------------------------------------------------------------

function money(baseMinor, currency) {
  if (baseMinor == null) return null;
  const target = CURRENCIES[currency] ? currency : BASE_CURRENCY;
  return formatMoney(target === BASE_CURRENCY ? baseMinor : convert(baseMinor, target), target);
}

/**
 * The whole ladder for one result, in one line. Never abbreviated to a single
 * "from" figure: the three prices are three different products.
 */
function priceLine(entry, currency) {
  if (entry.kind === 'work') {
    const l = entry.ladder;
    const parts = [];
    parts.push(l.original.available && l.original.minor != null
      ? `Original ${money(l.original.minor, currency)}`
      : 'Original placed');
    if (l.print.soldOut) parts.push('Edition complete');
    else if (l.print.minor != null) parts.push(`prints from ${money(l.print.minor, currency)}`);
    if (l.licence.minor != null) parts.push(`licence from ${money(l.licence.minor, currency)}`);
    return parts.join(' · ');
  }

  if (entry.kind === 'room') {
    const priced = (entry.works || [])
      .filter((w) => w.original?.available)
      .map((w) => w.original.minor);
    const count = (entry.works || []).length;
    const base = `${count} work${count === 1 ? '' : 's'}`;
    return priced.length ? `${base} · originals from ${money(Math.min(...priced), currency)}` : base;
  }

  return '';
}

// ---------------------------------------------------------------------------
// Result ordering when nothing has been typed
// ---------------------------------------------------------------------------

/**
 * An empty query is not "no results", it is "the index".
 *
 * Order: what you were just looking at, then the pages (because an empty query
 * usually means navigation), then the rooms, then everything else. Recently
 * viewed comes first because the commonest reason to open the index twice in a
 * minute is to go back to the thing you just left.
 */
function defaultOrder(entries, recentSlugs) {
  const byId = new Map(entries.map((e) => [e.id, e]));
  const out = [];
  const taken = new Set();
  const push = (entry) => { if (entry && !taken.has(entry.id)) { taken.add(entry.id); out.push(entry); } };

  for (const slug of (recentSlugs || []).slice(0, 5)) push(byId.get(`work:${slug}`));
  for (const e of entries) if (e.kind === 'page') push(e);
  for (const e of entries) if (e.kind === 'room') push(e);
  for (const e of entries) push(e);
  return out;
}

// ---------------------------------------------------------------------------
// Markup
// ---------------------------------------------------------------------------

function optionMarkup(entry, i, tokens, currency, active) {
  const prices = priceLine(entry, currency);
  return html`<li role="option"
    id="${optionId(i)}"
    class="index__opt"
    aria-selected="${active ? 'true' : 'false'}"
    data-i="${i}"
    data-href="${entry.href}">
    <span class="index__kind label">${KIND_LABEL[entry.kind] || entry.kind}</span>
    <span class="index__name">${highlight(entry.title, tokens)}</span>
    <span class="index__meta">${highlight(entry.subtitle || '', tokens)}</span>
    ${prices ? html`<span class="index__price price">${prices}</span>` : html`<span class="index__price"></span>`}
  </li>`;
}

function listMarkup(entries, tokens, currency, activeIndex) {
  if (entries.length === 0) {
    return html`<li class="index__none" role="presentation">
      Nothing in the catalogue matches. Try a series, a year, a colour, or a page —
      &ldquo;drift&rdquo;, &ldquo;2023&rdquo;, &ldquo;rust&rdquo;, &ldquo;checkout&rdquo;.
    </li>`;
  }
  return raw(entries.map((e, i) => optionMarkup(e, i, tokens, currency, i === activeIndex).value).join(''));
}

function shellMarkup() {
  return html`<div class="index" role="dialog" aria-modal="true" aria-labelledby="index-title" data-index>
    <div class="index__head">
      <h2 class="label index__h" id="index-title">Index</h2>
      <p class="index__hint" aria-hidden="true"><kbd>↑</kbd><kbd>↓</kbd> move · <kbd>↵</kbd> open · <kbd>esc</kbd> close</p>
    </div>

    <label class="visually-hidden" for="${INPUT_ID}">Search works, rooms and pages</label>
    <input
      id="${INPUT_ID}"
      class="index__input"
      type="text"
      role="combobox"
      aria-expanded="true"
      aria-controls="${LIST_ID}"
      aria-autocomplete="list"
      aria-activedescendant=""
      autocomplete="off"
      autocapitalize="off"
      autocorrect="off"
      spellcheck="false"
      placeholder="Title, series, year, colour, or a page">

    <p class="index__status" role="status" data-status></p>

    <ul class="index__list" id="${LIST_ID}" role="listbox" aria-label="Results" data-list></ul>

    <p class="index__foot">
      Every price here is the current one. Prints and licences are configured on
      each work&rsquo;s bench; the full table is the <a href="/catalogue/">price list</a>.
    </p>
  </div>`;
}

// ---------------------------------------------------------------------------
// open
// ---------------------------------------------------------------------------

/**
 * Open the index. Safe to call repeatedly: a second call focuses and selects the
 * existing input rather than building a second dialog.
 *
 * @param {object} opts
 * @param {object} [opts.store]   the app store, for currency and recently viewed
 * @param {object} [opts.router]  the router; falls back to window.__router
 * @returns {{close: Function, focus: Function, element: HTMLElement}}
 */
export function openIndex({ store, router } = {}) {
  if (current) { current.focus(); return current; }

  const settings = store ? store.get() : {};
  const currency = CURRENCIES[settings.currency] ? settings.currency : BASE_CURRENCY;
  const recent = Array.isArray(settings.recentlyViewed) ? settings.recentlyViewed : [];
  const entries = indexEntries();

  const veil = el('div', { class: 'index-veil', 'data-index-veil': '' });
  veil.innerHTML = shellMarkup().value;
  document.body.append(veil);
  document.documentElement.dataset.indexOpen = 'true';

  const dialog = $('[data-index]', veil);
  const input = $(`#${INPUT_ID}`, veil);
  const list = $('[data-list]', veil);
  const status = $('[data-status]', veil);

  const cleanup = bag();
  let results = defaultOrder(entries, recent);
  let tokens = [];
  let active = 0;

  // --- painting -----------------------------------------------------------

  function paint({ announceCount = true } = {}) {
    active = results.length === 0 ? -1 : Math.min(Math.max(active, 0), results.length - 1);
    list.innerHTML = listMarkup(results, tokens, currency, active).value;
    input.setAttribute('aria-expanded', results.length > 0 ? 'true' : 'false');
    input.setAttribute('aria-activedescendant', active >= 0 ? optionId(active) : '');
    if (announceCount) {
      status.textContent = results.length === 0
        ? 'No results.'
        : `${results.length} result${results.length === 1 ? '' : 's'}.`;
    }
    scrollActiveIntoView();
  }

  function scrollActiveIntoView() {
    if (active < 0) return;
    const node = $(`#${optionId(active)}`, list);
    node?.scrollIntoView({ block: 'nearest' });
  }

  function setActive(next, { scroll = true } = {}) {
    if (results.length === 0) return;
    const previous = active;
    active = (next + results.length) % results.length;
    if (previous === active) return;
    const before = $(`#${optionId(previous)}`, list);
    const after = $(`#${optionId(active)}`, list);
    before?.setAttribute('aria-selected', 'false');
    after?.setAttribute('aria-selected', 'true');
    input.setAttribute('aria-activedescendant', optionId(active));
    if (scroll) scrollActiveIntoView();
  }

  // --- searching ----------------------------------------------------------

  function runQuery(value) {
    tokens = tokenize(value);
    results = tokens.length === 0
      ? defaultOrder(entries, recent)
      : search(value, { entries }).map((hit) => hit.entry);
    active = 0;
    paint();
  }

  // --- navigating ---------------------------------------------------------

  function go(entry) {
    if (!entry) return;
    close();
    const navigate = router?.navigate || window.__router?.navigate;
    if (typeof navigate === 'function') navigate(entry.href);
    else location.assign(entry.href);
  }

  // --- closing ------------------------------------------------------------

  let releaseFocus = null;
  let closed = false;

  function close() {
    if (closed) return;
    closed = true;
    cleanup.dispose();
    // Order matters: return focus before the dialog leaves the document, or the
    // browser will have already dropped focus to <body> and the restore is a
    // no-op for anyone watching the focus ring.
    try { releaseFocus?.(); } catch { /* the opener is gone; nothing to restore to */ }
    veil.remove();
    delete document.documentElement.dataset.indexOpen;
    if (current && current.element === veil) current = null;
  }

  // --- events -------------------------------------------------------------

  cleanup(on(input, 'input', () => runQuery(input.value)));

  cleanup(on(dialog, 'keydown', (event) => {
    switch (event.key) {
      case 'ArrowDown':
        event.preventDefault();
        setActive(active + 1);
        break;
      case 'ArrowUp':
        event.preventDefault();
        setActive(active - 1);
        break;
      case 'PageDown':
        event.preventDefault();
        setActive(Math.min(active + 8, results.length - 1));
        break;
      case 'PageUp':
        event.preventDefault();
        setActive(Math.max(active - 8, 0));
        break;
      case 'Enter':
        event.preventDefault();
        go(results[active >= 0 ? active : 0]);
        break;
      case 'Escape':
        event.preventDefault();
        close();
        break;
      default:
        break;
    }
  }));

  // Clicking an option. mousedown would fire before the input loses focus, but
  // click is what a pointer user's assistive software and their muscle memory
  // both expect, and focus is trapped in here anyway.
  cleanup(on(list, 'click', '[data-href]', (event, option) => {
    event.preventDefault();
    go(results[Number(option.dataset.i)]);
  }));

  // Hovering moves the active option, but never scrolls: scrolling under the
  // pointer while the pointer is choosing is the classic way to make a list
  // unusable with a mouse.
  cleanup(on(list, 'pointerover', '[data-href]', (event, option) => {
    setActive(Number(option.dataset.i), { scroll: false });
  }));

  cleanup(on(veil, 'mousedown', (event) => {
    if (event.target === veil) close();
  }));

  // A navigation started anywhere else (a link inside the footer of the dialog,
  // or the browser's Back button) must not leave the dialog hanging over the
  // new view.
  const onPopState = () => close();
  window.addEventListener('popstate', onPopState);
  cleanup(() => window.removeEventListener('popstate', onPopState));

  cleanup(on(veil, 'click', 'a[href]', () => { close(); }));

  // --- go -----------------------------------------------------------------

  paint({ announceCount: false });
  releaseFocus = trapFocus(dialog);
  input.focus();
  input.select();

  current = {
    element: veil,
    close,
    focus() { input.focus(); input.select(); },
  };
  return current;
}

/** Close the index if it is open. Exported for anything that navigates away. */
export function closeIndex() {
  current?.close();
}

/** Whether the index is currently open. */
export const indexIsOpen = () => Boolean(current);
