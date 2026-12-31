import { test, afterEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import { fetchForecast, bestWindows, bestPerDay, planWeek, hourScores, codeText } from '../js/weather.js';

/* ---------- hand-made forecasts ---------- */

const pad = n => String(n).padStart(2, '0');
const addDays = (date, n) => {
  const [y, m, d] = date.split('-').map(Number);
  const x = new Date(Date.UTC(y, m - 1, d + n));
  return `${x.getUTCFullYear()}-${pad(x.getUTCMonth() + 1)}-${pad(x.getUTCDate())}`;
};
const SUN = { winter: ['08:42', '16:50'], spring: ['07:27', '20:07'], summer: ['05:35', '21:55'] };

/** A calm, dry, cloudy day with temperatures from tmin (06:00) to tmax (15:00). `edit(row, hour)` changes rows. */
function day(date, { tmin = 2, tmax = 5, season = 'winter', skip = [], ...base } = {}, edit = () => {}) {
  const [rise, set] = SUN[season];
  const hours = [];
  for (let h = 0; h < 24; h++) {
    if (skip.includes(h)) continue;
    const k = (1 + Math.cos(((h - 15) / (h <= 15 && h >= 6 ? 9 : 15)) * Math.PI)) / 2;
    const temp = Math.round((tmin + (tmax - tmin) * k) * 10) / 10;
    const row = {
      t: `${date}T${pad(h)}:00`, temp, feels: temp - 2, rainProb: 5, rain: 0, snow: 0, wind: 9, gust: 20, windDir: 225,
      code: 3, isDay: h >= +rise.slice(0, 2) + 1 && h <= +set.slice(0, 2), cloud: 90, uv: 0.5, vis: 20000, dew: temp - 5, ...base,
    };
    edit(row, h);
    hours.push(row);
  }
  return { hours, day: { date, sunrise: `${date}T${rise}`, sunset: `${date}T${set}`, tmin, tmax, code: 3 } };
}
const forecast = (...list) => ({ fetchedAt: 0, tz: 'Europe/Brussels', hours: list.flatMap(d => d.hours), days: list.map(d => d.day) });
const D0 = '2027-01-04', D1 = '2027-01-05';
const NOW = '2027-01-04T07:00';
const on = (f, date, opts = {}) => bestWindows(f, { durationMin: 120, now: NOW, dates: [date], ...opts });
const at = (list, hhmm) => list.find(w => w.start.endsWith(`T${hhmm}`));
const agrees = w => w.verdict === (w.score >= 85 ? 'great' : w.score >= 60 ? 'good' : w.score >= 40 ? 'fair' : w.score > 10 ? 'poor' : 'no');

/* ---------- scoring ---------- */

test('a dry, 4 °C, light wind winter day is a good day', () => {
  const f = forecast(day(D0), day(D1, { tmin: 2, tmax: 4 }));
  const [w] = on(f, D1);
  assert.ok(['good', 'great'].includes(w.verdict), `${w.score} ${w.verdict}`);
  assert.deepEqual(w.hazards, []);
  assert.equal(w.reasons[0], 'Dry');
  assert.ok(w.reasons.includes('Wind 9 km/h from SW'), w.reasons.join('|'));
});

test('the afternoon wins in winter, the morning wins in summer heat', () => {
  const w = on(forecast(day(D0), day(D1, { tmin: 1.5, tmax: 7 })), D1)[0];
  assert.ok(w.start >= `${D1}T12:00` && w.start <= `${D1}T15:00`, w.start);
  const s = '2027-07-14';
  const hot = forecast(day('2027-07-13', { season: 'summer' }), day(s, { season: 'summer', tmin: 17, tmax: 33, feels: null }));
  const best = on(hot, s, { now: '2027-07-13T07:00' })[0];
  assert.ok(best.start < `${s}T10:00`, best.start);
  assert.ok(best.reasons.includes('Before the heat'));
  assert.ok(at(on(hot, s, { now: '2027-07-13T07:00' }), '14:00').score < best.score - 20);
});

test('more rain, more wind and more cold always score lower', () => {
  const score = base => on(forecast(day(D0), day(D1, base)), D1)[0].score;
  const falls = list => list.reduce((prev, base) => { const s = score(base); assert.ok(s < prev, `${JSON.stringify(base)} ${s} < ${prev}`); return s; }, 101);
  falls([{}, { rainProb: 40 }, { rainProb: 70, rain: 0.3, code: 61 }, { rainProb: 95, rain: 1.5, code: 63 }]);
  falls([{}, { wind: 22, gust: 38 }, { wind: 32, gust: 50 }, { wind: 42, gust: 65 }]);
  falls([{ tmin: 8, tmax: 12 }, { tmin: 2, tmax: 4 }, { tmin: -8, tmax: -5 }]);
});

test('steady rain is poor, and roads stay wet for a while after it', () => {
  const wet = on(forecast(day(D0), day(D1, { tmin: 6, tmax: 8, rainProb: 95, rain: 1.5, code: 63 })), D1)[0];
  assert.equal(wet.verdict, 'poor');
  assert.match(wet.reasons[0], /^Rain, about 3 mm$/);
  const after = on(forecast(day(D0), day(D1, { tmin: 6, tmax: 8 }, (r, h) => { if (h < 11) { r.rain = 1; r.rainProb = 90; r.code = 61; } })), D1);
  assert.ok(at(after, '11:00').reasons.includes('Wet roads'));
  assert.ok(at(after, '11:00').score < at(after, '14:00').score);
});

test('verdict always agrees with the score', () => {
  const kinds = [{}, { rainProb: 60, rain: 0.4, code: 61 }, { wind: 35, gust: 62 }, { code: 95 }, { tmin: -6, tmax: -1 }, { gust: null }, { code: 45, vis: 150 }, { code: 73, snow: 1 }];
  for (const k of kinds) for (const w of on(forecast(day(D0), day(D1, k)), D1)) {
    assert.ok(agrees(w), `${w.score} ${w.verdict}`);
    if (w.verdict === 'no') assert.ok(w.hazards.length && w.reasons[0] === w.hazards[0]);
  }
});

test('riding wind chill: runs feel the cold and rain less than rides', () => {
  const f = forecast(day(D0), day(D1, { rainProb: 80, rain: 0.8, code: 61 }));
  assert.ok(on(f, D1, { activity: 'run' })[0].score > on(f, D1)[0].score + 15);
});

/* ---------- hazards ---------- */

test('ice: frozen damp night blocks the morning, not the thawed afternoon', () => {
  const f = forecast(day(D0, { tmin: 2, tmax: 5 }), day(D1, { tmin: -3, tmax: 6, dew: -3 }));
  const list = on(f, D1);
  const early = at(list, '09:30');
  assert.equal(early.verdict, 'no');
  assert.match(early.hazards[0], /^Ice possible until 1\d:00$/);
  const late = at(list, '14:00');
  assert.ok(['good', 'great'].includes(late.verdict), `${late.score}`);
  assert.deepEqual(late.hazards, []);
  assert.ok(late.reasons.some(r => r.startsWith('Ice possible until')));
});

test('ice: evening rain that froze counts even when the air is above zero at the start', () => {
  const evening = day(D0, { tmin: 1, tmax: 4 }, (r, h) => { if (h >= 19) { r.rain = 1; r.code = 61; r.rainProb = 90; } if (h === 23) r.temp = 0; });
  const next = day(D1, { tmin: 1, tmax: 4 }, (r, h) => { r.dew = r.temp - 6; if (h < 8) r.temp = -1; if (h >= 8 && h < 11) r.temp = 1; });
  const w = at(on(forecast(evening, next), D1), '09:30');
  assert.equal(w.verdict, 'no');
  assert.match(w.reasons[0], /^Ice possible/);
  assert.ok(w.summary.temp > 0);
});

test('ice: yesterday from forecast.before is used for this morning', () => {
  const today = day(D1, { tmin: 1, tmax: 3 }, (r, h) => { r.dew = r.temp - 6; if (h < 8) r.temp = -1; });
  const y = day(D0, { tmin: 1, tmax: 4 }, r => { r.rain = 1; r.code = 61; });
  const now = `${D1}T07:00`;
  assert.equal(at(on({ ...forecast(today), before: y.hours }, D1, { now }), '09:30').verdict, 'no');
});

test('dry frost is colder and slower, not ice', () => {
  const dry = { tmin: -3, tmax: 2, dew: -12, cloud: 90 };
  const f = forecast(day(D0, dry), day(D1, dry), day('2027-01-06', dry));
  const w = at(on(f, '2027-01-06'), '09:30');
  assert.notEqual(w.verdict, 'no');
  assert.ok(w.reasons.includes('Frost possible'));
  assert.ok(w.score < 70);
});

test('unknown damp or unknown night temperature is not treated as safe', () => {
  const noDew = day(D1, { tmin: -3, tmax: 5, dew: undefined });
  assert.equal(at(on(forecast(day(D0), noDew), D1), '09:30').verdict, 'no');
  const noNight = day(D1, { tmin: -3, tmax: 5, dew: undefined }, (r, h) => { if (h < 9) r.temp = null; });
  assert.equal(at(on(forecast(day(D0), noNight), D1), '09:30').verdict, 'no');
});

test('freezing rain, thunder, snow, dense fog and storm gusts are a no', () => {
  const cases = [
    [{ code: 66, rain: 0.2 }, /^Freezing rain/], [{ code: 56 }, /^Freezing rain/], [{ code: 95 }, /^Thunderstorm/], [{ code: 99 }, /^Thunderstorm/],
    [{ code: 73, snow: 0.7 }, /^Snow/], [{ code: 3, snow: 0.2 }, /^Snow/], [{ code: 45, vis: 100 }, /^Dense fog, visibility 100 m/], [{ gust: 78, wind: 40 }, /^Gusts up to 78/],
  ];
  for (const [k, re] of cases) {
    const list = on(forecast(day(D0, { tmin: 5, tmax: 8 }), day(D1, { tmin: 5, tmax: 8, ...k })), D1);
    assert.ok(list.length);
    for (const w of list) {
      assert.equal(w.verdict, 'no', JSON.stringify(k));
      assert.ok(w.hazards.some(h => re.test(h)), w.hazards.join());
    }
  }
});

test('one thunder hour blocks every window that touches it and dents the neighbours', () => {
  const f = forecast(day('2027-07-13', { season: 'summer', tmin: 14, tmax: 22 }),
    day('2027-07-14', { season: 'summer', tmin: 14, tmax: 22 }, (r, h) => { if (h === 15) r.code = 95; }));
  const list = on(f, '2027-07-14', { now: '2027-07-13T07:00' });
  for (const s of ['13:30', '14:00', '15:30']) assert.equal(at(list, s).verdict, 'no', s);
  assert.equal(at(list, '13:00').hazards[0], 'Thunderstorm close by around 15:00');
  assert.ok(at(list, '13:00').score <= 55);
  assert.ok(at(list, '09:00').score > 80);
});

test('snow keeps lying after it stopped', () => {
  const f = forecast(day(D0, { tmin: -2, tmax: 0, code: 73, snow: 0.8 }), day(D1, { tmin: -2, tmax: 1 }));
  assert.ok(on(f, D1).every(w => w.verdict === 'no'));
});

test('light fog, or fog without a visibility value, is held back', () => {
  const mild = { tmin: 6, tmax: 9 };
  const thin = on(forecast(day(D0, mild), day(D1, { ...mild, code: 45, vis: 600 })), D1)[0];
  assert.ok(thin.score <= 55 && thin.verdict !== 'no');
  assert.equal(thin.hazards[0], 'Fog, visibility 600 m');
  assert.equal(on(forecast(day(D0, mild), day(D1, { ...mild, code: 45, vis: null })), D1)[0].verdict, 'poor');
});

/* ---------- missing values ---------- */

test('missing values never look like good weather', () => {
  for (const key of ['temp', 'rain', 'rainProb', 'wind', 'gust', 'code']) for (const v of [null, undefined, NaN]) {
    const w = on(forecast(day(D0, { tmin: 6, tmax: 9 }), day(D1, { tmin: 6, tmax: 9, [key]: v })), D1)[0];
    assert.ok(w.score <= 55, `${key} ${w.score}`);
    assert.ok(w.reasons.some(r => r.endsWith('missing')), key);
    if (key.startsWith('rain')) assert.ok(!w.reasons.includes('Dry'));
  }
  const two = on(forecast(day(D0), day(D1, { rain: null, rainProb: null })), D1)[0];
  assert.equal(two.verdict, 'poor');
  assert.equal(two.summary.rainMm, null);
});

test('hours without any data give no window and no hour score', () => {
  const empty = { temp: null, feels: null, rain: null, rainProb: null, wind: null, gust: null, code: null };
  const f = forecast(day(D0), day(D1, {}, (r, h) => { if (h >= 12) Object.assign(r, empty); }));
  assert.ok(on(f, D1).every(w => w.end <= `${D1}T12:00`));
  assert.equal(hourScores(f, D1)[13].score, null);
  assert.deepEqual(bestWindows(null, { durationMin: 60, now: NOW }), []);
  assert.deepEqual(on(f, D1, { durationMin: undefined }), []);
});

/* ---------- time ---------- */

test('windows stay in daylight with the margin, and are never in the past', () => {
  const f = forecast(day(D0), day(D1));
  for (const w of bestWindows(f, { durationMin: 90, now: NOW })) {
    assert.ok(w.start.slice(11) >= '09:02' && w.end.slice(11) <= '16:30', `${w.start} ${w.end}`);
  }
  assert.ok(on(f, D0, { now: `${D0}T13:10` }).every(w => w.start >= `${D0}T13:30`));
  const per = bestPerDay(f, { durationMin: 120, now: `${D0}T15:30` });
  assert.deepEqual(per.map(x => x.date), [D0, D1]);
  assert.equal(per[0].best, null);
  assert.ok(per[1].best);
});

test('a ride that only fits between the steps still gets a slot, a longer one gets none', () => {
  const f = forecast(day(D0), day(D1));
  const w = on(f, D1, { durationMin: 440 });
  assert.equal(w.length, 1);
  assert.equal(w[0].start, `${D1}T09:05`);
  assert.equal(on(f, D1, { durationMin: 480 }).length, 0);
});

test('without sun times the day flags are used, and without those there is no window', () => {
  const d = day(D1);
  d.day.sunrise = d.day.sunset = null;
  const f = forecast(day(D0), d);
  assert.ok(on(f, D1).length > 0);
  assert.ok(on(f, D1).every(w => w.start >= `${D1}T09:20` && w.end <= `${D1}T15:40`));
  d.hours.forEach(r => { r.isDay = null; });
  assert.equal(on(f, D1).length, 0);
});

test('DST day 28 March 2027: 23 hours, normal windows', () => {
  const date = '2027-03-28', mild = { season: 'spring', tmin: 6, tmax: 13 };
  const f = forecast(day('2027-03-27', mild), day(date, { ...mild, skip: [2] }), day('2027-03-29', mild));
  assert.equal(hourScores(f, date).length, 23);
  const list = on(f, date, { now: '2027-03-27T12:00', durationMin: 180 });
  assert.ok(list.length > 10);
  for (const w of list) {
    assert.equal(+w.end.slice(11, 13) * 60 + +w.end.slice(14) - +w.start.slice(11, 13) * 60 - +w.start.slice(14), 180);
    assert.ok(w.start.slice(11) >= '07:47' && w.end.slice(11) <= '19:47');
  }
});

test('hourScores gives the day ribbon, codeText plain words', () => {
  const ribbon = hourScores(forecast(day(D0), day(D1)), D1);
  assert.equal(ribbon.length, 24);
  assert.deepEqual(Object.keys(ribbon[0]), ['t', 'score', 'isDay']);
  assert.equal(ribbon[3].isDay, false);
  assert.equal(ribbon[12].isDay, true);
  assert.equal(codeText(61), 'Light rain');
  assert.equal(codeText(null), 'Unknown');
});

/* ---------- planning ---------- */

const LONG = { id: '2027-W01-long', kind: 'ride', role: 'long', min: 180, intensity: 'easy' };
const SHORT = { id: '2027-W01-short', kind: 'ride', role: 'short', min: 75, intensity: 'tempo' };
const RUN = { id: '2027-W01-run', kind: 'run', role: 'run', min: 40, intensity: 'easy' };
const WET = { rainProb: 95, rain: 1.5, code: 63 };
const MILD = { tmin: 6, tmax: 9 };
/** Monday 4 to Sunday 10 January; `special` holds changes per weekday (0 = Monday). */
const week = (special = {}, from = 0, to = 6) =>
  forecast(...Array.from({ length: to - from + 1 }, (_, i) => day(addDays(D0, from + i), { ...MILD, ...special[from + i] })));
const daysOf = plan => plan.map(p => (p.window ? (Date.parse(`${p.window.date}T00:00Z`) - Date.parse(`${D0}T00:00Z`)) / 864e5 : null));

test('planWeek: long ride in the weekend, one a day, rest around hard days, input order', () => {
  const plan = planWeek(week(), [LONG, SHORT, RUN], { now: NOW });
  assert.deepEqual(plan.map(p => p.session), [LONG, SHORT, RUN]);
  const [l, s, r] = daysOf(plan);
  assert.ok(l >= 5);
  assert.ok(l - s >= 2);
  assert.equal(new Set([l, s, r]).size, 3);
  assert.deepEqual(planWeek(week(), [LONG, SHORT, RUN], { now: NOW }), plan);
});

test('planWeek: long ride picks the better weekend day, and stays there when it is only fair', () => {
  assert.equal(daysOf(planWeek(week({ 5: WET }), [LONG, SHORT, RUN], { now: NOW }))[0], 6);
  const fair = { rainProb: 45, rain: 0.1, wind: 20 };
  assert.ok(daysOf(planWeek(week({ 5: fair, 6: fair }), [LONG, SHORT, RUN], { now: NOW }))[0] >= 5);
});

test('planWeek: long ride moves to a weekday only when both weekend days are bad', () => {
  assert.ok(daysOf(planWeek(week({ 5: WET, 6: { code: 95 } }), [LONG, SHORT, RUN], { now: NOW }))[0] < 5);
  const all = Object.fromEntries([0, 1, 2, 3, 4, 5, 6].map(i => [i, WET]));
  assert.ok(daysOf(planWeek(week(all), [LONG], { now: NOW }))[0] >= 5);
});

test('planWeek: the run takes the wet day, the ride the dry one', () => {
  const storm = { code: 95 };
  const special = { 0: storm, 1: WET, 2: storm, 4: storm, 6: storm };
  const [l, s, r] = daysOf(planWeek(week(special), [LONG, SHORT, RUN], { now: NOW }));
  assert.ok(l >= 5);
  assert.equal(s, 3);
  assert.equal(r, 1);
});

test('planWeek: nothing before now, null when unsafe or outside the forecast', () => {
  const late = planWeek(week(), [LONG, SHORT, RUN], { now: '2027-01-08T14:00' });
  assert.ok(late.every(p => !p.window || p.window.start >= '2027-01-08T14:00'));
  assert.equal(late.filter(p => p.window).length, 3);
  const storm = Object.fromEntries([0, 1, 2, 3, 4, 5, 6].map(i => [i, { code: 95 }]));
  assert.ok(planWeek(week(storm), [LONG, SHORT, RUN], { now: NOW }).every(p => p.window === null));
  // The weekend is not in the forecast yet: wait for it.
  const [l, s] = daysOf(planWeek(week({}, 0, 3), [LONG, SHORT, RUN], { now: NOW }));
  assert.equal(l, null);
  assert.notEqual(s, null);
  const next = { ...LONG, id: '2027-W05-long' };
  assert.equal(planWeek(week(), [next], { now: NOW })[0].window, null);
});

/* ---------- fetching ---------- */

const realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; mock.timers.reset(); });
const reply = (body, status = 200) => async () => ({ ok: status < 400, status, json: async () => body });

