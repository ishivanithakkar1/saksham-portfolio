/**
 * The commission brief: shape, scoring, and serialisation.
 *
 * This module is the model. It holds no DOM, no store and no formatting
 * opinions beyond the two output formats a static site can honestly offer -
 * JSON the buyer can attach to an email, and plain text they can paste into
 * one. Both routes under /commissions/ read from here, and so would a server
 * the day this site gains one.
 *
 * WHY COMPLETENESS IS A NUMBER
 *
 * estimateCommission() widens its range when it knows less. That is the honest
 * behaviour, and it needs a real input rather than a constant: a brief that
 * says "something blue, about a metre" cannot be quoted as tightly as one that
 * names the medium, the wall, the deadline and the palette. `completeness()`
 * below is that input. Every weight is stated, they sum to exactly 1, and the
 * UI shows the buyer which fields are still moving the number - so the spread
 * narrowing is a legible consequence of their own answers rather than a trick.
 *
 * WHY DEFAULTS DO NOT COUNT
 *
 * The brief starts with a working size, a medium and two revisions already set,
 * because a form that opens empty is a worse form. But an untouched default is
 * not an answer, and scoring it as one would let a buyer who filled in nothing
 * see a tight range. Every field records whether it was actually touched, and
 * only touched fields score.
 */

import {
  COMMISSION_MEDIA, COMMISSION_COMPLEXITY, FRAME_OPTIONS, SHIPPING_ZONES,
  estimateCommission, formatMoney, cmToInches,
} from '../lib/pricing.js';
import { load, save, remove } from '../lib/store.js';
import { series as catalogueSeries, works as catalogueWorks } from '../../data/catalogue.js';

export const BRIEF_VERSION = 2;

/** The address the mailto: option opens against. */
export const STUDIO_EMAIL = 'studio@saksham.art';

/**
 * Size limits, in centimetres, chosen to agree with validators.dimension in
 * lib/orders.js (4 to 96 inches). A request outside them is not rejected as
 * nonsense - it is routed to a conversation, because a three-metre canvas is a
 * real commission and a freight problem, not a form error.
 */
export const MIN_CM = 12;
export const MAX_CM = 244;

/* ---------------------------------------------------------------------------
   Steps
   ------------------------------------------------------------------------ */

/**
 * The eleven steps, in order. `id` is used in the URL query (?step=size) so a
 * half-finished brief can be linked or reloaded in place.
 *
 * SIZE is first and is not negotiable. Everything downstream - the estimate,
 * the medium's plausibility, the framing, the shipping band - is a function of
 * how big the thing is, and asking for it last is how a buyer ends up learning
 * on the final screen that their wall changes the number.
 */
export const STEPS = [
  { id: 'size', label: 'Size', heading: 'How big is the space?' },
  { id: 'medium', label: 'Medium', heading: 'What is it made of?' },
  { id: 'subject', label: 'Subject and mood', heading: 'What is it about?' },
  { id: 'palette', label: 'Palette', heading: 'Which colours?' },
  { id: 'references', label: 'References', heading: 'Anything to look at?' },
  { id: 'timeline', label: 'Timeline', heading: 'When do you need it?' },
  { id: 'budget', label: 'Budget', heading: 'Is there a ceiling?' },
  { id: 'revisions', label: 'Revisions', heading: 'How many rounds?' },
  { id: 'framing', label: 'Framing', heading: 'Framed, or not?' },
  { id: 'shipping', label: 'Delivery', heading: 'Where is it going?' },
  { id: 'contact', label: 'Contact and send', heading: 'Who is asking?' },
];

export const stepIndex = (id) => {
  const i = STEPS.findIndex((s) => s.id === id);
  return i < 0 ? 0 : i;
};
export const stepById = (id) => STEPS.find((s) => s.id === id) || STEPS[0];

/* ---------------------------------------------------------------------------
   Vocabulary the form offers
   ------------------------------------------------------------------------ */

