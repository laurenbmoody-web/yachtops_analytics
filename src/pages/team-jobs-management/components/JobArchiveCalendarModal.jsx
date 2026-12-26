import React, { useState, useEffect, useMemo } from 'react';
import { createPortal } from 'react-dom';
import Icon from '../../../components/AppIcon';
import ModalShell from '../../../components/ui/ModalShell';
import { supabase } from '../../../lib/supabaseClient';
import { format, startOfMonth, endOfMonth, eachDayOfInterval, isToday, parseISO } from 'date-fns';
import { normalizeTier } from '../utils/tierPermissions';
import { recurrenceLabel, isRepeating } from '../utils/recurrence';
import { loadJobActivity } from '../utils/jobActivity';
import { loadJobSteps } from '../utils/jobSteps';
import { signJobPhotos } from '../utils/jobPhotos';
import '../job-modals.css';
import '../team-jobs.css';

// Helper: detect if a string looks like a UUID
const isUUID = (str) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i?.test(str);

// Priority → the shared jm-tag tone used across the Jobs modals
const priorityTagClass = (priority) => {
  switch (priority) {
    case 'high': return 'danger';
    case 'medium': return 'warn';
    case 'low': return 'success';
    default: return '';
  }
};

// Build a yyyy-MM-dd string in LOCAL time (date-fns format on a Date is local)
const localDateStr = (date) => format(date, 'yyyy-MM-dd');

// dd/mm/yyyy for a date or date-time string, blank on anything unparseable
const fmtDate = (v) => {
  if (!v) return '';
  try { return format(parseISO(v), 'dd/MM/yyyy'); } catch { return ''; }
};

