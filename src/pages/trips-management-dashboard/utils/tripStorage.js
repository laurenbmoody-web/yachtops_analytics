// Trip Management Storage Utility
//
// Hybrid read path during the localStorage→Supabase migration window
// (Phase A3.1+). Read helpers are async and merge:
//   - Top-level fields (name, dates, type, etc.) from Supabase trips table
//   - Guest membership from trip_guests join table
//   - Embedded arrays (itineraryDays, specialDates, photos, charterDocs,
//     brokerDetails, heroImage*, tripActivityLog) from localStorage —
//     these have no Supabase home yet (tracked as A3.7+ phases)
//
// Stale-detection: if localStorage updatedAt > Supabase updated_at,
// prefer localStorage top-level fields. Handles the write-then-read
// case where a recent localStorage write hasn't been synced by the
// migration runner yet.
//
// Writes still go to localStorage exclusively (PR3 swaps writes).
// The Phase A2 migration runner syncs localStorage → Supabase on each
// page load, so Supabase trip rows stay fresh.

import { supabase } from '../../../lib/supabaseClient';
import { showToast } from '../../../utils/toast';
import { normalizeTier } from './tripPermissions';
import { logActivity } from '../../../utils/activityStorage';
import {
  createPreference as createGuestPreference,
  updatePreference as updateGuestPreference,
  deletePreference as deleteGuestPreference,
  getPreferencesByGuestAndTrip as getGuestPreferencesForTrip,
} from '../../../utils/preferencesStorage';
import { loadMigrationStatus, saveMigrationStatus } from '../../../utils/migrateTripsToSupabase';

// Trip Status enum
export const TripStatus = {
  UPCOMING: 'upcoming',
  ACTIVE: 'active',
  COMPLETED: 'completed'
};

// Trip Type enum
export const TripType = {
  OWNER: 'Owner',
  CHARTER: 'Charter',
  FRIENDS_FAMILY: 'Friends/Family',
  OTHER: 'Other'
};

// Special Date Type enum
export const SpecialDateType = {
  BIRTHDAY: 'Birthday',
  ANNIVERSARY: 'Anniversary',
  CELEBRATION: 'Celebration',
  OTHER: 'Other'
};

// Special Request Status enum
export const SpecialRequestStatus = {
  PLANNED: 'Planned',
  IN_PROGRESS: 'In progress',
  DONE: 'Done'
};

// Trip Activity Type enum
export const TripActivityType = {
  GUEST_ADDED: 'GUEST_ADDED',
  GUEST_REMOVED: 'GUEST_REMOVED',
  GUEST_ACTIVATED: 'GUEST_ACTIVATED',
  GUEST_DEACTIVATED: 'GUEST_DEACTIVATED',
  PREFERENCE_ADDED: 'PREFERENCE_ADDED',
  PREFERENCE_UPDATED: 'PREFERENCE_UPDATED',
  REQUEST_CREATED: 'REQUEST_CREATED',
  REQUEST_UPDATED: 'REQUEST_UPDATED',
  REQUEST_COMPLETED: 'REQUEST_COMPLETED',
  OCCASION_CREATED: 'OCCASION_CREATED',
  OCCASION_UPDATED: 'OCCASION_UPDATED',
  ITINERARY_DAY_ADDED: 'ITINERARY_DAY_ADDED',
  ITINERARY_DAY_UPDATED: 'ITINERARY_DAY_UPDATED',
  ITINERARY_DAY_DELETED: 'ITINERARY_DAY_DELETED',
  TRIP_STATUS_CHANGED: 'TRIP_STATUS_CHANGED',
  TRIP_COMPLETED: 'TRIP_COMPLETED'
};

// Trip Actions for activity feed
export const TripActions = {
  TRIP_CREATED: 'TRIP_CREATED',
  TRIP_UPDATED: 'TRIP_UPDATED',
  TRIP_DELETED: 'TRIP_DELETED',
  TRIP_STATUS_CHANGED: 'TRIP_STATUS_CHANGED',
  TRIP_GUEST_ADDED: 'TRIP_GUEST_ADDED',
  TRIP_GUEST_REMOVED: 'TRIP_GUEST_REMOVED'
};

// Preference Category enum
export const PreferenceCategory = {
  FOOD_BEVERAGE: 'Food & Beverage',
  DIETARY: 'Dietary',
  WINE_SPIRITS: 'Wine/Spirits',
  ALLERGIES: 'Allergies',
  ACTIVITIES: 'Activities',
  CABIN: 'Cabin',
  SERVICE: 'Service',
  OTHER: 'Other'
};

// Preference Priority enum
export const PreferencePriority = {
  LOW: 'low',
  NORMAL: 'normal',
  HIGH: 'high'
};

// Storage keys
const TRIPS_KEY = 'cargo.trips.v1';
const PREFERENCES_KEY = 'cargo.preferences.v1';

// Generate unique ID
const generateId = () => {
  return `${Date.now()}-${Math.random()?.toString(36)?.substr(2, 9)}`;
};

// Get current user helpers
const getCurrentUserId = () => {
  try {
    const currentUser = JSON.parse(localStorage.getItem('cargo.currentUser.v1'));
    return currentUser?.id || 'system';
  } catch {
    return 'system';
  }
};

const getCurrentUserName = () => {
  try {
    const currentUser = JSON.parse(localStorage.getItem('cargo.currentUser.v1'));
    return currentUser?.name || currentUser?.username || 'System';
  } catch {
    return 'System';
  }
};

const getCurrentUser = () => {
  try {
    return JSON.parse(localStorage.getItem('cargo.currentUser.v1'));
  } catch {
    return null;
  }
};

// Auto-calculate trip status based on dates
const calculateTripStatus = (startDate, endDate) => {
  const today = new Date();
  today?.setHours(0, 0, 0, 0);
  
  const start = new Date(startDate);
  start?.setHours(0, 0, 0, 0);
  
  const end = new Date(endDate);
  end?.setHours(0, 0, 0, 0);
  
  if (today < start) return TripStatus?.UPCOMING;
  if (today > end) return TripStatus?.COMPLETED;
  return TripStatus?.ACTIVE;
};

// Migrate old trip structure to new guests array format
const migrateTripGuestsStructure = (trip) => {
  // If trip already has guests array, return as-is
  if (trip?.guests && Array.isArray(trip?.guests)) {
    return trip;
  }
  
  // Migrate from old guestIds array to new guests array
  const guests = [];
  
  // Handle old guestIds array
  if (trip?.guestIds && Array.isArray(trip?.guestIds)) {
    trip?.guestIds?.forEach(guestId => {
      // Check if this guest was in activeGuestIds (old structure)
      const wasActive = trip?.activeGuestIds?.includes(guestId);
      guests?.push({
        guestId: guestId,
        isActive: wasActive || false,
        activatedAt: wasActive ? trip?.updatedAt || trip?.createdAt : null,
        activatedByUserId: wasActive ? trip?.updatedByUserId || trip?.createdByUserId : null
      });
    });
  }
  
  return {
    ...trip,
    guests: guests,
    // Keep guestIds for backward compatibility but mark as deprecated
    guestIds: trip?.guestIds || []
  };
};

// ============ TRIP OPERATIONS ============

// Active tenant resolution. Mirrors the pattern in
// guest-management-dashboard/utils/guestStorage.js so trips and guests
// agree on tenant scope without an extra round-trip.
const getActiveTenantId = () => {
  return localStorage.getItem('cargo_active_tenant_id') ||
    localStorage.getItem('cargo.currentTenantId') ||
    null;
};

// Private — synchronous localStorage read for the legacy trip array.
// Used by the merge logic in loadTrips() and as the fallback when
// Supabase is unreachable. Same body as the previous public loadTrips.
const loadLocalTrips = () => {
  try {
    const data = localStorage.getItem(TRIPS_KEY);
    const trips = data ? JSON.parse(data) : [];

    // Migrate all trips to new guest-array structure on read.
    const migratedTrips = trips?.map(trip => migrateTripGuestsStructure(trip));

    const needsSave = migratedTrips?.some((trip, index) =>
      !trips?.[index]?.guests || !Array.isArray(trips?.[index]?.guests)
    );
    if (needsSave) {
      saveTrips(migratedTrips);
    }

    return migratedTrips || [];
  } catch (error) {
    console.error('Error loading trips from localStorage:', error);
    return [];
  }
};

// Resolve a Supabase trip uuid for a localStorage row. Pre-PR3 LS rows
// don't carry `supabaseId` (only A3.5+ createTrip stamps it on insert),
// so writers that need the canonical Supabase uuid have to look it up
// by legacy_local_id when the LS row's stamp is missing. Cheap single-
// row query, RLS-scoped via tenant_id. Stamps the LS row in-place via
// the side-effecting `lsTrip` mutation so subsequent calls in the same
// session don't re-query.
//
// Returns the supabaseId on success, null when the trip has no
// matching Supabase row (e.g. LS-only pending-sync trip the migration
// runner hasn't seen yet).
// Exported for callers (e.g. useItinerary mount sites) that need the
// uuid before invoking a Supabase-backed hook. Same lazy-resolve
// pattern updateTrip / deleteTrip use internally.
export const resolveSupabaseTripId = async (lsTrip) => {
  if (!lsTrip) return null;
  if (lsTrip.supabaseId) return lsTrip.supabaseId;

  const tid = getActiveTenantId();
  if (!tid || !lsTrip.id) return null;

  try {
    const { data, error } = await supabase
      ?.from('trips')
      ?.select('id')
      ?.eq('tenant_id', tid)
      ?.eq('legacy_local_id', lsTrip.id)
      ?.maybeSingle();
    if (error) {
      console.warn('[resolveSupabaseTripId] lookup failed:', error);
      return null;
    }
    if (data?.id) {
      // Stamp the LS row + persist so this resolver becomes a no-op
      // next call. Read the latest array first to avoid clobbering
      // unrelated concurrent writes.
      const trips = loadLocalTrips();
      const idx = trips.findIndex(t => t?.id === lsTrip.id);
      if (idx !== -1) {
        trips[idx] = { ...trips[idx], supabaseId: data.id };
        saveTrips(trips);
      }
      lsTrip.supabaseId = data.id;
      return data.id;
    }
    return null;
  } catch (err) {
    console.warn('[resolveSupabaseTripId] unexpected failure:', err);
    return null;
  }
};

