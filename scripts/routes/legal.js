/**
 * /terms/  /privacy/  /shipping/
 *
 * Three routes, one module, because they share a layout and a voice: short
 * sentences, real numbers, and no clause that exists only to protect the seller
 * from a question the buyer is entitled to ask.
 *
 * The shipping schedule is computed from SHIPPING_ZONES and calculateShipping in
 * scripts/lib/pricing.js - the same functions checkout uses - so the published
 * schedule and the charged amount cannot disagree.
 *
 * Exported as an ARRAY. app.js spreads it into the route table.
 */

import { html } from '../lib/store.js';
import { $, $$, on, announce } from '../core/dom.js';
import {
  SHIPPING_ZONES, TAX_RATES, calculateShipping, pricePrint,
  formatMoney, convert, CURRENCIES, BASE_CURRENCY,
} from '../lib/pricing.js';

const ROMAN = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X', 'XI', 'XII'];

function section(index, id, label, body) {
  return html`
    <section class="written-section" id="${id}" aria-labelledby="${id}-h">
      <h2 class="written-section__label" id="${id}-h">
        <span class="num" aria-hidden="true">${ROMAN[index] || String(index + 1)}</span>${label}
      </h2>
      <div class="written-section__body">${body}</div>
    </section>`;
}

/** The standard head of a written page, plus a contents list built from the sections. */
function head({ eyebrow, title, standfirst, toc, updated }) {
  return html`
    <header class="written__head">
      <span class="written__eyebrow label">${eyebrow}</span>
      <h1 class="title written__title">${title}</h1>
      <p class="written__standfirst">${standfirst}</p>
      <p class="written__meta label"><span>Last revised ${updated}</span></p>
      <nav class="written-toc" aria-label="Sections of this page">
        <ol>${toc.map((t) => html`<li><a href="#${t.id}">${t.label}</a></li>`)}</ol>
      </nav>
    </header>`;
}

const REVISED = 'August 2026';

function money(minor, currency) {
  if (minor === 0) return 'Free';
  return formatMoney(convert(minor, currency), currency);
}

/* =========================================================================
   /terms/
   ====================================================================== */