const JobHistoryDetailPanel = ({ job, activeTenantId, onBack }) => {
  const [activity, setActivity] = useState([]);
  const [loadingActivity, setLoadingActivity] = useState(true);
  const [activityOpen, setActivityOpen] = useState(false);
  const [steps, setSteps] = useState([]);
  const [signedPhotos, setSignedPhotos] = useState(new Map());
  const [lightboxIndex, setLightboxIndex] = useState(null);

  const photos = Array.isArray(job?.photos) ? job?.photos : [];
  const labels = Array.isArray(job?.labels) ? job?.labels : [];
  const assigneeNames = Array.isArray(job?.assigneeNames) ? job?.assigneeNames : [];
  const repeatLabel = isRepeating(job?.recurrence) ? recurrenceLabel(job?.recurrence) : null;
  const dueStr = fmtDate(job?.dueDate);

  // The real per-job history now lives in job_activity (append-only). Pull it
  // for this job so the detail view shows what was actually recorded, falling
  // back to the legacy metadata audit array for older jobs.
  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      setLoadingActivity(true);
      const jobId = job?.jobId;
      if (!jobId || !activeTenantId) {
        if (!cancelled) { setActivity([]); setLoadingActivity(false); }
        return;
      }
      // loadJobActivity resolves actor names from profiles, so rows written
      // without a stored name still read as the person rather than "Someone".
      let data = [];
      try {
        data = await loadJobActivity({ job: { supabase_id: jobId, id: jobId }, tenantId: activeTenantId });
      } catch { data = []; }
      if (!cancelled) {
        setActivity(Array.isArray(data) ? data : []);
        setLoadingActivity(false);
      }
    };
    load();
    return () => { cancelled = true; };
  }, [job?.jobId, activeTenantId]);

  // The steps the job was broken into — read-only here, with their tick state.
  useEffect(() => {
    let cancelled = false;
    if (!job?.jobId || !activeTenantId) { setSteps([]); return undefined; }
    loadJobSteps({ job: { supabase_id: job?.jobId, id: job?.jobId }, tenantId: activeTenantId })
      .then(s => { if (!cancelled) setSteps(Array.isArray(s) ? s : []); })
      .catch(() => { if (!cancelled) setSteps([]); });
    return () => { cancelled = true; };
  }, [job?.jobId, activeTenantId]);

  // Sign photo paths for display
  useEffect(() => {
    let cancelled = false;
    setLightboxIndex(null);
    if (!photos.length) { setSignedPhotos(new Map()); return; }
    signJobPhotos(photos).then(map => { if (!cancelled) setSignedPhotos(map); });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [job?.jobId]);

  // Keyboard nav for the lightbox
  useEffect(() => {
    if (lightboxIndex === null) return;
    const onKey = (e) => {
      if (e.key === 'Escape') setLightboxIndex(null);
      else if (e.key === 'ArrowRight') setLightboxIndex(i => (i + 1) % photos.length);
      else if (e.key === 'ArrowLeft') setLightboxIndex(i => (i - 1 + photos.length) % photos.length);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [lightboxIndex, photos.length]);

  // Legacy fallback: metadata audit entries (pre-job_activity jobs)
  const metadata = Array.isArray(job?.metadata) ? job?.metadata : [];
  const legacyItems = metadata?.filter(m => m?.timestamp && m?.field !== 'checklist');
  const hasActivity = activity?.length > 0;

  const photoUrl = (p) => signedPhotos.get(p) || (typeof p === 'string' && p.startsWith('http') ? p : '');

  return (
    <div className="ar-detail">
      <div className="ar-detail-back">
        <button onClick={onBack} className="ar-backbtn">
          <Icon name="ChevronLeft" size={14} />
          Back to the day
        </button>
      </div>
      <div className="ar-detail-body">
        <div className="jm-section">
          {job?.priority && (
            <span className={`jm-tag ${priorityTagClass(job?.priority)}`} style={{ marginBottom: 8 }}>
              {job?.priority} priority
            </span>
          )}
          <h3 className="ar-detail-title">{job?.title || 'Untitled'}</h3>
          {job?.description
            ? <p className="ar-detail-desc">{job?.description}</p>
            : <p className="ar-detail-desc muted">No description.</p>}
        </div>

        {/* Same order as the editor: Steps, Due, Assigned, Repeat, Photos,
            Labels — then where it lived, then when it was done. */}
        {steps.length > 0 && (
          <div className="jm-section">
            <p className="jm-label">Steps · {steps.filter(s => s?.done).length} of {steps.length} done</p>
            <div className="ar-steps">
              {steps.map(s => (
                <div key={s?.id} className={`ar-step${s?.done ? ' done' : ''}`}>
                  <span className="ar-stepcheck">{s?.done && <Icon name="Check" size={10} />}</span>
                  <span className="ar-steptext">{s?.text}</span>
                </div>
              ))}
            </div>
          </div>
        )}

        {(dueStr || assigneeNames.length > 0 || repeatLabel) && (
          <div className="jm-section ar-facts">
            {dueStr && <span><Icon name="Calendar" size={13} />Due {dueStr}</span>}
            {assigneeNames.length > 0 && (
              <span><Icon name="Users" size={13} />{assigneeNames.join(', ')}</span>
            )}
            {repeatLabel && <span><Icon name="RefreshCw" size={13} />{repeatLabel}</span>}
          </div>
        )}

        {photos.length > 0 && (
          <div className="jm-section">
            <p className="jm-label">Photos</p>
            <div className="ar-photos">
              {photos.map((p, i) => (
                <button key={i} className="ar-photo" onClick={() => setLightboxIndex(i)} title="View photo">
                  {photoUrl(p)
                    ? <img src={photoUrl(p)} alt={`Job photo ${i + 1}`} loading="lazy" />
                    : <span className="ar-photo-ph"><Icon name="Image" size={16} /></span>}
                </button>
              ))}
            </div>
          </div>
        )}

        {labels.length > 0 && (
          <div className="jm-section">
            <p className="jm-label">Labels</p>
            <div className="ar-labels">
              {labels.map((l, i) => <span key={i} className="ar-label">{l}</span>)}
            </div>
          </div>
        )}

        {(job?.board_name || (job?.department && !isUUID(job?.department))) && (
          <div className="jm-section ar-facts">
            {job?.board_name && (
              <span><Icon name="LayoutDashboard" size={13} />{job?.board_name}</span>
            )}
            {job?.department && !isUUID(job?.department) && (
              <span><Icon name="Building2" size={13} />{job?.department}</span>
            )}
          </div>
        )}

        <div className="jm-section">
          <div className="ar-done">
            <span className="t"><Icon name="Check" size={13} />Completed</span>
            {job?.completed_at && (
              <span className="w">{format(parseISO(job?.completed_at), 'EEE dd/MM/yyyy, HH:mm')}</span>
            )}
          </div>
          {job?.completedByName && (
            <p className="ar-doneby">by {job?.completedByName}</p>
          )}
        </div>

        <div className="jm-section">
          <button
            type="button"
            className={`ar-acttoggle${activityOpen ? ' open' : ''}`}
            onClick={() => setActivityOpen(o => !o)}
            aria-expanded={activityOpen}
          >
            <span className="jm-label" style={{ margin: 0 }}>Activity</span>
            {!loadingActivity && (activity?.length > 0 || legacyItems?.length > 0) && (
              <span className="ar-actcount">{activity?.length || legacyItems?.length}</span>
            )}
            <Icon name="ChevronDown" size={14} className="ar-actchev" />
          </button>
          {activityOpen && (loadingActivity ? (
            <div className="jm-loading" style={{ padding: '20px 0' }}>
              <div className="jm-spin" />
            </div>
          ) : hasActivity ? (
            <div className="ar-history">
              {activity?.map((entry) => (
                <div key={entry?.id} className="ar-hist">
                  <div className="ar-hist-top">
                    <span className="who">{entry?.actorName || 'Crew member'}</span>
                    {entry?.timestamp && (
                      <span className="when">{format(parseISO(entry?.timestamp), 'dd/MM HH:mm')}</span>
                    )}
                  </div>
                  {entry?.summary && <p className="what">{entry?.summary}</p>}
                </div>
              ))}
            </div>
          ) : legacyItems?.length > 0 ? (
            <div className="ar-history">
              {legacyItems?.map((entry, i) => (
                <div key={i} className="ar-hist">
                  <div className="ar-hist-top">
                    <span className="who">{entry?.user_name || 'Unknown'}</span>
                    {entry?.timestamp && (
                      <span className="when">{format(parseISO(entry?.timestamp), 'dd/MM HH:mm')}</span>
                    )}
                  </div>
                  {entry?.field && (
                    <p className="what">
                      Changed <strong>{entry?.field}</strong>
                      {entry?.old_value && <> from “{entry?.old_value}”</>}
                      {entry?.new_value && <> to “{entry?.new_value}”</>}
                    </p>
                  )}
                </div>
              ))}
            </div>
          ) : (
            <div className="jm-empty" style={{ padding: '22px 16px' }}>
              <div className="jm-empty-ico"><Icon name="FileText" size={18} /></div>
              <p className="jm-empty-s">No activity recorded for this job.</p>
            </div>
          ))}
        </div>
      </div>

      {lightboxIndex !== null && photos[lightboxIndex] && createPortal(
        <div className="ar-lightbox" onClick={() => setLightboxIndex(null)}>
          <button className="ar-lb-x" onClick={() => setLightboxIndex(null)} title="Close">
            <Icon name="X" size={20} />
          </button>
          {photos.length > 1 && (
            <button
              className="ar-lb-nav left"
              onClick={(e) => { e.stopPropagation(); setLightboxIndex(i => (i - 1 + photos.length) % photos.length); }}
              title="Previous"
            >
              <Icon name="ChevronLeft" size={24} />
            </button>
          )}
          <img
            src={photoUrl(photos[lightboxIndex])}
            alt={`Job photo ${lightboxIndex + 1}`}
            onClick={(e) => e.stopPropagation()}
          />
          {photos.length > 1 && (
            <button
              className="ar-lb-nav right"
              onClick={(e) => { e.stopPropagation(); setLightboxIndex(i => (i + 1) % photos.length); }}
              title="Next"
            >
              <Icon name="ChevronRight" size={24} />
            </button>
          )}
          {photos.length > 1 && (
            <span className="ar-lb-count">{lightboxIndex + 1} / {photos.length}</span>
          )}
        </div>,
        document.body
      )}
    </div>
  );
};

const JobArchiveCalendarModal = ({ onClose, activeTenantId, effectiveTier, userDepartmentId, currentUserId, departments, boards }) => {
  const [currentMonth, setCurrentMonth] = useState(new Date());
  const [historyByDate, setHistoryByDate] = useState({});
  const [selectedDate, setSelectedDate] = useState(null);
  const [selectedJobs, setSelectedJobs] = useState([]);
  const [selectedJob, setSelectedJob] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  const tier = normalizeTier(effectiveTier);

  const deptNameById = useMemo(() => {
    const m = {};
    (departments || [])?.forEach(d => { if (d?.id) m[d.id] = d?.name; });
    return m;
  }, [departments]);

  const boardNameById = useMemo(() => {
    const m = {};
    (boards || [])?.forEach(b => { if (b?.id) m[b.id] = b?.name; });
    return m;
  }, [boards]);

  useEffect(() => {
    if (activeTenantId) fetchHistory();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTenantId, currentMonth, tier, userDepartmentId, currentUserId]);

  const fetchHistory = async () => {
    setLoading(true);
    setError(null);
    try {
      const start = localDateStr(startOfMonth(currentMonth));
      const end = localDateStr(endOfMonth(currentMonth));

      // Apply the same tier scope to BOTH sources. Only COMMAND spans every
      // department; everyone else — CHIEF, HOD and CREW alike — sees their own
      // department's completed jobs, so crew get the team's "who did what, when"
      // history (they already work each other's jobs on the board), just
      // read-only and without the ability to switch department or manage duties.
      const applyScope = (q) => {
        if (tier === 'COMMAND') return q; // all departments
        return userDepartmentId ? q?.eq('department_id', userDepartmentId) : q;
      };

      // Source 1: archived completions (job_history)
      const histQuery = applyScope(
        supabase
          ?.from('job_history')
          ?.select('*')
          ?.eq('tenant_id', activeTenantId)
          ?.gte('completion_date', start)
          ?.lte('completion_date', end)
      );

      // Source 2: live completions still on team_jobs (today's, plus any that
      // never got swept into job_history — e.g. duty / rotation / personal jobs
      // that were never pinned to a board). Reading both means the calendar
      // shows EVERY completed job by day, not just the archived minority.
      const liveQuery = applyScope(
        supabase
          ?.from('team_jobs')
          ?.select('*')
          ?.eq('tenant_id', activeTenantId)
          ?.eq('status', 'completed')
          ?.gte('completion_date', start)
          ?.lte('completion_date', end)
      );

      const [{ data: histData, error: histErr }, { data: liveData, error: liveErr }] =
        await Promise.all([histQuery, liveQuery]);

      if (histErr) throw new Error(histErr.message);
      if (liveErr) throw new Error(liveErr.message);

      const resolveDept = (row) => {
        const name = deptNameById?.[row?.department_id];
        if (name) return name;
        // job_history stores department as department_id::text (a UUID) — hide it
        if (row?.department && !isUUID(row?.department)) return row?.department;
        return null;
      };

      const assigneesOf = (row) => {
        if (Array.isArray(row?.assignees) && row?.assignees?.length) return row.assignees;
        return row?.assigned_to ? [row.assigned_to] : [];
      };

      const normHistory = (histData || [])?.map(r => ({
        id: `h_${r?.id}`,
        jobId: r?.original_job_id || r?.id,
        title: r?.title,
        description: r?.description,
        priority: r?.priority,
        department: resolveDept(r),
        board_name: r?.board_name || boardNameById?.[r?.board_id] || null,
        dueDate: r?.due_date || null,
        recurrence: r?.recurrence || null,
        assignees: assigneesOf(r),
        labels: Array.isArray(r?.labels) ? r?.labels : [],
        photos: Array.isArray(r?.photos) ? r?.photos : [],
        completed_at: r?.completed_at,
        completed_by: r?.completed_by || null,
        completion_date: r?.completion_date,
        created_by: r?.created_by,
        metadata: r?.metadata,
      }));

      const normLive = (liveData || [])?.map(r => ({
        id: `t_${r?.id}`,
        jobId: r?.id,
        title: r?.title,
        description: r?.description,
        priority: r?.priority,
        department: resolveDept(r),
        board_name: boardNameById?.[r?.board_id] || null,
        dueDate: r?.due_date || null,
        recurrence: r?.recurrence || null,
        assignees: assigneesOf(r),
        labels: Array.isArray(r?.labels) ? r?.labels : [],
        photos: Array.isArray(r?.photos) ? r?.photos : [],
        completed_at: r?.completed_at,
        completed_by: r?.completed_by || null,
        completion_date: r?.completion_date,
        created_by: r?.created_by,
        metadata: r?.metadata,
      }));

      // Dedup: a job archived into job_history is deleted from team_jobs, so
      // overlap should not happen — but guard against it, archived record wins.
      const histJobIds = new Set(normHistory?.map(j => j?.jobId));
      const merged = [
        ...normHistory,
        ...normLive?.filter(j => !histJobIds?.has(j?.jobId)),
      ];

      // Resolve people's names for assignees + "completed by" in one query.
      const ids = new Set();
      merged?.forEach(j => {
        (j?.assignees || [])?.forEach(id => id && ids.add(id));
        if (j?.completed_by) ids.add(j.completed_by);
      });
      let nameById = {};
      if (ids.size) {
        const { data: profiles } = await supabase
          ?.from('profiles')
          ?.select('id, full_name, first_name, last_name')
          ?.in('id', [...ids]);
        (profiles || [])?.forEach(p => {
          nameById[p?.id] = p?.full_name
            || [p?.first_name, p?.last_name]?.filter(Boolean)?.join(' ')
            || null;
        });
      }
      merged?.forEach(j => {
        j.assigneeNames = (j?.assignees || [])?.map(id => nameById[id])?.filter(Boolean);
        j.completedByName = j?.completed_by ? (nameById[j.completed_by] || null) : null;
      });

      // Group by completion_date, newest completion first within each day
      const grouped = {};
      merged?.forEach(job => {
        const dateKey = job?.completion_date;
        if (!dateKey) return;
        if (!grouped[dateKey]) grouped[dateKey] = [];
        grouped[dateKey].push(job);
      });
      Object.keys(grouped)?.forEach(k => {
        grouped[k]?.sort((a, b) => String(b?.completed_at || '').localeCompare(String(a?.completed_at || '')));
      });
      setHistoryByDate(grouped);
    } catch (err) {
      setError(err?.message || 'Failed to load history');
    } finally {
      setLoading(false);
    }
  };

  const handleDayClick = (date) => {
    const dateKey = localDateStr(date);
    const jobs = historyByDate?.[dateKey] || [];
    setSelectedDate(date);
    setSelectedJobs(jobs);
    setSelectedJob(null); // reset detail view
  };

  const prevMonth = () => setCurrentMonth(prev => new Date(prev.getFullYear(), prev.getMonth() - 1, 1));
  const nextMonth = () => setCurrentMonth(prev => new Date(prev.getFullYear(), prev.getMonth() + 1, 1));

  const daysInMonth = eachDayOfInterval({
    start: startOfMonth(currentMonth),
    end: endOfMonth(currentMonth),
  });

  // Pad start of month
  const startPad = startOfMonth(currentMonth)?.getDay();
  const paddingDays = Array(startPad)?.fill(null);

  // Running total of completions shown this month
  const monthTotal = useMemo(
    () => Object.values(historyByDate)?.reduce((n, arr) => n + (arr?.length || 0), 0),
    [historyByDate]
  );

  // Subtitle describing what the user can see
  const scopeLabel = tier === 'COMMAND' ? 'All departments'
    : (tier === 'CHIEF' || tier === 'HOD')
    ? 'Your department only' : 'Your assigned jobs only';

  return (
    <ModalShell onClose={onClose} panelClassName="jm-panel ar-panel">
      <div className="jm-head">
        <div>
          <p className="jm-eyebrow">Jobs</p>
          <h2 className="jm-title">Job history</h2>
          <p className="jm-sub">Completed jobs by day · {scopeLabel}</p>
        </div>
        <button onClick={onClose} className="jm-x" title="Close">
          <Icon name="X" size={18} />
        </button>
      </div>

      <div className="ar-body">
        {/* Calendar */}
        <div className="ar-cal">
          <div className="jm-cal-head">
            <button onClick={prevMonth} className="jm-cal-nav" title="Previous month">
              <Icon name="ChevronLeft" size={16} />
            </button>
            <h3 className="jm-cal-month">
              {format(currentMonth, 'MMMM yyyy')}
              {!loading && monthTotal > 0 && (
                <span className="jm-cal-count"> · {monthTotal} completed</span>
              )}
            </h3>
            <button onClick={nextMonth} className="jm-cal-nav" title="Next month">
              <Icon name="ChevronRight" size={16} />
            </button>
          </div>

          <div className="jm-cal-grid" style={{ marginBottom: 4 }}>
            {['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']?.map(d => (
              <div key={d} className="jm-cal-dow">{d}</div>
            ))}
          </div>

          {loading ? (
            <div className="jm-loading">
              <div className="jm-spin" />
              <p>Loading history…</p>
            </div>
          ) : error ? (
            <div className="jm-notice danger" style={{ marginTop: 12 }}>
              <Icon name="AlertTriangle" size={15} />
              <span>{error}</span>
            </div>
          ) : (
            <div className="jm-cal-grid">
              {paddingDays?.map((_, i) => (
                <div key={`pad-${i}`} className="jm-cal-day blank" />
              ))}
              {daysInMonth?.map(day => {
                const dateKey = localDateStr(day);
                const jobs = historyByDate?.[dateKey] || [];
                const hasJobs = jobs?.length > 0;
                const isSelected = selectedDate && localDateStr(selectedDate) === dateKey;
                const today = isToday(day);
                return (
                  <button
                    key={dateKey}
                    onClick={() => handleDayClick(day)}
                    className={`jm-cal-day${isSelected ? ' on' : ''}${today && !isSelected ? ' today' : ''}`}
                    title={hasJobs ? `${jobs?.length} completed` : 'No completed jobs'}
                  >
                    {format(day, 'd')}
                    {hasJobs && (
                      <span className="pip">{jobs?.length > 1 ? jobs?.length : ''}</span>
                    )}
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Day detail */}
        <div className="ar-side">
          {selectedJob ? (
            <JobHistoryDetailPanel job={selectedJob} activeTenantId={activeTenantId} onBack={() => setSelectedJob(null)} />
          ) : selectedDate ? (
            <>
              <div className="ar-side-head">
                <h4>{format(selectedDate, 'EEEE dd/MM/yyyy')}</h4>
                <p>{selectedJobs?.length} job{selectedJobs?.length !== 1 ? 's' : ''} completed</p>
              </div>
              <div className="ar-side-body">
                {selectedJobs?.length === 0 ? (
                  <div className="jm-empty" style={{ padding: '30px 16px' }}>
                    <div className="jm-empty-ico"><Icon name="Inbox" size={18} /></div>
                    <p className="jm-empty-s">Nothing was completed on this day.</p>
                  </div>
                ) : (
                  selectedJobs?.map(job => (
                    <button key={job?.id} onClick={() => setSelectedJob(job)} className="ar-job">
                      <span className={`tj-dot ${['high', 'medium', 'low']?.includes(job?.priority) ? job?.priority : 'none'}`} />
                      <span className="main">
                        <span className="t">{job?.title || 'Untitled'}</span>
                        {job?.department && !isUUID(job?.department) && (
                          <span className="s">{job?.department}</span>
                        )}
                        {job?.board_name && <span className="b">{job?.board_name}</span>}
                        <span className="w">
                          <Icon name="Check" size={11} />
                          {job?.completed_at ? format(parseISO(job?.completed_at), 'HH:mm') : ''}
                        </span>
                      </span>
                      <Icon name="ChevronRight" size={13} />
                    </button>
                  ))
                )}
              </div>
            </>
          ) : (
            <div className="jm-empty">
              <div className="jm-empty-ico"><Icon name="CalendarDays" size={20} /></div>
              <p className="jm-empty-t">Pick a day</p>
              <p className="jm-empty-s">Dotted days have completed jobs.</p>
            </div>
          )}
        </div>
      </div>
    </ModalShell>
  );
};

export default JobArchiveCalendarModal;
