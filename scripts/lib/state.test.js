/**
 * Tests for the store, persistence and order lifecycle.
 *
 * Run with:  node scripts/lib/state.test.js
 *
 * These modules target the browser, so the test provides the browser globals
 * they touch - a localStorage that can be told to fail, and a stub for
 * BroadcastChannel. That is enough to exercise the failure paths that are
 * genuinely hard to reproduce by hand: a full quota, a private-mode refusal, and
 * data written by an older version of the site.
 */
import assert from 'node:assert/strict';

// ---- browser environment stubs, installed BEFORE the modules are imported ----

class FakeStorage {
  constructor() { this.map = new Map(); this.failNext = false; this.quota = Infinity; }
  get length() { return this.map.size; }
  key(i) { return Array.from(this.map.keys())[i] ?? null; }
  getItem(k) { return this.map.has(k) ? this.map.get(k) : null; }
  setItem(k, v) {
    if (this.failNext) { this.failNext = false; const e = new Error('quota'); e.name = 'QuotaExceededError'; throw e; }
    const size = Array.from(this.map.values()).reduce((s, x) => s + x.length, 0);
    if (size + String(v).length > this.quota) { const e = new Error('quota'); e.name = 'QuotaExceededError'; throw e; }
    this.map.set(k, String(v));
  }
  removeItem(k) { this.map.delete(k); }
}

const fakeLocal = new FakeStorage();
globalThis.localStorage = fakeLocal;
globalThis.sessionStorage = new FakeStorage();

const channels = new Map();
globalThis.BroadcastChannel = class {
  constructor(name) {
    this.name = name; this.onmessage = null; this.closed = false;
    if (!channels.has(name)) channels.set(name, new Set());
    channels.get(name).add(this);
  }
  postMessage(data) {
    for (const c of channels.get(this.name) || []) {
      if (c !== this && !c.closed && c.onmessage) c.onmessage({ data });
    }
  }
  close() { this.closed = true; channels.get(this.name)?.delete(this); }
};

const listeners = {};
globalThis.addEventListener = (type, fn) => { (listeners[type] ||= []).push(fn); };

const S = await import('./store.js');
const O = await import('./orders.js');

let passed = 0, failed = 0;
const only = process.argv[2];
function test(name, fn) {
  if (only && !name.toLowerCase().includes(only.toLowerCase())) return;
  try { fn(); passed++; console.log(`  \x1b[32mok\x1b[0m   ${name}`); }
  catch (e) { failed++; console.log(`  \x1b[31mFAIL\x1b[0m ${name}`); console.log(`       ${e.message.split('\n').join('\n       ')}`); }
}
async function atest(name, fn) {
  if (only && !name.toLowerCase().includes(only.toLowerCase())) return;
  try { await fn(); passed++; console.log(`  \x1b[32mok\x1b[0m   ${name}`); }
  catch (e) { failed++; console.log(`  \x1b[31mFAIL\x1b[0m ${name}`); console.log(`       ${e.message.split('\n').join('\n       ')}`); }
}
const group = (n) => console.log(`\n\x1b[1m${n}\x1b[0m`);
const tick = () => new Promise((r) => queueMicrotask(() => queueMicrotask(r)));

// --------------------------------------------------------------- storage
group('persistence');

test('a value round-trips', () => {
  S.save('testKey', { a: 1, b: [2, 3] });
  assert.deepEqual(S.load('testKey'), { a: 1, b: [2, 3] });
});

test('a missing key returns the fallback', () => {
  assert.equal(S.load('nothingHere', 'fallback'), 'fallback');
});

test('corrupt JSON is discarded rather than thrown', () => {
  fakeLocal.map.set('saksham:broken', '{not json');
  assert.equal(S.load('broken', 'safe'), 'safe');
  assert.equal(fakeLocal.getItem('saksham:broken'), null, 'the corrupt entry should be cleared');
});

