/**
 * /commissions/ — what a commission is, what it costs, and how it proceeds.
 *
 * THE PRICE IS AT REST.
 *
 * Every figure on this page is in the markup before a single line of this
 * module's JavaScript runs on the client, and none of it is behind a click, a
 * hover or a disclosure. The bands are not invented either: each row is a real
 * call to estimateCommission() with the specification printed beside it, at the
 * completeness of a bare enquiry, so the number a visitor reads here is the
 * same number the brief will show them for the same brief.
 *
 * That is why the table says "at 35% completeness" out loud. A range computed
 * from nothing is wide, the estimator says so, and hiding that would make the
 * brief's narrowing spread look like a sales tactic rather than arithmetic.
 *
 * The page ends with exactly one door: the void.
 */

import { html } from '../lib/store.js';
import {
  estimateCommission, formatMoney, convert, BASE_CURRENCY, CURRENCIES,
  COMMISSION_MEDIA, COMMISSION_COMPLEXITY, cmToInches,
} from '../lib/pricing.js';
import { loadDraft, completeness, briefDimensions } from '../commerce/brief.js';

/**
 * The published bands.
 *
 * Six specifications that between them cover what actually gets asked for: a
 * small study, a domestic above-the-sideboard piece, a statement wall, and the
 * largest thing that still travels as a crate rather than as freight.
 */
const BANDS = [
  { widthCm: 40, heightCm: 30, medium: 'ink', complexity: 'simple', note: 'A study. Often a pair or a set of three.' },
  { widthCm: 60, heightCm: 45, medium: 'acrylic', complexity: 'simple', note: 'The smallest canvas the studio takes.' },
  { widthCm: 90, heightCm: 70, medium: 'acrylic', complexity: 'moderate', note: 'Above a sideboard, a bed, a desk.' },
  { widthCm: 120, heightCm: 90, medium: 'oil', complexity: 'moderate', note: 'Reads across a room.' },
  { widthCm: 150, heightCm: 120, medium: 'oil', complexity: 'complex', note: 'A wall of its own. Ships crated.' },
  { widthCm: 180, heightCm: 140, medium: 'mixed', complexity: 'complex', note: 'The largest that still fits a domestic stair.' },
];

/**
 * The completeness a bare enquiry has: a size, a medium, and nothing else.
 * Named rather than inlined, because the page tells the reader this number and
 * the two must never drift apart.
 */
const ENQUIRY_COMPLETENESS = 0.35;

/**
 * Past commissions.
 *
 * The specifications are the record. The figures are not: rather than quote
 * what was paid — which was agreed privately and in a different year — each
 * case note is run back through the same estimator, so the reader can see what
 * a comparable brief would be estimated at today. Stated as such.
 */
const CASE_NOTES = [
  {
    title: 'A stairwell in Bengaluru',
    widthCm: 90, heightCm: 200, medium: 'acrylic', complexity: 'complex', revisions: 3, weeks: 11,
    body: [
      'The client sent one photograph taken from the bottom of the stairs, and the brief was a single sentence: the wall goes up and nothing on it should.',
      'The answer was a vertical field of silt tones that resolves differently at each landing — dense and almost black at the foot, opening to a bone white near the skylight. Three sketch rounds, because the first two both had a horizon in them and a horizon on a stair is a trip hazard for the eye.',
    ],
    outcome: 'Delivered stretched, unframed, hung in two hands by the client’s carpenter.',
  },
  {
    title: 'A pair for a consulting room',
    widthCm: 55, heightCm: 70, medium: 'ink', complexity: 'moderate', revisions: 2, weeks: 5,
    body: [
      'A psychiatrist asked for two works that a patient could look at for fifty minutes without finding anything in them. No faces, no landscapes, nothing that resolves into an object under a distracted gaze.',
      'Ink and wash on rag paper, two panels that mirror each other loosely at the fold. The constraint turned out to be the most useful brief the studio has had: everything that wanted to become a shape was removed until nothing did.',
    ],
    outcome: 'Framed in natural oak with museum glazing, delivered as a pair.',
  },
  {
    title: 'A gift, size unknown',
    widthCm: 70, heightCm: 70, medium: 'mixed', complexity: 'moderate', revisions: 2, weeks: 7,
    body: [
      'The buyer knew the recipient, the room and the light, and none of the measurements. The void was drawn from memory against a doorway, which put the work at roughly seventy centimetres square, and that turned out to be within four centimetres of the wall it now hangs on.',
      'Mixed media on panel, because a gift that will be moved between flats twice in five years should not be a stretched canvas.',
    ],
    outcome: 'Delivered flat-packed with a certificate in the recipient’s name.',
  },
];

