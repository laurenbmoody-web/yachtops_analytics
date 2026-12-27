-- Duty templates gain three optional fields the New/Edit duty modal now offers:
--   • description      — free-text notes / standard for the duty
--   • color            — hex the duty wears on the schedule (else auto by order)
--   • reference_photo  — public URL ("what good looks like"), in the item-images bucket
-- All nullable; existing rows and RLS are unaffected (column-level access follows
-- the table's existing row policies).
alter table public.duty_set_templates
  add column if not exists description text,
  add column if not exists color text,
  add column if not exists reference_photo text;
