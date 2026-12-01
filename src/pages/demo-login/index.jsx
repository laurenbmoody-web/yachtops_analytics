// /demo/:token — passwordless sign-in to a demo vessel.
//
// The secret token goes to the `demo-login` Netlify function, which checks it
// against public.demo_links and returns a one-time sign-in token for that
// link's demo account. We exchange it with supabase.auth.verifyOtp (no email,
// no password), clear whatever account this device was signed into, and land
// on the dashboard with a full reload so every context boots as the demo user.
import React, { useEffect, useRef, useState } from 'react';
import { useParams } from 'react-router-dom';
import { supabase } from '../../lib/supabaseClient';
import { clearCurrentUser } from '../../utils/authStorage';
import '../../styles/editorial.css';
import './demo-login.css';

const TENANT_KEYS = ['activeTenantId', 'currentTenantId', 'last_active_tenant_id', 'tenantId'];

export default function DemoLogin() {
  const { token } = useParams();
  const [error, setError] = useState(null);
  const started = useRef(false);

  useEffect(() => {
    if (started.current) return; // StrictMode double-mount
    started.current = true;
    (async () => {
      try {
        const res = await fetch('/api/demo-login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ token }),
        });
        const body = await res.json().catch(() => ({}));
        if (!res.ok || !body?.token_hash) throw new Error(body?.error || 'This demo link is not valid');

        // Leave whichever account this device was on, without touching other devices.
        clearCurrentUser();
        TENANT_KEYS.forEach((k) => { try { localStorage.removeItem(k); } catch { /* ignore */ } });
        await Promise.race([
          supabase.auth.signOut({ scope: 'local' }),
          new Promise((resolve) => setTimeout(resolve, 1500)),
        ]).catch(() => {});

        const { error: otpErr } = await supabase.auth.verifyOtp({ token_hash: body.token_hash, type: 'magiclink' });
        if (otpErr) throw otpErr;
        window.location.replace('/dashboard');
      } catch (e) {
        setError(e?.message || 'Could not open the demo');
      }
    })();
  }, [token]);

  return (
    <div className="dl-page">
      <div className="dl-panel">
        <p className="editorial-meta">
          <span className="dot">●</span>DEMO<span className="bar" /><span className="muted">HORIZON</span>
        </p>
        {error ? (
          <>
            <h1 className="editorial-greeting">Demo<span className="period">,</span> <em>unavailable</em><span className="period">.</span></h1>
            <p className="dl-copy">{error}. Ask whoever shared it for a fresh link.</p>
            <a className="dl-btn" href="/login">Go to sign in</a>
          </>
        ) : (
          <>
            <h1 className="editorial-greeting">Horizon<span className="period">,</span> <em>coming aboard</em><span className="period">.</span></h1>
            <p className="dl-copy">Opening the demo vessel — no password needed.</p>
            <div className="dl-bar"><span /></div>
          </>
        )}
      </div>
    </div>
  );
}
