import { fetchForecast, bestWindows, bestPerDay, planWeek, hourScores, codeText } from './weather.js';
import { makeLoops, makeClimbLoops, usesClosed, toGPX } from './routes.js';
import { steps, summary, placeBlocks, kindOf, climbMin, CLIMBS } from './training.js';
import { DRINKS, GELS, fuelPlan } from './fuel.js';
import { CATALOG, recommend, water } from './kit.js';
import { weekFor as planWeekFor, allWeeks, TRIP_FROM, TRIP_TO } from './plan.js';
import { suggest, locate, addressAt } from './places.js';
import { roadworks, worksOn, sameOnce } from './works.js';
import { decode, knownRoads, familiar, climbsOn } from './history.js';

/* ---------- saved on this phone only ---------- */
const KEY = 'ritje';
const blank = { start: null, coldness: 0, bottles: [500, 750], speed: 25, summer: null, ftp: null, hrmax: null, wardrobe: [], done: {}, forecast: null, routes: null, rides: [], climbs: [], stravaAt: null, showRides: true, trip: null, theme: 'dark', kept: [], drink: '6d', gel: '6d', ownDrink: { name: '', carbs: 60, ml: 500 }, ownGel: { name: '', carbs: 25 }, closed: [], showShut: true };
const S = Object.assign({}, blank, load());
function load() { try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch { return {}; } }
function save() {
  try { localStorage.setItem(KEY, JSON.stringify(S)); }
  catch { S.routes = null; S.kept = []; try { localStorage.setItem(KEY, JSON.stringify(S)); } catch { toast('This phone could not save your changes'); } }
}

/* ---------- state that may be forgotten ---------- */
const U = { tab: 'ride', pick: null, day: null, startAt: null, km: 35, min: {}, route: 0, busy: '', err: '', wxErr: '', wxBusy: false, group: null, from: null, list: [] };
let abort = null, lastFetch = 0;