/** What Open-Meteo sends around 28 March 2027: unix times, days cut at the old UTC offset. */
function apiAnswer() {
  const t0 = Date.UTC(2027, 2, 26, 23) / 1000; // 27 March 00:00 in Belgium
  const time = Array.from({ length: 72 }, (_, i) => t0 + i * 3600);
  const fill = v => time.map(() => v);
  const hourly = {
    time, temperature_2m: fill(9), apparent_temperature: fill(7), dew_point_2m: fill(4), soil_temperature_0cm: fill(8),
    precipitation_probability: fill(5), rain: fill(0), showers: fill(0), snowfall: fill(0), wind_speed_10m: fill(10),
    wind_gusts_10m: fill(20), wind_direction_10m: fill(200), weather_code: fill(2), is_day: fill(1), cloud_cover: fill(40), uv_index: fill(1), visibility: fill(20000),
  };
  hourly.rain[13] = 0.6; hourly.showers[13] = 0.2; hourly.weather_code[13] = 61; hourly.precipitation_probability[13] = 80;
  hourly.temperature_2m[20] = null;
  const d = [0, 1, 2].map(i => t0 + i * 86400);
  return { timezone: 'Europe/Brussels', utc_offset_seconds: 3600, hourly,
    daily: { time: d, sunrise: d.map(x => x + 6.45 * 3600), sunset: d.map(x => x + 19.1 * 3600), temperature_2m_min: [5, 5, 5], temperature_2m_max: [12, 12, 12], weather_code: [2, 2, 2] } };
}

