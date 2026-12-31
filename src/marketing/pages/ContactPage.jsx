import React, { useState, useMemo } from 'react';
import { useLocation } from 'react-router-dom';
import MarketingLayout from '../MarketingLayout';
import PageHero from '../site/PageHero';
import { sendEnquiry } from '../sendEnquiry';
import { EMAIL } from '../offerMail';

/* ─── Mode copy ──────────────────────────────────────────────────────────────
 * The contact page doubles as the landing place for existing Cargo customers
 * who hit the pricing questionnaire by mistake (e.g., their vessel already
 * has a tenant). For that flow, /pricing sends them here with
 *   ?intent=support&vessel={vessel_name}
 * and we swap in support-oriented copy so the page doesn't feel like a
 * pre-sales demo funnel.
 * ----------------------------------------------------------------------- */
const MODES = {
  demo: {
    lines: ['Go on,', 'tell us.'],
    note: 'a real person reads these.',
    subtitle:
      'Book a demo or just ask a question. We answer every message personally.',
    submitLabel: 'Send it',
    footnote: "No commitment required. We'll reach out within 24 hours.",
    confirmationTitle: 'Request received',
    confirmationBody:
      'Someone from the team will be in touch within 24 hours to confirm your demo.',
    defaultIntent: 'demo',
    next: [
      'We read it, then get back to you within 24 hours on weekdays to fix a time or answer your question.',
      'The demo is a 30-minute call. We go through Cargo with your boat in mind, with no generic slides.',
    ],
  },
  support: {
    lines: ['We’re here', 'to help.'],
    note: 'a real person reads these.',
    subtitle:
      "Already a Cargo customer and need a hand? Tell us what's going on and the team will be straight back to you.",
    submitLabel: 'Send it',
    footnote: "We'll come back to you as soon as we can, usually within a few hours on weekdays.",
    confirmationTitle: 'Support request received',
    confirmationBody:
      "Thanks. We’ll be in touch shortly. If it’s urgent, email info@cargotechnology.co.uk and say so in the subject.",
    defaultIntent: 'support',
    next: [
      'Most support requests are answered the same working day, and urgent ones much sooner.',
      'If it needs a fix on our side, we stay on it until you tell us you’re sorted.',
    ],
  },
};

/* ─── Form primitives ────────────────────────────────────────────────────── */
const Field = ({ label, id, type = 'text', placeholder, required, value, onChange }) => (
  <div>
    <label htmlFor={id}>{label}</label>
    <input id={id} type={type} placeholder={placeholder} required={required} value={value} onChange={onChange} />
  </div>
);

const SelectField = ({ label, id, required, value, onChange, children }) => (
  <div>
    <label htmlFor={id}>{label}</label>
    <select id={id} required={required} value={value} onChange={onChange}>{children}</select>
  </div>
);

