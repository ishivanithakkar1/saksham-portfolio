/**
 * /saksham/ - the artist, written as a catalogue essay rather than an About page.
 *
 * WHERE THE CONTENT LIVES. content/works.json is the source of truth: it is the
 * editorial layer that tools/catalogue.mjs merges into data/catalogue.js, and
 * everything below is read from `catalogue.artist` when it is populated.
 *
 * The generated catalogue in the repository today was built before that file
 * existed, so its `artist` block is empty. Rather than render a blank biography,
 * this module carries a mirror of the same content as a fallback and prefers the
 * generated data field by field. Once anyone runs `node tools/catalogue.mjs`,
 * the fallback stops being used and the page does not change, because the two
 * are the same text.
 *
 * The essay is the page that has to make a buyer trust the prices, so it ends by
 * explaining them, and it ends after that by admitting what this site is.
 */

import { html } from '../lib/store.js';
import { catalogue } from '/data/catalogue.js';

/* -------------------------------------------------------------------------
   The mirror of content/works.json -> artist.
   ---------------------------------------------------------------------- */
const FALLBACK = {
  name: 'Saksham',
  born: '1987, Guwahati, Assam',
  based: 'Bengaluru, Karnataka',
  studio: 'A former letterpress works off Wheeler Road, Cooke Town, Bengaluru',
  email: 'studio@saksham.example',
  representation: 'The studio sells directly. There is no gallery commission on anything listed here.',
  statement: 'I am painting how a place is remembered rather than how it looked. Memory of a place arrives as water, as light through a screen, as the same small mark made ten thousand times.',

  training: [
    { year: '2006-2010', what: 'Painting', where: 'Trained in Baroda; four years, mostly drawing' },
    { year: '2010-2011', what: 'Apprenticeship', where: 'Stone lithography, in the workshop of a printer in Vadodara' },
    { year: '2011-2014', what: 'Documentation', where: 'Measured drawings for the Stepwell and Screen Survey, Gujarat and Rajasthan' },
  ],

  materials: [
    'Lamp black and bone black, ground by hand in gum arabic',
    'Natural indigo, madder lake, raw and burnt sienna, nickel azo yellow',
    'Acrylic dispersion and rabbit-skin size on cotton duck, on stretchers built in the studio',
    '310gsm mould-made cotton rag, torn to size, never trimmed',
    'A cut bamboo reed, a ruling pen, and one 3mm flat brush that has been rebound twice',
  ],

  sections: [
    {
      id: 'river',
      label: 'The river',
      paragraphs: [
        'Saksham was born in Guwahati in 1987, four streets from the Brahmaputra, in a house that took water into its ground floor in three of his first ten years. The river is not a subject in the work and never has been. What the work keeps of it is the behaviour of silt: the way a thing carried in moving water is set down in bands, sorted by weight, and read afterwards as a record of how fast the water was going.',
        'This is the first of two ideas the paintings keep returning to. A place is not remembered as a view. It is remembered as a set of conditions - the height of the water, the colour of the light at four in the afternoon in August, the temperature of a stone floor - and those conditions are what the Drift and Strata canvases are built out of.',
      ],
    },
    {
      id: 'training',
      label: 'Training',
      paragraphs: [
        'He trained as a painter in Baroda between 2006 and 2010, drawing more than painting, and stayed a further year in a lithography workshop grinding stones and pulling other people’s editions. He has said that the year at the press taught him more about painting than the four before it, because a stone forgives nothing and a proof tells you the truth about a mark within ninety seconds.',
        'It also set the studio’s attitude to editions, which is unusually strict for a painter: everything numbered here is printed under his hand, the plate or file is retired at the end of the run, and the run is never extended. An edition that can be extended is not an edition, it is a stock level.',
      ],
    },
    {
      id: 'screen',
      label: 'The screen',
      paragraphs: [
        'Between 2011 and 2014 he worked as a draughtsman on a survey of water architecture across Gujarat and Rajasthan, producing measured drawings of stepwells, cisterns and pierced stone screens - hundreds of sheets of geometry recorded at 1:20 in hard pencil, in heat, against a deadline.',
        'The screens are where the Jali paintings come from. Not the ornament, which he has never painted, but the arithmetic underneath it: a module, repeated, until repetition becomes a surface. A jali is a wall you can see through and a threshold you cannot walk through, and the paintings are interested in exactly that contradiction. They are hung at eye height for the same reason - a screen is something you stand at, not under.',
      ],
    },
    {
      id: 'materials',
      label: 'Materials',
      paragraphs: [
        'Lamp black and bone black are ground by hand in gum arabic; the blues are natural indigo, which shifts warm as it ages and is accepted rather than corrected. Canvases are cotton duck, sized and stretched in the studio, because a bought stretcher decides the proportions of the painting before the painting has an opinion.',
        'Works on paper are made on 310gsm mould-made cotton rag, torn to size against a steel rule rather than cut, so the deckle on all four edges is the work’s own. Everything is made with a cut bamboo reed, a ruling pen and one 3mm flat brush that has been rebound twice.',
      ],
    },
    {
      id: 'mark',
      label: 'The mark',
      paragraphs: [
        'The ledger is literal. His grandfather recorded the morning rainfall in a school exercise book every day for forty-one years, in a hand that got smaller as the pages ran out, and did not stop when the gauge broke; he wrote the word ‘nil’ instead. Saksham has the book.',
        'The Tally works are not reproductions of it and contain no numbers. They are made the way it was made: one small mark, added to yesterday’s, at the same time each day, until the sheet is a record of duration rather than an image of anything. It is also why the small works are priced as seriously as the large ones. A 38cm sheet that took four months is not a study.',
      ],
    },
    {
      id: 'prices',
      label: 'On the prices',
      paragraphs: [
        'Every price on this site is stated on the label, in the catalogue and in the corridor caption, and none of them is behind a request. The studio’s position is that price-on-application protects the seller and nobody else: it filters out the people who would have bought, and it makes the people who do ask feel that the number will be adjusted to what they seem able to pay. It will not be. The list price is the price.',
        'Originals are priced by hand, per work, and vary by series rather than by size alone. Editions are priced from a published formula that rises as the edition sells, and the remaining count is printed next to it. Licences are priced from the delivered pixel dimensions on a published curve. Anyone can check the arithmetic; the formulas are in the colophon.',
      ],
    },
  ],

  exhibitions: [
    { year: 2025, title: 'Slow Water', venue: 'Vault Nine', city: 'Bengaluru', kind: 'solo' },
    { year: 2024, title: 'The Rain Ledger', venue: 'Museum of Water and Weather', city: 'Guwahati', kind: 'solo' },
    { year: 2024, title: 'Drawing at Length', venue: 'Rukmini House', city: 'Chennai', kind: 'group' },
    { year: 2023, title: 'Threshold Drawings', venue: 'Ferry Road Projects', city: 'Guwahati', kind: 'solo' },
    { year: 2023, title: 'Twelve Ways of Counting', venue: 'Salon Sept', city: 'Lisbon', kind: 'group' },
    { year: 2022, title: 'Screens', venue: 'Bhandar', city: 'Mumbai', kind: 'two-person' },
    { year: 2021, title: 'Monsoon Studies', venue: 'Ochre Line', city: 'Bengaluru', kind: 'solo' },
    { year: 2020, title: 'Paper Work', venue: 'Vault Nine', city: 'Bengaluru', kind: 'group' },
    { year: 2019, title: 'Silt', venue: 'Ochre Line', city: 'Bengaluru', kind: 'solo' },
    { year: 2018, title: 'The Long Room', venue: 'Rukmini House', city: 'Chennai', kind: 'group' },
    { year: 2017, title: 'New Drawing from the South', venue: 'Bhandar', city: 'Mumbai', kind: 'group' },
    { year: 2016, title: 'First Wall', venue: 'Ferry Road Projects', city: 'Guwahati', kind: 'solo' },
    { year: 2013, title: 'Field Notes: the Stepwell and Screen Survey', venue: 'Institute of Water Architecture', city: 'Ahmedabad', kind: 'group' },
  ],

  collections: [
    'Museum of Water and Weather, Guwahati',
    'The Aranya Collection, Bengaluru',
    'Kestrel Bank Art Collection, Singapore',
    'Rukmini House Study Collection, Chennai',
    'Institute of Water Architecture, Ahmedabad',
    'Private collections in Mumbai, Bengaluru, Colombo, Lisbon, Amsterdam and Chicago',
  ],

  press: [
    { year: 2025, publication: 'Fold Quarterly', title: 'Nothing happens quickly: Saksham’s slow water' },
    { year: 2024, publication: 'The Ochre Review', title: 'A ledger of rain, kept in paint' },
    { year: 2023, publication: 'Grain: A Journal of Drawing', title: 'Interview: on repetition, and on not stopping' },
    { year: 2022, publication: 'Broadsheet South', title: 'Screens, thresholds and the geometry of remembering' },
    { year: 2021, publication: 'Fold Quarterly', title: 'Fifteen painters under forty' },
  ],
};

