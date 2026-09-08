/**
 * /collection/ — the cart, kept as a registrar keeps an accession list.
 *
 * A shopping basket and a registrar's list are the same document with different
 * manners. The list is what a museum actually writes down when an object enters
 * the building: a number, what it is, what it is made of, how big it is, which
 * edition it belongs to, and what it cost. That is every field a cart needs and
 * one more than most carts bother with, so the register is the better model.
 *
 * TWO RULES THIS PAGE OBEYS
 *
 *   Every price is in the markup before any interaction. The row price, the line
 *   total, the shipping, the tax and the grand total are all rendered by
 *   `render()`, which is pure. Nothing here is behind a click.
 *
 *   Nothing is stored that can be computed. The costing comes from
 *   `calculateCart()` on every paint, from the lines and the current zone. There
 *   is no total in the store to fall out of step with the rows above it.
 */

import { html, render as renderInto } from '../lib/store.js';
import { on, bag, announce, $ } from '../core/dom.js';
import { CURRENCIES, BASE_CURRENCY, SHIPPING_ZONES, DISCOUNT_CODES } from '../lib/pricing.js';
import {
  costCart, getLines, currencyOf, zoneOf, money,
  removeLine, restoreLine, setQuantity, changeQuantity, clearCart, restoreCart,
  setZone, setCurrency, setDiscountCode, reconcile, maxQuantityFor, ceilingNote,
  describeLine, KIND_LABEL, plateGround, plateAlt,
} from '../commerce/cart.js';
import { workBySlug } from '../../data/catalogue.js';

/** How long an undone removal stays undoable. Long enough to read and decide. */
const UNDO_MS = 15000;

/* ---------------------------------------------------------------------------
   Markup
   -------------------------------------------------------------------------- */

/**
 * A row's plate.
 *
 * Sized from the work's REAL dimensions through --cm, so a 200cm canvas is
 * visibly a larger object than a 44cm study in the list as well as in the
 * corridor — capped, because a cart row cannot be two metres tall. Relative
 * scale survives the cap; absolute scale is the corridor's job and the row says
 * so by printing the centimetres.
 *
 * The catalogue is fixture data and the image files are not on disk yet, so the
 * plate paints a gradient from the work's own recorded palette. When the images
 * land the <img> covers it; while they are missing, the src fails, mount()
 * hides the broken element, and the palette ground remains. Either way there is
 * no broken-image glyph.
 */
function plate(line) {
  const work = line.slug ? workBySlug(line.slug) : null;
  const dims = work?.dimensionsCm;
  const w = dims?.width ?? 40;
  const h = dims?.height ?? 50;
  const ground = plateGround(line.slug);
  const smallest = work?.images?.formats?.jpeg?.[0];
  const src = smallest ? `/assets/artwork/${smallest.file}` : null;

  const style = [
    `--w-cm:${w}`,
    `--h-cm:${h}`,
    ground ? `background-image:${ground}` : null,
  ].filter(Boolean).join(';');

  return html`
    <div class="cx-plate-strip" style="${style}">
      ${src
        ? html`<img class="cx-plate-strip__img" src="${src}" alt="${plateAlt(line)}"
                    width="${work.pixels?.width ?? 0}" height="${work.pixels?.height ?? 0}"
                    loading="lazy" decoding="async">`
        : html`<span class="visually-hidden">${plateAlt(line)}</span>`}
    </div>`;
}

