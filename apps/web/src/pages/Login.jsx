import { useState } from 'react';
import { Link, Navigate, useNavigate } from 'react-router-dom';
import { Download, Eye, EyeOff, Loader2, Lock, Mail, NotebookPen, AlertTriangle } from 'lucide-react';
import toast from 'react-hot-toast';
import { usePwaInstall } from '@notenest/shared/hooks/usePwaInstall';
import { getAuthErrorMessage, useAuth } from '../context/AuthContext';

export default function Login() {
  const { user, login, isFirebaseConfigured } = useAuth();
  const { canInstall, promptInstall } = usePwaInstall();
  const navigate = useNavigate();

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [errors, setErrors] = useState({});
  const [submitting, setSubmitting] = useState(false);

  if (user) {
    return <Navigate to="/" replace />;
  }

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

  const handleSubmit = async (event) => {
    event.preventDefault();
    if (!validate()) return;

    setSubmitting(true);
    try {
      await login(email, password);
      toast.success('Welcome back to NoteNest!');
      navigate('/', { replace: true });
    } catch (error) {
      toast.error(getAuthErrorMessage(error));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="auth-page">
      <div className="auth-container">
        <div className="auth-card">
          <div className="auth-brand">
            <div className="auth-logo" aria-hidden="true">
              <NotebookPen size={26} />
            </div>
            <div>
              <h1 className="auth-title">NoteNest</h1>
              <p className="auth-tagline">Your Thoughts. Organized. Anywhere.</p>
            </div>
          </div>

          <div className="auth-heading">
            <h2>Sign in to your account</h2>
            <p>Access your synced notes across every device.</p>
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

          <form className="auth-form" onSubmit={handleSubmit} noValidate>
            <div className="form-group">
              <label htmlFor="login-email">Email Address</label>
              <div className={`input-wrapper ${errors.email ? 'has-error' : ''}`}>
                <Mail size={18} className="input-icon" aria-hidden="true" />
                <input
                  id="login-email"
                  type="email"
                  autoComplete="email"
                  placeholder="you@example.com"
                  value={email}
                  onChange={(e) => {
                    setEmail(e.target.value);
                    if (errors.email) setErrors((prev) => ({ ...prev, email: '' }));
                  }}
                />
              </div>
              {errors.email && <p className="field-error">{errors.email}</p>}
            </div>

            <div className="form-group">
              <label htmlFor="login-password">Password</label>
              <div className={`input-wrapper ${errors.password ? 'has-error' : ''}`}>
                <Lock size={18} className="input-icon" aria-hidden="true" />
                <input
                  id="login-password"
                  type={showPassword ? 'text' : 'password'}
                  autoComplete="current-password"
                  placeholder="Enter your password"
                  value={password}
                  onChange={(e) => {
                    setPassword(e.target.value);
                    if (errors.password) setErrors((prev) => ({ ...prev, password: '' }));
                  }}
                />
                <button
                  type="button"
                  className="password-toggle"
                  onClick={() => setShowPassword((prev) => !prev)}
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                >
                  {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
                </button>
              </div>
              {errors.password && <p className="field-error">{errors.password}</p>}
            </div>

            <button type="submit" className="btn btn-primary auth-submit" disabled={submitting}>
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

          <p className="auth-footer">
            Don&apos;t have an account? <Link to="/register">Create one free</Link>
          </p>

          {canInstall && (
            <button
              type="button"
              className="btn btn-secondary auth-install-btn"
              onClick={() => void promptInstall()}
            >
              <Download size={16} />
              Install NoteNest App
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
