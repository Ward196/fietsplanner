// Turns a planned session into steps with minutes, watts and the place on the route.
const five = x => Math.round(x / 5) * 5;
// share of FTP: [from, to]; from 0 means "stay under"
const ZONE = { warm: [0, .65], easy: [.55, .75], tempo: [.76, .90], climb: [.95, 1.05], rest: [0, .55] };
export const CLIMBS = 6;

/** 'climb', 'tempo' or 'easy' */
export const kindOf = s => s.kind !== 'ride' ? 'run' : s.intensity === 'threshold' ? 'climb' : s.intensity === 'tempo' ? 'tempo' : 'easy';
/** Minutes to ride up a climb once at a firm pace, and to roll down again. */
export const climbMin = c => ({ up: Math.max(1.5, Math.round(c.up / 14 * 2) / 2), down: Math.max(1, Math.round(c.len / 1000 / 24 * 60 * 2) / 2) });

/** [{type, name, min, watts:[lo, hi]|null, hard, km:[from, to]}]. shift = extra minutes of warm-up; climb = {up, len, km} on the route. */
export function steps(s, { ftp = null, shift = 0, climb = null } = {}) {
  const kind = kindOf(s), total = Math.round(s.min), out = [];
  const add = (type, name, min, hard = false) => { if (min > 0) out.push({ type, name, min, hard, watts: ftp && kind !== 'run' ? ZONE[type].map(z => five(z * ftp)) : null, share: ZONE[type] }); };
  if (kind === 'run') add('easy', 'Easy run', total);
  else if (kind === 'easy') { const w = total >= 60 ? 10 : 5; add('warm', 'Warm-up', w); add('easy', 'Steady riding', total - w); }
  else {
    const each = kind === 'climb' ? climbMin(climb || { up: 35, len: 600 }) : { up: total >= 65 ? 15 : 10, down: 5 };
    const want = kind === 'climb' ? CLIMBS : 2, speed = s.km / total;
    let warm = kind === 'climb' && climb?.km ? Math.max(10, Math.round(climb.km / speed)) : 15 + shift, reps = want;
    while (reps > 1 && warm + reps * each.up + (reps - 1) * each.down > total - 5) reps--;
    add('warm', kind === 'climb' ? 'Warm-up, ride to the climb' : 'Warm-up', warm);
    for (let i = 1; i <= reps; i++) { add(kind, kind === 'climb' ? `Climb ${i}` : `Block ${i}`, each.up, true); if (i < reps) add('rest', kind === 'climb' ? 'Roll down' : 'Easy', each.down); }
    add('easy', 'Ride home easy', Math.max(5, Math.round(total - out.reduce((a, x) => a + x.min, 0))));
  }
  let at = 0; const v = s.km ? s.km / total : 0;
  for (const x of out) { x.km = [at * v, (at + x.min) * v]; at += x.min; }
  return out;
}

/** The same steps with repeats taken together, short enough to read on the bike: [{name, min, times, watts, rest}] */
export function summary(list) {
  const hard = list.filter(x => x.hard), out = [];
  for (const x of list) {
    if (x.hard) { if (x === hard[0]) out.push({ ...x, times: hard.length, name: x.type === 'climb' ? 'Up the climb' : 'Blocks', km: null }); }
    else if (x.type === 'rest') { if (!out.some(y => y.type === 'rest')) out.push({ ...x, name: x.name === 'Easy' ? 'Easy in between' : 'Roll down in between', km: null }); }
    else out.push(x);
  }
  return out;
}

const RAD = Math.PI / 180;
const flat = (a, b) => [(b[1] - a[1]) * Math.cos(a[0] * RAD) * 111195, (b[0] - a[0]) * 111195];
/** Distances (km) along a line where you have to brake for a corner. */
export function corners(coords) {
  const gap = 35, p = []; let left = 0, all = 0;
  for (let i = 1; i < coords.length; i++) {
    const [x, y] = flat(coords[i - 1], coords[i]), d = Math.hypot(x, y); let t = left;
    while (t < d) { p.push([coords[i - 1][0] + (coords[i][0] - coords[i - 1][0]) * t / d, coords[i - 1][1] + (coords[i][1] - coords[i - 1][1]) * t / d, (all + t) / 1000]); t += gap; }
    left = t - d; all += d;
  }
  const out = [];
  for (let i = 1; i + 2 < p.length; i++) {
    const [ax, ay] = flat(p[i - 1], p[i]), [bx, by] = flat(p[i + 1], p[i + 2]), turn = Math.abs(Math.atan2(ax * by - ay * bx, ax * bx + ay * by)) / RAD;
    if (turn > 55) { out.push(p[i][2]); i += 3; }
  }
  return out;
}
/** Best moment to start the blocks on this route: {shift, turns}, with as few sharp corners in the blocks as possible. */
export function placeBlocks(coords, s) {
  const c = corners(coords), base = steps(s), room = Math.min(15, Math.max(0, base.at(-1).min - 8)); let best = null;
  for (let shift = 0; shift <= room; shift++) {
    const turns = steps(s, { shift }).filter(x => x.hard).reduce((n, x) => n + c.filter(k => k >= x.km[0] && k <= x.km[1]).length, 0);
    if (!best || turns < best.turns) best = { shift, turns };
  }
  return best;
}