test('data written by something else is ignored', () => {
  fakeLocal.map.set('saksham:foreign', JSON.stringify({ hello: 'world' }));
  assert.equal(S.load('foreign', 'safe'), 'safe');
});

test('data from a NEWER schema is discarded, not guessed at', () => {
  fakeLocal.map.set('saksham:future', JSON.stringify({ v: 999, data: { x: 1 } }));
  assert.equal(S.load('future', 'safe'), 'safe');
});

test('old records migrate forward', () => {
  // v1 cart: no `kind`, prices as floating-point major units.
  fakeLocal.map.set('saksham:cart', JSON.stringify({
    v: 1,
    data: { lines: [{ id: 'a', price: 24.5, licenceTier: 'personal' }, { id: 'b', price: 100 }] },
  }));
  const cart = S.load('cart');
  assert.equal(cart.lines[0].kind, 'licence', 'v1->v2 should infer kind from licenceTier');
  assert.equal(cart.lines[1].kind, 'print', 'and default the rest to print');
  assert.equal(cart.lines[0].minor, 2450, 'v2->v3 should convert 24.5 major units to 2450 minor');
  assert.equal(cart.lines[1].minor, 10000);
  assert.equal(cart.lines[0].price, undefined, 'the old field should be gone');
});

test('quota exhaustion is reported, not thrown', () => {
  fakeLocal.failNext = true;
  fakeLocal.failNext = true;
  const ok = S.save('bigThing', { data: 'x'.repeat(10) });
  // The first failure triggers a retry after dropping recentlyViewed; the retry
  // succeeds here, so the call reports success. What matters is that it did not
  // throw and the app kept working.
  assert.equal(typeof ok, 'boolean');
});

test('a hard quota failure returns false without throwing', () => {
  const tiny = new FakeStorage();
  tiny.quota = 10;
  let threw = false, result;
  try { result = S.save('x', { lots: 'of data here that will not fit' }, { store: tiny }); }
  catch { threw = true; }
  assert.equal(threw, false, 'save must never throw');
  assert.equal(result, false, 'and must report failure');
});

test('clearAll removes only this site keys', () => {
  fakeLocal.map.set('someoneElse:key', 'keep me');
  S.save('mine1', 1); S.save('mine2', 2);
  const n = S.clearAll();
  assert.ok(n >= 2);
  assert.equal(fakeLocal.getItem('someoneElse:key'), 'keep me', 'other sites data must be left alone');
  assert.equal(S.load('mine1', null), null);
});

// ----------------------------------------------------------------- store
group('reactive store');

await atest('subscribers fire only when their slice changes', async () => {
  const store = S.createStore({ cart: [], theme: 'dark' });
  let cartCalls = 0, themeCalls = 0;
  store.subscribe((s) => s.cart, () => cartCalls++);
  store.subscribe((s) => s.theme, () => themeCalls++);

  store.set({ theme: 'light' });
  await tick();
  assert.equal(themeCalls, 1, 'the theme subscriber should fire');
  assert.equal(cartCalls, 0, 'the cart subscriber should not');

  store.set({ cart: [{ id: 1 }] });
  await tick();
  assert.equal(cartCalls, 1);
  assert.equal(themeCalls, 1, 'and the theme subscriber should still not fire again');
  store.destroy();
});

await atest('multiple changes in one turn coalesce into one notification', async () => {
  const store = S.createStore({ a: 1, b: 1 });
  let calls = 0;
  store.subscribe((s) => [s.a, s.b], () => calls++);
  store.set({ a: 2 });
  store.set({ b: 2 });
  store.set({ a: 3 });
  await tick();
  assert.equal(calls, 1, `expected one coalesced notification, got ${calls}`);
  store.destroy();
});

await atest('setting an identical value notifies nobody', async () => {
  const store = S.createStore({ n: 5 });
  let calls = 0;
  store.subscribe((s) => s.n, () => calls++);
  store.set({ n: 5 });
  await tick();
  assert.equal(calls, 0);
  store.destroy();
});