// ── Itinerary day merge (A3.7a) ─────────────────────────────────────
//
// trip_itinerary_days rows live in Supabase. The overview modal also
// writes legacy fields (keyEvents, guestMovements) to a LS sidecar
// keyed by the Supabase day uuid — those fields don't have a Supabase
// home and aren't worth a column for. The sidecar lives inside the
// legacy `trip.itineraryDays` array so older callers (TripCalendar's
// hasGuestMovement, TodayOverview's keyEvents render) keep working
// with the merged shape.
//
// Pre-A3.7a localStorage-only days have timestamp-shaped ids
// (`day-{ts}-{rand}`) — those won't collide with Supabase UUIDs and
// surface alongside, sorted by date in the timeline UI. Lauren's audit
// confirmed real LS data is empty across all trips, so this branch is
// theoretical but keeps the migration recovery-safe.
const mergeItineraryDays = (supabaseDays, lsTrip) => {
  const lsDays = Array.isArray(lsTrip?.itineraryDays) ? lsTrip.itineraryDays : [];
  const lsByUuid = new Map();
  const lsLegacyOnly = [];

  for (const lsDay of lsDays) {
    if (!lsDay?.id) continue;
    // UUIDs match Supabase rows; everything else is legacy LS-only.
    const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(lsDay.id);
    if (isUuid) lsByUuid.set(lsDay.id, lsDay);
    else        lsLegacyOnly.push(lsDay);
  }

  // Supabase days, hydrated with legacy-extras sidecar when present.
  const merged = (supabaseDays || [])
    .filter(d => !d?.is_deleted)
    .map(d => {
      const sidecar = lsByUuid.get(d.id) || {};
      return {
        // Supabase canonical fields, in legacy camelCase shape so
        // existing readers (TodayOverview, TripCalendar) work as-is.
        id:             d.id,
        date:           d.event_date,
        locationTitle:  d.location,
        stopType:       d.stop_type ?? null,
        stopDetail:     d.stop_detail ?? null,
        notes:          d.notes ?? '',
        aboardGuestIds: Array.isArray(d.aboard_guest_ids) ? d.aboard_guest_ids : [],
        createdAt:      d.created_at,
        createdByUserId: d.created_by ?? null,
        updatedAt:      d.updated_at,
        // Legacy LS-only fields (sidecar):
        keyEvents:      Array.isArray(sidecar?.keyEvents)      ? sidecar.keyEvents      : [],
        guestMovements: Array.isArray(sidecar?.guestMovements) ? sidecar.guestMovements : [],
        mapImageUrl:    sidecar?.mapImageUrl ?? null,
      };
    });

  // Append any legacy LS-only days (string ids). They're transitional —
  // Lauren confirmed empty in production, but the path is here for
  // safety if someone has localdata from before the swap.
  return [...merged, ...lsLegacyOnly];
};

// Map a Supabase trips row (joined with trip_guests) into the legacy
// camelCase shape that callers expect. Embedded arrays come from the
// matching localStorage trip when present; default to empty otherwise.
//
// `preferLs` flips top-level fields to the localStorage version when
// the LS row's updatedAt is newer than the Supabase row's updated_at —
// the stale-detection cache that handles the write-then-read window.
// ── Trip extras (trips.extras jsonb) ─────────────────────────────────
// Special dates, requests, broker details, charter docs, photos, the hero
// image and the trip activity log. These were localStorage-only, so they
// never left the device they were entered on. They now go to trips.extras
// with an updatedAt inside; whichever copy (server or this device) is newer
// wins on read, and the local copy is kept as the offline cache.
const TRIP_EXTRAS_KEYS = [
  'specialDates', 'specialRequests', 'brokerDetails', 'charterDocs', 'photos',
  'heroImageUrl', 'heroImageUpdatedAt', 'heroImageUpdatedBy', 'tripActivityLog',
];

const pickTripExtras = (trip) => {
  const out = {};
  for (const k of TRIP_EXTRAS_KEYS) {
    if (trip && trip[k] !== undefined) out[k] = trip[k];
  }
  return out;
};

const extrasTime = (v) => (v ? new Date(v).getTime() || 0 : 0);

// The extras to show for a trip: the server's unless this device holds a newer
// unsynced copy (e.g. written offline).
const chooseTripExtras = (row, lsTrip) => {
  const server = row?.extras && typeof row.extras === 'object' ? row.extras : {};
  const serverAt = extrasTime(server.updatedAt);
  const localAt = extrasTime(lsTrip?.extrasUpdatedAt);
  if (lsTrip && (localAt > serverAt || !serverAt)) {
    return { ...server, ...pickTripExtras(lsTrip) };
  }
  return { ...pickTripExtras(lsTrip), ...server };
};

const pendingExtrasSync = new Map(); // tripId -> timer

const pushTripExtras = async (tripId) => {
  const trips = loadLocalTrips();
  const trip = trips?.find(t => t?.id === tripId || t?.supabaseId === tripId);
  if (!trip) return;
  const supabaseId = await resolveSupabaseTripId(trip);
  if (!supabaseId) return; // pending-sync trip; pushed once it has a server row
  const updatedAt = trip?.extrasUpdatedAt || new Date()?.toISOString();
  const { error } = await supabase
    ?.from('trips')
    ?.update({ extras: { ...pickTripExtras(trip), updatedAt } })
    ?.eq('id', supabaseId);
  if (error) {
    console.warn('[tripStorage] trip extras sync failed (kept on this device):', error?.message || error);
  }
};

// Stamp the local copy now and push it shortly after. Batches the several
// saves one action makes (e.g. a special date plus its activity entry).
const queueTripExtrasSync = (tripId) => {
  if (!tripId) return;
  try {
    const trips = loadLocalTrips();
    const idx = trips?.findIndex(t => t?.id === tripId || t?.supabaseId === tripId);
    if (idx !== -1) {
      trips[idx] = { ...trips[idx], extrasUpdatedAt: new Date()?.toISOString() };
      saveTrips(trips);
    }
  } catch { /* ignore */ }
  clearTimeout(pendingExtrasSync.get(tripId));
  pendingExtrasSync.set(tripId, setTimeout(() => {
    pendingExtrasSync.delete(tripId);
    pushTripExtras(tripId).catch((err) => console.warn('[tripStorage] trip extras sync error:', err));
  }, 300));
};

const mapSupabaseTripToLegacyShape = (row, lsTrip, { preferLs = false } = {}) => {
  const tripGuests = Array.isArray(row?.trip_guests) ? row.trip_guests : [];

  // Reconstruct the legacy guests array shape from trip_guests join.
  // activatedAt / activatedByUserId only exist in localStorage today
  // (added_at on the join is the closest Supabase analog).
  const lsGuestsByGuestId = new Map(
    (lsTrip?.guests || [])
      .filter(g => g?.guestId)
      .map(g => [g.guestId, g])
  );
  const guests = tripGuests.map(tg => {
    const lsGuest = lsGuestsByGuestId.get(tg.guest_id) || {};
    return {
      guestId:           tg.guest_id,
      isActive:          tg.is_active_on_trip ?? false,
      activatedAt:       lsGuest.activatedAt       ?? tg.added_at ?? null,
      activatedByUserId: lsGuest.activatedByUserId ?? null,
    };
  });

  // Top-level field source: Supabase canonical, unless the LS copy is
  // newer (preferLs flag). Either way the embedded arrays come from LS.
  const top = preferLs ? lsTrip : null;
  const extras = chooseTripExtras(row, lsTrip);
  const startDate = top?.startDate ?? row?.start_date;
  const endDate   = top?.endDate   ?? row?.end_date;

  return {
    // Keep the legacy ID format that every existing call site uses
    // (`trip-{ts}-{rand}`). Supabase uuid is exposed on `supabaseId`
    // for forward-looking code; PR3 will swap callers to it.
    id:        row?.legacy_local_id || lsTrip?.id || `trip-supabase-${row?.id}`,
    supabaseId: row?.id,

    // Top-level
    vesselId:          lsTrip?.vesselId || 'default',
    name:              top?.name              ?? row?.name              ?? '',
    tripType:          top?.tripType          ?? row?.trip_type         ?? null,
    startDate,
    endDate,
    billingBasis:      top?.billingBasis       ?? row?.billing_basis     ?? 'inclusive',
    notes:             top?.notes             ?? row?.notes             ?? '',
    itinerarySummary:  top?.itinerarySummary  ?? row?.itinerary_summary ?? '',

    // Computed at read time (no `status` column in Supabase schema)
    status: calculateTripStatus(startDate, endDate),

    // Audit
    createdAt:        row?.created_at,
    createdByUserId:  row?.created_by,
    updatedAt:        row?.updated_at,
    updatedByUserId:  lsTrip?.updatedByUserId ?? null, // not in Supabase schema yet
    isDeleted:        row?.is_deleted ?? false,

    // Guest membership — Supabase canonical
    guests,
    guestIds: guests.map(g => g.guestId), // legacy back-compat

    // Embedded arrays — most are localStorage only (no Supabase home,
    // A3.7+). itineraryDays merges Supabase trip_itinerary_days rows
    // (A3.7a, supplied by loadTrips) with any legacy LS-only days, plus
    // a legacy-extras sidecar (keyEvents/guestMovements/mapImageUrl)
    // keyed by day id for overview-modal-created days.
    itineraryDays:        mergeItineraryDays(row?.trip_itinerary_days || [], lsTrip),
    specialDates:         extras?.specialDates         ?? [],
    specialRequests:      extras?.specialRequests      ?? [],
    photos:               extras?.photos               ?? [],
    charterDocs:          extras?.charterDocs          ?? [],
    brokerDetails:        extras?.brokerDetails        ?? null,
    heroImageUrl:         extras?.heroImageUrl         ?? null,
    heroImageUpdatedAt:   extras?.heroImageUpdatedAt   ?? null,
    heroImageUpdatedBy:   extras?.heroImageUpdatedBy   ?? null,
    tripActivityLog:      extras?.tripActivityLog      ?? [],
    extrasUpdatedAt:      extras?.updatedAt ?? lsTrip?.extrasUpdatedAt ?? null,
  };
};

