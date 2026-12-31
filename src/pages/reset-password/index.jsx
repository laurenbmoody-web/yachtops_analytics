import React, { useState, useEffect } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { supabase } from '../../lib/supabaseClient';
import { showToast } from '../../utils/toast';
import AuthShell, { AuthField } from '../login/AuthShell';

const ResetPassword = () => {
  const navigate = useNavigate();
  const [firstName, setFirstName] = useState('');
  const [surname, setSurname] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState(false);
  const [sessionValid, setSessionValid] = useState(null);
  const [checkingSession, setCheckingSession] = useState(true);

  // Check for recovery session on mount (implicit flow - NO exchangeCodeForSession)
  useEffect(() => {
    checkRecoverySession();
  }, []);

  const checkRecoverySession = async () => {
    try {
      console.log('RESET_PASSWORD: Checking for recovery session (implicit flow)');
      
      // Call getSession - Supabase auto-handles token exchange in implicit flow
      const { data: { session }, error: sessionError } = await supabase?.auth?.getSession();
      
      if (sessionError) {
        console.error('RESET_PASSWORD: Error getting session:', sessionError);
        setSessionValid(false);
        setCheckingSession(false);
        return;
      }
      
      // Session must exist for reset to work
      if (session) {
        console.log('RESET_PASSWORD: Valid recovery session found');
        setSessionValid(true);
      } else {
        console.log('RESET_PASSWORD: No valid recovery session');
        setSessionValid(false);
      }
      
    } catch (err) {
      console.error('RESET_PASSWORD: Error checking session:', err);
      setSessionValid(false);
    } finally {
      setCheckingSession(false);
    }
  };

  const handleSubmit = async (e) => {
    e?.preventDefault();
    setError('');
    setLoading(true);

    // Validate all fields
    if (!firstName?.trim() || !surname?.trim() || !newPassword || !confirmPassword) {
      setError('Please fill in all fields');
      setLoading(false);
      return;
    }

    // Validate password minimum 8 characters
    if (newPassword?.length < 8) {
      setError('Password must be at least 8 characters long');
      setLoading(false);
      return;
    }

    // Validate password match
    if (newPassword !== confirmPassword) {
      setError('Passwords do not match');
      setLoading(false);
      return;
    }

    try {
      console.log('RESET_PASSWORD: Updating password via updateUser');
      
      // Update password
      const { error: updateError } = await supabase?.auth?.updateUser({
        password: newPassword
      });

      if (updateError) {
        console.error('RESET_PASSWORD: Update error', updateError);
        throw updateError;
      }

      // Get current user ID
      const { data: { user }, error: userError } = await supabase?.auth?.getUser();
      
      if (userError || !user) {
        console.error('RESET_PASSWORD: Error getting user:', userError);
        throw new Error('Failed to get user information');
      }

      // Update profiles.full_name
      const fullName = `${firstName?.trim()} ${surname?.trim()}`;
      const { error: profileError } = await supabase?.from('profiles')?.update({ full_name: fullName })?.eq('id', user?.id);

      if (profileError) {
        console.error('RESET_PASSWORD: Profile update error', profileError);
        // Don't throw - password was updated successfully
        console.warn('Password updated but profile update failed');
      }

      console.log('RESET_PASSWORD: Password and profile updated successfully');
      setSuccess(true);
      showToast('Password updated successfully', 'success');
      
      // Redirect to login after 2 seconds
      setTimeout(() => {
        navigate('/login-authentication');
      }, 2000);
    } catch (err) {
      console.error('RESET_PASSWORD: Error', err);
      setError(err?.message || 'Failed to update password. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  if (checkingSession) {
    return (
      <div id="cargo-login-root" className="cl-is-loading">
        <div className="cl-spinner" role="status" aria-label="Checking your link" />
      </div>
    );
  }

  const shell = { lines: ['Fresh start.', 'New one.'], photo: 'towelpile' };

  if (sessionValid === false) {
    return (
      <AuthShell {...shell} title="That link has run out." lead="It’s either expired or already been used. Ask for a new one and we’ll email it to you.">
        <button type="button" className="cl-submit" onClick={() => navigate('/forgot-password')}>Send me a new link</button>
        <div className="cl-card-foot"><p className="cl-foot-primary"><Link to="/login" className="cl-link-under">Back to log in</Link></p></div>
      </AuthShell>
    );
  }

  if (success) {
    return (
      <AuthShell {...shell} title="Password changed." lead="Taking you to log in…">
        <div className="cl-spinner" role="status" aria-label="Loading" />
      </AuthShell>
    );
  }

  return (
    <AuthShell {...shell} title="Set a new password" error={error}>
      <form className="cl-form" onSubmit={handleSubmit}>
        <AuthField id="firstName" label="First name" type="text" autoComplete="given-name" placeholder="Your first name" value={firstName} onChange={(e) => setFirstName(e?.target?.value)} disabled={loading} required />
        <AuthField id="surname" label="Surname" type="text" autoComplete="family-name" placeholder="Your surname" value={surname} onChange={(e) => setSurname(e?.target?.value)} disabled={loading} required />
        <AuthField id="newPassword" label="New password" type="password" autoComplete="new-password" placeholder="At least 8 characters" value={newPassword} onChange={(e) => setNewPassword(e?.target?.value)} disabled={loading} required />
        <AuthField id="confirmPassword" label="Confirm password" type="password" autoComplete="new-password" placeholder="Type it again" value={confirmPassword} onChange={(e) => setConfirmPassword(e?.target?.value)} disabled={loading} required />
        <button type="submit" className="cl-submit" disabled={loading}>{loading ? 'Saving…' : 'Save new password'}</button>
      </form>
      <div className="cl-card-foot"><p className="cl-foot-primary"><Link to="/login" className="cl-link-under">Back to log in</Link></p></div>
    </AuthShell>
  );
};

export default ResetPassword;
