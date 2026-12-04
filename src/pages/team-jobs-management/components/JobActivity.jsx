import React, { useEffect, useState } from 'react';
import Icon from '../../../components/AppIcon';
import { loadJobActivity } from '../utils/jobActivity';
import { format } from 'date-fns';

/**
 * The job's history: every edit, completion and comment, newest first, each
 * line stamped with who did it. Reads public.job_activity.
 *
 * It reloads on `refreshKey` (bumped by the drawer when the job changes) and
 * once more a beat later, so a change just written through the outbox lands in
 * the list without needing the drawer reopened.
 */
const initialsOf = (name) => String(name || '')
  ?.split(' ')?.map(n => n?.[0])?.filter(Boolean)?.slice(0, 2)?.join('')?.toUpperCase();

const JobActivity = ({ job, activeTenantId, teamMembers = [], refreshKey, creation }) => {
  const [entries, setEntries] = useState([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let alive = true;
    if (!activeTenantId) { setLoading(false); return undefined; }
    const run = () => loadJobActivity({ job, tenantId: activeTenantId })
      .then(rows => { if (alive) { setEntries(rows); setLoading(false); } })
      .catch(err => { console.warn('[JobActivity] load failed:', err); if (alive) setLoading(false); });
    run();
    const t = setTimeout(run, 700);
    return () => { alive = false; clearTimeout(t); };
    // the job object is rebuilt each render; its id and refreshKey decide loads
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [job?.id, job?.supabase_id, activeTenantId, refreshKey]);

  const fmt = (t) => { try { return format(new Date(t), 'dd/MM/yyyy HH:mm'); } catch { return ''; } };

  // The creation of the job is the oldest line, built from its metadata (it
  // predates the activity table). Appended after the logged changes.
  const genesis = creation?.timestamp
    ? [{ id: '__created__', kind: 'created', summary: 'created the job', actorId: creation.actorId, actorName: creation.actorName, timestamp: creation.timestamp }]
    : [];
  const rows = [...(entries || []), ...genesis];

  if (loading && rows.length === 0) return null;
  if (rows.length === 0) {
    return <p className="cd-text" style={{ marginTop: 6 }}>No history yet.</p>;
  }

  return (
    <div className="cd-activity">
      {rows.map(e => {
        const member = teamMembers?.find(m => m?.id === e.actorId || m?.user_id === e.actorId);
        const name = member?.name || e.actorName || 'Crew member';
        return (
          <div key={e.id} className="cd-actrow">
            {member?.avatar
              ? <img src={member?.avatar} alt={name} className="cd-actava img" />
              : <span className="cd-actava">{initialsOf(name)}</span>}
            <span className="cd-acttext"><strong>{name}</strong> {e.summary}</span>
            <span className="cd-actwhen">{fmt(e.timestamp)}</span>
          </div>
        );
      })}
    </div>
  );
};

export default JobActivity;
