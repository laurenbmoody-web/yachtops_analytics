import React, { useState, useEffect, useCallback, useMemo } from 'react';
import Icon from '../../../components/AppIcon';
import LogoSpinner from '../../../components/LogoSpinner';
import { supabase } from '../../../lib/supabaseClient';
import { isoToUK } from '../../../utils/dateFormat';
import '../duty-sets.css';

// Duties history — a compact, scalable log of completed everyday (rotation)
// duties: collapsible day groups, one tight line per duty (time · duty · who),
// small icons flag where it shifted from the standard (note, photo, step,
// out-of-range), and a row expands to the full timeline. A period filter keeps
// it from becoming one endless list.
const hhmm = (d) => { try { return new Date(d).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }); } catch { return ''; } };

const activityEntry = (e) => {
  const kind = e?.kind;
  let icon = 'Activity';
  if (kind === 'completed') icon = 'CheckCircle2';
  else if (kind === 'step') icon = 'ListChecks';
  else if (kind === 'comment_added' || kind === 'comment_deleted') icon = 'MessageSquare';
  else if (kind === 'field') icon = 'PenLine';
  return { at: e?.created_at, icon, text: e?.summary || kind, who: e?.actor_name };
};

const PERIODS = [
  { value: '7', label: '7 days', days: 7 },
  { value: '30', label: '30 days', days: 30 },
  { value: 'all', label: 'All', days: null },
];

