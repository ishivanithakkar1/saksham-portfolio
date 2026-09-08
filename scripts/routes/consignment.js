/**
 * /consignment/ — checkout.
 *
 * `room: 'consignment'` sets --stillness to 0. That is not decoration: every
 * atmospheric effect on this site multiplies by that number, so on this route
 * the grain is gone, the cove gradient is gone, every transition duration
 * evaluates to zero, and the contrast is at its maximum. It is enforced by the
 * tokens, and this file does not fight it. A collector deciding whether to spend
 * four thousand dollars should be looking at an inert document.
 *
 * =============================================================================
 * FIVE STEPS
 * =============================================================================
 *   contact → delivery → review → payment → confirmation
 *
 * A DIGITAL-ONLY order skips delivery entirely — four steps, and no shipping
 * address is asked for anywhere. Asking a buyer for their street so they can
 * download a file is a thing shops do out of habit, and it is a request for
 * personal data with no purpose behind it.
 *
 * Each step is a real URL: /consignment/?step=delivery. The browser's Back
 * button therefore works between steps, a half-finished checkout can be
 * bookmarked, and the step is not hidden state that a refresh can lose.
 *
 * =============================================================================
 * SURVIVING A REFRESH
 * =============================================================================
 * Every field is written to sessionStorage as it is typed and read back by
 * `render()`. sessionStorage rather than localStorage: a checkout in progress
 * belongs to this tab and this sitting. A half-typed address still sitting in a
 * shared browser three weeks later is a liability, and sessionStorage is emptied
 * when the tab closes.
 *
 * =============================================================================
 * VALIDATION
 * =============================================================================
 * On blur and on submit. Never on keystroke — telling somebody their email
 * address is invalid while they are still on the third character of it is
 * the single most disliked behaviour a form can have. Errors are rendered
 * inline, wired with aria-describedby and aria-invalid, announced assertively,
 * and focus moves to the first one.
 */

import { html, render as renderInto, sessionStore } from '../lib/store.js';
import { on, bag, announce, $, $$, debounce } from '../core/dom.js';
import { validateForm, checkoutSchema, createOrder, transition, verifyOrderTotals } from '../lib/orders.js';
import { SHIPPING_ZONES, BASE_CURRENCY, CURRENCIES } from '../lib/pricing.js';
import {
  costCart, currencyOf, zoneOf, money, isDigitalOnly,
  reconcile, clearCart, describeLine, KIND_LABEL,
} from '../commerce/cart.js';
import { provider, TEST_OUTCOMES } from '../commerce/payment.js';

/** Where the in-progress form lives. Per tab, per sitting. */
const FORM_KEY = 'checkout';

/* ---------------------------------------------------------------------------
   Countries

   Short and honest: the places this studio actually ships to, plus an
   "elsewhere" that routes to the rest-of-world rate. A four-hundred-entry list
   is a worse experience than a curated one and produces exactly the same
   shipping estimate.

   `zone` maps a country onto a SHIPPING_ZONES id, so choosing a country
   re-costs the order rather than making the buyer set a zone by hand as well.
   -------------------------------------------------------------------------- */
const COUNTRIES = [
  { code: 'IN', name: 'India', zone: 'domestic' },
  { code: 'AE', name: 'United Arab Emirates', zone: 'asia' },
  { code: 'AU', name: 'Australia', zone: 'asia' },
  { code: 'JP', name: 'Japan', zone: 'asia' },
  { code: 'NZ', name: 'New Zealand', zone: 'asia' },
  { code: 'SG', name: 'Singapore', zone: 'asia' },
  { code: 'DE', name: 'Germany', zone: 'europe' },
  { code: 'ES', name: 'Spain', zone: 'europe' },
  { code: 'FR', name: 'France', zone: 'europe' },
  { code: 'IE', name: 'Ireland', zone: 'europe' },
  { code: 'IT', name: 'Italy', zone: 'europe' },
  { code: 'NL', name: 'Netherlands', zone: 'europe' },
  { code: 'SE', name: 'Sweden', zone: 'europe' },
  { code: 'CH', name: 'Switzerland', zone: 'europe' },
  { code: 'GB', name: 'United Kingdom', zone: 'europe' },
  { code: 'CA', name: 'Canada', zone: 'americas' },
  { code: 'US', name: 'United States', zone: 'americas' },
  { code: 'XX', name: 'Somewhere else', zone: 'rest' },
];

const countryByCode = (code) => COUNTRIES.find((c) => c.code === code) || null;
const zoneForCountry = (code) => countryByCode(code)?.zone ?? 'rest';

/** What the postcode field is called where the buyer lives. */
function postcodeLabel(code) {
  if (code === 'IN') return 'PIN code';
  if (code === 'US') return 'ZIP code';
  if (code === 'CA') return 'Postal code';
  return 'Postcode';
}
const postcodeNumeric = (code) => code === 'IN' || code === 'US';

/* ---------------------------------------------------------------------------
   Steps
   -------------------------------------------------------------------------- */

