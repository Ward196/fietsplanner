// Training plan: three sessions a week, 2027-01-04 to 2027-10-03, built around a ride of several days in July.
// All dates are plain 'YYYY-MM-DD' strings. Day arithmetic runs on UTC day numbers only,
// so the phone's time zone and daylight saving never shift a date.

const START = '2027-01-04'; // a Monday, and ISO week 1 of 2027
const DAY_MS = 86400000;

function dayNumber(date) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(date));
  const ms = m ? Date.UTC(+m[1], +m[2] - 1, +m[3]) : NaN;
  if (!m || dateString(ms / DAY_MS) !== m[0]) throw new RangeError(`Not a date: ${date}`);
  return ms / DAY_MS;
}

function dateString(day) {
  if (!Number.isFinite(day)) return '';
  const d = new Date(day * DAY_MS);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())}`;
}

// ISO week label such as '2027-W01' for a Monday given as a day number.
function isoWeek(mondayDay) {
  const year = new Date((mondayDay + 3) * DAY_MS).getUTCFullYear(); // the Thursday decides the year
  const jan4 = Date.UTC(year, 0, 4) / DAY_MS;
  const firstMonday = jan4 - ((new Date(jan4 * DAY_MS).getUTCDay() + 6) % 7);
  return `${year}-W${String((mondayDay - firstMonday) / 7 + 1).padStart(2, '0')}`;
}

const START_DAY = dayNumber(START);

const E = 'easy', T = 'tempo', H = 'threshold';
// [long ride km, short ride min, run min, short ride intensity, rolling rides ('', 's', 'l'), theme, kind]
// kind: 'rest' = lighter week, 'pair' = two long days in a row, where the second number is the km of the second day.
const BUILD = [
  [45, 45, 25, E, '', 'A calm start'],
  [50, 45, 25, E, '', 'Same again, a little longer'],
  [55, 50, 25, E, '', 'Steady and easy'],
  [40, 40, 20, E, '', 'Lighter week', 'rest'],
  [60, 50, 30, E, '', 'Build the base'],
  [65, 50, 30, E, '', 'Longer, still calm'],
  [70, 55, 30, E, '', 'Almost three hours in the saddle'],
  [50, 45, 25, E, '', 'Lighter week', 'rest'],
  [75, 55, 30, T, '', 'First tempo blocks'],
  [80, 60, 30, T, 'l', 'First rolling long ride'],
  [85, 60, 30, T, '', 'More time at tempo'],
  [55, 45, 25, E, '', 'Lighter week', 'rest'],
  [90, 60, 30, T, 'l', 'Hills on the long ride'],
  [95, 65, 30, H, 's', 'First climb training'],
  [100, 60, 30, T, '', 'Your first 100 km of the year'],
  [65, 50, 25, E, '', 'Lighter week', 'rest'],
  [110, 65, 30, H, 'sl', 'Long and hilly'],
  [90, 50, 25, E, 'l', 'First two days in a row', 'pair'],
  [120, 60, 30, T, '', 'Longer again'],
  [70, 50, 25, E, '', 'Lighter week', 'rest'],
  [100, 65, 25, E, 'l', 'Two days in a row', 'pair'],
  [130, 60, 30, H, 'sl', 'Big hilly ride'],
  [110, 80, 25, E, 'l', 'Two long days in a row', 'pair'],
  [75, 50, 25, E, '', 'Lighter week', 'rest'],
];
const EXTRA = [[115, 65, 30, H, 'sl', 'Keep climbing'], [120, 60, 30, T, '', 'Keep the long ride going']];   // for a trip later in July
const PEAK = [
  [145, 50, 25, E, 'l', 'Your longest training ride'],
  [120, 95, 20, E, 'l', 'Dress rehearsal for the trip', 'pair'],
  [60, 45, 20, E, '', 'Rest up for the trip', 'rest'],
];
const BIG = [130, 50, 25, E, 'l', 'Big ride of July'];           // when no trip is set
const AFTER = [
  [35, 35, 20, E, '', 'Recover from the trip', 'rest'],
  [60, 45, 25, E, '', 'Easy riding'],
  [80, 60, 30, T, '', 'Back into rhythm'],
  [100, 60, 30, T, 'l', 'A nice 100 km'],
  [65, 50, 25, E, '', 'Lighter week', 'rest'],
  [90, 60, 30, H, 'sl', 'Some climbing'],
  [110, 60, 30, T, '', 'Long late summer ride'],
  [120, 55, 30, E, 'l', 'Big ride before autumn'],
  [65, 50, 25, E, '', 'Lighter week', 'rest'],
  [100, 60, 30, T, '', 'One more 100 km'],
  [80, 60, 30, E, '', 'Wind down and enjoy it'],
  [70, 50, 25, E, '', 'Easy autumn riding'],
  [60, 50, 25, E, '', 'Easy autumn riding'],
];
// After the plan: a simple four-week rotation that keeps the fitness.
const KEEP_FIT = [
  [60, 60, 30, E, '', 'Keep it ticking over'],
  [70, 60, 30, T, '', 'A little tempo'],
  [75, 60, 30, E, 'l', 'A longer one'],
  [50, 45, 25, E, '', 'Lighter week', 'rest'],
];
const LENGTH = 39, FIRST = 26, LAST = 30, USUAL = 28;             // trip weeks that fit: 28 June to 1 August

export const TRIP_FROM = '2027-06-28', TRIP_TO = '2027-07-30';
const tripWeek = trip => trip?.start ? Math.min(LAST, Math.max(FIRST, Math.floor((dayNumber(trip.start) - START_DAY) / 7) + 1)) : USUAL;

/** All rows for a trip in week w: the build is made shorter or longer so the last three weeks before it stay the same. */
function rowsFor(w) {
  const skip = USUAL - w, drop = skip > 1 ? [10, 13] : skip > 0 ? [13] : [];
  const build = [...BUILD.filter((_, i) => !drop.includes(i)), ...EXTRA.slice(0, Math.max(0, -skip))];
  return [...build, ...PEAK, BIG, ...AFTER].slice(0, LENGTH);
}

const phaseOf = (n, w) => n > LENGTH ? 'Keep fit' : n <= 8 ? 'Winter base' : n <= 16 ? 'Spring build' : n < w ? 'Trip training' : n === w ? 'The trip' : 'Summer rides';
// Expected average speed in km/h.
const speedOf = n => n > LENGTH ? 25 : n <= 12 ? 25 : n <= 22 ? 25.5 : 26;

function longDetail(km, n, rolling, pair) {
  if (pair) return 'Hold back today and eat well tonight, because you ride again tomorrow.';
  if (km >= 100) return 'Start slower than feels natural, eat something every 30 minutes and take one proper stop.';
  if (rolling) return 'Ride the flat parts easy and take each climb in a light gear without forcing it.';
  if (km >= 75) return 'Keep it easy enough to talk, and eat a little every 30 to 40 minutes.';
  if (n <= 8) return 'Ride at a pace where you can talk in full sentences the whole way.';
  return 'Keep an even, easy pace and finish feeling you could ride another half hour.';
}

function shortDetail(intensity, min) {
  if (intensity === H) return 'Warm up 15 minutes, ride up a climb 6 times at a firm pace and roll down easy each time, then ride home.';
  if (intensity === T) {
    return min >= 65
      ? 'Warm up 15 minutes, ride 2 times 15 minutes at a firm pace with 5 minutes easy between, then roll home.'
      : 'Warm up 15 minutes, ride 2 times 10 minutes at a firm pace with 5 minutes easy between, then roll home.';
  }
  return 'Spin a light gear and keep your breathing calm.';
}

function runDetail(n, recovery) {
  if (recovery) return 'Jog very gently, and walk whenever you like.';
  if (n <= 4) return 'Run slowly enough to talk, with a one-minute walk every 5 minutes if you need it.';
  return 'Run at a pace where you can still chat.';
}

const minutes = (km, speed) => Math.round(((km / speed) * 60) / 5) * 5;

function buildWeek(n, trip) {
  const after = n > LENGTH, w = tripWeek(trip);
  const [km, second, runMin, intensity, rolling, theme, kind] = after ? KEEP_FIT[(n - LENGTH - 1) % KEEP_FIT.length] : rowsFor(w)[n - 1];
  const mondayDay = START_DAY + (n - 1) * 7, week = isoWeek(mondayDay), speed = speedOf(n);
  const recovery = kind === 'rest', pair = kind === 'pair', longRolling = rolling.includes('l'), isTrip = !!trip?.days?.length && !after && n === w;

  const sessions = isTrip
    ? trip.days.map((d, i) => ({
      id: week + '-day' + (i + 1), kind: 'ride', role: 'trip', day: i + 1, date: dateString(dayNumber(trip.start) + i),
      title: 'Day ' + (i + 1) + ': ' + d.from + ' to ' + d.to, detail: d.up + ' m of climbing.',
      min: minutes(d.km, d.up / d.km > 9 ? 21 : 23), km: d.km, up: d.up, intensity: E, hills: 'rolling',
    }))
    : [
      pair ? {
        id: week + '-second', kind: 'ride', role: 'second', title: 'Second day', detail: 'Ride it easy the day after the long one, so your legs learn to start tired.',
        min: minutes(second, speed), km: second, intensity: E, hills: 'flat',
      } : {
        id: week + '-short', kind: 'ride', role: 'short',
        title: intensity === E ? 'Easy short ride' : intensity === T ? 'Tempo ride' : 'Climb training',
        detail: shortDetail(intensity, second),
        min: second, km: Math.round((second / 60) * speed), intensity, hills: rolling.includes('s') ? 'rolling' : 'flat',
      },
      { id: week + '-run', kind: 'run', role: 'run', title: 'Easy run', detail: runDetail(n, recovery), min: runMin, intensity: E, hills: 'flat' },
      {
        id: week + '-long', kind: 'ride', role: 'long',
        title: km >= 100 ? km + ' km ride' : recovery ? 'Shorter weekend ride' : 'Long weekend ride',
        detail: longDetail(km, n, longRolling, pair), min: minutes(km, speed), km, intensity: E, hills: longRolling ? 'rolling' : 'flat',
      },
    ];

  const out = {
    n, monday: dateString(mondayDay), phase: phaseOf(n, w), theme: isTrip ? 'Your trip' : theme, recovery, pair, trip: isTrip,
    totalMin: sessions.reduce((sum, s) => sum + s.min, 0), sessions,
  };
  if (after) out.after = true;
  return out;
}

// The week holding this date. Before the plan: {before:true, starts}. After it: a normal
// week shape from the keep-fit rotation, marked after:true.
// trip: {start:'2027-07-09', days:[{from, to, km, up}]} or nothing.
export function weekFor(date, trip) {
  const offset = dayNumber(date) - START_DAY;
  if (offset < 0) return { before: true, starts: START };
  return buildWeek(Math.floor(offset / 7) + 1, trip);
}

export function allWeeks(trip) {
  return Array.from({ length: LENGTH }, (_, i) => buildWeek(i + 1, trip));
}

export const PLAN_START = START;
export const PLAN_END = dateString(START_DAY + LENGTH * 7 - 1);
