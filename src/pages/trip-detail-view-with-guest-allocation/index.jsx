import React, { useEffect, useState } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import Header from '../../components/navigation/Header';
import '../pantry/pantry.css';
import { getTripById, resolveSupabaseTripId } from '../trips-management-dashboard/utils/tripStorage';
import { useItinerary } from '../trip-itinerary-timeline/hooks/useItinerary';

import SectionHeader      from './sections/SectionHeader';
import SectionRoute       from './sections/SectionRoute';
import SectionComingUp    from './sections/SectionComingUp';
import SectionAboard      from './sections/SectionAboard';
import SectionCrew        from './sections/SectionCrew';
import SectionProvisioning from './sections/SectionProvisioning';
import SectionMemory      from './sections/SectionMemory';
import SectionDocuments   from './sections/SectionDocuments';
import SectionPhotos      from './sections/SectionPhotos';
import SectionActivity    from './sections/SectionActivity';

const EDITORIAL_BG = '#F8FAFC';
// Clear the fixed 64px nav when jumping to a section.
const ANCHOR = { scrollMarginTop: 84 };

export default function TripDetail() {
  const { tripId } = useParams();
  const navigate = useNavigate();
  const [trip, setTrip] = useState(null);
  const [status, setStatus] = useState('loading');
  const [tripUuid, setTripUuid] = useState(null);

  useEffect(() => {
    const prev = document.body.style.background;
    document.body.style.background = EDITORIAL_BG;
    return () => { document.body.style.background = prev; };
  }, []);

  useEffect(() => {
    let cancelled = false;
    if (!tripId) return;
    setStatus('loading');
    Promise.resolve(getTripById(tripId))
      .then((data) => {
        if (cancelled) return;
        if (!data) { setStatus('missing'); return; }
        setTrip(data);
        setStatus('ready');
      })
      .catch(() => { if (!cancelled) setStatus('error'); });
    return () => { cancelled = true; };
  }, [tripId]);

  // Resolve Supabase UUID lazily when the merge layer didn't stamp it
  // (pre-A3.5 LS trips, pending sync).
  useEffect(() => {
    if (!trip || trip?.supabaseId) return;
    let cancelled = false;
    resolveSupabaseTripId(trip).then((uuid) => {
      if (!cancelled && uuid) setTripUuid(uuid);
    });
    return () => { cancelled = true; };
  }, [trip]);

  const { days, loading: itineraryLoading } = useItinerary(tripUuid || trip?.supabaseId);

  // Honour #section links once the page has rendered (the sections mount after
  // the trip loads, so the browser's own hash jump has already missed them).
  useEffect(() => {
    if (status !== 'ready') return;
    const id = (window.location.hash || '').slice(1);
    if (!id) return;
    const t = setTimeout(() => {
      document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 60);
    return () => clearTimeout(t);
  }, [status]);

  if (status === 'loading') {
    return (
      <>
        <Header />
        <div className="editorial-page">
          <p style={{ fontFamily: 'var(--font-sans)', fontSize: 13, color: 'var(--ink-muted)', fontStyle: 'italic' }}>
            Loading trip…
          </p>
        </div>
      </>
    );
  }

  if (status === 'missing' || status === 'error') {
    return (
      <>
        <Header />
        <div className="editorial-page">
          <p style={{ fontFamily: 'var(--font-serif)', fontSize: 22, color: 'var(--ink)', margin: '0 0 12px' }}>
            Couldn't load this trip.
          </p>
          <button
            onClick={() => navigate('/trips-management-dashboard')}
            className="p-card-link"
            style={{ background: 'none', border: 'none', padding: 0, cursor: 'pointer' }}
          >
            Back to trips
          </button>
        </div>
      </>
    );
  }

  return (
    <>
      <Header />
      <div className="editorial-page">
        <SectionHeader trip={trip} days={days} />
        <SectionRoute trip={trip} days={days} loading={itineraryLoading} />
        <SectionComingUp trip={trip} days={days} />
        {/* Anchors: other pages link straight to a section (/trips/:id#aboard). */}
        <div id="aboard" style={ANCHOR}><SectionAboard trip={trip} /></div>
        <div id="crew" style={ANCHOR}><SectionCrew trip={trip} /></div>
        <div id="provisioning" style={ANCHOR}><SectionProvisioning trip={trip} /></div>
        <div id="memory" style={ANCHOR}><SectionMemory trip={trip} /></div>
        <div id="documents" style={ANCHOR}><SectionDocuments trip={trip} /></div>
        <div id="photos" style={ANCHOR}><SectionPhotos trip={trip} /></div>
        <div id="activity" style={ANCHOR}><SectionActivity trip={trip} /></div>
      </div>
    </>
  );
}