/* ---------- helpers ---------- */
const $ = (q, el = document) => el.querySelector(q);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const p2 = n => String(n).padStart(2, '0');
const nowLocal = () => { const d = new Date(); return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}T${p2(d.getHours())}:${p2(d.getMinutes())}`; };
const today = () => nowLocal().slice(0, 10);
const asDate = s => { const [y, m, d] = s.slice(0, 10).split('-').map(Number); return new Date(y, m - 1, d, 12); };
const plus = (s, n) => { const d = asDate(s); d.setDate(d.getDate() + n); return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`; };
const dayName = (s, o = { weekday: 'long' }) => asDate(s).toLocaleDateString('en-GB', o);
const relDay = s => s === today() ? 'today' : s === plus(today(), 1) ? 'tomorrow' : s >= plus(today(), 7) ? dayName(s, { weekday: 'long', day: 'numeric', month: 'long' }).replace(',', '') : dayName(s);
const onDay = s => /^to/.test(relDay(s)) ? relDay(s) : 'on ' + relDay(s);
const round = (v, unit = '') => v == null || !Number.isFinite(+v) ? '–' : Math.round(v) + unit;
const age = () => (Date.now() - S.forecast.fetchedAt) / 36e5; // hours
const hm = s => s.slice(11, 16);
const origin = () => U.from || S.start; // the pin on the map, or home
const pace = () => [11, 12, 1, 2, 3].includes(+today().slice(5, 7)) ? S.speed : S.summer || S.speed;
const mins = t => { const [h, m] = t.split(':').map(Number); return h * 60 + m; };
const dur = m => { m = Math.round(m); return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h${m % 60 ? ' ' + p2(m % 60) : ''}`; };
const cap = s => s.charAt(0).toUpperCase() + s.slice(1);
const litre = ml => ml >= 1000 ? `${(ml / 1000).toFixed(ml % 1000 ? 1 : 0)} L` : `${Math.round(ml)} ml`;
const compass = d => ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'][Math.round(((d % 360) + 360) % 360 / 45) % 8];
const typeOf = t => CATALOG.find(c => c.type === t);
const label = t => typeOf(t)?.label || cap(String(t).replace(/[-_]/g, ' '));
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
let toastT; function toast(m) { const t = $('#toast'); t.textContent = m; t.classList.add('on'); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('on'), 3200); }

/* ---------- what are we riding? ---------- */
const trip = () => S.trip && !S.trip.off ? S.trip : null;
const weekFor = d => planWeekFor(d, trip());
function week() { const w = weekFor(today()); return w?.before ? weekFor(w.starts) : w; }
function choices() {
  const open = (week()?.sessions || []).filter(s => !S.done[s.id] && s.role !== 'trip'); // a trip day is not a loop from home
  return [...open, { id: 'free', kind: 'ride', role: 'free', title: 'Extra ride', detail: 'Easy, for fun.', intensity: 'easy', hills: 'flat' }];
}
function current() {
  const c = choices();
  if (!U.pick || !c.some(s => s.id === U.pick)) U.pick = (weekFor(today())?.before ? c.at(-1) : [...c].sort((a, b) => rank(a) - rank(b))[0]).id;
  const s = { ...c.find(x => x.id === U.pick) };
  if (s.kind === 'ride') {
    const planned = s.id === 'free' ? null : { km: s.km, min: s.min };
    s.km = U.min[s.id] ?? planned?.km ?? U.km;
    s.min = planned ? Math.round(planned.min * s.km / planned.km) : Math.round(s.km / pace() * 60);
  }
  return s;
}
function rank(s) { // the session whose best moment comes first
  const w = S.forecast && plannedSlots().find(x => x.session.id === s.id)?.window;
  return s.id === 'free' ? 8e15 : w ? asDate(w.date).getTime() : 9e15;
}
const inWeek = (s, d) => { const m = week()?.monday; return s.id === 'free' || !m || (d >= m && d <= plus(m, 6)); };
const weekCovered = () => { const m = week()?.monday; return !!m && S.forecast?.days.at(-1)?.date >= plus(m, 6); };
let slotMemo = { k: '' };
function plannedSlots() {
  const wk = week(); if (!S.forecast || !wk?.sessions) return [];
  const open = wk.sessions.filter(s => !S.done[s.id] && s.role !== 'trip'), k = S.forecast.fetchedAt + nowLocal().slice(0, 15) + open.map(s => s.id);
  if (slotMemo.k !== k) slotMemo = { k, v: planWeek(S.forecast, open, { now: nowLocal() }) };
  return slotMemo.v;
}

/* ---------- weather ---------- */
const far = () => { const n = S.forecast?.near, o = origin(); return !!n && Math.abs(o.lat - n[0]) + Math.abs(o.lon - n[1]) > .07; };
const stale = () => !S.forecast || Date.now() - S.forecast.fetchedAt > 30 * 6e4 || far();
async function weather(force) {
  if (!S.start || U.wxBusy || (!force && (!stale() || (Date.now() - lastFetch < 6e4 && !far())))) return;
  U.wxBusy = true; U.wxErr = ''; lastFetch = Date.now(); if (!S.forecast) draw();
  const at = origin();
  try {
    const f = await fetchForecast({ lat: +at.lat.toFixed(2), lon: +at.lon.toFixed(2) });
    if (origin() === at) { f.near = [at.lat, at.lon]; S.forecast = f; save(); }
  } catch (e) { U.wxErr = navigator.onLine === false ? 'You are offline.' : 'The forecast could not be loaded.'; }
  U.wxBusy = false;
  if (origin() !== at) return weather(true); // the start point changed meanwhile
  redraw();
}

/* ---------- ride tab ---------- */
function rideView() {
  if (!S.start) return welcome();
  if (!S.forecast) return `<div class="sign" style="min-height:60vh"><h1>${U.wxErr ? 'No forecast yet' : 'Checking the weather…'}</h1><p>${esc(U.wxErr)}</p>${U.wxErr ? '<div class="row" style="padding-bottom:24px"><button class="btn alt" data-act="reload">Try again</button></div>' : ''}</div>`;
  const s = current(), f = S.forecast, now = nowLocal();
  const per = bestPerDay(f, { durationMin: s.min, activity: s.kind, now }).filter(d => d.date >= today());
  const slot = plannedSlots().find(x => x.session.id === s.id)?.window;
  const top = slot && per.some(d => d.date === slot.date && d.best && d.best.verdict !== 'no') ? slot.date
    : per.filter(d => d.best && d.best.verdict !== 'no' && inWeek(s, d.date)).sort((a, b) => value(b) - value(a))[0]?.date;
  const day = per.some(d => d.date === U.day) ? U.day : top ;
  const all = day ? bestWindows(f, { durationMin: s.min, activity: s.kind, now, dates: [day] }) : [];
  const w = all.find(x => x.start === U.startAt) || all[0] || null;
  const isRun = s.kind === 'run';
  return `<div class="sign">
    ${choices().length > 1 ? `<div class="seg" role="group" aria-label="Session">${choices().map(c => `<button data-act="pick" data-id="${esc(c.id)}" aria-pressed="${c.id === s.id}" aria-label="${esc(c.title)}">${{ long: 'Long', second: 'Day 2', short: 'Short', run: 'Run' }[c.role] || 'Extra'}</button>`).join('')}</div>` : ''}
    ${headline(w, s, day, day === top)}
    ${day ? ribbon(f, day, w) : ''}
    <div class="days" role="group" aria-label="Day">${per.map(d => `<button class="${d.best?.verdict || 'no'}" data-act="day" data-d="${d.date}" aria-pressed="${d.date === day}" aria-label="${dayName(d.date)}, ${d.best ? d.best.verdict + ' for riding' : 'no daylight slot'}">${d.date === today() ? 'Today' : dayName(d.date, { weekday: 'short' })}<b>${+d.date.slice(8)}</b><u></u></button>`).join('')}</div>
  </div>
  ${old()}
  ${s.min ? training(s, w) : ''}
  ${w ? facts(w, s, all) : ''}
  ${isRun ? '' : size(s, w)}
  ${isRun || !w ? '' : routeCard(s, w)}
  ${w ? wear(w, s) + drink(w, s) : ''}`;
}
const value = d => d.best.score + ([0, 6].includes(asDate(d.date).getDay()) ? 8 : 0);
function headline(w, s, day, best) {
  const what = `${s.title}, ${s.km ? `${s.km} km, ` : ''}about ${dur(s.min)}.`;
  if (!w && !day && s.id === 'free') return '<h1>No safe moment to ride yet</h1><p>Every day in this forecast is unsafe or too short on daylight. Tap a day to see why.</p>';
  if (!w) return `<h1>${day ? `Not enough daylight ${onDay(day)}` : s.id !== 'free' && !weekCovered() ? 'No good moment in the forecast yet' : 'No good moment left this week'}</h1><p>Pick another day below${s.kind === 'ride' ? ' or make the ride shorter' : ''}.</p>`;
  if (age() > 24) return `<h1>This forecast is too old to trust</h1><p>Connect to the internet and refresh the weather before you go.</p>`;
  if (w.verdict === 'no') return `<h1>Don't go out ${onDay(w.date)}</h1><p>${esc(w.hazards[0] || w.reasons[0] || 'The weather is not safe enough.')}</p>`;
  const sure = ['great', 'good'].includes(w.verdict) && !w.hazards.length && !notes(w).some(n => /^(ice|frost|snow)|missing/i.test(n)) && age() < 6;
  const verb = w.verdict === 'poor' ? 'Better not' : sure && best ? 'Go' : sure ? 'You can also go' : 'With care, you could go';
  return `<h1>${verb} ${w.verdict === 'poor' ? onDay(w.date) : `${relDay(w.date)} at ${hm(w.start)}`}</h1><p>${esc(what)}</p>`;
}
// everything the forecast says that the numbers on screen don't already show
const notes = w => w.reasons.filter(r => !w.hazards.includes(r) && !/^(Dry$|Wind \d|-?\d+ °C|Warmest|Before the heat|\d+% chance|Rain, about)/.test(r));
function ribbon(f, day, w) {
  const d = f.days.find(x => x.date === day), hrs = hourScores(f, day).filter(h => +h.t.slice(11, 13) >= 6 && +h.t.slice(11, 13) <= 21);
  if (!hrs.length || !d?.sunrise || !d?.sunset) return '';
  const inW = t => w && t.slice(0, 16) < w.end && mins(hm(t)) + 60 > mins(hm(w.start));
  return `<div class="day"><div class="hours">${hrs.map(h => `<button data-act="hour" data-t="${h.t}" class="${h.isDay ? '' : 'night'} ${inW(h.t) ? 'in' : ''}" aria-label="Start around ${hm(h.t)}, ${h.score == null ? "no data" : "score " + Math.round(h.score)}"><i style="height:${h.isDay ? Math.max(5, h.score ?? 5) : 5}%"></i></button>`).join('')}</div>
    <div class="ticks" aria-hidden="true">${hrs.map((h, i) => `<span>${i % 3 ? '' : hm(h.t)}</span>`).join('')}</div>
    <p class="soft">Taller is better. Light from ${hm(d.sunrise)} to ${hm(d.sunset)}.</p></div>`;
}
function old() {
  const m = Math.round((Date.now() - S.forecast.fetchedAt) / 6e4);
  return m > 60 || U.wxErr ? `<section><p class="bad">${esc(U.wxErr)} This forecast is ${dur(m)} old.</p><button class="txt" data-act="reload">Refresh weather</button></section>` : '';
}
function facts(w, s, all) {
  const m = w.summary, byTime = [...all].sort((a, b) => a.start < b.start ? -1 : 1), i = byTime.findIndex(x => x.start === w.start);
  return `<section><div class="head"><h2>${esc(cap(codeText(m.code)))}</h2>
    <div class="step"><button data-act="shift" data-t="${byTime[i - 1]?.start || ''}" ${i > 0 ? '' : 'disabled'} aria-label="Start earlier">−</button><b>${hm(w.start)}</b><button data-act="shift" data-t="${byTime[i + 1]?.start || ''}" ${byTime[i + 1] ? '' : 'disabled'} aria-label="Start later">+</button></div></div>
    <div class="facts"><div><b>${round(m.temp, '°')}</b><small>feels ${round(m.feelsMin ?? m.feels, '°')}</small></div>
    <div><b>${round(m.rainProb, '%')}</b><small>rain, ${m.rainMm == null ? '–' : (+m.rainMm).toFixed(1)} mm</small></div>
    <div><b>${round(m.wind)} <svg viewBox="0 0 20 20" style="transform:rotate(${(+m.windDir || 0) + 180}deg)" aria-hidden="true"><path d="M10 1l6 9h-4v9H8v-9H4z" fill="currentColor"/></svg></b><small>km/h${m.windDir == null ? '' : ` from ${compass(m.windDir)}`}${m.gust != null && m.gust >= 35 ? `, gusts ${Math.round(m.gust)}` : ''}</small></div></div>
    ${w.hazards.length || notes(w).length ? `<div class="warn">${[...w.hazards, ...notes(w)].map(h => `<p>${esc(h)}</p>`).join('')}</div>` : ''}
    <p class="soft" style="margin-top:12px">Back by ${hm(w.end)}.</p></section>`;
}
/* ---------- the training itself ---------- */
const placed = new WeakMap();
/** Where the blocks fit best on this route. */
function fit(s, r) {
  if (!r || kindOf(s) !== 'tempo') return null;
  let m = placed.get(r); const k = s.min + '|' + s.km; if (!m || m.k !== k) placed.set(r, m = { k, v: placeBlocks(r.coords, { ...s, km: r.km, min: Math.round(s.min * r.km / s.km) }) });
  return m.v;
}
function stepsFor(s, r) { // on the chosen route when there is one
  const real = r && kindOf(s) !== 'run' && !r.climb ? { ...s, km: r.km, min: Math.round(s.min * r.km / s.km) } : s;
  return steps(real, { ftp: S.ftp, shift: fit(s, r)?.shift || 0, climb: r?.climb || null });
}
const watts = x => !x.watts ? '' : x.watts[0] ? x.watts[0] + '–' + x.watts[1] + ' W' : 'under ' + x.watts[1] + ' W';
function training(s, w) {
  const r = w && s.kind === 'ride' ? chosen(s, w).r : null, list = stepsFor(s, r), kind = kindOf(s), total = list.reduce((a, x) => a + x.min, 0), f = fit(s, r);
  const beat = S.hrmax && { easy: [.65, .77], run: [.65, .77], tempo: [.82, .88], climb: [.88, .94] }[kind].map(z => Math.round(S.hrmax * z)).join('–');
  const feel = { easy: 'You can talk in full sentences the whole ride.', run: 'You can talk in full sentences the whole run.', tempo: 'In the blocks you can only say short sentences.', climb: 'On the climbs you can only say a few words.' }[kind];
  const hills = kind === 'easy' && s.hills === 'rolling' && S.ftp ? ' On climbs stay under ' + Math.round(S.ftp * .9 / 5) * 5 + ' W.' : '';
  return '<section><div class="head"><h2>Training</h2><span class="soft">' + dur(total) + '</span></div>'
    + '<div class="work" aria-hidden="true">' + list.map(x => '<i class="' + (x.hard ? 'hard' : x.type) + '" style="flex:' + x.min + ';height:' + Math.round((x.share[0] ? (x.share[0] + x.share[1]) / 2 : x.share[1] * .85) * 90) + '%"></i>').join('') + '</div>'
    + '<ul class="plan">' + summary(list).map(x => '<li' + (x.hard ? ' class="hard"' : '') + '><span>' + (x.times > 1 ? x.times + ' × ' : '') + String(x.min).replace('.5', '½') + ' min</span><b>' + esc(x.name) + '</b><em>' + watts(x) + '</em></li>').join('') + '</ul>'
    + (f && r ? '<p class="soft">On ' + esc(r.name) + ': ' + list.filter(x => x.hard).map((x, i) => 'block ' + (i + 1) + ' from km ' + Math.round(x.km[0]) + ' to ' + Math.round(x.km[1])).join(', ') + (f.turns ? ', with ' + f.turns + ' sharp corner' + (f.turns > 1 ? 's' : '') : ', no sharp corners') + '.</p>' : '')
    + '<p class="soft">' + feel + (beat ? ' ' + (kind === 'tempo' || kind === 'climb' ? 'Heart rate in the hard parts' : 'Heart rate') + ' ' + beat + '.' : '') + hills + '</p>'
    + (s.kind === 'ride' && !S.ftp ? '<p class="soft">Add your FTP in Settings to see this in watts.</p>' : '') + '</section>';
}
function size(s, w) {
  const shorter = w && (w.summary.wind > 30 || (w.summary.feelsMin ?? w.summary.feels) < -2 || w.verdict === 'poor') ? Math.max(20, Math.round(s.km * .75 / 5) * 5) : null;
  return `<section><div class="head" style="align-items:center;margin:0"><h2>Distance</h2><div class="step"><button data-act="km" data-n="-5" aria-label="5 km less" ${s.km <= 15 ? 'disabled' : ''}>−</button><b>${s.km} km</b><button data-act="km" data-n="5" aria-label="5 km more" ${s.km >= 160 ? 'disabled' : ''}>+</button></div></div>
  ${shorter && shorter < s.km ? `<p class="soft" style="margin-top:10px">Tough conditions. ${shorter} km is enough for the same training effect.</p><button class="txt" data-act="setkm" data-n="${shorter}">Make it ${shorter} km</button>` : ''}</section>`;
}

