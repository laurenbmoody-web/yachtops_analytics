// Notes on a job, shared the way the job is (public.job_notes: the same table
// the Edit Job modal writes comments to, so both show up on the card).
//
// These used to live only on the card in React state and localStorage, so a
// note vanished on refresh and never reached the assignee. Writes go through
// the offline outbox, so a note added at sea shows straight away and syncs
// later; pending ones show in loadJobNotes until they do.

import { supabase } from '../../../lib/supabaseClient';
import { outbox } from '../../../lib/offline/queue';
import { newId } from '../../../lib/offline/ids';

const noteKey = (id) => `job_notes|${id}`;

const jobIdOf = (job) => job?.supabase_id || job?.id || null;

const isUuid = (v) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(v || ''));

/** Only jobs that exist in team_jobs can carry server notes: a uuid
 *  supabase_id qualifies even if the client id is a local "card-…" id. */
export const jobHasServerNotes = (job) =>
  isUuid(job?.supabase_id) || (isUuid(jobIdOf(job)) && !String(job?.id || '').startsWith('card-'));

const toNote = (r) => ({
  id: r?.id,
  text: r?.note || '',
  author: r?.author_name || 'Crew member',
  authorId: r?.created_by || null,
  timestamp: r?.created_at || null,
});

/** Notes for a job, oldest first (the order the card shows them). */
export const loadJobNotes = async ({ job, tenantId }) => {
  const jobId = jobIdOf(job);
  if (!jobHasServerNotes(job) || !tenantId) return [];

  const { data, error } = await supabase
    ?.from('job_notes')
    ?.select('id, note, created_by, author_name, created_at')
    ?.eq('job_id', jobId)
    ?.eq('tenant_id', tenantId)
    ?.order('created_at', { ascending: true });
  if (error) throw error;
  return (data || []).map(toNote);
};

export const addJobNote = async ({ job, tenantId, text, userId, userName }) => {
  const jobId = jobIdOf(job);
  const clean = String(text || '')?.trim();
  if (!jobHasServerNotes(job) || !tenantId || !clean) return null;

  // RLS requires created_by = auth.uid(); take it from the session (cached on
  // the device, so this works offline) rather than trusting the app's user object.
  const { data: sessionData } = (await supabase?.auth?.getSession()) || {};
  const authorId = sessionData?.session?.user?.id || userId || null;

  const id = newId();
  const nowIso = new Date()?.toISOString();
  const row = {
    id,
    tenant_id: tenantId,
    job_id: jobId,
    note: clean,
    created_by: authorId,
    author_name: userName || null,
    created_at: nowIso,
  };
  await outbox.submit({ key: noteKey(id), table: 'job_notes', type: 'insert', row, match: { id }, label: 'A job note' });
  return toNote(row);
};

/**
 * Delete a comment. RLS only lets the author (or a COMMAND-tier member) remove
 * it, so a non-author's delete is refused by the database even if the × showed.
 */
export const deleteJobNote = async ({ note, tenantId }) => {
  if (!note?.id || !tenantId) return;
  await outbox.submit({
    key: noteKey(note.id), table: 'job_notes', type: 'delete',
    match: { id: note.id }, label: 'A job note',
  });
};

/**
 * Merge server notes with notes still held on the local card (written before
 * this table existed, or on a job that only exists locally). Dedupe by id.
 */
export const mergeNotes = (serverNotes = [], localNotes = []) => {
  const seen = new Set((serverNotes || []).map((n) => n?.id));
  return [...(serverNotes || []), ...(localNotes || []).filter((n) => n?.id && !seen.has(n.id))]
    .sort((a, b) => String(a?.timestamp || '').localeCompare(String(b?.timestamp || '')));
};
