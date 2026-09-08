/**
 * /accession/:ref/  —  the accession record.
 *
 * This is the page a buyer lands on after checkout, and it is deliberately not a
 * receipt. A receipt is a record of a payment; an accession record is a record of
 * an OBJECT — what it is, what it is made of, which number it is, when it entered
 * the collection, and what happens to it next. The money is on it, because prices
 * are never hidden on this site, but the money is not what the page is about.
 *
 * FOUR THINGS THIS PAGE REFUSES TO FAKE
 *
 * 1. THE RECORD LIVES IN THIS BROWSER. There is no server. Clearing site data
 *    loses it. The page says so, at the top, and offers two ways to keep a copy
 *    before it offers anything else.
 *
 * 2. THE TOTAL IS CHECKED BEFORE IT IS SHOWN. verifyOrderTotals() re-adds the
 *    lines. If they do not agree with the stored total, the page says which two
 *    numbers disagree and declines to present either as authoritative. Showing a
 *    total that does not add up would be worse than showing none.
 *
 * 3. NOTHING WAS CHARGED. Payment on this site is simulated behind a provider
 *    interface. That sentence appears on the record itself, not in a footnote.
 *
 * 4. A LICENCE FILE CANNOT BE GATED HERE. The master is a static asset; anything
 *    the browser can render, the browser can already reach. The file is genuinely
 *    produced — resampled from the master to the purchased size in a worker, with
 *    the same engine the download studio uses — and the page states plainly that a
 *    real deployment issues it from a server instead.
 */

import { html, raw } from '../lib/store.js';
import { $, $$, on, bag, announce, num } from '../core/dom.js';
import { withBase } from '../core/router.js';
import { normaliseOrderId, ORDER_STATES, COMMISSION_STATES, verifyOrderTotals, describeOrder } from '../lib/orders.js';
import { formatMoney } from '../lib/pricing.js';
import { workBySlug } from '../../data/catalogue.js';
import {
  buildCertificates,
  certificateRecordJson,
  deliveryExpectation,
  formatRecordDate,
} from '../commerce/certificate.js';

const STUDIO_EMAIL = 'studio@saksham.example';
/**
 * A URL for an attribute value.
 *
 * escapeHtml() escapes the forward slash as well as the usual five, which is
 * correct — `&#47;works&#47;drift-1&#47;` decodes back to a working path — but it
 * is unreadable, and this is a document a collector may well view the source of.
 * This escapes exactly the characters that can break out of a double-quoted
 * attribute value and leaves the path legible. Every value passed to it is one
 * this site constructed: withBase() over a literal, a catalogue slug, or an id
 * that has already been through normaliseOrderId's fixed pattern.
 */