/* ---------- route ---------- */
const routeKey = (s, w) => (kindOf(s) === 'climb' ? 'climb|' : '') + ['water', origin().lat.toFixed(4), origin().lon.toFixed(4), s.km, s.hills, w.summary.windDir == null ? '-' : Math.round(w.summary.windDir / 45) % 8].join('|');
const LINES = { light: ['#0b4a99', '#d0460a', '#5a6872', '#7d3c98', '#ffffff'], dark: ['#62b0ff', '#ff8b4d', '#98a4ad', '#b48ad0', '#101316'] };
let [FIRST, SECOND, OTHER, PAST, EDGE] = LINES[document.documentElement.dataset.theme] || LINES.dark;
const SIGN = '<svg viewBox="0 0 60 54" aria-hidden="true"><path d="M30 5L55.5 49H4.5Z" fill="#fff" stroke="#bd1620" stroke-width="7" stroke-linejoin="round"/><path d="M15 45.5H43.5V32Z" fill="#11212c"/></svg>';
let known = null, knownFrom = null; const extra = new WeakMap();
/** What your own rides and climbs say about a route. */
function mine(r) {
  if (knownFrom !== S.rides) { knownFrom = S.rides; known = knownRoads(S.rides.map(x => decode(x.line))); }
  let e = extra.get(r);
  if (!e || e.rides !== S.rides || e.from !== S.climbs) extra.set(r, e = { rides: S.rides, from: S.climbs, known: familiar(r.coords, known), climbs: climbsOn(r.coords, S.climbs) });
  return e;
}
function chosen(s, w) {
  const key = routeKey(s, w), list = (S.routes?.key === key ? S.routes : (S.kept || []).find(x => x.key === key))?.list || [];
  return { list, r: list[Math.min(U.route, list.length - 1)] };
}
const fullKm = r => r.km + (r.extraKm || 0), fullUp = r => Math.round(r.ascent + (r.climb && r.extraKm ? (CLIMBS - 1) * r.climb.up : 0));
function routeCard(s, w) {
  const { list, r } = chosen(s, w), kind = kindOf(s); U.list = list; checkWorks(w); U.dots = worksNow(w)?.list?.filter(x => x.kind === 'shut') || []; U.marks = r && kind === 'tempo' ? stepsFor(s, r).filter(x => x.hard).map(x => x.km[0]) : [];
  const swatch = (c, text) => '<span><i style="background:' + c + '"></i>' + text + '</span>', e = r && mine(r), calmRest = r ? Math.max(0, r.calmPct - r.bikePathPct) : 0;
  return `<section><div class="head"><h2>${r ? esc(r.name) : 'Route'}</h2>${r ? `<span class="soft">${fullKm(r).toFixed(0)} km, ${fullUp(r)} m up</span>` : ''}</div>
    ${r ? '' : `<p class="soft" style="margin:-4px 0 14px">${kind === 'climb' ? 'Loops over your own climbs, long enough for ' + CLIMBS + ' repeats, on calm paved roads' : `A paved ${s.hills === 'rolling' ? 'loop with some hills' : 'flat loop'} on calm roads and bike paths${kind === 'tempo' ? ', with room for your blocks' : ''}`}${w.summary.windDir == null ? '' : `, into the ${compass(w.summary.windDir)} wind first`}.</p>`}
    <div id="map"></div>
    <div class="key maplegend">${r ? swatch(FIRST, 'First half') + swatch(SECOND, 'Second half') + (list.length > 1 ? swatch(OTHER, 'Other routes') : '') : ''}${S.rides.length ? `<button data-act="rides" aria-pressed="${S.showRides}"><i style="background:${PAST}"></i>${S.showRides ? 'Hide' : 'Show'} my past rides</button>` : ''}${worksNow(w)?.list ? `<button data-act="shutdots" aria-pressed="${S.showShut}"><i class="dot"></i>${S.showShut ? 'Hide' : 'Show'} closed streets</button>` : ''}</div>
    <p class="soft" style="margin-top:8px">Starts at ${esc(origin().name || 'the pin')}. Drag the pin to start somewhere else.</p>
    ${closedRoads()}
    ${U.from ? '<div class="row" style="margin:10px 0 0"><button class="btn alt" data-act="home">Back to my start</button><button class="btn alt" data-act="keep">Always start here</button></div>' : ''}
    ${U.err ? `<p class="bad" style="margin-top:12px">${esc(U.err)}</p>` : ''}
    ${U.busy ? `<p id="busy" style="margin-top:14px" role="status">${esc(U.busy)}</p><p class="soft">The free route server can take a minute or two. You can look around the app meanwhile.</p>` : ''}
    <div class="row">${r ? '<button class="btn" data-act="garmin">Send to Garmin</button>' : ''}${U.busy ? '<button class="btn alt" data-act="stop">Stop</button>' : `<button class="btn ${r ? 'alt' : ''}" data-act="route">${r ? 'New routes' : 'Find 3 routes for this ride'}</button>`}</div>
    ${list.length > 1 ? `<div class="alts" role="group" aria-label="Routes">${list.map((x, i) => `<button data-act="alt" data-i="${i}" aria-pressed="${x === r}"><b>${fullKm(x).toFixed(0)} km</b><small>${x.climb ? esc(x.climb.name) : `${fullUp(x)} m up`}<br>${kind === 'tempo' ? `${fit(s, x).turns} corner${fit(s, x).turns === 1 ? '' : 's'}` : `${Math.round(x.calmPct)}% calm`}</small></button>`).join('')}</div>` : ''}
    ${r?.climb && r.extraKm ? `<p style="margin-top:14px">Ride up ${CLIMBS} times and roll back down in between, starting at km ${r.climb.km.toFixed(0)}. The route itself goes over it once, so do the extra ${CLIMBS - 1} there. That adds ${r.extraKm.toFixed(0)} km.</p>` : ''}
    ${r ? `<p style="margin-top:14px">${esc(r.why)}${e.known == null ? '' : ` About ${e.known}% follows roads from your past rides.`}</p>
    ${e.climbs.length ? `<ul class="climbs">${e.climbs.map(c => `<li>${SIGN}<b>${esc(c.name)}</b> ${c.steep}% at its steepest, after ${c.km.toFixed(0)} km</li>`).join('')}</ul>` : ''}
    <div class="mix" aria-hidden="true"><i class="a" style="width:${r.bikePathPct}%"></i><i class="b" style="width:${calmRest}%"></i></div>
    <div class="key">${swatch('var(--calm)', Math.round(r.bikePathPct) + '% bike path') + swatch('var(--calm2)', Math.round(calmRest) + '% other calm road') + swatch('var(--fill2)', Math.round(100 - r.calmPct) + '% busier')}</div>
    ${hill(r, e.climbs)}<p class="soft">${Math.round(r.pavedPct)}% confirmed paved. ${esc(r.windNote)}</p>
    ${r.warnings?.length ? `<div class="warn">${r.warnings.map(x => `<p>${esc(x)}</p>`).join('')}</div>` : ''}${worksCard(r, w)}` : ''}</section>`;
}
function closedRoads() {
  if (U.marking) return '<div class="tip" role="status"><p><b>Tap the closed road on the map.</b> Tap the exact spot where you can’t get through.</p><div class="row"><button class="btn alt" data-act="mark">Cancel</button></div></div>';
  const names = [...new Set(S.closed.map(c => c.name))];
  const until = n => { const c = S.closed.find(x => x.name === n && x.until); return c ? ' until ' + endDay(c.until) : ''; };
  return `${names.length ? `<ul class="shutlist">${names.map(n => `<li><i class="shut"></i><span>${esc(n)} is closed${until(n)}</span><button data-act="reopen" data-n="${esc(n)}">Open again</button></li>`).join('')}</ul>` : ''}<button class="textbtn" data-act="mark">${names.length ? 'Another road closed?' : 'Road closed?'}</button>`;
}
/** A tap on the map while marking: snaps to a route under the finger, otherwise asks to zoom in first. */
async function markClosed(at) {
  let spot = null, near = 30; const f = map.project(at); // project() does not round, a pixel can be 100 m
  for (const r of U.list) for (let i = 1; i < r.coords.length; i++) {
    const q = L.LineUtil.closestPointOnSegment(f, map.project(r.coords[i - 1].slice(0, 2)), map.project(r.coords[i].slice(0, 2))), d = f.distanceTo(q);
    if (d < near) { near = d; spot = map.unproject(q); }
  }
  if (!spot && map.getZoom() < 17) { map.setView(at, 17); toast('Now tap exactly on the road'); return; }
  spot = (spot || at).wrap(); const o = origin();
  if (map.distance([o.lat, o.lon], spot) < 60) { toast('That is right at your start. Drag the pin to another street instead.'); return; }
  abort?.abort(); U.marking = false; const c = { lat: +spot.lat.toFixed(5), lon: +spot.lng.toFixed(5), name: 'This road' }; S.closed = [...S.closed, c].slice(-60); dropClosed(); draw();
  const name = await addressAt(c.lat, c.lon), street = name && name.split(',')[0].replace(/\s+\d+\S*$/, ''); if (street) { c.name = street; save(); redraw(); }
}
/** Leaves out a stretch of works that the official register knows about, until the works are done. */
async function goAround(h) {
  abort?.abort(); const o = origin(), until = String(h.until || '').slice(0, 10), add = h.spots.filter(p => map.distance([o.lat, o.lon], [p.lat, p.lon]) > 60).slice(0, 12).map(p => ({ lat: +p.lat.toFixed(5), lon: +p.lon.toFixed(5), name: 'Road works', ...(isDay(until) ? { until } : {}) }));
  if (!add.length) { toast('That is right at your start, so there is no way around it.'); return; }
  S.closed = [...S.closed, ...add].slice(-60); dropClosed(); draw(); const m = add[add.length >> 1], name = await addressAt(m.lat, m.lon), street = name && name.split(',')[0].replace(/\s+\d+\S*$/, '');
  if (street) { for (const c of add) c.name = street; save(); redraw(); }
}
/* ---------- closed streets and works from the official register ---------- */
const endDay = s => dayName(s, { day: 'numeric', month: 'long', ...(s.slice(0, 4) === today().slice(0, 4) ? {} : { year: 'numeric' }) });
const worksKey = w => [origin().lat.toFixed(2), origin().lon.toFixed(2), w.start.slice(0, 10), current().km > 60].join('|');
const worksNow = w => U.works?.key === worksKey(w) ? U.works : null;
/** Reads the register once for this start and day. list: null means not known here, err means no answer. */
function checkWorks(w) {
  const key = worksKey(w); if (U.works?.key === key) return U.works.job;
  const job = { key, list: null, busy: true }, day = w.start.slice(0, 10); U.works = job;
  return job.job = roadworks({ start: origin(), km: Math.max(60, current().km), from: new Date(day + 'T08:00'), to: new Date(day + 'T19:00'), signal: AbortSignal.timeout(12e3) })
    .then(list => { job.list = list; }, e => { job.err = true; console.warn(e); }).then(() => { job.busy = false; if (U.works === job && !U.busy) redraw(); return job; });
}
const hits = new WeakMap();
function worksFor(r, job) {
  if (!r || !job?.list) return []; const c = hits.get(r); if (c?.job === job) return c.found;
  const found = sameOnce(worksOn(r.coords, job.list)); hits.set(r, { job, found }); return found;
}
const length = m => m < 950 ? Math.max(10, Math.round(m / 10) * 10) + ' m' : (m / 1000).toFixed(1) + ' km';
function worksCard(r, w) {
  if (!r) return ''; const job = worksNow(w); if (!job || job.busy) return '<p class="soft" style="margin-top:14px">Checking for closed streets…</p>';
  const day = dayName(w.start), found = worksFor(r, job).sort((a, b) => 'shut works bike'.indexOf(a.kind) - 'shut works bike'.indexOf(b.kind)); U.found = found;
  if (job.err) return '<p class="soft" style="margin-top:14px">The road works register did not answer, so closed streets are not checked.</p>'; if (!job.list) return '';
  if (!found.length) return `<p class="soft" style="margin-top:14px">No closed streets or big works on this route for ${day}, says the official register.</p>`;
  const what = { shut: h => `Street closed at km ${h.km.toFixed(0)}`, works: h => `Road works for ${length(h.metres)} at km ${h.km.toFixed(0)}`, bike: h => `Bike path closed for ${length(h.metres)} at km ${h.km.toFixed(0)}` };
  return `<div class="warn works"><h3>Closed streets and works</h3>${found.slice(0, 6).map((h, i) => `<div><p><b>${what[h.kind](h)}</b>${h.until ? ', until ' + endDay(h.until) : ''}.${h.kind === 'works' ? ' Bikes may not get through.' : ''}</p>${h.text ? `<p class="soft">${esc(h.text)}</p>` : ''}<button class="textbtn" data-act="around" data-i="${i}">Go around it</button></div>`).join('')}${found.length > 6 ? `<p class="soft">And ${found.length - 6} smaller ones.</p>` : ''}</div>`;
}
/** Takes away saved routes that use a closed road. */
function dropClosed() {
  const before = U.list.length; let left = before;
  for (const set of new Set([S.routes, ...(S.kept || [])])) if (set) { const list = set.list.filter(r => !usesClosed(r.coords, S.closed)); if (set.list === U.list) left = list.length; set.list = list; }
  U.route = 0; U.hold = true; save();
  toast(before === left ? 'Closed. New routes will go around it.' : left ? `Closed. ${before - left} route${before - left > 1 ? 's' : ''} used it and ${before - left > 1 ? 'are' : 'is'} gone.` : 'Closed. Now find new routes around it.');
}
function hill(r, climbs) {
  const p = r.profile; if (!p || p.length < 2) return '';
  const e = p.map(q => q[1]), lo = Math.min(...e), hi = Math.max(...e), R = Math.max(40, hi - lo), end = p.at(-1)[0] || 1;
  const pts = p.map(q => `${(q[0] / end * 300).toFixed(1)},${(84 - (q[1] - lo) / R * 72).toFixed(1)}`).join(' '), area = 'M0,92 L' + pts.replace(/ /g, ' L') + ' L300,92z';
  const steep = climbs.map((c, i) => `<clipPath id="cl${i}"><rect x="${c.km / end * 300}" y="0" width="${Math.max(3, (c.endKm - c.km) / end * 300)}" height="92"/></clipPath><path class="steep" clip-path="url(#cl${i})" d="${area}"/>`).join('');
  return `<svg class="hill" viewBox="0 0 300 92" preserveAspectRatio="none" role="img" aria-label="Height from ${Math.round(lo)} to ${Math.round(hi)} metres"><path d="${area}"/>${steep}<polyline points="${pts}"/></svg><p class="soft">Height ${Math.round(lo)}–${Math.round(hi)} m</p>`;
}
async function findRoute() {
  const s = current(), w = shown(); if (!w || U.busy) return;
  const key = routeKey(s, w); abort = new AbortController(); U.err = ''; U.busy = 'Looking for calm roads…'; draw();
  try {
    if (U.works?.err) U.works = null; // try the register again
    const job = await checkWorks(w), shut = job?.list?.filter(x => x.kind === 'shut') || [], blocked = coords => worksOn(coords, shut).flatMap(x => x.spots);
    if (abort.signal.aborted) throw 0;
    const show = list => { S.routes = { key, list }; U.route = 0; redraw(); }, onProgress = p => { U.busy = p.text || `Checking route ${p.done} of ${p.total}…`; const el = $('#busy'); if (el) el.textContent = U.busy; };
    let list = kindOf(s) === 'climb' ? await makeClimbLoops({ start: origin(), km: s.km, climbs: S.climbs, closed: S.closed, blocked, reps: CLIMBS, windDir: w.summary.windDir, windSpeed: w.summary.wind, signal: abort.signal, onRoutes: show, onProgress }) : [];
    if (!list.length) list = await makeLoops({ start: origin(), km: s.km, closed: S.closed, blocked, hills: s.hills || 'flat', windDir: w.summary.windDir, windSpeed: w.summary.wind, count: 3, seed: Date.now() % 1e6, signal: abort.signal,
      onRoutes: show, onProgress });
    if (kindOf(s) === 'tempo') list.sort((a, b) => (b.score - 2 * fit(s, b).turns) - (a.score - 2 * fit(s, a).turns)); // few corners in the blocks counts most
    S.routes = { key, list }; S.kept = [S.routes, ...(S.kept || []).filter(x => x.key !== key)].slice(0, 4); U.route = 0; save();
  } catch (e) { U.err = abort.signal.aborted ? '' : navigator.onLine === false ? 'You are offline. Connect to find a route.' : 'No route found this time. Try again or change the distance.'; if (!abort.signal.aborted) console.warn(e); }
  U.busy = ''; redraw();
}
/* The map is made once and moved into each new drawing of the page, so it keeps its place and zoom. */
let map = null, mapEl = null, pin = null, layer = null, past = null, fitted = '', pastFrom = null;
function drawMap() {
  const slot = $('#map'); if (!slot || !window.L) return;
  const o = origin(), at = [o.lat, o.lon];
  if (!map) {
    mapEl = document.createElement('div'); mapEl.className = 'map'; mapEl.setAttribute('role', 'region'); mapEl.setAttribute('aria-label', 'Map with your start point and routes'); slot.append(mapEl);
    map = L.map(mapEl, { scrollWheelZoom: false }).setView(at, 13);
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>' }).addTo(map);
    map.createPane('past').style.cssText += 'z-index:350;pointer-events:none';
    past = L.layerGroup(); layer = L.layerGroup().addTo(map);
    pin = L.marker(at, { draggable: true, autoPan: true, zIndexOffset: 1000, title: 'Start', alt: 'Start point, drag to move', icon: L.divIcon({ className: '', iconSize: [36, 48], iconAnchor: [18, 47], html: '<svg width="36" height="48" viewBox="0 0 30 40"><path d="M15 39C15 39 28 23 28 14A13 13 0 0 0 2 14C2 23 15 39 15 39Z" fill="var(--pin)" stroke="var(--pin2)" stroke-width="2"/><circle cx="15" cy="14" r="5" fill="var(--pin2)"/></svg>' }) }).addTo(map);
    map.on('click', e => { if (U.marking) markClosed(e.latlng); });
    pin.on('dragend', () => { const p = pin.getLatLng().wrap(); moveStart(p.lat, p.lng); });
  } else { slot.append(mapEl); map.invalidateSize({ animate: false }); }
  pin.setLatLng(at);
  if (pastFrom !== S.rides) { pastFrom = S.rides; past.clearLayers(); const renderer = L.canvas({ pane: 'past', padding: .3 }); for (const x of S.rides) L.polyline(decode(x.line), { pane: 'past', renderer, color: PAST, weight: 2.5, opacity: .4, interactive: false }).addTo(past); }
  S.showRides ? past.addTo(map) : past.remove();
  layer.clearLayers();
  const list = U.list, r = list[Math.min(U.route, list.length - 1)], ll = x => x.coords.map(c => [c[0], c[1]]);
  map.getPane('past').style.opacity = r ? .45 : 1;
  if (r) {
    list.forEach((x, i) => { if (x === r) return; const p = ll(x);
      L.polyline(p, { color: EDGE, weight: 7, opacity: .8, interactive: false }).addTo(layer); L.polyline(p, { color: OTHER, weight: 4, interactive: false }).addTo(layer);
      L.polyline(p, { color: '#000', weight: 24, opacity: 0 }).on('click', () => { if (U.marking) return; U.route = i; draw(); }).addTo(layer); }); // wide enough for a thumb
    const p = ll(r), cum = [0]; for (let i = 1; i < p.length; i++) cum.push(cum[i - 1] + map.distance(p[i - 1], p[i])); const m = cum.findIndex(c => c >= cum.at(-1) / 2);
    for (const [line, color, weight] of [[p, EDGE, 9], [p.slice(m), SECOND, 5], [p.slice(0, m + 1), FIRST, 5]]) L.polyline(line, { color, weight, interactive: false }).addTo(layer);
    const along = km => cum.findIndex(c => c >= km * 1000);
    (U.marks || []).forEach((km, i) => { const at = p[along(km)]; if (at) L.marker(at, { icon: L.divIcon({ className: 'block', iconSize: [26, 26], html: String(i + 1) }), title: `Block ${i + 1} starts here`, alt: `Block ${i + 1}`, keyboard: false }).addTo(layer); });
    for (const c of mine(r).climbs) L.marker(c.pts[0], { icon: L.divIcon({ className: '', iconSize: [34, 31], iconAnchor: [17, 31], html: SIGN }), title: `${c.name}, ${c.steep}%`, alt: c.name, keyboard: false }).addTo(layer);
  }
  for (const c of [...new Set(S.closed.map(c => c.name))].map(n => S.closed.filter(c => c.name === n)).map(g => g[g.length >> 1])) L.marker([c.lat, c.lon], { icon: L.divIcon({ className: 'shut', iconSize: [22, 22] }), title: `${c.name} is closed`, alt: `${c.name} is closed`, keyboard: false, interactive: false }).addTo(layer);
  if (S.showShut) for (const x of U.dots || []) { const b = x.zones[x.zones.length >> 1].box; L.circleMarker([(b[1] + b[3]) / 2, (b[0] + b[2]) / 2], { radius: 6, weight: 2, color: '#fff', fillColor: '#c8201d', fillOpacity: 1, bubblingMouseEvents: true }).on('click', () => { if (!U.marking) toast(`Closed${x.until ? ' until ' + endDay(x.until) : ''}${x.text ? ': ' + x.text : ''}`); }).addTo(layer); }
  mapEl.classList.toggle('marking', !!U.marking);
  const want = r ? list.map(x => x.id).join() : at.join(); if (U.hold) { U.hold = false; fitted = want; } // stay where you tapped
  if (want !== fitted) { fitted = want; r ? map.fitBounds(L.latLngBounds(list.flatMap(ll)), { padding: [24, 24], animate: false }) : map.setView(at, Math.min(map.getZoom(), 14), { animate: false }); }
}
async function moveStart(lat, lon) {
  abort?.abort(); const p = U.from = { lat, lon, name: '' }; fitted = [lat, lon].join(); U.err = ''; draw(); weather();
  const name = await addressAt(lat, lon); if (U.from === p || S.start === p) { p.name = name || 'the pin'; if (S.start === p) save(); redraw(); }
}
/* ---------- to the bike computer ---------- */
function garminSheet() {
  sheet(`<h2>Send to Garmin</h2><ol class="steps"><li>Tap <b>Share route</b> and choose <b>Garmin Connect</b> or <b>Copy to Connect</b>. Not there? Swipe through the apps and tap <b>More</b>.</li><li>Choose <b>Road Cycling</b> and save the course.</li><li>In Garmin Connect, open the course and tap <b>Send to Device</b>.</li></ol>
  <div class="row"><button class="btn" data-act="gpx">Share route</button><button class="btn alt" data-act="savegpx">Save file</button></div>
  <h3 class="sub">On a computer</h3><p>Save the file. In <a href="https://connect.garmin.com/" target="_blank" rel="noopener">Garmin Connect</a> go to Training &amp; Planning, Courses, Import. Then send it to your device.</p>
  <p class="soft" style="margin-top:10px">Garmin does not let small personal apps send routes by themselves, so it needs these taps.</p>
  <button class="btn alt wide" style="margin-top:16px" data-act="close">Close</button>`);
}
async function sendGpx(share) {
  const r = U.list[Math.min(U.route, U.list.length - 1)]; if (!r) return;
  const title = `${Math.round(r.km)}km ${r.name}`; // most Garmins show only the first 15 letters
  const name = title.toLowerCase().replace(/[^a-z0-9]+/g, '-') + '.gpx', file = new File([toGPX({ ...r, name: title })], name, { type: 'application/gpx+xml' });
  if (share && navigator.canShare?.({ files: [file] })) { try { await navigator.share({ files: [file] }); return; } catch (e) { if (e.name === 'AbortError') return; } }
  const a = document.createElement('a'); a.href = URL.createObjectURL(file); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 3e4);
  toast(share ? 'Sharing is not possible here, so the file is saved instead' : 'Route file saved');
}
function shown() { // the window on screen
  const s = current(), now = nowLocal(), day = $('.days [aria-pressed=true]')?.dataset.d; if (!day) return null;
  const all = bestWindows(S.forecast, { durationMin: s.min, activity: s.kind, now, dates: [day] }); return all.find(x => x.start === U.startAt) || all[0] || null;
}

