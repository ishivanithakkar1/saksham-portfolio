/**
 * /licences/ - what you may do with a file, and what it costs.
 *
 * Every number on this page is computed at render time by scripts/lib/pricing.js
 * - the same functions the Download Studio uses - so the page cannot drift out of
 * agreement with the thing it describes. Nothing is behind an interaction: the
 * comparison table, the ladder and the worked example are all in the markup
 * before any script runs.
 *
 * The only behaviour attached is a currency subscription, which rewrites prices
 * that were already on the page when the visitor changes currency elsewhere.
 */

import { html } from '../lib/store.js';
import { $$, announce } from '../core/dom.js';
import {
  LICENCE_TIERS, priceLicence, licencePresets,
  formatMoney, convert, CURRENCIES, BASE_CURRENCY,
  printQuality,
} from '../lib/pricing.js';
import { catalogue } from '/data/catalogue.js';

/* Ascending by what the licence permits, which is also ascending by price. */
const ORDER = ['preview', 'personal', 'editorial', 'commercial', 'extended'];

/**
 * The three questions every buyer actually asks, answered per tier in four words
 * each. The long form is in LICENCE_TIERS[].terms and is printed further down
 * the page in full; this is the scannable version, not a substitute for it.
 */
const AT_A_GLANCE = {
  preview: { run: 'None. Not for print.', resale: 'No', credit: 'Not required' },
  personal: { run: 'Unlimited, for your own walls', resale: 'No', credit: 'Not required' },
  editorial: { run: 'One publication, print and digital', resale: 'No', credit: 'Required, adjacent to the image' },
  commercial: { run: 'Up to 5,000 units', resale: 'Not as artwork or stock', credit: 'Appreciated, not required' },
  extended: { run: 'Unlimited', resale: 'Yes, inside a finished product', credit: 'Appreciated, not required' },
};

/** The work the worked examples are computed from. */
function exampleWork() {
  const works = catalogue.works || [];
  return works.find((w) => w.slug === 'drift-1') || works[0] || null;
}

function money(minor, currency) {
  if (!minor) return 'Free';
  return formatMoney(convert(minor, currency), currency);
}

/** A pixel size at a given long edge, in the work's own proportions. */
function atLongEdge(work, longEdge) {
  const { width, height } = work.pixels;
  const aspect = width / height;
  const w = aspect >= 1 ? longEdge : Math.round(longEdge * aspect);
  const h = aspect >= 1 ? Math.round(longEdge / aspect) : longEdge;
  return { w, h };
}

const px = (n) => new Intl.NumberFormat('en').format(n);

function section(numeral, id, label, body) {
  return html`
    <section class="written-section" id="${id}" aria-labelledby="${id}-h">
      <h2 class="written-section__label" id="${id}-h">
        <span class="num" aria-hidden="true">${numeral}</span>${label}
      </h2>
      <div class="written-section__body">${body}</div>
    </section>`;
}