const STEP_DEFS = {
  contact: { id: 'contact', name: 'Contact', heading: 'Who is acquiring the work' },
  delivery: { id: 'delivery', name: 'Delivery', heading: 'Where it is going' },
  review: { id: 'review', name: 'Review', heading: 'Check the consignment' },
  payment: { id: 'payment', name: 'Payment', heading: 'Payment' },
  confirmation: { id: 'confirmation', name: 'Confirmation', heading: 'Consigned' },
};

function stepsFor(digitalOnly) {
  const ids = digitalOnly
    ? ['contact', 'review', 'payment', 'confirmation']
    : ['contact', 'delivery', 'review', 'payment', 'confirmation'];
  return ids.map((id) => STEP_DEFS[id]);
}

/** The per-step slice of the checkout schema. */
function schemaFor(stepId) {
  if (stepId === 'contact') {
    return { name: checkoutSchema.name, email: checkoutSchema.email, phone: checkoutSchema.phone };
  }
  if (stepId === 'delivery') {
    return {
      address1: checkoutSchema.address1,
      city: checkoutSchema.city,
      postcode: checkoutSchema.postcode,
      country: checkoutSchema.country,
    };
  }
  if (stepId === 'review') {
    return {
      terms: (v) => (v === true || v === 'on' || v === 'true'
        ? null
        : 'Please confirm you have read the terms of sale before continuing.'),
    };
  }
  return {};
}

/* ---------------------------------------------------------------------------
   The in-progress form
   -------------------------------------------------------------------------- */

const BLANK = {
  name: '', email: '', phone: '',
  address1: '', address2: '', city: '', region: '', postcode: '', country: 'IN',
  note: '', terms: false, outcome: 'approve',
};

function loadForm() {
  const saved = sessionStore.load(FORM_KEY, null);
  return saved && typeof saved === 'object' ? { ...BLANK, ...saved } : { ...BLANK };
}

function saveForm(values) {
  sessionStore.save(FORM_KEY, values);
}

/** The first step whose fields are not yet complete. */
function firstIncompleteStep(values, steps) {
  for (const step of steps) {
    if (step.id === 'payment' || step.id === 'confirmation') break;
    const schema = schemaFor(step.id);
    if (Object.keys(schema).length === 0) continue;
    if (!validateForm(values, schema).valid) return step.id;
  }
  return null;
}

/* ---------------------------------------------------------------------------
   Field markup
   -------------------------------------------------------------------------- */

/**
 * One field.
 *
 * The error paragraph is always in the DOM, empty when there is nothing wrong,
 * and always referenced by aria-describedby. Adding and removing the element
 * along with the message means the description changes identity underneath a
 * screen reader that has already read the field; keeping it and changing only
 * its text is what makes the announcement reliable.
 */
function field({
  id, label, type = 'text', value = '', autocomplete, inputmode, hint,
  required = true, optionalNote = null, maxlength = null,
}) {
  const describedBy = [hint ? `h-${id}` : null, `e-${id}`].filter(Boolean).join(' ');
  // Every attribute is written unconditionally with a neutral fallback rather
  // than assembled as a conditional string. A conditional string interpolated
  // into html`` is ESCAPED — `autocomplete="name"` arrives as literal text with
  // &quot; in it — and the field silently loses its autofill.
  return html`
    <div class="cx-field" data-field="${id}">
      <label for="f-${id}">${label}${optionalNote ? html`<span class="cx-field__opt"> ${optionalNote}</span>` : ''}</label>
      ${hint ? html`<p class="cx-field__hint" id="h-${id}">${hint}</p>` : ''}
      <input class="cx-field__input" id="f-${id}" name="${id}" type="${type}" value="${value}"
             autocomplete="${autocomplete || 'off'}"
             inputmode="${inputmode || 'text'}"
             maxlength="${maxlength || 250}"
             aria-required="${required ? 'true' : 'false'}"
             aria-describedby="${describedBy}" aria-invalid="false">
      <p class="cx-field__err" id="e-${id}" data-err="${id}"></p>
    </div>`;
}

function selectField({ id, label, value, options, autocomplete, hint }) {
  const describedBy = [hint ? `h-${id}` : null, `e-${id}`].filter(Boolean).join(' ');
  return html`
    <div class="cx-field" data-field="${id}">
      <label for="f-${id}">${label}</label>
      ${hint ? html`<p class="cx-field__hint" id="h-${id}">${hint}</p>` : ''}
      <select class="cx-field__input" id="f-${id}" name="${id}"
              autocomplete="${autocomplete || 'off'}"
              aria-required="true" aria-describedby="${describedBy}" aria-invalid="false">
        ${options.map((o) => html`<option value="${o.value}" ${o.value === value ? 'selected' : ''}>${o.label}</option>`)}
      </select>
      <p class="cx-field__err" id="e-${id}" data-err="${id}"></p>
    </div>`;
}

/* ---------------------------------------------------------------------------
   Steps: markup
   -------------------------------------------------------------------------- */