/** Prefer the generated catalogue, field by field, and fall back per field. */
function artist() {
  const gen = catalogue.artist || {};
  const out = {};
  for (const key of Object.keys(FALLBACK)) {
    const v = gen[key];
    const empty = v == null
      || (Array.isArray(v) && v.length === 0)
      || (typeof v === 'string' && v.trim() === '');
    out[key] = empty ? FALLBACK[key] : v;
  }
  // `bio` is the flat paragraph list other views may use; the essay prefers the
  // sectioned form, and only falls back to the flat one if sections are absent.
  if (!out.sections?.length && Array.isArray(gen.bio) && gen.bio.length) {
    out.sections = gen.bio.map((p, i) => ({ id: `part-${i + 1}`, label: `Part ${i + 1}`, paragraphs: [p] }));
  }
  return out;
}

const ROMAN = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X', 'XI', 'XII'];

const KIND_LABEL = {
  solo: 'Solo',
  group: 'Group',
  'two-person': 'Two-person',
  survey: 'Survey',
};

/** One numbered section of the essay. */
function section(index, id, label, body) {
  return html`
    <section class="written-section" id="${id}" aria-labelledby="${id}-h">
      <h2 class="written-section__label" id="${id}-h">
        <span class="num" aria-hidden="true">${ROMAN[index] || String(index + 1)}</span>${label}
      </h2>
      <div class="written-section__body">${body}</div>
    </section>`;
}

