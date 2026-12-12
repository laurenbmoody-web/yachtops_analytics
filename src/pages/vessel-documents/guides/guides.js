// Department guides — data layer over department_guides and the private
// 'department-guides' bucket ({tenant}/{guide}/{file}).
//
// The guide row always exists before its files do: storage access is decided
// by the row, so an upload with no row behind it is refused. Rows and step
// photos go through the offline outbox; a whole uploaded file (up to 50MB)
// needs signal.

import { supabase } from '../../../lib/supabaseClient';
import { outbox, pendingUpload } from '../../../lib/offline/queue';
import { newId } from '../../../lib/offline/ids';
import { insertRow, updateRow } from '../../../lib/offline/rowWrites';
import { accessFrom, cleanBody, guidePaths } from './guideModel';

const BUCKET = 'department-guides';
const TABLE = 'department_guides';
const SIGN_TTL = 3600;
export const MAX_FILE_BYTES = 50 * 1024 * 1024;

export async function fetchAccess({ tenantId, userId }) {
  const { data, error } = await supabase.from('tenant_members')
    .select('permission_tier, permission_tier_override, department_id')
    .eq('tenant_id', tenantId).eq('user_id', userId).eq('active', true)
    .limit(1);
  if (error) throw error;
  return accessFrom(data?.[0], userId);
}

export async function fetchDepartments() {
  const { data, error } = await supabase.from('departments').select('id, name').order('name', { ascending: true });
  if (error) throw error;
  return data || [];
}

/** Departments that have active crew on this vessel. */
export async function fetchStaffedDepartmentIds(tenantId) {
  const { data } = await supabase.from('tenant_members')
    .select('department_id').eq('tenant_id', tenantId).eq('active', true);
  return [...new Set((data || []).map((r) => r.department_id).filter(Boolean))];
}

/** Every guide this person may read. One read, text included, so the lot is
 *  saved on the device and still opens with no signal. */
export async function fetchGuides(tenantId) {
  if (!tenantId) return [];
  const { data, error } = await supabase.from(TABLE).select('*').eq('tenant_id', tenantId);
  if (error) throw error;
  return data || [];
}

const safeName = (name) => (name || 'file').normalize('NFKD').replace(/[^\w.-]+/g, '_').replace(/^[_.]+/, '') || 'file';

async function uploadPhoto(tenantId, guideId, dataUrl) {
  const path = `${tenantId}/${guideId}/${newId()}.jpg`;
  await outbox.submit({
    key: `storage:${BUCKET}|${path}`,
    table: `storage:${BUCKET}`,
    type: 'upload',
    bucket: BUCKET,
    path,
    dataUrl,
    contentType: (dataUrl.match(/^data:(.*?);/) || [])[1] || 'image/jpeg',
    label: 'A guide photo',
  });
  return path;
}

const removeFiles = async (paths) => {
  if (!paths.length) return;
  try { await supabase.storage.from(BUCKET).remove(paths); } catch { /* orphaned file, not fatal */ }
};

/**
 * Save a guide. `fields` are the row's own columns; steps may carry a
 * `photo` data URL to upload; `file` is a newly chosen document.
 *
 * A new guide with files is stored as a draft first and only published once
 * everything has uploaded, so crew never open one that is half there. If it
 * fails part-way the error carries `.saved` (the row so far): pass that back as
 * `existing` to try again without making a duplicate.
 */
export async function saveGuide({ existing = null, tenantId, fields, steps, file = null }) {
  const hasFiles = !!file || steps.some((s) => s.photo);
  let row = existing;
  const plain = { ...fields, body: cleanBody({ ...fields.body, steps }) };

  if (!row) {
    const { data, error } = await insertRow(TABLE, {
      id: newId(), tenant_id: tenantId, ...plain, status: hasFiles ? 'draft' : fields.status,
    }, 'A guide');
    if (error) throw error;
    row = data;
    if (!hasFiles) return row;
  }

  try {
    const stored = [];
    for (const s of steps) {
      // eslint-disable-next-line no-await-in-loop
      stored.push({ ...s, photo_path: s.photo ? await uploadPhoto(tenantId, row.id, s.photo) : s.photo_path });
    }
    const patch = { ...fields, body: cleanBody({ ...fields.body, steps: stored }) };
    if (file) {
      const path = `${tenantId}/${row.id}/${Date.now()}-${safeName(file.name)}`;
      const up = await supabase.storage.from(BUCKET).upload(path, file, { contentType: file.type || 'application/octet-stream' });
      if (up.error) throw up.error;
      Object.assign(patch, { file_path: path, file_name: file.name, mime_type: file.type || null, size_bytes: file.size || null });
    }
    const { data, error } = await updateRow(TABLE, row.id, patch, 'A guide');
    if (error) throw error;
    const keep = new Set(guidePaths(data));
    await removeFiles(guidePaths(row).filter((p) => !keep.has(p)));
    return data;
  } catch (e) {
    const err = e instanceof Error ? e : new Error(e?.message || 'Could not save the guide');
    err.saved = row;
    throw err;
  }
}

export async function deleteGuide(guide) {
  // Files first: once the row is gone nobody is allowed to remove them.
  await removeFiles(guidePaths(guide));
  const { data, error } = await supabase.from(TABLE).delete().eq('id', guide.id).select('id');
  if (error) throw error;
  if (!data?.length) throw new Error('You can’t delete this guide');
}

/** Stored path → something an <img> or a new tab can show. */
export async function signPaths(paths) {
  const out = {};
  const toSign = [];
  [...new Set((paths || []).filter(Boolean))].forEach((p) => {
    const local = pendingUpload(BUCKET, p);
    if (local) out[p] = local; else toSign.push(p);
  });
  if (toSign.length) {
    const { data } = await supabase.storage.from(BUCKET).createSignedUrls(toSign, SIGN_TTL);
    (data || []).forEach((d) => { if (d?.signedUrl && d?.path) out[d.path] = d.signedUrl; });
  }
  return out;
}

export const fmtDate = (d) => (d
  ? new Date(d).toLocaleDateString('en-GB', { day: '2-digit', month: '2-digit', year: 'numeric' }) : '');