/* ---------- clothes and water ---------- */
function wear(w, s) {
  if (w.summary.temp == null) return '<section><h2>Wear and drink</h2><p class="soft" style="margin-top:6px">The temperature is missing from this forecast. Refresh the weather for advice.</p></section>';
  const k = recommend({ wardrobe: S.wardrobe.filter(i => !i.from || i.from <= w.date), weather: w.summary, intensity: s.intensity, durationMin: s.min, coldness: S.coldness, activity: s.kind });
  k.missing = k.missing.filter(m => m.type !== 'helmet'); if (S.wardrobe.length) k.wear = k.wear.filter(x => x.item || x.idealType !== 'helmet'); // no need to tell every day
  const none = !S.wardrobe.length, name = x => x.item ? x.item.name || label(x.item.type) : label(x.idealType);
  const close = x => /^The closest/.test(x.why);
  return `<section><h2>Wear</h2>${none ? '<p class="soft" style="margin-top:6px">This is the ideal outfit. Add your own clothes to get a choice from your wardrobe.</p>' : ''}
    <ul class="list" style="margin-top:8px">${k.wear.filter(x => none || x.item || !k.missing.some(m => m.type === x.idealType)).map(x => `<li><span>${esc((x.item?.type || x.idealType) === 'arm-warmers' ? 'Arms' : cap(x.slot))}</span><div><h3>${esc(name(x))}${!none && !x.item && x.idealType !== 'helmet' ? ' <small style="display:inline;font-weight:400">(not in your list)</small>' : ''}</h3>${U.why || none || close(x) ? `<small>${esc(x.why)}</small>` : ''}</div></li>`).join('')}</ul>
    ${k.pack.length ? `<h3 class="sub">Take with you</h3><ul class="list">${k.pack.map(x => `<li><span>Pocket</span><div><h3>${esc(name(x))}</h3><small>${esc(x.why)}</small></div></li>`).join('')}</ul>` : ''}
    ${!none && k.missing.length ? `<div class="tip"><h3>Would also help</h3>${U.why ? k.missing.map(m => `<p>${esc(m.label)}: ${esc(m.why)}</p>`).join('') : `<p>${esc(cap(k.missing.map(m => m.label.toLowerCase()).join(', ')))}</p>`}</div>` : ''}
    ${none ? '' : `<button class="txt" data-act="why" aria-expanded="${!!U.why}">${U.why ? 'Hide the reasons' : 'Why these clothes?'}</button>`}
    ${k.note && !none && U.why ? `<p class="soft" style="margin-top:12px">${esc(k.note)}</p>` : ''}
    ${none ? '<button class="btn alt wide" style="margin-top:14px" data-tab="clothes">Add my clothes</button>' : ''}</section>`;
}
function drink(w, s) {
  if (w.summary.temp == null) return '';
  const own = [...S.bottles].sort((a, b) => b - a);
  const d = water({ durationMin: s.min, temp: w.summary.temp, feels: w.summary.feels, intensity: s.intensity, bottles: own, activity: s.kind });
  const max = Math.max(...own, 500), mix = myDrink(), gel = myGel(), run = s.kind === 'run';
  const f = fuelPlan({ durationMin: s.min, carbsG: run ? 0 : d.carbsG, fill: d.fill, refillMl: d.refillMl, drink: mix, gel });
  const part = n => mix.parts > 1 ? `${n} ${mix.part}${n > 1 ? 's' : ''}` : n > 1 ? `${n} ${mix.part}s` : `1 ${mix.part}`, grams = n => Math.round(n * mix.carbs / mix.parts), what = (b, i) => i || !f.first ? (/^Sports drink/.test(b.what) ? 'Water' : esc(b.what)) : `${esc(mix.name)}, ${part(f.first)}<br>${grams(f.first)} g carbs`;
  return `<section><div class="head"><h2>Fuel</h2>${d.totalMl > 0 ? `<span class="soft">${litre(d.totalMl)}${f.carbs ? `, ${f.carbs} g carbs` : ''}</span>` : ''}</div>
    ${d.fill.length ? `<div class="bottles">${d.fill.map((b, i) => { const size = own[i] || b.ml || 500, h = 40 + 24 * size / max, lvl = Math.min(1, b.ml / size) * h;
      return `<div class="bottle"><svg viewBox="0 0 42 84" aria-hidden="true"><rect x="13" y="${70 - h}" width="16" height="10" rx="3" fill="var(--path)"/><rect x="5" y="${80 - h}" width="32" height="${h}" rx="6" fill="var(--fill)" stroke="var(--soft)" stroke-width="1.500"/><rect x="7" y="${80 - lvl}" width="28" height="${Math.max(0, lvl - 2)}" rx="4" fill="#5a9fd8"/></svg><div><b>${b.ml} ml</b><small style="display:block">${what(b, i)}</small></div></div>`; }).join('')}</div>` : ''}
    ${d.refillMl > 0 ? `<p>Plan a stop to refill ${litre(d.refillMl)}${d.refillAtMin ? ` after about ${dur(d.refillAtMin)}` : ''}.</p>` : ''}
    ${f.gels.length ? `<ul class="plan">${f.gels.map(m => `<li><span>${dur(m)}</span><b>${esc(gel.name)}</b><em>${gel.carbs} g</em></li>`).join('')}</ul>` : ''}
    ${f.spare ? `<p>Take ${part(f.spare)} of ${esc(mix.name)} (${grams(f.spare)} g carbs) in a small bag for the refill.</p>` : ''}
    ${f.food ? `<p>Also eat about ${f.food} g of carbs. A banana has about 25 g.</p>` : ''}
    ${!run && !d.carbsG ? '<p>This ride is short enough for water only. Save the gels.</p>' : ''}
    <p class="soft" style="margin-top:6px">${f.carbs ? `Goal: ${d.carbsPerHourG} g of carbs per hour.${f.salt ? ` This plan has about ${f.salt} mg of sodium.` : ''} ` : ''}${f.gels.length && gel.tip ? esc(gel.tip) + ' ' : ''}${esc(d.note.replace(/Eat or drink about \d+ g of carbs per hour\.\s*/, '').replace(/Refill .*? after about [^.]*\.\s*/, ''))}</p></section>`;
}
const myDrink = () => S.drink === 'none' ? null : DRINKS[S.drink] || { name: S.ownDrink.name || 'Sports drink', carbs: S.ownDrink.carbs, ml: S.ownDrink.ml, salt: null, parts: 2, part: 'half portion' };
const myGel = () => S.gel === 'none' ? null : GELS[S.gel] || { name: S.ownGel.name || 'Gel', carbs: S.ownGel.carbs, salt: null };

