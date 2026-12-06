// Recurrence for repeating jobs.
//
// The `recurrence` column on team_jobs is a short string. A repeating job is
// regenerated when it is completed: the next occurrence's due date is computed
// here from the pattern and the job's current due date, so a weekly job due
// Monday comes back due the next Monday however late it was ticked.
//
// Stored forms:
//   none                      — not repeating
//   daily / weekly            — every 1 day / 1 week
//   fortnightly               — every 2 weeks
//   monthly                   — same day of the month, next month
//   everyNdays:<n>            — every n days
//   everyNweeks:<n>           — every n weeks
//   everyNmonths:<n>          — every n months, same day of the month
//   nthweekday:<nth>:<wd>     — the nth weekday of each month
//                               nth 1..5 (5 = last), wd 0..6 (Sun..Sat)
//                               e.g. nthweekday:3:3 = the 3rd Wednesday

const pad = (n) => String(n).padStart(2, '0');

export const toISO = (dt) =>
  `${dt.getFullYear()}-${pad(dt.getMonth() + 1)}-${pad(dt.getDate())}`;

const fromISO = (iso) => {
  const [y, m, d] = String(iso).split('T')[0].split('-').map(Number);
  return new Date(y, (m || 1) - 1, d || 1);
};

const todayISO = () => toISO(new Date());

export const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const ORDINALS = { 1: '1st', 2: '2nd', 3: '3rd', 4: '4th', 5: 'last' };

export const parseRecurrence = (rec) => {
  const s = String(rec || 'none').trim();
  if (!s || s === 'none') return { type: 'none' };
  if (s === 'daily') return { type: 'days', n: 1 };
  if (s === 'weekly') return { type: 'weeks', n: 1 };
  if (s === 'fortnightly') return { type: 'weeks', n: 2 };
  if (s === 'monthly') return { type: 'months', n: 1 };
  let m;
  if ((m = s.match(/^everyNdays:(\d+)$/))) return { type: 'days', n: Math.max(1, parseInt(m[1], 10)) };
  if ((m = s.match(/^everyNweeks:(\d+)$/))) return { type: 'weeks', n: Math.max(1, parseInt(m[1], 10)) };
  if ((m = s.match(/^everyNmonths:(\d+)$/))) return { type: 'months', n: Math.max(1, parseInt(m[1], 10)) };
  if ((m = s.match(/^nthweekday:([1-5]):([0-6])$/))) return { type: 'nthweekday', nth: parseInt(m[1], 10), weekday: parseInt(m[2], 10) };
  return { type: 'none' };
};

export const isRepeating = (rec) => parseRecurrence(rec).type !== 'none';

const daysInMonth = (y, mIdx) => new Date(y, mIdx + 1, 0).getDate();

const addDays = (dt, n) => {
  const d = new Date(dt);
  d.setDate(d.getDate() + n);
  return d;
};

const addMonthsClamped = (dt, n) => {
  const anchor = new Date(dt.getFullYear(), dt.getMonth() + n, 1);
  const day = Math.min(dt.getDate(), daysInMonth(anchor.getFullYear(), anchor.getMonth()));
  return new Date(anchor.getFullYear(), anchor.getMonth(), day);
};

// The nth weekday of a month. nth 5 means the last one.
const nthWeekdayOfMonth = (y, mIdx, nth, weekday) => {
  if (nth >= 5) {
    const last = new Date(y, mIdx + 1, 0);
    const back = (last.getDay() - weekday + 7) % 7;
    return new Date(y, mIdx, last.getDate() - back);
  }
  const first = new Date(y, mIdx, 1);
  const offset = (weekday - first.getDay() + 7) % 7;
  return new Date(y, mIdx, 1 + offset + (nth - 1) * 7);
};

/**
 * The next due date (yyyy-mm-dd) after `baseISO`, strictly later than
 * `afterISO` (default today) so a regenerated job is never already due.
 * Returns null when the job does not repeat.
 */
export const nextDueDate = (rec, baseISO, afterISO = todayISO()) => {
  const p = parseRecurrence(rec);
  if (p.type === 'none') return null;
  const after = fromISO(afterISO);
  const base = baseISO ? fromISO(baseISO) : fromISO(afterISO);

  if (p.type === 'days' || p.type === 'weeks') {
    const step = p.type === 'weeks' ? p.n * 7 : p.n;
    let next = addDays(base, step);
    while (next <= after) next = addDays(next, step);
    return toISO(next);
  }
  if (p.type === 'months') {
    let next = addMonthsClamped(base, p.n);
    while (next <= after) next = addMonthsClamped(next, p.n);
    return toISO(next);
  }
  if (p.type === 'nthweekday') {
    let y = base.getFullYear();
    let mIdx = base.getMonth();
    let cand = nthWeekdayOfMonth(y, mIdx, p.nth, p.weekday);
    while (cand <= after) {
      mIdx += 1;
      if (mIdx > 11) { mIdx = 0; y += 1; }
      cand = nthWeekdayOfMonth(y, mIdx, p.nth, p.weekday);
    }
    return toISO(cand);
  }
  return null;
};

/** Human label for the card, e.g. "weekly", "every 3 days", "3rd Wednesday". */
export const recurrenceLabel = (rec) => {
  const p = parseRecurrence(rec);
  if (p.type === 'days') return p.n === 1 ? 'daily' : `every ${p.n} days`;
  if (p.type === 'weeks') {
    if (p.n === 1) return 'weekly';
    if (p.n === 2) return 'fortnightly';
    return `every ${p.n} weeks`;
  }
  if (p.type === 'months') return p.n === 1 ? 'monthly' : `every ${p.n} months`;
  if (p.type === 'nthweekday') return `${ORDINALS[p.nth]} ${WEEKDAYS[p.weekday]}`;
  return '';
};

/**
 * Build a recurrence string from the sentence-builder's state.
 * unit: 'days' | 'weeks' | 'months'; nth 0 = same date each month.
 */
export const buildRecurrence = (n, unit, nth = 0, weekday = 1) => {
  const count = Math.max(1, parseInt(n, 10) || 1);
  if (unit === 'days') return count === 1 ? 'daily' : `everyNdays:${count}`;
  if (unit === 'weeks') {
    if (count === 1) return 'weekly';
    if (count === 2) return 'fortnightly';
    return `everyNweeks:${count}`;
  }
  // months
  if (nth && nth >= 1) return `nthweekday:${nth}:${weekday}`;
  return count === 1 ? 'monthly' : `everyNmonths:${count}`;
};