function contactStep(values, steps) {
  return html`
    <form class="cx-step" data-step-form="contact" novalidate>
      <h2 class="cx-step__heading">${STEP_DEFS.contact.heading}</h2>
      <p class="prose cx-step__lede">Two things are needed: a name for the certificate of authenticity,
        and an address to send the order to. Nothing is used for anything else.</p>

      ${field({
        id: 'name', label: 'Full name', autocomplete: 'name', value: values.name,
        hint: 'As it should appear on the certificate.', maxlength: 100,
      })}
      ${field({
        id: 'email', label: 'Email', type: 'email', autocomplete: 'email',
        inputmode: 'email', value: values.email,
        hint: 'The order record and any download links go here.', maxlength: 254,
      })}
      ${field({
        id: 'phone', label: 'Telephone', type: 'tel', autocomplete: 'tel',
        inputmode: 'tel', value: values.phone, required: false,
        optionalNote: '(optional)',
        hint: 'Only used by the carrier for a crated delivery.',
      })}

      ${stepNav({ next: nextOf('contact', steps), nextLabel: 'Continue', back: '/collection/', backLabel: 'Back to the collection' })}
    </form>`;
}

function deliveryStep(values, steps, cart) {
  const country = values.country || 'IN';
  const zone = SHIPPING_ZONES[zoneForCountry(country)];

  return html`
    <form class="cx-step" data-step-form="delivery" novalidate>
      <h2 class="cx-step__heading">${STEP_DEFS.delivery.heading}</h2>
      <p class="prose cx-step__lede">Original works travel crated and insured. Prints ship flat or
        rolled depending on size. Choosing a country re-costs the order; the figures on the right
        change as soon as it does.</p>

      ${selectField({
        id: 'country', label: 'Country', value: country, autocomplete: 'country',
        options: COUNTRIES.map((c) => ({ value: c.code, label: c.name })),
        hint: 'Sets the shipping rate and the postcode format.',
      })}

      ${field({ id: 'address1', label: 'Street address', autocomplete: 'street-address', value: values.address1, maxlength: 200 })}
      ${field({
        id: 'address2', label: 'Apartment, floor, company', autocomplete: 'address-line2',
        value: values.address2, required: false, optionalNote: '(optional)', maxlength: 200,
      })}
      ${field({ id: 'city', label: 'City or town', autocomplete: 'address-level2', value: values.city, maxlength: 100 })}
      ${field({
        id: 'region', label: 'State, province or region', autocomplete: 'address-level1',
        value: values.region, required: false, optionalNote: '(optional)', maxlength: 100,
      })}
      ${field({
        id: 'postcode', label: postcodeLabel(country), autocomplete: 'postal-code',
        inputmode: postcodeNumeric(country) ? 'numeric' : undefined,
        value: values.postcode, maxlength: 12,
      })}

      <div class="cx-field" data-field="note">
        <label for="f-note">Delivery notes<span class="cx-field__opt"> (optional)</span></label>
        <p class="cx-field__hint" id="h-note">A doorbell that does not work, a concierge, a day that
          suits. Read by the person packing the crate.</p>
        <textarea class="cx-field__input" id="f-note" name="note" rows="3" maxlength="500"
                  aria-describedby="h-note e-note">${values.note}</textarea>
        <p class="cx-field__err" id="e-note" data-err="note"></p>
      </div>

      <p class="cx-step__aside" data-zone-note>Shipping to ${zone.name}. ${zone.days}.
        ${cart.shipping.minor === 0 && !cart.shipping.digitalOnly ? 'Free at this order value.' : ''}</p>

      ${stepNav({ next: nextOf('delivery', steps), nextLabel: 'Continue', back: '/consignment/?step=contact', backLabel: 'Back to contact' })}
    </form>`;
}

