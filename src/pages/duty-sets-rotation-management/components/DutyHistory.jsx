import React, { useState, useEffect, useCallback } from 'react';
import Icon from '../../../components/AppIcon';
import LogoSpinner from '../../../components/LogoSpinner';
import { supabase } from '../../../lib/supabaseClient';
import { isoToUK } from '../../../utils/dateFormat';
import '../duty-sets.css';

// Duties history — a log of completed everyday (rotation) duties for the
// department: who did what and when, with the full timeline of what happened on
// each duty (steps ticked/added, checklist items done with their readings and
// photos, comments and notes) so a chief can see where a duty shifted from the
// standard.
const hhmm = (d) => { try { return new Date(d).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }); } catch { return ''; } };

// Map a job_activity row to a timeline entry.
const activityEntry = (e) => {
  const kind = e?.kind;
  let icon = 'Activity';
  if (kind === 'completed') icon = 'CheckCircle2';
  else if (kind === 'step') icon = 'ListChecks';
  else if (kind === 'comment_added') icon = 'MessageSquare';
  else if (kind === 'comment_deleted') icon = 'MessageSquare';
  else if (kind === 'field') icon = 'PenLine';
  return { at: e?.created_at, icon, text: e?.summary || kind, who: e?.actor_name };
};

const DutyHistory = ({ tenantId, departmentId, memberFilter = '' }) => {
  const [loading, setLoading] = useState(false);
  const [rows, setRows] = useState([]);
  const [expanded, setExpanded] = useState({});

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
        ?.limit(300);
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

      // Everything that happened on each duty, from the sources the Jobs board
      // writes: the activity log, free-text notes/comments, and the per-task
      // checklist (with readings, notes and photos).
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

        // Build one chronological timeline from all three sources.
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
        // Drop any entry that has no readable text (e.g. a checklist item with
        // no label), which would otherwise render as an empty gap.
        const cleanTimeline = timeline.filter(e => e?.text && String(e.text).trim());
        cleanTimeline.sort((a, b) => new Date(a?.at || 0) - new Date(b?.at || 0));

        const hasComment = notes.length > 0 || acts.some(a => a.kind === 'comment_added');
        const hasStep = acts.some(a => a.kind === 'step' || a.field === 'steps');
        const hasPhoto = photos.length > 0 || doneChecks.some(c => c?.photo_url);
        const outOfRange = doneChecks.some(c => c?.out_of_range);

        // Helping hands: show when the person who ticked it off isn't the one it
        // was assigned to (e.g. "Lauren · for Natalija").
        const completerName = nameById[j.completed_by];
        const assigneeName = nameById[j.assigned_to];
        const forOther = (j.completed_by && j.assigned_to && j.completed_by !== j.assigned_to)
          ? (assigneeName || null) : null;

        return {
          id: j.id,
          title: j.title,
          crew: completerName || assigneeName || 'Unknown',
          forOther,
          completedAt: j.completed_at,
          date: j.completion_date || j.due_date || (j.completed_at ? j.completed_at.slice(0, 10) : null),
          timeline: cleanTimeline,
          checkCount: doneChecks.length,
          hasComment, hasStep, hasPhoto, outOfRange,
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

  const q = memberFilter?.toLowerCase()?.trim();
  const filtered = q
    ? rows.filter(r => r?.crew?.toLowerCase()?.includes(q) || r?.title?.toLowerCase()?.includes(q))
    : rows;

  const groups = [];
  const seen = {};
  filtered.forEach(r => {
    const key = r?.date || '—';
    if (!seen[key]) { seen[key] = { date: key, items: [] }; groups.push(seen[key]); }
    seen[key].items.push(r);
  });

  const dateLabel = (d) => {
    if (!d || d === '—') return 'Undated';
    try { return new Date(d + 'T00:00:00').toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }); }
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
              <div key={r.id} className={`dh-row${r.hasDetail ? ' has-dev' : ''}`}>
                <button
                  className="dh-main"
                  onClick={() => r.hasDetail && setExpanded(prev => ({ ...prev, [r.id]: !prev[r.id] }))}
                  style={{ cursor: r.hasDetail ? 'pointer' : 'default' }}
                >
                  <span className="dh-check"><Icon name="Check" size={13} /></span>
                  <span className="dh-body">
                    <span className="dh-title">{r.title}</span>
                    <span className="dh-sub">
                      {r.crew}
                      {r.forOther && <span className="dh-for"> · for {r.forOther}</span>}
                      {r.completedAt ? ` · ${hhmm(r.completedAt)}` : ''}
                    </span>
                  </span>
                  <span className="dh-badges">
                    {r.checkCount > 0 && <span className="dh-badge step" title="Checklist items done"><Icon name="ListChecks" size={12} />{r.checkCount}</span>}
                    {r.hasStep && <span className="dh-badge step" title="Step changed"><Icon name="ListChecks" size={12} /></span>}
                    {r.hasComment && <span className="dh-badge comment" title="Comment / note"><Icon name="MessageSquare" size={12} /></span>}
                    {r.hasPhoto && <span className="dh-badge photo" title="Photo added"><Icon name="Image" size={12} /></span>}
                    {r.outOfRange && <span className="dh-badge warn" title="A reading was out of range"><Icon name="AlertTriangle" size={12} /></span>}
                    {r.hasDetail && <Icon name={open ? 'ChevronUp' : 'ChevronDown'} size={14} className="dh-caret" />}
                  </span>
                </button>

                {open && r.hasDetail && (
                  <div className="dh-detail">
                    {r.timeline.map((t, i) => (
                      <div key={i} className={`dh-dev${t.flag ? ' warn' : ''}`}>
                        <Icon name={t.icon} size={13} />
                        <div>
                          <p className="t">{t.text}</p>
                          <p className="f">{t.who || 'Crew'}{t.at ? ` · ${hhmm(t.at)}` : ''}</p>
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
