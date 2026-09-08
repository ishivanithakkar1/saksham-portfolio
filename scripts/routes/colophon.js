/**
 * /colophon/ - how the work is made, and how this site is made.
 *
 * A colophon is where a book admits its own construction: the paper, the press,
 * the typeface, the errors. This one does the same job for a shop, which means
 * it is also where the site states plainly what is simulated. That candour is
 * not an apology - a buyer who can see exactly which parts are real trusts the
 * parts that are.
 *
 * The material facts are read from scripts/lib/pricing.js and data/catalogue.js
 * rather than retyped, so this page cannot describe a paper the shop does not
 * offer or a catalogue it does not have.
 */

import { html } from '../lib/store.js';
import { PRINT_MATERIALS, FRAME_OPTIONS, MOUNT_OPTIONS } from '../lib/pricing.js';
import { catalogue } from '/data/catalogue.js';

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

/** Live facts about the catalogue as it stands in this build. */
function catalogueFacts() {
  const works = catalogue.works || [];
  const heights = works.map((w) => w.dimensionsCm?.height).filter((n) => typeof n === 'number');
  return {
    count: works.length,
    rooms: (catalogue.rooms || []).length,
    series: (catalogue.series || []).length,
    minCm: heights.length ? Math.min(...heights) : null,
    maxCm: heights.length ? Math.max(...heights) : null,
    fixture: !!catalogue.fixture,
    masterLongEdge: catalogue.masterLongEdge || null,
  };
}

