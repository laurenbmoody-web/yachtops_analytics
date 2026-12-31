import React, { useState, useCallback, useEffect, useRef } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import MarketingLayout from '../MarketingLayout';
import PageHero from '../site/PageHero';
import Questions from '../site/Questions';
import { sendEnquiry } from '../sendEnquiry';
import { EMAIL } from '../offerMail';
// Vessel verification via Netlify function (same-origin, no CORS issues)

/* ─── Constants ─────────────────────────────────────────────────────────── */

const FEATURES = [
  'Inventory management with full location structure',
  'Provisioning system with AI receipt scanning',
  'Guest preferences & trip management',
  'Crew management with role-based access',
  'Defects, jobs, laundry & accounts',
  'Dashboards, reporting & data export',
  'Unlimited crew accounts',
  'Real-time currency conversion',
];

const PRICING_FAQ = [
  { q: 'Do all plans include every feature?', a: 'Yes. Every vessel gets full access to every module — inventory, provisioning, guest profiles, trips, crew management, AI document scanning, the lot. Cargo exists to replace multiple systems, and that only works if every vessel has the full picture.' },
  { q: 'How is pricing structured?', a: 'By vessel size (under 40m, 40–80m, over 80m). A larger vessel has more crew, more inventory, more provisioning. The product is the same — the scale is different.' },
  { q: 'Is there a trial?', a: "Yes. We offer a guided trial so you can see how Cargo works with your actual vessel setup before committing." },
  { q: 'Are there limits on crew accounts?', a: 'No. Every plan includes unlimited crew. No per-seat charges.' },
  { q: 'What about AI features?', a: "AI document scanning — receipts, delivery notes, inventory imports — is included on every plan. It's part of how Cargo works, not an add-on." },
];

const TIER_INFO = {
  under_40m: { label: 'Under 40m', price: '179', support: 'Self-serve onboarding with documentation. Email support.' },
  '40_80m': { label: '40 – 80m', price: '279', support: 'Guided onboarding session to set up your vessel structure, locations, and departments. Priority email support.' },
  over_80m: { label: 'Over 80m', price: '399', support: 'Dedicated onboarding with data migration assistance. Priority support with direct access to the founder.' },
};

function getPricingTier(loa) {
  if (loa < 40) return 'under_40m';
  if (loa <= 80) return '40_80m';
  return 'over_80m';
}

/* ─── Form pieces ───────────────────────────────────────────────────────── */

const Text = ({ id, label, hint, ...input }) => (
  <div>
    <label htmlFor={id}>{label}</label>
    <input id={id} type="text" aria-describedby={hint ? `${id}-hint` : undefined} {...input} />
    {hint && <p className="fm-small" id={`${id}-hint`} style={{ marginTop: 6 }}>{hint}</p>}
  </div>
);

const Pick = ({ id, label, placeholder, options, value, onChange }) => (
  <div>
    <label htmlFor={id}>{label}</label>
    <select id={id} value={value} onChange={onChange}>
      <option value="" disabled>{placeholder}</option>
      {options.map((o) => <option key={o}>{o}</option>)}
    </select>
  </div>
);

const Included = ({ items }) => <ul className="pr-ticks">{items.map((f) => <li key={f}>{f}</li>)}</ul>;

/* ─── Page ──────────────────────────────────────────────────────────────── */