const url = (path) => raw(String(path)
  .replace(/&/g, '&amp;')
  .replace(/"/g, '&quot;')
  .replace(/</g, '&lt;')
  .replace(/>/g, '&gt;'));


// ---------------------------------------------------------------------------
// Lookup
// ---------------------------------------------------------------------------

/**
 * Find the record. Orders and commissions are kept in separate arrays but share
 * an id space (the SK/CM prefix separates them), so both are searched and the
 * caller is told which kind came back.
 */
function findRecord(store, ref) {
  const id = normaliseOrderId(ref);
  if (!id) return { id: null, record: null, kind: null, malformed: true };
  const state = store.get();
  const order = (state.orders ?? []).find((o) => o.id === id);
  if (order) return { id, record: order, kind: 'order', malformed: false };
  const commission = (state.commissions ?? []).find((c) => c.id === id);
  if (commission) return { id, record: commission, kind: 'commission', malformed: false };
  return { id, record: null, kind: null, malformed: false };
}

// ---------------------------------------------------------------------------
// Markup fragments
// ---------------------------------------------------------------------------

/**
 * One certificate.
 *
 * A <dl> rather than a table: these are name/value pairs about one object, which
 * is exactly what a description list is for, and it lets the wall-label typography
 * come across intact to a screen reader.
 */
function certificateBlock(cert, index) {
  const dims = cert.dimensions;
  const rows = [];

  rows.push(fact('Medium', cert.materials));
  if (dims) rows.push(fact('Dimensions', raw(html`${dims.cm}<span class="certificate__alt"> · ${dims.inches}</span>`.value)));
  if (cert.pixels) rows.push(fact('File', `${num(cert.pixels.width)} × ${num(cert.pixels.height)} pixels`));
  rows.push(fact('Edition', cert.editionText));
  rows.push(fact('Recorded', raw(html`<span class="smallcaps">${cert.recordedOn}</span>`.value)));
  if (cert.quantity > 1) rows.push(fact('Quantity', String(cert.quantity)));
  rows.push(fact('Price paid', raw(html`<span class="price certificate__price">${cert.priceFormatted}</span>`.value)));

  const workHref = cert.slug ? withBase(`/works/${cert.slug}/`) : null;

  return html`
    <article class="certificate" aria-labelledby="cert-${index}-title">
      <div class="certificate__plate">
        <header class="certificate__head">
          <p class="certificate__house smallcaps">Studio Saksham · Bengaluru</p>
          <p class="certificate__kind label">${cert.kindLabel} · Certificate of authenticity</p>
        </header>

        <hr class="certificate__rule certificate__rule--double" aria-hidden="true">

        <h3 class="certificate__title title" id="cert-${index}-title">${cert.title}</h3>
        ${cert.seriesName ? html`<p class="certificate__series">${cert.seriesName}${cert.year ? html`, ${String(cert.year)}` : ''}</p>` : ''}
        ${cert.statement ? html`<p class="certificate__statement">${cert.statement}</p>` : ''}

        <dl class="certificate__facts">${rows}</dl>

        <hr class="certificate__rule" aria-hidden="true">

        <div class="certificate__foot">
          <div class="certificate__number">
            <p class="label">Accession number</p>
            <p class="certificate__code mono">${cert.code}</p>
            <p class="certificate__derive">
              The code above is not an index into a list. It carries the work, the
              number and the date inside itself, with a checksum, and can be
              checked at <a href="${url(withBase('/provenance/'))}">the provenance lookup</a>
              on any machine, offline.
            </p>
          </div>
          <div class="certificate__signature">
            <p class="certificate__hand" aria-hidden="true">Saksham</p>
            <hr class="certificate__rule certificate__rule--sign" aria-hidden="true">
            <p class="label">Saksham, artist</p>
            <p class="certificate__derive">
              The certificate that travels with the work is signed in ink. This is
              the record of it.
            </p>
          </div>
        </div>

        ${workHref ? html`<p class="certificate__link"><a href="${url(workHref)}">See ${cert.title} on the wall</a></p>` : ''}
      </div>
    </article>`;
}

function fact(term, value) {
  return html`<div class="certificate__fact"><dt class="label">${term}</dt><dd>${value}</dd></div>`;
}

/** Order totals, or a plain statement that they do not add up. */
function totalsBlock(order, verification) {
  const t = order.totals ?? {};
  const cur = t.currency ?? 'USD';

  if (!verification.ok) {
    return html`
      <section class="accession__totals accession__totals--broken" aria-labelledby="totals-heading">
        <h2 class="label" id="totals-heading">Total</h2>
        <p class="accession__alert" role="note">
          This record does not add up, so no total is shown. ${verification.reason}.
          The individual prices above are as they were recorded. Please write to
          <a href="mailto:${STUDIO_EMAIL}">${STUDIO_EMAIL}</a> quoting
          ${order.id} and the studio will reconcile it by hand.
        </p>
      </section>`;
  }

  const line = (label, minor, extra = '') => html`
    <div class="accession__total-row">
      <dt>${label}${extra ? html` <span class="accession__qualifier">${extra}</span>` : ''}</dt>
      <dd class="num">${formatMoney(minor, cur)}</dd>
    </div>`;

  return html`
    <section class="accession__totals" aria-labelledby="totals-heading">
      <h2 class="label" id="totals-heading">Total</h2>
      <dl class="accession__total-list">
        ${line('Subtotal', t.subtotalMinor ?? 0)}
        ${t.discountMinor ? line('Discount', -t.discountMinor, t.discountCode ?? '') : ''}
        ${line('Shipping', t.shippingMinor ?? 0)}
        ${line('Tax', t.taxMinor ?? 0)}
        <div class="accession__total-row accession__total-row--grand">
          <dt>Total</dt>
          <dd class="price" data-total>${formatMoney(t.totalMinor ?? 0, cur)}</dd>
        </div>
      </dl>
      <p class="accession__verified">
        Checked: the lines above re-add to this total.
      </p>
    </section>`;
}

/** The licence delivery panel — one per licensed line. */
/**
 * Only three encodings exist in a browser canvas. A licence bought as TIFF is a
 * real request the studio can meet by hand and this page cannot, so it is named
 * and explained rather than quietly delivered as something else.
 */
const ENCODERS = {
  jpeg: { mime: 'image/jpeg', ext: 'jpg', quality: 0.94, label: 'JPEG' },
  jpg: { mime: 'image/jpeg', ext: 'jpg', quality: 0.94, label: 'JPEG' },
  png: { mime: 'image/png', ext: 'png', quality: undefined, label: 'PNG' },
  webp: { mime: 'image/webp', ext: 'webp', quality: 0.94, label: 'WebP' },
};

function encoderFor(format) {
  return ENCODERS[String(format ?? 'jpeg').toLowerCase()] ?? null;
}

function deliveryPanel(cert, index) {
  const px = cert.pixels;
  if (!px) return '';
  const encoder = encoderFor(cert.format);
  const wanted = String(cert.format ?? 'jpeg').toUpperCase();
  return html`
    <section class="accession__file" data-file-panel
             data-slug="${cert.slug ?? ''}"
             data-width="${String(px.width)}"
             data-height="${String(px.height)}"
             data-format="${cert.format ?? 'jpeg'}"
             data-code="${cert.code}"
             aria-labelledby="file-${index}-heading">
      <h3 class="label" id="file-${index}-heading">${cert.title} — ${cert.kindLabel}</h3>
      <p class="accession__file-spec mono">${num(px.width)} × ${num(px.height)} px · ${(px.width * px.height / 1e6).toFixed(1)} megapixels · ${encoder ? encoder.label : `${wanted} (see below)`}</p>
      ${encoder ? '' : html`
        <p class="accession__file-body">
          Your licence is for ${wanted}, which a browser cannot write. The file
          below is delivered as a PNG at the same pixel dimensions, with no loss;
          write to <a href="mailto:${STUDIO_EMAIL}">${STUDIO_EMAIL}</a> quoting
          ${cert.code} for the ${wanted} original.
        </p>`}

      <p class="accession__file-body">
        The file is resampled here, in this tab, from the studio master down to the
        size on your licence — Lanczos-3 in linear light, the same engine the
        download studio uses for its comparison. It takes a few seconds and will
        not freeze the page while it runs.
      </p>

      <div class="accession__file-actions">
        <button type="button" class="doc-btn" data-prepare
                aria-describedby="file-${index}-status">Prepare the file</button>
        <button type="button" class="doc-btn doc-btn--quiet" data-cancel hidden>Stop</button>
      </div>

      <div class="accession__file-progress" data-progress-wrap hidden>
        <progress data-progress max="100" value="0" aria-labelledby="file-${index}-heading"></progress>
      </div>

      <p class="accession__file-status" id="file-${index}-status" data-status>
        Not yet prepared.
      </p>

      <p class="accession__file-honest">
        A site with no server cannot put a file behind a payment: the master is a
        static asset, so any browser that can render this page can already reach
        it. Nothing here pretends otherwise. A real deployment issues this file
        from the studio's server against your order, as a signed link that expires.
      </p>
    </section>`;
}

/** Status, expressed the way a registrar would write it. */
function statusLine(record, states) {
  const s = states[record.status];
  const label = s?.label ?? record.status;
  const last = record.history?.[record.history.length - 1];
  return html`
    <div class="accession__status">
      <p class="label">Status</p>
      <p class="accession__status-value">${label}</p>
      ${last ? html`<p class="accession__status-when smallcaps">since ${formatRecordDate(last.at)}</p>` : ''}
    </div>`;
}

/** The "keep a copy" controls. */
function keepBlock(order) {
  return html`
    <section class="accession__keep" aria-labelledby="keep-heading" data-no-print>
      <h2 class="label" id="keep-heading">Keep a copy</h2>
      <p class="accession__keep-body">
        This record is stored in this browser and nowhere else. If you clear site
        data, use a different device, or open the site in a private window, it is
        gone — and because there is no server, the studio cannot send you another.
        Take a copy now.
      </p>
      <div class="accession__keep-actions">
        <button type="button" class="doc-btn" data-print>Print this record</button>
        <a class="doc-btn doc-btn--quiet" data-download-json download="${`saksham-${order.id}.json`}" href="#">
          Download as JSON
        </a>
      </div>
      <p class="accession__keep-note">
        The JSON carries the accession codes and the rules for reading them, so a
        conservator or a registrar can verify it years from now with no access to
        this site.
      </p>
    </section>`;
}

// ---------------------------------------------------------------------------
// The three page states
// ---------------------------------------------------------------------------

function malformedPage(ref) {
  return html`
    <section class="accession accession--empty" data-route="accession">
      <p class="label">Accession</p>
      <h1 class="title accession__empty-title">That is not a reference</h1>
      <p class="prose">
        References issued by this studio look like <span class="mono">SK-4T7B-2QX9</span>
        for an acquisition, or <span class="mono">CM-9PN2-K13R</span> for a
        commission. What was in the address —
        <span class="mono">${String(ref).slice(0, 40)}</span> — is neither.
      </p>
      ${emptyRoutes()}
    </section>`;
}

function notFoundPage(id) {
  return html`
    <section class="accession accession--empty" data-route="accession">
      <p class="label">Accession</p>
      <h1 class="title accession__empty-title">No record here for ${id}</h1>
      <p class="prose">
        That is a well-formed reference. This browser simply has no record under
        it — which is ordinary and usually means one of three things: the purchase
        was made on another device, site data has been cleared since, or the
        reference belongs to somebody else.
      </p>
      <p class="prose">
        Records on this site live in the buyer's own browser. There is no account
        to sign into and no server holding a copy, so nothing can be recovered
        from here.
      </p>
      ${emptyRoutes()}
    </section>`;
}

function emptyRoutes() {
  return html`
    <div class="accession__routes">
      <p class="prose">
        <a href="${url(withBase('/provenance/'))}">Check an accession code</a> — the code
        printed on a certificate validates on its own, offline, and will tell you
        which work it belongs to even when no record for it exists here.
      </p>
      <p class="prose">
        Or write to <a href="mailto:${STUDIO_EMAIL}">${STUDIO_EMAIL}</a> with
        whatever you have — a reference, a code, a date. The studio keeps its own
        ledger.
      </p>
      <p class="prose"><a href="${url(withBase('/works/'))}">Return to the wall</a></p>
    </div>`;
}

function commissionPage(record) {
  const est = record.estimate;
  const cur = 'USD';
  return html`
    <section class="accession" data-route="accession">
      <header class="accession__head">
        <p class="label">Commission record</p>
        <h1 class="title accession__title">${record.brief?.title || 'Commission'}</h1>
        <p class="accession__ref mono">${record.id}</p>
        <p class="accession__date smallcaps">Enquiry recorded ${formatRecordDate(record.createdAt)}</p>
      </header>

      ${storageBanner()}

      ${statusLine(record, COMMISSION_STATES)}

      ${est ? html`
        <section class="accession__totals" aria-labelledby="est-heading">
          <h2 class="label" id="est-heading">Estimate</h2>
          <dl class="accession__total-list">
            <div class="accession__total-row">
              <dt>Range</dt>
              <dd class="num">${formatMoney(est.lowMinor, cur)} – ${formatMoney(est.highMinor, cur)}</dd>
            </div>
            <div class="accession__total-row">
              <dt>Deposit to begin</dt>
              <dd class="num">${formatMoney(est.depositMinor, cur)}</dd>
            </div>
            <div class="accession__total-row">
              <dt>Working time</dt>
              <dd class="num">${String(est.estimatedWeeks)} weeks</dd>
            </div>
          </dl>
          <p class="accession__verified">
            An estimate, not a price. It is confirmed in writing before any work
            begins, and nothing has been charged.
          </p>
        </section>` : ''}

      <section class="accession__delivery" aria-labelledby="next-heading">
        <h2 class="label" id="next-heading">What happens next</h2>
        <div class="accession__delivery-item">
          <h3 class="accession__delivery-heading">The certificate</h3>
          <p>
            A commission has no accession number until it exists. The number and
            its certificate are issued when the work is finished and photographed,
            and they arrive with it.
          </p>
        </div>
      </section>

      ${simulationNote()}

      <p class="prose"><a href="${url(withBase('/commissions/'))}">Commissions</a></p>
    </section>`;
}

function storageBanner() {
  return html`
    <p class="accession__banner" data-no-print>
      Stored in this browser only. <a href="#keep-heading">Keep a copy</a> before you close it.
    </p>`;
}

function simulationNote() {
  return html`
    <section class="accession__simulation" aria-labelledby="sim-heading">
      <h2 class="label" id="sim-heading">About this record</h2>
      <p>
        No money has moved. Payment on this site is simulated behind a provider
        interface so the checkout can be built and tested honestly; a real
        deployment swaps in a payment processor and nothing else about this page
        changes. Treat this as a record of intent, and write to
        <a href="mailto:${STUDIO_EMAIL}">${STUDIO_EMAIL}</a> to complete a
        purchase in fact.
      </p>
    </section>`;
}

// ---------------------------------------------------------------------------
// The route
// ---------------------------------------------------------------------------

export default {
  id: 'accession',
  pattern: '/accession/:ref/',
  // Consignment: --stillness 0. An accession record is a document, not a room.
  // Nothing moves on it and the contrast is at maximum.
  room: 'consignment',

  title(ctx) {
    const { id, record } = findRecord(ctx.store, ctx.params.ref);
    if (!record) return 'Accession record';
    return `Accession ${id}`;
  },

  description(ctx) {
    const { record, kind } = findRecord(ctx.store, ctx.params.ref);
    if (!record) return 'Look up an accession record, or verify an accession code offline.';
    if (kind === 'commission') return 'Commission record, held in this browser.';
    return `Accession record: ${describeOrder(record)}, with certificate of authenticity.`;
  },

  render(ctx) {
    const { id, record, kind, malformed } = findRecord(ctx.store, ctx.params.ref);
    if (malformed) return malformedPage(ctx.params.ref).value;
    if (!record) return notFoundPage(id).value;
    if (kind === 'commission') return commissionPage(record).value;

    const certificates = buildCertificates(record);
    const verification = verifyOrderTotals(record);
    const delivery = deliveryExpectation(certificates);
    const licences = certificates.filter((c) => c.kindId.startsWith('licence'));

    return html`
      <section class="accession" data-route="accession">
        <header class="accession__head">
          <p class="label">Accession record</p>
          <h1 class="title accession__title">${describeOrder(record)}, entered the collection</h1>
          <p class="accession__ref mono">${record.id}</p>
          <p class="accession__date smallcaps">${formatRecordDate(record.createdAt)}</p>
          ${record.customer?.name ? html`<p class="accession__owner">Recorded to ${record.customer.name}</p>` : ''}
        </header>

        ${storageBanner()}

        ${statusLine(record, ORDER_STATES)}

        <div class="certificates">${certificates.map((c, i) => certificateBlock(c, i))}</div>

        ${totalsBlock(record, verification)}

        ${licences.length ? html`
          <section class="accession__files" aria-labelledby="files-heading">
            <h2 class="label" id="files-heading">Your file${licences.length > 1 ? 's' : ''}</h2>
            ${licences.map((c, i) => deliveryPanel(c, i))}
          </section>` : ''}

        ${delivery.length ? html`
          <section class="accession__delivery" aria-labelledby="delivery-heading">
            <h2 class="label" id="delivery-heading">What happens next</h2>
            ${delivery.map((d) => html`
              <div class="accession__delivery-item">
                <h3 class="accession__delivery-heading">${d.heading}</h3>
                <p>${d.body}</p>
              </div>`)}
          </section>` : ''}

        ${keepBlock(record)}

        ${simulationNote()}

        <nav class="accession__onward" aria-label="Onward" data-no-print>
          <a href="${url(withBase('/provenance/'))}">Verify an accession code</a>
          <a href="${url(withBase('/works/'))}">Return to the wall</a>
        </nav>
      </section>`.value;
  },

  mount(root, ctx) {
    const cleanup = bag();
    const { record, kind } = findRecord(ctx.store, ctx.params.ref);
    if (!record) return cleanup.dispose;

    /* --- print --------------------------------------------------------- */
    // The absolute origin, so print.css can print a whole URL after a link
    // rather than a bare path. Removed on unmount.
    const rootEl = document.documentElement;
    try {
      rootEl.style.setProperty('--print-origin', JSON.stringify(location.origin));
      cleanup(() => rootEl.style.removeProperty('--print-origin'));
    } catch { /* a browser that refuses the property just prints the path */ }

    cleanup(on(root, 'click', '[data-print]', (e) => {
      e.preventDefault();
      window.print();
    }));

    if (kind === 'commission') return cleanup.dispose;

    /* --- the keepable JSON --------------------------------------------- */
    const anchor = $('[data-download-json]', root);
    if (anchor) {
      const certificates = buildCertificates(record);
      const json = certificateRecordJson(record, certificates, verifyOrderTotals(record));
      const blob = new Blob([JSON.stringify(json, null, 2)], { type: 'application/json' });
      // Not `url` — that name belongs to the attribute helper at module scope,
      // and shadowing it here would be a trap for the next edit.
      const objectUrl = URL.createObjectURL(blob);
      anchor.href = objectUrl;
      cleanup(() => URL.revokeObjectURL(objectUrl));
      cleanup(on(anchor, 'click', () => {
        announce('Accession record downloaded as JSON.');
      }));
    }

    /* --- licence delivery ----------------------------------------------- */
    const panels = $$('[data-file-panel]', root);
    if (panels.length) {
      const renderer = createRenderer();
      cleanup(() => renderer.destroy());
      for (const panel of panels) cleanup(wireDelivery(panel, renderer, ctx.signal));
    }

    return cleanup.dispose;
  },
};

// ---------------------------------------------------------------------------
// Rendering the licensed file
// ---------------------------------------------------------------------------

/**
 * Candidate source images for a work, best first.
 *
 * The catalogue's `master` and `full` are complete paths from the site root.
 * The entries inside `formats` are paths relative to `assets/artwork/`, not to
 * `images.base` — `base` already ends with the slug directory and each `file`
 * begins with it, so joining the two would double the folder.
 */
function sourceCandidates(work) {
  if (!work?.images) return [];
  const out = [];
  const { master, full, formats } = work.images;
  if (master) out.push(withBase(`/${master.replace(/^\/+/, '')}`));
  if (full) out.push(withBase(`/${full.replace(/^\/+/, '')}`));
  // Widest first: a licence is delivered from the largest pixels available.
  const ranked = [];
  for (const kind of ['jpeg', 'webp', 'avif']) {
    for (const entry of formats?.[kind] ?? []) ranked.push(entry);
  }
  ranked.sort((a, b) => b.width - a.width);
  for (const entry of ranked) out.push(withBase(`/assets/artwork/${entry.file.replace(/^\/+/, '')}`));
  return out;
}

/** Load the first candidate that decodes. Resolves to null if none do. */
async function loadFirst(urls, signal) {
  for (const url of urls) {
    if (signal?.aborted) return null;
    const image = await loadImage(url);
    if (image) return { image, url };
  }
  return null;
}

function loadImage(url) {
  return new Promise((resolve) => {
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = url;
  });
}

/**
 * A thin client over the resampling worker.
 *
 * One worker for the whole page, shared across licence panels, because starting
 * one per panel would mean several copies of a 20-megapixel buffer alive at once.
 * Jobs are serialised by id; the panel wiring only ever runs one at a time.
 */
function createRenderer() {
  let worker = null;
  let nextId = 1;
  const jobs = new Map();

  function ensure() {
    if (worker) return worker;
    worker = new Worker(withBase('/scripts/workers/resample.worker.js'), { type: 'module' });
    worker.onmessage = (e) => {
      const msg = e.data;
      const job = jobs.get(msg?.id);
      if (!job) return;
      if (msg.type === 'progress') { job.onProgress?.(msg.value); return; }
      jobs.delete(msg.id);
      if (msg.type === 'done') job.resolve(msg);
      else if (msg.type === 'cancelled') job.resolve(null);
      else job.reject(new Error(msg.message || 'The renderer failed.'));
    };
    worker.onerror = () => {
      for (const job of jobs.values()) job.reject(new Error('The renderer could not start.'));
      jobs.clear();
    };
    return worker;
  }

  return {
    /** Returns the resampled message, or null if cancelled. */
    resample(pixels, srcW, srcH, dstW, dstH, { onProgress } = {}) {
      const w = ensure();
      const id = nextId++;
      const promise = new Promise((resolve, reject) => jobs.set(id, { resolve, reject, onProgress }));
      w.postMessage({ type: 'resample', id, pixels, srcW, srcH, dstW, dstH, options: {} }, [pixels]);
      return { id, promise, cancel: () => w.postMessage({ type: 'cancel', id }) };
    },
    destroy() {
      for (const job of jobs.values()) job.resolve(null);
      jobs.clear();
      try { worker?.terminate(); } catch { /* already gone */ }
      worker = null;
    },
  };
}

/**
 * Wire one delivery panel.
 *
 * Deliberately not automatic. Resampling a 22-megapixel master is seconds of
 * solid arithmetic and tens of megabytes of buffer; starting it the moment the
 * page loads would spend a visitor's battery on a file they may not want yet,
 * and would make the record slow to read. The button is the consent.
 */
function wireDelivery(panel, renderer, signal) {
  const prepare = $('[data-prepare]', panel);
  const cancelBtn = $('[data-cancel]', panel);
  const status = $('[data-status]', panel);
  const progressWrap = $('[data-progress-wrap]', panel);
  const progress = $('[data-progress]', panel);
  const actions = $('.accession__file-actions', panel);

  const slug = panel.dataset.slug;
  const dstW = Number(panel.dataset.width);
  const dstH = Number(panel.dataset.height);
  const work = workBySlug(slug);

  let job = null;
  let objectUrl = null;
  let running = false;

  const say = (text, { announceIt = true, tone = null } = {}) => {
    status.textContent = text;
    status.dataset.tone = tone ?? '';
    if (announceIt) announce(text);
  };

  async function run() {
    if (running) return;
    running = true;
    prepare.setAttribute('aria-disabled', 'true');
    cancelBtn.hidden = false;
    progressWrap.hidden = false;
    progress.value = 0;
    say('Looking for the master file.', { tone: 'working' });

    try {
      const found = await loadFirst(sourceCandidates(work), signal);
      if (signal?.aborted) return;

      if (!found) {
        finishWithFailure(
          'The master for this work is not on this server, so the file cannot be built here. '
          + `Write to ${STUDIO_EMAIL} quoting ${panel.dataset.code} and the studio will send it.`
        );
        return;
      }

      const srcW = found.image.naturalWidth;
      const srcH = found.image.naturalHeight;
      if (!srcW || !srcH) {
        finishWithFailure('The master decoded to nothing. The studio has been unable to prepare this file automatically; please write and it will be sent by hand.');
        return;
      }

      // Read the source into RGBA. A canvas the size of the master is the only
      // way to get at its pixels, and it is the peak memory cost of this page.
      say(`Reading the master at ${num(srcW)} × ${num(srcH)}.`, { tone: 'working' });
      const src = document.createElement('canvas');
      src.width = srcW;
      src.height = srcH;
      const sctx = src.getContext('2d', { willReadFrequently: false });
      sctx.drawImage(found.image, 0, 0);
      let imageData;
      try {
        imageData = sctx.getImageData(0, 0, srcW, srcH);
      } catch {
        finishWithFailure('This browser would not release the master\'s pixels, which usually means it was served from another origin. Please write to the studio for the file.');
        return;
      }

      // Only ever a reduction. If the master on this host is smaller than the
      // size on the licence, the honest thing is to deliver what exists and say
      // so, not to invent pixels and call it a licence.
      const outW = Math.min(dstW, srcW);
      const outH = Math.min(dstH, srcH);
      const shortfall = outW < dstW || outH < dstH;

      let outData;
      if (outW === srcW && outH === srcH) {
        outData = imageData.data;
      } else {
        say('Resampling. This takes a few seconds.', { tone: 'working' });
        const buffer = imageData.data.buffer;
        job = renderer.resample(buffer, srcW, srcH, outW, outH, {
          onProgress: (v) => {
            progress.value = Math.round(v * 100);
          },
        });
        const done = await job.promise;
        job = null;
        if (signal?.aborted) return;
        if (!done) { resetIdle('Stopped. Nothing was written.'); return; }
        outData = new Uint8ClampedArray(done.pixels);
        progress.value = 100;
      }

      const encoder = encoderFor(panel.dataset.format) ?? ENCODERS.png;
      say(`Encoding as ${encoder.label}.`, { tone: 'working' });
      const out = document.createElement('canvas');
      out.width = outW;
      out.height = outH;
      out.getContext('2d').putImageData(new ImageData(outData, outW, outH), 0, 0);

      const blob = await new Promise((res) => out.toBlob(res, encoder.mime, encoder.quality));
      if (signal?.aborted) return;
      if (!blob) {
        finishWithFailure('This browser could not encode the finished file. Please write to the studio and it will be sent.');
        return;
      }

      objectUrl = URL.createObjectURL(blob);
      const filename = `${slug}-${outW}x${outH}.${encoder.ext}`;
      const link = document.createElement('a');
      link.className = 'doc-btn doc-btn--strong';
      link.href = objectUrl;
      link.download = filename;
      link.setAttribute('data-native', '');
      link.textContent = `Download ${filename}`;
      actions.replaceChildren(link);

      progressWrap.hidden = true;
      cancelBtn.hidden = true;
      const size = `${(blob.size / 1048576).toFixed(1)} MB`;
      say(
        shortfall
          ? `Ready: ${num(outW)} × ${num(outH)} pixels, ${size}. That is smaller than the size on your licence, because the largest master present on this server is ${num(srcW)} × ${num(srcH)}. Write to ${STUDIO_EMAIL} for the full-resolution file.`
          : `Ready: ${num(outW)} × ${num(outH)} pixels, ${size}. The download begins when you activate the link.`,
        { tone: shortfall ? 'warn' : 'ok' }
      );
      link.focus();
    } catch (err) {
      if (signal?.aborted) return;
      finishWithFailure(`The file could not be prepared: ${err.message} Please write to ${STUDIO_EMAIL} quoting ${panel.dataset.code}.`);
    } finally {
      running = false;
    }
  }

  function finishWithFailure(message) {
    progressWrap.hidden = true;
    cancelBtn.hidden = true;
    prepare.removeAttribute('aria-disabled');
    prepare.textContent = 'Try again';
    say(message, { tone: 'err' });
  }

  function resetIdle(message) {
    progressWrap.hidden = true;
    cancelBtn.hidden = true;
    prepare.removeAttribute('aria-disabled');
    say(message, { tone: '' });
  }

  const offPrepare = on(prepare, 'click', () => {
    // aria-disabled is advisory, not enforced by the browser, so the guard is
    // here rather than in the attribute.
    if (prepare.getAttribute('aria-disabled') === 'true') return;
    run();
  });
  const offCancel = on(cancelBtn, 'click', () => {
    job?.cancel();
    resetIdle('Stopping.');
  });

  return () => {
    offPrepare();
    offCancel();
    job?.cancel();
    if (objectUrl) URL.revokeObjectURL(objectUrl);
  };
}
