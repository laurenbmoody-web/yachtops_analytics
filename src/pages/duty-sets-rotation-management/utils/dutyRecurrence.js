// Does a duty fall on a given date?
//
// A duty template carries its own repeat rule (daily / weekly / fortnightly /
// monthly / custom). Auto-fill honours it so a "weekly, Mondays" duty only
// lands on Mondays, a monthly one on its day, and so on. Unknown or absent
// rules default to daily, so nothing silently disappears from the schedule.
//
// Dates are treated in LOCAL time (the calendar builds local Date objects).

export const WD_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
export const WD_FULL = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

// Whole days since the Unix epoch for a LOCAL date. 1970-01-05 was a Monday
// (epoch day 4), so (epochDay - 4) gives a Monday-aligned week index.
export const epochDay = (date) =>
  Math.floor(new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime() / 86400000);

export const isNthWeekdayOfMonth = (date, ordinal) => {
  const day = date.getDate();
  if (ordinal === 'last' || String(ordinal) === '5') {
    const lastDay = new Date(date.getFullYear(), date.getMonth() + 1, 0).getDate();
    return day + 7 > lastDay; // no further same-weekday this month → it's the last
  }
  return (Math.floor((day - 1) / 7) + 1) === Number(ordinal);
};

export const dutyOccursOn = (rec, date) => {
  const type = rec?.type || 'daily';
  const shortName = WD_SHORT[date.getDay()];
  const fullName = WD_FULL[date.getDay()];

  if (type === 'weekly') {
    const days = rec?.weekDays?.length ? rec.weekDays : ['Mon'];
    return days.includes(shortName);
  }
  if (type === 'fortnightly') {
    const days = rec?.weekDays?.length ? rec.weekDays : ['Mon'];
    if (!days.includes(shortName)) return false;
    const isA = Math.floor((epochDay(date) - 4) / 7) % 2 === 0;
    return (rec?.fortnightWeek || 'A') === 'A' ? isA : !isA;
  }
  if (type === 'monthly') {
    if (rec?.monthlyMode === 'nth') {
      if (fullName !== (rec?.nthWeekday || 'Monday')) return false;
      return isNthWeekdayOfMonth(date, rec?.nthOrdinal || '1');
    }
    const lastDay = new Date(date.getFullYear(), date.getMonth() + 1, 0).getDate();
    return date.getDate() === Math.min(Number(rec?.monthDay) || 1, lastDay);
  }
  if (type === 'custom') {
    if (rec?.weekDays?.length) return rec.weekDays.includes(shortName);
    const n = Number(rec?.everyXDays) || 1;
    return n > 0 ? epochDay(date) % n === 0 : true;
  }
  return true; // daily / unknown
};