const PricingPage = () => {
  const navigate = useNavigate();

  const [step, setStep] = useState(1); // starts on vessel details
  const [vesselName, setVesselName] = useState('');
  const [imo, setImo] = useState('');
  const [noImo, setNoImo] = useState(false);
  const [loading, setLoading] = useState(false);
  const [verifiedVessel, setVerifiedVessel] = useState(null);
  const [manualLoa, setManualLoa] = useState('');
  const [manualType, setManualType] = useState('');
  const [manualPort, setManualPort] = useState('');
  const [contactName, setContactName] = useState('');
  const [contactRole, setContactRole] = useState('');
  const [contactEmail, setContactEmail] = useState('');
  const [contactPhone, setContactPhone] = useState('');
  const [willBeAdmin, setWillBeAdmin] = useState(true); // Locked design 2026-04-14: default Yes
  const [pricingTier, setPricingTier] = useState(null);
  const [usedManual, setUsedManual] = useState(false);
  const [verifyError, setVerifyError] = useState(null);
  const [existingTenantVessel, setExistingTenantVessel] = useState(null);
  // registrationId ties the lead row to the Stripe checkout session. It is
  // set in two places: verify-vessel returns it after a successful IMO
  // lookup, and save-manual-registration returns it after the manual entry
  // form. Either way, downstream code only cares that it's non-null when
  // the user reaches the final CTA — both paths now reach self-serve
  // checkout instead of falling back to the waitlist.
  const [registrationId, setRegistrationId] = useState(null);
  const [manualSubmitting, setManualSubmitting] = useState(false);
  const [manualError, setManualError] = useState(null);

  // Step 1 submit — verify IMO or go to manual
  const handleStep1 = useCallback(async () => {
    if (!vesselName.trim()) return;
    setVerifyError(null);

    if (noImo) {
      setUsedManual(true);
      setStep(2.5); // manual entry
      return;
    }
    if (!imo.trim() || imo.trim().length !== 7) return;

    setLoading(true);
    setStep(1.5); // loading state

    try {
      const res = await fetch('/api/verify-vessel', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ imo: imo.trim() }),
      });

      const data = await res.json();

      if (!res.ok) {
        console.error('verify-vessel error:', data, 'debug:', data?.debug);
        setVerifyError(data?.error || 'Verification failed — check your IMO number or try again.');
        setLoading(false);
        setStep(1);
        return;
      }

      if (!data?.found) {
        setVerifyError('We couldn\u2019t find a vessel with that IMO number. Check the number or enter details manually.');
        setLoading(false);
        setStep(1);
        return;
      }

      // Existing-tenant short-circuit: this IMO already belongs to a live
      // Cargo tenant. Don't progress through pricing — push them to log in.
      if (data?.already_tenant) {
        setExistingTenantVessel(data.vessel);
        setLoading(false);
        setStep(1.75);
        return;
      }

      setVerifiedVessel(data.vessel);
      setPricingTier(data.pricing_tier);
      setRegistrationId(data.registration_id || null);
      setLoading(false);
      setStep(2);
    } catch (err) {
      console.error('verifyVessel exception:', err);
      setVerifyError('Something went wrong verifying your vessel. Please try again.');
      setLoading(false);
      setStep(1);
    }
  }, [vesselName, imo, noImo]);

  // Confirm verified vessel
  const handleConfirmVessel = () => {
    setStep(3);
  };

  // Submit manual entry — persist a vessel_registrations row via
  // save-manual-registration so we have a registration_id to thread through
  // the Stripe checkout flow, exactly like the verified-IMO path. If the
  // persist fails we fall back to the local-only behaviour (no
  // registrationId), which still lets the user progress to the waitlist
  // screen rather than getting stuck.
  const handleManualSubmit = async () => {
    if (!manualLoa || manualSubmitting) return;
    const loa = parseFloat(manualLoa);
    if (!Number.isFinite(loa) || loa <= 0) return;

    setManualError(null);
    setManualSubmitting(true);

    const localVessel = {
      name: vesselName.trim(),
      loa_metres: loa,
      type: manualType || null,
      flag: null,
      year_built: null,
    };
    const localTier = getPricingTier(loa);

    try {
      const res = await fetch('/api/save-manual-registration', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          vessel_name: localVessel.name,
          loa_metres: loa,
          vessel_type: manualType || null,
        }),
      });

      const data = await res.json().catch(() => ({}));

      if (!res.ok || !data?.registration_id) {
        // Non-fatal: log, then fall through to the local-only path so the
        // user can still see their plan and join the waitlist.
        console.error('save-manual-registration failed:', res.status, data);
        setRegistrationId(null);
      } else {
        setRegistrationId(data.registration_id);
      }

      setVerifiedVessel(localVessel);
      setPricingTier(data?.pricing_tier || localTier);
      setStep(3);
    } catch (err) {
      console.error('save-manual-registration exception:', err);
      // Same fallback: keep the flow moving, but without a registration_id
      // they'll hit the waitlist path at the end.
      setVerifiedVessel(localVessel);
      setPricingTier(localTier);
      setRegistrationId(null);
      setStep(3);
    } finally {
      setManualSubmitting(false);
    }
  };

  // Submit contact details → show pricing
  const handleContactSubmit = () => {
    if (!contactName.trim() || !contactRole || !contactEmail.trim()) return;
    setStep(4);
  };

  // Final CTA — verified-IMO leads go to the Stripe checkout flow. Manual
  // entries (no registrationId yet) fall back to the waitlist "you're on the
  // list" screen exactly as before.
  const handleContinueToCheckout = () => {
    if (!registrationId) {
      sendLead('demo');
      return;
    }
    navigate('/checkout', {
      state: {
        vesselRegistrationId: registrationId,
        verifiedVessel,
        pricingTier,
        contact: {
          name: contactName.trim(),
          role: contactRole,
          email: contactEmail.trim(),
          phone: contactPhone.trim(),
        },
        willBeAdmin,
      },
    });
  };

  // The waitlist (and the demo request when there is no registration to check
  // out with) emails the lead to the Cargo inbox before saying so.
  const [listState, setListState] = useState('idle'); // idle | sending | failed
  const sendLead = async (kind) => {
    if (listState === 'sending') return;
    setListState('sending');
    const ok = await sendEnquiry({
      kind,
      name: contactName.trim(),
      email: contactEmail.trim(),
      phone: contactPhone.trim(),
      role: contactRole,
      vessel: verifiedVessel?.name || vesselName.trim(),
      length: verifiedVessel?.loa_metres ? `${verifiedVessel.loa_metres}m` : '',
      plan: pricingTier ? `${TIER_INFO[pricingTier].label}, £${TIER_INFO[pricingTier].price} a month` : '',
    });
    setListState(ok ? 'idle' : 'failed');
    if (ok) setStep(5);
  };
  const handleJoinWaitlist = () => sendLead('waitlist');

  // Each part of the form replaces the last, so bring its top back into view.
  const flow = useRef(null);
  const lastStep = useRef(step);
  useEffect(() => {
    if (lastStep.current === step) return;
    lastStep.current = step;
    flow.current?.scrollIntoView({ block: 'start' });
  }, [step]);

  const tierInfo = pricingTier ? TIER_INFO[pricingTier] : null;

  const boat = verifiedVessel?.name || vesselName;
  const stage = step < 3 ? 1 : step === 3 ? 2 : 3;
  // Lets Enter submit each part of the form, the same as pressing its button.
  const onEnter = (fn) => (e) => { e.preventDefault(); fn(); };

  return (
    <MarketingLayout>
      <PageHero tone="light" lines={['One price', 'per boat.']} mark="loop" figure="calm" note="not per person.">
        Every feature, for as many crew as you have. Nothing extra to add on. The only thing that changes the price is the length of the boat.
      </PageHero>

      <section className="sec">
        <div className="split split-form">
          <div className="pr-flow" ref={flow}>
            {step < 5 && <p className="pr-stage">{['Your boat', 'You', 'Your price'].map((l, n) => <span key={l} className={n + 1 === stage ? 'on' : ''} aria-current={n + 1 === stage ? 'step' : undefined}>{l}</span>)}</p>}

            {step === 1 && (
              <form className="fm" onSubmit={onEnter(handleStep1)}>
                <h2>Which boat are you on?</h2>
                <p>We look it up, then show you the price.</p>
                <Text id="vesselName" label="Vessel name" placeholder="e.g. Coral Ocean" value={vesselName} onChange={(e) => setVesselName(e.target.value)} />
                <Text id="imo" label="IMO number" hint="The 7-digit number on the vessel’s registration documents." inputMode="numeric" placeholder="e.g. 1012345" maxLength={7} value={imo} disabled={noImo} onChange={(e) => setImo(e.target.value.replace(/\D/g, ''))} />
                <label className="pr-check">
                  <input type="checkbox" checked={noImo} onChange={(e) => { setNoImo(e.target.checked); if (e.target.checked) { setImo(''); setVerifyError(null); } }} />
                  It doesn’t have an IMO number
                </label>
                {verifyError && (
                  <div className="fm-err" role="alert">
                    {verifyError}
                    {!noImo && <button type="button" className="pr-link" onClick={() => { setUsedManual(true); setVerifyError(null); setStep(2.5); }}>Enter the details yourself instead</button>}
                  </div>
                )}
                <button type="submit" className="btn" disabled={!vesselName.trim() || (!noImo && imo.trim().length !== 7)}>Find my boat</button>
              </form>
            )}

            {step === 1.5 && (
              <div className="fm" role="status">
                <h2>Looking for {vesselName}…</h2>
                <p>Checking the vessel registry for IMO {imo}.</p>
              </div>
            )}

            {step === 1.75 && existingTenantVessel && (
              <div className="fm">
                <h2>{existingTenantVessel.name} is already on Cargo.</h2>
                <p>IMO {existingTenantVessel.imo} is already registered. Log in to carry on, or get in touch if you think this is a mistake.</p>
                <div className="pr-acts">
                  <button type="button" className="btn" onClick={() => navigate('/login-authentication')}>Log in</button>
                  <button type="button" className="btn btn-line" onClick={() => navigate(`/contact?intent=support&vessel=${encodeURIComponent(existingTenantVessel.name || '')}`)}>Contact support</button>
                </div>
                <button type="button" className="pr-link" onClick={() => { setExistingTenantVessel(null); setStep(1); }}>Back</button>
              </div>
            )}

            {step === 2 && verifiedVessel && (
              <div className="fm">
                <h2>Is this your boat?</h2>
                <div className="pr-boat">
                  <b>{verifiedVessel.name}</b>
                  <dl>
                    {[['Length', `${verifiedVessel.loa_metres}m`], ['Type', verifiedVessel.type], ['Flag', verifiedVessel.flag], ['Built', verifiedVessel.year_built]].map(([k, v]) => (
                      <div key={k}><dt>{k}</dt><dd>{v || 'Not listed'}</dd></div>
                    ))}
                  </dl>
                </div>
                <div className="pr-acts">
                  <button type="button" className="btn" onClick={handleConfirmVessel}>Yes, that’s mine</button>
                  <button type="button" className="btn btn-line" onClick={() => setStep(1)}>No, go back</button>
                </div>
              </div>
            )}

            {step === 2.5 && (
              <form className="fm" onSubmit={onEnter(handleManualSubmit)}>
                <h2>Tell us about the boat.</h2>
                <p>No problem. Give us the basics and we’ll check the rest when we set you up.</p>
                <Text id="manualName" label="Vessel name" value={vesselName} onChange={(e) => setVesselName(e.target.value)} />
                <div className="fm-two">
                  <Text id="manualLoa" label="Length in metres" type="number" min="1" step="any" placeholder="e.g. 52" value={manualLoa} onChange={(e) => setManualLoa(e.target.value)} />
                  <Pick id="manualType" label="Type" placeholder="Select type" options={['Motor Yacht', 'Sailing Yacht', 'Explorer', 'Catamaran', 'Other']} value={manualType} onChange={(e) => setManualType(e.target.value)} />
                </div>
                <Text id="manualPort" label="Home port (optional)" placeholder="e.g. Antibes" value={manualPort} onChange={(e) => setManualPort(e.target.value)} />
                {manualError && <p className="fm-err" role="alert">{manualError}</p>}
                <button type="submit" className="btn" disabled={!manualLoa || !vesselName.trim() || manualSubmitting}>{manualSubmitting ? 'Saving…' : 'Continue'}</button>
                <button type="button" className="pr-link" onClick={() => setStep(1)}>Back</button>
              </form>
            )}

            {step === 3 && (
              <form className="fm" onSubmit={onEnter(handleContactSubmit)}>
                <h2>And who are you?</h2>
                <p>So we know who to talk to about {boat}.</p>
                <div className="fm-two">
                  <Text id="contactName" label="Your name" autoComplete="name" placeholder="e.g. Sarah Mitchell" value={contactName} onChange={(e) => setContactName(e.target.value)} />
                  <Pick id="contactRole" label="Your role on board" placeholder="Select role" options={['Captain', 'Chief Officer', 'Purser', 'Chief Stewardess', 'Chief Engineer', 'Other']} value={contactRole} onChange={(e) => setContactRole(e.target.value)} />
                </div>
                <div className="fm-two">
                  <Text id="contactEmail" label="Email" type="email" autoComplete="email" placeholder="e.g. sarah@vessel.com" value={contactEmail} onChange={(e) => setContactEmail(e.target.value)} />
                  <Text id="contactPhone" label="Phone (optional)" type="tel" autoComplete="tel" placeholder="e.g. +33 6 12 34 56 78" value={contactPhone} onChange={(e) => setContactPhone(e.target.value)} />
                </div>
                <fieldset className="pr-yn">
                  <legend className="fm-label">Will you be the one running Cargo on board?</legend>
                  <p className="fm-small">That person handles invites, billing and the vessel’s settings.</p>
                  <div>
                    {[[true, 'Yes'], [false, 'No']].map(([v, label]) => (
                      <button key={label} type="button" aria-pressed={willBeAdmin === v} onClick={() => setWillBeAdmin(v)}>{label}</button>
                    ))}
                  </div>
                  {!willBeAdmin && <p className="fm-small">No problem. You’ll be set as admin to get started, and we’ll remind you to hand it over to the right person.</p>}
                </fieldset>
                <button type="submit" className="btn" disabled={!contactName.trim() || !contactRole || !contactEmail.trim()}>Show me the price</button>
                <button type="button" className="pr-link" onClick={() => setStep(usedManual ? 2.5 : 2)}>Back</button>
              </form>
            )}

            {step === 4 && tierInfo && (
              <div className="fm">
                <p>{boat}, {verifiedVessel?.loa_metres}m</p>
                <p className="pr-price">£{tierInfo.price}<small>a month, for the whole boat</small></p>
                <p>{tierInfo.support}</p>
                <p><strong>Founding vessel rate.</strong> Join during the build phase and this price is locked in. You also get a direct say in what we build next.</p>
                <div className="pr-acts">
                  <button type="button" className="btn" disabled={listState === 'sending'} onClick={handleContinueToCheckout}>{registrationId ? 'Continue to checkout' : 'Book a demo'}</button>
                  <button type="button" className="btn btn-line" disabled={listState === 'sending'} onClick={handleJoinWaitlist}>{listState === 'sending' ? 'Sending…' : 'Join the waitlist'}</button>
                </div>
                {listState === 'failed' && (
                  <p role="alert" className="fm-err">That didn’t send. Please try again, or email <a href={`mailto:${EMAIL}`}>{EMAIL}</a>.</p>
                )}
              </div>
            )}

            {step === 5 && (
              <div className="fm" role="status">
                <h2>You’re on the list.</h2>
                <p>We’ll be in touch within 24 hours to book your demo and get {boat} set up on Cargo.</p>
                <Link to="/" className="pr-link">Back to the homepage</Link>
              </div>
            )}
          </div>

          <aside className="txt">
            <h2 className="pr-h">What you get</h2>
            <Included items={FEATURES} />
          </aside>
        </div>
      </section>

      <section className="sec sec-white">
        <div className="split">
          <h2>Why everyone gets everything</h2>
          <div className="txt">
            <p className="big">Cargo is there to replace the four or five separate systems most boats run on.</p>
            <p>If we put provisioning or guest profiles behind a dearer plan, a boat on the cheaper one is back to keeping spreadsheets alongside Cargo, and that defeats the point. A bigger boat has more crew, more guests and more stock to look after, so it pays more for the same thing.</p>
          </div>
        </div>
      </section>

      <section className="sec">
        <div className="faq-group">
          <h2>Before you ask</h2>
          <Questions items={PRICING_FAQ} />
        </div>
      </section>
    </MarketingLayout>
  );
};

export default PricingPage;
