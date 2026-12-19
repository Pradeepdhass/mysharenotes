import { useEffect, useState } from 'react';
import { Link, Navigate, useLocation } from 'react-router-dom';
import {
  AlertCircle,
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  KeyRound,
  Loader2,
  Mail,
  RefreshCw,
} from 'lucide-react';
import toast from 'react-hot-toast';
import AuthLayout from '../components/AuthLayout';
import { getAuthErrorMessage, useAuth } from '../context/AuthContext';

const RESEND_COOLDOWN_SECONDS = 60;

export default function ForgotPassword() {
  const { user, resetPassword, isFirebaseConfigured } = useAuth();
  const location = useLocation();
  const initialEmail =
    typeof location.state?.email === 'string' ? location.state.email : '';

  const [email, setEmail] = useState(initialEmail);
  const [error, setError] = useState('');
  const [formError, setFormError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [sentTo, setSentTo] = useState('');
  const [cooldown, setCooldown] = useState(0);

  useEffect(() => {
    if (cooldown <= 0) return undefined;
    const timer = window.setInterval(() => {
      setCooldown((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [cooldown]);

  if (user) {
    return <Navigate to="/" replace />;
  }

  const validateEmail = (value) => {
    const cleaned = value.trim();
    if (!cleaned) return 'Email address is required.';
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleaned)) {
      return 'Please enter a valid email address.';
    }
    return '';
  };

  const sendReset = async (targetEmail, isResend = false) => {
    setFormError('');
    setSubmitting(true);
    try {
      await resetPassword(targetEmail);
      setSentTo(targetEmail.trim());
      setCooldown(RESEND_COOLDOWN_SECONDS);
      toast.success(
        isResend ? 'Password reset link resent!' : 'Check your inbox for the reset link.'
      );
    } catch (err) {
      const message = getAuthErrorMessage(err);
      setFormError(message);
      toast.error(message);
    } finally {
      setSubmitting(false);
    }
  };

  const handleSubmit = async (event) => {
    event.preventDefault();
    const validationError = validateEmail(email);
    setError(validationError);
    if (validationError) return;
    await sendReset(email, false);
  };

  const handleResend = async () => {
    if (!sentTo || cooldown > 0 || submitting) return;
    await sendReset(sentTo, true);
  };

  const handleChangeEmail = () => {
    setSentTo('');
    setFormError('');
    setError('');
  };

  return (
    <AuthLayout>
      {sentTo ? (
        <div className="auth-status-view">
          <div className="auth-status-icon auth-status-success" aria-hidden="true">
            <CheckCircle2 size={30} />
          </div>

          <div className="auth-heading auth-heading-center">
            <h1>Check your email</h1>
            <p>
              If an account exists for <strong className="auth-email-pill">{sentTo}</strong>,
              we&apos;ve sent instructions to reset your password.
            </p>
          </div>

          <ul className="auth-tips">
            <li>Check your spam, junk, or promotions folder if it doesn&apos;t arrive.</li>
            <li>For your security, the reset link expires automatically after a short time.</li>
          </ul>

          {formError && (
            <div className="auth-alert auth-alert-error" role="alert">
              <AlertCircle size={18} aria-hidden="true" />
              <span>{formError}</span>
            </div>
          )}

          <div className="auth-status-actions">
            <Link to="/login" className="btn btn-primary auth-submit">
              <ArrowLeft size={17} />
              Back to Sign In
            </Link>

            <button
              type="button"
              className="btn btn-secondary auth-submit"
              onClick={handleResend}
              disabled={cooldown > 0 || submitting}
            >
              {submitting ? (
                <>
                  <Loader2 size={17} className="spin" />
                  Resending...
                </>
              ) : (
                <>
                  <RefreshCw size={16} />
                  {cooldown > 0 ? `Resend link in ${cooldown}s` : 'Resend reset link'}
                </>
              )}
            </button>

            <button
              type="button"
              className="auth-text-btn auth-change-email"
              onClick={handleChangeEmail}
            >
              Use a different email address
            </button>
          </div>
        </div>
      ) : (
        <>
          <div className="auth-icon-badge" aria-hidden="true">
            <KeyRound size={22} />
          </div>

          <div className="auth-heading">
            <h1>Reset your password</h1>
            <p>
              Enter the email address linked to your account and we&apos;ll send you a secure
              reset link.
            </p>
          </div>

          {!isFirebaseConfigured && (
            <div className="auth-warning" role="alert">
              <AlertTriangle size={18} />
              <span>
                Firebase credentials are not configured yet. Copy <code>.env.example</code> to{' '}
                <code>.env</code> and add your Firebase keys.
              </span>
            </div>
          )}

          {formError && (
            <div className="auth-alert auth-alert-error" role="alert">
              <AlertCircle size={18} aria-hidden="true" />
              <span>{formError}</span>
            </div>
          )}

          <form className="auth-form" onSubmit={handleSubmit} noValidate>
            <div className="form-group">
              <label htmlFor="forgot-email">Email Address</label>
              <div className={`input-wrapper ${error ? 'has-error' : ''}`}>
                <Mail size={18} className="input-icon" aria-hidden="true" />
                <input
                  id="forgot-email"
                  type="email"
                  autoComplete="email"
                  autoFocus
                  placeholder="you@example.com"
                  disabled={submitting}
                  value={email}
                  onChange={(e) => {
                    setEmail(e.target.value);
                    if (error) setError('');
                    if (formError) setFormError('');
                  }}
                />
              </div>
              {error && <p className="field-error">{error}</p>}
            </div>

            <button
              type="submit"
              className="btn btn-primary auth-submit"
              disabled={submitting || !isFirebaseConfigured}
            >
              {submitting ? (
                <>
                  <Loader2 size={18} className="spin" />
                  Sending reset link...
                </>
              ) : (
                'Send Reset Link'
              )}
            </button>
          </form>

          <p className="auth-footer">
            <Link to="/login" className="auth-back-link">
              <ArrowLeft size={16} aria-hidden="true" />
              Back to Sign In
            </Link>
          </p>
        </>
      )}
    </AuthLayout>
  );
}