const terms = {
  id: 'terms',
  pattern: '/terms/',
  room: 'catalogue',
  title: () => 'Terms of sale',
  description: () =>
    'What you are buying, what it costs, when it is yours, and what happens if you change your mind. Terms of sale for originals, editions, licences and commissions.',

  render() {
    const toc = [
      { id: 'parties', label: 'Who you are dealing with' },
      { id: 'buying', label: 'What you are buying' },
      { id: 'prices', label: 'Prices and currency' },
      { id: 'payment', label: 'Payment' },
      { id: 'delivery', label: 'Delivery and risk' },
      { id: 'returns', label: 'Cancellation and returns' },
      { id: 'authenticity', label: 'Authenticity' },
      { id: 'copyright', label: 'Copyright' },
      { id: 'commissions', label: 'Commissions' },
      { id: 'liability', label: 'Liability' },
      { id: 'law', label: 'Law and disputes' },
    ];

    return html`
      <article class="written">
        ${head({
          eyebrow: 'Legal',
          title: 'Terms of sale',
          standfirst: 'The whole agreement, in the order the questions actually come up. Nothing here is written to be skipped.',
          toc,
          updated: REVISED,
        })}

        ${section(0, 'parties', 'Who you are dealing with', html`
          <p class="prose">
            The seller is the studio of Saksham, Bengaluru, India, trading directly. There is no
            gallery in between and no gallery commission on anything listed on this site. The buyer
            is you, in your own name or in the name of the institution you are buying for.
          </p>
          <p class="written-note">
            <strong>Read this first.</strong> This site is a demonstration. The checkout is
            simulated, no payment is taken and no order reaches a studio; what follows is written as
            real terms because a shop with placeholder terms would be worth nothing to read. See the
            <a href="/colophon/">colophon</a> for the full list of what is simulated.
          </p>`)}

        ${section(1, 'buying', 'What you are buying', html`
          <p class="prose">There are four things for sale here and they are not the same thing.</p>
          <dl class="fact-table">
            <div>
              <dt>An original</dt>
              <dd>A unique physical work, sold once. It comes with a signed certificate, the
                accession number, and a condition note. Once it is sold the listing stays up and is
                marked sold, because a catalogue that deletes its sold works is hiding its own
                history.</dd>
            </div>
            <div>
              <dt>An edition print</dt>
              <dd>One numbered print from a fixed run, made under the artist's hand, embossed with
                the studio chop and numbered in pencil. The edition size and the number remaining
                are printed next to the price at every point of sale.</dd>
            </div>
            <div>
              <dt>An open-edition print</dt>
              <dd>The same object without a fixed run. It is labelled
                <span class="smallcaps">open edition</span> everywhere it appears and its price does
                not rise with sales, because nothing about it is becoming scarcer.</dd>
            </div>
            <div>
              <dt>A licence</dt>
              <dd>Permission to use a digital file in a stated way, for a stated scope, with the
                file delivered at the resolution you chose. It is not a transfer of copyright. The
                <a href="/licences/">licences page</a> sets out the five tiers in full.</dd>
            </div>
          </dl>`)}

        ${section(2, 'prices', 'Prices and currency', html`
          <p class="prose">
            Prices are held in US dollars and displayed in the currency you select. Conversions use
            a fixed table in this site's code rather than a live rate, so a displayed conversion is
            indicative and the amount charged is the dollar amount. The dollar price is the price.
          </p>
          <p class="prose">
            Every price on this site is stated in full before you interact with anything: on the
            wall label, in the catalogue row and in the corridor caption. Prices include the studio's
            own costs and exclude shipping, duty and any tax collected on delivery. The studio does
            not negotiate list prices, and does not quote a different number to a buyer who asks by
            email than the one printed here.
          </p>
          <p class="prose">
            An edition price rises as the edition sells, on a published formula set out in the
            <a href="/colophon/">colophon</a>. The price you are shown at the moment you add a work
            to your collection is the price you pay for it, even if the edition moves on before you
            check out.
          </p>`)}

        ${section(3, 'payment', 'Payment', html`
          <p class="prose">
            Payment is taken in full at checkout for originals, prints and licences. Commissions are
            taken in instalments; see below. The studio issues an invoice with an order reference for
            every sale, and an institution that needs a proforma invoice before raising a purchase
            order should ask for one before ordering rather than after.
          </p>
          <p class="written-note">
            <strong>On this site, payment is simulated.</strong> No card details are collected, no
            payment provider is contacted and nothing is transmitted anywhere. The order record you
            receive at the end is written to your own browser's storage and exists only there.
          </p>`)}

        ${section(4, 'delivery', 'Delivery and risk', html`
          <p class="prose">
            Physical work is dispatched from Bengaluru. Lead times, size bands and zone charges are
            published on the <a href="/shipping/">shipping page</a>. Risk passes to you on delivery,
            not on dispatch: everything is insured for the full sale value from the moment it leaves
            the studio until it is signed for, and a work lost or damaged in transit is the studio's
            problem to resolve, not yours.
          </p>
          <p class="prose">
            Digital licences are delivered immediately as a file and a certificate. There is no
            dispatch and no delivery window.
          </p>`)}

        ${section(5, 'returns', 'Cancellation and returns', html`
          <dl class="fact-table">
            <div>
              <dt>Prints</dt>
              <dd>Fourteen days from delivery, for any reason or none. Return it unframed and in its
                original packing, and the studio refunds the price and the outbound shipping. Return
                shipping is yours unless the work arrived damaged or was not what was ordered.</dd>
            </div>
            <div>
              <dt>Originals</dt>
              <dd>Seven days from delivery to tell the studio you are returning it, and a further
                fourteen to get it back, professionally packed and insured. A full refund follows
                inspection. This window exists because no photograph tells you what a painting is
                like in your own light.</dd>
            </div>
            <div>
              <dt>Framed and made-to-order work</dt>
              <dd>Framing is made for the work and cannot be resold. A framed return is refunded
                less the framing, which is itemised separately at checkout so you can see exactly
                what that means before you order.</dd>
            </div>
            <div>
              <dt>Licences</dt>
              <dd>Not returnable once the file has been issued, which is immediate. If the file is
                wrong &mdash; wrong work, wrong size, unusable &mdash; the studio replaces it or
                refunds it in full. Ask.</dd>
            </div>
            <div>
              <dt>Commissions</dt>
              <dd>The deposit is non-refundable once work has started, because it pays for the time
                that has already been spent. Everything beyond the deposit is refundable up to the
                point the final stage begins.</dd>
            </div>
          </dl>
          <p class="written-note">
            None of this limits any statutory right you have where you live. Where a local consumer
            protection gives you more than the paragraphs above, the local protection applies.
          </p>`)}

        ${section(6, 'authenticity', 'Authenticity', html`
          <p class="prose">
            Every work ships with a certificate carrying the title, the year, the medium, the exact
            dimensions, the edition number where there is one, the accession reference and the
            artist's signature. The studio keeps a register of every certificate issued, and a
            certificate reference can be checked against it on the
            <a href="/provenance/">provenance page</a>.
          </p>
          <p class="prose">
            If you sell or gift a work, tell the studio who it went to. Provenance is only worth
            anything if it is continuous, and a register with a decade-long hole in it is not a
            register.
          </p>`)}

        ${section(7, 'copyright', 'Copyright', html`
          <p class="prose">
            Copyright in every work stays with the artist. Buying an original buys the object, not
            the image: you may photograph it in your home or your space, and you may not reproduce
            it commercially, print it, or license it to anyone else. Buying an edition print buys one
            print. Buying a licence buys the specific permissions listed in that tier and nothing
            beyond them.
          </p>
          <p class="prose">
            The studio asks two things of every owner, neither of which is a legal condition: credit
            the artist where a work appears in a photograph that is published, and do not crop a work
            in a reproduction.
          </p>`)}

        ${section(8, 'commissions', 'Commissions', html`
          <p class="prose">
            A commission begins with a brief and an estimate. The estimate is a range, and the range
            narrows to a fixed number once the studio has seen the space, the light and the wall.
            Thirty-five per cent is payable to begin; the balance is due on completion, before
            dispatch.
          </p>
          <p class="prose">
            Two rounds of revision are included at the sketch stage and none after the painting has
            begun, which sounds strict and is the only honest way to work: a painting revised to
            order stops being a painting and becomes decoration. If the finished work is genuinely
            not what was agreed, the studio keeps the deposit and you keep your money, and nobody has
            to hang something they do not want.
          </p>
          <p class="prose">
            The studio does not take commissions to copy an existing work, to match a colour swatch,
            or to reproduce another artist's picture.
          </p>`)}

        ${section(9, 'liability', 'Liability', html`
          <p class="prose">
            The studio is liable for the work: that it is what it is described as, that it arrives in
            the condition it left in, and that it is fit to hang. The studio is not liable for
            consequential loss &mdash; a delayed opening, a missed deadline, a commercial outcome that
            did not follow &mdash; and its liability for any order is limited to what you paid for it.
          </p>
          <p class="prose">
            Nothing here excludes liability for death, personal injury or fraud, which cannot be
            excluded and should not be.
          </p>`)}

        ${section(10, 'law', 'Law and disputes', html`
          <p class="prose">
            These terms are governed by the laws of India and the courts of Bengaluru have
            jurisdiction. If you are buying as a consumer somewhere else, you keep the protection of
            your own country's mandatory consumer law.
          </p>
          <p class="prose">
            Before any of that: write to the studio. Almost everything that has ever gone wrong with
            an order has been fixed within a week by someone reading an email properly.
            <a href="mailto:studio@saksham.example?subject=Order%20enquiry">studio@saksham.example</a>.
          </p>`)}
      </article>`.value;
  },
};