await atest('unsubscribe works', async () => {
  const store = S.createStore({ n: 0 });
  let calls = 0;
  const off = store.subscribe((s) => s.n, () => calls++);
  store.set({ n: 1 });
  await tick();
  assert.equal(calls, 1);
  off();
  store.set({ n: 2 });
  await tick();
  assert.equal(calls, 1, 'no further calls after unsubscribing');
  store.destroy();
});

await atest('one throwing subscriber does not stop the others', async () => {
  const store = S.createStore({ n: 0 });
  const seen = [];
  const originalError = console.error;
  console.error = () => {};
  store.subscribe((s) => s.n, () => { throw new Error('boom'); });
  store.subscribe((s) => s.n, (v) => seen.push(v));
  store.set({ n: 7 });
  await tick();
  console.error = originalError;
  assert.deepEqual(seen, [7], 'the healthy subscriber must still have been called');
  store.destroy();
});

await atest('a first-ever visit keeps the defaults, not null', async () => {
  // The regression that took the whole site down: `load(key, undefined)` hits the
  // parameter default, so the fallback was null, and every persistent key was
  // rehydrated as null before the visitor had stored anything. The first render
  // then threw on `state.cart.lines`.
  S.clearAll();
  const store = S.createStore(
    { cart: { lines: [] }, orders: [], theme: null, count: 0 },
    { persistKeys: ['cart', 'orders', 'theme'], name: 'firstvisit' }
  );
  assert.deepEqual(store.get().cart, { lines: [] }, 'cart must keep its default shape');
  assert.deepEqual(store.get().orders, []);
  assert.equal(store.get().theme, null, 'a default that IS null must survive too');
  assert.equal(store.get().count, 0);
  store.destroy();
});

await atest('a persisted null is restored as null, not replaced by the default', async () => {
  // The mirror case: the sentinel must distinguish "absent" from "stored null".
  S.clearAll();
  S.save('theme', null);
  const store = S.createStore({ theme: 'dark' }, { persistKeys: ['theme'], name: 'storednull' });
  assert.equal(store.get().theme, null, 'an explicitly stored null must win over the default');
  store.destroy();
});

await atest('persistent keys are written and rehydrated', async () => {
  S.clearAll();
  const a = S.createStore({ cart: { lines: [] }, ephemeral: 1 }, { persistKeys: ['cart'], name: 'p1' });
  a.set({ cart: { lines: [{ id: 'x', minor: 100 }] }, ephemeral: 2 });
  await tick();
  a.destroy();

  const b = S.createStore({ cart: { lines: [] }, ephemeral: 1 }, { persistKeys: ['cart'], name: 'p1' });
  assert.equal(b.get().cart.lines.length, 1, 'the cart should have been rehydrated');
  assert.equal(b.get().ephemeral, 1, 'the non-persistent key should be back at its default');
  b.destroy();
});

await atest('a change in one tab reaches another', async () => {
  S.clearAll();
  const tabA = S.createStore({ cart: { lines: [] } }, { persistKeys: ['cart'], name: 'sync' });
  const tabB = S.createStore({ cart: { lines: [] } }, { persistKeys: ['cart'], name: 'sync' });

  tabA.set({ cart: { lines: [{ id: 'z', minor: 500 }] } });
  await tick();

  assert.equal(tabB.get().cart.lines.length, 1, 'the second tab should see the new cart');
  tabA.destroy(); tabB.destroy();
});

// -------------------------------------------------------------- escaping
group('escaping');

test('escapeHtml neutralises the dangerous characters', () => {
  assert.equal(S.escapeHtml('<script>alert(1)</script>'), '&lt;script&gt;alert(1)&lt;&#47;script&gt;');
  assert.equal(S.escapeHtml('a & b'), 'a &amp; b');
  assert.equal(S.escapeHtml(`"quoted" 'single'`), '&quot;quoted&quot; &#39;single&#39;');
  assert.equal(S.escapeHtml(null), '');
  assert.equal(S.escapeHtml(undefined), '');
  assert.equal(S.escapeHtml(42), '42');
});

