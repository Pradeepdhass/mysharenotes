import { useMemo, useState } from 'react';
import { Link, Navigate, useNavigate } from 'react-router-dom';
import {
  AlertCircle,
  AlertTriangle,
  ArrowUpRight,
  CheckCircle2,
  Eye,
  EyeOff,
  Loader2,
  Lock,
  Mail,
  User,
} from 'lucide-react';
import toast from 'react-hot-toast';
import AuthLayout, { GoogleLogo } from '../components/AuthLayout';
import { getAuthErrorMessage, useAuth } from '../context/AuthContext';

function evaluatePassword(password) {
  const checks = [
    { id: 'length', label: 'At least 6 characters (8+ recommended)', passed: password.length >= 6 },
    { id: 'mixed', label: 'Letters and numbers', passed: /[A-Za-z]/.test(password) && /\d/.test(password) },
    { id: 'upper', label: 'Uppercase letter (A–Z)', passed: /[A-Z]/.test(password) },
    { id: 'symbol', label: 'Special character (!@#$…)', passed: /[^A-Za-z0-9]/.test(password) },
  ];

  let score = 0;
  if (password.length >= 6) score += 1;
  if (password.length >= 8) score += 1;
  if (/[A-Za-z]/.test(password) && /\d/.test(password)) score += 1;
  if (/[A-Z]/.test(password) || /[^A-Za-z0-9]/.test(password)) score += 1;
  if (password.length >= 10 && /[A-Z]/.test(password) && /[^A-Za-z0-9]/.test(password)) {
    score = 4;
  }

  const normalized = password.length === 0 ? 0 : Math.min(4, Math.max(1, score));
  const meta = [
    { label: '', tone: '' },
    { label: 'Weak', tone: 'weak' },
    { label: 'Fair', tone: 'fair' },
    { label: 'Good', tone: 'good' },
    { label: 'Strong', tone: 'strong' },
  ][normalized];

  return { checks, score: normalized, label: meta.label, tone: meta.tone };
}

