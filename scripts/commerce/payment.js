/**
 * Payment.
 *
 * =============================================================================
 * NOTHING HERE TAKES MONEY.
 * =============================================================================
 * This is a static site. There is no server, no secret key, and therefore no
 * possible way to charge a card. What ships is a MOCK provider that behaves the
 * way a real one behaves — it takes time, it sometimes fails, and it fails for
 * reasons a buyer would recognise — so that every branch of the checkout is
 * built against real behaviour rather than an optimistic `return {ok:true}`.
 *
 * Alongside it is a Stripe adapter written out to the shape a real integration
 * takes, marked clearly at every point where a server is required. Switching
 * between them is one constant, `ACTIVE_PROVIDER`.
 *
 * -----------------------------------------------------------------------------
 * THE INTERFACE
 * -----------------------------------------------------------------------------
 *   provider = {
 *     id,                  stable string
 *     name,                shown to the buyer
 *     simulated,           true when no money can move; the UI SAYS SO
 *     needsServer,         true when this adapter cannot work from a static host
 *     async pay(order, options) -> { ok, ref, error }
 *   }
 *
 * `pay` never throws. A rejected promise from a payment call is how a checkout
 * ends up in the state where the buyer does not know whether they have been
 * charged, so every failure comes back as a described, typed result:
 *
 *   error = { code, message, retryable, field? }
 *
 * `retryable` is the difference between "try again" and "use another card", and
 * the checkout renders a different action for each.
 */

import { formatMoney } from '../lib/pricing.js';

/* ---------------------------------------------------------------------------
   Which adapter is live.

   'mock'   — the simulated processor. The only one that can work here.
   'stripe' — the real shape, which will refuse to run without a server.
   -------------------------------------------------------------------------- */
export const ACTIVE_PROVIDER = 'mock';

/* ---------------------------------------------------------------------------
   Failure codes
   -------------------------------------------------------------------------- */

export const PAYMENT_ERRORS = {
  card_declined: {
    code: 'card_declined',
    message: 'The card was declined. No reason is given to the merchant; the bank will tell the cardholder.',
    retryable: false,
    field: 'outcome',
  },
  insufficient_funds: {
    code: 'insufficient_funds',
    message: 'The card was declined for insufficient funds.',
    retryable: false,
    field: 'outcome',
  },
  expired_card: {
    code: 'expired_card',
    message: 'That card has expired.',
    retryable: false,
    field: 'outcome',
  },
  network_error: {
    code: 'network_error',
    message: 'The payment processor could not be reached. Nothing was charged. Try again.',
    retryable: true,
  },
  processing_error: {
    code: 'processing_error',
    message: 'The processor failed while handling the payment. Nothing was charged. Try again in a moment.',
    retryable: true,
  },
  no_server: {
    code: 'no_server',
    message: 'This adapter needs a server to create a payment session. See scripts/commerce/payment.js.',
    retryable: false,
  },
  empty_order: {
    code: 'empty_order',
    message: 'There is nothing to pay for.',
    retryable: false,
  },
};

/* ---------------------------------------------------------------------------
   Test outcomes

   Deterministic, not random. A checkout whose failure path only appears one time
   in twenty is a checkout whose failure path is never actually tested. Every
   outcome below can be chosen deliberately, from the payment step or from the
   URL, and it will happen every time.

   The card numbers are Stripe's published test numbers, so the mapping here is
   the same mapping the real adapter would inherit. They are documentation: the
   payment step selects an outcome from a radio group rather than asking anyone
   to type a card number into a page that cannot charge one.
   -------------------------------------------------------------------------- */

export const TEST_OUTCOMES = {
  approve: {
    id: 'approve',
    label: 'Approved',
    note: 'The payment succeeds after a short delay.',
    stripeTestCard: '4242 4242 4242 4242',
    error: null,
  },
  decline: {
    id: 'decline',
    label: 'Card declined',
    note: 'The bank refuses the charge. Not retryable with the same card.',
    stripeTestCard: '4000 0000 0000 0002',
    error: 'card_declined',
  },
  insufficient: {
    id: 'insufficient',
    label: 'Insufficient funds',
    note: 'Declined for funds. Not retryable with the same card.',
    stripeTestCard: '4000 0000 0000 9995',
    error: 'insufficient_funds',
  },
  expired: {
    id: 'expired',
    label: 'Expired card',
    note: 'Declined as expired. Not retryable with the same card.',
    stripeTestCard: '4000 0000 0000 0069',
    error: 'expired_card',
  },
  network: {
    id: 'network',
    label: 'Network failure',
    note: 'The processor is unreachable. Nothing is charged; retrying is correct.',
    stripeTestCard: null,
    error: 'network_error',
  },
  processing: {
    id: 'processing',
    label: 'Processing error',
    note: 'The processor fails mid-call. Nothing is charged; retrying is correct.',
    stripeTestCard: '4000 0000 0000 0119',
    error: 'processing_error',
  },
};