/* ─── Form ───────────────────────────────────────────────────────────────── */
const ContactForm = ({ mode, prefillVessel }) => {
  const modeCopy = MODES[mode] || MODES.demo;
  const [form, setForm] = useState({
    name: '',
    email: '',
    vessel: prefillVessel || '',
    role: '',
    intent: modeCopy.defaultIntent,
    message: '',
  });
  const [submitted, setSubmitted] = useState(false);
  const [sending, setSending] = useState(false);
  const [failed, setFailed] = useState(false);
  const [website, setWebsite] = useState(''); // hidden field: only bots fill it in

  const submit = async (e) => {
    e.preventDefault();
    if (sending) return;
    setSending(true);
    setFailed(false);
    const { intent, ...details } = form;
    const ok = await sendEnquiry({ ...details, kind: intent, website });
    setSending(false);
    if (ok) setSubmitted(true);
    else setFailed(true);
  };
  const set = field => e => setForm(f => ({ ...f, [field]: e.target.value }));

  if (submitted) {
    return (
      <div role="status">
        <h2>{modeCopy.confirmationTitle}</h2>
        <p style={{ marginTop: 14 }}>{modeCopy.confirmationBody}</p>
      </div>
    );
  }

  const isSupport = mode === 'support';
  const vesselRequired = isSupport;
  const messagePlaceholder = isSupport
    ? "What's going wrong? When it started, which part of Cargo, any error messages. The more you tell us, the faster we can help."
    : 'Your boat, how many crew, what’s driving you mad…';

  return (
    <form onSubmit={submit} className="fm">
      <input type="text" name="website" value={website} onChange={e => setWebsite(e.target.value)} tabIndex={-1} autoComplete="off" aria-hidden="true" style={{ position: 'absolute', left: -9999, width: 1, height: 1, opacity: 0 }} />
      <div className="fm-two">
        <Field label="Your name" id="name" placeholder="e.g. Jamie Hartley" required value={form.name} onChange={set('name')} />
        <Field label="Email address" id="email" type="email" placeholder="you@vessel.com" required value={form.email} onChange={set('email')} />
      </div>
      <div className="fm-two">
        <Field
          label="Vessel name"
          id="vessel"
          placeholder="e.g. M/Y Serenity"
          required={vesselRequired}
          value={form.vessel}
          onChange={set('vessel')}
        />
        <SelectField label="Your role" id="role" value={form.role} onChange={set('role')}>
          <option value="" disabled>Select your role…</option>
          <option value="captain">Captain</option>
          <option value="chief-stew">Chief Stewardess</option>
          <option value="chief-eng">Chief Engineer</option>
          <option value="bosun">Bosun</option>
          <option value="purser">Purser / Manager</option>
          <option value="owner">Owner / Owner Rep</option>
          <option value="other">Other</option>
        </SelectField>
      </div>
      <SelectField label="What brings you here?" id="intent" value={form.intent} onChange={set('intent')}>
        {isSupport ? (
          <>
            <option value="support">Existing customer support</option>
            <option value="bug">Something is broken</option>
            <option value="account">Account or billing question</option>
            <option value="feature">Feature request</option>
            <option value="other">Something else</option>
          </>
        ) : (
          <>
            <option value="demo">Book a demo</option>
            <option value="waitlist">Join the waitlist</option>
            <option value="question">Ask a question</option>
            <option value="pricing">Pricing enquiry</option>
          </>
        )}
      </SelectField>
      <div>
        <label htmlFor="message">{isSupport ? 'What’s going on?' : 'Anything else'}</label>
        <textarea id="message" rows={5} placeholder={messagePlaceholder} value={form.message} onChange={set('message')} required={isSupport} />
      </div>
      {failed && (
        <p role="alert" className="fm-err">
          That didn’t send. Your message is still here, so please try again, or email <a href={`mailto:${EMAIL}`}>{EMAIL}</a>.
        </p>
      )}
      <div>
        <button type="submit" disabled={sending} className="btn">{sending ? 'Sending…' : modeCopy.submitLabel}</button>
        <p className="fm-small" style={{ marginTop: 14 }}>{modeCopy.footnote}</p>
      </div>
    </form>
  );
};

/* ─── Page ───────────────────────────────────────────────────────────────── */
const ContactPage = () => {
  const { search } = useLocation();

  // Parse the ?intent= and ?vessel= query params so the page can swap
  // between demo (default) and support (existing customer) modes. We
  // whitelist the mode so only known values win — any other intent value
  // falls through to the demo copy.
  const { mode, prefillVessel } = useMemo(() => {
    const params = new URLSearchParams(search);
    const rawIntent = (params.get('intent') || '').toLowerCase();
    const rawVessel = params.get('vessel') || '';
    return {
      mode: rawIntent === 'support' ? 'support' : 'demo',
      prefillVessel: rawVessel,
    };
  }, [search]);

  const modeCopy = MODES[mode];

  return (
    <MarketingLayout>
      <PageHero tone="light" lines={modeCopy.lines} figure="chef" scribble="steam" note={modeCopy.note}>{modeCopy.subtitle}</PageHero>
      <section className="sec">
        <div className="split split-form">
          <ContactForm mode={mode} prefillVessel={prefillVessel} />
          <aside className="txt">
            <h2>What happens next</h2>
            {modeCopy.next.map((t) => <p key={t} style={{ marginTop: 18 }}>{t}</p>)}
            <p style={{ marginTop: 18 }}>Rather just email? <a href={`mailto:${EMAIL}`} style={{ color: '#C65A1A', fontWeight: 700, textDecoration: 'underline', textUnderlineOffset: 4 }}>{EMAIL}</a></p>
          </aside>
        </div>
      </section>
    </MarketingLayout>
  );
};

export default ContactPage;