// Keep this device's copy of each server trip current, so the local-first
// writers (special dates, requests, activity log, guest toggles, edits) can
// find trips created on another device and start from the server's extras
// rather than overwriting them with a stale list.
const refreshLocalTripCache = (updates) => {
  if (!updates?.length) return;
  try {
    const trips = loadLocalTrips();
    let changed = false;
    let ledger = null;
    const backfill = [];
    for (const [lsTrip, mergedTrip] of updates) {
      if (!mergedTrip?.supabaseId) continue;
      // Extras entered before trips.extras existed: upload them once.
      const hasLocalExtras = lsTrip && TRIP_EXTRAS_KEYS.some((k) => {
        const v = lsTrip[k];
        return Array.isArray(v) ? v.length > 0 : !!v;
      });
      if (hasLocalExtras && !mergedTrip?.extrasUpdatedAt && !lsTrip?.extrasUpdatedAt) backfill.push(lsTrip.id);
      // Edited here while the push failed (offline): try again.
      else if (lsTrip && extrasTime(lsTrip?.extrasUpdatedAt) > extrasTime(mergedTrip?.extrasUpdatedAt)) backfill.push(lsTrip.id);
      const idx = lsTrip
        ? trips.findIndex(t => t?.id === lsTrip.id)
        : trips.findIndex(t => t?.supabaseId === mergedTrip.supabaseId || t?.id === mergedTrip.id);
      const extras = pickTripExtras(mergedTrip);
      if (idx === -1) {
        // Seed: a trip that was created on another device.
        trips.push({
          ...mergedTrip,
          ...extras,
          itineraryDays: [],
          extrasUpdatedAt: mergedTrip?.extrasUpdatedAt || null,
        });
        // Tell the localStorage→Supabase runner it already has a row.
        ledger = ledger || loadMigrationStatus();
        ledger.migratedTripIds = ledger.migratedTripIds || {};
        ledger.migratedTripIds[mergedTrip.id] = { supabaseId: mergedTrip.supabaseId, migratedAt: new Date()?.toISOString() };
        changed = true;
      } else {
        const cur = trips[idx];
        const serverNewer = extrasTime(mergedTrip?.extrasUpdatedAt) > extrasTime(cur?.extrasUpdatedAt);
        if (serverNewer || !cur?.supabaseId) {
          trips[idx] = {
            ...cur,
            ...(serverNewer ? extras : {}),
            supabaseId: cur?.supabaseId || mergedTrip.supabaseId,
            extrasUpdatedAt: serverNewer ? mergedTrip.extrasUpdatedAt : cur?.extrasUpdatedAt,
          };
          changed = true;
        }
      }
    }
    if (changed) saveTrips(trips);
    if (ledger) saveMigrationStatus(ledger);
    backfill.forEach((id) => queueTripExtrasSync(id));
  } catch (err) {
    console.warn('[tripStorage] local trip cache refresh failed:', err);
  }
};

// Local trips array plus the index of tripId, loading from the server first if
// this device has never seen the trip (created on another device).
const loadLocalTripsWith = async (tripId) => {
  let trips = loadLocalTrips();
  let index = trips?.findIndex(t => t?.id === tripId || t?.supabaseId === tripId);
  if (index === -1) {
    await loadTrips(); // refreshes the local cache
    trips = loadLocalTrips();
    index = trips?.findIndex(t => t?.id === tripId || t?.supabaseId === tripId);
  }
  return { trips, index };
};

// Load all trips. Async — Supabase + localStorage merge.
//
// Strategy:
//   1. Fetch tenant's Supabase trips (with embedded trip_guests rows).
//   2. Read localStorage trips for legacy_local_id lookup + embedded
//      array enrichment.
//   3. For each Supabase trip, merge with its LS counterpart by
//      legacy_local_id. Stale-detection uses updatedAt comparison.
//   4. localStorage-only trips (not yet synced by the A2 migration
//      runner) are appended as-is so the dashboard immediately
//      reflects fresh writes.
//
// Falls back to localStorage only when:
//   - No active tenant context (anon, mid-bootstrap)
//   - Supabase query fails (network, RLS, etc.) — logged + degraded
export const loadTrips = async () => {
  const tid = getActiveTenantId();
  const lsTrips = loadLocalTrips();

  // Without a tenant context we have nothing to merge against; serve
  // the localStorage view so the dashboard still renders during the
  // brief auth-bootstrap window.
  if (!tid) return lsTrips;

  let supabaseRows = [];
  try {
    const { data, error } = await supabase
      ?.from('trips')
      ?.select(`
        id, tenant_id, name, trip_type, start_date, end_date, billing_basis,
        itinerary_summary, notes, created_by, created_at, updated_at,
        is_deleted, deleted_at, deleted_by_user_id, legacy_local_id, extras,
        trip_guests ( guest_id, is_active_on_trip, added_at ),
        trip_itinerary_days (
          id, event_date, location, stop_type, stop_detail, notes,
          aboard_guest_ids, created_at, updated_at, created_by, is_deleted
        )
      `)
      ?.eq('tenant_id', tid)
      ?.eq('is_deleted', false)
      ?.order('start_date', { ascending: false });
    if (error) throw error;
    supabaseRows = data || [];
  } catch (err) {
    // Soft fail — frontend continues to render with localStorage data.
    // The next page load retries the Supabase fetch automatically.
    console.warn('[tripStorage] Supabase trips fetch failed, falling back to localStorage:', err);
    return lsTrips;
  }

  // Build a lookup of LS trips by legacy id for O(1) merge.
  const lsTripsByLegacyId = new Map();
  const lsTripsBySupabaseId = new Map();
  for (const lsTrip of lsTrips) {
    if (lsTrip?.id) lsTripsByLegacyId.set(lsTrip.id, lsTrip);
    if (lsTrip?.supabaseId) lsTripsBySupabaseId.set(lsTrip.supabaseId, lsTrip);
  }

  const merged = [];
  const seenLegacyIds = new Set();
  const cacheUpdates = []; // [lsTrip|null, mergedTrip]

  for (const row of supabaseRows) {
    const legacyId = row?.legacy_local_id;
    const lsTrip = (legacyId ? lsTripsByLegacyId.get(legacyId) : null)
      || lsTripsBySupabaseId.get(row?.id)
      || null;

    // Stale-detection: if the LS row is newer, prefer its top-level
    // fields. The migration runner will catch up on the next page load.
    const lsUpdated = lsTrip?.updatedAt ? new Date(lsTrip.updatedAt).getTime() : 0;
    const sbUpdated = row?.updated_at   ? new Date(row.updated_at).getTime()   : 0;
    const preferLs = !!lsTrip && lsUpdated > sbUpdated;

    const mergedTrip = mapSupabaseTripToLegacyShape(row, lsTrip, { preferLs });
    merged.push(mergedTrip);
    if (legacyId) seenLegacyIds.add(legacyId);
    if (lsTrip?.id) seenLegacyIds.add(lsTrip.id);
    cacheUpdates.push([lsTrip, mergedTrip]);
  }

  refreshLocalTripCache(cacheUpdates);

  // Pending-sync trips: in localStorage but not yet in Supabase. Most
  // commonly this is a trip just created via the (still-localStorage)
  // write path that the A2 runner hasn't synced yet.
  for (const lsTrip of lsTrips) {
    if (lsTrip?.id && !seenLegacyIds.has(lsTrip.id)) {
      merged.push(lsTrip);
    }
  }

  // Stable sort by startDate desc (matches the existing dashboard UX).
  merged.sort((a, b) => {
    const da = a?.startDate ? new Date(a.startDate).getTime() : 0;
    const db = b?.startDate ? new Date(b.startDate).getTime() : 0;
    return db - da;
  });

  return merged;
};