/** Mood words. Deliberately few, and none of them is "vibrant". */
export const MOODS = [
  { id: 'quiet', label: 'Quiet' },
  { id: 'weathered', label: 'Weathered' },
  { id: 'severe', label: 'Severe' },
  { id: 'humid', label: 'Humid' },
  { id: 'luminous', label: 'Luminous' },
  { id: 'dense', label: 'Dense' },
  { id: 'sparse', label: 'Sparse' },
  { id: 'restless', label: 'Restless' },
];

/** Where the work will live. It changes the palette and the finish, not the price. */
export const PLACEMENTS = [
  { id: 'living', label: 'Living room' },
  { id: 'bedroom', label: 'Bedroom' },
  { id: 'hall', label: 'Hallway or stair' },
  { id: 'office', label: 'Office or studio' },
  { id: 'public', label: 'Public or commercial space' },
  { id: 'gift', label: 'A gift; the wall is unknown' },
];

/** Budget ceilings, in base minor units. A null entry means "no fixed ceiling". */
export const BUDGET_LADDER = [
  50000, 80000, 120000, 180000, 250000, 350000, 500000, 750000, 1000000, 1500000, null,
];

export const REVISION_CHOICES = [2, 3, 4, 5];

/**
 * The artist's own palettes, harvested from the catalogue so the buyer picks
 * from colour that exists in the work rather than from a colour wheel.
 *
 * Two sources: the named palettes on each series, and the extracted palette of
 * one representative work per series ("as painted"). Identical colour lists are
 * folded together - the generated catalogue repeats a series palette under
 * several names, and offering the buyer four indistinguishable swatches is
 * worse than offering one.
 */
export function paletteChoices() {
  const out = [];
  const seen = new Set();

  const push = (entry) => {
    const key = entry.colors.join(',').toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    out.push(entry);
  };

  for (const s of catalogueSeries || []) {
    for (const p of s.palettes || []) {
      if (!Array.isArray(p.colors) || p.colors.length === 0) continue;
      push({
        id: `series:${s.id}:${p.name}`,
        label: `${s.name} — ${p.name}`,
        note: s.statement || '',
        colors: p.colors.slice(0, 6),
      });
    }
  }

  for (const s of catalogueSeries || []) {
    const work = (catalogueWorks || []).find((w) => w.seriesId === s.id && Array.isArray(w.palette) && w.palette.length);
    if (!work) continue;
    push({
      id: `work:${work.slug}`,
      label: `${work.title} — as painted`,
      note: work.statement || '',
      colors: work.palette.slice(0, 6).map((c) => c.hex),
    });
  }

  return out;
}

export function paletteById(id) {
  if (!id) return null;
  return paletteChoices().find((p) => p.id === id) || null;
}

/** Aspect presets offered in the void. `ratio` is width / height; null is free. */
export const RATIO_PRESETS = [
  { id: 'free', label: 'Free', ratio: null },
  { id: 'square', label: '1:1', ratio: 1 },
  { id: 'fourfive', label: '4:5', ratio: 4 / 5 },
  { id: 'threefour', label: '3:4', ratio: 3 / 4 },
  { id: 'twothree', label: '2:3', ratio: 2 / 3 },
  { id: 'golden', label: '1:1.618', ratio: 1 / 1.618 },
  { id: 'panorama', label: '2:1', ratio: 2 },
];

export const ratioById = (id) => RATIO_PRESETS.find((r) => r.id === id) || RATIO_PRESETS[0];

/* ---------------------------------------------------------------------------
   The brief itself
   ------------------------------------------------------------------------ */

/**
 * A new brief.
 *
 * The size defaults to 90 x 70cm - a real, unremarkable, above-a-sideboard
 * size - so the void opens as an object rather than as a dot. It is marked
 * untouched, so it contributes nothing to completeness until the buyer has
 * actually dragged it.
 */
