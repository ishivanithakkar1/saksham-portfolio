/**
 * State and persistence.
 *
 * A framework-free reactive store, plus a storage layer that treats the browser's
 * storage as the unreliable, versioned, shared resource it actually is.
 *
 * THREE THINGS THIS GETS RIGHT THAT NAIVE localStorage CODE DOES NOT
 *
 * 1. IT CAN ALWAYS FAIL. Safari in private mode throws on setItem. A user can
 *    disable site data. Quota is finite and a cart with base64 previews in it
 *    will hit it. Every access here is guarded, and the app degrades to
 *    in-memory state rather than throwing on page load.
 *
 * 2. THE SHAPE WILL CHANGE. Persisted data outlives the code that wrote it. A
 *    returning buyer may have a cart written by a version of this site from six
 *    months ago. Every record carries a schema version and passes through a
 *    migration chain; unrecognised or corrupt data is discarded rather than
 *    allowed to crash the render.
 *
 * 3. TABS ARE NOT ALONE. A buyer with the gallery open in three tabs who adds to
 *    the cart in one expects the other two to notice. State changes broadcast
 *    over BroadcastChannel, with the `storage` event as a fallback.
 */

// ---------------------------------------------------------------------------
// Storage
// ---------------------------------------------------------------------------

const NAMESPACE = 'saksham';
const SCHEMA_VERSION = 3;

/**
 * Detect usable storage ONCE, by actually writing to it.
 *
 * Feature-detecting with `'localStorage' in window` is not enough: Safari's
 * private mode provides the object and throws only on write, and some privacy
 * extensions do the same. The only reliable test is a real round trip.
 */
function probe(kind) {
  try {
    const s = globalThis[kind];
    if (!s) return null;
    const k = `__probe_${Math.random().toString(36).slice(2)}`;
    s.setItem(k, '1');
    const ok = s.getItem(k) === '1';
    s.removeItem(k);
    return ok ? s : null;
  } catch {
    return null;
  }
}

/** An in-memory stand-in so the app behaves identically when storage is refused. */
function memoryStorage() {
  const m = new Map();
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => { m.set(k, String(v)); },
    removeItem: (k) => { m.delete(k); },
    key: (i) => Array.from(m.keys())[i] ?? null,
    get length() { return m.size; },
    __memory: true,
  };
}

const local = probe('localStorage') || memoryStorage();
const session = probe('sessionStorage') || memoryStorage();

/** True when the browser refused real persistence; the UI should say so. */
export const persistenceAvailable = !local.__memory;

/**
 * Migrations, applied in order to bring an old record up to the current schema.
 * Each entry takes the record's `data` at version N and returns version N+1.
 *
 * Keeping these forever is the point. Deleting an old migration silently breaks
 * exactly the users who have been away longest.
 */
const MIGRATIONS = {
  // v1 -> v2: cart lines gained an explicit `kind` so shipping could tell
  // physical goods from licences.
  1: (data, key) => {
    if (key === 'cart' && Array.isArray(data?.lines)) {
      data.lines = data.lines.map((l) => ({ ...l, kind: l.kind ?? (l.licenceTier ? 'licence' : 'print') }));
    }
    return data;
  },
  // v2 -> v3: prices moved from floating-point major units to integer minor
  // units, so any legacy amount has to be converted rather than reinterpreted.
  2: (data, key) => {
    const fix = (l) => {
      if (typeof l.price === 'number' && l.minor == null) {
        l.minor = Math.round(l.price * 100);
        delete l.price;
      }
      return l;
    };
    if (key === 'cart' && Array.isArray(data?.lines)) data.lines = data.lines.map(fix);
    if (key === 'orders' && Array.isArray(data)) {
      data.forEach((o) => { if (Array.isArray(o.lines)) o.lines = o.lines.map(fix); });
    }
    return data;
  },
};

const fullKey = (key) => `${NAMESPACE}:${key}`;

/**
 * "No stored value" sentinel. Distinct from null and undefined, both of which
 * are legitimate things to have persisted.
 */
export const MISSING = Symbol('missing');

/**
 * Read a persisted value, migrating it forward if necessary.
 * Anything unreadable, corrupt, or from the future returns the fallback and is
 * cleared, because a returning visitor with a broken cart should get an empty
 * cart, not a blank page.
 */
export function load(key, fallback = null, { store = local } = {}) {
  let raw;
  try { raw = store.getItem(fullKey(key)); } catch { return fallback; }
  if (raw == null) return fallback;

  let record;
  try { record = JSON.parse(raw); } catch {
    remove(key, { store });
    return fallback;
  }

  if (!record || typeof record !== 'object' || !('v' in record)) {
    // Written by something that was not this module.
    remove(key, { store });
    return fallback;
  }

  let { v, data } = record;
  if (typeof v !== 'number' || v > SCHEMA_VERSION) {
    // A newer build of the site wrote this. We cannot know its shape, and
    // guessing would be worse than starting clean.
    remove(key, { store });
    return fallback;
  }

  try {
    while (v < SCHEMA_VERSION) {
      const migrate = MIGRATIONS[v];
      if (!migrate) { remove(key, { store }); return fallback; }
      data = migrate(data, key);
      v++;
    }
  } catch {
    remove(key, { store });
    return fallback;
  }

  // `data ?? fallback` would be wrong here: it conflates a record that stores
  // null with no record at all. `theme: null` legitimately means "follow the
  // system", and a visitor who chooses that after having chosen dark must get
  // null back, not the default. Only a genuinely absent value falls back.
  return data === undefined ? fallback : data;
}

