// Recurrence for repeating jobs.
//
// The `recurrence` column on team_jobs is a short string. A repeating job is
// regenerated when it is completed: the next occurrence's due date is computed
// here from the pattern and the job's current due date, so a weekly job due
// Monday comes back due the next Monday however late it was ticked.
//
// Stored forms:
//   none                      — not repeating
//   daily                     — every day
//   weekly                    — every 7 days
//   fortnightly               — every 14 days
//   monthly                   — same day of the month, next month
//   everyNdays:<n>            — every n days (n >= 1)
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
  if (s === 'daily') return { type: 'interval', days: 1 };
  if (s === 'weekly') return { type: 'interval', days: 7 };
  if (s === 'fortnightly') return { type: 'interval', days: 14 };
  if (s === 'monthly') return { type: 'monthly' };
  const em = s.match(/^everyNdays:(\d+)$/);
  if (em) return { type: 'interval', days: Math.max(1, parseInt(em[1], 10)) };
  const nm = s.match(/^nthweekday:([1-5]):([0-6])$/);
  if (nm) return { type: 'nthweekday', nth: parseInt(nm[1], 10), weekday: parseInt(nm[2], 10) };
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
  const y = dt.getFullYear();
  const mIdx = dt.getMonth() + n;
  const anchor = new Date(y, mIdx, 1);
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

  if (p.type === 'interval') {
    let next = addDays(base, p.days);
    while (next <= after) next = addDays(next, p.days);
    return toISO(next);
  }
  if (p.type === 'monthly') {
    let next = addMonthsClamped(base, 1);
    while (next <= after) next = addMonthsClamped(next, 1);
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
  if (p.type === 'interval') {
    if (p.days === 1) return 'daily';
    if (p.days === 7) return 'weekly';
    if (p.days === 14) return 'fortnightly';
    return `every ${p.days} days`;
  }
  if (p.type === 'monthly') return 'monthly';
  if (p.type === 'nthweekday') return `${ORDINALS[p.nth]} ${WEEKDAYS[p.weekday]}`;
  return '';
};