/* ---------- plan tab ---------- */
function planView() {
  const wk = week(), slots = plannedSlots(), all = allWeeks(trip()), before = weekFor(today())?.before;
  const days = w => w.sessions.filter(s => ['long', 'second', 'trip'].includes(s.role)).sort((a, b) => a.role === 'trip' ? a.day - b.day : a.role === 'long' ? -1 : 1).map(s => s.km), long = w => Math.max(0, ...days(w)), max = Math.max(...all.map(long));
  if (!wk?.sessions) return `<div class="plain"><h1>Plan finished</h1><p class="soft">You reached the end of the season. Extra rides still work on the Ride tab.</p></div>`;
  return `<div class="plain"><h1>${esc(wk.theme)}</h1><p class="soft">${before ? 'Starts' : 'Week of'} ${dayName(wk.monday, { day: 'numeric', month: 'long' })}. ${dur(wk.totalMin)} in total${wk.recovery ? ', a lighter week' : ''}.</p></div>
  <section>${wk.sessions.map(s => { const w = slots.find(x => x.session.id === s.id)?.window, d = !!S.done[s.id];
    return `<div class="ses"><button class="tick" data-act="done" data-id="${esc(s.id)}" aria-pressed="${d}" aria-label="${esc(s.title)} done"><span>${d ? '✓' : ''}</span></button><div><h3>${esc(s.title)}</h3><p>${s.km ? `${s.km} km, ` : ''}${dur(s.min)}</p><p class="when">${d ? 'Done' : s.role === 'trip' ? cap(relDay(s.date)) : w ? `${cap(['today', 'tomorrow'].includes(relDay(w.date)) ? relDay(w.date) : dayName(w.date, { weekday: 'short', day: 'numeric', month: 'short' }).replace(',', ''))}, ${hm(w.start)}` : !S.start ? '' : S.forecast && weekCovered() ? 'No good moment left this week' : 'Time follows with the forecast'}</p><small>${esc(s.detail)}</small></div>${d || s.role === 'trip' || s.kind === 'run' && !w ? '' : `<button class="txt" data-act="open" data-id="${esc(s.id)}">Open</button>`}</div>`; }).join('')}</section>${tripView()}
  <section><h2 style="margin-bottom:4px">Longest ride per week</h2><p class="soft" style="margin-bottom:12px">Grey bars are lighter weeks. Orange is 100 km or more. With a plus, you ride on days in a row.</p>
  ${all.filter(w => w.monday >= wk.monday).filter((w, i) => U.weeks || i < 8).map(w => `<div class="wk ${w.recovery ? 'rest' : ''} ${long(w) >= 100 ? 'big' : ''} ${w.monday === wk.monday ? 'now' : ''}"><span>${dayName(w.monday, { day: 'numeric', month: 'short' })}</span><span class="bar"><i style="display:block;width:${long(w) / max * 100}%"></i></span><span>${days(w).join(' + ')} km</span></div>`).join('')}<button class="txt" data-act="weeks" aria-expanded="${!!U.weeks}">${U.weeks ? 'Show fewer weeks' : 'Show the whole season'}</button></section>${yearView()}`;
}
function tripView() {
  const t = S.trip; if (!t) return '';
  const km = t.days.reduce((a, d) => a + d.km, 0), up = t.days.reduce((a, d) => a + d.up, 0), wks = Math.round((asDate(t.start) - asDate(today())) / 6048e5);
  return `<section><h2>${esc(t.days[0].from)} to ${esc(t.days.at(-1).to)}</h2><p class="soft" style="margin-top:4px">${t.days.length} days, ${km} km and ${up} m of climbing.${t.off ? ' Not in your plan now.' : wks > 1 ? ` ${wks} weeks to go.` : ''}</p>
  ${t.off ? '' : `<ol class="trip">${t.days.map(d => `<li><b>${esc(d.from)} to ${esc(d.to)}</b><span>${d.km} km, ${d.up} m up</span></li>`).join('')}</ol><label for="tripday">First day</label><input id="tripday" type="date" min="${TRIP_FROM}" max="${TRIP_TO}" value="${esc(t.start)}"><small>Not sure yet? Change it any time, and the plan moves with it.</small>`}
  <button class="txt" style="display:block;margin-top:8px" data-act="trip">${t.off ? 'Put it back in my plan' : 'I am not going'}</button></section>`;
}
function yearView() {
  if (!S.rides.length) return '';
  const last = S.rides.at(-1).d, y = +last.slice(0, 4), m = +last.slice(5, 7), months = Array.from({ length: 12 }, (_, i) => { const d = new Date(y, m - 12 + i, 1), k = `${d.getFullYear()}-${p2(d.getMonth() + 1)}`; return { k, n: d.toLocaleDateString('en-GB', { month: 'narrow' }), km: S.rides.filter(r => r.d.startsWith(k)).reduce((a, r) => a + r.km, 0) }; });
  const max = Math.max(...months.map(x => x.km)), big = S.rides.reduce((a, r) => r.km > a.km ? r : a), top = months.find(x => x.km === max);
  return `<section><h2>Your rides so far</h2><p class="soft" style="margin:4px 0 14px">${S.rides.length} rides over 20 km on Strava. The longest was ${Math.round(big.km)} km on ${dayName(big.d, { day: 'numeric', month: 'long' })}.</p>
  <div class="year" role="img" aria-label="${months.map(x => `${dayName(x.k + '-01', { month: 'long' })} ${Math.round(x.km)} km`).join(', ')}">${months.map(x => `<div><small>${x === top ? Math.round(x.km) + ' km' : ''}</small><i style="height:${x.km / max * 90}px"></i><small>${x.n}</small></div>`).join('')}</div></section>`;
}

