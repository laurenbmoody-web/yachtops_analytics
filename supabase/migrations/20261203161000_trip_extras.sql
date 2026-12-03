-- Trip extras: the parts of a trip that only ever lived in one browser.
--
-- Special dates, special requests, broker/charter details, charter documents,
-- photos, the hero image and the trip activity log were written to
-- localStorage only (tripStorage.js: "no Supabase home yet"). Add one on one
-- device and nobody else on the vessel ever saw it; clear the browser and it
-- was gone.
--
-- One jsonb column keeps the existing camelCase shapes exactly as the app
-- already reads them, so no screen changes. The client writes the whole set
-- with an `updatedAt` inside it and the newest copy wins on read.

alter table public.trips
  add column if not exists extras jsonb not null default '{}'::jsonb;

comment on column public.trips.extras is
  'Trip extras in the app''s camelCase shape: specialDates, specialRequests, brokerDetails, charterDocs, photos, heroImageUrl/UpdatedAt/UpdatedBy, tripActivityLog, updatedAt.';
