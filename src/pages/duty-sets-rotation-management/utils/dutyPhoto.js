// Reference photo for a duty template ("what good looks like"). Reuses the
// public `item-images` bucket, so the stored value is a stable public URL we can
// drop straight into an <img> — no signing needed on read.
import { supabase } from '../../../lib/supabaseClient';

// Re-encode any picked photo to a downscaled JPEG via canvas so HEIC/AVIF/large
// iPhone shots work (the bucket only accepts jpeg/png/webp/gif ≤5MB).
const toJpeg = (file) => new Promise((resolve, reject) => {
  const url = URL.createObjectURL(file);
  const img = new Image();
  img.onload = () => {
    URL.revokeObjectURL(url);
    let { width, height } = img;
    const MAX = 1600;
    if (Math.max(width, height) > MAX) {
      const s = MAX / Math.max(width, height);
      width = Math.round(width * s); height = Math.round(height * s);
    }
    const c = document.createElement('canvas');
    c.width = width; c.height = height;
    c.getContext('2d')?.drawImage(img, 0, 0, width, height);
    c.toBlob((b) => (b ? resolve(b) : reject(new Error('encode'))), 'image/jpeg', 0.9);
  };
  img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('decode')); };
  img.src = url;
});

// Upload one image and return its public URL (or '' on failure).
export async function uploadDutyReferencePhoto(file) {
  if (!file) return '';
  let blob;
  try {
    blob = await toJpeg(file);
  } catch {
    const ok = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'].includes(file?.type) && file?.size <= 5 * 1024 * 1024;
    if (!ok) throw new Error('bad-format');
    blob = file;
  }
  const { data: ctx } = await supabase.rpc('get_my_context');
  const tenantId = ctx?.[0]?.tenant_id || 'shared';
  const ext = blob === file ? ((file.type.split('/')[1] || 'jpg').replace('jpeg', 'jpg')) : 'jpg';
  const contentType = blob === file ? (file.type || 'image/jpeg') : 'image/jpeg';
  const path = `duty-refs/${tenantId}/${Date.now()}-${Math.random().toString(36).slice(2, 7)}.${ext}`;
  const { error } = await supabase.storage.from('item-images').upload(path, blob, { upsert: true, contentType });
  if (error) throw error;
  const { data: pub } = supabase.storage.from('item-images').getPublicUrl(path);
  return pub?.publicUrl || '';
}