/* ---------- clothes tab ---------- */
function clothesView() {
  const groups = [...new Set(CATALOG.map(c => c.group))], of = g => CATALOG.filter(c => c.group === g).flatMap(c => S.wardrobe.filter(i => i.type === c.type).map(i => [i, c]));
  return `<div class="plain"><h1>Your clothes</h1><p class="soft">${S.wardrobe.length ? `${S.wardrobe.length} item${S.wardrobe.length > 1 ? 's' : ''}. Tap one to change it.` : 'Add what you own. The Ride tab then picks from it for the weather that day.'}</p><button class="btn wide" style="margin-top:16px" data-act="addlist">Add clothes</button></div>
  ${groups.filter(g => of(g).length).map(g => `<section><h2>${esc(g)}</h2><div class="own">${of(g).map(([i, c]) => `<button data-act="edit" data-id="${esc(i.id)}"><b>${esc(i.name || c.label)}</b><small>${i.name ? esc(c.label) : ''}${i.from > today() ? (i.name ? ', from ' : 'From ') + dayName(i.from, { day: 'numeric', month: 'short' }) : ''}</small></button>`).join('')}</div></section>`).join('')}`;
}
function addSheet() {
  sheet(`<h2>Add clothes</h2>${[...new Set(CATALOG.map(c => c.group))].map(g => `<h3 class="sub">${esc(g)}</h3><div class="own">${CATALOG.filter(c => c.group === g).map(c => `<button data-act="add" data-t="${esc(c.type)}"><b>${esc(c.label)}</b><small>${esc(c.hint)}</small></button>`).join('')}</div>`).join('')}<button class="btn alt wide" style="margin-top:18px" data-act="close">Close</button>`);
}
function itemSheet(id) {
  const i = S.wardrobe.find(x => x.id === id), c = typeOf(i?.type); if (!i) return;
  const warm = i.warmth ?? c?.warmth ?? 3;
  sheet(`<h2>${esc(c?.label || 'Item')}</h2><label for="iname">Name, colour or brand</label><input id="iname" maxlength="60" value="${esc(i.name || '')}" placeholder="${esc(c?.label || '')}" autocomplete="off">
  <label>How warm is it?</label><div class="seg" id="iwarm">${[1, 2, 3, 4, 5].map(n => `<button data-warm="${n}" aria-pressed="${n === Math.round(warm)}">${n}</button>`).join('')}</div><small>1 is summer thin, 5 is deep winter.</small>
  <div class="row"><button class="btn alt" data-act="drop" data-id="${esc(id)}">Remove</button><button class="btn" data-act="saveitem" data-id="${esc(id)}">Save</button></div>`);
}
function sheet(html) { const d = $('#sheet'); d.innerHTML = html; if (!d.open) d.showModal(); d.scrollTop = 0; }