const WILL = [
  'Abstract work in the register you can see across the rest of this site.',
  'A specific place, a specific light, a specific memory — translated, not depicted.',
  'A size that is genuinely difficult: a stairwell, a corridor, a chimney breast, a pair.',
  'A palette taken from something you own — a rug, a wall, a photograph of a wall.',
  'Work for a commercial or public space, with the licence written into the agreement.',
];

const WILL_NOT = [
  'Portraits, pets, or a likeness of anything at all.',
  'A copy of an existing work, mine or anyone else’s. A close relative of one, yes.',
  'Work in someone else’s style, including work "in the style of" a named artist.',
  'Anything to be delivered in under three weeks, whatever the surcharge.',
  'Speculative work. The deposit is what starts the piece; there is no sketch before it.',
];

const HOW = [
  { t: 'You draw the size', d: 'The brief opens on an empty frame against a wall. You drag it until it is the size your space needs. That gesture is the size requirement, and it drives the estimate immediately.' },
  { t: 'You fill in as much as you have', d: 'Eleven short steps, all of them skippable. The estimate is a range, and the range narrows as the brief firms up, because a specific brief can be quoted more tightly than a vague one.' },
  { t: 'You send it', d: 'This site has no server, so it cannot post the brief anywhere. It gives you the brief as an email, as a file, or as text on your clipboard, and you send it yourself. That is stated plainly again at the point of sending.' },
  { t: 'A conversation, then a quotation', d: 'Within a week: either a fixed price and a schedule, or a straight no with a reason. The estimate you saw is not a quotation and is not binding on either of us.' },
  { t: 'Deposit, sketch, work, photographs', d: 'Forty per cent starts it and reserves the studio time. You approve a composition before any paint is committed. You see final photographs before it is packed.' },
  { t: 'Delivery', d: 'Crated and insured. Framing, if you want it, is quoted on the finished outer size. Shipping is quoted when the work is finished, not estimated now.' },
];

/* -------------------------------------------------------------------------
   Rendering
   ---------------------------------------------------------------------- */

function bandRow(band, money) {
  const est = estimateCommission({
    widthInches: cmToInches(band.widthCm),
    heightInches: cmToInches(band.heightCm),
    medium: band.medium,
    complexity: band.complexity,
    revisions: 2,
    frame: 'none',
    briefCompleteness: ENQUIRY_COMPLETENESS,
  });
  const inW = Math.round(cmToInches(band.widthCm));
  const inH = Math.round(cmToInches(band.heightCm));
  return html`
    <tr>
      <th scope="row">
        <span class="num">${`${band.widthCm} × ${band.heightCm} cm`}</span>
        <span class="band__alt mono">${`${inW} × ${inH} in`}</span>
      </th>
      <td>
        ${COMMISSION_MEDIA[band.medium].name}
        <span class="band__alt">${COMMISSION_COMPLEXITY[band.complexity].name.toLowerCase()}</span>
      </td>
      <td class="num">${`${est.estimatedWeeks} weeks`}</td>
      <td class="band__range price">${`${money(est.lowMinor)} – ${money(est.highMinor)}`}</td>
      <td class="num band__deposit">${money(est.depositMinor)}</td>
      <td class="band__note">${band.note}</td>
    </tr>`;
}