export default {
  id: 'licences',
  pattern: '/licences/',
  room: 'catalogue',
  title: () => 'Licences',
  description: () =>
    'Five licence tiers, from a free watermarked preview to unlimited commercial use. Full terms, the pricing curve, and a worked example computed from a real work.',

  render(ctx) {
    const currency = ctx.store.get().currency || BASE_CURRENCY;
    const work = exampleWork();

    /* A catalogue with no works cannot carry a worked example. The tiers and
       their terms are still worth printing, so the page degrades to those. */
    const sample = work ? atLongEdge(work, 3000) : null;
    const samplePrice = (tierId) => (sample ? priceLicence(sample.w, sample.h, tierId).minor : null);

    const comparison = html`
      <div class="table-wrap scroll-x" tabindex="0" role="region" aria-labelledby="tiers-caption">
        <table class="data-table data-table--sticky">
          <caption id="tiers-caption">
            The five tiers, and what each one permits. The example price is for a
            ${sample ? html`${px(sample.w)} &times; ${px(sample.h)} pixel file` : html`3,000 pixel file`}
            &mdash; a 10-inch print at 300 dpi. Every tier delivers exactly the same pixels;
            what differs is what you may do with them.
          </caption>
          <thead>
            <tr>
              <th scope="col">Tier</th>
              <th scope="col">What it covers</th>
              <th scope="col">Print run</th>
              <th scope="col">Resale</th>
              <th scope="col">Credit</th>
              <th scope="col">Example price</th>
            </tr>
          </thead>
          <tbody>
            ${ORDER.map((id) => {
              const tier = LICENCE_TIERS[id];
              const glance = AT_A_GLANCE[id];
              const minor = samplePrice(id);
              return html`
                <tr>
                  <th scope="row">${tier.name}</th>
                  <td>${tier.summary}</td>
                  <td>${glance.run}</td>
                  <td>${glance.resale}</td>
                  <td>${glance.credit}</td>
                  ${minor == null
                    ? html`<td class="price" data-empty>&mdash;</td>`
                    : html`<td class="price" data-price-minor="${minor}">${money(minor, currency)}</td>`}
                </tr>`;
            })}
          </tbody>
        </table>
      </div>`;

    const terms = ORDER.map((id) => {
      const tier = LICENCE_TIERS[id];
      const minor = samplePrice(id);
      return html`
        <div class="written-panel">
          <h3>${tier.name}</h3>
          <p class="prose">${tier.summary}</p>
          <ul class="prose">
            ${tier.terms.map((t) => html`<li>${t}</li>`)}
          </ul>
          ${minor == null ? '' : html`
            <p class="worked-price">
              <span class="label">At ${px(sample.w)} &times; ${px(sample.h)}</span>
              <span class="price" data-price-minor="${minor}">${money(minor, currency)}</span>
            </p>`}
        </div>`;
    });

    /* The worked example: one tier, one size, every step of the arithmetic. */
    let worked = html`<p class="prose">A worked example needs a work to compute from, and
      the catalogue is empty. The formula is above; the studio will price a file on request.</p>`;

    if (work) {
      const full = priceLicence(work.pixels.width, work.pixels.height, 'commercial');
      const b = full.breakdown;
      const quality = printQuality(Math.max(work.pixels.width, work.pixels.height), 24);
      worked = html`
        <p class="prose">
          Take <a href="/works/${work.slug}/"><cite>${work.title}</cite></a>. The master file is
          ${px(work.pixels.width)} &times; ${px(work.pixels.height)} pixels
          &mdash; ${b.megapixels} megapixels &mdash; which prints
          ${(Math.max(work.pixels.width, work.pixels.height) / 300).toFixed(1)} inches on the
          long edge at 300 dpi. Priced for a <strong>commercial</strong> licence at full
          resolution, the arithmetic runs:
        </p>
        <div class="written-panel">
          <h3>Commercial licence, full resolution</h3>
          <dl class="fact-table">
            <div><dt>Resolution</dt><dd>${b.megapixels} megapixels</dd></div>
            <div>
              <dt>Resolution base</dt>
              <dd>
                <span data-price-minor="${b.resolutionBase}">${money(b.resolutionBase, currency)}</span>
                <span class="note">${money(2400, currency)} at 1 megapixel, raised to the power 0.62.
                  Quadrupling the pixels roughly doubles the price.</span>
              </dd>
            </div>
            <div>
              <dt>Tier multiplier</dt>
              <dd>&times; ${b.tierMultiplier}<span class="note">What the licence is worth to the buyer. The bytes are identical in every tier.</span></dd>
            </div>
            <div>
              <dt>Before rounding</dt>
              <dd><span data-price-minor="${b.beforeSnap}">${money(b.beforeSnap, currency)}</span>
                ${b.floorApplied ? html`<span class="note">The tier floor applied: a small file still costs the studio the same paperwork.</span>` : ''}</dd>
            </div>
            <div>
              <dt>Snapped to the ladder</dt>
              <dd><span data-price-minor="${full.minor}">${money(full.minor, currency)}</span>
                <span class="note">Every price on this site lands on a published ladder, so two similar files never differ by ${money(300, currency)} for no visible reason.</span></dd>
            </div>
          </dl>
          <p class="worked-price">
            <span class="label">Commercial, ${px(work.pixels.width)} &times; ${px(work.pixels.height)}</span>
            <span class="price" data-price-minor="${full.minor}">${money(full.minor, currency)}</span>
          </p>
        </div>
        <p class="written-note">
          Printed at 24 inches on the long edge that file lands at
          ${Math.round(quality.dpi)} dpi &mdash; ${quality.grade}. ${quality.note}
        </p>`;
    }

    /* The size ladder, at the personal tier. */
    let ladder = '';
    if (work) {
      const presets = licencePresets(work.pixels.width, work.pixels.height, 'personal');
      ladder = html`
        <div class="table-wrap scroll-x" tabindex="0" role="region" aria-labelledby="ladder-caption">
          <table class="data-table data-table--sticky">
            <caption id="ladder-caption">
              The sizes offered for <cite>${work.title}</cite> at the personal tier. Prices for other
              tiers are this column multiplied by the tier's own multiplier, then snapped to the ladder.
            </caption>
            <thead>
              <tr>
                <th scope="col">Size</th>
                <th scope="col">Pixels</th>
                <th scope="col">Megapixels</th>
                <th scope="col">Prints at 300 dpi</th>
                <th scope="col">Personal licence</th>
              </tr>
            </thead>
            <tbody>
              ${presets.map((p) => html`
                <tr>
                  <th scope="row">${p.label}${p.isMaster ? html` <span class="label">Master</span>` : ''}</th>
                  <td class="num">${px(p.width)} &times; ${px(p.height)}</td>
                  <td class="num">${p.megapixels}</td>
                  <td class="num">${p.printAt300}&Prime;<span class="note">${p.note}</span></td>
                  <td class="price" data-price-minor="${p.minor}">${money(p.minor, currency)}</td>
                </tr>`)}
            </tbody>
          </table>
        </div>`;
    }

    return html`
      <article class="written">
        <header class="written__head">
          <span class="written__eyebrow label">Licences</span>
          <h1 class="title written__title">Licences</h1>
          <p class="written__standfirst">
            A licence buys permission, not pixels. Every tier delivers the same file at the
            size you choose; what changes is what you are allowed to do with it, and the price
            follows that rather than the byte count.
          </p>
          <nav class="written-toc" aria-label="Sections of this page">
            <ol>
              <li><a href="#tiers">The tiers</a></li>
              <li><a href="#terms">Full terms</a></li>
              <li><a href="#formula">How the price is worked out</a></li>
              <li><a href="#sizes">Sizes</a></li>
              <li><a href="#delivery">Delivery and the watermark</a></li>
              <li><a href="#asking">Anything else</a></li>
            </ol>
          </nav>
        </header>

        ${section('I', 'tiers', 'The tiers', html`
          <p class="prose">
            Five tiers. The watermarked preview is free and always will be; it exists so you can
            put a real image into a real layout before deciding anything. The other four are
            priced from the delivered resolution, on the curve set out below.
          </p>
          ${comparison}
          <p class="written-note">
            One licence covers one work. Buying a licence never transfers copyright, which stays
            with the artist in every tier, and never includes the right to sell the file on as a
            file. If you need something these five do not cover &mdash; an exclusive, a period of
            exclusivity, a broadcast use &mdash; the studio writes those individually.
          </p>`)}

        ${section('II', 'terms', 'Full terms', html`
          <p class="prose">
            The complete terms of each tier, in the words that go on the licence certificate.
            Nothing is abbreviated here and there is no separate document.
          </p>
          ${terms}`)}

        ${section('III', 'formula', 'How the price is worked out', html`
          <p class="prose">
            Resolution first, then tier. A file is priced from its megapixels raised to the power
            0.62 &mdash; deliberately sub-linear, because a 24-megapixel file is not worth
            twenty-four times a 1-megapixel one, and pretending otherwise would price the large
            files out of every honest use. That base is multiplied by the tier, held above a
            floor so a postage-stamp commercial licence cannot cost less than the paperwork of
            issuing it, and finally snapped to the house price ladder.
          </p>
          ${worked}`)}

        ${section('IV', 'sizes', 'Sizes', html`
          <p class="prose">
            The studio offers a fixed ladder of sizes derived from the master's own dimensions, so
            nothing on offer is larger than the source. Enlarging past the master is possible and is
            labelled as such wherever it is offered, because upscaling invents detail rather than
            delivering it.
          </p>
          ${ladder}
          <p class="written-note">
            Resampling happens in your browser, in a worker, using a Lanczos kernel in linear light
            rather than the browser's own bilinear scaling. The difference is not cosmetic: on a fine
            stripe pattern the naive path produces moir&eacute; where the correct one produces flat
            tone. The <a href="/colophon/">colophon</a> gives the measured numbers.
          </p>`)}

        ${section('V', 'delivery', 'Delivery and the watermark', html`
          <p class="prose">
            A licence is delivered as a file plus a licence certificate carrying the work, the tier,
            the delivered dimensions, the date and a reference. The certificate is what you keep;
            it is what an art director or an auditor will ask for.
          </p>
          <div class="written-panel">
            <h3>What a static site can and cannot do</h3>
            <p class="prose">
              This site has no server. That has one honest consequence for licensing, and it is
              better stated than dressed up: <strong>a static site cannot gate a download.</strong>
              There is nothing to check a receipt against, and every file a static host serves is
              public to anyone who reads the page source.
            </p>
            <p class="prose">
              So the studio's approach is watermark-until-purchase. Everything this site renders for
              you before a licence is recorded carries a visible watermark drawn into the pixels
              themselves, not laid over them in CSS where it could be removed with a browser
              inspector. The catalogue images are display-resolution. The full-resolution masters
              listed in the catalogue data are reachable by anyone determined enough to read that
              data, and the studio would rather say so than imply a lock that is not there.
            </p>
            <p class="prose">
              A real deployment closes this properly, and the shape is standard: the payment
              provider's webhook issues a signed URL that expires, and the master files sit in
              private storage that only that signature opens. That requires a server. This one does
              not have one, the checkout here is simulated, and no payment is taken.
            </p>
          </div>`)}

        ${section('VI', 'asking', 'Anything else', html`
          <p class="prose">
            Exclusivity, a licence across a group of works, an unusually large print run, a use the
            tiers do not name: write to the studio with what you are making, where it will appear,
            and for how long. A quote comes back within two working days and it is a fixed number,
            not a range.
          </p>
          <nav class="offer-list" aria-label="Where to go next">
            <a href="/works/">
              <span class="offer-list__title">Walk the wall</span>
              <span class="offer-list__note">Choose a work first. Every licence is per work.</span>
            </a>
            <a href="/catalogue/">
              <span class="offer-list__title">Price list</span>
              <span class="offer-list__note">Originals, editions and licence-from prices in one table.</span>
            </a>
            <a href="mailto:studio@saksham.example?subject=Licence%20enquiry">
              <span class="offer-list__title">Write to the studio</span>
              <span class="offer-list__note">studio@saksham.example &mdash; for anything the five tiers do not cover.</span>
            </a>
          </nav>`)}
      </article>`.value;
  },

  /**
   * The only script on this page. Prices are already correct in the markup; this
   * keeps them correct if the visitor changes currency in the index or at
   * checkout while this page is open. It never hides or reveals a price.
   */
  mount(root, ctx) {
    const nodes = $$('[data-price-minor]', root);

    return ctx.store.subscribe(
      (s) => s.currency,
      (currency) => {
        const code = CURRENCIES[currency] ? currency : BASE_CURRENCY;
        for (const node of nodes) {
          const raw = node.dataset.priceMinor;
          if (raw == null || raw === '') continue;
          const minor = Number(raw);
          if (!Number.isFinite(minor)) continue;
          node.textContent = money(minor, code);
        }
        announce(`Licence prices now shown in ${CURRENCIES[code].code}.`);
      }
    );
  },
};
