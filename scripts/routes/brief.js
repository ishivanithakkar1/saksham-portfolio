/**
 * /commissions/brief/ — the builder.
 *
 * Eleven steps, the first of which is a wall rather than a form field.
 *
 * ---------------------------------------------------------------------------
 * FOUR DECISIONS THAT SHAPE THIS FILE
 * ---------------------------------------------------------------------------
 *
 * 1. THE ESTIMATE IS AT REST. render() computes it from the saved draft and
 *    writes it into the markup. It is never behind a click, and it never counts
 *    up: when it changes, the block cross-fades over --d-ui (scaled by
 *    --stillness, which is 0.4 in this room) and the new figure is simply
 *    there.
 *
 * 2. THE FORM EXISTS BEFORE THE SCRIPT DOES. Every step except SIZE renders as
 *    real, working HTML controls — radios in fieldsets, textareas, native date
 *    and range inputs — and mount() enhances them by delegation. SIZE is the
 *    exception: dragging a rectangle cannot be done in markup, so it renders as
 *    a stated size and a plain explanation, and the void replaces it.
 *
 * 3. NOTHING IS SENT. There is no server. The three ways out — a mailto:, a
 *    downloadable JSON file, the clipboard — are all the buyer sending it
 *    themselves, and the page says so at the point of sending rather than in a
 *    footnote.
 *
 * 4. REFERENCE IMAGES NEVER LEAVE THE DEVICE, AND ARE NEVER STORED. Previews
 *    are object URLs, revoked on removal and on unmount. Only the file's name,
 *    size and pixel dimensions go into the draft; the bytes are held in memory
 *    for this visit only. Base64 in localStorage would exhaust the quota and
 *    take the whole brief down with it.
 */

import { html, raw } from '../lib/store.js';
import { el, $, $$, on, bag, announce, debounce } from '../core/dom.js';
import {
  COMMISSION_MEDIA, COMMISSION_COMPLEXITY, FRAME_OPTIONS, SHIPPING_ZONES,
  formatMoney, convert, BASE_CURRENCY, CURRENCIES,
} from '../lib/pricing.js';
import { validators, validateForm, createCommission } from '../lib/orders.js';
import { formatDimensions, sizeComparison } from '../lib/scale.js';
import { createVoidFrame } from '../ui/void-frame.js';
import {
  STEPS, stepIndex, stepById, MOODS, PLACEMENTS, BUDGET_LADDER, REVISION_CHOICES,
  STUDIO_EMAIL,
  createBrief, normaliseBrief, touch, loadDraft, saveDraft, clearDraft,
  completeness, fieldAnswered, estimateForBrief, budgetVerdict, weeksUntil,
  paletteChoices, serialiseBrief, briefToText, briefToMailto,
  customerFromBrief, briefDimensions, describeBrief, formatBytes,
  mediumName, complexityName,
} from '../commerce/brief.js';

/* -------------------------------------------------------------------------
   Reference images
   ---------------------------------------------------------------------- */

const MAX_REFS = 6;
const MAX_REF_BYTES = 8 * 1024 * 1024;
const MAX_TOTAL_BYTES = 32 * 1024 * 1024;
const ACCEPTED = ['image/jpeg', 'image/png', 'image/webp', 'image/avif', 'image/gif'];

/**
 * Read the EXIF orientation tag out of a JPEG.
 *
 * Only the first 128KB is read, because APP1 is always near the front and
 * pulling a 20MB phone photograph into memory to find one 16-bit value would be
 * absurd. Returns 1 (normal) for anything that is not a JPEG or has no tag.
 *
 * This is not used to rotate the preview — createImageBitmap does that
 * correctly and without the double-rotation trap that catches every hand-rolled
 * canvas implementation on browsers that already auto-orient. It is read so the
 * brief can TELL the artist the photograph was taken sideways, which is
 * information they would otherwise have to work out for themselves.
 */
async function readExifOrientation(file) {
  try {
    const head = await file.slice(0, 128 * 1024).arrayBuffer();
    const view = new DataView(head);
    if (view.byteLength < 4 || view.getUint16(0, false) !== 0xFFD8) return 1;

    let offset = 2;
    while (offset + 4 < view.byteLength) {
      if (view.getUint8(offset) !== 0xFF) return 1;
      const marker = view.getUint8(offset + 1);
      const size = view.getUint16(offset + 2, false);
      if (marker === 0xE1) {
        const app1 = offset + 4;
        if (view.getUint32(app1, false) !== 0x45786966) return 1;   // "Exif"
        const tiff = app1 + 6;
        const little = view.getUint16(tiff, false) === 0x4949;
        const ifd0 = tiff + view.getUint32(tiff + 4, little);
        const entries = view.getUint16(ifd0, little);
        for (let i = 0; i < entries; i++) {
          const entry = ifd0 + 2 + i * 12;
          if (view.getUint16(entry, little) === 0x0112) {
            const value = view.getUint16(entry + 8, little);
            return value >= 1 && value <= 8 ? value : 1;
          }
        }
        return 1;
      }
      if (marker === 0xDA) return 1;   // start of scan; no EXIF before the image
      offset += 2 + size;
    }
  } catch { /* not a JPEG, truncated, or unreadable — normal orientation */ }
  return 1;
}

const ORIENTATION_NOTES = {
  1: null,
  2: 'mirrored',
  3: 'rotated 180° in the camera; shown upright',
  4: 'mirrored and flipped',
  5: 'mirrored and rotated',
  6: 'rotated 90° in the camera; shown upright',
  7: 'mirrored and rotated',
  8: 'rotated 270° in the camera; shown upright',
};

/**
 * Resolve a promise, or give up on it.
 *
 * Image decoding is the one thing on this page that can stall indefinitely
 * rather than fail: an engine without a working image pipeline (a headless
 * browser, a hardened container, a broken codec) leaves createImageBitmap
 * pending forever. Without a deadline, `addFiles` would await it for the rest of
 * the session and the buyer's photograph would simply never appear, with no
 * error to explain it. Four seconds is far longer than a real decode and far
 * shorter than a visitor's patience.
 */
function withDeadline(promise, ms) {
  return Promise.race([
    promise.catch(() => null),
    new Promise((resolve) => setTimeout(() => resolve(null), ms)),
  ]);
}

const DECODE_DEADLINE_MS = 4000;

/** Natural pixel size of an image, from the browser's ordinary image pipeline. */
function measureImage(url) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve({ width: img.naturalWidth, height: img.naturalHeight });
    img.onerror = () => reject(new Error('could not decode'));
    img.src = url;
  });
}

/**
 * Build a preview URL with the EXIF rotation already applied.
 *
 * createImageBitmap with imageOrientation:'from-image' is the one path that is
 * correct on every engine: it applies the tag once, where a canvas fed from an
 * <img> would double-rotate on browsers that already honour it. It also lets
 * the preview be resampled down to a thumbnail, so a 20MB photograph is not
 * held in the page at full size.
 *
 * Where it is unavailable, refuses, or stalls, the raw object URL is used and
 * the browser's own image-orientation handling takes over - which is correct on
 * everything current. Either way the caller gets a usable preview.
 */