/** The quantity control, or the sentence that explains why there isn't one. */
function quantityControl(line, index) {
  const qty = line.quantity ?? 1;
  const ceiling = maxQuantityFor(line);
  const id = line.id;

  if (ceiling === 1) {
    return html`
      <div class="cx-qty cx-qty--fixed">
        <p class="label" id="qty-l-${index}">Quantity</p>
        <p class="cx-qty__fixed num" aria-labelledby="qty-l-${index}">1</p>
        <p class="cx-qty__note">${ceilingNote(line)}</p>
      </div>`;
  }

  const atMin = qty <= 1;
  const atMax = qty >= ceiling;

  return html`
    <div class="cx-qty" role="group" aria-labelledby="qty-l-${index}">
      <p class="label" id="qty-l-${index}">Quantity</p>
      <div class="cx-qty__stepper">
        <button type="button" class="cx-qty__btn" data-qty-step="-1" data-id="${id}"
                data-fk="minus:${id}" aria-disabled="${atMin ? 'true' : 'false'}"
                aria-label="One fewer, ${line.title}">
          <span aria-hidden="true">−</span>
        </button>
        <input class="cx-qty__input num" type="number" inputmode="numeric" step="1"
               min="1" max="${ceiling}" value="${qty}"
               data-qty-input data-id="${id}" data-fk="input:${id}"
               aria-label="Quantity of ${line.title}">
        <button type="button" class="cx-qty__btn" data-qty-step="1" data-id="${id}"
                data-fk="plus:${id}" aria-disabled="${atMax ? 'true' : 'false'}"
                aria-label="One more, ${line.title}">
          <span aria-hidden="true">+</span>
        </button>
      </div>
      ${atMax ? html`<p class="cx-qty__note">${ceilingNote(line)}</p>` : ''}
    </div>`;
}

const year = (line, work) => {
  const y = work?.year ?? line.meta?.year ?? null;
  return y ? html`<span class="cx-accession-row__year">, ${y}</span>` : '';
};

function accessionRow(line, index, { currency, units }) {
  const qty = line.quantity ?? 1;
  const href = line.kind === 'print' ? `/works/${line.slug}/print/` : `/works/${line.slug}/`;
  const work = line.slug ? workBySlug(line.slug) : null;
  const number = String(index + 1).padStart(2, '0');

  return html`
    <li class="cx-accession-row" data-line="${line.id}">
      <p class="cx-accession-row__no num" aria-hidden="true">${number}</p>

      ${plate(line)}

      <div class="cx-accession-row__body">
        <p class="cx-accession-row__kind label">${KIND_LABEL[line.kind] || line.kind}</p>
        <h3 class="cx-accession-row__title">
          <a href="${href}">${line.title}</a>${year(line, work)}
        </h3>
        <p class="cx-accession-row__desc">${describeLine(line, { units })}</p>
      </div>

      <div class="cx-accession-row__each">
        <p class="label">Each</p>
        <p class="price" data-price>${money(line.minor, currency)}</p>
      </div>

      <div class="cx-accession-row__qty">${quantityControl(line, index)}</div>

      <div class="cx-accession-row__line">
        <p class="label">Line</p>
        <p class="price" data-price data-total>${money(line.minor * qty, currency)}</p>
      </div>

      <div class="cx-accession-row__act">
        <button type="button" class="cx-linkish" data-remove="${line.id}" data-fk="remove:${line.id}">
          Remove<span class="visually-hidden"> ${line.title} from the collection</span>
        </button>
      </div>
    </li>`;
}

