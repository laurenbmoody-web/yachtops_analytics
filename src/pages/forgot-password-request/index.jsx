import { publicOrigin } from '../../lib/native/platform';
import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { supabase } from '../../lib/supabaseClient';
import { showToast } from '../../utils/toast';
import AuthShell, { AuthField } from '../login/AuthShell';

const ForgotPasswordRequest = () => {
  const [email, setEmail] = useState('');
  const [error, setError] = useState('');
  const [success, setSuccess] = useState(false);
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (e) => {
    e?.preventDefault();
    setError('');
    setSuccess(false);
    setLoading(true);

    // Validate email
    if (!email || !email?.trim()) {
      setError('Please enter your email address');
      setLoading(false);
      return;
    }

    try {
      // Public origin (not location.origin) so the email link also works from the app
      const redirectTo = `${publicOrigin()}/reset-password`;

      console.log('Sending password reset email with redirectTo:', redirectTo);

      const { error: resetError } = await supabase?.auth?.resetPasswordForEmail(
        email?.trim(),
        {
          redirectTo
        }
      );

      if (resetError) {
        throw resetError;
      }

      // Show success message (no account enumeration)
      setSuccess(true);
      setEmail('');
      showToast('If an account exists, we\'ve sent a reset link.', 'success');
    } catch (err) {
      console.error('Password reset error:', err);
      setError(err?.message || 'Failed to send reset link. Please try again.');
      showToast(err?.message || 'Failed to send reset link', 'error');
    } finally {
      setLoading(false);
    }
  };

  return (
    <AuthShell lines={['It happens.', 'Start again.']} photo="engineer" title="Forgotten your password?" lead="Enter your email and we’ll send you a link to set a new one." error={error}>
      {success && (
        <p className="cl-done" role="status">
          <strong>Check your email for the link.</strong> Open it on this device, in this browser. If nothing arrives, check your spam folder.
        </p>
      )}
      <form className="cl-form" onSubmit={handleSubmit}>
        <AuthField id="email" label="Email" type="email" autoComplete="email" placeholder="you@vessel.com" value={email} onChange={(e) => setEmail(e?.target?.value)} disabled={loading} required />
        <button type="submit" className="cl-submit" disabled={loading}>{loading ? 'Sending…' : 'Send the link'}</button>
      </form>
      <div className="cl-card-foot"><p className="cl-foot-primary"><Link to="/login" className="cl-link-under">Back to log in</Link></p></div>
    </AuthShell>
  );
};

export default ForgotPasswordRequest;
