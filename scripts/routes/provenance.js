/**
 * /provenance/  —  the accession code lookup.
 *
 * A registrar's counter. You type the code from a certificate and the page tells
 * you what it is.
 *
 * THE ORDER OF OPERATIONS IS THE WHOLE DESIGN
 *
 * Most lookup forms do one thing: send the string somewhere and report "not
 * found". That answer is useless, because it conflates three completely
 * different situations — you mistyped it, it is real but this machine has never
 * seen it, and it is not a code at all — and the person at the counter has no way
 * to tell which.
 *
 * So this checks in stages, and each stage has its own answer:
 *
 *   1. SHAPE. Is it twelve Crockford symbols behind an AC prefix? If not, say
 *      exactly what is wrong — too short by two, begins with SK so it is an order
 *      reference, contains a character the alphabet does not use.
 *
 *   2. CHECKSUM. Do the last two symbols agree with the first ten? This is
 *      arithmetic, not a lookup, and it catches every single-character typo and
 *      every adjacent transposition. "One character is mistyped" is a far better
 *      answer than "not found".
 *
 *   3. MEANING. Only now decode it. A valid code states the work, the kind of
 *      acquisition, the number in the edition and the date, all by itself — so
 *      even a code from a browser that has never visited this site can be read
 *      back in full. This is the payoff of encoding rather than indexing.
 *
 *   4. RECORD. Last, and least: is there an order in THIS browser carrying that
 *      code? Usually not, and that is not a failure. The page says where records
 *      actually live and offers the studio.
 *
 * A result is also a URL. `?code=AC-...` renders the whole answer in the markup,
 * so a lookup can be linked, bookmarked and read with no interaction at all.
 */