// Save trips
const saveTrips = (trips) => {
  try {
    localStorage.setItem(TRIPS_KEY, JSON.stringify(trips));
    return true;
  } catch (error) {
    console.error('Error saving trips:', error);
    return false;
  }
};

// Create new trip. Async post-A3.5 — dual-writes to Supabase + localStorage.
//
// Order: Supabase first (so a failed insert surfaces as a real error
// before any localStorage state is touched), then localStorage.
// Activity-feed log fires after both stores succeed.
//
// Returns the new trip object (with both legacy `id` and `supabaseId`)
// on success, null on failure (with toast).
export const createTrip = async (tripData) => {
  try {
    const currentUser = getCurrentUser();
    const userId = getCurrentUserId();
    const userTier = normalizeTier(currentUser);

    // Permission check
    if (userTier !== 'COMMAND' && userTier !== 'CHIEF') {
      showToast("You don't have permission to create trips.", 'error');
      return null;
    }

    const trips = loadLocalTrips();
    let status = calculateTripStatus(tripData?.startDate, tripData?.endDate);

    // Convert guestIds to new guests array structure
    const guests = [];
    if (tripData?.guestIds && Array.isArray(tripData?.guestIds)) {
      tripData?.guestIds?.forEach(guestId => {
        guests?.push({
          guestId: guestId,
          isActive: false,
          activatedAt: null,
          activatedByUserId: null
        });
      });
    }

    const legacyId = `trip-${generateId()}`;
    const nowIso   = new Date()?.toISOString();

    // ── Supabase write first ───────────────────────────────────────────
    // Top-level fields go to trips; guest membership goes to trip_guests
    // join in a follow-up insert. legacy_local_id links the new Supabase
    // row to the localStorage shape so loadTrips' merge layer can find
    // its embedded-array partner via the existing match path.
    let supabaseId = null;
    const tid = getActiveTenantId();
    if (tid) {
      try {
        const { data: insertedTrip, error: tripErr } = await supabase
          ?.from('trips')
          ?.insert({
            tenant_id:         tid,
            name:              tripData?.name,
            trip_type:         tripData?.tripType || TripType?.OWNER,
            start_date:        tripData?.startDate,
            end_date:          tripData?.endDate,
            billing_basis:     tripData?.billingBasis || 'inclusive',
            itinerary_summary: tripData?.itinerarySummary || null,
            notes:             tripData?.notes || null,
            created_by:        currentUser?.id || null,
            legacy_local_id:   legacyId,
          })
          ?.select('id')
          ?.single();
        if (tripErr) throw tripErr;
        supabaseId = insertedTrip?.id ?? null;

        // Trip-guests INSERTs. Cross-tenant guest_ids would silently fail
        // RLS — defensive null-guard means we only insert what we have.
        if (supabaseId && tripData?.guestIds?.length) {
          const tgRows = tripData.guestIds
            .filter(Boolean)
            .map(gid => ({
              trip_id:           supabaseId,
              guest_id:          gid,
              is_active_on_trip: false,
            }));
          if (tgRows.length) {
            const { error: tgErr } = await supabase
              ?.from('trip_guests')
              ?.insert(tgRows);
            if (tgErr) {
              // Trip row inserted; trip_guests insert failed. Surface
              // but don't roll back — A2's runner will reconcile on
              // next page load via the v2 RPC's recovery path.
              console.warn('[createTrip] trip_guests insert failed (will reconcile next load):', tgErr);
            }
          }
        }
      } catch (err) {
        console.error('[createTrip] Supabase insert failed:', err);
        showToast('Failed to create trip. Please try again.', 'error');
        return null;
      }
    } else {
      // No tenant context → LS-only fallback. The migration runner will
      // pick up the trip on the next post-bootstrap pass.
      console.warn('[createTrip] No tenant context — saving to localStorage only; will sync on next migration run.');
    }

    // ── localStorage write ─────────────────────────────────────────────
    const newTrip = {
      id: legacyId,
      supabaseId,                     // nullable for LS-only fallback case
      vesselId: 'default',
      name: tripData?.name,
      startDate: tripData?.startDate,
      endDate: tripData?.endDate,
      status: status,
      notes: tripData?.notes || '',
      guests: guests,
      guestIds: tripData?.guestIds || [], // Keep for backward compatibility
      tripType: tripData?.tripType || TripType?.OWNER,
      itinerarySummary: tripData?.itinerarySummary || '',
      heroImageUrl: tripData?.heroImageUrl || null,
      heroImageUpdatedAt: tripData?.heroImageUpdatedAt || null,
      heroImageUpdatedBy: tripData?.heroImageUpdatedBy || null,
      brokerDetails: tripData?.brokerDetails || null,
      charterDocs: tripData?.charterDocs || [],
      specialDates: tripData?.specialDates || [],
      specialRequests: tripData?.specialRequests || [],
      itineraryDays: tripData?.itineraryDays || [],
      tripActivityLog: tripData?.tripActivityLog || [],
      photos: tripData?.photos || [],
      createdAt: nowIso,
      createdByUserId: userId,
      updatedAt: nowIso,
      updatedByUserId: userId
    };

    trips?.push(newTrip);
    saveTrips(trips);

    // Mark as already migrated so the A2 runner doesn't re-attempt.
    if (supabaseId) {
      const ledger = loadMigrationStatus();
      ledger.migratedTripIds = ledger.migratedTripIds || {};
      ledger.migratedTripIds[legacyId] = {
        supabaseId,
        migratedAt: nowIso,
      };
      saveMigrationStatus(ledger);
    }

    // Log to Supabase activity feed (post-success)
    logActivity({
      module: 'trips',
      action: TripActions?.TRIP_CREATED,
      entityType: 'trip',
      entityId: legacyId,
      summary: `Trip created: ${newTrip?.name}`,
      meta: { tripName: newTrip?.name, tripType: newTrip?.tripType, status: newTrip?.status, supabaseId }
    });

    return newTrip;
  } catch (error) {
    console.error('Error creating trip:', error);
    return null;
  }
};

// Top-level fields that map cleanly to the Supabase trips table.
// Anything outside this set is either:
//   - guests (mapped to trip_guests join, handled in its own branch)
//   - embedded array (itineraryDays, specialDates, photos, etc. —
//     localStorage-only until A3.7+)
const SUPABASE_TRIP_TOP_LEVEL_FIELDS = new Set([
  'name', 'tripType', 'startDate', 'endDate', 'billingBasis', 'notes', 'itinerarySummary',
]);

// localStorage→Supabase column mapping for the top-level fields.
const SUPABASE_COLUMN_MAP = {
  name:             'name',
  tripType:         'trip_type',
  startDate:        'start_date',
  endDate:          'end_date',
  billingBasis:     'billing_basis',
  notes:            'notes',
  itinerarySummary: 'itinerary_summary',
};

// Diff old vs new guests array. Returns { added, removed, stateChanged }
// where each is a list of { guestId, isActive } records from the new shape.
function diffGuests(oldGuests, newGuests) {
  const oldList = Array.isArray(oldGuests) ? oldGuests : [];
  const newList = Array.isArray(newGuests) ? newGuests : [];
  const oldByGuest = new Map(oldList.filter(g => g?.guestId).map(g => [g.guestId, g]));
  const newByGuest = new Map(newList.filter(g => g?.guestId).map(g => [g.guestId, g]));

  const added = newList.filter(g => g?.guestId && !oldByGuest.has(g.guestId));
  const removed = oldList.filter(g => g?.guestId && !newByGuest.has(g.guestId));
  const stateChanged = newList.filter(g => {
    if (!g?.guestId) return false;
    const old = oldByGuest.get(g.guestId);
    return old && (old.isActive ?? false) !== (g.isActive ?? false);
  });
  return { added, removed, stateChanged };
}