export default function Register() {
  const { user, register, loginWithGoogle, isFirebaseConfigured } = useAuth();
  const navigate = useNavigate();

  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [acceptedTerms, setAcceptedTerms] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [capsLockOn, setCapsLockOn] = useState(false);
  const [legalModal, setLegalModal] = useState(null);
  const [errors, setErrors] = useState({});
  const [formError, setFormError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [googleLoading, setGoogleLoading] = useState(false);

  const strength = useMemo(() => evaluatePassword(password), [password]);
  const passwordsMatch = confirmPassword.length > 0 && confirmPassword === password;

  if (user) {
    return <Navigate to="/" replace />;
  }

  const busy = submitting || googleLoading;

  const handlePasswordKey = (event) => {
    if (typeof event.getModifierState === 'function') {
      setCapsLockOn(event.getModifierState('CapsLock'));
    }
  };

  const validate = () => {
    const nextErrors = {};

    if (!fullName.trim()) {
      nextErrors.fullName = 'Full name is required.';
    } else if (fullName.trim().length < 2) {
      nextErrors.fullName = 'Full name must be at least 2 characters.';
    }

    if (!email.trim()) {
      nextErrors.email = 'Email address is required.';
    } else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      nextErrors.email = 'Please enter a valid email address.';
    }

    if (!password) {
      nextErrors.password = 'Password is required.';
    } else if (password.length < 6) {
      nextErrors.password = 'Password must be at least 6 characters.';
    } else if (!/(?=.*[A-Za-z])(?=.*\d)/.test(password)) {
      nextErrors.password = 'Password must include at least one letter and one number.';
    }

    if (!confirmPassword) {
      nextErrors.confirmPassword = 'Please confirm your password.';
    } else if (confirmPassword !== password) {
      nextErrors.confirmPassword = 'Passwords do not match.';
    }

    if (!acceptedTerms) {
      nextErrors.terms = 'Please agree to the Terms of Service and Privacy Policy.';
    }

    setErrors(nextErrors);
    return Object.keys(nextErrors).length === 0;
  };

  const handleSubmit = async (event) => {
    event.preventDefault();
    setFormError('');
    if (!validate()) return;

    setSubmitting(true);
    try {
      const result = await register(fullName, email, password);
      if (result?.verificationSent) {
        toast.success('Account created! Please verify your email from your inbox.');
      } else {
        toast.success('Account created! Welcome to NoteNest.');
      }
      navigate('/', { replace: true });
    } catch (error) {
      const message = getAuthErrorMessage(error);
      setFormError(message);
      toast.error(message);
    } finally {
      setSubmitting(false);
    }
  };

  const handleGoogleSignUp = async () => {
    setFormError('');
    setGoogleLoading(true);
    try {
      await loginWithGoogle(true);
      toast.success('Welcome to NoteNest!');
      navigate('/', { replace: true });
    } catch (error) {
      if (error?.code !== 'auth/popup-closed-by-user') {
        const message = getAuthErrorMessage(error);
        setFormError(message);
        toast.error(message);
      }
    } finally {
      setGoogleLoading(false);
    }
  };

  return (
    <AuthLayout
      legalModal={legalModal}
      onOpenLegal={setLegalModal}
      onCloseLegal={() => setLegalModal(null)}
    >
      <div className="auth-heading">
        <h1>Create your account</h1>
        <p>Start organizing your thoughts for free.</p>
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
          <label htmlFor="register-name">Full Name</label>
          <div className={`input-wrapper ${errors.fullName ? 'has-error' : ''}`}>
            <User size={18} className="input-icon" aria-hidden="true" />
            <input
              id="register-name"
              type="text"
              autoComplete="name"
              autoFocus
              placeholder="Alex Morgan"
              disabled={busy}
              value={fullName}
              onChange={(e) => {
                setFullName(e.target.value);
                if (errors.fullName) setErrors((prev) => ({ ...prev, fullName: '' }));
                if (formError) setFormError('');
              }}
            />
          </div>
          {errors.fullName && <p className="field-error">{errors.fullName}</p>}
        </div>

        <div className="form-group">
          <label htmlFor="register-email">Email Address</label>
          <div className={`input-wrapper ${errors.email ? 'has-error' : ''}`}>
            <Mail size={18} className="input-icon" aria-hidden="true" />
            <input
              id="register-email"
              type="email"
              autoComplete="email"
              placeholder="you@example.com"
              disabled={busy}
              value={email}
              onChange={(e) => {
                setEmail(e.target.value);
                if (errors.email) setErrors((prev) => ({ ...prev, email: '' }));
                if (formError) setFormError('');
              }}
            />
          </div>
          {errors.email && <p className="field-error">{errors.email}</p>}
        </div>

        <div className="form-group">
          <label htmlFor="register-password">Password</label>
          <div className={`input-wrapper ${errors.password ? 'has-error' : ''}`}>
            <Lock size={18} className="input-icon" aria-hidden="true" />
            <input
              id="register-password"
              type={showPassword ? 'text' : 'password'}
              autoComplete="new-password"
              placeholder="Create a strong password"
              disabled={busy}
              value={password}
              onKeyDown={handlePasswordKey}
              onKeyUp={handlePasswordKey}
              onBlur={() => setCapsLockOn(false)}
              onChange={(e) => {
                setPassword(e.target.value);
                if (errors.password) setErrors((prev) => ({ ...prev, password: '' }));
                if (formError) setFormError('');
              }}
            />
            <button
              type="button"
              className="password-toggle"
              onClick={() => setShowPassword((prev) => !prev)}
              aria-label={showPassword ? 'Hide password' : 'Show password'}
              tabIndex={-1}
            >
              {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
            </button>
          </div>

          {capsLockOn && (
            <p className="field-hint field-hint-warning" role="status">
              <ArrowUpRight size={14} aria-hidden="true" />
              Caps Lock is turned on
            </p>
          )}

          {password.length > 0 && (
            <div className="password-strength" aria-live="polite">
              <div className="strength-bars" aria-hidden="true">
                {[1, 2, 3, 4].map((level) => (
                  <span
                    key={level}
                    className={`strength-bar ${
                      strength.score >= level ? `is-filled strength-${strength.tone}` : ''
                    }`}
                  />
                ))}
              </div>
              <div className="strength-meta">
                <span>
                  Use 6+ chars with letters &amp; numbers
                  {strength.checks[2].passed && strength.checks[3].passed ? '' : ' (A–Z, !@# recommended)'}
                </span>
                <span className={`strength-label strength-${strength.tone}`}>
                  {strength.label}
                </span>
              </div>
            </div>
          )}

          {errors.password && <p className="field-error">{errors.password}</p>}
        </div>

        <div className="form-group">
          <label htmlFor="register-confirm-password">Confirm Password</label>
          <div
            className={`input-wrapper ${
              errors.confirmPassword ? 'has-error' : passwordsMatch ? 'is-valid' : ''
            }`}
          >
            <Lock size={18} className="input-icon" aria-hidden="true" />
            <input
              id="register-confirm-password"
              type={showConfirmPassword ? 'text' : 'password'}
              autoComplete="new-password"
              placeholder="Re-enter your password"
              disabled={busy}
              value={confirmPassword}
              onKeyDown={handlePasswordKey}
              onKeyUp={handlePasswordKey}
              onBlur={() => setCapsLockOn(false)}
              onChange={(e) => {
                setConfirmPassword(e.target.value);
                if (errors.confirmPassword) {
                  setErrors((prev) => ({ ...prev, confirmPassword: '' }));
                }
                if (formError) setFormError('');
              }}
            />
            {passwordsMatch && (
              <CheckCircle2 size={18} className="input-valid-icon" aria-label="Passwords match" />
            )}
            <button
              type="button"
              className="password-toggle"
              onClick={() => setShowConfirmPassword((prev) => !prev)}
              aria-label={showConfirmPassword ? 'Hide confirm password' : 'Show confirm password'}
              tabIndex={-1}
            >
              {showConfirmPassword ? <EyeOff size={18} /> : <Eye size={18} />}
            </button>
          </div>
          {errors.confirmPassword && <p className="field-error">{errors.confirmPassword}</p>}
        </div>

        <div className="form-group">
          <label className="auth-checkbox auth-checkbox-terms" htmlFor="register-terms">
            <input
              id="register-terms"
              type="checkbox"
              checked={acceptedTerms}
              disabled={busy}
              onChange={(e) => {
                setAcceptedTerms(e.target.checked);
                if (errors.terms) setErrors((prev) => ({ ...prev, terms: '' }));
              }}
            />
            <span>
              I agree to the{' '}
              <button
                type="button"
                className="auth-text-btn"
                onClick={() => setLegalModal('terms')}
              >
                Terms of Service
              </button>{' '}
              and{' '}
              <button
                type="button"
                className="auth-text-btn"
                onClick={() => setLegalModal('privacy')}
              >
                Privacy Policy
              </button>
            </span>
          </label>
          {errors.terms && <p className="field-error">{errors.terms}</p>}
        </div>

        <button type="submit" className="btn btn-primary auth-submit" disabled={busy}>
          {submitting ? (
            <>
              <Loader2 size={18} className="spin" />
              Creating account...
            </>
          ) : (
            'Create Account'
          )}
        </button>
      </form>

      <div className="auth-divider" role="separator">
        <span>or</span>
      </div>

      <button
        type="button"
        className="auth-social-btn"
        onClick={handleGoogleSignUp}
        disabled={busy || !isFirebaseConfigured}
      >
        {googleLoading ? <Loader2 size={18} className="spin" /> : <GoogleLogo />}
        <span>{googleLoading ? 'Connecting to Google...' : 'Continue with Google'}</span>
      </button>

      <p className="auth-footer">
        Already have an account? <Link to="/login">Sign in</Link>
      </p>
    </AuthLayout>
  );
}
