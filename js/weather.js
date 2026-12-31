// Weather engine: fetch a forecast, score riding windows, spread a week of sessions over the days.
//
// One convention matters everywhere below: an hour row with t='...T13:00' describes the hour that
// STARTS at 13:00. Open-Meteo gives rain, chance of rain, snow and gusts for the hour BEFORE the
// timestamp, so fetchForecast moves those one row back.

const API = 'https://api.open-meteo.com/v1/forecast';
const TIMEOUT_MS = 12000;
const HOURLY = ['temperature_2m', 'apparent_temperature', 'dew_point_2m', 'soil_temperature_0cm',
  'precipitation_probability', 'rain', 'showers', 'snowfall', 'wind_speed_10m', 'wind_gusts_10m',
  'wind_direction_10m', 'weather_code', 'is_day', 'cloud_cover', 'uv_index', 'visibility'];
const DAILY = ['sunrise', 'sunset', 'temperature_2m_min', 'temperature_2m_max', 'weather_code'];

// Score limits. The verdict is always read from the score, so the two cannot disagree.
const GREAT = 85, GOOD = 60, FAIR = 40, UNSAFE_MAX = 10;
const CAP_FAIR = 55, CAP_POOR = 35;

// How much each kind of weather matters.
const PROFILE = {
  ride: { rain: 65, wet: 10, wind: 1, chill: 1, heat: 1, speed: 25, gustNo: 70, gustWarn: 55 },
  run: { rain: 28, wet: 2, wind: 0.5, chill: 0.8, heat: 1.3, speed: 9, gustNo: 80, gustWarn: 65 },
};

/* ---------- small helpers ---------- */

const num = v => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const pad = n => String(n).padStart(2, '0');
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const round1 = v => (v === null ? null : Math.round(v * 10) / 10 + 0);
const round0 = v => (v === null ? null : Math.round(v) + 0);
const hhmm = min => `${pad(Math.floor(min / 60))}:${pad(min % 60)}`;
const minutesOf = iso => {
  const m = /T(\d{2}):(\d{2})/.exec(iso || '');
  return m ? +m[1] * 60 + +m[2] : null;
};
// Whole-day arithmetic on date strings. UTC is only used as a calendar here, never as a clock.
const dayNumber = date => {
  const [y, m, d] = date.split('-').map(Number);
  return Math.round(Date.UTC(y, m - 1, d) / 86400000);
};
const dateOfDay = n => {
  const d = new Date(n * 86400000);
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
};
const weekday = date => (dayNumber(date) + 3) % 7; // 0 = Monday

/** Straight lines between [x, y] points, flat outside them. */
function curve(points, x) {
  if (x <= points[0][0]) return points[0][1];
  for (let i = 1; i < points.length; i++) {
    const [x1, y1] = points[i];
    if (x <= x1) {
      const [x0, y0] = points[i - 1];
      return y0 + (y1 - y0) * (x - x0) / (x1 - x0);
    }
  }
  return points[points.length - 1][1];
}

/* ---------- weather codes ---------- */

const CODES = {
  0: 'Clear', 1: 'Mostly clear', 2: 'Partly cloudy', 3: 'Overcast', 45: 'Fog', 48: 'Freezing fog',
  51: 'Light drizzle', 53: 'Drizzle', 55: 'Heavy drizzle', 56: 'Light freezing drizzle', 57: 'Freezing drizzle',
  61: 'Light rain', 63: 'Rain', 65: 'Heavy rain', 66: 'Light freezing rain', 67: 'Freezing rain',
  71: 'Light snow', 73: 'Snow', 75: 'Heavy snow', 77: 'Snow grains',
  80: 'Light showers', 81: 'Showers', 82: 'Heavy showers', 85: 'Light snow showers', 86: 'Snow showers',
  95: 'Thunderstorm', 96: 'Thunderstorm with hail', 97: 'Heavy thunderstorm', 98: 'Thunderstorm',
  99: 'Thunderstorm with heavy hail',
};
const isFreezing = c => c === 56 || c === 57 || c === 66 || c === 67;
const isThunder = c => c !== null && c >= 95 && c <= 99;
const isSnow = c => c !== null && ((c >= 71 && c <= 77) || c === 85 || c === 86);
const isFog = c => c === 45 || c === 48;
const codeRank = c => (isThunder(c) ? 900 : isFreezing(c) ? 800 : isSnow(c) ? 700 : isFog(c) ? 150 : 200) + c;