export default {
  id: 'artist',
  pattern: '/saksham/',
  room: 'catalogue',
  title: () => 'Saksham',
  description: () =>
    'Saksham: born 1987 in Guwahati, works in Bengaluru. Silt, monsoon light, pierced screens, and the accumulation of small repeated marks. Training, materials, exhibitions and collections.',

  render() {
    const a = artist();

    /* The essay itself. */
    const essay = a.sections.map((s, i) => section(
      i,
      s.id,
      s.label,
      html`<div class="prose">${s.paragraphs.map((p) => html`<p>${p}</p>`)}</div>`
    ));

    /* The studio's facts, as a wall panel: term and value, nothing rhetorical. */
    const facts = section(a.sections.length, 'studio', 'The studio', html`
      <dl class="fact-table">
        <div><dt>Born</dt><dd>${a.born}</dd></div>
        <div><dt>Lives and works</dt><dd>${a.based}</dd></div>
        <div><dt>Studio</dt><dd>${a.studio}</dd></div>
        <div>
          <dt>Training</dt>
          <dd>${a.training.map((t) => html`<span class="note"><span class="num">${t.year}</span> &mdash; ${t.what}. ${t.where}</span>`)}</dd>
        </div>
        <div>
          <dt>Materials</dt>
          <dd>${a.materials.map((m, i) => html`<span class="${i === 0 ? '' : 'note'}">${m}</span>`)}</dd>
        </div>
        <div><dt>Representation</dt><dd>${a.representation}</dd></div>
        <div><dt>Enquiries</dt><dd><a href="mailto:${a.email}">${a.email}</a></dd></div>
      </dl>`);

    const exhibitions = section(a.sections.length + 1, 'exhibitions', 'Exhibitions', html`
      <p class="prose">Selected, since 2013. Solo exhibitions are marked; everything else was a group or two-person show.</p>
      <ul class="exhibitions">
        ${a.exhibitions.map((e) => html`
          <li>
            <span class="exhibitions__year">${e.year}</span>
            <span class="exhibitions__what">
              <cite>${e.title}</cite>
              <span class="exhibitions__where">${e.venue}, ${e.city}</span>
            </span>
            <span class="exhibitions__kind">${KIND_LABEL[e.kind] || e.kind}</span>
          </li>`)}
      </ul>`);

    const collections = section(a.sections.length + 2, 'collections', 'Collections', html`
      <p class="prose">Public and corporate collections holding work, and the shape of the private ones.</p>
      <ul class="plain-list">
        ${a.collections.map((c) => html`<li>${c}</li>`)}
      </ul>`);

    const press = section(a.sections.length + 3, 'press', 'Press', html`
      <p class="prose">Writing about the work. Nothing here is linked, because none of it is online in a form the studio controls; the studio will send a scan on request.</p>
      <ul class="exhibitions">
        ${a.press.map((p) => html`
          <li>
            <span class="exhibitions__year">${p.year}</span>
            <span class="exhibitions__what">
              <cite>${p.title}</cite>
              <span class="exhibitions__where">${p.publication}</span>
            </span>
            <span class="exhibitions__kind">Print</span>
          </li>`)}
      </ul>`);

    const toc = [
      ...a.sections.map((s) => ({ id: s.id, label: s.label })),
      { id: 'studio', label: 'The studio' },
      { id: 'exhibitions', label: 'Exhibitions' },
      { id: 'collections', label: 'Collections' },
      { id: 'press', label: 'Press' },
    ];

    return html`
      <article class="written">
        <header class="written__head">
          <span class="written__eyebrow label">The artist</span>
          <h1 class="title written__title">${a.name}</h1>
          <p class="written__standfirst">${a.statement}</p>

          <p class="written__meta label">
            <span>Born ${a.born}</span>
            <span>Lives and works in ${a.based}</span>
          </p>

          <nav class="written-toc" aria-label="Sections of this page">
            <ol>
              ${toc.map((t) => html`<li><a href="#${t.id}">${t.label}</a></li>`)}
            </ol>
          </nav>
        </header>

        ${essay}

        <blockquote class="pull">
          <p>A painting of a place is a lie about a place. What I can tell the truth about
            is how long I looked at it, and that is what the marks are counting.</p>
          <footer>Saksham, in <cite>Grain: A Journal of Drawing</cite>, 2023</footer>
        </blockquote>

        ${facts}
        ${exhibitions}
        ${collections}
        ${press}

        <section class="written-section" id="next" aria-labelledby="next-h">
          <h2 class="written-section__label" id="next-h">Next</h2>
          <div class="written-section__body">
            <nav class="offer-list" aria-label="Where to go next">
              <a href="/works/">
                <span class="offer-list__title">Walk the wall</span>
                <span class="offer-list__note">Every work at true scale, on one line. Prices in the caption.</span>
              </a>
              <a href="/catalogue/">
                <span class="offer-list__title">Price list</span>
                <span class="offer-list__note">The whole catalogue as a table: dimensions, edition, availability, price.</span>
              </a>
              <a href="/commissions/">
                <span class="offer-list__title">Commission a work</span>
                <span class="offer-list__note">What the studio takes on, how long it takes, and what it costs.</span>
              </a>
            </nav>

            <p class="written-note">
              <strong>A note on this catalogue.</strong> Saksham is a constructed artist and
              the history on this page is written rather than recorded; the works are
              generated images. The <a href="/colophon/">colophon</a> sets out exactly what
              is real here, what is simulated, and why the distinction is printed rather
              than hidden.
            </p>
          </div>
        </section>
      </article>`.value;
  },
};