/* =========================================================================
   /privacy/
   ====================================================================== */
const privacy = {
  id: 'privacy',
  pattern: '/privacy/',
  room: 'catalogue',
  title: () => 'Privacy',
  description: () =>
    'This site sets no cookies, loads nothing from anywhere else, and sends nothing anywhere. The only data stored is your own collection, in your own browser.',

  render() {
    const toc = [
      { id: 'short', label: 'The short version' },
      { id: 'stored', label: 'What is stored, and where' },
      { id: 'sent', label: 'What is sent' },
      { id: 'email', label: 'If you write to the studio' },
      { id: 'delete', label: 'Deleting it' },
      { id: 'changes', label: 'Changes' },
    ];

    const KEYS = [
      ['cart', 'The works in your collection: what, how many, and the price each was at when you added it.'],
      ['orders', 'Orders you have completed here, so the confirmation and the certificate can be shown again.'],
      ['commissions', 'Commission briefs you have submitted, and their estimates.'],
      ['favourites', 'Works you have marked.'],
      ['recentlyViewed', 'The last twelve works you opened, capped at twelve so it cannot grow without limit.'],
      ['theme', 'Light or dark, if you chose one rather than following your system.'],
      ['currency', 'The currency you chose to see prices in.'],
      ['units', 'Centimetres or inches.'],
      ['zone', 'The shipping zone you selected, so the checkout does not have to ask twice.'],
    ];

    return html`
      <article class="written">
        ${head({
          eyebrow: 'Legal',
          title: 'Privacy',
          standfirst: 'There is almost nothing to tell you, and this page exists to say exactly how little.',
          toc,
          updated: REVISED,
        })}

        ${section(0, 'short', 'The short version', html`
          <p class="prose">
            This site sets no cookies. It runs no analytics. It loads no fonts, no scripts, no
            images and no stylesheets from any other company's servers, so no third party learns that
            you were here. It has no back end, so there is nowhere for your data to be sent even if
            the studio wanted it.
          </p>
          <p class="prose">
            The only data that exists is your own collection and your own settings, held in your own
            browser's local storage, on your own device. The studio cannot read it. Nobody can read
            it but you and anything else running in your browser.
          </p>`)}

        ${section(1, 'stored', 'What is stored, and where', html`
          <p class="prose">
            Local storage, under keys beginning <code class="mono">saksham:</code>, on this device
            only. It does not sync between devices, it is not sent with any request, and it survives
            until you clear it. Each record carries a schema version so that data written by an older
            version of this site is migrated forward rather than misread.
          </p>
          <div class="table-wrap scroll-x" tabindex="0" role="region" aria-labelledby="keys-caption">
            <table class="data-table data-table--sticky">
              <caption id="keys-caption">Every key this site writes. There are no others.</caption>
              <thead>
                <tr><th scope="col">Key</th><th scope="col">What it holds</th></tr>
              </thead>
              <tbody>
                ${KEYS.map(([key, what]) => html`
                  <tr><th scope="row"><code class="mono">saksham:${key}</code></th><td>${what}</td></tr>`)}
              </tbody>
            </table>
          </div>
          <p class="written-note">
            If your browser refuses storage &mdash; a private window, or a setting that blocks site
            data &mdash; the site keeps the same information in memory for the length of the visit
            and tells you it is doing so. Nothing breaks; the collection simply does not survive
            the tab being closed.
          </p>`)}

        ${section(2, 'sent', 'What is sent', html`
          <p class="prose">
            Nothing. There is no server to send it to. The checkout is simulated: no card details are
            collected, no payment provider is contacted, and the order that appears at the end is
            written to the same local storage as everything else.
          </p>
          <p class="prose">
            One honest exception, which is true of every website that exists: whoever hosts these
            files can see, in an ordinary web server log, that some address requested some file at
            some time. The studio does not run that host, does not read those logs and does not
            receive them, but it would be dishonest to write "nothing is recorded anywhere" when a
            request has to reach a machine.
          </p>`)}

        ${section(3, 'email', 'If you write to the studio', html`
          <p class="prose">
            Then the studio has your email, your name and whatever you wrote, in an ordinary mailbox,
            and keeps it for as long as it takes to answer you and then for as long as the tax
            authority requires records of a sale. It is never added to a mailing list, because there
            is no mailing list. It is never sold or shared.
          </p>`)}

        ${section(4, 'delete', 'Deleting it', html`
          <p class="prose">
            Empty your collection and it is gone. Clear this site's data in your browser's settings
            and everything above is gone, including the order history, which exists nowhere else
            &mdash; so save the certificate for anything you actually bought before you clear it.
          </p>
          <p class="prose">
            To have an email deleted from the studio's mailbox, ask:
            <a href="mailto:studio@saksham.example?subject=Please%20delete%20my%20email">studio@saksham.example</a>.
            It will be done the same week and confirmed.
          </p>`)}

        ${section(5, 'changes', 'Changes', html`
          <p class="prose">
            If this ever changes &mdash; if the site gains a back end, a payment provider or a
            newsletter &mdash; this page changes first, with the date at the top revised, and the
            change is described in a sentence rather than absorbed into a paragraph. A privacy policy
            that is quietly rewritten is not a privacy policy.
          </p>`)}
      </article>`.value;
  },
};