/** The costing. A ledger, not a receipt: every figure with its reason beside it. */
function ledger(cart, { currency, zone }) {
  const z = SHIPPING_ZONES[zone];
  const converted = currency !== BASE_CURRENCY;

  return html`
    <aside class="cx-ledger" aria-labelledby="ledger-h">
      <h2 class="label" id="ledger-h">Costing</h2>

      <dl class="cx-ledger__lines">
        <div class="cx-ledger__row">
          <dt>Subtotal<span class="cx-ledger__sub">${cart.itemCount} item${cart.itemCount === 1 ? '' : 's'}</span></dt>
          <dd class="num">${money(cart.subtotalMinor, currency)}</dd>
        </div>

        ${cart.discount?.valid && cart.discount.minor > 0 ? html`
        <div class="cx-ledger__row cx-ledger__row--credit">
          <dt>Discount<span class="cx-ledger__sub">${cart.discount.code}</span></dt>
          <dd class="num">−${money(cart.discount.minor, currency)}</dd>
        </div>` : ''}

        <div class="cx-ledger__row">
          <dt>Shipping<span class="cx-ledger__sub">${cart.shipping.digitalOnly
            ? 'Digital delivery'
            : `${cart.shipping.zone}${cart.shipping.days ? `, ${cart.shipping.days}` : ''}`}</span></dt>
          <dd class="num">${cart.shipping.minor === 0
            ? (cart.shipping.digitalOnly ? '—' : 'Free')
            : money(cart.shipping.minor, currency)}</dd>
        </div>

        <div class="cx-ledger__row">
          <dt>${cart.tax.label}<span class="cx-ledger__sub">Indicative</span></dt>
          <dd class="num">${cart.tax.minor === 0 ? '—' : money(cart.tax.minor, currency)}</dd>
        </div>
      </dl>

      <p class="cx-ledger__total">
        <span class="label">Total</span>
        <span class="price cx-ledger__figure" data-price data-total>${money(cart.totalMinor, currency)}</span>
      </p>

      ${converted ? html`
        <p class="cx-ledger__caveat">Shown in ${CURRENCIES[currency].code} at an indicative rate.
          The charge is made in US dollars: ${money(cart.totalMinor, BASE_CURRENCY)}.</p>` : ''}

      ${cart.shipping.note ? html`<p class="cx-ledger__caveat">${cart.shipping.note}</p>` : ''}
      ${cart.tax.note ? html`<p class="cx-ledger__caveat">${cart.tax.note}</p>` : ''}

      ${cart.freeShippingRemainingMinor > 0 && z ? html`
        <p class="cx-ledger__nudge">
          ${money(cart.freeShippingRemainingMinor, currency)} more of physical work and shipping
          to ${z.name} is free.
        </p>` : ''}

      <a class="cx-button cx-button--primary" href="/consignment/">Consign this collection</a>
      <p class="cx-ledger__caveat cx-ledger__caveat--strong">Nothing is charged. This checkout is a
        demonstration and takes no payment.</p>
    </aside>`;
}

/** Currency, destination, and a discount code. Everything that moves a figure. */
function settings(cart, { currency, zone }) {
  return html`
    <section class="collection__settings" aria-labelledby="settings-h">
      <h2 class="label" id="settings-h">Costing settings</h2>

      <div class="cx-field cx-field--inline">
        <label for="cur">Show prices in</label>
        <select id="cur" data-currency>
          ${Object.values(CURRENCIES).map((c) => html`
            <option value="${c.code}" ${c.code === currency ? 'selected' : ''}>${c.code} ${c.symbol}</option>`)}
        </select>
        <p class="cx-field__hint" id="cur-hint">Charged in US dollars whatever is chosen here.</p>
      </div>

      <div class="cx-field cx-field--inline">
        <label for="zone">Deliver to</label>
        <select id="zone" data-zone ${cart.shipping.digitalOnly ? 'disabled' : ''}
                aria-describedby="zone-hint">
          ${Object.values(SHIPPING_ZONES).map((z) => html`
            <option value="${z.id}" ${z.id === zone ? 'selected' : ''}>${z.name} — ${z.days}</option>`)}
        </select>
        <p class="cx-field__hint" id="zone-hint">${cart.shipping.digitalOnly
          ? 'Nothing in this collection needs posting.'
          : 'Sets the shipping estimate. Confirm the address at consignment.'}</p>
      </div>

      <form class="cx-field cx-field--inline" data-discount-form novalidate>
        <label for="code">Discount code</label>
        <div class="cx-field__row">
          <input id="code" name="code" type="text" autocomplete="off" spellcheck="false"
                 value="${getDiscountCodeValue(cart)}" data-discount-input
                 aria-describedby="code-hint code-msg">
          <button type="submit" class="cx-button">Apply</button>
        </div>
        <p class="cx-field__hint" id="code-hint">Public promotions only. Codes are re-checked at checkout.</p>
        <p class="cx-field__msg" id="code-msg" data-discount-msg>${cart.discount?.valid
          ? `${cart.discount.code} applied. ${cart.discount.description ?? ''}`
          : ''}</p>
        <p class="cx-field__hint">Currently running: ${Object.values(DISCOUNT_CODES).map((d) => d.code).join(', ')}.</p>
      </form>
    </section>`;
}

const getDiscountCodeValue = (cart) => (cart.discount?.valid ? cart.discount.code : '');