export default {
  id: 'colophon',
  pattern: '/colophon/',
  room: 'catalogue',
  title: () => 'Colophon',
  description: () =>
    'Materials, papers, inks, edition policy and crating; and an honest account of how this site is built, what it computes in your browser, and what is simulated.',

  render() {
    const facts = catalogueFacts();

    const materials = html`
      <div class="table-wrap scroll-x" tabindex="0" role="region" aria-labelledby="materials-caption">
        <table class="data-table data-table--sticky">
          <caption id="materials-caption">
            The four surfaces the studio prints on, and the largest each process will take on the
            long edge. Prices for any size are computed on the bench, on the work's own page.
          </caption>
          <thead>
            <tr>
              <th scope="col">Surface</th>
              <th scope="col">What it is</th>
              <th scope="col">Largest long edge</th>
            </tr>
          </thead>
          <tbody>
            ${Object.values(PRINT_MATERIALS).map((m) => html`
              <tr>
                <th scope="row">${m.name}</th>
                <td>${m.blurb}</td>
                <td class="num">${m.maxLongInches}&Prime;</td>
              </tr>`)}
          </tbody>
        </table>
      </div>`;

    const frames = html`
      <div class="table-wrap scroll-x" tabindex="0" role="region" aria-labelledby="frames-caption">
        <table class="data-table data-table--sticky">
          <caption id="frames-caption">
            Frames are made to order in Bengaluru and priced by perimeter, because that is how a
            frame is actually made. Mounts are priced on the area they add.
          </caption>
          <thead>
            <tr>
              <th scope="col">Frame</th>
              <th scope="col">Specification</th>
            </tr>
          </thead>
          <tbody>
            ${Object.values(FRAME_OPTIONS).map((f) => html`
              <tr><th scope="row">${f.name}</th><td>${f.blurb}</td></tr>`)}
            ${Object.values(MOUNT_OPTIONS).filter((m) => m.inches > 0).map((m) => html`
              <tr><th scope="row">${m.name}</th><td>${m.inches}&Prime; of conservation board on every side, white core, acid-free.</td></tr>`)}
          </tbody>
        </table>
      </div>`;

    return html`
      <article class="written">
        <header class="written__head">
          <span class="written__eyebrow label">Colophon</span>
          <h1 class="title written__title">Colophon</h1>
          <p class="written__standfirst">
            What the work is made of, how an edition is made and retired, how a crate is packed
            &mdash; and what this website actually is, including the parts of it that are
            simulated.
          </p>
          <nav class="written-toc" aria-label="Sections of this page">
            <ol>
              <li><a href="#making">Making the work</a></li>
              <li><a href="#papers">Papers, inks, surfaces</a></li>
              <li><a href="#editions">Edition policy</a></li>
              <li><a href="#framing">Framing</a></li>
              <li><a href="#crating">Crating</a></li>
              <li><a href="#site">This website</a></li>
              <li><a href="#resampling">The resampling engine</a></li>
              <li><a href="#honest">What is simulated</a></li>
              <li><a href="#access">Accessibility</a></li>
            </ol>
          </nav>
        </header>

        ${section(0, 'making', 'Making the work', html`
          <p class="prose">
            Canvases are cotton duck, sized and stretched in the studio over kiln-dried pine that
            has been in the room for at least a season. Panels are birch ply, sealed both sides so
            they cannot cup. Works on paper are made on 310gsm mould-made cotton rag, acid-free and
            internally sized, torn to size against a steel rule so the deckle on all four edges is
            the work's own rather than a manufacturer's.
          </p>
          <p class="prose">
            The blacks are lamp black and bone black ground by hand in gum arabic; the blues are
            natural indigo. Indigo shifts warm over decades and the studio accepts that rather than
            substituting a stable synthetic - a painting that is allowed to age is telling the truth
            about its own date. Finished canvases are given a removable matt varnish after a minimum
            of six months, which is late by commercial standards and early by conservators'.
          </p>
          <p class="prose">
            Nothing is signed on the front. Every work carries the artist's mark, the title, the year
            and the accession number on the reverse or the backing board, in pencil.
          </p>`)}

        ${section(1, 'papers', 'Papers, inks, surfaces', html`
          <p class="prose">
            Editions and prints are made on a twelve-pigment inkset rated in excess of one hundred
            years under glass in normal domestic light. Colour is proofed against the original under
            a D50 lamp, not against a screen. A proof that does not match is scrapped rather than
            adjusted in software.
          </p>
          ${materials}
          <p class="written-note">
            Every print is packed with a printed statement of its materials and a short note on
            care: away from direct sun, off an outside wall, and never cleaned with anything wet.
          </p>`)}

        ${section(2, 'editions', 'Edition policy', html`
          <p class="prose">
            An edition here means a fixed number, printed under the artist's hand, numbered in
            pencil, embossed with the studio chop, and accompanied by a signed certificate carrying
            the same number. Two artist's proofs exist outside every numbered edition and are marked
            AP; they are not sold until the edition is complete.
          </p>
          <p class="prose">
            When the last number is printed the file is retired: the archived master is marked
            closed and the studio does not re-open it in another size, another material or another
            colourway. An edition that can be extended is not an edition, it is a stock level. Some
            bodies of work - the Tally sheets - are deliberately open editions instead, and are
            labelled <span class="smallcaps">open edition</span> everywhere they appear, because an
            open edition that is allowed to look limited is a lie about scarcity.
          </p>
          <p class="prose">
            Edition prices rise as the edition sells. The formula is published and is applied
            identically to every work: the price is multiplied by one plus six tenths of the sold
            fraction raised to the power 2.2, so the curve is nearly flat until an edition is well
            over half gone and then steepens, and the last print of an edition of twenty-five costs
            about sixty per cent more than the first. The remaining count is printed next to the
            price, always, so the buyer can see what they are paying for.
          </p>`)}

        ${section(3, 'framing', 'Framing', html`
          <p class="prose">
            Frames are made to order from solid timber with museum glazing - 70% UV filtration,
            anti-reflective, and heavier than it looks. Nothing is float-mounted except stretched
            canvas, and nothing is dry-mounted at all: a work that has been dry-mounted cannot be
            conserved.
          </p>
          ${frames}`)}

        ${section(4, 'crating', 'Crating', html`
          <p class="prose">
            Works up to 60cm on the long edge travel flat in a double-wall carton with foam corners.
            Between 60 and 90cm they travel in a fitted crate. Anything above 90cm, and every framed
            work with glass in it, goes into a plywood travel frame built for that work: sealed
            polythene, then acid-free tissue, then a foam-lined void, then the ply. Large canvases
            can be shipped off the stretcher, rolled face-out on a 6-inch core, and re-stretched by
            any competent framer; the studio provides the stretcher drawings.
          </p>
          <p class="prose">
            Crated work ships as freight rather than as a parcel and is insured for the full sale
            value from the moment it leaves the studio until it is signed for. The full schedule,
            by size band and by zone, is on the <a href="/shipping/">shipping page</a>.
          </p>`)}

        ${section(5, 'site', 'This website', html`
          <p class="prose">
            The site is static: plain HTML, CSS and ES modules, served as files. No build step, no
            bundler, no framework, no runtime dependencies, no external CDN, and no web fonts - the
            type is a metric-matched system stack, so nothing is fetched from another company's
            server and nothing about your visit reaches one.
          </p>
          <p class="prose">
            Everything is sized through one custom property. <code class="mono">--cm</code> converts
            a real centimetre of artwork into CSS pixels, so a 200cm canvas is genuinely more than
            five times the height of a 38cm sheet on your screen. Every work on every route is
            centred on one line at 48vh which never moves between routes or breakpoints. That line
            is why the corridor reads as walking past work rather than scrolling a grid.
          </p>
          <p class="prose">
            A second property, <code class="mono">--stillness</code>, falls from 1 in the galleries
            to exactly 0 at checkout. Grain, the cove gradient and every transition duration are
            multiplied by it, so atmosphere is structurally incapable of sitting between a collector
            and a price. Reduced-motion and increased-contrast preferences set it to 0 outright.
          </p>
          <dl class="fact-table">
            <div><dt>Works in this build</dt><dd class="num">${facts.count}<span class="note">across ${facts.series} bodies of work and ${facts.rooms} rooms</span></dd></div>
            <div><dt>Scale range</dt><dd class="num">${facts.minCm == null ? 'Not yet set' : html`${facts.minCm}cm to ${facts.maxCm}cm tall`}</dd></div>
            <div><dt>Master files</dt><dd class="num">${facts.masterLongEdge ? html`${facts.masterLongEdge}px on the long edge` : 'Not yet rendered'}</dd></div>
            <div><dt>Catalogue status</dt><dd>${facts.fixture
              ? html`<strong>Fixture data.</strong><span class="note">The sizes, prices and edition policy are real decisions; the images behind them have not been rendered yet, so a work may show as an empty plate rather than a painting. Rebuilt with <code class="mono">node tools/catalogue.mjs</code> once the artwork exists.</span>`
              : html`Built from the rendered artwork manifest.`}</dd></div>
          </dl>`)}

        ${section(6, 'resampling', 'The resampling engine', html`
          <p class="prose">
            The download studio resizes a file in your browser rather than on a server, which means
            the quality of the resize is this site's problem rather than somebody else's. The
            browser's own image scaling is bilinear and works in gamma-encoded sRGB, which is
            mathematically wrong: averaging encoded values darkens a reduction and produces
            aliasing on any repeating detail.
          </p>
          <p class="prose">
            So the resampler decodes to linear light, resamples with a Lanczos kernel, and encodes
            back, in a worker so the page never freezes. Two measured results, both covered by the
            test suite: a black and white checkerboard reduced to a single pixel gives 188 through
            this path and 128 through the naive one - 188 is correct, because mid-grey in linear
            light is not mid-grey on screen. Fine stripes reduce to flat tone with a spread of 3,
            where the naive path produces moir&eacute; with a spread of 239.
          </p>
          <p class="written-note">
            The comparison is offered in the download studio itself, side by side, at whatever size
            you have chosen. It is not a marketing claim; it is a difference you can see at 100%.
          </p>`)}

        ${section(7, 'honest', 'What is simulated', html`
          <p class="prose">
            This is a demonstration of a working shop, not a working shop, and the parts that are
            not real are listed here rather than left to be discovered.
          </p>
          <dl class="fact-table">
            <div>
              <dt>The artist</dt>
              <dd>Constructed. Saksham does not exist; the biography, the exhibition history, the
                collections and the press on <a href="/saksham/">the artist's page</a> are written
                rather than recorded, and every venue and publication named there is invented.</dd>
            </div>
            <div>
              <dt>The imagery</dt>
              <dd>Generated. The works are produced by a renderer in this repository rather than
                painted. Their physical dimensions, prices and edition policy are nonetheless
                consistent decisions rather than random numbers, because the whole point of the
                interface is that scale and price mean something.</dd>
            </div>
            <div>
              <dt>Payments</dt>
              <dd>Simulated, behind a provider interface a real Stripe adapter could replace. No card
                details are collected, nothing is transmitted, and no money moves. The order you get
                at the end is written to your own browser's storage and nowhere else.</dd>
            </div>
            <div>
              <dt>Prices</dt>
              <dd>Computed in your browser, in integer minor units, by
                <code class="mono">scripts/lib/pricing.js</code>. That is honest for display and
                unsafe for commerce: anything computed in a browser can be altered in a browser. A
                real deployment must recompute every line, every discount and every shipping charge
                on the server before taking payment, and treat the numbers arriving from the page as
                a claim rather than a fact.</dd>
            </div>
            <div>
              <dt>Discount codes</dt>
              <dd>Listed in client code, which means they are readable by anyone and forgeable by
                anyone. They are public promotions for that reason. Anything genuinely restricted
                belongs behind an API.</dd>
            </div>
            <div>
              <dt>Tax and duty</dt>
              <dd>Indicative, and labelled as such at checkout. Cross-border tax on art is genuinely
                complicated - it turns on where you are, how the studio is registered, and whether
                the work is an original or a reproduction - and it cannot be resolved in a browser.</dd>
            </div>
            <div>
              <dt>Licensed downloads</dt>
              <dd>Cannot be gated by a static site. The approach and its limits are set out on the
                <a href="/licences/">licences page</a>.</dd>
            </div>
          </dl>`)}

        ${section(8, 'access', 'Accessibility', html`
          <p class="prose">
            WCAG 2.2 AA is the floor rather than the target. Every control is reachable and operable
            by keyboard; focus is always visible, is trapped inside dialogs and is restored when they
            close; price and status changes are announced to assistive technology; and artwork alt
            text describes what a work looks like rather than saying "abstract painting".
          </p>
          <p class="prose">
            Colour is never the only carrier of meaning - sold, available and reserved each have a
            word as well as a colour. The type scale is in rem so the browser's own font-size setting
            is respected. A stated preference for reduced motion or increased contrast wins over
            every design decision on this site, including the atmospheric ones.
          </p>
          <p class="written-note">
            If something here is not usable for you, that is a defect and the studio would like to
            know: <a href="mailto:studio@saksham.example?subject=Accessibility">studio@saksham.example</a>.
          </p>`)}
      </article>`.value;
  },
};