// Update existing trip. Async post-A3.5 — dual-writes to Supabase + localStorage.
//
// Field routing:
//   - Top-level (name, dates, type, notes, itinerary_summary) → trips table
//   - guests array → trip_guests join (diff + INSERT/DELETE/UPDATE)
//   - Embedded arrays (itineraryDays, specialDates, photos, etc.) →
//     localStorage only; deferred to A3.7+ phases
//
// Lookup is by either legacy id or supabase uuid via findTripByAnyId so
// callers holding either format work transparently. localStorage write
// always fires; Supabase writes only fire when the trip has a supabaseId
// (LS-only pending-sync trips defer to A2's migration runner).
export const updateTrip = async (tripId, updates) => {
  try {
    const currentUser = getCurrentUser();
    const userId = getCurrentUserId();
    const userTier = normalizeTier(currentUser);

    if (userTier !== 'COMMAND' && userTier !== 'CHIEF') {
      showToast("You don't have permission to update trips.", 'error');
      return null;
    }

    // Match by either legacy id or supabaseId — callers may hold either.
    const { trips, index } = await loadLocalTripsWith(tripId);
    if (index === -1) return null;

    const oldTrip = trips?.[index];

    // Recalculate status if dates changed
    let status = oldTrip?.status;
    if (updates?.startDate || updates?.endDate) {
      const startDate = updates?.startDate || oldTrip?.startDate;
      const endDate = updates?.endDate || oldTrip?.endDate;
      status = calculateTripStatus(startDate, endDate);
    }

    const newStatus = updates?.status || status;
    const statusChanged = newStatus !== oldTrip?.status;

    // ── Supabase dual-write ───────────────────────────────────────────
    // Pre-PR3 LS rows don't carry supabaseId stamped. Resolve via the
    // legacy_local_id lookup before the dual-write so writes hit the
    // right Supabase row. Resolver returns null only for genuine
    // LS-only pending-sync trips (A2 runner hasn't seen them yet).
    const supabaseId = await resolveSupabaseTripId(oldTrip);
    if (supabaseId) {
      // 1. Top-level field updates → trips table.
      const supabasePatch = {};
      for (const key of Object.keys(updates || {})) {
        if (SUPABASE_TRIP_TOP_LEVEL_FIELDS.has(key)) {
          supabasePatch[SUPABASE_COLUMN_MAP[key]] = updates[key];
        }
      }
      if (Object.keys(supabasePatch).length > 0) {
        const { error: tripErr } = await supabase
          ?.from('trips')
          ?.update(supabasePatch)
          ?.eq('id', supabaseId);
        if (tripErr) {
          console.error('[updateTrip] Supabase trips update failed:', tripErr);
          showToast('Failed to save changes. Please try again.', 'error');
          return null;
        }
      }

      // 2. Guests diff → trip_guests INSERT / DELETE / UPDATE.
      if (Array.isArray(updates?.guests)) {
        const { added, removed, stateChanged: changed } = diffGuests(oldTrip?.guests, updates.guests);

        if (added.length > 0) {
          const rows = added.map(g => ({
            trip_id:           supabaseId,
            guest_id:          g.guestId,
            is_active_on_trip: g.isActive ?? false,
          }));
          const { error: addErr } = await supabase?.from('trip_guests')?.insert(rows);
          if (addErr) console.warn('[updateTrip] trip_guests insert failed:', addErr);
        }
        if (removed.length > 0) {
          for (const g of removed) {
            const { error: delErr } = await supabase
              ?.from('trip_guests')
              ?.delete()
              ?.eq('trip_id', supabaseId)
              ?.eq('guest_id', g.guestId);
            if (delErr) console.warn('[updateTrip] trip_guests delete failed:', delErr);
          }
        }
        if (changed.length > 0) {
          for (const g of changed) {
            const { error: upErr } = await supabase
              ?.from('trip_guests')
              ?.update({ is_active_on_trip: g.isActive ?? false })
              ?.eq('trip_id', supabaseId)
              ?.eq('guest_id', g.guestId);
            if (upErr) console.warn('[updateTrip] trip_guests update failed:', upErr);
          }
        }
      }
    } else {
      // No supabaseId — localStorage-only update. Migration runner will
      // sync when it next finds an unmigrated trip.
      console.warn('[updateTrip] Trip has no supabaseId; saving to localStorage only. Will sync on next migration run.');
    }

    // ── localStorage write (always) ───────────────────────────────────
    trips[index] = {
      ...oldTrip,
      ...updates,
      status: newStatus,
      updatedAt: new Date()?.toISOString(),
      updatedByUserId: userId
    };
    saveTrips(trips);
    if (Object.keys(updates || {}).some((k) => TRIP_EXTRAS_KEYS.includes(k))) {
      queueTripExtrasSync(trips?.[index]?.id);
    }

    // Log status change separately if it changed
    if (statusChanged) {
      logActivity({
        module: 'trips',
        action: TripActions?.TRIP_STATUS_CHANGED,
        entityType: 'trip',
        entityId: oldTrip?.id,
        summary: `Trip status changed to ${newStatus}: ${oldTrip?.name}`,
        meta: { tripName: oldTrip?.name, oldStatus: oldTrip?.status, newStatus, supabaseId }
      });
    } else {
      logActivity({
        module: 'trips',
        action: TripActions?.TRIP_UPDATED,
        entityType: 'trip',
        entityId: oldTrip?.id,
        summary: `Trip updated: ${oldTrip?.name}`,
        meta: { tripName: oldTrip?.name, supabaseId }
      });
    }

    return trips?.[index];
  } catch (error) {
    console.error('Error updating trip:', error);
    return null;
  }
};

// Delete trip. Async post-A3.5 — soft-deletes on Supabase
// (is_deleted = true), hard-removes from localStorage. The Supabase
// soft-delete preserves the trip row for audit + retains the
// legacy_local_id mapping; the merge layer's `is_deleted = false`
// filter excludes it from reads. Lookup matches either id format.
export const deleteTrip = async (tripId) => {
  try {
    const currentUser = getCurrentUser();
    const userTier = normalizeTier(currentUser);

    if (userTier !== 'COMMAND' && userTier !== 'CHIEF') {
      showToast("You don't have permission to delete trips.", 'error');
      return false;
    }

    const { trips, index: deleteIndex } = await loadLocalTripsWith(tripId);
    const tripToDelete = deleteIndex === -1 ? null : trips?.[deleteIndex];
    if (!tripToDelete) return false;

    // Pre-PR3 LS rows don't carry supabaseId. Resolve via the
    // legacy_local_id lookup so the soft-delete actually fires.
    const supabaseId = await resolveSupabaseTripId(tripToDelete);
    if (supabaseId) {
      const { error } = await supabase
        ?.from('trips')
        ?.update({
          is_deleted:         true,
          deleted_at:         new Date()?.toISOString(),
          deleted_by_user_id: currentUser?.id || null,
        })
        ?.eq('id', supabaseId);
      if (error) {
        console.error('[deleteTrip] Supabase soft-delete failed:', error);
        showToast('Failed to delete trip. Please try again.', 'error');
        return false;
      }
    } else {
      console.warn('[deleteTrip] Trip has no supabaseId; localStorage delete only.');
    }

    // ── localStorage hard-delete (preserves legacy behaviour) ─────────
    const filtered = trips?.filter(t => t?.id !== tripToDelete?.id);

    // Also delete associated preferences
    const preferences = loadPreferences();
    const filteredPrefs = preferences?.filter(p => p?.tripId !== tripToDelete?.id);
    savePreferences(filteredPrefs);

    const result = saveTrips(filtered);

    // Drop the trip from the migration ledger so a future re-creation
    // with the same legacy id (vanishingly unlikely but possible) doesn't
    // hit a stale skip-because-already-migrated path.
    if (tripToDelete?.id) {
      const ledger = loadMigrationStatus();
      if (ledger?.migratedTripIds?.[tripToDelete.id]) {
        delete ledger.migratedTripIds[tripToDelete.id];
        saveMigrationStatus(ledger);
      }
    }

    if (result && tripToDelete) {
      logActivity({
        module: 'trips',
        action: TripActions?.TRIP_DELETED,
        entityType: 'trip',
        entityId: tripToDelete?.id,
        summary: `Trip deleted: ${tripToDelete?.name}`,
        meta: { tripName: tripToDelete?.name, supabaseId }
      });
    }

    return result;
  } catch (error) {
    console.error('Error deleting trip:', error);
    return false;
  }
};

// Find a merged trip by either its legacy id or its Supabase UUID.
// During the A3 migration window, callers may hold either format:
//   - URLs / older state → legacy "trip-{ts}-{rand}" string
//   - provisioning_lists.trip_id and other Supabase FKs → uuid
// Pure helper over a pre-fetched trips array; no Supabase calls.
export const findTripByAnyId = (trips, value) => {
  if (!value || !Array.isArray(trips)) return null;
  return trips.find(t => t?.supabaseId === value || t?.id === value) || null;
};

// Get trip by ID. Async — uses the merged Supabase+localStorage list.
// Matches by either the legacy id format (`trip-{ts}-{rand}`) used in
// URLs and older state, OR the Supabase uuid stored in FKs like
// provisioning_lists.trip_id. Either format works during the A3
// migration window; PR3+ will naturalise everything to uuid.
export const getTripById = async (tripId) => {
  const trips = await loadTrips();
  return findTripByAnyId(trips, tripId);
};

// Get active trip (if any). Status is computed at read time from
// start_date / end_date — no `status` column on the Supabase schema.
export const getActiveTrip = async () => {
  const trips = await loadTrips();
  return trips?.find(t => t?.status === TripStatus?.ACTIVE) || null;
};

// Get active guests from current active trip.
export const getActiveGuestsFromCurrentTrip = async () => {
  const activeTrip = await getActiveTrip();
  if (!activeTrip || !activeTrip?.guests) {
    return [];
  }
  return activeTrip?.guests
    ?.filter(g => g?.isActive === true)
    ?.map(g => g?.guestId) || [];
};

// Every guest on the active trip, regardless of the per-trip aboard toggle
// (is_active_on_trip). The laundry guest picker offers everyone on the current
// trip — a guest can have laundry logged whether or not they're marked aboard.
export const getCurrentTripGuestIds = async () => {
  const activeTrip = await getActiveTrip();
  if (!activeTrip?.guests) return [];
  return activeTrip.guests.map(g => g?.guestId).filter(Boolean);
};