/* ---------- settings and first start ---------- */
const finder = () => `<label for="place">Start from</label><input id="place" type="search" placeholder="Street and number" autocomplete="off" enterkeyhint="search"><div class="found" id="found"></div><button class="btn alt wide" style="margin-top:12px" data-act="here">Use my current location</button>`;
function welcome() {
  return `<div class="sign" style="padding-bottom:28px"><h1>Where do your rides start?</h1><p>Ritje uses this to check the weather and draw loops that end at your door.</p></div><section>${finder()}<p class="soft" style="margin-top:14px">Saved on this phone. To work, it is sent to the weather, route and map services.</p></section>`;
}
const pickFuel = (k, name, all, no) => `<label for="${k}">${name}</label><select id="${k}" data-fuel="${k}">${[...Object.entries(all).map(([v, x]) => [v, x.list]), ['own', 'Another brand'], ['none', no]].map(([v, x]) => `<option value="${v}" ${v === S[k] ? 'selected' : ''}>${esc(x)}</option>`).join('')}</select>`;
const ownFuel = (k, nums) => `<div class="field"><label for="${k}name">Name</label><input id="${k}name" class="long" maxlength="40" data-own="${k}.name" value="${esc(S[k].name)}"></div>${nums.map(([f, x]) => `<div class="field"><label for="${k}${f}">${x}</label><input id="${k}${f}" inputmode="numeric" data-own="${k}.${f}" value="${esc(S[k][f])}"></div>`).join('')}`;
function settingsView() {
  const seg = (act, val, opts) => `<div class="seg">${opts.map(([v, t]) => `<button data-act="${act}" data-v="${v}" aria-pressed="${v === val}">${t}</button>`).join('')}</div>`;
  return `<div class="plain"><h1>Settings</h1></div>
  <section><h2>Look</h2>${seg('theme', S.theme, [['dark', 'Dark'], ['light', 'Light'], ['auto', 'Auto']])}<p class="soft" style="margin-top:8px">Auto follows your phone.</p></section>
  <section><h2>Start point</h2>${S.start ? `<p style="margin-top:6px">${esc(S.start.name)}</p>` : ''}${finder()}</section>
  <section><h2>You</h2><label>I usually feel</label>${seg('cold', S.coldness, [[1, 'Cold'], [0, 'Normal'], [-1, 'Warm']])}
  <div class="field"><label for="speed">Winter speed, km/h</label><input id="speed" data-set="speed" inputmode="decimal" value="${esc(S.speed)}"></div>
  <div class="field"><label for="summer">Summer speed, km/h</label><input id="summer" data-set="summer" inputmode="decimal" value="${esc(S.summer ?? '')}" placeholder="Same"></div>
  <div class="field"><label for="hrmax">Maximum heart rate</label><input id="hrmax" data-set="hrmax" inputmode="numeric" value="${esc(S.hrmax ?? '')}" placeholder="–"></div>
  <div class="field"><label for="ftp">FTP, watts</label><input id="ftp" data-set="ftp" inputmode="numeric" value="${esc(S.ftp ?? '')}" placeholder="–"></div></section>
  <section><h2>Bottles</h2>${[0, 1].map(i => `<label>Bottle ${i + 1}</label>${seg('bottle' + i, S.bottles[i] || 0, i ? [[0, 'None'], [500, '500'], [750, '750'], [950, '950 ml']] : [[500, '500'], [750, '750'], [950, '950 ml']])}`).join('')}</section>
  <section><h2>Fuel</h2>${pickFuel('drink', 'Sports drink', DRINKS, 'I only drink water')}${S.drink === 'own' ? ownFuel('ownDrink', [['carbs', 'Carbs per portion, g'], ['ml', 'Water per portion, ml']]) : ''}${pickFuel('gel', 'Gel', GELS, 'I eat normal food')}${S.gel === 'own' ? ownFuel('ownGel', [['carbs', 'Carbs per gel, g']]) : ''}</section>
  <section><h2>Strava data</h2><p class="soft" style="margin-top:6px">${S.rides.length ? `${S.rides.length} rides and ${S.climbs.length} climbs, updated ${dayName(S.stravaAt || S.rides.at(-1).d, { day: 'numeric', month: 'long', year: 'numeric' })}.` : 'Load your personal file to see your past rides on the map and use your own speeds.'}</p><label class="btn alt wide" style="margin-top:12px">${S.rides.length ? 'Load a newer file' : 'Load my file'}<input id="load" type="file" accept=".json,application/json"></label></section>
  <section><h2>Backup</h2><p class="soft" style="margin-top:6px">Your data lives only on this phone. Copy it to keep it safe or move it to another phone.</p><div class="row"><button class="btn alt" data-act="copy">Copy my data</button><button class="btn alt" data-act="paste">Restore</button></div></section>
  <section><p class="soft">Weather by <a href="https://open-meteo.com/">Open-Meteo</a>. Addresses by <a href="https://www.vlaanderen.be/geopunt">Geopunt</a> and <a href="https://photon.komoot.io/">Photon</a>. Closed streets by <a href="https://www.vlaanderen.be/geopunt/kaarttoepassingen/generiek-informatieplatform-openbaar-domein-gipod">GIPOD, Digitaal Vlaanderen</a>. Routes by <a href="https://brouter.de/">BRouter</a>. Maps © <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors. These services receive your start point. Forecasts and road data can be wrong, so check the sky and the road yourself.</p></section>`;
}
function setStart(p) { abort?.abort(); U.from = null; S.start = p; S.forecast = null; S.routes = null; U.day = U.startAt = null; lastFetch = 0; save(); U.tab = 'ride'; scrollTo(0, 0); draw(); weather(true); }
let findT, findStop = null;
function search(q) {
  clearTimeout(findT); findStop?.abort(); const box = $('#found'), stop = findStop = new AbortController(); if (q.trim().length < 3) { box.innerHTML = ''; return; }
  findT = setTimeout(async () => {
    try {
      const list = await suggest(q, { signal: stop.signal }); if (stop.signal.aborted || !box.isConnected) return;
      box.innerHTML = list.map(p => { const [a, ...b] = p.name.split(', '); return `<button data-act="place" ${p.lat == null ? '' : `data-lat="${p.lat}" data-lon="${p.lon}"`} data-name="${esc(p.name)}" ${p.exact ? 'data-exact="1"' : ''}><b>${esc(a)}</b> <small>${esc(b.join(', '))}</small></button>`; }).join('') || '<p class="soft" style="margin-top:10px">Nothing found. Try the street with the town behind it.</p>';
    } catch { if (!stop.signal.aborted) box.innerHTML = '<p class="bad" style="margin-top:10px">Search needs a connection.</p>'; }
  }, 300);
}
async function choose(d) {
  try {
    const p = d.lat ? { lat: +d.lat, lon: +d.lon, name: d.name } : await locate(d.name);
    if (!p) return toast('That address has no place on the map. Try another one.');
    setStart({ lat: p.lat, lon: p.lon, name: d.name }); if (!d.exact) toast('For your own door, add your house number or drag the pin on the map');
  } catch { toast('The address could not be loaded. Try again.'); }
}
function findMe(then) {
  if (!navigator.geolocation) return toast('Location is not available');
  toast('Finding you…'); navigator.geolocation.getCurrentPosition(p => then(p.coords.latitude, p.coords.longitude), () => toast('No access to your location. Search for your street instead.'), { enableHighAccuracy: true, timeout: 12e3, maximumAge: 6e4 });
}
function loadFile(text) { // your Strava file adds to what is here, a backup replaces it
  const o = JSON.parse(text), c = clean(o); if (o.ritje !== 'personal') return Object.assign(S, c), 'Restored';
  for (const k of ['speed', 'summer', 'hrmax', 'ftp', 'climbs', 'rides']) if (k in o) S[k] = c[k];
  if (Array.isArray(o.closed)) { S.closed = [...S.closed, ...c.closed.filter(x => !S.closed.some(y => y.lat === x.lat && y.lon === x.lon))].slice(-60); dropClosed(); }
  if (c.trip) S.trip = S.trip ? { ...c.trip, start: S.trip.start, off: S.trip.off } : c.trip; // keep the date you picked
  const add = c.wardrobe.filter(i => !S.wardrobe.some(x => x.type === i.type && x.name === i.name)); S.wardrobe.push(...add); S.stravaAt = c.stravaAt;
  return `Loaded ${S.rides.length} rides, ${S.climbs.length} climbs and ${add.length} clothes`;
}