function reviewStep(values, steps, cart, { currency, digitalOnly, units }) {
  const country = countryByCode(values.country);

  return html`
    <form class="cx-step" data-step-form="review" novalidate>
      <h2 class="cx-step__heading">${STEP_DEFS.review.heading}</h2>
      <p class="prose cx-step__lede">Everything below is what will be recorded. Nothing changes after
        this page except by going back and changing it.</p>

      <div class="cx-review">
        <section class="cx-review__block">
          <h3 class="label">Contact <a class="cx-review__change" href="/consignment/?step=contact">Change</a></h3>
          <p>${values.name}</p>
          <p>${values.email}</p>
          ${values.phone ? html`<p>${values.phone}</p>` : ''}
        </section>

        ${digitalOnly ? html`
        <section class="cx-review__block">
          <h3 class="label">Delivery</h3>
          <p>Digital delivery. Nothing is posted, so no address was asked for.</p>
          <p class="cx-review__quiet">Download links are sent to the email address above and are also
            reachable from the order record.</p>
        </section>` : html`
        <section class="cx-review__block">
          <h3 class="label">Delivery <a class="cx-review__change" href="/consignment/?step=delivery">Change</a></h3>
          <p>${values.address1}</p>
          ${values.address2 ? html`<p>${values.address2}</p>` : ''}
          <p>${values.city}${values.region ? `, ${values.region}` : ''}</p>
          <p>${values.postcode}</p>
          <p>${country ? country.name : values.country}</p>
          ${values.note ? html`<p class="cx-review__quiet">Note: ${values.note}</p>` : ''}
        </section>`}
      </div>

      <h3 class="label cx-review__lines-h">The consignment</h3>
      <table class="cx-review__table">
        <caption class="visually-hidden">Items in this order, with unit price and line total</caption>
        <thead>
          <tr>
            <th scope="col">Work</th>
            <th scope="col">Description</th>
            <th scope="col" class="cx-ta-r">Each</th>
            <th scope="col" class="cx-ta-r">Qty</th>
            <th scope="col" class="cx-ta-r">Line</th>
          </tr>
        </thead>
        <tbody>
          ${cart.lines.map((l) => html`
          <tr>
            <th scope="row">${l.title}<span class="cx-review__kind label"> ${KIND_LABEL[l.kind] || l.kind}</span></th>
            <td class="cx-review__desc">${describeLine(l, { units })}</td>
            <td class="cx-ta-r num">${money(l.minor, currency)}</td>
            <td class="cx-ta-r num">${l.quantity ?? 1}</td>
            <td class="cx-ta-r num">${money(l.minor * (l.quantity ?? 1), currency)}</td>
          </tr>`)}
        </tbody>
      </table>

      <div class="cx-field cx-field--check" data-field="terms">
        <input class="cx-field__check" id="f-terms" name="terms" type="checkbox"
               ${values.terms ? 'checked' : ''} aria-describedby="h-terms e-terms" aria-invalid="false">
        <label for="f-terms">I have read the <a href="/terms/">terms of sale</a> and the
          <a href="/shipping/">shipping and returns</a> terms.</label>
        <p class="cx-field__hint" id="h-terms">Original works are sold as seen. Prints are made to
          order and are not returnable unless damaged in transit.</p>
        <p class="cx-field__err" id="e-terms" data-err="terms"></p>
      </div>

      ${stepNav({
        next: nextOf('review', steps),
        nextLabel: `Continue to payment — ${money(cart.totalMinor, currency)}`,
        back: digitalOnly ? '/consignment/?step=contact' : '/consignment/?step=delivery',
        backLabel: digitalOnly ? 'Back to contact' : 'Back to delivery',
      })}
    </form>`;
}

function paymentStep(values, steps, cart, { currency }) {
  return html`
    <form class="cx-step" data-step-form="payment" novalidate>
      <h2 class="cx-step__heading">${STEP_DEFS.payment.heading}</h2>

      <div class="cx-notice cx-notice--loud">
        <p class="cx-notice__head">No payment is taken</p>
        <p>${provider.disclosure}</p>
        <p>The button below runs a simulated authorisation against the
          <strong>${provider.name}</strong>. It takes about a second, it can succeed or fail, and in
          neither case does any money move. No card number is asked for, because there is nothing
          here that could charge one.</p>
      </div>

      <fieldset class="cx-outcomes">
        <legend>Simulated result</legend>
        <p class="cx-field__hint" id="h-outcome">Choose what the processor should do. Every failure
          path in this checkout is reachable from here, deliberately and repeatably — a failure that
          only happens at random is a failure that never gets tested.</p>
        <div class="cx-outcomes__list" aria-describedby="h-outcome">
          ${Object.values(TEST_OUTCOMES).map((o) => html`
          <div class="cx-outcomes__item">
            <input type="radio" id="o-${o.id}" name="outcome" value="${o.id}"
                   ${values.outcome === o.id ? 'checked' : ''}>
            <label for="o-${o.id}">
              <span class="cx-outcomes__name">${o.label}</span>
              <span class="cx-outcomes__note">${o.note}</span>
              ${o.stripeTestCard ? html`<span class="cx-outcomes__card mono">Stripe test card ${o.stripeTestCard}</span>` : ''}
            </label>
          </div>`)}
        </div>
      </fieldset>

      <p class="cx-step__aside">A real integration would replace this with Stripe Checkout: the card is
        entered on Stripe’s own page, the amount is recomputed on a server from the item ids rather
        than trusted from the browser, and a signed webhook — not the redirect back — is what marks
        the order paid. The adapter for that is written out in full in
        <span class="mono">scripts/commerce/payment.js</span>.</p>

      <p class="cx-pay-status" role="status" tabindex="-1" data-pay-status></p>
      <p class="cx-field__err" data-pay-error></p>

      ${stepNav({
        next: 'confirmation',
        nextLabel: `Complete the consignment — ${money(cart.totalMinor, currency)}`,
        back: '/consignment/?step=review',
        backLabel: 'Back to review',
        role: 'pay',
      })}
    </form>`;
}