// Toggle guest active status for a specific trip. Async post-A3.5 —
// dual-writes to trip_guests (Supabase) and trip.guests[] (localStorage).
// Lookup is by either id format for consistency with the other writers.
//
// This is the helper GuestDetailPanel:163 routes through (Option A
// fix from the audit-doc addendum). Activity-log entry fires once,
// after both stores succeed.
export const toggleGuestActiveStatus = async (tripId, guestId) => {
  try {
    const currentUser = getCurrentUser();
    const userId = getCurrentUserId();
    const userTier = normalizeTier(currentUser);

    if (userTier !== 'COMMAND' && userTier !== 'CHIEF') {
      showToast("You don't have permission to update guest status.", 'error');
      return null;
    }

    const { trips, index } = await loadLocalTripsWith(tripId);
    if (index === -1) return null;

    const trip = trips?.[index];
    const guests = trip?.guests || [];

    const guestIndex = guests?.findIndex(g => g?.guestId === guestId);
    if (guestIndex === -1) return null;

    const currentStatus = guests?.[guestIndex]?.isActive;
    const newStatus     = !currentStatus;

    // ── Supabase write first ─────────────────────────────────────────
    // Pre-PR3 LS rows don't carry supabaseId; resolve via the
    // legacy_local_id lookup so the trip_guests update fires.
    const supabaseId = await resolveSupabaseTripId(trip);
    if (supabaseId) {
      const { error } = await supabase
        ?.from('trip_guests')
        ?.update({ is_active_on_trip: newStatus })
        ?.eq('trip_id', supabaseId)
        ?.eq('guest_id', guestId);
      if (error) {
        console.error('[toggleGuestActiveStatus] Supabase update failed:', error);
        showToast('Failed to update guest status. Please try again.', 'error');
        return null;
      }
    } else {
      console.warn('[toggleGuestActiveStatus] Trip has no supabaseId; localStorage update only.');
    }

    // ── localStorage write ───────────────────────────────────────────
    guests[guestIndex] = {
      ...guests?.[guestIndex],
      isActive:          newStatus,
      activatedAt:       newStatus ? new Date()?.toISOString() : guests?.[guestIndex]?.activatedAt,
      activatedByUserId: newStatus ? userId                    : guests?.[guestIndex]?.activatedByUserId,
    };

    trips[index] = {
      ...trip,
      guests: guests,
      updatedAt: new Date()?.toISOString(),
      updatedByUserId: userId
    };

    saveTrips(trips);

    // Activity feed (post-success)
    const action = newStatus ? TripActions?.TRIP_GUEST_ADDED : TripActions?.TRIP_GUEST_REMOVED;
    logActivity({
      module: 'trips',
      action,
      entityType: 'trip',
      entityId: trip?.id,
      summary: `Guest ${newStatus ? 'activated' : 'deactivated'} on trip: ${trip?.name}`,
      meta: { tripName: trip?.name, guestId, supabaseId }
    });

    return trips?.[index];
  } catch (error) {
    console.error('Error toggling guest active status:', error);
    return null;
  }
};

// ============ COMPUTED FIELDS ============

// Get active guest count
export const getActiveGuestCount = (trip) => {
  if (!trip?.guests) return 0;
  return trip?.guests?.filter(g => g?.isActive)?.length;
};

// Get preferences coverage percentage (placeholder)
export const getPreferencesCoveragePct = (tripId) => {
  const prefs = getPreferencesByTrip(tripId);
  const trip = getTripById(tripId);
  if (!trip?.guests || trip?.guests?.length === 0) return 0;
  
  const activeGuests = trip?.guests?.filter(g => g?.isActive);
  if (activeGuests?.length === 0) return 0;
  
  const guestsWithPrefs = new Set(prefs?.map(p => p?.guestId))?.size;
  return Math.round((guestsWithPrefs / activeGuests?.length) * 100);
};

// Get open requests count
export const getOpenRequestsCount = (trip) => {
  if (!trip?.specialRequests) return 0;
  return trip?.specialRequests?.filter(r => r?.status !== SpecialRequestStatus?.DONE)?.length;
};

// Get upcoming special dates count (next 7 days)
export const getUpcomingSpecialDatesCount = (trip) => {
  if (!trip?.specialDates) return 0;
  const today = new Date();
  const sevenDaysLater = new Date(today);
  sevenDaysLater?.setDate(today?.getDate() + 7);
  
  return trip?.specialDates?.filter(d => {
    const date = new Date(d?.date);
    return date >= today && date <= sevenDaysLater;
  })?.length;
};

// Get provisioning status (placeholder)
export const getProvisioningStatus = (trip) => {
  return '—';
};

// Get laundry status (placeholder)
export const getLaundryStatus = (trip) => {
  return '—';
};

// ============ ITINERARY DAY LEGACY-EXTRAS SIDECAR (A3.7a) ============
//
// keyEvents (string[]), guestMovements (string[]), and mapImageUrl
// (string) don't have a Supabase home — they're A3.7b-deferred fields
// that the overview-tab modal still writes from old behavior, plus
// mapImageUrl from the timeline modal. Stored in the LS trip's
// itineraryDays array as `{ id: <supabase-uuid>, keyEvents,
// guestMovements, mapImageUrl }` so the merge layer in
// mapSupabaseTripToLegacyShape can hydrate the merged day.
//
// Pre-A3.7a LS days (timestamp-shaped ids) coexist alongside without
// collision; the merge layer keeps both.
export const setItineraryDayLegacyExtras = (tripId, dayUuid, extras) => {
  try {
    if (!dayUuid) return false;
    const trips = loadLocalTrips();
    const idx = trips?.findIndex(t => t?.id === tripId || t?.supabaseId === tripId);
    if (idx === -1) {
      // No LS row for this trip yet (Supabase-only). Create a minimal
      // shell so the sidecar has somewhere to live. The merge layer
      // tolerates an LS row with no top-level fields.
      trips.push({ id: tripId, itineraryDays: [{ id: dayUuid, ...extras }] });
      saveTrips(trips);
      return true;
    }
    const days = Array.isArray(trips[idx].itineraryDays) ? trips[idx].itineraryDays : [];
    const dayIdx = days.findIndex(d => d?.id === dayUuid);
    const next = { id: dayUuid };
    if (extras?.keyEvents      !== undefined) next.keyEvents      = extras.keyEvents;
    if (extras?.guestMovements !== undefined) next.guestMovements = extras.guestMovements;
    if (extras?.mapImageUrl    !== undefined) next.mapImageUrl    = extras.mapImageUrl;

    if (dayIdx === -1) {
      trips[idx].itineraryDays = [...days, next];
    } else {
      trips[idx].itineraryDays = days.map((d, i) => i === dayIdx ? { ...d, ...next } : d);
    }
    saveTrips(trips);
    return true;
  } catch (err) {
    console.error('[setItineraryDayLegacyExtras] failed:', err);
    return false;
  }
};

// Cleanup hook called after deleteDay so the LS sidecar doesn't
// accumulate stale entries pointing at soft-deleted Supabase rows.
export const removeItineraryDayLegacyExtras = (tripId, dayUuid) => {
  try {
    if (!dayUuid) return false;
    const trips = loadLocalTrips();
    const idx = trips?.findIndex(t => t?.id === tripId || t?.supabaseId === tripId);
    if (idx === -1) return false;
    const days = Array.isArray(trips[idx].itineraryDays) ? trips[idx].itineraryDays : [];
    trips[idx].itineraryDays = days.filter(d => d?.id !== dayUuid);
    saveTrips(trips);
    return true;
  } catch (err) {
    console.error('[removeItineraryDayLegacyExtras] failed:', err);
    return false;
  }
};

// ============ ITINERARY DAY OPERATIONS ============

// Add itinerary day
export const addItineraryDay = (tripId, dayData) => {
  try {
    const currentUser = getCurrentUser();
    const userId = getCurrentUserId();
    const userName = getCurrentUserName();
    const userTier = normalizeTier(currentUser);
    
    if (userTier !== 'COMMAND' && userTier !== 'CHIEF') {
      showToast("You don't have permission to add itinerary days.", 'error');
      return null;
    }
    
    const trips = loadLocalTrips();
    const index = trips?.findIndex(t => t?.id === tripId || t?.supabaseId === tripId);
    if (index === -1) return null;
    
    const newDay = {
      id: `day-${generateId()}`,
      date: dayData?.date,
      locationTitle: dayData?.locationTitle || '',
      keyEvents: dayData?.keyEvents || [],
      guestMovements: dayData?.guestMovements || [],
      notes: dayData?.notes || '',
      // NEW FIELDS for timeline view
      stopType: dayData?.stopType || 'ANCHOR', // DOCK | ANCHOR | UNDERWAY
      stopDetail: dayData?.stopDetail || '',
      mapImageUrl: dayData?.mapImageUrl || null,
      createdAt: new Date()?.toISOString(),
      createdByUserId: userId
    };
    
    trips[index].itineraryDays = [...(trips?.[index]?.itineraryDays || []), newDay];
    trips[index].updatedAt = new Date()?.toISOString();
    trips[index].updatedByUserId = userId;
    
    // Log activity
    saveTrips(trips);
    queueTripExtrasSync(tripId);
    logTripActivity(tripId, TripActivityType?.ITINERARY_DAY_ADDED, 
      `${userName} added itinerary day for ${dayData?.locationTitle}`);
    return trips?.[index];
  } catch (error) {
    console.error('Error adding itinerary day:', error);
    return null;
  }
};