async function makePreview(file) {
  const objectUrl = URL.createObjectURL(file);
  const result = { url: objectUrl, width: null, height: null, thumbnailed: false };

  const bitmap = typeof createImageBitmap === 'function'
    ? await withDeadline(createImageBitmap(file, { imageOrientation: 'from-image' }), DECODE_DEADLINE_MS)
    : null;

  if (!bitmap) {
    const dims = await withDeadline(measureImage(objectUrl), DECODE_DEADLINE_MS);
    if (dims) { result.width = dims.width; result.height = dims.height; }
    return result;
  }

  result.width = bitmap.width;
  result.height = bitmap.height;

  try {
    const scale = Math.min(1, 480 / Math.max(bitmap.width, bitmap.height));
    const w = Math.max(1, Math.round(bitmap.width * scale));
    const h = Math.max(1, Math.round(bitmap.height * scale));

    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    canvas.getContext('2d').drawImage(bitmap, 0, 0, w, h);

    const blob = await withDeadline(new Promise((resolve, reject) => {
      canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('no blob'))), 'image/jpeg', 0.82);
    }), DECODE_DEADLINE_MS);

    if (blob) {
      URL.revokeObjectURL(objectUrl);
      result.url = URL.createObjectURL(blob);
      result.thumbnailed = true;
    }
  } catch {
    // Keep the full-size object URL; it is a correct preview, just a heavier one.
  } finally {
    if (typeof bitmap.close === 'function') bitmap.close();
  }

  return result;
}

/* -------------------------------------------------------------------------
   Small markup helpers
   ---------------------------------------------------------------------- */

const errorId = (name) => `err-${name}`;

function field({ id, label, control, hint = null, error = null, className = '' }) {
  return html`
    <div class="field ${className}"${error ? raw(' data-invalid="true"') : raw('')}>
      <label class="field__label label" for="${id}">${label}</label>
      ${hint ? html`<p class="field__hint" id="${`hint-${id}`}">${hint}</p>` : raw('')}
      ${control}
      ${error ? html`<p class="field__error" id="${errorId(id)}">${error}</p>` : raw('')}
    </div>`;
}

function radios({ name, legend, hint, options, value, className = '' }) {
  return html`
    <fieldset class="radios ${className}">
      <legend class="label radios__legend">${legend}</legend>
      ${hint ? html`<p class="radios__hint">${hint}</p>` : raw('')}
      <div class="radios__list">
        ${options.map((o) => html`
          <div class="radios__item">
            <input type="radio" class="radios__input" id="${`${name}-${o.value}`}" name="${name}"
                   value="${o.value}" data-bind="${name}"${o.value === value ? raw(' checked') : raw('')}>
            <label class="radios__label" for="${`${name}-${o.value}`}">
              <span class="radios__title">${o.label}</span>
              ${o.meta ? html`<span class="radios__meta price">${o.meta}</span>` : raw('')}
              ${o.blurb ? html`<span class="radios__blurb">${o.blurb}</span>` : raw('')}
              ${o.swatches ? html`<span class="swatches" aria-hidden="true">${o.swatches.map((c) => html`<span class="swatch" style="${`background:${cssColour(c)}`}"></span>`)}</span>` : raw('')}
            </label>
          </div>`)}
      </div>
    </fieldset>`;
}

/**
 * Palette swatches are the one place a colour value legitimately reaches the
 * page from outside tokens.css: they are DATA — the pigment actually extracted
 * from the artist's own work — not a design decision. Anything that is not a
 * plain hex triplet is refused and falls back to a token, so a corrupt
 * catalogue entry cannot inject a style.
 */
function cssColour(hex) {
  return /^#[0-9a-f]{3}([0-9a-f]{3})?$/i.test(String(hex)) ? String(hex) : 'var(--rule)';
}

/* -------------------------------------------------------------------------
   The rail
   ---------------------------------------------------------------------- */

function railMarkup(brief, est, money, currency) {
  const c = completeness(brief);
  const verdict = budgetVerdict(brief, est);
  const missing = c.missing.slice(0, 4);

  return html`
    <div class="rail__inner">
      <p class="label rail__label">Estimate</p>

      ${est ? html`
        <p class="rail__range price" data-estimate-range>
          ${money(est.lowMinor)}<span class="rail__dash" aria-hidden="true"> – </span>${money(est.highMinor)}
        </p>
        <p class="rail__basis">
          for ${briefDimensions(brief)}, ${mediumName(brief.medium).toLowerCase()},
          ${complexityName(brief.complexity).toLowerCase()}.
        </p>

        <dl class="rail__facts">
          <div><dt class="label">Deposit, 40%</dt><dd class="num">${money(est.depositMinor)}</dd></div>
          <div><dt class="label">Studio time</dt><dd class="num">${`about ${est.estimatedWeeks} weeks`}</dd></div>
          <div><dt class="label">Spread</dt><dd class="num">${`± ${Math.round(est.spread * 100)}%`}</dd></div>
        </dl>

        ${est.rushNote ? html`<p class="rail__rush">${est.rushNote}</p>` : raw('')}
        ${verdict ? html`<p class="rail__verdict" data-fit="${verdict.fit}">${verdict.note}</p>` : raw('')}
      ` : html`
        <p class="rail__range price">Not yet</p>
        <p class="rail__basis">The size is outside what the estimator covers. Say so in the notes and it will be quoted by hand.</p>
      `}

      <div class="rail__progress">
        <label class="label" for="brief-completeness">Brief completeness</label>
        <progress id="brief-completeness" class="rail__meter" max="100" value="${String(c.percent)}"></progress>
        <span class="rail__percent num">${`${c.percent}%`}</span>
      </div>

      ${missing.length ? html`
        <div class="rail__missing">
          <p class="rail__missing-lead">The range narrows as these are answered:</p>
          <ul class="rail__missing-list">
            ${missing.map((m) => html`<li><a href="${`?step=${m.step}`}" data-goto="${m.step}">${m.label}</a></li>`)}
          </ul>
        </div>` : html`<p class="rail__missing-lead">Every question is answered. This is as tight as an estimate gets before a conversation.</p>`}

      <p class="rail__disclaimer">
        An estimate, computed in your browser, not a quotation. It is not binding on you or on the
        studio. ${currency !== BASE_CURRENCY
    ? html`Converted to ${CURRENCIES[currency].code} at an indicative rate; the studio invoices in ${BASE_CURRENCY}.`
    : raw('')}
      </p>

      <div class="rail__keep">
        <button type="button" class="btn btn--quiet" data-action="download">Save a copy as JSON</button>
        <button type="button" class="btn btn--quiet" data-action="copy">Copy the brief as text</button>
      </div>
    </div>`;
}

/* -------------------------------------------------------------------------
   Step bodies
   ---------------------------------------------------------------------- */

function stepBody(brief, est, money, errors = {}) {
  switch (brief.step) {
    case 'size': return sizeStep(brief);
    case 'medium': return mediumStep(brief, money);
    case 'subject': return subjectStep(brief);
    case 'palette': return paletteStep(brief);
    case 'references': return referencesStep(brief);
    case 'timeline': return timelineStep(brief, est);
    case 'budget': return budgetStep(brief, money);
    case 'revisions': return revisionsStep(brief, money);
    case 'framing': return framingStep(brief, money);
    case 'shipping': return shippingStep(brief);
    case 'contact': return contactStep(brief, errors);
    default: return sizeStep(brief);
  }
}