/** The empty state. A room, with two doors and no apology. */
function emptyRoom() {
  return html`
    <div class="collection__empty">
      <p class="label">No accessions</p>
      <h2 class="collection__empty-title title">Nothing here yet</h2>
      <p class="prose">Everything in this museum carries its price on the label. There is nothing to
        find out, and no form to fill in before a number appears — so the shortest route to a
        collection is simply to look at the work.</p>
      <ul class="cx-doors">
        <li><a class="cx-door" href="/works/">
          <span class="cx-door__name">Walk the wall</span>
          <span class="cx-door__note">Every work at true scale, in one line.</span>
        </a></li>
        <li><a class="cx-door" href="/catalogue/">
          <span class="cx-door__name">Price list</span>
          <span class="cx-door__note">One page. Every work, every price.</span>
        </a></li>
      </ul>
    </div>`;
}

/** Everything below the page title. Repainted whole whenever the cart changes. */
function body(ctx) {
  const store = ctx.store;
  const { cart, dropped } = costCart(store);
  const currency = currencyOf(store);
  const zone = zoneOf(store);
  const units = store.get().units === 'in' ? 'in' : 'cm';

  if (cart.lines.length === 0) return emptyRoom();

  return html`
    ${dropped.length ? html`
      <p class="collection__notice" role="status">${dropped.length} line${dropped.length === 1 ? '' : 's'}
        could not be read and ${dropped.length === 1 ? 'was' : 'were'} removed.</p>` : ''}

    <div class="collection__grid">
      <div class="collection__list">
        <h2 class="visually-hidden">Accession list</h2>
        <ol class="cx-accessions">
          ${cart.lines.map((line, i) => accessionRow(line, i, { currency, units }))}
        </ol>

        <div class="collection__foot">
          <p class="collection__count">
            ${cart.lines.length} accession${cart.lines.length === 1 ? '' : 's'},
            ${cart.itemCount} item${cart.itemCount === 1 ? '' : 's'}
          </p>
          <button type="button" class="cx-linkish" data-clear>Empty the collection</button>
        </div>

        ${settings(cart, { currency, zone })}
      </div>

      ${ledger(cart, { currency, zone })}
    </div>`;
}

/* ---------------------------------------------------------------------------
   The route
   -------------------------------------------------------------------------- */