const CARD_TO_OUTCOME = Object.fromEntries(
  Object.values(TEST_OUTCOMES)
    .filter((o) => o.stripeTestCard)
    .map((o) => [o.stripeTestCard.replace(/\s/g, ''), o.id])
);

/**
 * Resolve the outcome for a call, in a fixed order of precedence:
 *
 *   1. an explicit `outcome` passed by the caller (the payment step's radios)
 *   2. a test card number, if an adapter was handed one
 *   3. `?pay=decline` in the URL, which is how this is driven from a script or
 *      a link without touching the UI
 *   4. approve
 */
export function resolveOutcome({ outcome = null, testCard = null } = {}) {
  if (outcome && TEST_OUTCOMES[outcome]) return TEST_OUTCOMES[outcome];

  if (testCard) {
    const digits = String(testCard).replace(/\D/g, '');
    const id = CARD_TO_OUTCOME[digits];
    if (id) return TEST_OUTCOMES[id];
  }

  try {
    const fromUrl = new URLSearchParams(globalThis.location?.search || '').get('pay');
    if (fromUrl && TEST_OUTCOMES[fromUrl]) return TEST_OUTCOMES[fromUrl];
  } catch { /* no location, e.g. under a test runner */ }

  return TEST_OUTCOMES.approve;
}

/* ---------------------------------------------------------------------------
   A payment reference

   Shaped like a processor's: a prefix, a timestamp in base 36, and a random
   tail. It is not an order number — the order number belongs to the shop and is
   generated by lib/orders.js. Keeping the two distinct matters the first time
   someone has to reconcile a statement against a ledger.
   -------------------------------------------------------------------------- */