export function createBrief(at = Date.now()) {
  return {
    version: BRIEF_VERSION,
    startedAt: at,
    updatedAt: at,
    step: 'size',
    touched: [],

    size: {
      widthCm: 90,
      heightCm: 70,
      unit: 'cm',
      ratio: 'free',
      wallCm: null,          // the buyer's own wall, if they set one
    },

    medium: 'acrylic',
    complexity: 'moderate',

    subject: '',
    moods: [],
    placement: '',

    palette: { choiceId: '', notes: '' },

    /**
     * Reference images. METADATA ONLY.
     *
     * The files themselves are never written to storage. Base64 in localStorage
     * is the fastest way to exhaust a 5MB quota and lose the buyer's whole
     * brief along with it, and a draft that silently fails to save is worse
     * than one that admits it kept the notes and not the pictures.
     */
    references: [],

    timeline: { neededBy: '', flexible: true },
    budget: { ceilingMinor: null, stated: false },
    revisions: 2,
    frame: 'none',

    shipping: { zone: 'domestic', country: 'IN', city: '' },

    contact: { name: '', email: '', phone: '', preferred: 'email', note: '' },
    consent: false,
  };
}

/** Has this field been answered rather than merely defaulted? */
export const isTouched = (brief, field) => Array.isArray(brief.touched) && brief.touched.includes(field);

/** Return a NEW brief with `field` marked as answered. */
export function touch(brief, field) {
  if (isTouched(brief, field)) return brief;
  return { ...brief, touched: [...(brief.touched || []), field] };
}

/**
 * Bring a draft loaded from storage up to the current shape.
 *
 * A buyer can leave a brief half-finished for a month, and the site can change
 * underneath it. Anything unrecognised is replaced by the default rather than
 * trusted: a stored medium of "watercolour" would throw inside
 * estimateCommission and take down the page the buyer came back to.
 */
export function normaliseBrief(raw) {
  const base = createBrief();
  if (!raw || typeof raw !== 'object') return base;

  const n = Number;
  const clampCm = (v, fallback) => {
    const x = n(v);
    return Number.isFinite(x) ? Math.min(MAX_CM, Math.max(MIN_CM, x)) : fallback;
  };
  const str = (v, fallback = '') => (typeof v === 'string' ? v : fallback);

  const size = raw.size || {};
  const out = {
    ...base,
    startedAt: Number.isFinite(raw.startedAt) ? raw.startedAt : base.startedAt,
    updatedAt: Number.isFinite(raw.updatedAt) ? raw.updatedAt : base.updatedAt,
    step: STEPS.some((s) => s.id === raw.step) ? raw.step : 'size',
    touched: Array.isArray(raw.touched) ? raw.touched.filter((t) => typeof t === 'string') : [],

    size: {
      widthCm: clampCm(size.widthCm, base.size.widthCm),
      heightCm: clampCm(size.heightCm, base.size.heightCm),
      unit: size.unit === 'in' ? 'in' : 'cm',
      ratio: str(size.ratio, 'free') || 'free',
      wallCm: Number.isFinite(n(size.wallCm)) && n(size.wallCm) > 0 ? n(size.wallCm) : null,
    },

    medium: COMMISSION_MEDIA[raw.medium] ? raw.medium : base.medium,
    complexity: COMMISSION_COMPLEXITY[raw.complexity] ? raw.complexity : base.complexity,

    subject: str(raw.subject).slice(0, 2000),
    moods: Array.isArray(raw.moods) ? raw.moods.filter((m) => MOODS.some((x) => x.id === m)) : [],
    placement: PLACEMENTS.some((p) => p.id === raw.placement) ? raw.placement : '',

    palette: {
      choiceId: str(raw.palette && raw.palette.choiceId),
      notes: str(raw.palette && raw.palette.notes).slice(0, 600),
    },

    references: Array.isArray(raw.references)
      ? raw.references.slice(0, 6).map((r) => ({
        id: str(r && r.id) || `ref-${Math.random().toString(36).slice(2, 9)}`,
        name: str(r && r.name, 'reference').slice(0, 120),
        bytes: Number.isFinite(n(r && r.bytes)) ? n(r.bytes) : 0,
        type: str(r && r.type),
        width: Number.isFinite(n(r && r.width)) ? n(r.width) : null,
        height: Number.isFinite(n(r && r.height)) ? n(r.height) : null,
        orientation: Number.isFinite(n(r && r.orientation)) ? n(r.orientation) : 1,
        note: str(r && r.note).slice(0, 200),
      }))
      : [],

    timeline: {
      neededBy: /^\d{4}-\d{2}-\d{2}$/.test(str(raw.timeline && raw.timeline.neededBy)) ? raw.timeline.neededBy : '',
      flexible: !(raw.timeline && raw.timeline.flexible === false),
    },

    budget: {
      ceilingMinor: Number.isInteger(raw.budget && raw.budget.ceilingMinor) ? raw.budget.ceilingMinor : null,
      stated: !!(raw.budget && raw.budget.stated === true),
    },

    revisions: REVISION_CHOICES.includes(n(raw.revisions)) ? n(raw.revisions) : base.revisions,
    frame: FRAME_OPTIONS[raw.frame] ? raw.frame : base.frame,

    shipping: {
      zone: SHIPPING_ZONES[raw.shipping && raw.shipping.zone] ? raw.shipping.zone : base.shipping.zone,
      country: str(raw.shipping && raw.shipping.country, base.shipping.country).slice(0, 2).toUpperCase(),
      city: str(raw.shipping && raw.shipping.city).slice(0, 80),
    },

    contact: {
      name: str(raw.contact && raw.contact.name).slice(0, 100),
      email: str(raw.contact && raw.contact.email).slice(0, 254),
      phone: str(raw.contact && raw.contact.phone).slice(0, 32),
      preferred: ['email', 'phone'].includes(raw.contact && raw.contact.preferred) ? raw.contact.preferred : 'email',
      note: str(raw.contact && raw.contact.note).slice(0, 1000),
    },

    consent: raw.consent === true,
    version: BRIEF_VERSION,
  };

  // A ratio lock that no longer exists in the presets must not survive.
  if (!RATIO_PRESETS.some((r) => r.id === out.size.ratio)) out.size.ratio = 'free';
  return out;
}

