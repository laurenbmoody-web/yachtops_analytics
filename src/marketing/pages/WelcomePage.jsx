import React, { useEffect, useMemo, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import MarketingLayout from '../MarketingLayout';
import PageHero from '../site/PageHero';

// How long to wait before enabling the "Resend email" button. Gives the
// Stripe webhook + Supabase invite pipeline a chance to deliver the
// first email before the user starts clicking resend.
const RESEND_ENABLE_AFTER_SECONDS = 30;
// Cooldown between resend clicks once the button is enabled. Same reason
// — prevents hammering Supabase's invite rate limits.
const RESEND_COOLDOWN_SECONDS = 30;

const WelcomePage = () => {
  const location = useLocation();

  // Stripe bounces back to /welcome?session_id={CHECKOUT_SESSION_ID}. The
  // id is what the resend endpoint uses to look up the registration and
  // re-trigger the invite email, so we thread it through state.
  const sessionId = useMemo(
    () => new URLSearchParams(location.search).get('session_id'),
    [location.search]
  );

  // Resend email state machine. The button starts disabled and shows a
  // countdown; once it enables, clicking fires POST /api/resend-welcome-email.
  // Responses land in `resendStatus` for inline feedback.
  const [secondsLeft, setSecondsLeft] = useState(RESEND_ENABLE_AFTER_SECONDS);
  const [resendSubmitting, setResendSubmitting] = useState(false);
  // { kind: 'success' | 'error' | 'pending', message: string } | null
  const [resendStatus, setResendStatus] = useState(null);

  // Tick the countdown down to 0. Using a single interval so an unmount
  // cleans it up cleanly without leaving phantom setState calls.
  useEffect(() => {
    if (secondsLeft <= 0) return undefined;
    const t = setInterval(() => {
      setSecondsLeft((s) => (s > 0 ? s - 1 : 0));
    }, 1000);
    return () => clearInterval(t);
  }, [secondsLeft]);

  const canResend = secondsLeft <= 0 && !resendSubmitting && !!sessionId;

  const handleResend = async () => {
    if (!canResend) return;
    setResendSubmitting(true);
    setResendStatus(null);
    try {
      const res = await fetch('/api/resend-welcome-email', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ session_id: sessionId }),
      });
      const data = await res.json();
      if (!res.ok) {
        setResendStatus({
          kind: data?.webhook_pending ? 'pending' : 'error',
          message:
            data?.error ||
            'Something went wrong resending the email. Please contact support.',
        });
        setResendSubmitting(false);
        // Give the user a short cooldown even on error, to avoid them
        // hammering the endpoint while the webhook catches up.
        setSecondsLeft(RESEND_COOLDOWN_SECONDS);
        return;
      }
      setResendStatus({
        kind: 'success',
        message:
          data?.kind === 'magiclink'
            ? "We've sent a fresh magic-link email. Check your inbox."
            : "We've resent your invite email. Check your inbox.",
      });
      setResendSubmitting(false);
      setSecondsLeft(RESEND_COOLDOWN_SECONDS);
    } catch (err) {
      console.error('resend-welcome-email exception:', err);
      setResendStatus({
        kind: 'error',
        message: 'Network error. Please check your connection and try again.',
      });
      setResendSubmitting(false);
      setSecondsLeft(RESEND_COOLDOWN_SECONDS);
    }
  };

  return (
    <MarketingLayout>
      <PageHero tone="light" lines={['Welcome', 'aboard.']} figure="front" scribble="crown" note="check your email.">
        Payment confirmed, and your founding vessel rate is locked in. We’ve emailed you a link to finish setting up your account.
      </PageHero>
      <section className="sec">
        <div className="split">
          <h2>Find the email, click the link, you’re in.</h2>
          <div className="txt fm">
            <p className="big">It usually arrives within a minute. Once you’re in, add your crew, bring in your inventory and start running the boat from Cargo.</p>
            <p>Nothing there? Check your spam folder first, then send it again.</p>
            {resendStatus && <p role="status" className={resendStatus.kind === 'error' ? 'fm-err' : 'fm-ok'}>{resendStatus.message}</p>}
            <div className="pr-acts">
              <button type="button" className="btn" onClick={handleResend} disabled={!canResend}>
                {resendSubmitting ? 'Sending…' : secondsLeft > 0 ? `Send it again in ${secondsLeft}s` : 'Send it again'}
              </button>
              <Link className="btn btn-line" to="/login-authentication">Log in instead</Link>
            </div>
            <p className="fm-small">Still nothing? <Link to="/contact?intent=support" style={{ textDecoration: 'underline' }}>Contact support</Link>{sessionId && <> and quote this reference: <span style={{ overflowWrap: 'anywhere' }}>{sessionId}</span></>}.</p>
          </div>
        </div>
      </section>
    </MarketingLayout>
  );
};

export default WelcomePage;