test('fetchForecast: local clock across the DST change, rain on the hour it falls in', async () => {
  mock.timers.enable({ apis: ['Date'], now: Date.UTC(2027, 2, 27, 9) });
  let asked;
  globalThis.fetch = async url => { asked = new URL(url); return reply(apiAnswer())(); };
  const f = await fetchForecast({ lat: 50.8798, lon: 4.7005 });
  assert.equal(asked.origin + asked.pathname, 'https://api.open-meteo.com/v1/forecast');
  assert.equal(asked.searchParams.get('latitude'), '50.88');
  assert.deepEqual(f.days.map(d => d.date), ['2027-03-27', '2027-03-28', '2027-03-29']);
  assert.equal(f.days[0].sunrise, '2027-03-27T06:27');
  assert.equal(f.days[1].sunrise, '2027-03-28T07:27');
  const sunday = f.hours.filter(h => h.t.startsWith('2027-03-28')).map(h => h.t.slice(11));
  assert.equal(sunday.length, 23);
  assert.ok(!sunday.includes('02:00'));
  const h = t => f.hours.find(x => x.t === `2027-03-27T${t}`);
  assert.equal(h('12:00').rain, 0.8);
  assert.equal(h('12:00').code, 61);
  assert.equal(h('13:00').rain, 0);
  assert.equal(h('13:00').code, 2);
  assert.equal(h('20:00').temp, null);
});