/* ---------------------------------------------------------------------------
   Completeness
   ------------------------------------------------------------------------ */

/**
 * What each answer is worth, and why.
 *
 * Size is the heaviest because it drives the price outright. Subject is next,
 * because it is the only field that decides whether the commission is one the
 * artist can take at all. Framing and revisions are light: they move the total
 * by a few per cent and can be settled in a sentence later.
 *
 * The weights sum to exactly 1.000.
 */
export const COMPLETENESS_WEIGHTS = [
  { id: 'size', weight: 0.14, label: 'The size, drawn', step: 'size' },
  { id: 'medium', weight: 0.10, label: 'A medium', step: 'medium' },
  { id: 'complexity', weight: 0.06, label: 'How involved it is', step: 'medium' },
  { id: 'subject', weight: 0.12, label: 'What it is about', step: 'subject' },
  { id: 'moods', weight: 0.05, label: 'A mood', step: 'subject' },
  { id: 'placement', weight: 0.04, label: 'Where it will hang', step: 'subject' },
  { id: 'palette', weight: 0.08, label: 'A palette', step: 'palette' },
  { id: 'references', weight: 0.08, label: 'A reference image', step: 'references' },
  { id: 'timeline', weight: 0.08, label: 'A date, or none', step: 'timeline' },
  { id: 'budget', weight: 0.07, label: 'A ceiling', step: 'budget' },
  { id: 'revisions', weight: 0.03, label: 'Revision rounds', step: 'revisions' },
  { id: 'frame', weight: 0.04, label: 'Framing', step: 'framing' },
  { id: 'shipping', weight: 0.05, label: 'Where it ships', step: 'shipping' },
  { id: 'contact', weight: 0.06, label: 'Your name and email', step: 'contact' },
];