// Update itinerary day
export const updateItineraryDay = (tripId, dayId, updates) => {
  try {
    const currentUser = getCurrentUser();
    const userId = getCurrentUserId();
    const userName = getCurrentUserName();
    const userTier = normalizeTier(currentUser);
    
    if (userTier !== 'COMMAND' && userTier !== 'CHIEF') {
      showToast("You don't have permission to update itinerary days.", 'error');
      return null;
    }
    
    const trips = loadLocalTrips();
    const tripIndex = trips?.findIndex(t => t?.id === tripId || t?.supabaseId === tripId);
    if (tripIndex === -1) return null;
    
    const dayIndex = trips?.[tripIndex]?.itineraryDays?.findIndex(d => d?.id === dayId);
    if (dayIndex === -1) return null;
    
    trips[tripIndex].itineraryDays[dayIndex] = {
      ...trips?.[tripIndex]?.itineraryDays?.[dayIndex],
      ...updates,
      updatedAt: new Date()?.toISOString(),
      updatedByUserId: userId
    };
    
    trips[tripIndex].updatedAt = new Date()?.toISOString();
    trips[tripIndex].updatedByUserId = userId;
    
    // Log activity
    saveTrips(trips);
    queueTripExtrasSync(tripId);
    logTripActivity(tripId, TripActivityType?.ITINERARY_DAY_UPDATED, 
      `${userName} updated itinerary day`);
    return trips?.[tripIndex];
  } catch (error) {
    console.error('Error updating itinerary day:', error);
    return null;
  }
};

// Delete itinerary day
export const deleteItineraryDay = (tripId, dayId) => {
  try {
    const currentUser = getCurrentUser();
    const userId = getCurrentUserId();
    const userName = getCurrentUserName();
    const userTier = normalizeTier(currentUser);
    
    if (userTier !== 'COMMAND' && userTier !== 'CHIEF') {
      showToast("You don't have permission to delete itinerary days.", 'error');
      return null;
    }
    
    const trips = loadLocalTrips();
    const tripIndex = trips?.findIndex(t => t?.id === tripId || t?.supabaseId === tripId);
    if (tripIndex === -1) return null;
    
    trips[tripIndex].itineraryDays = trips?.[tripIndex]?.itineraryDays?.filter(d => d?.id !== dayId);
    trips[tripIndex].updatedAt = new Date()?.toISOString();
    trips[tripIndex].updatedByUserId = userId;
    
    // Log activity
    saveTrips(trips);
    queueTripExtrasSync(tripId);
    logTripActivity(tripId, TripActivityType?.ITINERARY_DAY_DELETED, 
      `${userName} deleted itinerary day`);
    return trips?.[tripIndex];
  } catch (error) {
    console.error('Error deleting itinerary day:', error);
    return null;
  }
};

// ============ SPECIAL DATE OPERATIONS ============

// Add special date
export const addSpecialDate = (tripId, dateData) => {
  try {
    const currentUser = getCurrentUser();
    const userId = getCurrentUserId();
    const userName = getCurrentUserName();
    const userTier = normalizeTier(currentUser);
    
    if (userTier !== 'COMMAND' && userTier !== 'CHIEF') {
      showToast("You don't have permission to add special dates.", 'error');
      return null;
    }
    
    const trips = loadLocalTrips();
    const index = trips?.findIndex(t => t?.id === tripId || t?.supabaseId === tripId);
    if (index === -1) return null;
    
    const newDate = {
      id: `date-${generateId()}`,
      date: dateData?.date,
      type: dateData?.type || SpecialDateType?.OTHER,
      guestId: dateData?.guestId || null,
      title: dateData?.title || '',
      notes: dateData?.notes || '',
      createdAt: new Date()?.toISOString(),
      createdByUserId: userId
    };
    
    trips[index].specialDates = [...(trips?.[index]?.specialDates || []), newDate];
    trips[index].updatedAt = new Date()?.toISOString();
    trips[index].updatedByUserId = userId;
    
    // Log activity
    saveTrips(trips);
    queueTripExtrasSync(tripId);
    logTripActivity(tripId, TripActivityType?.OCCASION_CREATED, 
      `${userName} added special occasion: ${dateData?.title}`);
    return trips?.[index];
  } catch (error) {
    console.error('Error adding special date:', error);
    return null;
  }
};

// Update special date
export const updateSpecialDate = (tripId, dateId, updates) => {
  try {
    const currentUser = getCurrentUser();
    const userId = getCurrentUserId();
    const userName = getCurrentUserName();
    const userTier = normalizeTier(currentUser);
    
    if (userTier !== 'COMMAND' && userTier !== 'CHIEF') {
      showToast("You don't have permission to update special dates.", 'error');
      return null;
    }
    
    const trips = loadLocalTrips();
    const tripIndex = trips?.findIndex(t => t?.id === tripId || t?.supabaseId === tripId);
    if (tripIndex === -1) return null;
    
    const dateIndex = trips?.[tripIndex]?.specialDates?.findIndex(d => d?.id === dateId);
    if (dateIndex === -1) return null;
    
    trips[tripIndex].specialDates[dateIndex] = {
      ...trips?.[tripIndex]?.specialDates?.[dateIndex],
      ...updates,
      updatedAt: new Date()?.toISOString(),
      updatedByUserId: userId
    };
    
    trips[tripIndex].updatedAt = new Date()?.toISOString();
    trips[tripIndex].updatedByUserId = userId;
    
    // Log activity
    saveTrips(trips);
    queueTripExtrasSync(tripId);
    logTripActivity(tripId, TripActivityType?.OCCASION_UPDATED, 
      `${userName} updated special occasion`);
    return trips?.[tripIndex];
  } catch (error) {
    console.error('Error updating special date:', error);
    return null;
  }
};

// Delete special date
export const deleteSpecialDate = (tripId, dateId) => {
  try {
    const currentUser = getCurrentUser();
    const userId = getCurrentUserId();
    const userName = getCurrentUserName();
    const userTier = normalizeTier(currentUser);
    
    if (userTier !== 'COMMAND' && userTier !== 'CHIEF') {
      showToast("You don't have permission to delete special dates.", 'error');
      return null;
    }
    
    const trips = loadLocalTrips();
    const tripIndex = trips?.findIndex(t => t?.id === tripId || t?.supabaseId === tripId);
    if (tripIndex === -1) return null;
    
    trips[tripIndex].specialDates = trips?.[tripIndex]?.specialDates?.filter(d => d?.id !== dateId);
    trips[tripIndex].updatedAt = new Date()?.toISOString();
    trips[tripIndex].updatedByUserId = userId;
    
    saveTrips(trips);
    queueTripExtrasSync(tripId);
    return trips?.[tripIndex];
  } catch (error) {
    console.error('Error deleting special date:', error);
    return null;
  }
};

// ============ SPECIAL REQUEST OPERATIONS ============

// Add special request
export const addSpecialRequest = (tripId, requestData) => {
  try {
    const currentUser = getCurrentUser();
    const userId = getCurrentUserId();
    const userName = getCurrentUserName();
    const userTier = normalizeTier(currentUser);
    
    if (userTier !== 'COMMAND' && userTier !== 'CHIEF') {
      showToast("You don't have permission to add special requests.", 'error');
      return null;
    }
    
    const trips = loadLocalTrips();
    const index = trips?.findIndex(t => t?.id === tripId || t?.supabaseId === tripId);
    if (index === -1) return null;
    
    const newRequest = {
      id: `request-${generateId()}`,
      title: requestData?.title || '',
      guestId: requestData?.guestId || null,
      status: requestData?.status || SpecialRequestStatus?.PLANNED,
      dueDate: requestData?.dueDate || null,
      notes: requestData?.notes || '',
      attachments: requestData?.attachments || [],
      createdAt: new Date()?.toISOString(),
      createdByUserId: userId
    };
    
    trips[index].specialRequests = [...(trips?.[index]?.specialRequests || []), newRequest];
    trips[index].updatedAt = new Date()?.toISOString();
    trips[index].updatedByUserId = userId;
    
    // Log activity
    saveTrips(trips);
    queueTripExtrasSync(tripId);
    logTripActivity(tripId, TripActivityType?.REQUEST_CREATED, 
      `${userName} created request: ${requestData?.title}`);
    return trips?.[index];
  } catch (error) {
    console.error('Error adding special request:', error);
    return null;
  }
};

// Update special request
export const updateSpecialRequest = (tripId, requestId, updates) => {
  try {
    const currentUser = getCurrentUser();
    const userId = getCurrentUserId();
    const userName = getCurrentUserName();
    const userTier = normalizeTier(currentUser);
    
    if (userTier !== 'COMMAND' && userTier !== 'CHIEF') {
      showToast("You don't have permission to update special requests.", 'error');
      return null;
    }
    
    const trips = loadLocalTrips();
    const tripIndex = trips?.findIndex(t => t?.id === tripId || t?.supabaseId === tripId);
    if (tripIndex === -1) return null;
    
    const requestIndex = trips?.[tripIndex]?.specialRequests?.findIndex(r => r?.id === requestId);
    if (requestIndex === -1) return null;
    
    const oldStatus = trips?.[tripIndex]?.specialRequests?.[requestIndex]?.status;
    
    trips[tripIndex].specialRequests[requestIndex] = {
      ...trips?.[tripIndex]?.specialRequests?.[requestIndex],
      ...updates,
      updatedAt: new Date()?.toISOString(),
      updatedByUserId: userId
    };
    
    trips[tripIndex].updatedAt = new Date()?.toISOString();
    trips[tripIndex].updatedByUserId = userId;
    
    // Log activity
    const activityType = updates?.status === SpecialRequestStatus?.DONE ? 
      TripActivityType?.REQUEST_COMPLETED : TripActivityType?.REQUEST_UPDATED;
    saveTrips(trips);
    queueTripExtrasSync(tripId);
    logTripActivity(tripId, activityType, 
      `${userName} updated request status from ${oldStatus} to ${updates?.status || oldStatus}`);
    return trips?.[tripIndex];
  } catch (error) {
    console.error('Error updating special request:', error);
    return null;
  }
};