test('fetchForecast: yesterday goes to `before`, not into the days', async () => {
  mock.timers.enable({ apis: ['Date'], now: Date.UTC(2027, 2, 28, 9) });
  globalThis.fetch = reply(apiAnswer());
  const f = await fetchForecast({ lat: 50.88, lon: 4.7 });
  assert.equal(f.days[0].date, '2027-03-28');
  assert.equal(f.hours[0].t, '2027-03-28T00:00');
  assert.equal(f.before.length, 24);
});

test('fetchForecast: clear errors', async () => {
  const fails = (code, opts = { lat: 50.88, lon: 4.7 }) => assert.rejects(fetchForecast(opts), e => e.code === code && e.message.length > 10);
  await fails('place', { lat: null, lon: 4.7 });
  await fails('place', { lat: 99, lon: 4.7 });
  globalThis.fetch = reply({}, 429); await fails('limit');
  globalThis.fetch = reply({}, 503); await fails('server');
  globalThis.fetch = reply({ hourly: {} }); await fails('data');
  globalThis.fetch = async () => ({ ok: true, status: 200, json: async () => { throw new SyntaxError('x'); } }); await fails('data');
  globalThis.fetch = async () => { throw new TypeError('Failed to fetch'); }; await fails('network');
});

test('fetchForecast: 12 s timeout, and a cancel by the caller stays a cancel', async () => {
  const hang = (url, { signal }) => new Promise((_, no) => {
    const stop = () => no(new DOMException('Aborted', 'AbortError'));
    if (signal.aborted) stop(); else signal.addEventListener('abort', stop);
  });
  globalThis.fetch = hang;
  mock.timers.enable({ apis: ['setTimeout'] });
  let done = false;
  const slow = fetchForecast({ lat: 50.88, lon: 4.7 }).catch(e => { done = true; return e; });
  mock.timers.tick(11999);
  await Promise.resolve();
  assert.equal(done, false);
  mock.timers.tick(1);
  assert.equal((await slow).code, 'timeout');
  const ctl = new AbortController();
  const cancelled = assert.rejects(fetchForecast({ lat: 50.88, lon: 4.7, signal: ctl.signal }), { name: 'AbortError' });
  ctl.abort();
  await cancelled;
});

test('planWeek: two long days land next to each other in the weekend', () => {
  const SECOND = { id: '2027-W01-second', kind: 'ride', role: 'second', min: 150, intensity: 'easy' };
  const [l, s, r] = daysOf(planWeek(week(), [LONG, SECOND, RUN], { now: NOW }));
  assert.deepEqual([l, s], [5, 6]); assert.ok(r < 5);
});
test('planWeek: a session with a date stays on that date', () => {
  const p = planWeek(week(), [{ id: '2027-W01-day1', kind: 'ride', role: 'trip', min: 180, intensity: 'easy', date: '2027-01-08' }], { now: NOW });
  assert.equal(p[0].window.date, '2027-01-08');
});
