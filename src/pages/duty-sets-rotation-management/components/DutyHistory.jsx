import React, { useState, useEffect, useCallback } from 'react';
import Icon from '../../../components/AppIcon';
import LogoSpinner from '../../../components/LogoSpinner';
import { supabase } from '../../../lib/supabaseClient';
import { isoToUK } from '../../../utils/dateFormat';
import '../duty-sets.css';

// Duties history — a log of completed everyday (rotation) duties for the
// department: who did what, and when. It also flags where a duty "shifted from
// the standard" — a crew member left a note, added a photo/comment, or changed a
// step — so the chief can see at a glance where something was different.
const DutyHistory = ({ tenantId, departmentId, memberFilter = '' }) => {
  const [loading, setLoading] = useState(false);
  const [rows, setRows] = useState([]);
  const [expanded, setExpanded] = useState({}); // job_id -> bool

  const load = useCallback(async () => {
    if (!tenantId || !departmentId) return;
    setLoading(true);
    try {
      // Completed rotation jobs = the everyday duties that were done.
      const { data: jobs, error } = await supabase
        ?.from('team_jobs')
        ?.select('id, title, completed_at, completion_date, due_date, completed_by, assigned_to, photos')
        ?.eq('tenant_id', tenantId)
        ?.eq('department_id', departmentId)
        ?.eq('source', 'rotation')
        ?.eq('status', 'completed')
        ?.order('completed_at', { ascending: false })
        ?.limit(300);
      if (error) throw error;

      const jobIds = (jobs || [])?.map(j => j?.id);
      const userIds = Array.from(new Set(
        (jobs || [])?.flatMap(j => [j?.completed_by, j?.assigned_to])?.filter(Boolean)
      ));

      // Names for the crew who did / were assigned the duty.
      let nameById = {};
      if (userIds?.length) {
        const { data: profiles } = await supabase
          ?.from('profiles')
          ?.select('id, full_name, first_name, last_name')
          ?.in('id', userIds);
        (profiles || [])?.forEach(p => {
          nameById[p?.id] = p?.full_name ||
            [p?.first_name, p?.last_name]?.filter(Boolean)?.join(' ') || null;
        });
      }

      // Deviations from the standard: notes, and step / comment changes.
      let notesByJob = {};
      let eventsByJob = {};
      if (jobIds?.length) {
        const { data: notes } = await supabase
          ?.from('job_notes')
          ?.select('job_id, note, author_name, created_at')
          ?.in('job_id', jobIds)
          ?.order('created_at', { ascending: true });
        (notes || [])?.forEach(n => {
          (notesByJob[n?.job_id] = notesByJob[n?.job_id] || [])?.push(n);
        });

        const { data: events } = await supabase
          ?.from('job_activity')
          ?.select('job_id, kind, field, summary, actor_name, created_at')
          ?.in('job_id', jobIds)
          ?.in('kind', ['step', 'comment_added', 'field'])
          ?.order('created_at', { ascending: true });
        (events || [])?.forEach(e => {
          // Only treat genuine "shifts from the standard" as deviations — a step
          // change, a comment, or an edit to the duty's description/steps.
          const isShift = e?.kind === 'step' || e?.kind === 'comment_added' ||
            (e?.kind === 'field' && ['steps', 'description'].includes(e?.field));
          if (isShift) (eventsByJob[e?.job_id] = eventsByJob[e?.job_id] || [])?.push(e);
        });
      }

      const built = (jobs || [])?.map(j => {
        const notes = notesByJob[j?.id] || [];
        const events = eventsByJob[j?.id] || [];
        const photos = Array.isArray(j?.photos) ? j.photos : [];
        return {
          id: j?.id,
          title: j?.title,
          crew: nameById[j?.completed_by] || nameById[j?.assigned_to] || 'Unknown',
          completedAt: j?.completed_at,
          date: j?.completion_date || j?.due_date || (j?.completed_at ? j.completed_at.slice(0, 10) : null),
          notes,
          events,
          photoCount: photos.length,
          hasDeviation: notes.length > 0 || events.length > 0 || photos.length > 0,
        };
      });

      setRows(built);
    } catch (err) {
      console.warn('[DutyHistory] load error:', err);
      setRows([]);
    } finally {
      setLoading(false);
    }
  }, [tenantId, departmentId]);

  useEffect(() => { load(); }, [load]);

  const q = memberFilter?.toLowerCase()?.trim();
  const filtered = q
    ? rows.filter(r => r?.crew?.toLowerCase()?.includes(q) || r?.title?.toLowerCase()?.includes(q))
    : rows;

  // Group by date (already sorted most-recent first).
  const groups = [];
  const seen = {};
  filtered.forEach(r => {
    const key = r?.date || '—';
    if (!seen[key]) { seen[key] = { date: key, items: [] }; groups.push(seen[key]); }
    seen[key].items.push(r);
  });

  const hhmm = (d) => { try { return new Date(d).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }); } catch { return ''; } };
  const dateLabel = (d) => {
    if (!d || d === '—') return 'Undated';
    try {
      return new Date(d + 'T00:00:00').toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
    } catch { return isoToUK(d); }
  };

  if (loading) {
    return (
      <div className="dsr-empty">
        <LogoSpinner size={32} className="mx-auto mb-4" />
        <p className="dsr-empty-s">Loading history…</p>
      </div>
    );
  }

  if (!filtered?.length) {
    return (
      <div className="dsr-empty">
        <div className="dsr-empty-ico"><Icon name="History" size={22} /></div>
        <h3 className="dsr-empty-t">No completed duties yet</h3>
        <p className="dsr-empty-s">
          {q ? 'No history matches your search.' : 'Once crew tick off their duties, they’ll show here — who did what, and when.'}
        </p>
      </div>
    );
  }

  return (
    <div className="dh">
      {groups.map(g => (
        <div key={g.date} className="dh-group">
          <p className="dh-dayhead">{dateLabel(g.date)}</p>
          {g.items.map(r => {
            const open = !!expanded[r.id];
            return (
              <div key={r.id} className={`dh-row${r.hasDeviation ? ' has-dev' : ''}`}>
                <button
                  className="dh-main"
                  onClick={() => r.hasDeviation && setExpanded(prev => ({ ...prev, [r.id]: !prev[r.id] }))}
                  style={{ cursor: r.hasDeviation ? 'pointer' : 'default' }}
                >
                  <span className="dh-check"><Icon name="Check" size={13} /></span>
                  <span className="dh-body">
                    <span className="dh-title">{r.title}</span>
                    <span className="dh-sub">{r.crew}{r.completedAt ? ` · ${hhmm(r.completedAt)}` : ''}</span>
                  </span>
                  <span className="dh-badges">
                    {r.notes.length > 0 && <span className="dh-badge note" title="Note left"><Icon name="StickyNote" size={12} />{r.notes.length}</span>}
                    {r.photoCount > 0 && <span className="dh-badge photo" title="Photo added"><Icon name="Image" size={12} />{r.photoCount}</span>}
                    {r.events.some(e => e.kind === 'step' || e.field === 'steps') && <span className="dh-badge step" title="Step changed"><Icon name="ListChecks" size={12} /></span>}
                    {r.events.some(e => e.kind === 'comment_added') && <span className="dh-badge comment" title="Comment added"><Icon name="MessageSquare" size={12} /></span>}
                    {r.hasDeviation && <Icon name={open ? 'ChevronUp' : 'ChevronDown'} size={14} className="dh-caret" />}
                  </span>
                </button>

                {open && r.hasDeviation && (
                  <div className="dh-detail">
                    {r.notes.map((n, i) => (
                      <div key={`n${i}`} className="dh-dev">
                        <Icon name="StickyNote" size={13} />
                        <div>
                          <p className="t">{n.note}</p>
                          <p className="f">{n.author_name || 'Crew'}{n.created_at ? ` · ${hhmm(n.created_at)}` : ''}</p>
                        </div>
                      </div>
                    ))}
                    {r.photoCount > 0 && (
                      <div className="dh-dev">
                        <Icon name="Image" size={13} />
                        <div><p className="t">{r.photoCount} photo{r.photoCount === 1 ? '' : 's'} added</p></div>
                      </div>
                    )}
                    {r.events.map((e, i) => (
                      <div key={`e${i}`} className="dh-dev">
                        <Icon name={e.kind === 'comment_added' ? 'MessageSquare' : 'ListChecks'} size={13} />
                        <div>
                          <p className="t">{e.summary || (e.kind === 'comment_added' ? 'Comment added' : 'Step changed')}</p>
                          <p className="f">{e.actor_name || 'Crew'}{e.created_at ? ` · ${hhmm(e.created_at)}` : ''}</p>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      ))}
    </div>
  );
};

export default DutyHistory;
