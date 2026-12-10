// Job photos live in the private `job-photos` Storage bucket. The team_jobs
// row stores object paths (`<tenantId>/<jobId>/<uuid>.jpg`) in its photos[]
// column; we compress on the device, upload, and mint short-lived signed URLs
// on read.
//
// Offline (jobs are worked at sea): uploads go through the outbox (type
// 'upload'). The path is decided on the device and stored on the row at once;
// the file is queued ahead of the row so it lands first, and until it does,
// reads resolve the path to the photo kept on the device.

import { supabase } from '../../../lib/supabaseClient';
import { outbox, pendingUpload } from '../../../lib/offline/queue';

const BUCKET = 'job-photos';
const SIGN_TTL = 3600; // 1 hour
const MAX_EDGE = 1600;
const QUALITY = 0.8;

export const isDataUrl = (v) => typeof v === 'string' && v.startsWith('data:');
export const isStoredPath = (v) => typeof v === 'string' && !!v && !isDataUrl(v) && !v.startsWith('http');

const rid = () => (globalThis.crypto?.randomUUID ? globalThis.crypto.randomUUID() : `${Date.now()}-${Math.floor(Math.random() * 1e9)}`);

// A phone photo is 3–12MB; shrink to a long edge of 1600px / JPEG ~0.8 before
// it ever leaves the device. Returns a data URL (so the outbox can hold it
// offline). Falls back to a plain file read if canvas/bitmap isn't available.
export async function fileToCompressedDataUrl(file) {
  try {
    const bitmap = await createImageBitmap(file);
    try {
      const scale = Math.min(1, MAX_EDGE / Math.max(bitmap.width, bitmap.height));
      const w = Math.max(1, Math.round(bitmap.width * scale));
      const h = Math.max(1, Math.round(bitmap.height * scale));
      const canvas = document.createElement('canvas');
      canvas.width = w; canvas.height = h;
      canvas.getContext('2d').drawImage(bitmap, 0, 0, w, h);
      return canvas.toDataURL('image/jpeg', QUALITY);
    } finally {
      bitmap.close?.();
    }
  } catch {
    return await new Promise((resolve, reject) => {
      const r = new FileReader();
      r.onload = () => resolve(String(r.result || ''));
      r.onerror = reject;
      r.readAsDataURL(file);
    });
  }
}

// Queue data-URL photos for upload, returning their stored object paths. With
// no network each photo is queued, not dropped.
export async function uploadJobPhotos(tenantId, jobId, dataUrls) {
  if (!tenantId) return [];
  const out = [];
  for (const dataUrl of (dataUrls || [])) {
    if (!isDataUrl(dataUrl)) { if (dataUrl) out.push(dataUrl); continue; }
    const path = `${tenantId}/${jobId || 'misc'}/${rid()}.jpg`;
    try {
      await outbox.submit({
        key: `storage:${BUCKET}|${path}`,
        table: `storage:${BUCKET}`,
        type: 'upload',
        bucket: BUCKET,
        path,
        dataUrl,
        contentType: (dataUrl.match(/^data:(.*?);/) || [])[1] || 'image/jpeg',
        label: 'A job photo',
      });
      out.push(path);
    } catch (e) { console.error('[jobPhotos] upload failed', e); }
  }
  return out;
}

// Best-effort remove of orphaned objects (photos dropped from a job).
export async function deleteJobPhotos(paths) {
  const real = (paths || []).filter(isStoredPath);
  if (!real.length) return;
  try { await supabase.storage.from(BUCKET).remove(real); } catch { /* non-fatal */ }
}

// Resolve stored paths → displayable URLs (signed for paths, the device copy
// while an upload is still pending). Returns a Map keyed by the stored value.
export async function signJobPhotos(values) {
  const map = new Map();
  const toSign = [];
  for (const v of values || []) {
    if (!v) continue;
    const local = isStoredPath(v) ? pendingUpload(BUCKET, v) : null;
    if (local) map.set(v, local);
    else if (isStoredPath(v)) toSign.push(v);
    else map.set(v, v);
  }
  const uniq = [...new Set(toSign)];
  if (uniq.length) {
    try {
      const { data } = await supabase.storage.from(BUCKET).createSignedUrls(uniq, SIGN_TTL);
      (data || []).forEach((d) => { if (d?.signedUrl && d?.path) map.set(d.path, d.signedUrl); });
    } catch (e) { console.error('[jobPhotos] sign failed', e); }
  }
  return map;
}