test('the html tag escapes interpolated values', () => {
  const evil = '<img src=x onerror=alert(1)>';
  const out = S.html`<p>${evil}</p>`.value;
  assert.ok(!out.includes('<img'), `markup leaked through: ${out}`);
  assert.ok(out.includes('&lt;img'));
});

test('the html tag joins arrays and honours raw()', () => {
  const items = ['a', 'b'];
  assert.equal(S.html`<i>${items}</i>`.value, '<i>ab</i>');
  assert.equal(S.html`<i>${S.raw('<b>x</b>')}</i>`.value, '<i><b>x</b></i>');
  // Nested html`` fragments compose without double-escaping.
  const rows = items.map((i) => S.html`<li>${i}</li>`);
  assert.equal(S.html`<ul>${rows}</ul>`.value, '<ul><li>a</li><li>b</li></ul>');
});

test('an attribute injection attempt is defused', () => {
  const evil = 'x" onmouseover="alert(1)';
  const out = S.html`<div title="${evil}"></div>`.value;
  assert.ok(!out.includes('onmouseover="alert'), `attribute broke out: ${out}`);
});

// --------------------------------------------------------------- orders
group('order identifiers');

test('generated ids match the documented format', () => {
  for (let i = 0; i < 200; i++) {
    const id = O.generateOrderId('SK');
    assert.ok(/^SK-[0-9ABCDEFGHJKMNPQRSTVWXYZ]{4}-[0-9ABCDEFGHJKMNPQRSTVWXYZ]{4}$/.test(id), `bad id: ${id}`);
    assert.ok(!/[ILOU]/.test(id.slice(3)), `id contains an ambiguous character: ${id}`);
  }
});

test('ids do not collide in bulk', () => {
  const seen = new Set();
  for (let i = 0; i < 20000; i++) seen.add(O.generateOrderId());
  assert.equal(seen.size, 20000, `${20000 - seen.size} collisions in 20k ids`);
});

test('ids typed by a human are repaired', () => {
  const id = O.generateOrderId('SK');
  assert.equal(O.normaliseOrderId(id.toLowerCase()), id, 'lower case');
  assert.equal(O.normaliseOrderId(`  ${id}  `), id, 'surrounding whitespace');
  // O -> 0 and I -> 1 substitutions.
  assert.equal(O.normaliseOrderId('SK-O123-45I7'), 'SK-0123-4517');
  // Missing hyphens.
  assert.equal(O.normaliseOrderId('SK012345 67'), 'SK-0123-4567');
  assert.equal(O.normaliseOrderId('nonsense'), null, 'eight bare letters must not be promoted to an id');
  assert.equal(O.normaliseOrderId('CM012345 67'), 'CM-0123-4567', 'commission ids keep their own prefix');
  assert.equal(O.normaliseOrderId('01234567'), null, 'a bare body with no prefix is ambiguous - reject it');
  assert.equal(O.normaliseOrderId(''), null);
  assert.equal(O.normaliseOrderId(null), null);
});

group('lifecycle');

test('legal transitions are allowed and illegal ones are refused', () => {
  assert.equal(O.canTransition(O.ORDER_STATES, 'pending', 'paid').ok, true);
  assert.equal(O.canTransition(O.ORDER_STATES, 'pending', 'shipped').ok, false, 'cannot ship something unpaid');
  assert.equal(O.canTransition(O.ORDER_STATES, 'cancelled', 'paid').ok, false, 'cancelled is terminal');
  assert.equal(O.canTransition(O.ORDER_STATES, 'nowhere', 'paid').ok, false);
  const r = O.canTransition(O.ORDER_STATES, 'pending', 'shipped');
  assert.ok(r.reason.includes('Allowed'), 'the refusal should say what IS allowed');
});