function sizeStep(brief) {
  const { widthCm, heightCm } = brief.size;
  return html`
    <p class="step__lede prose">
      This is the only question that has to be answered by hand rather than in words. Drag the frame
      until it is the size your wall needs. The doorway is 203 cm, the figure is 170 cm, and the
      frame is centred 152 cm above the floor — the height every work on this site is hung at.
    </p>

    <div class="void-mount" data-void-mount>
      <div class="void-fallback">
        <p class="void-fallback__size price">${formatDimensions(widthCm, heightCm, brief.size.unit)}</p>
        <p class="void-fallback__alt mono">${formatDimensions(widthCm, heightCm, brief.size.unit === 'cm' ? 'in' : 'cm')}</p>
        <p class="void-fallback__note prose">
          ${`The size currently recorded — ${sizeComparison(heightCm)}. Dragging the frame needs
          JavaScript; without it, write the size you want in the notes on the last step and it will be
          read by a person.`}
        </p>
      </div>
    </div>`;
}

function mediumStep(brief, money) {
  const mediumOptions = Object.values(COMMISSION_MEDIA).map((m) => {
    const trial = estimateForBrief({ ...brief, medium: m.id });
    return {
      value: m.id,
      label: m.name,
      meta: trial ? `${money(trial.lowMinor)} – ${money(trial.highMinor)}` : '',
      blurb: `About ${m.baseWeeks} weeks at simple complexity.`,
    };
  });

  const complexityOptions = Object.values(COMMISSION_COMPLEXITY).map((c) => {
    const trial = estimateForBrief({ ...brief, complexity: c.id });
    return {
      value: c.id,
      label: c.name,
      meta: trial ? `${money(trial.lowMinor)} – ${money(trial.highMinor)}` : '',
      blurb: c.blurb,
    };
  });

  return html`
    <p class="step__lede prose">
      Every figure below is this brief, at this size, with only the one thing changed. Nothing is
      hidden behind a selection.
    </p>
    ${radios({ name: 'medium', legend: 'Medium', options: mediumOptions, value: brief.medium, className: 'radios--cards' })}
    ${radios({
    name: 'complexity',
    legend: 'How involved',
    hint: 'How much is going on inside the work. It is the second largest lever on the price after size.',
    options: complexityOptions,
    value: brief.complexity,
    className: 'radios--cards',
  })}`;
}

function subjectStep(brief) {
  return html`
    <p class="step__lede prose">
      Not a description of a picture. What the work is about, where it comes from, what it should do
      to a room. Two sentences is plenty; the useful ones are usually specific and slightly odd.
    </p>

    ${field({
    id: 'subject',
    label: 'What it is about',
    hint: 'For example: the light in a stairwell at four in the afternoon in August. Or: the colour of the river after the first rain.',
    control: html`<textarea class="input input--area" id="subject" name="subject" rows="6"
        data-bind="subject" maxlength="2000"
        aria-describedby="hint-subject">${brief.subject}</textarea>`,
  })}

    <fieldset class="radios radios--chips">
      <legend class="label radios__legend">Mood</legend>
      <p class="radios__hint">Any number. They are read as a set, not as a checklist.</p>
      <div class="radios__list">
        ${MOODS.map((m) => html`
          <div class="radios__item">
            <input type="checkbox" class="radios__input" id="${`mood-${m.id}`}" data-mood="${m.id}"
                   ${brief.moods.includes(m.id) ? raw('checked') : raw('')}>
            <label class="radios__label" for="${`mood-${m.id}`}"><span class="radios__title">${m.label}</span></label>
          </div>`)}
      </div>
    </fieldset>

    ${radios({
    name: 'placement',
    legend: 'Where it will hang',
    hint: 'It changes the palette and the finish. It does not change the price.',
    options: PLACEMENTS.map((p) => ({ value: p.id, label: p.label })),
    value: brief.placement,
    className: 'radios--chips',
  })}`;
}

function paletteStep(brief) {
  const choices = paletteChoices();
  return html`
    <p class="step__lede prose">
      These are the palettes already in the work — extracted from the paintings themselves rather
      than chosen from a wheel. Pick the one nearest to what the room wants, or say it in words.
    </p>

    ${radios({
    name: 'palette',
    legend: 'Palette',
    options: [
      { value: '', label: 'No preference', blurb: 'The palette follows the subject.' },
      ...choices.map((p) => ({ value: p.id, label: p.label, blurb: p.note, swatches: p.colors })),
    ],
    value: brief.palette.choiceId,
    className: 'radios--palettes',
  })}

    ${field({
    id: 'paletteNotes',
    label: 'Or in words',
    hint: 'A rug, a wall, a photograph of a wall. Anything you can point at is more useful than a colour name.',
    control: html`<textarea class="input input--area" id="paletteNotes" rows="3" maxlength="600"
        data-bind="paletteNotes" aria-describedby="hint-paletteNotes">${brief.palette.notes}</textarea>`,
  })}`;
}

function referencesStep(brief) {
  const total = brief.references.reduce((s, r) => s + r.bytes, 0);
  return html`
    <p class="step__lede prose">
      Photographs of the wall, the room, the light, the rug. Not paintings to copy.
    </p>

    <div class="notice notice--plain">
      <p><strong>These images never leave this device.</strong> There is no server to upload them to.
      They are read in the browser to make the previews below, and the brief records only their names
      and sizes so the artist knows what to expect. When you send the brief, attach the files to the
      email yourself.</p>
    </div>

    ${field({
    id: 'refs',
    label: 'Add images',
    hint: `Up to ${MAX_REFS} images, ${formatBytes(MAX_REF_BYTES)} each. JPEG, PNG, WebP, AVIF or GIF.`,
    control: html`<input type="file" class="input input--file" id="refs" accept="${ACCEPTED.join(',')}"
        multiple data-refs-input aria-describedby="hint-refs">`,
  })}

    <ul class="refs" data-refs-list>
      ${brief.references.map((r) => html`
        <li class="ref" data-ref="${r.id}">
          <div class="ref__thumb" data-ref-thumb aria-hidden="true"></div>
          <div class="ref__meta">
            <p class="ref__name">${r.name}</p>
            <p class="ref__facts mono">${`${formatBytes(r.bytes)}${r.width ? ` · ${r.width}×${r.height}px` : ''}`}</p>
            ${ORIENTATION_NOTES[r.orientation] ? html`<p class="ref__exif">${ORIENTATION_NOTES[r.orientation]}</p>` : raw('')}
            <label class="visually-hidden" for="${`refnote-${r.id}`}">${`A note about ${r.name}`}</label>
            <input class="input input--slim" id="${`refnote-${r.id}`}" type="text" maxlength="200"
                   placeholder="What should be noticed in this?" value="${r.note}" data-ref-note="${r.id}">
          </div>
          <button type="button" class="btn btn--quiet ref__remove" data-ref-remove="${r.id}">
            Remove<span class="visually-hidden">${` ${r.name}`}</span>
          </button>
        </li>`)}
    </ul>

    <p class="refs__total mono" data-refs-total>
      ${brief.references.length
    ? `${brief.references.length} of ${MAX_REFS} · ${formatBytes(total)} held in memory for this visit`
    : 'Nothing attached.'}
    </p>`;
}