const DutyHistory = ({ tenantId, departmentId, memberFilter = '' }) => {
  const [loading, setLoading] = useState(false);
  const [rows, setRows] = useState([]);
  const [period, setPeriod] = useState('30');
  const [openDays, setOpenDays] = useState({});   // dateKey -> bool (undefined = default)
  const [openRows, setOpenRows] = useState({});   // jobId -> bool

  const load = useCallback(async () => {
    if (!tenantId || !departmentId) return;
    setLoading(true);
    try {
      const { data: jobs, error } = await supabase
        ?.from('team_jobs')
        ?.select('id, title, completed_at, completion_date, due_date, completed_by, assigned_to, photos')
        ?.eq('tenant_id', tenantId)
        ?.eq('department_id', departmentId)
        ?.eq('source', 'rotation')
        ?.eq('status', 'completed')
        ?.order('completed_at', { ascending: false })
        ?.limit(500);
      if (error) throw error;

      const jobIds = (jobs || [])?.map(j => j?.id);
      const userIds = Array.from(new Set((jobs || [])?.flatMap(j => [j?.completed_by, j?.assigned_to])?.filter(Boolean)));

      let nameById = {};
      if (userIds?.length) {
        const { data: profiles } = await supabase
          ?.from('profiles')?.select('id, full_name, first_name, last_name')?.in('id', userIds);
        (profiles || [])?.forEach(p => {
          nameById[p?.id] = p?.full_name || [p?.first_name, p?.last_name]?.filter(Boolean)?.join(' ') || null;
        });
      }

      let actByJob = {}, notesByJob = {}, checksByJob = {};
      if (jobIds?.length) {
        const [{ data: acts }, { data: notes }, { data: checks }] = await Promise.all([
          supabase?.from('job_activity')?.select('job_id, kind, field, summary, actor_name, created_at')?.in('job_id', jobIds),
          supabase?.from('job_notes')?.select('job_id, note, author_name, created_at')?.in('job_id', jobIds),
          supabase?.from('job_checklist_items')
            ?.select('job_id, text, status, item_type, unit, value_numeric, value_text, note, photo_url, out_of_range, done_by_name, done_at')
            ?.in('job_id', jobIds),
        ]);
        (acts || [])?.forEach(a => (actByJob[a.job_id] = actByJob[a.job_id] || []).push(a));
        (notes || [])?.forEach(n => (notesByJob[n.job_id] = notesByJob[n.job_id] || []).push(n));
        (checks || [])?.forEach(c => (checksByJob[c.job_id] = checksByJob[c.job_id] || []).push(c));
      }

      const built = (jobs || [])?.map(j => {
        const acts = actByJob[j.id] || [];
        const notes = notesByJob[j.id] || [];
        const checks = checksByJob[j.id] || [];
        const doneChecks = checks.filter(c => c?.done_at || c?.status === 'done');
        const photos = Array.isArray(j?.photos) ? j.photos : [];

        const timeline = [];
        acts.forEach(a => timeline.push(activityEntry(a)));
        notes.forEach(n => timeline.push({ at: n.created_at, icon: 'MessageSquare', text: `“${n.note}”`, who: n.author_name }));
        doneChecks.forEach(c => {
          const reading = c?.value_text || (c?.value_numeric != null ? `${c.value_numeric}${c.unit ? ' ' + c.unit : ''}` : null);
          const bits = [c?.text];
          if (reading) bits.push(`— ${reading}${c?.out_of_range ? ' (out of range)' : ''}`);
          if (c?.note) bits.push(`· ${c.note}`);
          if (c?.photo_url) bits.push('· photo');
          timeline.push({ at: c?.done_at, icon: 'ListChecks', text: bits.filter(Boolean).join(' '), who: c?.done_by_name, flag: c?.out_of_range });
        });
        const cleanTimeline = timeline
          .filter(e => e?.text && String(e.text).trim())
          .sort((a, b) => new Date(a?.at || 0) - new Date(b?.at || 0));

        const completerName = nameById[j.completed_by];
        const assigneeName = nameById[j.assigned_to];
        const forOther = (j.completed_by && j.assigned_to && j.completed_by !== j.assigned_to) ? (assigneeName || null) : null;

        return {
          id: j.id,
          title: j.title,
          crew: completerName || assigneeName || 'Unknown',
          forOther,
          completedAt: j.completed_at,
          date: j.completion_date || j.due_date || (j.completed_at ? j.completed_at.slice(0, 10) : null),
          timeline: cleanTimeline,
          checkCount: doneChecks.length,
          hasComment: notes.length > 0 || acts.some(a => a.kind === 'comment_added'),
          hasStep: acts.some(a => a.kind === 'step' || a.field === 'steps'),
          hasPhoto: photos.length > 0 || doneChecks.some(c => c?.photo_url),
          outOfRange: doneChecks.some(c => c?.out_of_range),
          hasDetail: cleanTimeline.length > 0,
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

  // Filter by search + period, then group by day (already sorted newest first).
  const groups = useMemo(() => {
    const q = memberFilter?.toLowerCase()?.trim();
    const days = PERIODS.find(p => p.value === period)?.days;
    let cutoff = null;
    if (days) { const d = new Date(); d.setDate(d.getDate() - days); cutoff = d.toISOString().slice(0, 10); }

    const out = [];
    const seen = {};
    rows.forEach(r => {
      if (q && !(r?.crew?.toLowerCase()?.includes(q) || r?.title?.toLowerCase()?.includes(q))) return;
      if (cutoff && r?.date && r.date < cutoff) return;
      const key = r?.date || '—';
      if (!seen[key]) { seen[key] = { date: key, items: [] }; out.push(seen[key]); }
      seen[key].items.push(r);
    });
    return out;
  }, [rows, memberFilter, period]);

  const total = useMemo(() => groups.reduce((n, g) => n + g.items.length, 0), [groups]);

  const dayOpen = (g, i) => (openDays[g.date] !== undefined ? openDays[g.date] : i === 0); // newest day open by default

  const dateLabel = (d) => {
    if (!d || d === '—') return 'Undated';
    try { return new Date(d + 'T00:00:00').toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }); }
    catch { return isoToUK(d); }
  };

  if (loading) {
    return (
      <div className="dsr-empty">
        <LogoSpinner size={32} className="mx-auto mb-4" />
        <p className="dsr-empty-s">Loading history…</p>
      </div>
    );
  }

  return (
    <div className="dh">
      {/* Period filter + count */}
      <div className="dh-bar">
        <div className="dh-seg">
          {PERIODS.map(p => (
            <button key={p.value} className={`dh-seg-btn${period === p.value ? ' on' : ''}`} onClick={() => setPeriod(p.value)}>
              {p.label}
            </button>
          ))}
        </div>
        <span className="dh-total">{total} completed</span>
      </div>

      {total === 0 ? (
        <div className="dsr-empty">
          <div className="dsr-empty-ico"><Icon name="History" size={22} /></div>
          <h3 className="dsr-empty-t">Nothing here yet</h3>
          <p className="dsr-empty-s">
            {memberFilter?.trim() ? 'No history matches your search.' : 'No duties were completed in this period.'}
          </p>
        </div>
      ) : (
        groups.map((g, gi) => {
          const open = dayOpen(g, gi);
          return (
            <div key={g.date} className="dh-day">
              <button className="dh-dayhead2" onClick={() => setOpenDays(prev => ({ ...prev, [g.date]: !(open) }))}>
                <Icon name={open ? 'ChevronDown' : 'ChevronRight'} size={15} className="dh-daychev" />
                <span className="d">{dateLabel(g.date)}</span>
                <span className="n">{g.items.length}</span>
              </button>

              {open && (
                <div className="dh-items">
                  {g.items.map(r => {
                    const ro = !!openRows[r.id];
                    return (
                      <div key={r.id} className="dh-item">
                        <button
                          className="dh-line"
                          onClick={() => r.hasDetail && setOpenRows(prev => ({ ...prev, [r.id]: !prev[r.id] }))}
                          style={{ cursor: r.hasDetail ? 'pointer' : 'default' }}
                        >
                          <span className="dh-dot"><Icon name="Check" size={11} /></span>
                          <span className="dh-time">{hhmm(r.completedAt)}</span>
                          <span className="dh-name">{r.title}</span>
                          <span className="dh-crew">
                            {r.crew}{r.forOther && <span className="dh-for"> · for {r.forOther}</span>}
                          </span>
                          <span className="dh-flags">
                            {r.checkCount > 0 && <span className="dh-f step" title="Checklist items done"><Icon name="ListChecks" size={12} /></span>}
                            {r.hasStep && <span className="dh-f step" title="Step changed"><Icon name="ListChecks" size={12} /></span>}
                            {r.hasComment && <span className="dh-f comment" title="Comment / note"><Icon name="MessageSquare" size={12} /></span>}
                            {r.hasPhoto && <span className="dh-f photo" title="Photo added"><Icon name="Image" size={12} /></span>}
                            {r.outOfRange && <span className="dh-f warn" title="Reading out of range"><Icon name="AlertTriangle" size={12} /></span>}
                            {r.hasDetail && <Icon name={ro ? 'ChevronUp' : 'ChevronDown'} size={13} className="dh-rowchev" />}
                          </span>
                        </button>

                        {ro && r.hasDetail && (
                          <div className="dh-timeline">
                            {r.timeline.map((t, i) => (
                              <div key={i} className={`dh-tl${t.flag ? ' warn' : ''}`}>
                                <Icon name={t.icon} size={12} />
                                <span className="tl-t">{t.text}</span>
                                <span className="tl-f">{t.who || 'Crew'}{t.at ? ` · ${hhmm(t.at)}` : ''}</span>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          );
        })
      )}
    </div>
  );
};

export default DutyHistory;