function confirmationStep(ctx, steps) {
  const ref = ctx.query.get('ref') || '';
  const orders = ctx.store.get().orders || [];
  const order = orders.find((o) => o.id === ref) || null;

  if (!order) {
    return html`
      <section class="cx-step">
        <h2 class="cx-step__heading">${STEP_DEFS.confirmation.heading}</h2>
        <p class="prose">No order was found for <span class="mono">${ref || 'that reference'}</span>
          in this browser. Order records are kept on your own device, so they do not travel between
          browsers and they are lost if site data is cleared.</p>
        <p class="prose"><a href="/provenance/">Look an order up by number</a>, or
          <a href="/collection/">start a new collection</a>.</p>
      </section>`;
  }

  return html`
    <section class="cx-step">
      <h2 class="cx-step__heading">${STEP_DEFS.confirmation.heading}</h2>
      <p class="cx-confirm__ref"><span class="label">Order</span>
        <span class="cx-confirm__id mono">${order.id}</span></p>
      <p class="prose">Recorded for ${order.customer.name} at ${order.customer.email},
        ${order.lines.length} accession${order.lines.length === 1 ? '' : 's'},
        ${money(order.totals.totalMinor, BASE_CURRENCY)}.</p>
      <p class="prose"><strong>Nothing was charged.</strong> This is a record of intent held in your
        own browser, not a transaction. No server knows about it and no money moved.</p>
      <p class="prose"><a href="/accession/${order.id}/">Open the full order record</a>, where the
        certificate and the line detail live.</p>
    </section>`;
}

/** Forward and back. The back control is a link, because it is a navigation. */
function stepNav({ next, nextLabel, back, backLabel, role = '' }) {
  return html`
    <div class="cx-step__nav">
      <button type="submit" class="cx-button cx-button--primary" data-role="${role}"
              data-next="${next || ''}">${nextLabel}</button>
      <a class="cx-step__back" href="${back}">${backLabel}</a>
    </div>`;
}

function nextOf(stepId, steps) {
  const i = steps.findIndex((s) => s.id === stepId);
  return i >= 0 && i < steps.length - 1 ? steps[i + 1].id : null;
}

/* ---------------------------------------------------------------------------
   Progress and summary
   -------------------------------------------------------------------------- */

/**
 * The step indicator.
 *
 * Steps already completed are links, because going back to correct something is
 * a legitimate and frequent thing to do. Steps ahead are plain text, because
 * they cannot be entered yet and a link that refuses to work is worse than no
 * link. `aria-current="step"` marks where we are.
 */
function progress(steps, currentId, values) {
  const currentIndex = steps.findIndex((s) => s.id === currentId);
  const blocked = firstIncompleteStep(values, steps);
  const blockedIndex = blocked ? steps.findIndex((s) => s.id === blocked) : steps.length;

  return html`
    <nav class="cx-steps" aria-label="Consignment progress">
      <ol class="cx-steps__list">
        ${steps.map((s, i) => {
          const state = i === currentIndex ? 'current' : i < currentIndex ? 'done' : 'ahead';
          const reachable = i < currentIndex || i <= blockedIndex;
          const inner = (i === currentIndex || !reachable || s.id === 'confirmation')
            ? html`<span class="cx-steps__label">${s.name}</span>`
            : html`<a class="cx-steps__label" href="/consignment/?step=${s.id}">${s.name}</a>`;
          return html`
            <li class="cx-steps__item" data-state="${state}" aria-current="${i === currentIndex ? 'step' : 'false'}">
              <span class="cx-steps__no num" aria-hidden="true">${i + 1}</span>
              ${inner}
            </li>`;
        })}
      </ol>
    </nav>`;
}

/**
 * The order summary. Present on every step, always, with the same figures.
 *
 * A total that appears only at the end is how a buyer discovers a shipping
 * charge after they have already committed. This one is beside them from the
 * first field, and when it changes — because they picked a different country —
 * the change is announced rather than made quietly.
 */
function summary(cart, { currency, zone, digitalOnly }) {
  const converted = currency !== BASE_CURRENCY;
  return html`
    <aside class="cx-consign-summary" aria-labelledby="summary-h" data-summary>
      <h2 class="label" id="summary-h">This order</h2>

      <ul class="cx-consign-summary__lines">
        ${cart.lines.map((l) => html`
        <li>
          <span class="cx-consign-summary__what">${l.title}${(l.quantity ?? 1) > 1 ? ` × ${l.quantity}` : ''}
            <span class="label">${KIND_LABEL[l.kind] || l.kind}</span></span>
          <span class="num">${money(l.minor * (l.quantity ?? 1), currency)}</span>
        </li>`)}
      </ul>

      <dl class="cx-ledger__lines">
        <div class="cx-ledger__row">
          <dt>Subtotal</dt><dd class="num">${money(cart.subtotalMinor, currency)}</dd>
        </div>
        ${cart.discount?.valid && cart.discount.minor > 0 ? html`
        <div class="cx-ledger__row cx-ledger__row--credit">
          <dt>Discount<span class="cx-ledger__sub">${cart.discount.code}</span></dt>
          <dd class="num">−${money(cart.discount.minor, currency)}</dd>
        </div>` : ''}
        <div class="cx-ledger__row">
          <dt>Shipping<span class="cx-ledger__sub">${digitalOnly ? 'Digital delivery' : `${cart.shipping.zone}${cart.shipping.days ? `, ${cart.shipping.days}` : ''}`}</span></dt>
          <dd class="num">${cart.shipping.minor === 0 ? (digitalOnly ? '—' : 'Free') : money(cart.shipping.minor, currency)}</dd>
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
        <p class="cx-ledger__caveat">Shown in ${CURRENCIES[currency].code} at an indicative rate;
          the order is recorded in US dollars at ${money(cart.totalMinor, BASE_CURRENCY)}.</p>` : ''}
      ${cart.tax.note ? html`<p class="cx-ledger__caveat">${cart.tax.note}</p>` : ''}
      ${!digitalOnly && SHIPPING_ZONES[zone] ? html`
        <p class="cx-ledger__caveat">Estimated for ${SHIPPING_ZONES[zone].name}. Crated works are
          insured for their full value.</p>` : ''}
      <p class="cx-ledger__caveat cx-ledger__caveat--strong">No payment is taken anywhere in this
        checkout.</p>
    </aside>`;
}

/** Nothing to consign. */
function nothingRoom() {
  return html`
    <div class="collection__empty">
      <p class="label">Nothing to consign</p>
      <h2 class="collection__empty-title title">The collection is empty</h2>
      <p class="prose">A consignment needs something in it. Every work on this site carries its
        price on the label, so nothing has to be enquired about first.</p>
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

