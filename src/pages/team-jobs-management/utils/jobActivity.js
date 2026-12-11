// Activity log for a job: an append-only history of edits, completions and
// comments (public.job_activity). Written through the offline outbox, the same
// way job_notes is, so a change logged at sea shows straight away and syncs
// later. Read newest-first for the drawer's metadata history.

import { supabase } from '../../../lib/supabaseClient';
import { outbox } from '../../../lib/offline/queue';
import { newId } from '../../../lib/offline/ids';
import { recurrenceLabel } from './recurrence';

const actKey = (id) => `job_activity|${id}`;
const jobIdOf = (job) => job?.supabase_id || job?.id || null;
const isUuid = (v) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(v || ''));

/** Only real team_jobs rows carry server activity: a job with a uuid
 *  supabase_id qualifies even if its client id is a local "card-…" id. */
export const jobHasActivity = (job) =>
  isUuid(job?.supabase_id) || (isUuid(jobIdOf(job)) && !String(job?.id || '').startsWith('card-'));

const toEntry = (r) => ({
  id: r?.id,
  kind: r?.kind,
  field: r?.field || null,
  summary: r?.summary || '',
  detail: r?.detail || null,
  actorId: r?.actor_id || null,
  // Keep this null when nothing was stored — the loader resolves the name from
  // profiles and only then falls back, so an unnamed row reads as the person,
  // not "Crew member".
  actorName: r?.author_name || r?.actor_name || null,
  timestamp: r?.created_at || null,
});

export const loadJobActivity = async ({ job, tenantId }) => {
  const jobId = jobIdOf(job);
  if (!jobHasActivity(job) || !tenantId) return [];
  const { data, error } = await supabase
    ?.from('job_activity')
    ?.select('id, kind, field, summary, detail, actor_id, actor_name, created_at')
    ?.eq('job_id', jobId)
    ?.eq('tenant_id', tenantId)
    ?.order('created_at', { ascending: false });
  if (error) throw error;
  const rows = (data || []).map(toEntry);

  // Most rows were written without a name (actor_name is null), so look the
  // people up once by id and fill them in. Anything still unresolved reads as
  // "Crew member" rather than leaving the row blank.
  const ids = [...new Set(rows.filter(r => !r.actorName && r.actorId).map(r => r.actorId))];
  if (ids.length) {
    try {
      const { data: profiles } = await supabase
        ?.from('profiles')
        ?.select('id, full_name, first_name, last_name')
        ?.in('id', ids);
      const nameById = {};
      (profiles || []).forEach(p => {
        nameById[p?.id] = p?.full_name
          || [p?.first_name, p?.last_name].filter(Boolean).join(' ')
          || null;
      });
      rows.forEach(r => { if (!r.actorName) r.actorName = nameById[r.actorId] || null; });
    } catch { /* names are a nicety; never fail the load over them */ }
  }
  rows.forEach(r => { if (!r.actorName) r.actorName = 'Crew member'; });
  return rows;
};

/** Write one activity line. RLS requires actor_id = auth.uid(). */
export const logActivity = async ({ job, tenantId, kind, field = null, summary, detail = null, userId, userName }) => {
  const jobId = jobIdOf(job);
  const clean = String(summary || '')?.trim();
  if (!jobHasActivity(job) || !tenantId || !kind || !clean) return;
  // Take the id from the session (cached on the device, so this works offline)
  // rather than trusting the app's user object.
  const { data: sessionData } = (await supabase?.auth?.getSession()) || {};
  const actorId = sessionData?.session?.user?.id || userId || null;
  if (!actorId) return;

  const id = newId();
  const row = {
    id,
    tenant_id: tenantId,
    job_id: jobId,
    actor_id: actorId,
    actor_name: userName || null,
    kind,
    field,
    summary: clean,
    detail,
    created_at: new Date()?.toISOString(),
  };
  try {
    await outbox.submit({ key: actKey(id), table: 'job_activity', type: 'insert', row, match: { id }, label: 'Job activity' });
  } catch (err) {
    // The history is a nicety; never let a failed log break the edit itself.
    console.warn('[jobActivity] log failed:', err?.message || err);
  }
};