/**
 * Persist a value. Returns true on success.
 *
 * Quota exhaustion is handled rather than thrown: the caller gets `false` and the
 * app keeps working from memory. Silently swallowing it would be worse - the UI
 * needs to know it cannot promise the cart will survive a refresh.
 */
export function save(key, data, { store = local } = {}) {
  const payload = JSON.stringify({ v: SCHEMA_VERSION, at: Date.now(), data });
  try {
    store.setItem(fullKey(key), payload);
    return true;
  } catch (err) {
    // QuotaExceededError, or Safari private mode.
    if (isQuotaError(err)) {
      // Recently-viewed is the largest and least important thing we keep; drop it
      // and try once more before giving up.
      try {
        store.removeItem(fullKey('recentlyViewed'));
        store.setItem(fullKey(key), payload);
        return true;
      } catch { /* fall through */ }
    }
    return false;
  }
}

function isQuotaError(err) {
  if (!err) return false;
  return err.name === 'QuotaExceededError'
    || err.name === 'NS_ERROR_DOM_QUOTA_REACHED'
    || err.code === 22
    || err.code === 1014;
}

export function remove(key, { store = local } = {}) {
  try { store.removeItem(fullKey(key)); return true; } catch { return false; }
}

/** Everything this site has stored, for a "clear my data" control. */
export function clearAll({ store = local } = {}) {
  const keys = [];
  try {
    for (let i = 0; i < store.length; i++) {
      const k = store.key(i);
      if (k && k.startsWith(`${NAMESPACE}:`)) keys.push(k);
    }
    keys.forEach((k) => store.removeItem(k));
  } catch { /* nothing more we can do */ }
  return keys.length;
}

export const sessionStore = {
  load: (key, fallback) => load(key, fallback, { store: session }),
  save: (key, data) => save(key, data, { store: session }),
  remove: (key) => remove(key, { store: session }),
};

// ---------------------------------------------------------------------------
// The reactive store
// ---------------------------------------------------------------------------

/**
 * A small observable store.
 *
 * Deliberately not a framework. It does three things: hold state, let callers
 * subscribe to a SLICE of it, and notify them when that slice changes. Selector-
 * based subscription is what keeps this from being a re-render everything bus -
 * the cart badge only wakes up when the cart changes, not when the theme does.
 *
 * Equality is reference-based (with a shallow fallback for plain objects and
 * arrays), so reducers must return new objects rather than mutating in place.
 */