S.closed = S.closed.filter(c => !c.until || c.until >= today()); // works that are done
/* ---------- drawing and events ---------- */
function draw() {
  const y = scrollY; $('#view').innerHTML = { ride: rideView, plan: planView, clothes: clothesView, settings: settingsView }[U.tab]();
  document.querySelectorAll('#tabs button').forEach(b => b.dataset.tab === U.tab ? b.setAttribute('aria-current', 'page') : b.removeAttribute('aria-current'));
  for (const q of ['.days']) { const e = $(`${q} [aria-pressed=true]`); if (e) e.parentElement.scrollLeft = e.offsetLeft - e.parentElement.clientWidth / 2 + e.offsetWidth / 2; }
  drawMap(); scrollTo(0, y);
}
const redraw = () => { if (['ride', 'plan'].includes(U.tab) || !S.start) { if (!$('#place')?.value) draw(); } };
const acts = {
  pick: d => { U.route = 0; U.pick = d.id; U.day = U.startAt = null; U.err = ''; },
  open: d => { U.route = 0; U.pick = d.id; U.day = U.startAt = null; U.tab = 'ride'; setTimeout(() => scrollTo(0, 0)); },
  day: d => { U.day = d.d; U.startAt = null; },
  hour: d => { const s = current(), day = d.t.slice(0, 10), all = bestWindows(S.forecast, { durationMin: s.min, activity: s.kind, now: nowLocal(), dates: [day] }); const near = all.sort((a, b) => Math.abs(mins(hm(a.start)) - mins(hm(d.t))) - Math.abs(mins(hm(b.start)) - mins(hm(d.t))))[0]; if (near) { U.day = day; U.startAt = near.start; } },
  shift: d => { if (d.t) { U.day = d.t.slice(0, 10); U.startAt = d.t; } },
  km: d => { const s = current(); acts.setkm({ n: Math.max(15, Math.min(160, Math.round((s.km + +d.n) / 5) * 5)) }); },
  setkm: d => { U.min[U.pick] = +d.n; if (U.pick === 'free') U.km = +d.n; U.startAt = null; U.err = ''; },
  alt: d => { U.route = +d.i; },
  mark: () => { U.marking = !U.marking; if (U.marking) $('#map')?.scrollIntoView({ block: 'nearest' }); },
  around: d => { const h = U.found?.[+d.i]; if (h) goAround(h); return true; },
  shutdots: () => { S.showShut = !S.showShut; save(); },
  reopen: d => { S.closed = S.closed.filter(c => c.name !== d.n); save(); toast('Open again. New routes can use it.'); },
  route: () => { findRoute(); return true; }, stop: () => { abort?.abort(); return true; }, garmin: () => { garminSheet(); return true; }, gpx: () => { sendGpx(true); return true; }, savegpx: () => { sendGpx(false); return true; },
  why: () => { U.why = !U.why; }, weeks: () => { U.weeks = !U.weeks; }, theme: d => { S.theme = d.v; save(); setRitjeTheme(d.v); },
  addlist: () => { addSheet(); return true; },
  trip: () => { S.trip.off = !S.trip.off; save(); },
  rides: () => { S.showRides = !S.showRides; save(); },
  home: () => { abort?.abort(); U.from = null; weather(); }, keep: () => { S.start = U.from; U.from = null; save(); toast('Saved as your start'); },
  reload: () => { weather(true); toast('Checking the weather…'); return true; },
  done: d => { if (S.done[d.id]) delete S.done[d.id]; else S.done[d.id] = today(); save(); },
  add: d => { const id = uid(); S.wardrobe.push({ id, type: d.t, name: '' }); save(); itemSheet(id); },
  edit: d => { itemSheet(d.id); return true; },
  drop: d => { S.wardrobe = S.wardrobe.filter(i => i.id !== d.id); save(); $('#sheet').close(); },
  saveitem: d => { const i = S.wardrobe.find(x => x.id === d.id), w = $('#iwarm [aria-pressed=true]'); if (i) { i.name = $('#iname').value.trim(); if (w) i.warmth = +w.dataset.warm; } save(); $('#sheet').close(); },
  cold: d => { S.coldness = +d.v; save(); },
  bottle0: d => { S.bottles = [+d.v, S.bottles[1]].filter(Boolean); save(); }, bottle1: d => { S.bottles = [S.bottles[0], +d.v].filter(Boolean); save(); },
  place: d => { choose(d); return true; },
  here: () => { findMe(async (lat, lon) => { const p = { lat, lon, name: 'My location' }; setStart(p); const n = await addressAt(lat, lon); if (n && S.start === p) { p.name = n; save(); redraw(); } }); return true; },
  copy: () => { const { forecast, routes, kept, ...keep } = S; navigator.clipboard?.writeText(JSON.stringify(keep)).then(() => toast('Copied. It includes your start point, so keep it private.'), () => toast('Copying was blocked')); return true; },
  paste: () => { sheet('<h2>Restore your data</h2><label for="back">Paste your backup here</label><textarea id="back"></textarea><p class="soft" style="margin-top:8px">This replaces what is on this phone.</p><div class="row"><button class="btn alt" data-act="close">Cancel</button><button class="btn" data-act="restore">Restore</button></div>'); return true; },
  close: () => { $('#sheet').close(); return true; },
  restore: () => { try { Object.assign(S, clean(JSON.parse($('#back').value))); save(); $('#sheet').close(); toast('Restored'); weather(true); } catch { toast('That is not a valid backup'); return true; } },
};
const isDay = s => typeof s === 'string' && /^20\d\d-[01]\d-[0-3]\d$/.test(s);
const okTrip = s => isDay(s) && s >= TRIP_FROM && s <= TRIP_TO;
function clean(o) { // accept only the shapes the app knows
  if (!o || typeof o !== 'object' || Array.isArray(o)) throw 0;
  const num = (v, a, b) => Number.isFinite(+v) && v !== null && v !== '' && +v >= a && +v <= b ? +v : null, r = { forecast: null, routes: null };
  r.start = o.start && num(o.start.lat, -90, 90) !== null && num(o.start.lon, -180, 180) !== null ? { lat: +o.start.lat, lon: +o.start.lon, name: String(o.start.name || 'Start').slice(0, 80) } : S.start;
  r.coldness = [-1, 0, 1].includes(o.coldness) ? o.coldness : 0; r.speed = num(o.speed, 10, 45) ?? 25; r.summer = num(o.summer, 10, 45); r.ftp = num(o.ftp, 50, 600); r.hrmax = num(o.hrmax, 100, 240);
  r.bottles = (Array.isArray(o.bottles) ? o.bottles : []).filter(b => [500, 750, 950].includes(b)).slice(0, 2); if (!r.bottles.length) r.bottles = [500];
  r.wardrobe = (Array.isArray(o.wardrobe) ? o.wardrobe : []).filter(i => typeOf(i?.type)).map(i => ({ id: uid(), type: i.type, name: String(i.name || '').slice(0, 60), ...(num(i.warmth, 1, 5) ? { warmth: +i.warmth } : {}), ...(isDay(i.from) ? { from: i.from } : {}) }));
  r.rides = !Array.isArray(o.rides) ? S.rides : o.rides.filter(x => isDay(x?.d) && num(x.km, 1, 2000) && typeof x.line === 'string' && x.line.length < 2e4 && /^[?-~]+$/.test(x.line)).slice(-500).map(x => ({ d: x.d, km: +x.km, up: num(x.up, 0, 2e4) ?? 0, min: num(x.min, 1, 1e4), line: x.line })).sort((a, b) => a.d < b.d ? -1 : 1);
  r.climbs = !Array.isArray(o.climbs) ? S.climbs : o.climbs.filter(c => num(c?.len, 20, 3e4) && num(c.steep, 1, 40) && Array.isArray(c.pts) && c.pts.length > 1 && c.pts.length < 40 && c.pts.every(p => Array.isArray(p) && num(p[0], -90, 90) !== null && num(p[1], -180, 180) !== null)).slice(0, 200).map(c => ({ name: String(c.name || 'Climb').slice(0, 60), len: +c.len, up: num(c.up, 0, 3000), steep: +c.steep, pts: c.pts.map(p => [+p[0], +p[1]]) }));
  r.closed = !Array.isArray(o.closed) ? S.closed : o.closed.filter(c => c && num(c.lat, -85, 85) !== null && num(c.lon, -180, 180) !== null).slice(-60).map(c => ({ lat: +c.lat, lon: +c.lon, name: String(c.name || 'This road').slice(0, 60), ...(isDay(c.until) ? { until: c.until } : {}) }));
  r.showShut = o.showShut !== false;
  const td = (Array.isArray(o.trip?.days) ? o.trip.days : []).filter(d => num(d?.km, 1, 400) && num(d.up, 0, 9000) !== null).slice(0, 7).map(d => ({ from: String(d.from || 'Start').slice(0, 40), to: String(d.to || 'Finish').slice(0, 40), km: Math.round(d.km), up: Math.round(d.up) }));
  r.trip = td.length && okTrip(o.trip.start) ? { start: o.trip.start, days: td, off: !!o.trip.off } : null;
  if (o.drink === 'own' || o.drink === 'none' || DRINKS[o.drink]) r.drink = o.drink; if (o.gel === 'own' || o.gel === 'none' || GELS[o.gel]) r.gel = o.gel;
  if (o.ownDrink) r.ownDrink = { name: String(o.ownDrink.name || '').slice(0, 40), carbs: num(o.ownDrink.carbs, 10, 120) ?? 60, ml: num(o.ownDrink.ml, 200, 1000) ?? 500 };
  if (o.ownGel) r.ownGel = { name: String(o.ownGel.name || '').slice(0, 40), carbs: num(o.ownGel.carbs, 10, 120) ?? 25 };
  r.stravaAt = isDay(o.made ?? o.stravaAt) ? o.made ?? o.stravaAt : null;
  r.done = {}; for (const [k, v] of Object.entries(o.done || {})) if (/^\d{4}-W\d\d-\w+$/.test(k)) r.done[k] = String(v).slice(0, 10);
  return r;
}
document.addEventListener('click', e => {
  const warm = e.target.closest('[data-warm]'); if (warm) { warm.parentElement.querySelectorAll('button').forEach(b => b.setAttribute('aria-pressed', b === warm)); return; }
  const tab = e.target.closest('[data-tab]'); if (tab) { U.tab = tab.dataset.tab; draw(); scrollTo(0, 0); return; }
  const b = e.target.closest('[data-act]'); if (b && !b.disabled && acts[b.dataset.act] && !acts[b.dataset.act](b.dataset)) draw();
});
document.addEventListener('input', e => { if (e.target.id === 'place') search(e.target.value); });
document.addEventListener('change', e => {
  if (e.target.id === 'load') { const f = e.target.files[0]; f && (f.size > 5e6 ? Promise.reject(0) : f.text()).then(t => { const m = loadFile(t); save(); draw(); weather(); toast(m); }).catch(() => toast('This is not a Ritje file')); return; }
  const fu = e.target.dataset?.fuel; if (fu) { S[fu] = e.target.value; save(); draw(); toast('Saved'); return; }
  const ow = e.target.dataset?.own; if (ow) {
    const [k, f] = ow.split('.'), v = e.target.value.trim(), n = +v.replace(',', '.'), [a, b] = f === 'ml' ? [200, 1000] : [10, 120];
    if (f === 'name') S[k] = { ...S[k], name: v.slice(0, 40) }; else if (n >= a && n <= b) S[k] = { ...S[k], [f]: n }; else { toast(`Use a number from ${a} to ${b}`); e.target.value = S[k][f]; return; }
    save(); toast('Saved'); return;
  }
  if (e.target.id === 'tripday') { if (okTrip(e.target.value)) { S.trip.start = e.target.value; save(); toast('Your plan moved with it'); draw(); } else { e.target.value = S.trip.start; toast('Pick a day in July'); } return; }
  const k = e.target.dataset?.set; if (!k) return; const raw = e.target.value.replace(',', '.').trim(), v = +raw, [a, b] = { speed: [10, 45], summer: [10, 45], hrmax: [100, 240], ftp: [50, 600] }[k];
  if (!raw && k !== 'speed') S[k] = null; else if (v >= a && v <= b) S[k] = v; else { toast(`Use a number from ${a} to ${b}`); e.target.value = S[k] ?? ''; return; } save(); toast('Saved');
});
addEventListener('ritje-theme', () => { [FIRST, SECOND, OTHER, PAST, EDGE] = LINES[document.documentElement.dataset.theme]; pastFrom = null; draw(); });
$('#sheet').addEventListener('click', e => { if (e.target.id === 'sheet') e.target.close(); });
document.addEventListener('visibilitychange', () => { if (!document.hidden) { if (U.tab === 'ride' && S.start && !U.busy) draw(); weather(); } });
addEventListener('online', () => weather(true));
if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === '127.0.0.1' || location.hostname === 'localhost')) navigator.serviceWorker.register('sw.js').catch(() => {});
navigator.storage?.persist?.().catch(() => {});
draw(); weather();
