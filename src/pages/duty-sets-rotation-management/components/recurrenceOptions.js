// Shared by the New and Edit duty set modals so both offer the same Repeats
// control. Lifted out of CreateTemplateModal, which used to be the only place
// a schedule could be set — and the only place it was then thrown away.
export const DAYS = [
  { key: 'Mon', label: 'Mon' },
  { key: 'Tue', label: 'Tue' },
  { key: 'Wed', label: 'Wed' },
  { key: 'Thu', label: 'Thu' },
  { key: 'Fri', label: 'Fri' },
  { key: 'Sat', label: 'Sat' },
  { key: 'Sun', label: 'Sun' },
];

export const ORDINALS = [
  { value: '1', label: '1st' },
  { value: '2', label: '2nd' },
  { value: '3', label: '3rd' },
  { value: '4', label: '4th' },
  { value: '5', label: '5th (last)' },
];

export const WEEKDAYS = [
  { value: 'Monday', label: 'Monday' },
  { value: 'Tuesday', label: 'Tuesday' },
  { value: 'Wednesday', label: 'Wednesday' },
  { value: 'Thursday', label: 'Thursday' },
  { value: 'Friday', label: 'Friday' },
  { value: 'Saturday', label: 'Saturday' },
  { value: 'Sunday', label: 'Sunday' },
];

export const REPEATS_OPTIONS = [
  { value: 'daily', label: 'Daily' },
  { value: 'weekly', label: 'Weekly' },
  { value: 'fortnightly', label: 'Fortnightly' },
  { value: 'monthly', label: 'Monthly' },
  { value: 'custom', label: 'Custom' },
];

// One consistent palette for a duty's colour — shared by the New/Edit modals
// (colour picker) and the schedule (the chip colour). Deep, readable tones on
// white; brand terracotta sits in the set.
export const DUTY_COLORS = [
  '#2563EB', '#059669', '#C65A1A', '#7C3AED', '#DB2777',
  '#0891B2', '#CA8A04', '#4F46E5', '#DC2626', '#0D9488',
];

export const DEFAULT_RECURRENCE = {
  type: 'daily',
  weekDays: [],
  fortnightWeek: 'A',
  monthlyMode: 'day',
  monthDay: 1,
  nthOrdinal: '1',
  nthWeekday: 'Monday',
  everyXDays: 3,
};