function timelineStep(brief, est) {
  const today = new Date();
  const min = new Date(today.getTime() + 7 * 24 * 3600 * 1000).toISOString().slice(0, 10);
  const weeks = brief.timeline.neededBy ? weeksUntil(brief.timeline.neededBy) : null;

  return html`
    <p class="step__lede prose">
      The studio time below is what the work actually needs at this size and medium. Asking for it
      sooner displaces other commissions, and the surcharge for that is stated, not negotiated
      afterwards.
    </p>

    <div class="check">
      <input type="checkbox" class="check__input" id="flexible" data-bind="flexible"
             ${brief.timeline.flexible ? raw('checked') : raw('')}>
      <label class="check__label" for="flexible">No fixed date. Whenever the work is right.</label>
    </div>

    ${field({
    id: 'neededBy',
    label: 'Needed by',
    hint: 'On the wall, not out of the studio. Add a fortnight for delivery.',
    control: html`<input type="date" class="input input--date" id="neededBy" min="${min}"
        value="${brief.timeline.neededBy}" data-bind="neededBy" aria-describedby="hint-neededBy"
        ${brief.timeline.flexible ? raw('disabled') : raw('')}>`,
  })}

    <dl class="facts">
      <div><dt class="label">The work needs</dt><dd class="num">${est ? `about ${est.estimatedWeeks} weeks` : 'a conversation'}</dd></div>
      <div><dt class="label">You have allowed</dt><dd class="num">${weeks == null || brief.timeline.flexible ? 'no limit' : `${weeks} weeks`}</dd></div>
    </dl>

    ${est && est.rushNote ? html`<p class="notice notice--warn">${est.rushNote}</p>` : raw('')}`;
}

function budgetStep(brief, money) {
  const index = brief.budget.ceilingMinor == null
    ? BUDGET_LADDER.length - 1
    : Math.max(0, BUDGET_LADDER.findIndex((v) => v === brief.budget.ceilingMinor));

  return html`
    <p class="step__lede prose">
      Stating a ceiling is not a negotiating position; it is the fastest way to find out whether the
      size you have drawn and the money you have are the same commission. If they are not, the size
      is the lever, and the rail will say by how much.
    </p>

    ${field({
    id: 'budget',
    label: 'Ceiling',
    hint: 'Slide to the most you would spend, including framing and delivery. The last stop is "no fixed ceiling".',
    control: html`
        <input type="range" class="input input--range" id="budget" min="0" max="${String(BUDGET_LADDER.length - 1)}"
               step="1" value="${String(index < 0 ? BUDGET_LADDER.length - 1 : index)}" data-bind="budget"
               aria-describedby="hint-budget"
               aria-valuetext="${BUDGET_LADDER[index] == null ? 'No fixed ceiling' : money(BUDGET_LADDER[index])}">
        <output class="budget__value price" for="budget" data-budget-out>
          ${BUDGET_LADDER[index] == null ? 'No fixed ceiling' : money(BUDGET_LADDER[index])}
        </output>`,
  })}`;
}

function revisionsStep(brief, money) {
  const options = REVISION_CHOICES.map((n) => {
    const trial = estimateForBrief({ ...brief, revisions: n });
    return {
      value: String(n),
      label: n === 2 ? '2 rounds' : `${n} rounds`,
      meta: trial ? `${money(trial.lowMinor)} – ${money(trial.highMinor)}` : '',
      blurb: n === 2
        ? 'Included. A composition sketch, and one round of changes on the work itself.'
        : `${n - 2} extra round${n - 2 === 1 ? '' : 's'} beyond the two included, at 8% each.`,
    };
  });

  return html`
    <p class="step__lede prose">
      Two rounds are included and are almost always enough. More rounds are not a better painting;
      they are a longer one. Every figure below is this brief with only the round count changed.
    </p>
    ${radios({ name: 'revisions', legend: 'Revision rounds', options, value: String(brief.revisions), className: 'radios--cards' })}`;
}

function framingStep(brief, money) {
  const base = estimateForBrief({ ...brief, frame: 'none' });
  const options = Object.values(FRAME_OPTIONS).map((f) => {
    const trial = estimateForBrief({ ...brief, frame: f.id });
    const delta = trial && base ? trial.midMinor - base.midMinor : 0;
    return {
      value: f.id,
      label: f.name,
      meta: f.id === 'none' ? 'no charge' : `+ ${money(Math.max(0, delta))}`,
      blurb: f.blurb,
    };
  });

  return html`
    <p class="step__lede prose">
      Framing is quoted on the finished outer size, so the figures move with the void. A canvas is
      often better unframed; paper is almost always better framed and glazed.
    </p>
    ${radios({ name: 'frame', legend: 'Framing', options, value: brief.frame, className: 'radios--cards' })}`;
}

function shippingStep(brief) {
  const zone = SHIPPING_ZONES[brief.shipping.zone];
  return html`
    <p class="step__lede prose">
      Delivery is quoted when the work is finished, not now: a crate for a stretched canvas is priced
      on the crate, and the crate does not exist yet. This is only so the studio knows how far it is
      going and what the paperwork will be.
    </p>

    ${radios({
    name: 'zone',
    legend: 'Where it is going',
    options: Object.values(SHIPPING_ZONES).map((z) => ({ value: z.id, label: z.name, blurb: `Typically ${z.days} once shipped.` })),
    value: brief.shipping.zone,
    className: 'radios--chips',
  })}

    ${field({
    id: 'city',
    label: 'Town or city',
    control: html`<input type="text" class="input" id="city" value="${brief.shipping.city}" data-bind="city"
        autocomplete="address-level2" maxlength="80">`,
  })}

    ${field({
    id: 'country',
    label: 'Country code',
    hint: 'Two letters — IN, US, GB, CA. It decides the customs paperwork and the postcode format later.',
    control: html`<input type="text" class="input input--short" id="country" value="${brief.shipping.country}"
        data-bind="country" autocomplete="country" maxlength="2" size="2" aria-describedby="hint-country">`,
  })}

    <p class="facts__note">${`Current zone: ${zone ? zone.name : '—'}. ${zone ? zone.days : ''}`}</p>`;
}