/** Is this weighted field answered? One place, so the UI and the score agree. */
export function fieldAnswered(brief, id) {
  switch (id) {
    case 'size': return isTouched(brief, 'size');
    case 'medium': return isTouched(brief, 'medium');
    case 'complexity': return isTouched(brief, 'complexity');
    case 'subject': return brief.subject.trim().length >= 12;
    case 'moods': return brief.moods.length > 0;
    case 'placement': return brief.placement !== '';
    case 'palette': return brief.palette.choiceId !== '' || brief.palette.notes.trim().length >= 8;
    case 'references': return brief.references.length > 0;
    case 'timeline': return brief.timeline.neededBy !== '' || isTouched(brief, 'timeline');
    case 'budget': return brief.budget.stated;
    case 'revisions': return isTouched(brief, 'revisions');
    case 'frame': return isTouched(brief, 'frame');
    case 'shipping': return isTouched(brief, 'shipping') && brief.shipping.city.trim() !== '';
    case 'contact': return brief.contact.name.trim() !== '' && brief.contact.email.trim() !== '';
    default: return false;
  }
}

/**
 * Score the brief from 0 to 1, and say what is still missing.
 * The `missing` list is shown to the buyer verbatim; it is the reason the range
 * is as wide as it is.
 */
export function completeness(brief) {
  let score = 0;
  const missing = [];
  const answered = [];
  for (const w of COMPLETENESS_WEIGHTS) {
    if (fieldAnswered(brief, w.id)) { score += w.weight; answered.push(w); }
    else missing.push(w);
  }
  const clamped = Math.min(1, Math.round(score * 1000) / 1000);
  return { score: clamped, percent: Math.round(clamped * 100), missing, answered };
}

/* ---------------------------------------------------------------------------
   The estimate
   ------------------------------------------------------------------------ */

/** Whole-ish weeks between now and a YYYY-MM-DD date, or null. */
export function weeksUntil(dateString, now = Date.now()) {
  if (!dateString) return null;
  const t = Date.parse(`${dateString}T12:00:00`);
  if (!Number.isFinite(t)) return null;
  const weeks = (t - now) / (7 * 24 * 60 * 60 * 1000);
  return weeks <= 0 ? 0 : Math.round(weeks * 10) / 10;
}

/**
 * Run the brief through estimateCommission.
 *
 * Returns null rather than throwing: the estimate is a rail beside the form,
 * and a malformed size must not be able to blank the page the buyer is typing
 * into. Every caller renders an honest "not yet" for null.
 */
export function estimateForBrief(brief, { now = Date.now() } = {}) {
  try {
    const c = completeness(brief);
    const est = estimateCommission({
      widthInches: cmToInches(brief.size.widthCm),
      heightInches: cmToInches(brief.size.heightCm),
      medium: brief.medium,
      complexity: brief.complexity,
      weeksUntilDeadline: brief.timeline.flexible ? null : weeksUntil(brief.timeline.neededBy, now),
      revisions: brief.revisions,
      frame: brief.frame,
      briefCompleteness: c.score,
    });
    return { ...est, completeness: c };
  } catch {
    return null;
  }
}

/**
 * Compare the estimate against a stated ceiling.
 *
 * Said plainly, and early. A buyer who finds out on the last screen that their
 * budget was never going to reach has wasted their evening. The lever that
 * actually moves the number is area, so the note does the algebra and names a
 * size that would fit: the price scales as area^1.18, so the linear scale
 * needed is (ratio ^ (1/1.18)) ^ (1/2).
 */
export function budgetVerdict(brief, estimate) {
  if (!estimate || !brief.budget.stated || brief.budget.ceilingMinor == null) return null;
  const ceiling = brief.budget.ceilingMinor;
  if (ceiling >= estimate.highMinor) {
    return { fit: 'within', note: 'The whole of the current range sits inside your ceiling.' };
  }
  if (ceiling >= estimate.lowMinor) {
    return { fit: 'partial', note: 'Your ceiling falls inside the range. A slightly smaller size would settle it comfortably underneath.' };
  }
  const scale = Math.sqrt(Math.pow(ceiling / estimate.lowMinor, 1 / 1.18));
  const w = Math.max(MIN_CM, Math.round(brief.size.widthCm * scale));
  const h = Math.max(MIN_CM, Math.round(brief.size.heightCm * scale));
  return {
    fit: 'over',
    note: `The estimate starts above your ceiling. At this medium and complexity, about ${w} × ${h} cm would come back inside it.`,
    suggestedWidthCm: w,
    suggestedHeightCm: h,
  };
}