export function codeText(code) {
  return CODES[num(code)] ?? 'Unknown';
}

/* ---------- fetching ---------- */

function weatherError(code, message, cause) {
  const e = new Error(message, cause ? { cause } : undefined);
  e.name = 'WeatherError';
  e.code = code;
  return e;
}

/** Unix seconds -> 'YYYY-MM-DDTHH:MM' on the clock of that time zone. */
function localClock(tz) {
  const f = new Intl.DateTimeFormat('en-GB', {
    timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
  });
  return sec => {
    if (num(sec) === null) return null;
    const p = {};
    for (const { type, value } of f.formatToParts(new Date(sec * 1000))) p[type] = value;
    return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`;
  };
}

/**
 * Asks for unix times instead of local strings on purpose: Open-Meteo labels the whole forecast with
 * today's UTC offset, so its own local strings are an hour wrong after a clock change.
 * Next to `hours` the result has `before`: the hours of yesterday, needed to judge ice and wet roads
 * this morning. Hours also carry `dew` and `ground` (surface temperature).
 */
export async function fetchForecast({ lat, lon, signal } = {}) {
  if (num(lat) === null || num(lon) === null || Math.abs(lat) > 90 || Math.abs(lon) > 180) {
    throw weatherError('place', 'Choose a valid start place first.');
  }
  // Two decimals is about 1 km: plenty for weather, and it keeps the exact start private.
  const url = `${API}?latitude=${lat.toFixed(2)}&longitude=${lon.toFixed(2)}&hourly=${HOURLY.join(',')}`
    + `&daily=${DAILY.join(',')}&timezone=auto&timeformat=unixtime&wind_speed_unit=kmh&forecast_days=10&past_days=1`;

  const ctl = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => { timedOut = true; ctl.abort(); }, TIMEOUT_MS);
  const stop = () => ctl.abort();
  if (signal?.aborted) stop();
  signal?.addEventListener('abort', stop, { once: true });
  try {
    const res = await fetch(url, { signal: ctl.signal });
    if (res.status === 429) throw weatherError('limit', 'Too many weather requests. Try again in a few minutes.');
    if (res.status === 400) throw weatherError('place', 'The weather service does not accept this place.');
    if (!res.ok) throw weatherError('server', `The weather service has a problem (${res.status}). Try again later.`);
    let data;
    try {
      data = await res.json();
    } catch (e) {
      if (ctl.signal.aborted) throw e;
      throw weatherError('data', 'The weather service sent an unreadable answer.', e);
    }
    return parseForecast(data);
  } catch (e) {
    if (e.name === 'WeatherError') throw e;
    if (timedOut) throw weatherError('timeout', 'The weather service took too long. Try again.', e);
    if (signal?.aborted) throw e; // the caller cancelled it: not an error to show
    throw weatherError('network', 'Could not reach the weather service. Check your connection.', e);
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', stop);
  }
}

function parseForecast(data) {
  const H = data?.hourly, D = data?.daily, tz = data?.timezone;
  if (!tz || !Array.isArray(H?.time) || !Array.isArray(D?.time) || !H.time.length || !D.time.length) {
    throw weatherError('data', 'The weather service sent an incomplete forecast.');
  }
  const local = localClock(tz);
  const at = (o, key, i) => num(o[key]?.[i]);
  const fetchedAt = Date.now();
  const today = local(fetchedAt / 1000).slice(0, 10);

  const days = D.time.map((sec, i) => ({
    date: local(sec + 43200).slice(0, 10), // noon, so a clock change cannot move it to another date
    sunrise: local(at(D, 'sunrise', i)),
    sunset: local(at(D, 'sunset', i)),
    tmin: at(D, 'temperature_2m_min', i),
    tmax: at(D, 'temperature_2m_max', i),
    code: at(D, 'weather_code', i),
  })).filter(d => d.date >= today);

  const rows = H.time.map((sec, i) => {
    const rain = at(H, 'rain', i + 1), showers = at(H, 'showers', i + 1);
    const c0 = at(H, 'weather_code', i), c1 = at(H, 'weather_code', i + 1);
    const isDay = at(H, 'is_day', i);
    return {
      t: local(sec),
      temp: at(H, 'temperature_2m', i),
      feels: at(H, 'apparent_temperature', i),
      rainProb: at(H, 'precipitation_probability', i + 1),
      rain: rain === null || showers === null ? null : round1(rain + showers),
      snow: at(H, 'snowfall', i + 1),
      wind: at(H, 'wind_speed_10m', i),
      gust: at(H, 'wind_gusts_10m', i + 1),
      windDir: at(H, 'wind_direction_10m', i),
      // Codes from 51 up describe the rain or snow of the past hour, so they move along with it.
      code: c0 === null || c1 === null ? null : c1 >= 51 || c0 >= 51 ? c1 : c0,
      isDay: isDay === null ? null : isDay === 1,
      cloud: at(H, 'cloud_cover', i),
      uv: at(H, 'uv_index', i),
      vis: at(H, 'visibility', i),
      dew: at(H, 'dew_point_2m', i),
      ground: at(H, 'soil_temperature_0cm', i),
    };
  });
  if (!days.length) throw weatherError('data', 'The weather service sent an old forecast.');
  const first = days[0].date, last = days[days.length - 1].date;
  return {
    fetchedAt, tz, days,
    hours: rows.filter(r => r.t.slice(0, 10) >= first && r.t.slice(0, 10) <= last),
    before: rows.filter(r => r.t.slice(0, 10) < first),
  };
}

/* ---------- the road through time: wet, icy, snowed over ---------- */

/** One pass over all hours in order. Unknown values are read as the unsafe option. */
function roadStates(rows, dayByDate) {
  const states = [];
  let water = 0, snowCm = 0, cold = false, damp = false, thaw = 0;
  let clearedAgo = 99;
  rows.forEach((r, i) => {
    const date = r.t.slice(0, 10), month = +date.slice(5, 7);
    const coldSeason = month >= 10 || month <= 4;
    const night = !r.isDay;
    let temp = num(r.temp);
    if (temp === null) temp = num(dayByDate.get(date)?.tmin) ?? (coldSeason ? 0 : 10);
    const cloud = num(r.cloud), wind = num(r.wind), dew = num(r.dew), ground = num(r.ground);
    const code = num(r.code), rain = num(r.rain), snow = num(r.snow);

    // Under a clear, calm night sky the road gets colder than the air.
    const clearCalm = night && (cloud === null || cloud < 50) && (wind === null || wind < 12);
    const surface = ground !== null ? Math.min(temp, ground) : temp - (clearCalm ? 2 : night ? 0.5 : 0);

    const fell = rain === null ? (temp <= 3 ? 0.2 : 0) : rain;
    water = Math.min(0.8, water + fell + (snow ?? 0));
    snowCm += snow ?? 0;
    if (isSnow(code)) water = Math.max(water, 0.3);
    if (temp > 0.5) snowCm = Math.max(0, snowCm - 0.1 - 0.1 * temp - 0.2 * (rain ?? 0));

    if (surface <= 0 || isFreezing(code)) {
      cold = true;
      thaw = 0;
      if (dew === null || temp - dew <= 1.5 || isFog(code) || i < 6) damp = true;
      if (isFreezing(code)) water = Math.max(water, 0.3);
    } else if (cold) {
      thaw += Math.max(0, temp - 0.5) + (r.isDay && cloud !== null && cloud < 50 ? 0.5 : 0);
    }
    const wasIce = states.length > 0 && states[states.length - 1].ice;
    const ice = cold && (damp || water > 0.02);
    clearedAgo = ice ? 0 : wasIce ? 1 : clearedAgo + 1;
    states.push({ ice, frost: cold && !ice, wet: water > 0.1, snowLying: snowCm >= 0.5, clearedAgo });

    // This hour still counts as icy; the next one may be free.
    if (cold && thaw >= 3) { cold = false; damp = false; thaw = 0; }
    const drying = surface <= 0 ? 0.02
      : (0.04 + (night ? 0 : 0.06) + Math.max(0, temp) * 0.012 + (wind ?? 0) * 0.004) * (cloud === null || cloud > 80 ? 0.8 : 1);
    if (fell === 0) water = Math.max(0, water - drying);
  });
  return states;
}

/** Everything that is the same for all windows of one forecast. */
function prepare(forecast) {
  const days = forecast?.days ?? [], hours = forecast?.hours ?? [];
  const dayByDate = new Map(days.map(d => [d.date, d]));
  const rows = [...(forecast?.before ?? []), ...hours];
  const states = roadStates(rows, dayByDate);
  const byDate = new Map();
  const index = new Map();
  rows.forEach((r, i) => {
    index.set(r.t.slice(0, 13), i);
    const date = r.t.slice(0, 10);
    if (!byDate.has(date)) byDate.set(date, []);
    byDate.get(date).push(i);
  });
  const light = new Map(days.map(d => {
    const own = (byDate.get(d.date) ?? []).filter(i => rows[i].isDay);
    // Without sun times, fall back to whole hours that are marked as day.
    const rise = minutesOf(d.sunrise) ?? (own.length ? minutesOf(rows[own[0]].t) : null);
    const set = minutesOf(d.sunset) ?? (own.length ? minutesOf(rows[own[own.length - 1]].t) : null);
    const temps = (byDate.get(d.date) ?? [])
      .filter(i => rise !== null && set !== null && minutesOf(rows[i].t) >= rise && minutesOf(rows[i].t) < set)
      .map(i => num(rows[i].temp)).filter(v => v !== null);
    return [d.date, { rise, set, max: temps.length ? Math.max(...temps) : null, min: temps.length ? Math.min(...temps) : null }];
  }));
  return { days, rows, states, byDate, index, light };
}

/* ---------- scoring ---------- */

/** Standard wind chill (valid from 10 C down), eased back to the air temperature at 20 C. */
function chill(temp, speed) {
  if (speed < 5 || temp >= 20) return temp;
  const v = speed ** 0.16;
  const wc = t => 13.12 + 0.6215 * t - 11.37 * v + 0.3965 * t * v;
  return temp <= 10 ? Math.min(temp, wc(temp)) : temp - (10 - wc(10)) * (20 - temp) / 10;
}

const RAIN_PROB = [[10, 0], [30, 0.15], [60, 0.5], [90, 0.85]];
const RAIN_MM = [[0, 0], [0.1, 0.15], [0.5, 0.5], [1, 0.75], [2, 1]];
const WIND = [[12, 0], [20, 6], [30, 20], [40, 40], [50, 55]];
const GUST = [[35, 0], [45, 8], [55, 24], [65, 42], [80, 60]];
const CHILL = [[-15, 55], [-10, 36], [-6, 23], [-3, 17], [0, 12], [5, 4], [10, 0]];
const HEAT = [[24, 0], [28, 8], [31, 20], [34, 38], [38, 60]];
const UV = [[5, 0], [8, 7], [11, 12]];

const POINTS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
const compass = deg => POINTS[Math.round((((deg % 360) + 360) % 360) / 45) % 8];

/** Score any stretch of one date. Returns null when an hour row is absent or holds no weather at all. */
function scoreStretch(ctx, date, startMin, endMin, activity, daylight) {
  const P = PROFILE[activity] ?? PROFILE.ride;
  const segs = [];
  for (let h = Math.floor(startMin / 60); h * 60 < endMin; h++) {
    const i = ctx.index.get(`${date}T${pad(h)}`);
    if (i === undefined) return null;
    segs.push({ i, r: ctx.rows[i], s: ctx.states[i], w: (Math.min(endMin, h * 60 + 60) - Math.max(startMin, h * 60)) });
  }
  const KEYS = ['temp', 'rainProb', 'rain', 'wind', 'gust', 'code'];
  if (!segs.length || segs.some(({ r }) => KEYS.every(k => num(r[k]) === null))) return null;

  const total = segs.reduce((a, x) => a + x.w, 0);
  const vals = key => segs.map(({ r }) => num(r[key])).filter(v => v !== null);
  const max = key => { const v = vals(key); return v.length ? Math.max(...v) : null; };
  const mean = key => {
    const v = segs.filter(({ r }) => num(r[key]) !== null);
    return v.length ? v.reduce((a, x) => a + x.r[key] * x.w, 0) / v.reduce((a, x) => a + x.w, 0) : null;
  };
  /** Mix of the average and the worst hour, so one bad hour in a long ride still counts. */
  const mix = (f, worst = 0.4) => {
    const p = segs.map(x => ({ v: f(x), w: x.w }));
    return (1 - worst) * p.reduce((a, x) => a + x.v * x.w, 0) / total + worst * Math.max(...p.map(x => x.v));
  };
  const firstAt = test => { const x = segs.find(test); return x && x.r.t.slice(11, 16); };

  /* Penalties */
  const pen = {};
  pen.rain = P.rain * mix(({ r }) => {
    const p = num(r.rainProb), mm = num(r.rain);
    const byProb = p === null ? 0 : curve(RAIN_PROB, p) * (mm === 0 ? 0.6 : 1);
    const byMm = mm === null ? 0 : curve(RAIN_MM, mm) * (p === null ? 1 : 0.5 + p / 200);
    return Math.max(byProb, byMm);
  }, 0.5);
  pen.wet = P.wet * mix(({ s }) => (s.wet ? 1 : 0), 0);
  pen.wind = P.wind * mix(({ r }) => {
    const wind = num(r.wind), gust = num(r.gust);
    const a = wind === null ? 0 : curve(WIND, wind);
    const b = curve(GUST, gust ?? (wind ?? 0) * 1.6);
    return Math.max(a, b) + 0.5 * Math.min(a, b);
  });
  pen.chill = P.chill * mix(({ r }) => (num(r.temp) === null ? 0
    : curve(CHILL, chill(r.temp, Math.hypot(P.speed, num(r.wind) ?? 10)))));
  pen.heat = P.heat * mix(({ r }) => curve(HEAT, Math.max(num(r.feels) ?? -99, num(r.temp) ?? -99)) + curve(UV, num(r.uv) ?? 0));
  pen.cloud = mix(({ r }) => (num(r.cloud) ?? 100) * 0.03, 0);
  pen.frost = segs.some(x => x.s.frost) ? 12 : 0;
  // Shady corners stay slippery a while longer than the forecast says.
  pen.justThawed = segs.some(x => !x.s.ice && x.s.clearedAgo <= 2) ? 15 : 0;

  const sun = ctx.light.get(date);
  const temp = mean('temp');
  if (daylight && sun) {
    if (temp !== null && sun.max !== null && temp < 15) pen.warmth = clamp((sun.max - temp) * 1.5, 0, 7);
    const edge = gap => curve([[20, 3], [75, 0]], gap);
    pen.light = edge(startMin - sun.rise) + edge(sun.set - endMin);
  }

  /* Hazards: `unsafe` means do not go, `cautions` only pull the score down. */
  const unsafe = [], cautions = [];
  let cap = 100;
  const caution = (text, limit) => { cautions.push(text); cap = Math.min(cap, limit); };

  const thunder = firstAt(x => isThunder(num(x.r.code)));
  if (thunder) unsafe.push(`Thunderstorm around ${thunder}`);
  const freezing = firstAt(x => isFreezing(num(x.r.code)));
  if (freezing) unsafe.push(`Freezing rain around ${freezing}`);
  const icy = segs.find(x => x.s.ice);
  if (icy) unsafe.push(iceText(ctx, date, icy.i));
  const snowing = firstAt(x => isSnow(num(x.r.code)) || num(x.r.snow) > 0);
  if (snowing) unsafe.push(`Snow around ${snowing}`);
  else if (segs.some(x => x.s.snowLying)) unsafe.push('Snow on the road');

  const vis = vals('vis').length ? Math.min(...vals('vis')) : null;
  const fogBlind = firstAt(x => isFog(num(x.r.code)) && num(x.r.vis) === null);
  if (vis !== null && vis < 300) unsafe.push(`Dense fog, visibility ${Math.max(10, Math.round(vis / 10) * 10)} m`);
  else if (fogBlind) caution(`Fog around ${fogBlind}`, CAP_POOR);
  else if (vis !== null && vis < 1000) { pen.fog = 25; caution(`Fog, visibility ${Math.round(vis / 100) * 100} m`, CAP_FAIR); }
  else if (segs.some(x => isFog(num(x.r.code)))) { pen.fog = 10; cautions.push('Misty'); }

  const gust = max('gust');
  if (gust !== null && gust >= P.gustNo) unsafe.push(`Gusts up to ${Math.round(gust)} km/h`);
  else if (gust !== null && gust >= P.gustWarn) caution(`Gusts up to ${Math.round(gust)} km/h`, CAP_FAIR);
  const wind = mean('wind');
  if (max('wind') !== null && max('wind') >= 55) unsafe.push(`Storm wind, ${Math.round(max('wind'))} km/h`);

  const hot = Math.max(max('feels') ?? -99, max('temp') ?? -99);
  if (hot >= 40) unsafe.push(`Extreme heat, feels like ${Math.round(hot)} °C`);
  else if (hot >= 34) caution(`Very hot, feels like ${Math.round(hot)} °C`, CAP_POOR);

  if (!thunder) {
    const near = [segs[0].i - 1, segs[segs.length - 1].i + 1].map(i => ctx.rows[i]).find(r => r && isThunder(num(r.code)));
    if (near) caution(`Thunderstorm close by around ${near.t.slice(11, 16)}`, CAP_FAIR);
  }
  if ((max('rain') ?? 0) >= 8) caution('Very heavy rain', CAP_POOR);

  /* Missing values may never look like good weather. */
  const MISSING = { temp: 'Temperature missing', rain: 'Rain amount missing', rainProb: 'Chance of rain missing',
    wind: 'Wind forecast missing', gust: 'Gust forecast missing', code: 'Weather type missing' };
  const gaps = Object.keys(MISSING).filter(k => segs.some(({ r }) => num(r[k]) === null));
  if (gaps.length) cap = Math.min(cap, gaps.length === 1 ? CAP_FAIR : CAP_POOR);

  const raw = Math.min(cap, 100 - Object.values(pen).reduce((a, b) => a + b, 0));
  const exact = unsafe.length ? clamp(raw, 0, 100) * UNSAFE_MAX / 100 : clamp(raw, UNSAFE_MAX + 1, 100);
  const score = Math.round(exact);
  const verdict = score >= GREAT ? 'great' : score >= GOOD ? 'good' : score >= FAIR ? 'fair' : score > UNSAFE_MAX ? 'poor' : 'no';

  /* Summary */
  const feelsOf = r => num(r.feels) ?? (num(r.temp) === null ? null : chill(r.temp, num(r.wind) ?? 0));
  const feelsAll = segs.map(({ r, w }) => ({ v: feelsOf(r), w })).filter(x => x.v !== null);
  const feels = feelsAll.length ? feelsAll.reduce((a, x) => a + x.v * x.w, 0) / feelsAll.reduce((a, x) => a + x.w, 0) : null;
  const rainMm = vals('rain').length ? segs.reduce((a, x) => a + (num(x.r.rain) ?? 0) * x.w / 60, 0) : null;
  const summary = {
    temp: round1(temp), feels: round1(feels),
    feelsMin: feelsAll.length ? round1(Math.min(...feelsAll.map(x => x.v))) : null,
    rainProb: round0(max('rainProb')), rainMm: round1(rainMm),
    wind: round0(wind), gust: round0(gust), windDir: meanDirection(segs), code: mainCode(segs), uv: round1(max('uv')),
  };

  /* Reasons, most important first */
  const reasons = [...unsafe, ...cautions];
  const p = summary.rainProb, mm = summary.rainMm;
  if (mm !== null && mm >= 0.1) reasons.push(p !== null && p < 70 ? `${p}% chance of rain, ${mm} mm` : `Rain, about ${mm} mm`);
  else if (p !== null && p >= 25) reasons.push(`${p}% chance of rain`);
  else if (!gaps.includes('rain') && !gaps.includes('rainProb')) reasons.push('Dry');
  gaps.forEach(k => reasons.push(MISSING[k]));
  if (summary.wind !== null) {
    reasons.push(`Wind ${summary.wind} km/h${summary.windDir === null ? '' : ` from ${compass(summary.windDir)}`}`);
  }
  if (summary.temp !== null) {
    const t = Math.round(summary.temp) + 0, f = Math.round(summary.feels) + 0;
    reasons.push(Math.abs(t - f) >= 2 ? `${t} °C, feels like ${f} °C` : `${t} °C`);
  }
  if (pen.wet > 0 && !(mm >= 0.1)) reasons.push('Wet roads');
  if (!icy && pen.frost) reasons.push('Frost possible');
  if (!icy && daylight) {
    const morning = (ctx.byDate.get(date) ?? []).find(i => ctx.states[i].ice && minutesOf(ctx.rows[i].t) >= (sun?.rise ?? 0) - 60);
    if (morning !== undefined && minutesOf(ctx.rows[morning].t) < startMin) reasons.push(iceText(ctx, date, morning));
  }
  if (daylight && sun && sun.max !== null && temp !== null) {
    if (temp < 15 && sun.max - sun.min >= 2 && sun.max - temp < 0.8) reasons.push('Warmest part of the day');
    else if (sun.max >= 26 && sun.max - temp >= 3 && startMin < 720) reasons.push('Before the heat');
  }
  return { exact, score, verdict, reasons, hazards: [...unsafe, ...cautions], summary };
}

/** 'Ice possible until 11:00' for the icy spell that row i belongs to. */
function iceText(ctx, date, i) {
  const { rows, states, light } = ctx;
  let a = i, b = i;
  while (a > 0 && states[a - 1].ice) a--;
  while (b < rows.length && states[b].ice) b++;
  const sun = light.get(date), rise = sun?.rise ?? 480, set = sun?.set ?? 1020;
  const from = rows[a].t.slice(0, 10) < date ? 0 : minutesOf(rows[a].t);
  const until = b < rows.length && rows[b].t.slice(0, 10) === date ? minutesOf(rows[b].t) : 1440;
  if (until < set) return `Ice possible until ${hhmm(until)}`;
  return from > rise + 60 ? `Ice possible from ${hhmm(from)}` : 'Ice possible all day';
}

function meanDirection(segs) {
  let x = 0, y = 0, any = false;
  for (const { r, w } of segs) {
    const d = num(r.windDir);
    if (d === null) continue;
    const k = w * Math.max(0.1, num(r.wind) ?? 1);
    x += Math.sin(d * Math.PI / 180) * k;
    y += Math.cos(d * Math.PI / 180) * k;
    any = true;
  }
  return any ? (Math.round(Math.atan2(x, y) * 180 / Math.PI) + 360) % 360 : null;
}

/** The worst weather in the window; for plain clouds, the most common kind. */
function mainCode(segs) {
  const known = segs.filter(({ r }) => num(r.code) !== null);
  if (!known.length) return null;
  const worst = known.map(x => x.r.code).reduce((a, b) => (codeRank(b) > codeRank(a) ? b : a));
  if (worst > 3) return worst;
  const share = new Map();
  for (const { r, w } of known) share.set(r.code, (share.get(r.code) ?? 0) + w);
  return [...share].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0][0];
}

/* ---------- windows ---------- */

function nowIn(forecast, now) {
  if (typeof now === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(now)) return now.slice(0, 16);
  return localClock(forecast?.tz || 'Europe/Brussels')(Math.floor(Date.now() / 1000));
}

/** All windows of one date, best first. */
function windowsOn(ctx, date, { durationMin, now, marginMin = 20, stepMin = 30, activity = 'ride' }) {
  const today = now.slice(0, 10);
  const sun = ctx.light.get(date);
  if (date < today || !sun || sun.rise === null || sun.set === null || !(durationMin > 0) || !(stepMin > 0)) return [];
  const dur = Math.ceil(durationMin);
  const from = Math.max(Math.ceil(sun.rise + marginMin), date === today ? minutesOf(now) : 0);
  const last = Math.floor(sun.set - marginMin) - dur;
  const starts = [];
  for (let s = Math.ceil(from / stepMin) * stepMin; s <= last; s += stepMin) starts.push(s);
  // A long ride on a short day may only fit between the steps.
  const tight = Math.ceil(from / 5) * 5;
  if (!starts.length && tight <= last) starts.push(tight);

  const out = [];
  for (const s of starts) {
    const res = scoreStretch(ctx, date, s, s + dur, activity, true);
    if (!res) continue;
    const { exact, ...rest } = res;
    out.push({ exact, win: { date, start: `${date}T${hhmm(s)}`, end: `${date}T${hhmm(s + dur)}`, ...rest } });
  }
  return out.sort(byScore);
}
const byScore = (a, b) => b.exact - a.exact || (a.win.start < b.win.start ? -1 : a.win.start > b.win.start ? 1 : 0);

/** opts.activity ('ride' by default, or 'run') picks how strict the weather rules are. */
export function bestWindows(forecast, opts = {}) {
  const ctx = prepare(forecast), now = nowIn(forecast, opts.now);
  const dates = ctx.days.map(d => d.date).filter(d => !opts.dates || opts.dates.includes(d));
  return dates.flatMap(d => windowsOn(ctx, d, { ...opts, now })).sort(byScore).map(x => x.win);
}

/** `best` can have verdict 'no': its reasons then say why nobody should ride that day. */
export function bestPerDay(forecast, opts = {}) {
  const ctx = prepare(forecast), now = nowIn(forecast, opts.now);
  return ctx.days.map(({ date }) => ({ date, best: windowsOn(ctx, date, { ...opts, now })[0]?.win ?? null }));
}

/** Weather score of every hour of a date. `score` is null when the forecast has no data for that hour. */
export function hourScores(forecast, date) {
  const ctx = prepare(forecast);
  return (ctx.byDate.get(date) ?? []).map(i => {
    const r = ctx.rows[i], m = minutesOf(r.t);
    return { t: r.t, score: scoreStretch(ctx, date, m, m + 60, 'ride', false)?.score ?? null, isDay: !!r.isDay };
  });
}

/* ---------- planning a week ---------- */

function mondayOf(sessions, now) {
  for (const s of sessions) {
    const m = /^(\d{4})-W(\d{2})/.exec(s?.id ?? '');
    if (m) {
      const jan4 = `${m[1]}-01-04`; // always in ISO week 1
      return dayNumber(jan4) - weekday(jan4) + (+m[2] - 1) * 7;
    }
  }
  const today = now.slice(0, 10);
  return dayNumber(today) - weekday(today);
}

/**
 * Tries every way to put the sessions on the days that are left and keeps the best total.
 * Order of importance: place as many sessions as possible, long ride in the weekend, rest between
 * hard days, then the weather.
 */
export function planWeek(forecast, sessions = [], { now, marginMin, stepMin } = {}) {
  const ctx = prepare(forecast);
  const clock = nowIn(forecast, now), today = clock.slice(0, 10);
  const monday = mondayOf(sessions, clock);
  const week = [0, 1, 2, 3, 4, 5, 6].map(i => dateOfDay(monday + i));

  const options = sessions.map(session => {
    const activity = session.kind === 'run' ? 'run' : 'ride';
    const best = week.map(date => {
      const x = windowsOn(ctx, date, { durationMin: session.min, now: clock, marginMin, stepMin, activity })[0];
      return x && x.win.verdict !== 'no' ? x : null;
    });
    let allowed = best.map(x => x !== null);
    if (session.date) allowed = allowed.map((ok, i) => ok && week[i] === session.date);
    if (session.role === 'second') allowed = allowed.map((ok, i) => ok && i >= 4);
    if (session.role === 'long') {
      const weekend = Math.max(best[5]?.exact ?? 0, best[6]?.exact ?? 0);
      // A weekend beyond the forecast is unknown, not bad: wait for it.
      const known = [5, 6].every(i => week[i] < today || ctx.light.has(week[i]));
      allowed = allowed.map((ok, i) => ok && (i >= 5 || (known && weekend < FAIR && best[i].exact >= weekend + 20)));
    }
    return { best, allowed };
  });

  const long = sessions.map(s => s.role === 'long');
  const hard = sessions.map((s, k) => long[k] || (!!s.intensity && s.intensity !== 'easy'));
  const pair = (a, b) => (sessions[a].role === 'second' && long[b]) || (sessions[b].role === 'second' && long[a]);
  const value = pick => {
    let v = 0, gap = 7;
    pick.forEach((day, k) => {
      if (day === null) return;
      v += (long[k] ? 450 : 300) + options[k].best[day].exact * (long[k] ? 1.5 : sessions[k].kind === 'run' ? 0.8 : 1);
      for (let j = 0; j < k; j++) {
        if (pick[j] === null) continue;
        const d = Math.abs(pick[j] - day);
        if (pair(k, j)) { v += d === 1 ? (long[k] === (day < pick[j]) ? 70 : 50) : -60; continue; }   // two days in a row on purpose
        gap = Math.min(gap, d);
        if (d === 1) v -= hard[k] && hard[j] ? 45 : 12;
      }
    });
    return v + gap * 2;
  };

  let top = -Infinity, chosen = sessions.map(() => null);
  const pick = [];
  const used = new Set();
  const search = k => {
    if (k === sessions.length) {
      const v = value(pick);
      if (v > top + 1e-9) { top = v; chosen = [...pick]; }
      return;
    }
    for (let d = 0; d < 7; d++) {
      if (used.has(d) || !options[k].allowed[d]) continue;
      used.add(d); pick.push(d);
      search(k + 1);
      used.delete(d); pick.pop();
    }
    pick.push(null);
    search(k + 1);
    pick.pop();
  };
  search(0);
  return sessions.map((session, k) => ({ session, window: chosen[k] === null ? null : options[k].best[chosen[k]].win }));
}
