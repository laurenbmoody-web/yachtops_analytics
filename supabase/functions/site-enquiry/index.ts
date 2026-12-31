// Supabase Edge Function: site-enquiry
//
// Emails a message from the public website (the contact form and the pricing
// page's waitlist) to the Cargo inbox, with reply-to set to the sender.
// Public: called with the site's anon key, so everything in the body is
// untrusted. The recipient is fixed and nothing is sent back to the sender.
// Answers ok only once the email has been accepted, so the page never says
// "received" for a message that went nowhere.
//
// Env: RESEND_API_KEY

declare const Deno: {
  serve: (handler: (req: Request) => Promise<Response>) => void;
  env: { get: (key: string) => string | undefined };
};

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

const RESEND_API_KEY = Deno.env.get('RESEND_API_KEY') || '';
const FROM = 'Cargo Website <website@cargotechnology.co.uk>';
const TO = 'info@cargotechnology.co.uk';

const KINDS: Record<string, string> = {
  demo: 'Demo request',
  waitlist: 'Waitlist',
  question: 'Question',
  pricing: 'Pricing enquiry',
  support: 'Support request',
  bug: 'Support: something is broken',
  account: 'Support: account',
  feature: 'Feature request',
  other: 'Support request',
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });

// One line, trimmed and capped: safe for a subject line or a table row.
const line = (v: unknown, max = 200) => String(v ?? '').replace(/[\r\n\t]+/g, ' ').trim().slice(0, max);
const esc = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);

  let body: Record<string, unknown>;
  try { body = await req.json(); } catch { return json({ error: 'Invalid JSON' }, 400); }

  // Hidden field people never see. Anything in it is a bot: say ok, send nothing.
  if (line(body?.website)) return json({ ok: true });

  const name = line(body?.name, 120);
  const email = line(body?.email, 200);
  const message = String(body?.message ?? '').trim().slice(0, 5000);
  if (!name || !/^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/.test(email)) {
    return json({ error: 'A name and a valid email address are needed.' }, 400);
  }
  if (!RESEND_API_KEY) return json({ error: 'Email is not configured' }, 500);

  const kind = KINDS[line(body?.kind, 20)] || 'Website message';
  const vessel = line(body?.vessel, 120);
  const rows: [string, string][] = [
    ['Name', name], ['Email', email], ['Phone', line(body?.phone, 60)], ['Role', line(body?.role, 80)],
    ['Vessel', vessel], ['Length', line(body?.length, 20)], ['Plan', line(body?.plan, 60)],
  ];
  const filled = rows.filter(([, v]) => v);

  const html = `<div style="font-family:Helvetica,Arial,sans-serif;color:#262A53;max-width:560px">
<p style="margin:0 0 16px;font-size:20px;font-weight:700">${esc(kind)} from ${esc(name)}</p>
<table style="border-collapse:collapse;font-size:15px">${filled.map(([k, v]) =>
    `<tr><td style="padding:4px 18px 4px 0;color:#6B7280">${k}</td><td style="padding:4px 0">${esc(v)}</td></tr>`).join('')}</table>
${message ? `<p style="margin:18px 0 0;padding:14px 16px;border-left:4px solid #C65A1A;background:#F8FAFC;font-size:15px;line-height:1.5;white-space:pre-wrap">${esc(message)}</p>` : ''}
<p style="margin:18px 0 0;font-size:13px;color:#6B7280">Reply to this email to answer ${esc(name)}.</p></div>`;

  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${RESEND_API_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      from: FROM,
      to: [TO],
      reply_to: email,
      subject: `${kind}: ${name}${vessel ? `, ${vessel}` : ''}`,
      html,
      text: `${kind}\n\n${filled.map(([k, v]) => `${k}: ${v}`).join('\n')}${message ? `\n\n${message}` : ''}`,
    }),
  }).catch(() => null);
  if (!res || !res.ok) {
    console.error('[site-enquiry] resend failed', res?.status, res ? (await res.text()).slice(0, 300) : 'no response');
    return json({ error: 'The message could not be sent' }, 502);
  }
  return json({ ok: true });
});