/* =========================================================================
   /shipping/
   ====================================================================== */

/**
 * A real, representative order to price the zone table with: one 16 x 20 inch
 * giclée, framed in oak with a slim mount. The weight and outer dimensions come
 * out of pricePrint, so the shipping figures below are the ones the checkout
 * would actually charge for that order rather than a plausible-looking table.
 */
function exampleLine() {
  const print = pricePrint({
    widthInches: 16, heightInches: 20, material: 'giclee', frame: 'natural', mount: 'slim',
  });
  return {
    id: 'example', kind: 'print', title: 'Framed print, 16 by 20 inches',
    slug: 'example', quantity: 1,
    minor: print.minor,
    weightGrams: print.weightGrams,
    widthInches: print.outerInches.width,
    heightInches: print.outerInches.height,
  };
}

const SIZE_BANDS = [
  {
    band: 'Up to 60cm',
    what: 'Unframed prints and the small works on paper.',
    packing: 'Flat, between boards, in a double-wall carton with foam corners.',
    lead: '2-3 working days to dispatch',
  },
  {
    band: '60 to 90cm',
    what: 'Framed prints, the Jali panels.',
    packing: 'Fitted crate, corner-protected, glazed work face-taped.',
    lead: '3-5 working days to dispatch',
  },
  {
    band: '90 to 150cm',
    what: 'Strata panels and most framed originals.',
    packing: 'Plywood travel frame: sealed polythene, acid-free tissue, foam-lined void, ply.',
    lead: '5-8 working days to dispatch',
  },
  {
    band: 'Over 150cm',
    what: 'Drift canvases.',
    packing: 'Built crate, or shipped off the stretcher rolled face-out on a 6-inch core with the stretcher drawings.',
    lead: '8-12 working days to dispatch',
  },
];

