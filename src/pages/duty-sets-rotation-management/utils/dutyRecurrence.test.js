import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dutyOccursOn, isNthWeekdayOfMonth } from './dutyRecurrence.js';

// Local dates. 2026-12-14 is a Monday; 2026-12-15 Tue; 2026-12-20 Sun.
const d = (y, m, day) => new Date(y, m - 1, day);

test('daily (or unknown) occurs every day', () => {
  for (let day = 14; day <= 20; day++) {
    assert.equal(dutyOccursOn({ type: 'daily' }, d(2026, 12, day)), true);
    assert.equal(dutyOccursOn(null, d(2026, 12, day)), true);
    assert.equal(dutyOccursOn({ type: 'nonsense' }, d(2026, 12, day)), true);
  }
});

test('weekly only on its weekdays', () => {
  const mon = { type: 'weekly', weekDays: ['Mon'] };
  assert.equal(dutyOccursOn(mon, d(2026, 12, 14)), true);  // Monday
  assert.equal(dutyOccursOn(mon, d(2026, 12, 15)), false); // Tuesday
  const monWed = { type: 'weekly', weekDays: ['Mon', 'Wed'] };
  assert.equal(dutyOccursOn(monWed, d(2026, 12, 16)), true);  // Wednesday
  assert.equal(dutyOccursOn(monWed, d(2026, 12, 17)), false); // Thursday
});

test('weekly with no weekDays falls back to Monday', () => {
  const w = { type: 'weekly', weekDays: [] };
  assert.equal(dutyOccursOn(w, d(2026, 12, 14)), true);  // Monday
  assert.equal(dutyOccursOn(w, d(2026, 12, 15)), false); // Tuesday
});

test('monthly day-of-month, clamped to month length', () => {
  const m15 = { type: 'monthly', monthlyMode: 'day', monthDay: 15 };
  assert.equal(dutyOccursOn(m15, d(2026, 12, 15)), true);
  assert.equal(dutyOccursOn(m15, d(2026, 12, 14)), false);
  // Day 31 in February clamps to the 28th (2026 is not a leap year).
  const m31 = { type: 'monthly', monthlyMode: 'day', monthDay: 31 };
  assert.equal(dutyOccursOn(m31, d(2026, 2, 28)), true);
  assert.equal(dutyOccursOn(m31, d(2026, 2, 27)), false);
});

test('monthly nth weekday', () => {
  // 2nd Monday of December 2026 is the 14th; 1st Monday is the 7th.
  const second = { type: 'monthly', monthlyMode: 'nth', nthOrdinal: '2', nthWeekday: 'Monday' };
  assert.equal(dutyOccursOn(second, d(2026, 12, 14)), true);
  assert.equal(dutyOccursOn(second, d(2026, 12, 7)), false);
  assert.equal(dutyOccursOn(second, d(2026, 12, 15)), false); // Tuesday
  // Last Monday of December 2026 is the 28th.
  const last = { type: 'monthly', monthlyMode: 'nth', nthOrdinal: '5', nthWeekday: 'Monday' };
  assert.equal(dutyOccursOn(last, d(2026, 12, 28)), true);
  assert.equal(dutyOccursOn(last, d(2026, 12, 21)), false);
});

test('isNthWeekdayOfMonth counts occurrences', () => {
  assert.equal(isNthWeekdayOfMonth(d(2026, 12, 7), '1'), true);   // 1st Monday
  assert.equal(isNthWeekdayOfMonth(d(2026, 12, 14), '2'), true);  // 2nd Monday
  assert.equal(isNthWeekdayOfMonth(d(2026, 12, 14), '1'), false);
  assert.equal(isNthWeekdayOfMonth(d(2026, 12, 28), 'last'), true);
});

test('custom by weekdays, else every-N-days', () => {
  const wkdays = { type: 'custom', weekDays: ['Fri'] };
  assert.equal(dutyOccursOn(wkdays, d(2026, 12, 18)), true);  // Friday
  assert.equal(dutyOccursOn(wkdays, d(2026, 12, 17)), false);
  // every 3 days is a stable cadence: exactly one of any 3 consecutive days.
  const every3 = { type: 'custom', everyXDays: 3 };
  const hits = [14, 15, 16].map(day => dutyOccursOn(every3, d(2026, 12, day)));
  assert.equal(hits.filter(Boolean).length, 1);
});

test('fortnightly alternates weeks on its weekday', () => {
  const wkA = { type: 'fortnightly', weekDays: ['Mon'], fortnightWeek: 'A' };
  const wkB = { type: 'fortnightly', weekDays: ['Mon'], fortnightWeek: 'B' };
  const m1 = d(2026, 12, 14); // a Monday
  const m2 = d(2026, 12, 21); // the next Monday
  // Exactly one of A/B fires on each Monday, and they swap week to week.
  assert.equal(dutyOccursOn(wkA, m1) !== dutyOccursOn(wkB, m1), true);
  assert.equal(dutyOccursOn(wkA, m1) !== dutyOccursOn(wkA, m2), true);
  assert.equal(dutyOccursOn(wkA, d(2026, 12, 15)), false); // not its weekday
});
