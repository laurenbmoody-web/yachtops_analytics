import React, { useState, useEffect } from 'react';
import { useNavigate, Link, useSearchParams } from 'react-router-dom';
import { supabase } from '../../lib/supabaseClient';
import AuthShell, { AuthField } from '../login/AuthShell';

const CATEGORY_OPTIONS = [
  'Food & Produce', 'Beverages & Wine', 'Technical & Marine',
  'Linen & Uniforms', 'Flowers & Décor', 'Cleaning & Supplies', 'Other',
];

const SupplierSignup = () => {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();

  const [companyName, setCompanyName] = useState('');
  const [contactName, setContactName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [ports, setPorts] = useState('');
  const [selectedCategories, setSelectedCategories] = useState([]);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [success, setSuccess] = useState(false);

  // Pre-fill from claim flow query params
  useEffect(() => {
    const emailParam = searchParams.get('email');
    const nameParam = searchParams.get('name');
    if (emailParam) setEmail(decodeURIComponent(emailParam));
    if (nameParam) setCompanyName(decodeURIComponent(nameParam));
  }, [searchParams]);

  const toggleCategory = (cat) => {
    setSelectedCategories(prev =>
      prev.includes(cat) ? prev.filter(c => c !== cat) : [...prev, cat]
    );
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');

    if (!companyName.trim()) { setError('Company name is required.'); return; }
    if (!contactName.trim()) { setError('Your name is required.'); return; }
    if (!email.trim()) { setError('Email is required.'); return; }
    if (password.length < 6) { setError('Password must be at least 6 characters.'); return; }
    if (password !== confirmPassword) { setError('Passwords do not match.'); return; }

    setLoading(true);

    try {
      // 1. Create auth user with supplier metadata
      const { data: authData, error: authError } = await supabase.auth.signUp({
        email: email.trim(),
        password,
        options: {
          data: {
            full_name: contactName.trim(),
            user_type: 'supplier',
          },
        },
      });

      if (authError) {
        setError(authError.message || 'Failed to create account. Please try again.');
        setLoading(false);
        return;
      }

      if (!authData?.user) {
        setError('Account creation failed. Please try again.');
        setLoading(false);
        return;
      }

      const portList = ports.split(',').map(p => p.trim()).filter(Boolean);

      // 2. Create supplier_profiles + contacts via Netlify function (uses service
      //    role key so it works even before email confirmation grants a session).
      const profileRes = await fetch('/.netlify/functions/create-supplier-profile', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userId: authData.user.id,
          companyName: companyName.trim(),
          contactName: contactName.trim(),
          email: email.trim(),
          phone: phone.trim() || null,
          ports: portList,
          categories: selectedCategories,
        }),
      });

      const profileJson = await profileRes.json();
      if (!profileRes.ok || !profileJson.ok) {
        console.error('[SUPPLIER_SIGNUP] Profile function error:', profileJson);
        setError('Account created but profile setup failed. Please contact support.');
        setLoading(false);
        return;
      }

      // Metadata is updated by the function; nothing more needed on the client.

      setSuccess(true);

      // If email confirmation is off, navigate directly
      const session = authData.session;
      if (session) {
        setTimeout(() => navigate('/supplier/dashboard', { replace: true }), 1500);
      }

    } catch (err) {
      console.error('[SUPPLIER_SIGNUP] Error:', err);
      setError(err?.message || 'Signup failed. Please try again.');
      setLoading(false);
    }
  };

  const shell = { lines: ['Your clients,', 'a click away.'], photo: 'galley' };

  if (success) {
    return (
      <AuthShell {...shell} title="You’re in." lead="Check your email to confirm your account, then log in to your supplier portal.">
        <Link to="/supplier/login" className="cl-submit" style={{ textDecoration: 'none' }}>Go to log in</Link>
      </AuthShell>
    );
  }

  return (
    <AuthShell {...shell} wide title="Create your supplier account" lead="Receive and manage orders from superyachts. It’s free." error={error}>
      <form className="cl-form" onSubmit={handleSubmit}>
        <div className="cl-pair">
          <AuthField id="companyName" label="Company name" placeholder="Maison Provence" value={companyName} onChange={(e) => setCompanyName(e.target.value)} disabled={loading} type="text" autoComplete="organization" required />
          <AuthField id="contactName" label="Your name" placeholder="Luca Moreau" value={contactName} onChange={(e) => setContactName(e.target.value)} disabled={loading} type="text" autoComplete="name" required />
        </div>
        <div className="cl-pair">
          <AuthField id="email" label="Email" placeholder="you@supplier.com" value={email} onChange={(e) => setEmail(e.target.value)} disabled={loading} type="email" autoComplete="email" required />
          <AuthField id="phone" label="Phone (optional)" placeholder="+33 4 93 …" value={phone} onChange={(e) => setPhone(e.target.value)} disabled={loading} type="tel" autoComplete="tel" />
        </div>
        <div className="cl-pair">
          <AuthField id="password" label="Password" placeholder="At least 6 characters" value={password} onChange={(e) => setPassword(e.target.value)} disabled={loading} type="password" autoComplete="new-password" required />
          <AuthField id="confirmPassword" label="Confirm password" placeholder="Type it again" value={confirmPassword} onChange={(e) => setConfirmPassword(e.target.value)} disabled={loading} type="password" autoComplete="new-password" required />
        </div>
        <AuthField id="ports" label="Base ports (optional)" placeholder="Antibes, Cannes, Monaco" value={ports} onChange={(e) => setPorts(e.target.value)} disabled={loading} type="text" />
        <fieldset className="cl-supplies" disabled={loading}>
          <legend className="cl-label">What do you supply? (optional)</legend>
          <div>
            {CATEGORY_OPTIONS.map((cat) => (
              <label key={cat}><input type="checkbox" checked={selectedCategories.includes(cat)} onChange={() => toggleCategory(cat)} />{cat}</label>
            ))}
          </div>
        </fieldset>
        <button type="submit" className="cl-submit" disabled={loading}>{loading ? 'Creating account…' : 'Create account'}</button>
      </form>
      <div className="cl-card-foot">
        <p className="cl-foot-primary">Already have an account? <Link to="/supplier/login" className="cl-link-under">Log in</Link></p>
        <p className="cl-foot-secondary">By signing up you agree to Cargo’s <Link to="/terms" style={{ textDecoration: 'underline' }}>Terms of Service</Link> and <Link to="/privacy" style={{ textDecoration: 'underline' }}>Privacy Policy</Link>.</p>
      </div>
    </AuthShell>
  );
};

export default SupplierSignup;