function contactStep(brief, errors) {
  const err = (name) => errors[name] || null;
  return html`
    <p class="step__lede prose">
      One name and one address that reaches you. The studio replies within a week, either with a
      quotation and a schedule or with a straight no.
    </p>

    ${field({
    id: 'name',
    label: 'Name',
    error: err('name'),
    control: html`<input type="text" class="input" id="name" value="${brief.contact.name}" data-bind="name"
        autocomplete="name" maxlength="100" ${err('name') ? raw(`aria-invalid="true" aria-describedby="${errorId('name')}"`) : raw('')}>`,
  })}

    ${field({
    id: 'email',
    label: 'Email',
    error: err('email'),
    control: html`<input type="email" class="input" id="email" value="${brief.contact.email}" data-bind="email"
        autocomplete="email" maxlength="254" ${err('email') ? raw(`aria-invalid="true" aria-describedby="${errorId('email')}"`) : raw('')}>`,
  })}

    ${field({
    id: 'phone',
    label: 'Phone',
    hint: 'Optional. Only used if the email bounces.',
    error: err('phone'),
    control: html`<input type="tel" class="input" id="phone" value="${brief.contact.phone}" data-bind="phone"
        autocomplete="tel" maxlength="32" ${err('phone') ? raw(`aria-invalid="true" aria-describedby="${errorId('phone')}"`) : raw(' aria-describedby="hint-phone"')}>`,
  })}

    ${radios({
    name: 'preferred',
    legend: 'Reply by',
    options: [{ value: 'email', label: 'Email' }, { value: 'phone', label: 'Phone' }],
    value: brief.contact.preferred,
    className: 'radios--chips',
  })}

    ${field({
    id: 'contactNote',
    label: 'Anything else',
    hint: 'Constraints, deadlines that are really deadlines, a size the void could not reach, a question.',
    control: html`<textarea class="input input--area" id="contactNote" rows="4" maxlength="1000"
        data-bind="contactNote" aria-describedby="hint-contactNote">${brief.contact.note}</textarea>`,
  })}

    <div class="check ${errors.consent ? 'check--invalid' : ''}">
      <input type="checkbox" class="check__input" id="consent" data-bind="consent"
             ${brief.consent ? raw('checked') : raw('')}
             ${errors.consent ? raw(`aria-invalid="true" aria-describedby="${errorId('consent')}"`) : raw('')}>
      <label class="check__label" for="consent">
        I understand that recording this brief stores it in this browser only, and that nothing is
        sent until I send it myself.
      </label>
    </div>
    ${errors.consent ? html`<p class="field__error" id="${errorId('consent')}">${errors.consent}</p>` : raw('')}

    <div class="step__actions step__actions--send">
      <button type="button" class="btn btn--primary" data-action="record">Record the brief</button>
    </div>`;
}

/* -------------------------------------------------------------------------
   Confirmation
   ---------------------------------------------------------------------- */

function confirmationMarkup(record, brief, est, money, mailto) {
  return html`
    <div class="sent">
      <p class="label">Recorded in this browser</p>
      <h2 class="title sent__title">${record.id}</h2>

      <p class="prose sent__lede">
        <strong>Nothing has been sent.</strong> This site has no server; it cannot post your brief
        anywhere. The brief is now saved under your records on this device, and the three ways to get
        it to the studio are below. Each one is you sending it, not the site.
      </p>

      <dl class="sent__facts">
        <div><dt class="label">Size</dt><dd>${briefDimensions(brief)}</dd></div>
        <div><dt class="label">Medium</dt><dd>${mediumName(brief.medium)}</dd></div>
        ${est ? html`<div><dt class="label">Estimate shown</dt><dd class="price">${`${money(est.lowMinor)} – ${money(est.highMinor)}`}</dd></div>` : raw('')}
        <div><dt class="label">Status</dt><dd>Enquiry received — awaiting a reply from the studio</dd></div>
      </dl>

      <ol class="sendways">
        <li class="sendway">
          <h3 class="sendway__t">Open it in your mail programme</h3>
          <p class="sendway__d prose">
            Fills a new message to ${STUDIO_EMAIL} with the whole brief in the body. You still have to
            press send, and you can attach your reference images to the same message.
            ${mailto.truncated
    ? html`<strong> Your brief is longer than a mail link can safely carry, so the message will contain a summary — download the file below and attach it.</strong>`
    : raw('')}
          </p>
          <a class="btn btn--primary" href="${mailto.url}" data-native>Open a message</a>
        </li>

        <li class="sendway">
          <h3 class="sendway__t">Download it as a file</h3>
          <p class="sendway__d prose">
            A JSON file with every answer in it, including the ones a mail link would have to drop.
            Attach it to an email, or keep it as your own copy.
          </p>
          <button type="button" class="btn" data-action="download">Download the brief</button>
        </li>

        <li class="sendway">
          <h3 class="sendway__t">Copy it to the clipboard</h3>
          <p class="sendway__d prose">
            The whole brief as plain text, for pasting into a message, a document, or a chat with
            whoever else has to approve it.
          </p>
          <button type="button" class="btn" data-action="copy">Copy the brief</button>
        </li>
      </ol>

      <p class="sent__fineprint">
        Kept in this browser's storage. Clearing site data removes it, and it is not visible to the
        studio or to anyone else. Take a copy if it matters.
      </p>

      <p class="sent__again">
        <a href="/commissions/brief/" data-action="restart">Start another brief</a>
      </p>
    </div>`;
}

/* -------------------------------------------------------------------------
   The route
   ---------------------------------------------------------------------- */