function caseNote(note, money) {
  const est = estimateCommission({
    widthInches: cmToInches(note.widthCm),
    heightInches: cmToInches(note.heightCm),
    medium: note.medium,
    complexity: note.complexity,
    revisions: note.revisions,
    frame: 'none',
    briefCompleteness: 0.85,
  });
  return html`
    <article class="case">
      <h3 class="case__title title">${note.title}</h3>
      <dl class="case__spec">
        <div><dt class="label">Size</dt><dd class="num">${`${note.widthCm} × ${note.heightCm} cm`}</dd></div>
        <div><dt class="label">Medium</dt><dd>${COMMISSION_MEDIA[note.medium].name}</dd></div>
        <div><dt class="label">In the studio</dt><dd class="num">${`${note.weeks} weeks`}</dd></div>
        <div><dt class="label">Revision rounds</dt><dd class="num">${String(note.revisions)}</dd></div>
      </dl>
      <div class="case__body prose">
        ${note.body.map((p) => html`<p>${p}</p>`)}
        <p class="case__outcome">${note.outcome}</p>
      </div>
      <p class="case__estimate">
        <span class="label">The same brief, estimated today</span>
        <span class="price">${`${money(est.lowMinor)} – ${money(est.highMinor)}`}</span>
      </p>
    </article>`;
}