function paymentRef(prefix) {
  const t = Date.now().toString(36);
  const bytes = new Uint8Array(6);
  const c = globalThis.crypto;
  if (c?.getRandomValues) c.getRandomValues(bytes);
  else for (let i = 0; i < 6; i++) bytes[i] = Math.floor(Math.random() * 256);
  const tail = Array.from(bytes, (b) => b.toString(36).padStart(2, '0')).join('').slice(0, 10);
  return `${prefix}_${t}${tail}`;
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * How long the simulated processor takes.
 *
 * A real card authorisation is between half a second and three. Returning
 * instantly would mean the pending state — the disabled button, the "do not
 * refresh" line, the double-submit guard — never gets exercised, and those are
 * the parts that go wrong in production.
 *
 * Two notes. This is a delay, not an animation: at --stillness 0 the payment
 * step shows a static "contacting the processor" line and no motion whatsoever.
 * And the delay is shortened, not removed, when the visitor has asked for
 * reduced motion, because a wait is a wait.
 */
function simulatedLatency(outcome) {
  const reduced = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches;
  const base = outcome.id === 'network' ? 2400 : 900;   // a timeout takes longer
  const spread = outcome.id === 'network' ? 600 : 700;
  const ms = base + Math.random() * spread;
  return reduced ? Math.min(ms, 600) : ms;
}

/* ===========================================================================
   THE MOCK PROVIDER
   ======================================================================== */

export const mockProvider = {
  id: 'mock',
  name: 'Simulated processor',
  simulated: true,
  needsServer: false,

  /**
   * The sentence the checkout is required to show, verbatim, wherever this
   * provider is in use. It lives here rather than in the view so it cannot be
   * quietly softened by whoever redesigns the payment step next.
   */
  disclosure:
    'No payment is taken and no card details are collected. This is a demonstration of the '
    + 'checkout, running entirely in your browser. Nothing is sent anywhere and nothing is charged.',

  /**
   * @param {object} order    an order record from lib/orders.js
   * @param {object} [opts]
   * @param {string} [opts.outcome]   a TEST_OUTCOMES id, chosen at the payment step
   * @param {string} [opts.testCard]  a card number, for adapters that receive one
   * @param {AbortSignal} [opts.signal]
   */
  async pay(order, opts = {}) {
    if (!order?.totals || !Number.isInteger(order.totals.totalMinor)) {
      return { ok: false, ref: null, error: PAYMENT_ERRORS.empty_order };
    }
    if (order.totals.totalMinor <= 0) {
      // A zero total is legitimate — a free preview licence — and must not be
      // sent to a processor at all. It is complete the moment it is asked for.
      return { ok: true, ref: paymentRef('free'), error: null, free: true };
    }

    const outcome = resolveOutcome(opts);
    await wait(simulatedLatency(outcome));

    if (opts.signal?.aborted) {
      return { ok: false, ref: null, error: { ...PAYMENT_ERRORS.processing_error, message: 'The payment was abandoned before it completed. Nothing was charged.' } };
    }

    if (outcome.error) {
      return { ok: false, ref: null, error: { ...PAYMENT_ERRORS[outcome.error], outcome: outcome.id } };
    }

    return {
      ok: true,
      ref: paymentRef('sim'),
      error: null,
      // Echoed so the confirmation can state exactly what was NOT charged.
      amount: {
        minor: order.totals.totalMinor,
        currency: order.totals.currency || 'USD',
        display: formatMoney(order.totals.totalMinor, order.totals.currency || 'USD'),
      },
    };
  },
};

/* ===========================================================================
   THE STRIPE ADAPTER

   Not a stub in the sense of "empty". This is the whole integration written
   down, with the two halves marked, because the shape of the thing is the part
   that is easy to get wrong and it is easier to get right if it is written
   before the server exists.
   ======================================================================== */

/**
 * Where each piece runs, and why.
 *
 * ---------------------------------------------------------------------------
 * 1. BROWSER — collect the intent, not the amount
 * ---------------------------------------------------------------------------
 *    POST /api/checkout/session
 *      {
 *        items: [{ sku, quantity, options }],   // sku + configuration ONLY
 *        zone, discountCode, email
 *      }
 *
 *    The body carries no prices. Not one. The browser knows the total — it is
 *    printed on the page — but what the browser knows is not evidence. Anyone
 *    can open the console and call this endpoint with `totalMinor: 1`. If the
 *    server accepts a client-supplied amount, the shop can be bought out for a
 *    cent, and it will be.
 *
 * ---------------------------------------------------------------------------
 * 2. SERVER — recompute, then create the session
 * ---------------------------------------------------------------------------
 *    The server imports the SAME scripts/lib/pricing.js and recomputes every
 *    line from the sku and the chosen options, against its own catalogue and its
 *    own edition counts. One pricing module, two runtimes: the buyer and the
 *    server can never be quoting different rules, and the number the buyer saw
 *    is reproducible.
 *
 *    It also checks what only it can check:
 *      - is this original still unsold? (a race between two buyers is real)
 *      - does the edition have the requested quantity left?
 *      - is the discount code live, in date, and not already spent?
 *
 *    Then, with the secret key that must never reach a browser:
 *
 *      const session = await stripe.checkout.sessions.create({
 *        mode: 'payment',
 *        line_items: serverPricedLines,        // server figures, always
 *        customer_email: email,
 *        client_reference_id: order.id,        // ours, for reconciliation
 *        metadata: { orderId: order.id },
 *        automatic_tax: { enabled: true },     // Stripe Tax, not our estimate
 *        shipping_address_collection: physical ? { allowed_countries } : undefined,
 *        success_url: `${origin}/accession/${order.id}/?session={CHECKOUT_SESSION_ID}`,
 *        cancel_url: `${origin}/consignment/?step=payment&cancelled=1`,
 *      });
 *      return { url: session.url };
 *
 *    The order is written server-side as `pending` BEFORE the session is
 *    created, so a payment that succeeds always has a record to attach to.
 *
 * ---------------------------------------------------------------------------
 * 3. BROWSER — hand over
 * ---------------------------------------------------------------------------
 *    location.href = url;
 *
 *    The card is entered on Stripe's page, on Stripe's origin. No card number
 *    ever touches this site, which is the entire reason to use Checkout: PCI
 *    scope stays with the processor.
 *
 * ---------------------------------------------------------------------------
 * 4. SERVER — the webhook is what makes the sale real
 * ---------------------------------------------------------------------------
 *    POST /api/webhooks/stripe
 *
 *      const event = stripe.webhooks.constructEvent(
 *        rawBody, req.headers['stripe-signature'], process.env.STRIPE_WEBHOOK_SECRET
 *      );
 *
 *    Verify the signature against the RAW body — a parsed body will not verify,
 *    and an unverified webhook is an open endpoint that anyone can use to mark
 *    orders paid.
 *
 *    On `checkout.session.completed`:
 *      - confirm payment_status === 'paid'
 *      - transition the order pending -> paid  (lib/orders.js, same machine)
 *      - decrement the edition, mark an original sold
 *      - issue licence download tokens, scoped and expiring
 *      - send the confirmation email
 *
 *    Idempotently, keyed on event.id. Stripe retries a webhook it did not get a
 *    2xx for, and a non-idempotent handler ships the print twice.
 *
 *    The success_url is NOT the confirmation. A buyer can close the tab before
 *    the redirect, and the redirect can be forged by typing it. The webhook is
 *    the only thing that says money moved. /accession/:id/ therefore reads the
 *    order's server state and shows "confirming payment" until the webhook has
 *    landed, rather than declaring success on arrival.
 *
 * ---------------------------------------------------------------------------
 * ALSO REQUIRED, AND NOT OPTIONAL
 * ---------------------------------------------------------------------------
 *    - `payment_intent.payment_failed`  -> order pending -> failed
 *    - `charge.refunded`                -> order -> refunded
 *    - `checkout.session.expired`       -> release the reserved edition slot
 *    - a reconciliation job that finds paid sessions with no local order, which
 *      is what a dropped webhook looks like from the shop's side
 */
export const stripeProvider = {
  id: 'stripe',
  name: 'Stripe Checkout',
  simulated: false,
  needsServer: true,

  disclosure:
    'Payment is handled by Stripe. Card details are entered on Stripe’s own page and never reach this site.',

  /** Where the server endpoints would live. */
  endpoints: {
    createSession: '/api/checkout/session',
    webhook: '/api/webhooks/stripe',
  },

  async pay(order, opts = {}) {
    // Deliberately honest. The failure is the point: this adapter is complete
    // apart from the half that cannot exist on a static host, and pretending
    // otherwise by falling back to the mock would hide exactly that.
    if (!globalThis.fetch) {
      return { ok: false, ref: null, error: PAYMENT_ERRORS.no_server };
    }

    try {
      const response = await fetch(this.endpoints.createSession, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        signal: opts.signal,
        body: JSON.stringify({
          // Identity and configuration only. Never an amount. See above.
          items: order.lines.map((l) => ({
            sku: l.id,
            slug: l.slug,
            kind: l.kind,
            quantity: l.quantity ?? 1,
            options: l.meta ?? {},
          })),
          zone: order.customer?.zone ?? null,
          discountCode: order.totals?.discountCode ?? null,
          email: order.customer?.email ?? null,
          clientReferenceId: order.id,
        }),
      });

      if (!response.ok) {
        return { ok: false, ref: null, error: PAYMENT_ERRORS.no_server };
      }

      const { url } = await response.json();
      if (!url) return { ok: false, ref: null, error: PAYMENT_ERRORS.processing_error };

      // Hand over to Stripe. The promise below never settles, because the
      // document is being replaced; the confirmation arrives at success_url.
      globalThis.location.assign(url);
      return new Promise(() => {});
    } catch {
      // There is no /api on a static host, so this is where it lands today.
      return { ok: false, ref: null, error: PAYMENT_ERRORS.no_server };
    }
  },
};

/* ===========================================================================
   The live provider
   ======================================================================== */

const PROVIDERS = { mock: mockProvider, stripe: stripeProvider };

/** The one the checkout uses. Selected by ACTIVE_PROVIDER, above. */
export const provider = PROVIDERS[ACTIVE_PROVIDER] || mockProvider;

/** For a build or a test that wants the other one explicitly. */
export function getProvider(id) {
  return PROVIDERS[id] || null;
}