/* ---------------------------------------------------------------------------
   Serialisation
   ------------------------------------------------------------------------ */

export function orientationOf(w, h) {
  if (Math.abs(w - h) / Math.max(w, h) < 0.02) return 'square';
  return w > h ? 'landscape' : 'portrait';
}

const round1 = (n) => Math.round(n * 10) / 10;

/** "90 × 70 cm (35.4 × 27.6 in)" - both units, always, in every export. */
export function briefDimensions(brief) {
  const w = brief.size.widthCm, h = brief.size.heightCm;
  return `${round1(w)} × ${round1(h)} cm (${round1(cmToInches(w))} × ${round1(cmToInches(h))} in)`;
}

/** The brief as a plain object, ready for JSON.stringify or for createCommission. */
export function serialiseBrief(brief, estimate = null) {
  const c = completeness(brief);
  const chosen = paletteById(brief.palette.choiceId);
  return {
    document: 'Saksham commission brief',
    version: BRIEF_VERSION,
    preparedAt: new Date().toISOString(),
    completenessPercent: c.percent,
    size: {
      widthCm: brief.size.widthCm,
      heightCm: brief.size.heightCm,
      widthInches: Math.round(cmToInches(brief.size.widthCm) * 100) / 100,
      heightInches: Math.round(cmToInches(brief.size.heightCm) * 100) / 100,
      aspect: Math.round((brief.size.widthCm / brief.size.heightCm) * 1000) / 1000,
      orientation: orientationOf(brief.size.widthCm, brief.size.heightCm),
      drawnAgainstWallCm: brief.size.wallCm,
    },
    medium: { id: brief.medium, name: mediumName(brief.medium) },
    complexity: { id: brief.complexity, name: complexityName(brief.complexity) },
    subject: brief.subject.trim(),
    moods: brief.moods.map(moodLabel),
    placement: placementLabel(brief.placement),
    palette: {
      choice: chosen ? chosen.label : null,
      colours: chosen ? chosen.colors : [],
      notes: brief.palette.notes.trim(),
    },
    references: brief.references.map((r) => ({
      name: r.name,
      bytes: r.bytes,
      type: r.type,
      pixels: r.width && r.height ? `${r.width}×${r.height}` : null,
      exifOrientation: r.orientation,
      note: r.note,
      attached: false,
    })),
    timeline: {
      neededBy: brief.timeline.neededBy || null,
      flexible: brief.timeline.flexible,
      weeksAway: brief.timeline.flexible ? null : weeksUntil(brief.timeline.neededBy),
    },
    budget: {
      ceilingMinor: brief.budget.ceilingMinor,
      ceiling: brief.budget.stated && brief.budget.ceilingMinor != null ? formatMoney(brief.budget.ceilingMinor) : null,
      stated: brief.budget.stated,
    },
    revisions: brief.revisions,
    framing: { id: brief.frame, name: frameName(brief.frame) },
    delivery: {
      zone: zoneName(brief.shipping.zone),
      country: brief.shipping.country,
      city: brief.shipping.city.trim(),
    },
    contact: {
      name: brief.contact.name.trim(),
      email: brief.contact.email.trim(),
      phone: brief.contact.phone.trim(),
      preferred: brief.contact.preferred,
      note: brief.contact.note.trim(),
    },
    estimate: estimate ? {
      lowMinor: estimate.lowMinor,
      highMinor: estimate.highMinor,
      range: `${formatMoney(estimate.lowMinor)} – ${formatMoney(estimate.highMinor)}`,
      depositMinor: estimate.depositMinor,
      deposit: formatMoney(estimate.depositMinor),
      estimatedWeeks: estimate.estimatedWeeks,
      rushNote: estimate.rushNote,
      basis: 'Computed in the buyer’s own browser from the published estimator. Indicative, not a quotation.',
    } : null,
  };
}