/* ---------------------------------------------------------------------------
   The route
   -------------------------------------------------------------------------- */

function resolveStep(ctx, steps) {
  const asked = ctx.query.get('step');
  return steps.some((s) => s.id === asked) ? asked : steps[0].id;
}

export default {
  id: 'consignment',
  pattern: '/consignment/',
  room: 'consignment',

  title: (ctx) => {
    const digitalOnly = isDigitalOnly(ctx.store);
    const steps = stepsFor(digitalOnly);
    const stepId = resolveStep(ctx, steps);
    const i = steps.findIndex((s) => s.id === stepId);
    return `Consignment, step ${i + 1} of ${steps.length}: ${STEP_DEFS[stepId].name}`;
  },

  description: () =>
    'Checkout. Contact, delivery, review, payment and confirmation, with the order total visible '
    + 'at every step. No payment is taken: the processor is simulated.',

  render(ctx) {
    const store = ctx.store;
    const digitalOnly = isDigitalOnly(store);
    const steps = stepsFor(digitalOnly);
    const stepId = resolveStep(ctx, steps);
    const values = loadForm();
    const { cart } = costCart(store);
    const currency = currencyOf(store);
    const zone = zoneOf(store);
    const units = store.get().units === 'in' ? 'in' : 'cm';

    if (stepId === 'confirmation') {
      return html`
        <section class="consign" data-consign>
          <header class="consign__head">
            <p class="label">Consignment</p>
            <h1 class="consign__title">Consigned</h1>
          </header>
          ${confirmationStep(ctx, steps)}
        </section>`.value;
    }

    if (cart.lines.length === 0) {
      return html`
        <section class="consign" data-consign>
          <header class="consign__head">
            <p class="label">Consignment</p>
            <h1 class="consign__title">Consignment</h1>
          </header>
          ${nothingRoom()}
        </section>`.value;
    }

    let stepMarkup;
    if (stepId === 'contact') stepMarkup = contactStep(values, steps);
    else if (stepId === 'delivery') stepMarkup = deliveryStep(values, steps, cart);
    else if (stepId === 'review') stepMarkup = reviewStep(values, steps, cart, { currency, digitalOnly, units });
    else stepMarkup = paymentStep(values, steps, cart, { currency });

    return html`
      <section class="consign" data-consign data-step="${stepId}">
        <header class="consign__head">
          <p class="label">Consignment</p>
          <h1 class="consign__title">Consignment</h1>
          ${progress(steps, stepId, values)}
        </header>

        <div class="consign__grid">
          <div class="consign__main">${stepMarkup}</div>
          <div class="consign__rail">${summary(cart, { currency, zone, digitalOnly })}</div>
        </div>
      </section>`.value;
  },

  mount(root, ctx) {
    const cleanup = bag();
    const store = ctx.store;
    const digitalOnly = isDigitalOnly(store);
    const steps = stepsFor(digitalOnly);
    const stepId = resolveStep(ctx, steps);
    const form = $('[data-step-form]', root);

    // A collection can go stale between the shop and the till.
    if (stepId !== 'confirmation') {
      const result = reconcile(store);
      if (result.changed) {
        const messages = [...result.removed, ...result.adjusted].map((r) => r.reason).join(' ');
        announce(`The order changed before checkout. ${messages}`, 'assertive');
        const notice = document.createElement('p');
        notice.className = 'consign__notice';
        notice.setAttribute('role', 'status');
        notice.textContent = `The order changed before checkout. ${messages}`;
        $('.consign__main', root)?.prepend(notice);
      }
    }

    /* --- guard against skipping ahead -------------------------------------
       ?step=payment typed into the address bar, or a bookmark from a previous
       sitting whose form is long gone. Send the visitor to the first step that
       is actually incomplete and say why, rather than presenting a Pay button
       above an empty address. */
    if (form && (stepId === 'review' || stepId === 'payment')) {
      const values = loadForm();
      const blocked = firstIncompleteStep(values, steps);
      const blockedIndex = blocked ? steps.findIndex((s) => s.id === blocked) : Infinity;
      if (blocked && blockedIndex < steps.findIndex((s) => s.id === stepId)) {
        announce(`${STEP_DEFS[blocked].name} is not complete yet.`, 'assertive');
        goTo(blocked, { replace: true });
        return cleanup.dispose;
      }
    }

    if (!form) return cleanup.dispose;   // confirmation, or an empty collection

    /* --- persistence ------------------------------------------------------
       Debounced on input so a refresh mid-sentence loses at most a moment's
       typing, and immediate on change so a select or a checkbox is never
       missed. */
    const persist = () => saveForm({ ...loadForm(), ...readForm(form) });
    const persistSoon = debounce(persist, 400);
    cleanup(() => persistSoon.cancel());
    cleanup(on(form, 'input', () => persistSoon()));
    cleanup(on(form, 'change', () => { persistSoon.cancel(); persist(); }));

    /* --- validation on blur ----------------------------------------------
       `focusout` rather than `blur`, because blur does not bubble and this is
       one delegated listener rather than one per field. */
    cleanup(on(form, 'focusout', (e) => {
      const el = e.target;
      if (!(el instanceof HTMLElement) || !el.name) return;
      const schema = schemaFor(stepId);
      if (!(el.name in schema)) return;
      const values = { ...loadForm(), ...readForm(form) };
      const message = schema[el.name](values[el.name], values);
      setFieldError(form, el.name, message);
    }));

    /* --- the country changes the price ------------------------------------
       Derived rather than asked twice: nobody should have to tell a shop their
       country and then separately tell it their shipping zone. The re-costing
       is announced, because a total that moves without saying so is exactly the
       thing this site refuses to do. */
    cleanup(on(form, 'change', '[name="country"]', (e, el) => {
      const zone = zoneForCountry(el.value);
      if (zone === zoneOf(store)) { relabelPostcode(form, el.value); return; }
      store.set({ zone });
      relabelPostcode(form, el.value);
      const { cart } = costCart(store);
      const z = SHIPPING_ZONES[zone];
      announce(`Shipping to ${z.name}, ${z.days}. Total is now ${money(cart.totalMinor, currencyOf(store))}.`, 'assertive');
    }));

    /* --- submit ----------------------------------------------------------- */
    cleanup(on(form, 'submit', async (e) => {
      e.preventDefault();
      if (form.dataset.busy === 'true') return;

      const values = { ...loadForm(), ...readForm(form) };
      saveForm(values);

      const schema = schemaFor(stepId);
      const { valid, errors, firstErrorField } = validateForm(values, schema);

      // Clear anything that has been fixed, set anything that has not.
      for (const name of Object.keys(schema)) setFieldError(form, name, errors[name] || null);

      if (!valid) {
        const count = Object.keys(errors).length;
        announce(`${count} thing${count === 1 ? '' : 's'} to fix. ${errors[firstErrorField]}`, 'assertive');
        focusField(form, firstErrorField);
        return;
      }

      if (stepId !== 'payment') {
        goTo(nextOf(stepId, steps));
        return;
      }

      await pay(values);
    }));

    /* --- payment ---------------------------------------------------------- */

    async function pay(values) {
      const button = $('[data-role="pay"]', form);
      const status = $('[data-pay-status]', form);
      const errorEl = $('[data-pay-error]', form);

      const { cart } = costCart(store);
      if (cart.lines.length === 0) {
        announce('There is nothing left in this order.', 'assertive');
        goTo('contact', { replace: true });
        return;
      }

      form.dataset.busy = 'true';
      form.setAttribute('aria-busy', 'true');
      if (button) button.disabled = true;
      if (errorEl) errorEl.textContent = '';
      if (status) {
        status.textContent = `Contacting the ${provider.name}. This takes a moment; please do not close the page.`;
        // The button that had focus has just been disabled. Focus follows the
        // process rather than falling to the top of the document.
        status.focus({ preventScroll: true });
      }

      const customer = {
        name: values.name,
        email: values.email,
        phone: values.phone || null,
        zone: zoneOf(store),
        delivery: digitalOnly ? null : {
          address1: values.address1,
          address2: values.address2 || null,
          city: values.city,
          region: values.region || null,
          postcode: values.postcode,
          country: values.country,
          countryName: countryByCode(values.country)?.name ?? values.country,
          note: values.note || null,
        },
      };

      let order;
      try {
        // The order is created BEFORE the payment call, in `pending`, so a
        // successful authorisation always has a record to attach itself to.
        // Creating it afterwards is how a payment ends up with nothing to point
        // at when the page is closed a second too early.
        order = createOrder({
          cart: { ...cart, currency: BASE_CURRENCY },
          customer,
          paymentRef: null,
        });
      } catch (err) {
        return fail({ message: err.message, retryable: false });
      }

      let result;
      try {
        result = await provider.pay(order, { outcome: values.outcome, signal: ctx.signal });
      } catch (err) {
        result = { ok: false, error: { code: 'processing_error', message: String(err?.message || err), retryable: true } };
      }

      if (ctx.signal.aborted) return;   // navigated away mid-authorisation

      if (!result.ok) return fail(result.error);

      const paid = transition({ ...order, paymentRef: result.ref }, 'paid', {
        note: `${provider.name}${provider.simulated ? ' (simulated)' : ''}, reference ${result.ref}.`,
      });

      // Last check before it is written down: do the stored totals still agree
      // with the stored lines? A record that fails this is corrupt, and showing
      // it to the buyer as authoritative would be worse than refusing it.
      const check = verifyOrderTotals(paid);
      if (!check.ok) {
        return fail({ message: `The order could not be recorded: ${check.reason}. Nothing was charged.`, retryable: false });
      }

      const orders = Array.isArray(store.get().orders) ? store.get().orders : [];
      store.set({ orders: [paid, ...orders].slice(0, 60) });

      clearCart(store, { silent: true });
      sessionStore.remove(FORM_KEY);

      announce(`Consigned. Order ${paid.id}. Nothing was charged.`);
      window.__router?.navigate(`/accession/${paid.id}/`, { instant: true });
    }

    function fail(error) {
      form.dataset.busy = 'false';
      form.removeAttribute('aria-busy');
      const button = $('[data-role="pay"]', form);
      const status = $('[data-pay-status]', form);
      const errorEl = $('[data-pay-error]', form);

      if (button) button.disabled = false;
      if (status) status.textContent = '';
      const message = error?.retryable
        ? `${error.message} Nothing was charged.`
        : `${error?.message || 'The payment could not be completed.'} Choose a different simulated result, or go back and change the order.`;
      if (errorEl) {
        errorEl.textContent = message;
        errorEl.setAttribute('tabindex', '-1');
        errorEl.focus({ preventScroll: true });
      }
      announce(message, 'assertive');
    }

    /* --- keep the summary honest ------------------------------------------
       The rail is repainted whenever anything that moves a figure moves. It is
       the only part of the page that is repainted: the form is left strictly
       alone so a repaint can never eat a half-typed field.

       `immediate: true` is load-bearing, not tidiness.

       render() is pure and paints the rail from the cart as it was on
       navigation. mount() then calls reconcile(), which can REMOVE a sold
       original or CAP a quantity against a closed edition, and commits that
       corrected cart to the store. Registering this subscription afterwards
       means the change has already happened and is never observed - so the
       buyer went on reading the pre-reconcile total while the order that would
       be recorded was the corrected one. A checkout that displays one figure
       and records another is the worst defect this page could have.

       Painting immediately from the live store closes it, and does so
       regardless of the order these statements happen to appear in - which
       matters more than moving the reconcile call, because the next person to
       add something to mount() should not have to know about this. */
    cleanup(store.subscribe(
      (s) => ({ lines: s.cart?.lines, code: s.cart?.discountCode, zone: s.zone, currency: s.currency }),
      () => {
        const rail = $('[data-summary]', root);
        if (!rail) return;
        const { cart } = costCart(store);
        renderInto(rail.parentElement, summary(cart, {
          currency: currencyOf(store),
          zone: zoneOf(store),
          digitalOnly,
        }));
      },
      { immediate: true }
    ));

    return cleanup.dispose;
  },
};

