import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseRecurrence, nextDueDate, recurrenceLabel, isRepeating } from './recurrence.js';

test('parseRecurrence maps the known strings', () => {
  assert.deepEqual(parseRecurrence('none'), { type: 'none' });
  assert.deepEqual(parseRecurrence(''), { type: 'none' });
  assert.deepEqual(parseRecurrence(null), { type: 'none' });
  assert.deepEqual(parseRecurrence('daily'), { type: 'interval', days: 1 });
  assert.deepEqual(parseRecurrence('weekly'), { type: 'interval', days: 7 });
  assert.deepEqual(parseRecurrence('fortnightly'), { type: 'interval', days: 14 });
  assert.deepEqual(parseRecurrence('monthly'), { type: 'monthly' });
  assert.deepEqual(parseRecurrence('everyNdays:3'), { type: 'interval', days: 3 });
  assert.deepEqual(parseRecurrence('nthweekday:3:3'), { type: 'nthweekday', nth: 3, weekday: 3 });
  assert.deepEqual(parseRecurrence('garbage'), { type: 'none' });
});

test('isRepeating', () => {
  assert.equal(isRepeating('none'), false);
  assert.equal(isRepeating('weekly'), true);
  assert.equal(isRepeating('nthweekday:1:1'), true);
});

test('interval next date advances past today', () => {
  // base in the past, today 2026-12-06 → next strictly after today
  assert.equal(nextDueDate('daily', '2026-12-05', '2026-12-06'), '2026-12-07');
  assert.equal(nextDueDate('weekly', '2026-12-01', '2026-12-06'), '2026-12-08'); // +7 from base, bumped past today
  assert.equal(nextDueDate('fortnightly', '2026-12-01', '2026-12-06'), '2026-12-15');
  assert.equal(nextDueDate('everyNdays:3', '2026-12-05', '2026-12-06'), '2026-12-08');
});

test('interval keeps schedule when base is in the future', () => {
  // weekly job due next Monday, completed early today → next is base + 7
  assert.equal(nextDueDate('weekly', '2026-12-14', '2026-12-06'), '2026-12-21');
});

test('weekly lands on the same weekday', () => {
  // 2026-12-07 is a Monday; +7 = next Monday
  assert.equal(nextDueDate('weekly', '2026-12-07', '2026-12-06'), '2026-12-14');
});

test('monthly keeps the day of month and clamps short months', () => {
  assert.equal(nextDueDate('monthly', '2026-12-15', '2026-12-06'), '2027-01-15');
  // Jan 31 → Feb has no 31st → clamp to Feb 28 (2027 not a leap year)
  assert.equal(nextDueDate('monthly', '2027-01-31', '2027-01-20'), '2027-02-28');
});

test('nth weekday of the month', () => {
  // 3rd Wednesday (nth 3, weekday 3). Dec 2026: Wednesdays 2,9,16,23,30 → 3rd = 16.
  // base 2026-12-16, after 2026-12-06 → that same month's 3rd Wed is after today → 2026-12-16
  assert.equal(nextDueDate('nthweekday:3:3', '2026-12-16', '2026-12-06'), '2026-12-16');
  // after it has passed → next month. Jan 2027 Wednesdays: 6,13,20,27 → 3rd = 20
  assert.equal(nextDueDate('nthweekday:3:3', '2026-12-16', '2026-12-17'), '2027-01-20');
});

test('last weekday of the month (nth 5)', () => {
  // last Friday (weekday 5) of Dec 2026: Fridays 4,11,18,25 → last = 25
  assert.equal(nextDueDate('nthweekday:5:5', '2026-12-25', '2026-12-26'), '2027-01-29');
});

test('none never produces a date', () => {
  assert.equal(nextDueDate('none', '2026-12-06', '2026-12-06'), null);
});

test('recurrenceLabel', () => {
  assert.equal(recurrenceLabel('daily'), 'daily');
  assert.equal(recurrenceLabel('weekly'), 'weekly');
  assert.equal(recurrenceLabel('fortnightly'), 'fortnightly');
  assert.equal(recurrenceLabel('monthly'), 'monthly');
  assert.equal(recurrenceLabel('everyNdays:5'), 'every 5 days');
  assert.equal(recurrenceLabel('nthweekday:3:3'), '3rd Wednesday');
  assert.equal(recurrenceLabel('nthweekday:5:1'), 'last Monday');
  assert.equal(recurrenceLabel('none'), '');
});
