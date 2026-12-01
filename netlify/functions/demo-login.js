// Netlify Function: demo-login
//
// Passwordless sign-in for a demo account, behind a secret link
// (/demo/<token>). The token is never stored: we SHA-256 it and look the hash
// up in public.demo_links (service-role only). If it is active we ask Supabase
// Auth for a one-time magic-link token for that row's demo email and hand back
// only its hash; the browser exchanges it with supabase.auth.verifyOtp(). No
// email is sent, and the demo account has no password at all.
//
// Input:  POST { token }
// Output: { token_hash, email }  |  { error }

const crypto = require('crypto');

const SUPABASE_URL = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '';
const SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || '';

const json = (statusCode, body) => ({
  statusCode,
  headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  body: JSON.stringify(body),
});

const admin = (path, options = {}) => fetch(`${SUPABASE_URL}${path}`, {
  ...options,
  headers: {
    apikey: SUPABASE_SERVICE_ROLE_KEY,
    Authorization: `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`,
    'Content-Type': 'application/json',
    Accept: 'application/json',
    ...(options.headers || {}),
  },
});

exports.handler = async (event) => {
  if (event.httpMethod !== 'POST') return json(405, { error: 'Method not allowed' });
  if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) return json(500, { error: 'Demo sign-in is not configured' });

  let token = '';
  try { token = String(JSON.parse(event.body || '{}').token || ''); } catch { /* fall through */ }
  // Real tokens are 43 url-safe chars; reject anything else before touching the DB.
  if (!/^[A-Za-z0-9_-]{32,128}$/.test(token)) return json(404, { error: 'This demo link is not valid' });

  const hash = crypto.createHash('sha256').update(token).digest('hex');
  const lookup = await admin(`/rest/v1/demo_links?select=id,email,use_count&active=eq.true&token_sha256=eq.${hash}&limit=1`);
  if (!lookup.ok) return json(500, { error: 'Demo sign-in is unavailable' });
  const [link] = await lookup.json();
  if (!link) return json(404, { error: 'This demo link is not valid or has been switched off' });

  const gen = await admin('/auth/v1/admin/generate_link', {
    method: 'POST',
    body: JSON.stringify({ type: 'magiclink', email: link.email }),
  });
  if (!gen.ok) return json(500, { error: 'Could not start the demo session' });
  const data = await gen.json();
  const tokenHash = data?.properties?.hashed_token || data?.hashed_token;
  if (!tokenHash) return json(500, { error: 'Could not start the demo session' });

  // Usage stamp — best effort.
  admin(`/rest/v1/demo_links?id=eq.${link.id}`, {
    method: 'PATCH',
    headers: { Prefer: 'return=minimal' },
    body: JSON.stringify({ last_used_at: new Date().toISOString(), use_count: (link.use_count || 0) + 1 }),
  }).catch(() => {});

  return json(200, { token_hash: tokenHash, email: link.email });
};