/* ---------------------------------------------------------------------------
   Helpers
   -------------------------------------------------------------------------- */

/** Read every named control in a form into a plain object. */
function readForm(form) {
  const values = {};
  for (const el of $$('input, select, textarea', form)) {
    if (!el.name) continue;
    if (el.type === 'checkbox') values[el.name] = el.checked;
    else if (el.type === 'radio') { if (el.checked) values[el.name] = el.value; }
    else values[el.name] = el.value;
  }
  return values;
}

/**
 * Show or clear one field's error.
 *
 * Three things move together, and all three matter: the visible text, the
 * `aria-invalid` state that a screen reader reports when the field is entered,
 * and nothing else. The describedby wiring is already in the markup and is left
 * alone, so the description a screen reader has cached stays valid.
 */
function setFieldError(form, name, message) {
  const errEl = form.querySelector(`[data-err="${name}"]`);
  const input = form.querySelector(`[name="${name}"]`);
  if (errEl) errEl.textContent = message || '';
  if (input) input.setAttribute('aria-invalid', message ? 'true' : 'false');
  const wrap = form.querySelector(`[data-field="${name}"]`);
  if (wrap) wrap.classList.toggle('cx-field--invalid', !!message);
}

function focusField(form, name) {
  const input = form.querySelector(`[name="${name}"]`);
  if (input instanceof HTMLElement) input.focus({ preventScroll: false });
}

/** The postcode field is called something different in every country. */
function relabelPostcode(form, countryCode) {
  const label = form.querySelector('label[for="f-postcode"]');
  const input = form.querySelector('#f-postcode');
  if (label) label.textContent = postcodeLabel(countryCode);
  if (input) {
    if (postcodeNumeric(countryCode)) input.setAttribute('inputmode', 'numeric');
    else input.removeAttribute('inputmode');
  }
}

/** Move to a step. `instant`, because nothing in this room animates. */
function goTo(stepId, { replace = false } = {}) {
  if (!stepId) return;
  window.__router?.navigate(`/consignment/?step=${stepId}`, { instant: true, replace });
}