export const mediumName = (id) => (COMMISSION_MEDIA[id] ? COMMISSION_MEDIA[id].name : id);
export const complexityName = (id) => (COMMISSION_COMPLEXITY[id] ? COMMISSION_COMPLEXITY[id].name : id);
export const frameName = (id) => (FRAME_OPTIONS[id] ? FRAME_OPTIONS[id].name : id);
export const zoneName = (id) => (SHIPPING_ZONES[id] ? SHIPPING_ZONES[id].name : id);
export const moodLabel = (id) => {
  const m = MOODS.find((x) => x.id === id);
  return m ? m.label : id;
};
export const placementLabel = (id) => {
  const p = PLACEMENTS.find((x) => x.id === id);
  return p ? p.label : null;
};

const line = (label, value) => (value == null || value === '' ? null : `${label}: ${value}`);

/**
 * The brief as plain text, for the body of an email.
 *
 * Written to be read by a person on a phone: short labelled lines, no ASCII
 * table that will wrap into rubble, and the two things the artist needs first -
 * the size and the subject - at the top.
 */
export function briefToText(brief, estimate = null) {
  const c = completeness(brief);
  const chosen = paletteById(brief.palette.choiceId);
  const parts = [];

  parts.push('COMMISSION BRIEF');
  parts.push('Saksham — prepared in a browser, sent by hand.');
  parts.push('');
  parts.push(`Size: ${briefDimensions(brief)} — ${orientationOf(brief.size.widthCm, brief.size.heightCm)}`);
  if (brief.size.wallCm) parts.push(`Drawn against a wall ${Math.round(brief.size.wallCm)}cm across.`);
  parts.push(`Medium: ${mediumName(brief.medium)}`);
  parts.push(`Complexity: ${complexityName(brief.complexity)}`);
  parts.push('');

  if (brief.subject.trim()) {
    parts.push('SUBJECT');
    parts.push(brief.subject.trim());
    parts.push('');
  }

  const detail = [
    line('Mood', brief.moods.map(moodLabel).join(', ')),
    line('Hanging in', placementLabel(brief.placement)),
    line('Palette', chosen ? chosen.label : null),
    line('Palette colours', chosen ? chosen.colors.join(' ') : null),
    line('Palette notes', brief.palette.notes.trim()),
    line('Revision rounds', String(brief.revisions)),
    line('Framing', frameName(brief.frame)),
  ].filter(Boolean);
  if (detail.length) { parts.push('DETAIL'); parts.push(...detail); parts.push(''); }

  parts.push('TIMELINE');
  if (brief.timeline.flexible || !brief.timeline.neededBy) parts.push('No fixed date.');
  else parts.push(`Needed by ${brief.timeline.neededBy} — about ${weeksUntil(brief.timeline.neededBy)} weeks away.`);
  parts.push('');

  parts.push('DELIVERY');
  parts.push(`${zoneName(brief.shipping.zone)}${brief.shipping.city.trim() ? ` — ${brief.shipping.city.trim()}` : ''}`);
  parts.push('');

  if (brief.budget.stated) {
    parts.push('BUDGET');
    parts.push(brief.budget.ceilingMinor == null
      ? 'No fixed ceiling.'
      : `Ceiling around ${formatMoney(brief.budget.ceilingMinor)}.`);
    parts.push('');
  }

  if (brief.references.length) {
    parts.push('REFERENCES');
    parts.push('Not carried by this brief — the images never left the browser. They follow attached to this email.');
    brief.references.forEach((r, i) => {
      const px = r.width && r.height ? `, ${r.width}×${r.height}px` : '';
      parts.push(`${i + 1}. ${r.name} (${formatBytes(r.bytes)}${px})${r.note ? ` — ${r.note}` : ''}`);
    });
    parts.push('');
  }

  if (estimate) {
    parts.push('ESTIMATE AS SHOWN IN THE BROWSER');
    parts.push(`${formatMoney(estimate.lowMinor)} – ${formatMoney(estimate.highMinor)}`);
    parts.push(`Deposit at 40% of the lower figure: ${formatMoney(estimate.depositMinor)}`);
    parts.push(`Studio time: about ${estimate.estimatedWeeks} weeks`);
    if (estimate.rushNote) parts.push(`Note: ${estimate.rushNote}`);
    parts.push(`Brief completeness: ${c.percent}% — the range narrows as this rises.`);
    parts.push('');
  }

  parts.push('CONTACT');
  parts.push(`${brief.contact.name.trim() || '(no name given)'} — ${brief.contact.email.trim() || '(no email given)'}`);
  if (brief.contact.phone.trim()) parts.push(`Phone: ${brief.contact.phone.trim()}`);
  parts.push(`Prefers to be reached by ${brief.contact.preferred}.`);
  if (brief.contact.note.trim()) { parts.push(''); parts.push(brief.contact.note.trim()); }

  return parts.join('\n');
}