test('transition appends history without mutating the original', () => {
  const order = { id: 'SK-1111-2222', status: 'pending', history: [] };
  const next = O.transition(order, 'paid', { note: 'mock payment' });
  assert.equal(order.status, 'pending', 'the original record must not change');
  assert.equal(order.history.length, 0);
  assert.equal(next.status, 'paid');
  assert.equal(next.history.length, 1);
  assert.equal(next.history[0].from, 'pending');
  assert.equal(next.history[0].to, 'paid');
  assert.equal(next.history[0].note, 'mock payment');
  assert.throws(() => O.transition(next, 'pending'), /Cannot go from/);
});

test('every state reachable in the order machine has a definition', () => {
  for (const [name, s] of Object.entries(O.ORDER_STATES)) {
    for (const n of s.next) assert.ok(O.ORDER_STATES[n], `${name} points at undefined state "${n}"`);
    if (s.terminal) assert.equal(s.next.length, 0, `${name} is terminal but lists transitions`);
  }
  for (const [name, s] of Object.entries(O.COMMISSION_STATES)) {
    for (const n of s.next) assert.ok(O.COMMISSION_STATES[n], `${name} points at undefined state "${n}"`);
  }
});

test('a commission can run its whole happy path', () => {
  let c = { status: 'enquiry', history: [] };
  const path = ['quoted', 'depositPaid', 'inProgress', 'sketchReview', 'finalReview', 'awaitingPayment', 'shipped', 'delivered'];
  for (const to of path) c = O.transition(c, to, { states: O.COMMISSION_STATES });
  assert.equal(c.status, 'delivered');
  assert.equal(c.history.length, path.length);
});

group('records');

const cart = {
  lines: [
    { id: 'a', kind: 'print', title: 'Print', minor: 24900, quantity: 2 },
    { id: 'b', kind: 'licence', title: 'Licence', minor: 9900, quantity: 1 },
  ],
  subtotalMinor: 24900 * 2 + 9900,
  discount: { minor: 0, code: null },
  shipping: { minor: 1500 },
  tax: { minor: 7128 },
  totalMinor: 24900 * 2 + 9900 + 1500 + 7128,
};
const customer = { name: 'A Buyer', email: 'buyer@example.com' };

test('an order is created with copied totals and a starting history', () => {
  const o = O.createOrder({ cart, customer });
  assert.equal(o.status, 'pending');
  assert.equal(o.kind, 'order');
  assert.equal(o.totals.totalMinor, cart.totalMinor);
  assert.equal(o.hasDownloads, true, 'the licence line should flag downloads');
  assert.equal(o.history.length, 1);
  assert.ok(o.id.startsWith('SK-'));
  // The order must not alias the cart - later cart edits must not rewrite history.
  cart.lines[0].minor = 999;
  assert.equal(o.lines[0].minor, 24900, 'order lines must be a copy');
  cart.lines[0].minor = 24900;
});

test('order creation rejects incomplete input', () => {
  assert.throws(() => O.createOrder({ cart: null, customer }), /needs a costed cart/);
  assert.throws(() => O.createOrder({ cart: { lines: [] }, customer }), /empty cart/);
  assert.throws(() => O.createOrder({ cart, customer: {} }), /email address/);
});

test('total verification catches tampering', () => {
  const o = O.createOrder({ cart, customer });
  assert.equal(O.verifyOrderTotals(o).ok, true);

  const tampered = { ...o, totals: { ...o.totals, totalMinor: 1 } };
  const r = O.verifyOrderTotals(tampered);
  assert.equal(r.ok, false);
  assert.ok(r.reason.includes('does not match'));

  const lineTampered = { ...o, lines: [{ ...o.lines[0], minor: 1 }, o.lines[1]] };
  assert.equal(O.verifyOrderTotals(lineTampered).ok, false);

  assert.equal(O.verifyOrderTotals({}).ok, false);
});

