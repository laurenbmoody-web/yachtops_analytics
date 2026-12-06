import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseRecurrence, nextDueDate, recurrenceLabel, isRepeating, buildRecurrence } from './recurrence.js';

test('parseRecurrence maps the known strings', () => {
  assert.deepEqual(parseRecurrence('none'), { type: 'none' });
  assert.deepEqual(parseRecurrence(''), { type: 'none' });
  assert.deepEqual(parseRecurrence(null), { type: 'none' });
  assert.deepEqual(parseRecurrence('daily'), { type: 'days', n: 1 });
  assert.deepEqual(parseRecurrence('weekly'), { type: 'weeks', n: 1 });
  assert.deepEqual(parseRecurrence('fortnightly'), { type: 'weeks', n: 2 });
  assert.deepEqual(parseRecurrence('monthly'), { type: 'months', n: 1 });
  assert.deepEqual(parseRecurrence('everyNdays:3'), { type: 'days', n: 3 });
  assert.deepEqual(parseRecurrence('everyNweeks:3'), { type: 'weeks', n: 3 });
  assert.deepEqual(parseRecurrence('everyNmonths:2'), { type: 'months', n: 2 });
  assert.deepEqual(parseRecurrence('nthweekday:3:3'), { type: 'nthweekday', nth: 3, weekday: 3 });
  assert.deepEqual(parseRecurrence('garbage'), { type: 'none' });
});

test('isRepeating', () => {
  assert.equal(isRepeating('none'), false);
  assert.equal(isRepeating('weekly'), true);
  assert.equal(isRepeating('nthweekday:1:1'), true);
});

test('interval next date advances past today', () => {
  assert.equal(nextDueDate('daily', '2026-12-05', '2026-12-06'), '2026-12-07');
  assert.equal(nextDueDate('weekly', '2026-12-01', '2026-12-06'), '2026-12-08');
  assert.equal(nextDueDate('fortnightly', '2026-12-01', '2026-12-06'), '2026-12-15');
  assert.equal(nextDueDate('everyNdays:3', '2026-12-05', '2026-12-06'), '2026-12-08');
  assert.equal(nextDueDate('everyNweeks:3', '2026-12-01', '2026-12-06'), '2026-12-22'); // +21 days
});

test('interval keeps schedule when base is in the future', () => {
  assert.equal(nextDueDate('weekly', '2026-12-14', '2026-12-06'), '2026-12-21');
});

test('weekly lands on the same weekday', () => {
  assert.equal(nextDueDate('weekly', '2026-12-07', '2026-12-06'), '2026-12-14');
});

test('monthly keeps the day of month and clamps short months', () => {
  assert.equal(nextDueDate('monthly', '2026-12-15', '2026-12-06'), '2027-01-15');
  assert.equal(nextDueDate('monthly', '2027-01-31', '2027-01-20'), '2027-02-28');
  assert.equal(nextDueDate('everyNmonths:2', '2026-12-15', '2026-12-06'), '2027-02-15');
});

test('nth weekday of the month', () => {
  assert.equal(nextDueDate('nthweekday:3:3', '2026-12-16', '2026-12-06'), '2026-12-16');
  assert.equal(nextDueDate('nthweekday:3:3', '2026-12-16', '2026-12-17'), '2027-01-20');
});

test('last weekday of the month (nth 5)', () => {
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
  assert.equal(recurrenceLabel('everyNweeks:3'), 'every 3 weeks');
  assert.equal(recurrenceLabel('everyNmonths:2'), 'every 2 months');
  assert.equal(recurrenceLabel('nthweekday:3:3'), '3rd Wednesday');
  assert.equal(recurrenceLabel('nthweekday:5:1'), 'last Monday');
  assert.equal(recurrenceLabel('none'), '');
});

test('buildRecurrence from the sentence builder', () => {
  assert.equal(buildRecurrence(1, 'days'), 'daily');
  assert.equal(buildRecurrence(3, 'days'), 'everyNdays:3');
  assert.equal(buildRecurrence(1, 'weeks'), 'weekly');
  assert.equal(buildRecurrence(2, 'weeks'), 'fortnightly');
  assert.equal(buildRecurrence(3, 'weeks'), 'everyNweeks:3');
  assert.equal(buildRecurrence(1, 'months'), 'monthly');
  assert.equal(buildRecurrence(2, 'months'), 'everyNmonths:2');
  assert.equal(buildRecurrence(1, 'months', 3, 3), 'nthweekday:3:3'); // 3rd Wednesday
  assert.equal(buildRecurrence(2, 'months', 5, 1), 'nthweekday:5:1'); // last Monday (n ignored for nth)
});