// ── Turning an edit into human lines ────────────────────────────────────────
const cap = (s) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);
const asArray = (card) => {
  if (Array.isArray(card?.assignees) && card.assignees.length) return card.assignees;
  return card?.assigned_to ? [card.assigned_to] : [];
};
const dayOf = (v) => (v ? String(v).split('T')[0] : null);

/**
 * Compare the job before an edit with the patch being applied and return the
 * activity lines it should log. Keeps all the wording in one place.
 */
export const buildActivitySummaries = ({ patch, before, members = [], departments = [], formatDate }) => {
  const out = [];
  const nameOf = (id) => members?.find(m => m?.id === id || m?.user_id === id)?.name || 'someone';
  const deptNameOf = (id) => departments?.find(d => d?.id === id)?.name || null;
  const fmtDate = (d) => (formatDate ? formatDate(d) : dayOf(d));
  const add = (field, summary, detail) => out.push({ kind: 'field', field, summary, detail });

  if ('title' in patch && (before?.title || '') !== (patch.title || '')) {
    add('title', 'renamed the job');
  }
  if ('description' in patch && (before?.description || '') !== (patch.description || '')) {
    add('description', patch.description ? 'updated the description' : 'cleared the description');
  }
  if ('priority' in patch && (before?.priority || null) !== (patch.priority || null)) {
    add('priority', patch.priority ? `set priority to ${cap(patch.priority)}` : 'cleared the priority',
      { from: before?.priority || null, to: patch.priority || null });
  }
  if ('dueDate' in patch && dayOf(before?.dueDate || before?.due_date) !== dayOf(patch.dueDate)) {
    add('dueDate', patch.dueDate ? `set the due date to ${fmtDate(patch.dueDate)}` : 'cleared the due date');
  }
  if ('recurrence' in patch && (before?.recurrence || 'none') !== (patch.recurrence || 'none')) {
    const r = patch.recurrence;
    add('recurrence', (r && r !== 'none') ? `set it to repeat ${recurrenceLabel(r)}` : 'turned off repeat');
  }
  if ('department' in patch && (before?.department_id || before?.department || null) !== (patch.department || null)) {
    add('department', `moved it to ${deptNameOf(patch.department) || 'another department'}`);
  }
  if ('target_department_id' in patch
      && (before?.target_department_id || null) !== (patch.target_department_id || null)) {
    const t = patch.target_department_id;
    add('team', t
      ? `sent it to ${deptNameOf(t) || 'another'} team`
      : 'stopped sharing it with another team');
  }
  if ('photos' in patch) {
    const was = Array.isArray(before?.photos) ? before.photos.length : 0;
    const now = Array.isArray(patch.photos) ? patch.photos.length : 0;
    if (now > was) add('photos', (now - was) === 1 ? 'added a photo' : `added ${now - was} photos`);
    else if (now < was) add('photos', (was - now) === 1 ? 'removed a photo' : `removed ${was - now} photos`);
  }
  if ('labels' in patch) {
    const was = Array.isArray(before?.labels) ? before.labels : [];
    const now = Array.isArray(patch.labels) ? patch.labels : [];
    now.filter(l => !was.includes(l)).forEach(l => add('labels', `added the label “${l}”`));
    was.filter(l => !now.includes(l)).forEach(l => add('labels', `removed the label “${l}”`));
  }
  if ('assignees' in patch) {
    const was = asArray(before);
    const now = (patch.assignees || []);
    const added = now.filter(id => !was.includes(id));
    const removed = was.filter(id => !now.includes(id));
    if (added.length) add('assignees', `assigned ${added.map(nameOf).join(', ')}`);
    if (removed.length) {
      add('assignees', now.length === 0 ? 'unassigned everyone' : `unassigned ${removed.map(nameOf).join(', ')}`);
    }
  }
  if ('status' in patch && patch.status && patch.status !== 'completed'
      && (before?.status === 'completed')) {
    out.push({ kind: 'reopened', field: 'status', summary: 'reopened the job' });
  }
  return out;
};