export default {
  id: 'commissions',
  pattern: '/commissions/',
  room: 'catalogue',
  title: () => 'Commissions',
  description: () => 'Commissioning a new work: what it costs, how long it takes, what the artist will and will not take on. Price bands stated in full.',

  render(ctx) {
    const currency = (ctx.store && ctx.store.get().currency) || BASE_CURRENCY;
    const money = (minor) => formatMoney(currency === BASE_CURRENCY ? minor : convert(minor, currency), currency);

    // A draft, if the visitor left one behind. Read at render so the door can
    // say "resume" without waiting for script.
    let draft = null;
    try { draft = loadDraft(); } catch { draft = null; }
    const draftPercent = draft ? completeness(draft).percent : 0;

    const milestones = estimateCommission({
      widthInches: 36, heightInches: 28, medium: 'acrylic', complexity: 'moderate',
      briefCompleteness: ENQUIRY_COMPLETENESS,
    }).milestones;

    const converted = currency !== BASE_CURRENCY;

    // The two ends of the published ladder, so the page can state its range
    // before the table without either figure being typed by hand.
    const bandEstimate = (b) => estimateCommission({
      widthInches: cmToInches(b.widthCm),
      heightInches: cmToInches(b.heightCm),
      medium: b.medium,
      complexity: b.complexity,
      revisions: 2,
      frame: 'none',
      briefCompleteness: ENQUIRY_COMPLETENESS,
    });
    const smallest = bandEstimate(BANDS[0]);
    const largest = bandEstimate(BANDS[BANDS.length - 1]);

    return html`
      <article class="commissions">

        <header class="commissions__head">
          <p class="label">Commissions</p>
          <h1 class="title commissions__title">A work that does not exist yet</h1>
          <p class="prose commissions__lede">
            A commission is the studio spending two to fifteen weeks on one wall — yours. The price
            follows the area, the medium and how involved the thing is, in that order, and the whole
            ladder is printed below rather than quoted on request.
          </p>
          <p class="commissions__from">
            <span class="label">From</span>
            <span class="price">${money(smallest.lowMinor)}</span>
            <span class="label">for a 40 × 30 cm study, to</span>
            <span class="price">${money(largest.highMinor)}</span>
            <span class="label">for 1.8 metres of canvas</span>
          </p>
        </header>

        <section class="commissions__bands" aria-labelledby="bands-heading">
          <h2 id="bands-heading" class="commissions__h2">What it costs</h2>
          <p class="prose commissions__note">
            These are live figures from the same estimator the brief uses, at the ${'35%'} completeness of a
            bare enquiry — a size and a medium and nothing else. The range is wide because the brief is
            empty. Fill one in and it narrows; that is arithmetic, not a discount.
          </p>
          <div class="scroll-x">
            <table class="bands">
              <caption class="visually-hidden">
                Commission price bands by size and medium, showing the estimated range, the deposit and the studio time.
              </caption>
              <thead>
                <tr>
                  <th scope="col">Size</th>
                  <th scope="col">Medium</th>
                  <th scope="col">Studio time</th>
                  <th scope="col">Estimate</th>
                  <th scope="col">Deposit</th>
                  <th scope="col">Typically</th>
                </tr>
              </thead>
              <tbody>
                ${BANDS.map((b) => bandRow(b, money))}
              </tbody>
            </table>
          </div>
          <p class="commissions__fineprint">
            Unframed, before delivery. Framing is quoted on the finished outer size; shipping is quoted
            when the work is finished. ${converted
    ? html`Shown in ${CURRENCIES[currency].code} at an indicative rate — the studio invoices in ${BASE_CURRENCY}.`
    : html`Stated in ${BASE_CURRENCY}.`}
          </p>
        </section>

        <section class="commissions__how" aria-labelledby="how-heading">
          <h2 id="how-heading" class="commissions__h2">How it goes</h2>
          <ol class="how">
            ${HOW.map((s, i) => html`
              <li class="how__step">
                <span class="how__n mono">${String(i + 1).padStart(2, '0')}</span>
                <h3 class="how__t">${s.t}</h3>
                <p class="how__d prose">${s.d}</p>
              </li>`)}
          </ol>
        </section>

        <section class="commissions__money" aria-labelledby="money-heading">
          <h2 id="money-heading" class="commissions__h2">When you pay</h2>
          <ol class="milestones">
            ${milestones.map((m) => html`
              <li class="milestone">
                <span class="milestone__pc price num">${`${m.percent}%`}</span>
                <span class="milestone__at label">${m.at}</span>
                <span class="milestone__note prose">${m.note}</span>
              </li>`)}
          </ol>
          <p class="prose commissions__note">
            The deposit is non-refundable because it buys studio weeks that cannot be resold. Everything
            after it is refundable up to the point the work is packed. If the sketch is wrong twice and
            the third is also wrong, the commission ends there and the balance is returned.
          </p>
        </section>

        <section class="commissions__terms" aria-labelledby="terms-heading">
          <h2 id="terms-heading" class="commissions__h2">What is taken on</h2>
          <div class="terms">
            <div class="terms__col">
              <h3 class="label terms__label">Yes</h3>
              <ul class="terms__list">${WILL.map((t) => html`<li>${t}</li>`)}</ul>
            </div>
            <div class="terms__col terms__col--no">
              <h3 class="label terms__label">No</h3>
              <ul class="terms__list">${WILL_NOT.map((t) => html`<li>${t}</li>`)}</ul>
            </div>
          </div>
        </section>

        <section class="commissions__cases" aria-labelledby="cases-heading">
          <h2 id="cases-heading" class="commissions__h2">Three that were made</h2>
          <p class="prose commissions__note">
            What was actually paid for these is between the studio and the people who paid it. What is
            shown instead is what the same specification would be estimated at today, by the estimator
            on this page — so the case notes can be read against the bands above without either being
            a fiction.
          </p>
          <div class="cases">
            ${CASE_NOTES.map((n) => caseNote(n, money))}
          </div>
        </section>

        <section class="commissions__door" aria-labelledby="door-heading">
          <h2 id="door-heading" class="visually-hidden">Start a brief</h2>
          ${draft && draftPercent > 0
    ? html`
            <a class="door" href="/commissions/brief/">
              <span class="door__label label">Resume your brief</span>
              <span class="door__title title">${briefDimensions(draft)}</span>
              <span class="door__sub">${`${draftPercent}% filled in, saved in this browser.`}</span>
            </a>`
    : html`
            <a class="door" href="/commissions/brief/">
              <span class="door__label label">Begin</span>
              <span class="door__title title">Draw the void</span>
              <span class="door__sub">An empty frame on a bare wall. Drag it to the size your wall needs.</span>
            </a>`}
          <p class="commissions__fineprint">
            The brief saves itself in this browser as you go, and sends nothing anywhere. Reference
            images stay on your device.
          </p>
        </section>

      </article>`.value;
  },
};