import { html, raw } from '../lib/store.js';
import { $, on, bag, announce, num } from '../core/dom.js';
import { withBase } from '../core/router.js';
import { normaliseOrderId, ORDER_STATES } from '../lib/orders.js';
import { formatMoney } from '../lib/pricing.js';
import { formatDimensions } from '../lib/scale.js';
import { works } from '../../data/catalogue.js';
import {
  decodeAccessionCode,
  describeAccessionCode,
  encodeAccessionCode,
  maskAccessionInput,
  formatRecordDate,
  buildCertificates,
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


/** AC-XXXX-XXXX-XXXX is seventeen characters including the hyphens. */
const FIELD_LENGTH = 17;

/**
 * A genuine, checksum-valid example.
 *
 * Derived from a real catalogue work on a fixed date, so the code printed in the
 * hint is the same on every visit and actually validates when someone types it
 * in — which is the point of showing it. A made-up string of X's would fail at
 * step two and teach the visitor that the field is broken.
 */
function exampleCode() {
  const work = works[0];
  if (!work) return 'AC-0000-0000-0000';
  return encodeAccessionCode({
    kind: 1,
    slug: work.slug,
    unit: 3,
    at: Date.UTC(2024, 4, 16),
  });
}

// ---------------------------------------------------------------------------
// Looking a code up against this browser's records
// ---------------------------------------------------------------------------

/**
 * Every order in this browser that carries the given accession code, with the
 * certificate that matched. Codes are derived, not stored, so this rebuilds them
 * — which is cheap and means an order written by an older build still matches.
 */
function findLocalRecords(store, code) {
  const orders = store.get().orders ?? [];
  const hits = [];
  for (const order of orders) {
    let certificates;
    try {
      certificates = buildCertificates(order);
    } catch {
      // A corrupt order must not take the lookup down with it.
      continue;
    }
    for (const cert of certificates) {
      if (cert.code === code) hits.push({ order, cert });
    }
  }
  return hits;
}

// ---------------------------------------------------------------------------
// The answer, in markup
// ---------------------------------------------------------------------------

function faultResult(decoded) {
  const heading = {
    empty: 'Nothing entered',
    shape: 'That is not an accession code',
    checksum: 'One character is wrong',
    version: 'A newer accession format',
  }[decoded.fault] ?? 'That code could not be read';

  return html`
    <div class="prov__result prov__result--fault" data-result tabindex="-1">
      <p class="label prov__verdict prov__verdict--err">${heading}</p>
      <p class="prov__reason">${decoded.reason}</p>
      ${decoded.fault === 'checksum' ? html`
        <p class="prov__reason">
          The last two characters of a code are a checksum over the first ten, so
          this is arithmetic rather than a search: the code you typed is not one
          the studio has ever issued, whatever it may match somewhere else. The
          usual culprits are 5 for S, 2 for Z, and a transposed pair.
        </p>` : ''}
    </div>`;
}

/** The record found in this browser. */
function foundResult(code, decoded, hits) {
  const { order, cert } = hits[0];
  const state = ORDER_STATES[order.status];
  return html`
    <div class="prov__result prov__result--found" data-result tabindex="-1">
      <p class="label prov__verdict prov__verdict--ok">Valid, and recorded here</p>

      <dl class="prov__facts">
        ${provFact('Accession', raw(html`<span class="mono">${code}</span>`.value))}
        ${provFact('Object', cert.title)}
        ${provFact('Kind', cert.kindLabel)}
        ${provFact('Edition', cert.editionText)}
        ${provFact('Materials', cert.materials)}
        ${cert.dimensions ? provFact('Dimensions', cert.dimensions.cm) : ''}
        ${provFact('Recorded', raw(html`<span class="smallcaps">${cert.recordedOn}</span>`.value))}
        ${provFact('Reference', raw(html`<span class="mono">${order.id}</span>`.value))}
        ${provFact('Status', state?.label ?? order.status)}
        ${provFact('Price paid', raw(html`<span class="price">${cert.priceFormatted}</span>`.value))}
      </dl>

      <p class="prov__onward">
        <a href="${url(withBase(`/accession/${order.id}/`))}">Open the full accession record</a>
      </p>
      ${hits.length > 1 ? html`
        <p class="prov__reason">
          This browser holds ${String(hits.length)} records carrying that code. That happens
          when the same licence, at the same size, was bought twice on the same day;
          the order references tell them apart.
        </p>` : ''}
    </div>`;
}

/** Valid code, no record here. The common case, and not an error. */
function readableResult(code, decoded) {
  const work = decoded.candidates[0];
  const subject = encodeURIComponent(`Accession ${code}`);
  const body = encodeURIComponent(
    `I am enquiring about accession code ${code}.\n\n`
    + `The code decodes to: ${describeAccessionCode(decoded)}\n\n`
  );

  return html`
    <div class="prov__result prov__result--read" data-result tabindex="-1">
      <p class="label prov__verdict prov__verdict--ok">Valid code</p>
      <p class="prov__lede">${describeAccessionCode(decoded)}</p>

      <dl class="prov__facts">
        ${provFact('Accession', raw(html`<span class="mono">${code}</span>`.value))}
        ${provFact('Kind', decoded.kindLabel)}
        ${work ? provFact('Work', raw(html`<a href="${url(withBase(`/works/${work.slug}/`))}">${work.title}</a>`.value)) : provFact('Work', 'Not in the current catalogue')}
        ${work ? provFact('Series', `${work.seriesName}, ${work.year}`) : ''}
        ${work?.dimensionsCm ? provFact('Size as painted', formatDimensions(work.dimensionsCm.width, work.dimensionsCm.height, 'cm')) : ''}
        ${decoded.editionNumber ? provFact('Number', work?.edition?.size ? `${decoded.editionNumber} of ${work.edition.size}` : String(decoded.editionNumber)) : ''}
        ${decoded.longEdgePx ? provFact('File', `about ${num(decoded.longEdgePx)} pixels on the long edge`) : ''}
        ${provFact('Recorded', raw(html`<span class="smallcaps">${formatRecordDate(decoded.date)}</span>`.value))}
        ${work?.original?.minor ? provFact('Original, at the price list', raw(html`<span class="price">${formatMoney(work.original.minor)}</span>`.value)) : ''}
      </dl>

      <p class="prov__reason">
        Everything above was read out of the code itself. It carries the work, the
        number and the date inside it, with a checksum, so this page did not have
        to look anything up — and neither would anyone else, on any machine, with
        no network.
      </p>

      <p class="prov__reason">
        This browser holds no purchase record under that code. That is ordinary.
        Records on this site are kept in the buyer's own browser, not on a server:
        if the work was bought on a different device, or site data has been cleared
        since, or the certificate is somebody else's, there is nothing here to find
        and nothing lost.
      </p>

      <p class="prov__onward">
        <a href="mailto:${STUDIO_EMAIL}?subject=${subject}&amp;body=${body}">
          Write to the studio about this code
        </a>
        — the studio keeps the ledger that this browser cannot.
      </p>
      ${work ? html`<p class="prov__onward"><a href="${url(withBase(`/works/${work.slug}/`))}">See ${work.title} on the wall</a></p>` : ''}
    </div>`;
}

function provFact(term, value) {
  return html`<div class="prov__fact"><dt class="label">${term}</dt><dd>${value}</dd></div>`;
}

/**
 * Build the answer for a submitted string. Pure: used by render() for a `?code=`
 * link and by mount() for a live submission, so both produce identical markup.
 */
export function resultFor(store, input) {
  const trimmed = String(input ?? '').trim();
  if (!trimmed) return { markup: '', announce: null, ok: false };

  // An order reference in the accession field is a near-miss worth catching, and
  // sending someone straight to their record is better than a lecture.
  const orderId = normaliseOrderId(trimmed);
  if (orderId) {
    const exists = (store.get().orders ?? []).some((o) => o.id === orderId)
      || (store.get().commissions ?? []).some((c) => c.id === orderId);
    return {
      markup: html`
        <div class="prov__result prov__result--read" data-result tabindex="-1">
          <p class="label prov__verdict prov__verdict--ok">That is an order reference</p>
          <p class="prov__reason">
            <span class="mono">${orderId}</span> is a reference, not an accession
            code — the reference says whose the order is, the accession code says
            what the object is. ${exists ? 'This browser has a record under it.' : 'This browser has no record under it.'}
          </p>
          <p class="prov__onward"><a href="${url(withBase(`/accession/${orderId}/`))}">Open the accession record for ${orderId}</a></p>
        </div>`.value,
      announce: `${orderId} is an order reference. ${exists ? 'A record was found.' : 'No record in this browser.'}`,
      ok: true,
    };
  }

  const decoded = decodeAccessionCode(trimmed);
  if (!decoded.ok) {
    return { markup: faultResult(decoded).value, announce: decoded.reason, ok: false };
  }

  const hits = findLocalRecords(store, decoded.code);
  if (hits.length) {
    return {
      markup: foundResult(decoded.code, decoded, hits).value,
      announce: `Valid. ${describeAccessionCode(decoded)} A record is held in this browser.`,
      ok: true,
    };
  }
  return {
    markup: readableResult(decoded.code, decoded).value,
    announce: `Valid. ${describeAccessionCode(decoded)} No record in this browser.`,
    ok: true,
  };
}

// ---------------------------------------------------------------------------
// The route
// ---------------------------------------------------------------------------

export default {
  id: 'provenance',
  pattern: '/provenance/',
  // A counter, not a room. Nothing moves here.
  room: 'consignment',
  title: 'Provenance',
  description: 'Check an accession code. The code validates offline, with no database, and states the work, the edition number and the date on its own.',

  render(ctx) {
    const example = exampleCode();
    const prefill = ctx.query.get('code') ?? '';
    const result = prefill ? resultFor(ctx.store, prefill) : { markup: '' };

    return html`
      <section class="prov" data-route="provenance">
        <header class="prov__head">
          <p class="label">Registrar</p>
          <h1 class="title prov__title">Provenance</h1>
          <p class="prov__lede">
            Every certificate this studio issues carries an accession code. The code
            is not an index into a list — it has the work, the number in the edition
            and the date built into it, with a checksum over the lot. Type one in and
            this page will read it back to you without asking anything of a server.
          </p>
        </header>

        <form class="prov__form" data-lookup novalidate>
          <div class="prov__field">
            <label class="label" for="prov-code">Accession code</label>
            <input
              class="prov__input mono"
              id="prov-code"
              name="code"
              type="text"
              value="${prefill}"
              placeholder="AC-XXXX-XXXX-XXXX"
              maxlength="${String(FIELD_LENGTH)}"
              size="20"
              autocomplete="off"
              autocapitalize="characters"
              autocorrect="off"
              spellcheck="false"
              enterkeyhint="search"
              aria-describedby="prov-hint"
            >
            <button type="submit" class="doc-btn">Look it up</button>
          </div>

          <p class="prov__hint" id="prov-hint">
            Seventeen characters, printed on the certificate as
            <span class="mono">AC-XXXX-XXXX-XXXX</span>. Hyphens are added as you
            type. The letters I, L, O and U are never used, so if you see one it is
            a 1, a 1, a 0 and a V — this field corrects them for you.
          </p>

          <p class="prov__example">
            A worked example, which is a real code and will validate:
            <button type="button" class="prov__example-code mono" data-example
                    aria-label="Use the example code ${example}">${example}</button>
            <span class="prov__example-note">
              It decodes to a numbered print of ${works[0]?.title ?? 'a work'}, number three
              in its edition, recorded in May 2024. No order was ever placed under it,
              so it demonstrates exactly what a valid code with no record looks like.
            </span>
          </p>
        </form>

        <div class="prov__results" data-results>${raw(result.markup)}</div>

        <section class="prov__about" aria-labelledby="about-heading">
          <h2 class="label" id="about-heading">Why this works offline</h2>
          <p>
            Twelve characters carry sixty bits: fifty of payload and a ten-bit CRC.
            The payload holds a format version, what kind of acquisition it was, a
            sixteen-bit fingerprint of the work, the edition number or the delivered
            resolution, and the number of days since the first of January 2020. The
            checksum is a cyclic redundancy check, which is why a single mistyped
            character is caught with certainty rather than sent off to fail a search.
          </p>
          <p>
            The full encoding is written out in
            <span class="mono">scripts/commerce/certificate.js</span> and is repeated
            inside every record exported as JSON from an accession page, so a code can
            still be verified long after this site has gone.
          </p>
          <p>
            What the code cannot do is prove ownership. It describes an object; it
            says nothing about who holds it. Transfer of title is a matter for the
            studio's own ledger, and for the signed certificate that travels with the
            work.
          </p>
        </section>

        <section class="prov__about" aria-labelledby="lost-heading">
          <h2 class="label" id="lost-heading">If you have lost a record</h2>
          <p>
            Purchase records on this site are held in the buyer's browser and nowhere
            else. There is no account, no server and no copy. If yours has gone,
            write to <a href="mailto:${STUDIO_EMAIL}">${STUDIO_EMAIL}</a> with the
            accession code, or the date, or the title — the studio keeps its own
            ledger and can reissue a certificate.
          </p>
        </section>
      </section>`.value;
  },

  mount(root, ctx) {
    const cleanup = bag();
    const form = $('[data-lookup]', root);
    const input = $('#prov-code', root);
    const results = $('[data-results]', root);
    const exampleBtn = $('[data-example]', root);
    if (!form || !input || !results) return cleanup.dispose;

    /* --- masking -------------------------------------------------------
       Reformat on every input and put the caret back where the typist
       expects it. Counting significant characters before the caret and
       re-deriving the position is the only approach that survives typing
       into the middle of the field, pasting and backspacing over a hyphen.
       --------------------------------------------------------------------- */
    let lastValue = input.value;
    cleanup(on(input, 'input', () => {
      const caret = input.selectionStart ?? input.value.length;
      // The mask needs two things it cannot see for itself: whether the field
      // was already showing the AC- prefix before this keystroke (which is what
      // tells a typed prefix apart from a payload that starts with the same two
      // characters), and whether this event removed text (so that backspacing
      // out of the field is possible at all).
      const masked = maskAccessionInput(input.value, caret, {
        hasPrefix: lastValue.startsWith('AC-'),
        deleting: input.value.length < lastValue.length,
      });
      if (masked.value !== input.value) {
        input.value = masked.value;
        try { input.setSelectionRange(masked.caret, masked.caret); } catch { /* not a text input */ }
      }
      lastValue = input.value;
      input.setAttribute('aria-invalid', 'false');
    }));

    /* --- the example ---------------------------------------------------- */
    if (exampleBtn) {
      cleanup(on(exampleBtn, 'click', () => {
        input.value = exampleBtn.textContent.trim();
        lastValue = input.value;
        input.focus();
        submit();
      }));
    }

    /* --- submit ---------------------------------------------------------- */
    function submit() {
      const value = input.value.trim();
      const outcome = resultFor(ctx.store, value);

      if (!value) {
        results.innerHTML = '';
        input.setAttribute('aria-invalid', 'true');
        announce('Enter an accession code to look one up.', 'assertive');
        input.focus();
        return;
      }

      results.innerHTML = outcome.markup;
      input.setAttribute('aria-invalid', outcome.ok ? 'false' : 'true');

      // The answer is a URL. replaceState rather than a router navigation,
      // because re-rendering the whole view to show a result that is already on
      // screen would throw focus around for nothing — and going Back still
      // re-runs render(), which produces the identical markup from ?code=.
      try {
        const url = new URL(location.href);
        url.searchParams.set('code', value);
        history.replaceState(history.state, '', url.pathname + url.search);
      } catch { /* a browser refusing history is not a reason to fail the lookup */ }

      if (outcome.announce) announce(outcome.announce, outcome.ok ? 'polite' : 'assertive');

      // Focus lands on the answer, so a keyboard or screen-reader user is at the
      // thing they asked for rather than still at the field.
      const target = $('[data-result]', results);
      target?.focus({ preventScroll: false });
    }

    cleanup(on(form, 'submit', (e) => {
      e.preventDefault();
      submit();
    }));

    return cleanup.dispose;
  },
};