export function createStore(initialState = {}, { persistKeys = [], name = 'app' } = {}) {
  let state = { ...initialState };

  // Rehydrate anything marked persistent.
  //
  // The sentinel is not decoration. `load(key, undefined)` looks like it asks
  // for undefined-when-absent, but passing `undefined` to a parameter that
  // declares a default TRIGGERS that default - so the fallback became `null`,
  // `null !== undefined` was true, and every persistent key was rehydrated as
  // null on a visitor's first ever page load. The site then died on
  // `state.cart.lines` before rendering anything.
  //
  // A unique symbol cannot collide with any stored value, so "absent" is
  // unambiguous.
  for (const key of persistKeys) {
    const saved = load(key, MISSING);
    if (saved !== MISSING) state[key] = saved;
  }

  const subscribers = new Set();
  let notifyScheduled = false;
  let pendingPrev = null;

  /**
   * Notifications are coalesced to a microtask. A single user action often
   * touches several slices - adding to the cart updates the cart, the badge and
   * the recently-viewed list - and subscribers should see one consistent result,
   * not three intermediate ones.
   */
  function scheduleNotify(prev) {
    if (pendingPrev === null) pendingPrev = prev;
    if (notifyScheduled) return;
    notifyScheduled = true;
    queueMicrotask(() => {
      const before = pendingPrev;
      notifyScheduled = false;
      pendingPrev = null;
      for (const sub of Array.from(subscribers)) {
        try {
          const next = sub.selector(state);
          if (!sub.equals(sub.last, next)) {
            sub.last = next;
            sub.callback(next, sub.selector(before));
          }
        } catch (err) {
          // One broken subscriber must not stop the others from updating.
          console.error(`[store:${name}] subscriber threw`, err);
        }
      }
    });
  }

  function shallowEqual(a, b) {
    if (Object.is(a, b)) return true;
    if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
    if (Array.isArray(a) !== Array.isArray(b)) return false;
    const ka = Object.keys(a), kb = Object.keys(b);
    if (ka.length !== kb.length) return false;
    return ka.every((k) => Object.is(a[k], b[k]));
  }

  const api = {
    get: () => state,

    select: (selector) => selector(state),

    /**
     * @param {Function} selector  picks the slice this subscriber cares about
     * @param {Function} callback  called with (next, previous) when it changes
     * @param {object} [opts]
     * @param {boolean} [opts.immediate] call straight away with the current value
     * @returns {Function} unsubscribe
     */
    subscribe(selector, callback, { immediate = false, equals = shallowEqual } = {}) {
      const sub = { selector, callback, equals, last: selector(state) };
      subscribers.add(sub);
      if (immediate) callback(sub.last, sub.last);
      return () => subscribers.delete(sub);
    },

    /**
     * Apply a patch, or a function of the current state returning one.
     * Persistent keys are written through automatically.
     */
    set(patch, { persist = true, broadcast = true } = {}) {
      const delta = typeof patch === 'function' ? patch(state) : patch;
      if (!delta) return state;
      const prev = state;
      let changed = false;
      const next = { ...state };
      for (const [k, v] of Object.entries(delta)) {
        if (!Object.is(next[k], v)) { next[k] = v; changed = true; }
      }
      if (!changed) return state;
      state = next;

      if (persist) {
        for (const key of persistKeys) {
          if (key in delta) {
            const ok = save(key, state[key]);
            if (!ok && !api.storageWarned) {
              api.storageWarned = true;
              console.warn(`[store:${name}] could not persist "${key}" - storage is full or unavailable`);
            }
          }
        }
      }
      if (broadcast) publish(Object.keys(delta).filter((k) => persistKeys.includes(k)));
      scheduleNotify(prev);
      return state;
    },

    /** Replace the whole state. Used by cross-tab sync and by tests. */
    reset(nextState, opts = {}) {
      const prev = state;
      state = { ...nextState };
      scheduleNotify(prev);
      if (opts.persist !== false) {
        for (const key of persistKeys) save(key, state[key]);
      }
      return state;
    },

    storageWarned: false,
    subscriberCount: () => subscribers.size,
  };

  // ---- cross-tab synchronisation

  let channel = null;
  const CHANNEL_NAME = `${NAMESPACE}:${name}`;
  try {
    if (typeof BroadcastChannel === 'function') {
      channel = new BroadcastChannel(CHANNEL_NAME);
      channel.onmessage = (e) => {
        if (!e.data || e.data.type !== 'sync') return;
        const patch = {};
        for (const key of e.data.keys || []) patch[key] = load(key, state[key]);
        // persist:false - the other tab already wrote it; broadcast:false - or we
        // would bounce the message back and forth forever.
        api.set(patch, { persist: false, broadcast: false });
      };
    }
  } catch { channel = null; }

  function publish(keys) {
    if (!keys || keys.length === 0) return;
    try { channel?.postMessage({ type: 'sync', keys }); } catch { /* channel closed */ }
  }

  // Fallback for browsers without BroadcastChannel, and a safety net generally.
  // The storage event only fires in OTHER tabs, which is exactly what we want.
  if (typeof globalThis.addEventListener === 'function') {
    globalThis.addEventListener('storage', (e) => {
      if (!e.key || !e.key.startsWith(`${NAMESPACE}:`)) return;
      const key = e.key.slice(NAMESPACE.length + 1);
      if (!persistKeys.includes(key)) return;
      api.set({ [key]: load(key, state[key]) }, { persist: false, broadcast: false });
    });
  }

  api.destroy = () => { try { channel?.close(); } catch { /* already closed */ } subscribers.clear(); };

  return api;
}

// ---------------------------------------------------------------------------
// Escaping
// ---------------------------------------------------------------------------

/**
 * Escape text for interpolation into HTML.
 *
 * Everything user-supplied passes through here: commission briefs, shipping
 * addresses, search queries, discount codes echoed back in an error. Without it,
 * a buyer who types their name as `<img onerror=...>` and later opens their own
 * order history executes it - and worse, a commission brief could be exported and
 * opened elsewhere.
 *
 * The forward slash is escaped as well, which is belt-and-braces for the case of
 * interpolation inside an unquoted attribute.
 */
const ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;', '/': '&#47;' };
export function escapeHtml(value) {
  if (value == null) return '';
  return String(value).replace(/[&<>"'/]/g, (c) => ESCAPES[c]);
}

/**
 * Tagged template that escapes every interpolated value.
 *
 *   html`<h1>${title}</h1>`
 *
 * Arrays are joined, so a list of already-built html`` fragments composes
 * naturally. A value explicitly marked with `raw()` passes through unescaped -
 * which should be rare, and is deliberately noisy to write.
 */
const RAW = Symbol('raw');
export const raw = (s) => ({ [RAW]: true, value: String(s) });

export function html(strings, ...values) {
  let out = strings[0];
  for (let i = 0; i < values.length; i++) {
    const v = values[i];
    if (Array.isArray(v)) out += v.map((x) => (x && x[RAW] ? x.value : escapeHtml(x))).join('');
    else if (v && v[RAW]) out += v.value;
    else out += escapeHtml(v);
    out += strings[i + 1];
  }
  return raw(out);
}

/** Render an html`` result into an element. */
export function render(target, fragment) {
  if (!target) return;
  target.innerHTML = fragment && fragment[RAW] ? fragment.value : escapeHtml(fragment);
  return target;
}