const shipping = {
  id: 'shipping',
  pattern: '/shipping/',
  room: 'catalogue',
  title: () => 'Shipping',
  description: () =>
    'Size bands, packing, lead times and zone charges, with the crating rules for large work. The same figures the checkout uses.',

  render(ctx) {
    const state = ctx.store.get();
    const currency = CURRENCIES[state.currency] ? state.currency : BASE_CURRENCY;
    const chosen = SHIPPING_ZONES[state.zone] ? state.zone : 'domestic';
    const line = exampleLine();

    const toc = [
      { id: 'bands', label: 'Size bands' },
      { id: 'zones', label: 'Where it goes' },
      { id: 'crating', label: 'Crating' },
      { id: 'duty', label: 'Duty and tax' },
      { id: 'digital', label: 'Digital delivery' },
      { id: 'damage', label: 'If it arrives damaged' },
    ];

    const bands = html`
      <div class="table-wrap scroll-x" tabindex="0" role="region" aria-labelledby="bands-caption">
        <table class="data-table data-table--sticky">
          <caption id="bands-caption">
            By the long edge of the finished work, framed. Lead time is time in the studio before
            dispatch, and is additional to the transit time in the next table.
          </caption>
          <thead>
            <tr>
              <th scope="col">Long edge</th>
              <th scope="col">Typically</th>
              <th scope="col">How it is packed</th>
              <th scope="col">Lead time</th>
            </tr>
          </thead>
          <tbody>
            ${SIZE_BANDS.map((b) => html`
              <tr>
                <th scope="row">${b.band}</th>
                <td>${b.what}</td>
                <td>${b.packing}</td>
                <td>${b.lead}</td>
              </tr>`)}
          </tbody>
        </table>
      </div>`;

    const domesticQuote = calculateShipping([line], 'domestic');

    const zones = html`
      <div class="table-wrap scroll-x" tabindex="0" role="region" aria-labelledby="zones-caption">
        <table class="data-table data-table--sticky" id="zone-table">
          <caption id="zones-caption">
            Charges are a base plus a rate per kilo, and are free above the threshold in the last
            column. The example is a real quotation for one framed 16 by 20 inch print
            (${line.widthInches}&Prime; &times; ${line.heightInches}&Prime; framed,
            ${(line.weightGrams / 1000).toFixed(1)}kg), computed by the same function the checkout
            uses.${domesticQuote.free
              ? html` That order is above the domestic free-shipping threshold, which is why the
                first row reads free rather than cheap.`
              : ''}
          </caption>
          <thead>
            <tr>
              <th scope="col">Zone</th>
              <th scope="col">Transit</th>
              <th scope="col">Base</th>
              <th scope="col">Per kg</th>
              <th scope="col">Free over</th>
              <th scope="col">The example</th>
            </tr>
          </thead>
          <tbody>
            ${Object.values(SHIPPING_ZONES).map((z) => {
              const quote = calculateShipping([line], z.id);
              return html`
                <tr data-zone="${z.id}" aria-current="${chosen === z.id ? 'true' : 'false'}">
                  <th scope="row">${z.name}</th>
                  <td>${z.days}</td>
                  <td class="price" data-price-minor="${z.baseMinor}">${money(z.baseMinor, currency)}</td>
                  <td class="price" data-price-minor="${z.perKgMinor}">${money(z.perKgMinor, currency)}</td>
                  <td class="price" data-price-minor="${z.freeOverMinor}">${money(z.freeOverMinor, currency)}</td>
                  <td class="price" data-price-minor="${quote.minor}">${money(quote.minor, currency)}</td>
                </tr>`;
            })}
          </tbody>
        </table>
      </div>`;

    return html`
      <article class="written">
        ${head({
          eyebrow: 'Shipping',
          title: 'Shipping',
          standfirst: 'What it costs to send a work to you, how it is packed, and how long each part of that takes. The figures below are the ones the checkout charges.',
          toc,
          updated: REVISED,
        })}

        ${section(0, 'bands', 'Size bands', html`
          <p class="prose">
            Shipping is priced by weight and by size, in that order, because a large light thing and a
            small heavy thing cost the same carrier very different amounts. Four bands cover
            everything the studio makes.
          </p>
          ${bands}`)}

        ${section(1, 'zones', 'Where it goes', html`
          <p class="prose">
            Five zones. Transit times are the carrier's working days after dispatch and exclude
            customs, which is not predictable and is not the studio's to promise.
          </p>

          <div class="field-row">
            <label for="zone-select">Show my zone</label>
            <select id="zone-select" name="zone" aria-describedby="zone-help">
              ${Object.values(SHIPPING_ZONES).map((z) => html`
                <option value="${z.id}"${chosen === z.id ? ' selected' : ''}>${z.name}</option>`)}
            </select>
            <span class="written-note" id="zone-help">
              Marked in the table below, and remembered for checkout.
            </span>
          </div>

          ${zones}

          <p class="written-note">
            Free shipping thresholds apply to the physical part of an order only, and never to an
            order containing a work over 36 inches on the long edge &mdash; that ships as freight and
            carries a surcharge, which is shown as a separate line at checkout rather than folded
            into the total.
          </p>`)}

        ${section(2, 'crating', 'Crating', html`
          <p class="prose">
            Anything above 90cm, and every framed work with glass in it, is packed into a plywood
            travel frame built for that work: sealed polythene against moisture, acid-free tissue
            against the surface, a foam-lined void so nothing touches the ply, and the ply itself
            screwed rather than nailed so it can be opened without shock. A crate is reusable and
            the studio asks you to keep it.
          </p>
          <p class="prose">
            Large canvases can travel off the stretcher, rolled face-out on a six-inch core, which
            costs less than half as much and is genuinely safe. The stretcher drawings go with it and
            any competent framer can re-stretch it in an afternoon. Ask for that option before
            ordering if the destination is far; the studio will not choose it for you, because a
            first-time buyer should not be handed a tube.
          </p>
          <p class="prose">
            Every crated work is insured for the full sale value from the moment it leaves the studio
            until it is signed for.
          </p>`)}

        ${section(3, 'duty', 'Duty and tax', html`
          <p class="prose">
            Charges shown at checkout are indicative and are labelled as such. Tax on art crossing a
            border turns on where you are, how the studio is registered, and whether the work is an
            original or a reproduction &mdash; several jurisdictions apply a reduced rate to original
            art and the full rate to prints. That cannot be resolved in a browser.
          </p>
          <div class="table-wrap scroll-x" tabindex="0" role="region" aria-labelledby="duty-caption">
            <table class="data-table data-table--sticky">
              <caption id="duty-caption">What is collected where, and by whom.</caption>
              <thead>
                <tr><th scope="col">Zone</th><th scope="col">At checkout</th><th scope="col">On delivery</th></tr>
              </thead>
              <tbody>
                ${Object.entries(TAX_RATES).map(([id, t]) => html`
                  <tr>
                    <th scope="row">${SHIPPING_ZONES[id] ? SHIPPING_ZONES[id].name : id}</th>
                    <td>${t.rate > 0 ? t.label : 'Nothing'}</td>
                    <td>${t.note}</td>
                  </tr>`)}
              </tbody>
            </table>
          </div>
          <p class="written-note">
            The studio declares the full sale value on every customs form. It will not under-declare
            a work to reduce your duty, which is fraud and would also void the insurance that is
            protecting your purchase.
          </p>`)}

        ${section(4, 'digital', 'Digital delivery', html`
          <p class="prose">
            Licensed files are delivered immediately, with no shipping charge and no transit time. An
            order containing only licences is never charged shipping and never asks for an address.
          </p>`)}

        ${section(5, 'damage', 'If it arrives damaged', html`
          <p class="prose">
            Photograph the packing before you open it any further, photograph the work, and write to
            the studio the same day. Every shipment is insured for the full sale value and the claim
            is the studio's to make, not yours. A replacement print is remade and dispatched within a
            week. A damaged original is a harder conversation and the studio will make you whole
            &mdash; a full refund, or a credit against another work, whichever you prefer.
          </p>
          <p class="prose">
            <a href="mailto:studio@saksham.example?subject=Damaged%20in%20transit">studio@saksham.example</a>
          </p>`)}
      </article>`.value;
  },

  /**
   * The zone selector. It changes nothing about the page's structure: every row
   * and every price is already in the markup. It marks one row as the visitor's
   * own and stores the choice so checkout does not have to ask again.
   */
  mount(root, ctx) {
    const select = $('#zone-select', root);
    const rows = $$('#zone-table tbody tr', root);
    const help = $('#zone-help', root);
    if (!select) return null;

    const apply = (zoneId) => {
      for (const row of rows) {
        if (row.dataset.zone === zoneId) row.setAttribute('aria-current', 'true');
        else row.removeAttribute('aria-current');
      }
      const zone = SHIPPING_ZONES[zoneId];
      if (!zone || !help) return;
      const state = ctx.store.get();
      const currency = CURRENCIES[state.currency] ? state.currency : BASE_CURRENCY;
      help.textContent = `${zone.name}: ${zone.days} after dispatch. Free over ${money(zone.freeOverMinor, currency)}.`;
    };

    const offChange = on(select, 'change', () => {
      const zoneId = select.value;
      if (!SHIPPING_ZONES[zoneId]) return;
      ctx.store.set({ zone: zoneId });
      apply(zoneId);
      announce(`Shipping zone set to ${SHIPPING_ZONES[zoneId].name}. ${SHIPPING_ZONES[zoneId].days} after dispatch.`);
    });

    // Another view - the checkout - may change the zone while this page is open.
    const offStore = ctx.store.subscribe((s) => s.zone, (zoneId) => {
      if (!SHIPPING_ZONES[zoneId]) return;
      select.value = zoneId;
      apply(zoneId);
    });

    return () => { offChange(); offStore(); };
  },
};

export default [terms, privacy, shipping];
