import { useState } from 'react';
import { Link, Navigate, useNavigate } from 'react-router-dom';
import {
  AlertCircle,
  AlertTriangle,
  ArrowUpRight,
  Eye,
  EyeOff,
  Loader2,
  Lock,
  Mail,
} from 'lucide-react';
import toast from 'react-hot-toast';
import AuthLayout, { GoogleLogo } from '../components/AuthLayout';
import { getAuthErrorMessage, useAuth } from '../context/AuthContext';

export default function Login() {
  const { user, login, loginWithGoogle, isFirebaseConfigured } = useAuth();
  const navigate = useNavigate();

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [rememberMe, setRememberMe] = useState(true);
  const [showPassword, setShowPassword] = useState(false);
  const [capsLockOn, setCapsLockOn] = useState(false);
  const [errors, setErrors] = useState({});
  const [formError, setFormError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [googleLoading, setGoogleLoading] = useState(false);

  if (user) {
    return <Navigate to="/" replace />;
  }

  const busy = submitting || googleLoading;

  const validate = () => {
    const nextErrors = {};
    if (!email.trim()) {
      nextErrors.email = 'Email address is required.';
    } else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      nextErrors.email = 'Please enter a valid email address.';
    }

    if (!password) {
      nextErrors.password = 'Password is required.';
    } else if (password.length < 6) {
      nextErrors.password = 'Password must be at least 6 characters.';
    }

    setErrors(nextErrors);
    return Object.keys(nextErrors).length === 0;
  };

  const handlePasswordKey = (event) => {
    if (typeof event.getModifierState === 'function') {
      setCapsLockOn(event.getModifierState('CapsLock'));
    }
  };

  const handleSubmit = async (event) => {
    event.preventDefault();
    setFormError('');
    if (!validate()) return;

    setSubmitting(true);
    try {
      await login(email, password, rememberMe);
      toast.success('Welcome back to NoteNest!');
      navigate('/', { replace: true });
    } catch (error) {
      const message = getAuthErrorMessage(error);
      setFormError(message);
      toast.error(message);
    } finally {
      setSubmitting(false);
    }
  };

  const handleGoogleSignIn = async () => {
    setFormError('');
    setGoogleLoading(true);
    try {
      await loginWithGoogle(rememberMe);
      toast.success('Signed in with Google!');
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
    <AuthLayout showInstallButton>
      <div className="auth-heading">
        <h1>Sign in to NoteNest</h1>
        <p>Enter your credentials to access your synced notes.</p>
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
          <label htmlFor="login-email">Email Address</label>
          <div className={`input-wrapper ${errors.email ? 'has-error' : ''}`}>
            <Mail size={18} className="input-icon" aria-hidden="true" />
            <input
              id="login-email"
              type="email"
              autoComplete="email"
              autoFocus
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
          <div className="form-label-row">
            <label htmlFor="login-password">Password</label>
            <Link
              to="/forgot-password"
              state={{ email: email.trim() }}
              className="auth-inline-link"
            >
              Forgot password?
            </Link>
          </div>
          <div className={`input-wrapper ${errors.password ? 'has-error' : ''}`}>
            <Lock size={18} className="input-icon" aria-hidden="true" />
            <input
              id="login-password"
              type={showPassword ? 'text' : 'password'}
              autoComplete="current-password"
              placeholder="Enter your password"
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
          {errors.password && <p className="field-error">{errors.password}</p>}
        </div>

        <div className="auth-options-row">
          <label className="auth-checkbox" htmlFor="login-remember">
            <input
              id="login-remember"
              type="checkbox"
              checked={rememberMe}
              disabled={busy}
              onChange={(e) => setRememberMe(e.target.checked)}
            />
            <span>Remember me on this device</span>
          </label>
        </div>

        <button type="submit" className="btn btn-primary auth-submit" disabled={busy}>
          {submitting ? (
            <>
              <Loader2 size={18} className="spin" />
              Signing in...
            </>
          ) : (
            'Sign In'
          )}
        </button>
      </form>

      <div className="auth-divider" role="separator">
        <span>or</span>
      </div>

      <button
        type="button"
        className="auth-social-btn"
        onClick={handleGoogleSignIn}
        disabled={busy || !isFirebaseConfigured}
      >
        {googleLoading ? <Loader2 size={18} className="spin" /> : <GoogleLogo />}
        <span>{googleLoading ? 'Connecting to Google...' : 'Continue with Google'}</span>
      </button>

      <p className="auth-footer">
        New to NoteNest? <Link to="/register">Create a free account</Link>
      </p>
    </AuthLayout>
  );
}