export default {
  id: 'brief',
  pattern: '/commissions/brief/',
  room: 'bench',
  title: (ctx) => `${stepById(currentStepId(ctx)).label} — commission brief`,
  description: () => 'Draw the size you need against a wall at true scale, then say the rest. A live estimate, a draft that saves itself, and nothing sent anywhere.',

  render(ctx) {
    const brief = resumeBrief(ctx);
    const est = estimateForBrief(brief);
    const currency = (ctx.store && ctx.store.get().currency) || BASE_CURRENCY;
    const money = (minor) => formatMoney(currency === BASE_CURRENCY ? minor : convert(minor, currency), currency);
    const step = stepById(brief.step);
    const i = stepIndex(brief.step);

    return html`
      <div class="brief" data-brief>
        <header class="brief__head">
          <p class="label"><a href="/commissions/">Commissions</a></p>
          <h1 class="title brief__title">The brief</h1>
          <p class="brief__resume" data-resume-note>
            ${brief.startedAt !== brief.updatedAt
    ? `Resumed where you left off. Saved in this browser, ${describeBrief(brief)}.`
    : 'Eleven steps, all of them skippable. It saves itself as you go, in this browser only.'}
          </p>
        </header>

        <nav class="brief__nav" aria-label="Brief steps">
          <ol class="steps" data-steps>
            ${STEPS.map((s, n) => html`
              <li class="steps__item">
                <button type="button" class="steps__btn" data-goto="${s.id}"
                        ${s.id === brief.step ? raw('aria-current="step"') : raw('')}
                        data-done="${String(stepDone(brief, s.id))}">
                  <span class="steps__n mono">${String(n + 1).padStart(2, '0')}</span>
                  <span class="steps__label">${s.label}</span>
                </button>
              </li>`)}
          </ol>
        </nav>

        <main class="brief__main" data-brief-main>
          <section class="step" data-step="${brief.step}" aria-labelledby="step-heading">
            <p class="step__count label" data-step-count>${`Step ${i + 1} of ${STEPS.length}`}</p>
            <h2 class="step__heading title" id="step-heading" tabindex="-1" data-focus-target>${step.heading}</h2>
            <div class="step__body" data-step-body>${stepBody(brief, est, money)}</div>
            <div class="step__actions" data-step-actions>
              <button type="button" class="btn btn--quiet" data-action="prev" ${i === 0 ? raw('disabled') : raw('')}>Back</button>
              <button type="button" class="btn" data-action="next" ${i === STEPS.length - 1 ? raw('disabled') : raw('')}>Next</button>
            </div>
          </section>
        </main>

        <aside class="brief__rail rail" aria-label="Live estimate" data-rail>
          ${railMarkup(brief, est, money, currency)}
        </aside>
      </div>`.value;
  },

  mount(root, ctx) {
    const cleanup = bag();
    const currency = (ctx.store && ctx.store.get().currency) || BASE_CURRENCY;
    const money = (minor) => formatMoney(currency === BASE_CURRENCY ? minor : convert(minor, currency), currency);

    let brief = resumeBrief(ctx);
    let errors = {};
    let submitted = null;
    let voidFrame = null;

    /** Object URLs and File handles for this visit only. Never persisted. */
    const refFiles = new Map();   // id -> { file, url }
    const revokeAll = () => {
      for (const entry of refFiles.values()) {
        try { URL.revokeObjectURL(entry.url); } catch { /* already gone */ }
      }
      refFiles.clear();
    };
    cleanup(revokeAll);

    const main = $('[data-brief-main]', root);
    const rail = $('[data-rail]', root);
    const stepsList = $('[data-steps]', root);

    const estimate = () => estimateForBrief(brief);

    /* ---- announcements ------------------------------------------------- */

    let lastAnnounced = null;
    const announceEstimate = debounce(() => {
      const est = estimate();
      if (!est) return;
      const key = `${est.lowMinor}-${est.highMinor}`;
      if (key === lastAnnounced) return;
      lastAnnounced = key;
      announce(`Estimate ${money(est.lowMinor)} to ${money(est.highMinor)}. Brief ${completeness(brief).percent} per cent complete.`);
    }, 800);
    cleanup(() => announceEstimate.cancel());

    /* ---- painting ------------------------------------------------------ */

    function paintRail() {
      if (!rail) return;
      // Cross-fade rather than count: the block is replaced whole and the CSS
      // fades it over --d-ui, which --stillness scales to nearly nothing here.
      rail.dataset.updating = 'true';
      rail.innerHTML = railMarkup(brief, estimate(), money, currency).value;
      requestAnimationFrame(() => { delete rail.dataset.updating; });
      announceEstimate();
    }

    function paintSteps() {
      if (!stepsList) return;
      for (const btn of $$('[data-goto]', stepsList)) {
        const id = btn.dataset.goto;
        btn.dataset.done = String(stepDone(brief, id));
        if (id === brief.step) btn.setAttribute('aria-current', 'step');
        else btn.removeAttribute('aria-current');
      }
    }

    /** Rebuild the step panel. Only ever called on a step change or a submit. */
    function paintStep({ focus = true } = {}) {
      const section = $('.step', main);
      if (!section) return;
      teardownVoid();

      const est = estimate();
      const i = stepIndex(brief.step);
      const step = stepById(brief.step);

      section.dataset.step = brief.step;
      $('[data-step-count]', section).textContent = `Step ${i + 1} of ${STEPS.length}`;
      const heading = $('#step-heading', section);
      heading.textContent = step.heading;
      $('[data-step-body]', section).innerHTML = stepBody(brief, est, money, errors).value;

      const actions = $('[data-step-actions]', section);
      $('[data-action="prev"]', actions).disabled = i === 0;
      $('[data-action="next"]', actions).disabled = i === STEPS.length - 1;

      paintSteps();
      mountVoid();
      restoreRefThumbs();

      if (focus) {
        heading.focus({ preventScroll: true });
        announce(`Step ${i + 1} of ${STEPS.length}. ${step.label}.`);
      }
    }

    /* ---- state --------------------------------------------------------- */

    /**
     * Save, repaint, and put focus back where it was.
     *
     * Choosing a radio changes the figures printed against the OTHER options,
     * so the step body genuinely has to be rebuilt. Rebuilding it drops focus
     * to the body, which for a keyboard user arrowing through a radio group is
     * the interface disappearing under them - so the focused element's id and
     * caret position are carried across the repaint.
     */
    function commit({ repaintStep = false } = {}) {
      brief = normaliseBrief(brief);
      saveDraft(brief);
      paintRail();
      paintSteps();
      if (!repaintStep) return;

      const active = document.activeElement;
      const id = active && active.id ? active.id : null;
      const caret = active && typeof active.selectionStart === 'number' ? active.selectionStart : null;

      paintStep({ focus: false });

      if (!id) return;
      const restored = $(`#${CSS.escape(id)}`, main);
      if (!restored) return;
      restored.focus({ preventScroll: true });
      if (caret != null && typeof restored.setSelectionRange === 'function') {
        try { restored.setSelectionRange(caret, caret); } catch { /* not a text field any more */ }
      }
    }

    function goto(stepId, { focus = true } = {}) {
      if (!STEPS.some((s) => s.id === stepId) || stepId === brief.step) return;
      brief = { ...brief, step: stepId };
      errors = {};
      saveDraft(brief);
      paintStep({ focus });
      paintRail();
      const url = new URL(location.href);
      url.searchParams.set('step', stepId);
      history.replaceState(history.state, '', url.pathname + url.search);
    }

    /* ---- the void ------------------------------------------------------ */

    function mountVoid() {
      if (brief.step !== 'size') return;
      const holder = $('[data-void-mount]', main);
      if (!holder) return;
      voidFrame = createVoidFrame(holder, {
        widthCm: brief.size.widthCm,
        heightCm: brief.size.heightCm,
        unit: brief.size.unit,
        ratio: brief.size.ratio,
        wallCm: brief.size.wallCm,
        idPrefix: 'brief-void',
        onChange: (next, { commit: isCommit }) => {
          brief = touch({
            ...brief,
            size: {
              widthCm: next.widthCm,
              heightCm: next.heightCm,
              unit: next.unit,
              ratio: next.ratio,
              wallCm: next.wallCm,
            },
          }, 'size');
          paintRail();
          if (isCommit) { saveDraft(brief); paintSteps(); }
        },
      });
    }

    function teardownVoid() {
      if (!voidFrame) return;
      try { voidFrame.destroy(); } catch { /* already gone */ }
      voidFrame = null;
    }
    cleanup(teardownVoid);

    /* ---- reference images ---------------------------------------------- */

    function restoreRefThumbs() {
      for (const li of $$('[data-ref]', main)) {
        const entry = refFiles.get(li.dataset.ref);
        const thumb = $('[data-ref-thumb]', li);
        if (!thumb) continue;
        if (entry) {
          thumb.style.backgroundImage = `url("${entry.url}")`;
          thumb.dataset.state = 'ready';
        } else {
          thumb.dataset.state = 'gone';
          thumb.textContent = 'not in this session';
        }
      }
    }

    async function addFiles(fileList) {
      const files = Array.from(fileList || []);
      if (files.length === 0) return;

      const problems = [];
      for (const file of files) {
        if (brief.references.length >= MAX_REFS) { problems.push(`${file.name}: the limit is ${MAX_REFS} images.`); continue; }
        if (!ACCEPTED.includes(file.type)) { problems.push(`${file.name}: ${file.type || 'that file type'} cannot be read here.`); continue; }
        if (file.size > MAX_REF_BYTES) { problems.push(`${file.name}: ${formatBytes(file.size)} is over the ${formatBytes(MAX_REF_BYTES)} limit.`); continue; }

        const held = Array.from(refFiles.values()).reduce((s, e) => s + e.file.size, 0);
        if (held + file.size > MAX_TOTAL_BYTES) { problems.push(`${file.name}: that would take the total past ${formatBytes(MAX_TOTAL_BYTES)}.`); continue; }

        const id = `ref-${Math.random().toString(36).slice(2, 9)}`;
        const [orientation, preview] = await Promise.all([readExifOrientation(file), makePreview(file)]);
        if (ctx.signal.aborted) { try { URL.revokeObjectURL(preview.url); } catch { /* gone */ } return; }

        refFiles.set(id, { file, url: preview.url });
        brief = {
          ...brief,
          references: [...brief.references, {
            id,
            name: file.name,
            bytes: file.size,
            type: file.type,
            width: preview.width,
            height: preview.height,
            orientation,
            note: '',
          }],
        };
      }

      commit({ repaintStep: true });
      restoreRefThumbs();

      if (problems.length) announce(problems.join(' '), 'assertive');
      else announce(`${brief.references.length} reference image${brief.references.length === 1 ? '' : 's'} attached. They stay on this device.`);
    }

    function removeRef(id) {
      const entry = refFiles.get(id);
      if (entry) { try { URL.revokeObjectURL(entry.url); } catch { /* gone */ } refFiles.delete(id); }
      const gone = brief.references.find((r) => r.id === id);
      brief = { ...brief, references: brief.references.filter((r) => r.id !== id) };
      commit({ repaintStep: true });
      announce(`${gone ? gone.name : 'Image'} removed.`);
      const input = $('[data-refs-input]', main);
      if (input) input.focus();
    }

    /* ---- binding ------------------------------------------------------- */

    function applyBind(name, node) {
      const v = node.type === 'checkbox' ? node.checked : node.value;
      switch (name) {
        case 'medium': brief = touch({ ...brief, medium: v }, 'medium'); return { repaintStep: true };
        case 'complexity': brief = touch({ ...brief, complexity: v }, 'complexity'); return { repaintStep: true };
        case 'subject': brief = { ...brief, subject: String(v) }; return {};
        case 'placement': brief = { ...brief, placement: String(v) }; return {};
        case 'palette': brief = { ...brief, palette: { ...brief.palette, choiceId: String(v) } }; return {};
        case 'paletteNotes': brief = { ...brief, palette: { ...brief.palette, notes: String(v) } }; return {};
        case 'flexible':
          brief = touch({ ...brief, timeline: { ...brief.timeline, flexible: Boolean(v) } }, 'timeline');
          return { repaintStep: true };
        case 'neededBy':
          brief = touch({ ...brief, timeline: { neededBy: String(v), flexible: false } }, 'timeline');
          return { repaintStep: true };
        case 'budget': {
          const idx = Math.max(0, Math.min(BUDGET_LADDER.length - 1, Number(v)));
          brief = { ...brief, budget: { ceilingMinor: BUDGET_LADDER[idx], stated: true } };
          const out = $('[data-budget-out]', main);
          const label = BUDGET_LADDER[idx] == null ? 'No fixed ceiling' : money(BUDGET_LADDER[idx]);
          if (out) out.textContent = label;
          node.setAttribute('aria-valuetext', label);
          return {};
        }
        case 'revisions': brief = touch({ ...brief, revisions: Number(v) }, 'revisions'); return { repaintStep: true };
        case 'frame': brief = touch({ ...brief, frame: String(v) }, 'frame'); return { repaintStep: true };
        case 'zone': brief = touch({ ...brief, shipping: { ...brief.shipping, zone: String(v) } }, 'shipping'); return {};
        case 'city': brief = touch({ ...brief, shipping: { ...brief.shipping, city: String(v) } }, 'shipping'); return {};
        case 'country': brief = touch({ ...brief, shipping: { ...brief.shipping, country: String(v).toUpperCase() } }, 'shipping'); return {};
        case 'name': brief = { ...brief, contact: { ...brief.contact, name: String(v) } }; return {};
        case 'email': brief = { ...brief, contact: { ...brief.contact, email: String(v) } }; return {};
        case 'phone': brief = { ...brief, contact: { ...brief.contact, phone: String(v) } }; return {};
        case 'preferred': brief = { ...brief, contact: { ...brief.contact, preferred: String(v) } }; return {};
        case 'contactNote': brief = { ...brief, contact: { ...brief.contact, note: String(v) } }; return {};
        case 'consent': brief = { ...brief, consent: Boolean(v) }; return {};
        default: return null;
      }
    }

    // Typing saves on a delay; choosing saves at once. A draft that writes to
    // storage on every keystroke is a draft that fights the keyboard.
    const saveSoon = debounce(() => { saveDraft(brief); paintSteps(); }, 400);
    cleanup(() => saveSoon.cancel());

    cleanup(on(root, 'input', '[data-bind]', (e, node) => {
      const result = applyBind(node.dataset.bind, node);
      if (!result) return;
      brief = normaliseBrief(brief);
      paintRail();
      saveSoon();
    }));

    cleanup(on(root, 'change', '[data-bind]', (e, node) => {
      const result = applyBind(node.dataset.bind, node);
      if (!result) return;
      commit(result);
    }));

    cleanup(on(root, 'change', '[data-mood]', (e, node) => {
      const id = node.dataset.mood;
      const has = brief.moods.includes(id);
      brief = { ...brief, moods: has ? brief.moods.filter((m) => m !== id) : [...brief.moods, id] };
      commit();
    }));

    cleanup(on(root, 'input', '[data-ref-note]', (e, node) => {
      const id = node.dataset.refNote;
      brief = { ...brief, references: brief.references.map((r) => (r.id === id ? { ...r, note: node.value } : r)) };
      saveSoon();
    }));

    cleanup(on(root, 'change', '[data-refs-input]', (e, node) => {
      addFiles(node.files);
      node.value = '';
    }));

    cleanup(on(root, 'click', '[data-ref-remove]', (e, node) => {
      e.preventDefault();
      removeRef(node.dataset.refRemove);
    }));

    cleanup(on(root, 'click', '[data-goto]', (e, node) => {
      e.preventDefault();
      goto(node.dataset.goto);
    }));

    /* ---- actions ------------------------------------------------------- */

    cleanup(on(root, 'click', '[data-action]', (e, node) => {
      const action = node.dataset.action;
      if (action === 'prev' || action === 'next') {
        e.preventDefault();
        const i = stepIndex(brief.step);
        const next = STEPS[action === 'next' ? i + 1 : i - 1];
        if (next) goto(next.id);
        return;
      }
      if (action === 'download') { e.preventDefault(); download(); return; }
      if (action === 'copy') { e.preventDefault(); copy(node); return; }
      if (action === 'record') { e.preventDefault(); record(); return; }
      if (action === 'restart') { e.preventDefault(); restart(); }
    }));

    function download() {
      const payload = JSON.stringify(serialiseBrief(brief, estimate()), null, 2);
      const blob = new Blob([payload], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const stamp = new Date().toISOString().slice(0, 10);
      const a = el('a', { href: url, download: `saksham-commission-brief-${stamp}.json` });
      document.body.append(a);
      a.click();
      a.remove();
      // A frame is enough for the download to have started; revoking sooner
      // cancels it on some engines.
      setTimeout(() => { try { URL.revokeObjectURL(url); } catch { /* gone */ } }, 4000);
      announce('The brief has been downloaded as a JSON file.');
    }

    async function copy(button) {
      const text = briefToText(brief, estimate());
      try {
        if (!navigator.clipboard) throw new Error('no clipboard');
        await navigator.clipboard.writeText(text);
        button.textContent = 'Copied';
        setTimeout(() => { button.textContent = 'Copy the brief as text'; }, 3000);
        announce('The brief has been copied to the clipboard.');
      } catch {
        // Refused, or an insecure origin. Show the text so it can be copied by
        // hand rather than pretending the button worked.
        showFallbackText(text);
      }
    }

    function showFallbackText(text) {
      const existing = $('[data-copy-fallback]', root);
      if (existing) existing.remove();
      const area = el('textarea', {
        class: 'input input--area copy-fallback__area',
        id: 'copy-fallback-text',
        readOnly: true,
        rows: 12,
      });
      area.value = text;
      const panel = el('div', { class: 'copy-fallback', dataset: { copyFallback: '' } },
        el('p', { class: 'copy-fallback__note' }, 'Your browser would not let the page write to the clipboard. The brief is below — select all and copy it by hand.'),
        el('label', { class: 'visually-hidden', for: 'copy-fallback-text' }, 'The brief as plain text'),
        area);
      (main || root).append(panel);
      area.focus();
      area.select();
      announce('The clipboard was refused. The brief is shown as text to copy by hand.', 'assertive');
    }

    function record() {
      const schema = {
        name: validators.name,
        email: validators.email,
        phone: validators.phone,
      };
      const values = {
        name: brief.contact.name,
        email: brief.contact.email,
        phone: brief.contact.phone,
      };
      const result = validateForm(values, schema);
      errors = { ...result.errors };
      if (!brief.consent) errors.consent = 'Please confirm you understand that nothing is sent automatically.';

      const firstError = result.firstErrorField || (errors.consent ? 'consent' : null);
      if (firstError) {
        paintStep({ focus: false });
        const target = $(`#${firstError}`, main);
        if (target) target.focus();
        announce(errors[firstError], 'assertive');
        return;
      }

      const est = estimate();
      let commission;
      try {
        commission = createCommission({
          brief: serialiseBrief(brief, est),
          estimate: est ? {
            lowMinor: est.lowMinor,
            highMinor: est.highMinor,
            midMinor: est.midMinor,
            depositMinor: est.depositMinor,
            estimatedWeeks: est.estimatedWeeks,
            currency: BASE_CURRENCY,
          } : null,
          customer: customerFromBrief(brief),
        });
      } catch (err) {
        announce(`This brief could not be recorded: ${err.message}`, 'assertive');
        return;
      }

      submitted = commission;
      if (ctx.store) {
        const existing = ctx.store.get().commissions || [];
        ctx.store.set({ commissions: [commission, ...existing].slice(0, 40) });
      }
      clearDraft();

      const mailto = briefToMailto(brief, est);
      teardownVoid();
      main.innerHTML = confirmationMarkup(commission, brief, est, money, mailto).value;
      const title = $('.sent__title', main);
      if (title) { title.setAttribute('tabindex', '-1'); title.focus({ preventScroll: true }); }
      announce(`Brief recorded in this browser as ${commission.id}. Nothing has been sent. Three ways to send it are listed.`, 'assertive');

      const nav = $('.brief__nav', root);
      if (nav) nav.hidden = true;
    }

    function restart() {
      revokeAll();
      clearDraft();
      brief = createBrief();
      submitted = null;
      errors = {};
      saveDraft(brief);
      const nav = $('.brief__nav', root);
      if (nav) nav.hidden = false;
      main.innerHTML = '';
      main.append(buildStepShell());
      paintStep();
      paintRail();
      announce('A new brief. The void is back at its starting size.');
    }

    /** The step section, rebuilt from scratch after a submission. */
    function buildStepShell() {
      const section = el('section', { class: 'step', dataset: { step: brief.step } , 'aria-labelledby': 'step-heading' });
      section.innerHTML = html`
        <p class="step__count label" data-step-count></p>
        <h2 class="step__heading title" id="step-heading" tabindex="-1" data-focus-target></h2>
        <div class="step__body" data-step-body></div>
        <div class="step__actions" data-step-actions>
          <button type="button" class="btn btn--quiet" data-action="prev">Back</button>
          <button type="button" class="btn" data-action="next">Next</button>
        </div>`.value;
      return section;
    }

    /* ---- go ------------------------------------------------------------ */

    mountVoid();
    restoreRefThumbs();
    paintSteps();

    // Anything unsaved when the tab goes away is written now. `pagehide` fires
    // where `beforeunload` does not on mobile Safari, and `visibilitychange`
    // catches the app being backgrounded and never returned to.
    const flush = () => { if (!submitted) saveDraft(brief); };
    cleanup(on(window, 'pagehide', flush));
    cleanup(on(document, 'visibilitychange', () => { if (document.visibilityState === 'hidden') flush(); }));

    return cleanup.dispose;
  },
};

/* -------------------------------------------------------------------------
   Shared helpers used by both render and mount
   ---------------------------------------------------------------------- */

function currentStepId(ctx) {
  const asked = ctx.query && ctx.query.get('step');
  if (asked && STEPS.some((s) => s.id === asked)) return asked;
  try {
    const draft = loadDraft();
    if (draft && STEPS.some((s) => s.id === draft.step)) return draft.step;
  } catch { /* storage refused; start at the beginning */ }
  return 'size';
}

/**
 * The draft, resumed.
 *
 * Called by both render() and mount() so the two agree exactly; loadDraft is a
 * guarded read that returns null rather than throwing when the browser refuses
 * site data, and a null draft is simply a new brief.
 */
function resumeBrief(ctx) {
  let draft = null;
  try { draft = loadDraft(); } catch { draft = null; }
  const brief = draft || createBrief();
  return { ...brief, step: currentStepId(ctx) };
}

/**
 * Has this step been answered? Drives the tick in the step list.
 *
 * The map is from step to the completeness fields that step owns, and the test
 * is the model's own fieldAnswered(), so a tick in the list and the percentage
 * in the rail can never disagree about what counts as an answer.
 */
const FIELDS_BY_STEP = {
  size: ['size'],
  medium: ['medium', 'complexity'],
  subject: ['subject'],
  palette: ['palette'],
  references: ['references'],
  timeline: ['timeline'],
  budget: ['budget'],
  revisions: ['revisions'],
  framing: ['frame'],
  shipping: ['shipping'],
  contact: ['contact'],
};

function stepDone(brief, stepId) {
  const wanted = FIELDS_BY_STEP[stepId];
  if (!wanted || wanted.length === 0) return false;
  return wanted.every((f) => fieldAnswered(brief, f));
}