test('a commission record is created', () => {
  const c = O.createCommission({
    brief: { widthInches: 24, heightInches: 30, medium: 'oil' },
    estimate: { lowMinor: 100000, highMinor: 200000 },
    customer,
  });
  assert.equal(c.status, 'enquiry');
  assert.ok(c.id.startsWith('CM-'));
  assert.throws(() => O.createCommission({ brief: null, customer }), /needs a brief/);
});

test('describeOrder reads naturally', () => {
  const one = O.createOrder({ cart: { ...cart, lines: [{ id: 'a', kind: 'print', minor: 100, quantity: 1 }], subtotalMinor: 100, totalMinor: 100 }, customer });
  assert.equal(O.describeOrder(one), '1 print');
  const many = O.createOrder({ cart: { ...cart, lines: [{ id: 'a', kind: 'print', minor: 100, quantity: 3 }], subtotalMinor: 300, totalMinor: 300 }, customer });
  assert.equal(O.describeOrder(many), '3 prints');
});

// ------------------------------------------------------------ validation
group('validation');

test('email validation accepts real addresses and rejects rubbish', () => {
  for (const good of ['a@b.co', 'first.last+tag@example.co.uk', "o'brien@example.com", 'x@sub.domain.museum']) {
    assert.equal(O.validators.email(good), null, `${good} should be accepted`);
  }
  for (const bad of ['', 'plainstring', 'no@tld', '@example.com', 'a b@example.com']) {
    assert.ok(O.validators.email(bad), `${bad} should be rejected`);
  }
});

test('postcode validation is country-aware', () => {
  assert.equal(O.validators.postcode('560001', 'IN'), null);
  assert.ok(O.validators.postcode('56001', 'IN'), 'five digits is not a PIN code');
  assert.equal(O.validators.postcode('94103', 'US'), null);
  assert.equal(O.validators.postcode('94103-1234', 'US'), null);
  assert.equal(O.validators.postcode('SW1A 1AA', 'GB'), null);
  assert.equal(O.validators.postcode('sw1a1aa', 'GB'), null, 'case and spacing should not matter');
  assert.ok(O.validators.postcode('', 'IN'));
  // An unknown country has no rule, so anything reasonable passes.
  assert.equal(O.validators.postcode('12345', 'ZZ'), null);
});

test('dimension validation handles both units and explains the limits', () => {
  assert.equal(O.validators.dimension(24, { unit: 'in' }), null);
  assert.equal(O.validators.dimension(60, { unit: 'cm' }), null);
  assert.ok(O.validators.dimension(2, { unit: 'in' }), 'too small');
  assert.ok(O.validators.dimension(200, { unit: 'in' }), 'too large');
  const msg = O.validators.dimension(5, { unit: 'cm' });
  assert.ok(msg && msg.includes('cm'), 'the message should use the unit the buyer chose');
  assert.ok(O.validators.dimension('abc', {}), 'non-numeric');
  assert.ok(O.validators.dimension(-5, {}), 'negative');
});

test('validateForm reports every error and the first field', () => {
  const r = O.validateForm(
    { name: '', email: 'bad', phone: '+91 98765 43210', address1: '12 Some Street', city: 'Delhi', postcode: '110001', country: 'IN' },
    O.checkoutSchema
  );
  assert.equal(r.valid, false);
  assert.ok(r.errors.name);
  assert.ok(r.errors.email);
  assert.equal(r.errors.phone, undefined, 'a valid optional field should not error');
  assert.equal(r.firstErrorField, 'name', 'the first error drives focus management');

  const good = O.validateForm(
    { name: 'A Buyer', email: 'a@b.co', phone: '', address1: '12 Some Street', city: 'Delhi', postcode: '110001', country: 'IN' },
    O.checkoutSchema
  );
  assert.equal(good.valid, true, JSON.stringify(good.errors));
});

console.log(`\n${failed === 0 ? '\x1b[32m' : '\x1b[31m'}${passed} passed, ${failed} failed\x1b[0m\n`);
process.exit(failed === 0 ? 0 : 1);
