import React, { useState, useEffect, useCallback, useMemo } from 'react';
import Icon from '../../../components/AppIcon';
import LogoSpinner from '../../../components/LogoSpinner';
import { supabase } from '../../../lib/supabaseClient';
import '../../team-jobs-management/job-modals.css';
import '../duty-sets.css';

// Duties history — a month calendar of completed everyday (rotation) duties,
// mirroring the Jobs board's history archive for continuity: pick a day to see
// what was done, who did it, and (expand a duty) the full timeline — steps,
// checklist readings, comments, photos, with helping-hands and out-of-range
// flagged.
const hhmm = (d) => { try { return new Date(d).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }); } catch { return ''; } };
const pad2 = (n) => String(n).padStart(2, '0');
const keyOf = (y, m, d) => `${y}-${pad2(m + 1)}-${pad2(d)}`;

const activityEntry = (e) => {
  const kind = e?.kind;
  let icon = 'Activity';
  if (kind === 'completed') icon = 'CheckCircle2';
  else if (kind === 'step') icon = 'ListChecks';
  else if (kind === 'comment_added' || kind === 'comment_deleted') icon = 'MessageSquare';
  else if (kind === 'field') icon = 'PenLine';
  return { at: e?.created_at, icon, text: e?.summary || kind, who: e?.actor_name };
};

const DutyHistory = ({ tenantId, departmentId, memberFilter = '' }) => {
  const [loading, setLoading] = useState(false);
  const [rows, setRows] = useState([]);
  const [month, setMonth] = useState(() => { const d = new Date(); return { y: d.getFullYear(), m: d.getMonth() }; });
  const [selectedKey, setSelectedKey] = useState(null);
  const [openRows, setOpenRows] = useState({});
  const [monthInit, setMonthInit] = useState(false);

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
        ?.limit(1000);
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

  // Search-filtered rows, grouped by day.
  const byDate = useMemo(() => {
    const q = memberFilter?.toLowerCase()?.trim();
    const map = {};
    rows.forEach(r => {
      if (q && !(r?.crew?.toLowerCase()?.includes(q) || r?.title?.toLowerCase()?.includes(q))) return;
      if (!r?.date) return;
      (map[r.date] = map[r.date] || []).push(r);
    });
    return map;
  }, [rows, memberFilter]);

  // Open on the month of the most recent completed duty, and pre-select its day.
  useEffect(() => {
    if (monthInit || !rows.length) return;
    const latest = rows.map(r => r?.date).filter(Boolean).sort().pop();
    if (latest) {
      const [y, m, d] = latest.split('-').map(Number);
      setMonth({ y, m: m - 1 });
      setSelectedKey(keyOf(y, m - 1, d));
    }
    setMonthInit(true);
  }, [rows, monthInit]);

  const monthLabel = new Date(month.y, month.m, 1).toLocaleDateString('en-GB', { month: 'long', year: 'numeric' });
  const firstDow = new Date(month.y, month.m, 1).getDay(); // 0 = Sun
  const daysInMonth = new Date(month.y, month.m + 1, 0).getDate();
  const monthTotal = useMemo(() => {
    let n = 0;
    for (let d = 1; d <= daysInMonth; d++) n += (byDate[keyOf(month.y, month.m, d)] || []).length;
    return n;
  }, [byDate, month, daysInMonth]);

  const step = (delta) => {
    const d = new Date(month.y, month.m + delta, 1);
    setMonth({ y: d.getFullYear(), m: d.getMonth() });
  };

  const selDuties = (selectedKey && byDate[selectedKey]) || [];
  const selLabel = selectedKey
    ? (() => { const [y, m, d] = selectedKey.split('-').map(Number); return new Date(y, m - 1, d).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }); })()
    : null;

  if (loading) {
    return (
      <div className="dsr-empty">
        <LogoSpinner size={32} className="mx-auto mb-4" />
        <p className="dsr-empty-s">Loading history…</p>
      </div>
    );
  }

  return (
    <div className="dhc">
      {/* Month calendar — mirrors the Jobs board history archive */}
      <div className="dhc-cal">
        <div className="jm-cal-head">
          <button onClick={() => step(-1)} className="jm-cal-nav" title="Previous month"><Icon name="ChevronLeft" size={16} /></button>
          <h3 className="jm-cal-month">
            {monthLabel}
            {monthTotal > 0 && <span className="jm-cal-count"> · {monthTotal} completed</span>}
          </h3>
          <button onClick={() => step(1)} className="jm-cal-nav" title="Next month"><Icon name="ChevronRight" size={16} /></button>
        </div>

        <div className="jm-cal-grid" style={{ marginBottom: 4 }}>
          {['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map(d => <div key={d} className="jm-cal-dow">{d}</div>)}
        </div>
        <div className="jm-cal-grid">
          {Array.from({ length: firstDow }).map((_, i) => <div key={`p${i}`} className="jm-cal-day blank" />)}
          {Array.from({ length: daysInMonth }).map((_, i) => {
            const day = i + 1;
            const k = keyOf(month.y, month.m, day);
            const count = (byDate[k] || []).length;
            const isSel = selectedKey === k;
            const today = k === keyOf(new Date().getFullYear(), new Date().getMonth(), new Date().getDate());
            return (
              <button
                key={k}
                onClick={() => { setSelectedKey(k); setOpenRows({}); }}
                className={`jm-cal-day${isSel ? ' on' : ''}${today && !isSel ? ' today' : ''}`}
                title={count ? `${count} completed` : 'No completed duties'}
              >
                {day}
                {count > 0 && <span className="pip">{count > 1 ? count : ''}</span>}
              </button>
            );
          })}
        </div>
      </div>

      {/* Selected day's duties */}
      <div className="dhc-day">
        {!selectedKey ? (
          <div className="dhc-hint"><Icon name="CalendarDays" size={18} /><p>Pick a day to see the duties completed.</p></div>
        ) : selDuties.length === 0 ? (
          <div className="dhc-hint"><Icon name="CalendarCheck" size={18} /><p>No duties completed on {selLabel}.</p></div>
        ) : (
          <>
            <p className="dhc-dayhead">{selLabel}<span className="n">{selDuties.length}</span></p>
            <div className="dh-items">
              {selDuties.map(r => {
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
                      <span className="dh-crew">{r.crew}{r.forOther && <span className="dh-for"> · for {r.forOther}</span>}</span>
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
          </>
        )}
      </div>
    </div>
  );
};

export default DutyHistory;