// Delete special request
export const deleteSpecialRequest = (tripId, requestId) => {
  try {
    const currentUser = getCurrentUser();
    const userId = getCurrentUserId();
    const userTier = normalizeTier(currentUser);
    
    if (userTier !== 'COMMAND' && userTier !== 'CHIEF') {
      showToast("You don't have permission to delete special requests.", 'error');
      return null;
    }
    
    const trips = loadLocalTrips();
    const tripIndex = trips?.findIndex(t => t?.id === tripId || t?.supabaseId === tripId);
    if (tripIndex === -1) return null;
    
    trips[tripIndex].specialRequests = trips?.[tripIndex]?.specialRequests?.filter(r => r?.id !== requestId);
    trips[tripIndex].updatedAt = new Date()?.toISOString();
    trips[tripIndex].updatedByUserId = userId;
    
    saveTrips(trips);
    queueTripExtrasSync(tripId);
    return trips?.[tripIndex];
  } catch (error) {
    console.error('Error deleting special request:', error);
    return null;
  }
};

// ============ TRIP ACTIVITY LOG ============

// Log trip activity — also fires to Supabase activity_events for the global feed
export const logTripActivity = (tripId, activityType, message) => {
  try {
    const trips = loadLocalTrips();
    const index = trips?.findIndex(t => t?.id === tripId || t?.supabaseId === tripId);
    if (index === -1) return;
    
    const userId = getCurrentUserId();
    const userName = getCurrentUserName();
    const trip = trips?.[index];
    
    const activityEntry = {
      id: `activity-${generateId()}`,
      at: new Date()?.toISOString(),
      actorUserId: userId,
      actorName: userName,
      message: message,
      type: activityType
    };
    
    trips[index].tripActivityLog = [...(trips?.[index]?.tripActivityLog || []), activityEntry];
    saveTrips(trips);
    queueTripExtrasSync(tripId);

    // Also push to Supabase activity_events so it appears on the /activity feed
    logActivity({
      module: 'trips',
      action: activityType,
      entityType: 'trip',
      entityId: tripId,
      summary: message,
      meta: { tripName: trip?.name, activityType }
    });
  } catch (error) {
    console.error('Error logging trip activity:', error);
  }
};

// Get trip activity log. Async — getTripById is async post-A3.1.
export const getTripActivityLog = async (tripId) => {
  const trip = await getTripById(tripId);
  if (!trip) return [];
  return trip?.tripActivityLog || [];
};

// ============ PREFERENCE OPERATIONS ============

// Load all preferences
export const loadPreferences = () => {
  try {
    const data = localStorage.getItem(PREFERENCES_KEY);
    return data ? JSON.parse(data) : [];
  } catch (error) {
    console.error('Error loading preferences:', error);
    return [];
  }
};

// Save preferences
const savePreferences = (preferences) => {
  try {
    localStorage.setItem(PREFERENCES_KEY, JSON.stringify(preferences));
    return true;
  } catch (error) {
    console.error('Error saving preferences:', error);
    return false;
  }
};

// ── Trip-scoped guest preferences ────────────────────────────────────
// These lived only in localStorage ('cargo.preferences.v1'), so a preference
// logged for a guest's trip on one device never reached the rest of the crew.
// They now go to guest_preferences with trip_id set (the same table, offline
// outbox and allergy sync as the guest's own preferences). The localStorage
// key stays as this device's read cache for the dashboard's coverage figure,
// and any old local-only entries are uploaded the first time their trip is
// opened.

const tripUuidFor = async (tripId) => {
  if (!tripId) return null;
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(tripId))) return tripId;
  const trip = await getTripById(tripId);
  return trip?.supabaseId || null;
};

const isLocalOnlyPref = (p) => String(p?.id || '').startsWith('pref-');

const canEditPreferences = (action) => {
  const userTier = normalizeTier(getCurrentUser());
  if (userTier !== 'COMMAND' && userTier !== 'CHIEF') {
    showToast(`You don't have permission to ${action} preferences.`, 'error');
    return false;
  }
  return true;
};

// Replace this device's cached copy of one trip+guest's preferences.
const cacheTripGuestPrefs = (tripUuid, guestId, prefs) => {
  const rest = (loadPreferences() || []).filter(
    (p) => isLocalOnlyPref(p) || !(p?.tripId === tripUuid && p?.guestId === guestId)
  );
  savePreferences([...rest, ...(prefs || [])]);
};

// Upload old local-only preferences for this trip (and guest) once.
const uploadLocalTripPrefs = async (tripId, tripUuid, guestId) => {
  const all = loadPreferences() || [];
  const mine = all.filter((p) => isLocalOnlyPref(p)
    && (p?.tripId === tripId || p?.tripId === tripUuid)
    && (!guestId || p?.guestId === guestId));
  if (!mine.length) return;
  const uploaded = new Set();
  for (const p of mine) {
    // eslint-disable-next-line no-await-in-loop
    const saved = await createGuestPreference({
      tripId: tripUuid, guestId: p.guestId, category: p.category, key: p.key,
      value: p.value, priority: p.priority, tags: p.tags || [], source: p.source || 'trip',
    });
    if (saved) uploaded.add(p.id);
  }
  if (uploaded.size) savePreferences((loadPreferences() || []).filter((p) => !uploaded.has(p?.id)));
};

// Create new preference entry
export const createPreference = async (preferenceData) => {
  try {
    if (!canEditPreferences('add')) return null;
    const tripUuid = await tripUuidFor(preferenceData?.tripId);
    if (!tripUuid) {
      showToast('This trip has not finished saving yet. Try again in a moment.', 'error');
      return null;
    }
    return await createGuestPreference({
      ...preferenceData,
      tripId: tripUuid,
      priority: preferenceData?.priority || PreferencePriority?.NORMAL,
      tags: preferenceData?.tags || [],
      source: preferenceData?.source || 'trip',
    });
  } catch (error) {
    console.error('Error creating preference:', error);
    return null;
  }
};

// Update existing preference
export const updatePreference = async (preferenceId, updates) => {
  try {
    if (!canEditPreferences('update')) return null;
    return await updateGuestPreference(preferenceId, updates);
  } catch (error) {
    console.error('Error updating preference:', error);
    return null;
  }
};

// Delete preference
export const deletePreference = async (preferenceId) => {
  try {
    if (!canEditPreferences('delete')) return false;
    if (isLocalOnlyPref({ id: preferenceId })) {
      return savePreferences((loadPreferences() || []).filter((p) => p?.id !== preferenceId));
    }
    const ok = await deleteGuestPreference(preferenceId);
    if (ok) savePreferences((loadPreferences() || []).filter((p) => p?.id !== preferenceId));
    return ok;
  } catch (error) {
    console.error('Error deleting preference:', error);
    return false;
  }
};

// Trip preferences from this device's cache (sync, for the dashboard tiles).
// Accepts a trip object or either id format. Call refreshTripPreferencesCache
// first to bring the cache up to date.
export const getPreferencesByTrip = (tripOrId) => {
  const ids = typeof tripOrId === 'object' && tripOrId
    ? [tripOrId.id, tripOrId.supabaseId].filter(Boolean)
    : [tripOrId];
  const preferences = loadPreferences();
  return preferences?.filter(p => ids.includes(p?.tripId));
};

// Pull every trip-scoped preference on the vessel into the cache.
export const refreshTripPreferencesCache = async () => {
  const tid = getActiveTenantId();
  if (!tid) return;
  try {
    const { data, error } = await supabase
      ?.from('guest_preferences')
      ?.select('id, guest_id, trip_id, category, key, value, priority, tags, source, updated_at')
      ?.eq('tenant_id', tid)
      ?.not('trip_id', 'is', null);
    if (error) throw error;
    const server = (data || []).map((r) => ({
      id: r.id, tripId: r.trip_id, guestId: r.guest_id, category: r.category, key: r.key,
      value: r.value, priority: r.priority || 'normal', tags: r.tags || [], source: r.source || 'trip',
      updatedAt: r.updated_at,
    }));
    savePreferences([...(loadPreferences() || []).filter(isLocalOnlyPref), ...server]);
  } catch (err) {
    console.warn('[tripStorage] trip preferences refresh failed (using cached):', err?.message || err);
  }
};

// Get preferences by guest ID (this device's cache)
export const getPreferencesByGuest = (guestId) => {
  const preferences = loadPreferences();
  return preferences?.filter(p => p?.guestId === guestId)?.sort((a, b) => 
    new Date(b.updatedAt) - new Date(a.updatedAt)
  );
};

// Get preferences by trip and guest
export const getPreferencesByTripAndGuest = async (tripId, guestId) => {
  const tripUuid = await tripUuidFor(tripId);
  const localOnly = () => (loadPreferences() || []).filter(
    (p) => (p?.tripId === tripId || (tripUuid && p?.tripId === tripUuid)) && p?.guestId === guestId
  );
  if (!tripUuid || !guestId) return localOnly();
  try {
    await uploadLocalTripPrefs(tripId, tripUuid, guestId);
  } catch (err) {
    console.warn('[tripStorage] uploading local trip preferences failed:', err?.message || err);
  }
  const server = await getGuestPreferencesForTrip(guestId, tripUuid);
  cacheTripGuestPrefs(tripUuid, guestId, server);
  const seen = new Set((server || []).map((p) => p?.id));
  return [...(server || []), ...localOnly().filter((p) => isLocalOnlyPref(p) && !seen.has(p?.id))];
};