/** Bytes, for a file list. */
export function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 KB';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/**
 * Build a mailto: URL.
 *
 * Mail clients and the browsers that hand off to them disagree about how long a
 * mailto may be, and several truncate silently somewhere past two kilobytes -
 * which would send a brief with the last third missing and nobody the wiser. So
 * the length is measured, and if the full body will not fit, a short body goes
 * instead and says in the message that the full brief is attached separately.
 */
export const MAILTO_SAFE_LENGTH = 1900;

export function briefToMailto(brief, estimate = null, { to = STUDIO_EMAIL } = {}) {
  const subject = `Commission enquiry — ${briefDimensions(brief)}, ${mediumName(brief.medium)}`;
  const full = briefToText(brief, estimate);
  const build = (body) => `mailto:${to}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;

  const url = build(full);
  if (url.length <= MAILTO_SAFE_LENGTH) return { url, truncated: false, body: full, subject };

  const short = [
    'COMMISSION BRIEF — summary',
    '',
    `Size: ${briefDimensions(brief)}`,
    `Medium: ${mediumName(brief.medium)}`,
    brief.subject.trim() ? `Subject: ${brief.subject.trim().slice(0, 300)}` : null,
    estimate ? `Estimate shown: ${formatMoney(estimate.lowMinor)} – ${formatMoney(estimate.highMinor)}` : null,
    '',
    'The full brief was too long to carry inside a mail link. It is attached as a JSON file, or pasted below this line.',
    '',
    `${brief.contact.name.trim()} — ${brief.contact.email.trim()}`,
  ].filter(Boolean).join('\n');

  return { url: build(short), truncated: true, body: full, subject };
}

/** The customer record createCommission() needs. */
export function customerFromBrief(brief) {
  return {
    name: brief.contact.name.trim(),
    email: brief.contact.email.trim(),
    phone: brief.contact.phone.trim(),
    preferred: brief.contact.preferred,
    country: brief.shipping.country,
    city: brief.shipping.city.trim(),
  };
}

/** A one-line summary, for the records list. */
export function describeBrief(brief) {
  return `${briefDimensions(brief)} · ${mediumName(brief.medium)}`;
}

/* ---------------------------------------------------------------------------
   The draft
   ------------------------------------------------------------------------ */

/**
 * Drafts are persisted through lib/store.js directly rather than through the
 * app store, for one reason: the app store's persistent keys are fixed where it
 * is constructed, and a commission draft is not one of them. Going through
 * load()/save() gets the same schema versioning, the same quota handling and
 * the same silent degradation to memory when a browser refuses site data, which
 * is exactly what a half-written brief needs.
 *
 * The key is deliberately separate from `commissions`: a draft is a thing in
 * progress, and a submitted enquiry is a record. Clearing one must not touch
 * the other.
 */
export const DRAFT_KEY = 'commissionDraft';

export function loadDraft() {
  const raw = load(DRAFT_KEY, null);
  return raw ? normaliseBrief(raw) : null;
}

export function saveDraft(brief) {
  return save(DRAFT_KEY, { ...brief, updatedAt: Date.now() });
}

export function clearDraft() {
  return remove(DRAFT_KEY);
}