export default {
  id: 'collection',
  pattern: '/collection/',
  room: 'collection',

  title: (ctx) => {
    const n = getLines(ctx.store).reduce((s, l) => s + (l.quantity ?? 1), 0);
    return n === 0 ? 'The collection' : `The collection (${n})`;
  },

  description: () =>
    'Everything set aside, listed as a registrar would list it: what it is, how big it is, '
    + 'which edition, and what it costs. Shipping and tax are shown before checkout.',

  render(ctx) {
    return html`
      <section class="collection" data-collection>
        <header class="collection__head">
          <p class="label">Registrar</p>
          <h1 class="collection__title">The collection</h1>
          <p class="prose collection__lede">Nothing here is reserved. An original is one of one and
            can be acquired by whoever consigns first.</p>
        </header>

        <div class="collection__undo" data-undo hidden>
          <p role="status" data-undo-text></p>
          <button type="button" class="cx-linkish" data-undo-action>Undo</button>
        </div>

        <div data-body>${body(ctx)}</div>
      </section>`.value;
  },

  mount(root, ctx) {
    const cleanup = bag();
    const store = ctx.store;
    const bodyEl = $('[data-body]', root);
    const undoEl = $('[data-undo]', root);
    const undoText = $('[data-undo-text]', root);

    /** What can be put back, and where it came from. */
    let pending = null;      // { kind:'line'|'cart', line?, index?, lines? }
    let undoTimer = null;

    /* --- painting ------------------------------------------------------- */

    /**
     * Repaint the list and the ledger.
     *
     * The region is replaced wholesale rather than patched, because a cart is
     * small and a patch that gets one row wrong is a wrong price on screen.
     * The cost of that is focus: the button under the pointer is destroyed. Each
     * control therefore carries a stable `data-fk` key, and focus is put back on
     * the control with the same key afterwards. Without it, pressing "+" three
     * times means three trips back to the button with the Tab key.
     */
    function paint() {
      const active = document.activeElement;
      const key = active instanceof HTMLElement && bodyEl.contains(active) ? active.dataset.fk : null;
      const caret = active instanceof HTMLInputElement && key ? active.selectionStart : null;

      renderInto(bodyEl, body(ctx));

      if (!key) return;
      const restored = bodyEl.querySelector(`[data-fk="${cssEscape(key)}"]`);
      if (!(restored instanceof HTMLElement)) return;
      restored.focus({ preventScroll: true });
      if (restored instanceof HTMLInputElement && caret != null) {
        try { restored.setSelectionRange(caret, caret); } catch { /* type does not support it */ }
      }
    }

    /* --- reconciliation on arrival --------------------------------------
       A collection can outlive its contents. Say what changed, out loud, before
       the buyer notices the total is different from the one they remember. */
    const result = reconcile(store);
    if (result.changed) {
      const messages = [...result.removed, ...result.adjusted].map((r) => r.reason);
      const notice = document.createElement('p');
      notice.className = 'collection__notice';
      notice.setAttribute('role', 'status');
      notice.textContent = `The collection has changed since you last looked. ${messages.join(' ')}`;
      bodyEl.before(notice);
      announce(notice.textContent, 'assertive');
      cleanup(() => notice.remove());
    }

    /* --- the undo bar ---------------------------------------------------- */

    function offerUndo(message, restorer) {
      pending = restorer;
      undoText.textContent = message;
      undoEl.hidden = false;
      clearTimeout(undoTimer);
      undoTimer = setTimeout(dismissUndo, UNDO_MS);
    }

    function dismissUndo() {
      clearTimeout(undoTimer);
      pending = null;
      undoEl.hidden = true;
      undoText.textContent = '';
    }
    cleanup(() => clearTimeout(undoTimer));

    /* --- events ---------------------------------------------------------- */

    cleanup(on(bodyEl, 'click', '[data-remove]', (e, el) => {
      const id = el.dataset.remove;
      // silent: the undo bar below is a live region and says it once, properly.
      const out = removeLine(store, id, { silent: true });
      if (!out.ok) { announce(out.reason, 'assertive'); return; }
      const { removed, index } = out;
      offerUndo(`${removed.title} removed. ${summaryLine(store)}`, { kind: 'line', line: removed, index });

      // Put focus somewhere deliberate.
      //
      // The store change repaints the whole list, which destroys the Remove
      // button that was just activated. Focus then falls to <body>, and a
      // keyboard user who wants to remove a second item has to tab back in from
      // the skip link past the entire header. Removing three things becomes an
      // ordeal for exactly the people least able to absorb it.
      //
      // Undo is the right destination: it is the most likely next action, it is
      // about to disappear on a timer, and landing there is what tells a screen
      // reader user the removal happened and can be reversed. If the bar is not
      // there, the next row's Remove keeps a rhythm going; if the list is now
      // empty, the region heading is the only sensible anchor.
      //
      // rAF because the repaint is coalesced to a microtask by the store - query
      // any sooner and these nodes are the old ones, already detached.
      requestAnimationFrame(() => {
        const target =
          $('[data-undo-action]', root) ||
          $('.cx-accession-row [data-remove]', bodyEl) ||
          $('h1, [data-focus-target]', root);
        target?.focus?.({ preventScroll: true });
      });
    }));

    cleanup(on(bodyEl, 'click', '[data-qty-step]', (e, el) => {
      const delta = Number(el.dataset.qtyStep);
      if (el.getAttribute('aria-disabled') === 'true') {
        // aria-disabled rather than disabled, so the control keeps focus and can
        // explain itself instead of silently vanishing from the tab order.
        const line = getLines(store).find((l) => l.id === el.dataset.id);
        announce(delta < 0 ? 'Already at one. Use Remove to take it out.' : ceilingNote(line));
        return;
      }
      changeQuantity(store, el.dataset.id, delta);
    }));

    // `change`, not `input`: a buyer typing "12" passes through "1", and
    // re-costing on every keystroke would flicker the total through a number
    // nobody asked for.
    cleanup(on(bodyEl, 'change', '[data-qty-input]', (e, el) => {
      setQuantity(store, el.dataset.id, el.value);
    }));

    cleanup(on(bodyEl, 'keydown', '[data-qty-input]', (e, el) => {
      if (e.key === 'Enter') { e.preventDefault(); setQuantity(store, el.dataset.id, el.value); }
    }));

    cleanup(on(bodyEl, 'click', '[data-clear]', () => {
      const lines = getLines(store);
      if (lines.length === 0) return;
      const { lines: old } = clearCart(store, { silent: true });
      offerUndo(`The collection is empty. ${old.length} accession${old.length === 1 ? '' : 's'} removed.`,
        { kind: 'cart', lines: old });
    }));

    cleanup(on(root, 'click', '[data-undo-action]', () => {
      if (!pending) return;
      if (pending.kind === 'cart') restoreCart(store, pending.lines);
      else restoreLine(store, pending.line, pending.index);
      dismissUndo();
      // Focus has to go somewhere: the bar it was in is about to be hidden.
      const first = $('.cx-accession-row [data-remove]', bodyEl);
      first?.focus({ preventScroll: true });
    }));

    cleanup(on(bodyEl, 'change', '[data-currency]', (e, el) => setCurrency(store, el.value)));
    cleanup(on(bodyEl, 'change', '[data-zone]', (e, el) => setZone(store, el.value)));

    cleanup(on(bodyEl, 'submit', '[data-discount-form]', (e) => {
      e.preventDefault();
      const input = $('[data-discount-input]', bodyEl);
      const msg = $('[data-discount-msg]', bodyEl);
      const out = setDiscountCode(store, input.value);
      if (out.ok) {
        input.setAttribute('aria-invalid', 'false');
        // paint() will replace this node; the announcement is the durable part.
        if (msg) msg.textContent = out.cleared ? 'Code removed.' : `Applied. ${out.saved}`;
      } else {
        input.setAttribute('aria-invalid', 'true');
        if (msg) { msg.textContent = out.reason; msg.classList.add('field__msg--err'); }
        announce(out.reason, 'assertive');
        input.focus();
      }
    }));

    /* --- missing images --------------------------------------------------
       The catalogue is fixture data: none of these files exist yet. `error`
       does not bubble, so this listens in the capture phase. The plate keeps
       its palette ground and the row reads as intended. */
    const onImgError = (e) => {
      const t = e.target;
      if (t instanceof HTMLImageElement && t.classList.contains('cx-plate-strip__img')) {
        t.hidden = true;
        t.closest('.cx-plate-strip')?.setAttribute('data-no-image', '');
      }
    };
    root.addEventListener('error', onImgError, true);
    cleanup(() => root.removeEventListener('error', onImgError, true));

    /* --- repaint on any state that changes a figure ---------------------- */
    // `immediate: true` for the same reason as on the consignment page: mount()
    // runs reconcile(), which can remove a sold original or cap a quantity and
    // commits that to the store. render() has already painted the rows and the
    // costing panel from the cart as it was, so without an immediate repaint the
    // page shows a row whose own numbers contradict each other and a total that
    // disagrees with the rows above it.
    cleanup(store.subscribe(
      (s) => ({ lines: s.cart?.lines, code: s.cart?.discountCode, zone: s.zone, currency: s.currency, units: s.units }),
      () => {
        paint();
        document.title = `${typeof this.title === 'function' ? this.title(ctx) : 'The collection'} — Saksham`;
      },
      { immediate: true }
    ));

    return cleanup.dispose;
  },
};

/** The count-and-total sentence, without re-announcing it. */
function summaryLine(store) {
  const { cart } = costCart(store);
  if (cart.itemCount === 0) return 'The collection is now empty.';
  return `${cart.itemCount} item${cart.itemCount === 1 ? '' : 's'}, total ${money(cart.totalMinor, currencyOf(store))}.`;
}

/**
 * Escape a value for use inside an attribute selector. Line ids contain colons
 * and, for licences, an `x`-joined pixel size; CSS.escape is the correct tool
 * and is present everywhere this site supports, but a fallback costs one line.
 */
function cssEscape(value) {
  if (typeof CSS !== 'undefined' && typeof CSS.escape === 'function') return CSS.escape(value);
  return String(value).replace(/["\\]/g, '\\$&');
}
