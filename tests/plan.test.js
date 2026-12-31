import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { allWeeks, weekFor, PLAN_START, PLAN_END, TRIP_FROM, TRIP_TO } from '../js/plan.js';

const DAYS = [{ from: 'Aa', to: 'Bb', km: 120, up: 800 }, { from: 'Bb', to: 'Cc', km: 110, up: 900 }, { from: 'Cc', to: 'Dd', km: 90, up: 400 }];
const TRIP = { start: '2027-07-09', days: DAYS };
const weeks = allWeeks();
const part = (w, role) => w.sessions.find((s) => s.role === role);

test('starts on Monday 4 January and covers the end of September', () => {
  assert.equal(weeks[0].monday, '2027-01-04');
  assert.equal(PLAN_START, '2027-01-04');
  assert.ok(PLAN_END >= '2027-09-30');
  assert.equal(weeks.length, 39);
});

test('every week: three sessions, correct totals, valid fields', () => {
  for (const w of weeks) {
    assert.deepEqual(w.sessions.map((s) => s.role).sort(), ['long', 'run', w.pair ? 'second' : 'short']);
    assert.equal(w.totalMin, w.sessions.reduce((a, s) => a + s.min, 0));
    assert.ok(w.phase && w.theme);
    for (const s of w.sessions) {
      assert.ok(['easy', 'tempo', 'threshold'].includes(s.intensity));
      assert.ok(['flat', 'rolling'].includes(s.hills));
      assert.match(s.detail, /^[A-Z][^.]*\.$/, 'one sentence');
      if (s.kind === 'ride') {
        const speed = s.km / (s.min / 60);
        assert.ok(speed >= 23 && speed <= 27.2, `week ${w.n} ${s.role}: ${speed}`);
      } else {
        assert.equal(s.km, undefined);
      }
    }
  }
});

test('mondays are consecutive and ids and dates are unique', () => {
  const ids = weeks.flatMap((w) => w.sessions.map((s) => s.id));
  assert.equal(new Set(ids).size, ids.length);
  assert.equal(new Set(weeks.map((w) => w.monday)).size, weeks.length);
  assert.equal(part(weeks[0], 'long').id, '2027-W01-long');
  weeks.forEach((w, i) => {
    assert.equal(new Date(`${w.monday}T00:00:00Z`).getUTCDay(), 1);
    assert.equal(Date.parse(w.monday) - Date.parse('2027-01-04'), i * 7 * 86400000);
  });
});

test('winter is calm: easy, flat, at most about 4 hours 20', () => {
  const winter = weeks.slice(0, 8);
  assert.equal(part(winter[0], 'long').km, 45);
  for (const w of winter) {
    assert.ok(w.totalMin <= 260);
    for (const s of w.sessions) assert.ok(s.intensity === 'easy' && s.hills === 'flat');
  }
});

test('for every trip week: fits, builds up gently, rehearses, rests, then recovers', () => {
  for (const start of [undefined, '2027-07-01', '2027-07-09', '2027-07-14', '2027-07-23', '2027-07-30']) {
    const all = allWeeks(start && { start, days: DAYS }), at = start ? all.findIndex((w) => w.trip) : 27;
    assert.equal(all.length, 39);
    if (start) assert.ok(all[at].monday <= start && start < all[at + 1].monday, start);
    let longest = 45, hard = 0;
    for (const w of all.slice(0, at)) {
      const km = part(w, 'long').km;
      assert.ok(km <= longest * 1.125, `${start} week ${w.n}: ${longest} -> ${km}`);
      longest = Math.max(longest, km); hard = w.recovery ? 0 : hard + 1; assert.ok(hard <= 4, `${start} week ${w.n}`);
    }
    assert.equal(longest, 145);
    assert.ok(all[at - 1].recovery && all[at - 2].pair && all[at + 1].recovery);
    assert.ok(all.slice(0, at).filter((w) => w.pair).length >= 4);
    assert.ok(part(all[at - 2], 'long').km + part(all[at - 2], 'second').km >= 200);
  }
  assert.ok(TRIP_FROM < TRIP_TO);
});

test('trip days have their own date, distance and climbing', () => {
  const w = weekFor('2027-07-09', TRIP);
  assert.deepEqual(w.sessions.map((s) => [s.date, s.km, s.up, s.role]), [['2027-07-09', 120, 800, 'trip'], ['2027-07-10', 110, 900, 'trip'], ['2027-07-11', 90, 400, 'trip']]);
  assert.equal(w.sessions[0].title, 'Day 1: Aa to Bb');
});

test('first 100 km ride in April', () => assert.equal(weeks.find((w) => part(w, 'long').km >= 100).monday, '2027-04-12'));

test('hard work: long rides and runs stay easy, threshold only from April', () => {
  for (const w of weeks) {
    assert.equal(part(w, 'long').intensity, 'easy');
    assert.equal(part(w, 'run').intensity, 'easy');
    if (part(w, 'short')?.intensity === 'threshold') assert.ok(w.monday >= '2027-04-01');
  }
});

test('weekFor: before, week edges, daylight saving and after the end', () => {
  assert.deepEqual(weekFor('2026-12-31'), { before: true, starts: '2027-01-04' });
  assert.equal(weekFor('2027-01-03').before, true);
  assert.equal(weekFor('2027-01-04').n, 1);
  assert.equal(weekFor('2027-01-10').n, 1);
  assert.equal(weekFor('2027-01-11').n, 2);
  assert.equal(weekFor('2027-03-28').monday, '2027-03-22'); // clocks change
  assert.equal(weekFor('2027-03-29').monday, '2027-03-29');
  assert.equal(weekFor(PLAN_END).n, 39);
  const after = weekFor('2027-10-04');
  assert.equal(after.after, true);
  assert.equal(after.n, 40);
  assert.equal(after.sessions.length, 3);
  assert.match(weekFor('2028-01-03').sessions[0].id, /^2028-W01-/);
  assert.throws(() => weekFor('2027-02-30'), RangeError);
  assert.throws(() => weekFor('nonsense'), RangeError);
});

test('dates are the same in far-apart time zones', () => {
  const url = new URL('../js/plan.js', import.meta.url).href;
  const code = `import(${JSON.stringify(url)}).then(m=>console.log(m.weekFor('2027-01-11').monday, m.allWeeks().at(-1).monday))`;
  for (const TZ of ['Pacific/Kiritimati', 'Pacific/Pago_Pago', 'Europe/Brussels']) {
    const out = execFileSync(process.execPath, ['-e', code], { env: { ...process.env, TZ } }).toString().trim();
    assert.equal(out, '2027-01-11 2027-09-27');
  }
});
