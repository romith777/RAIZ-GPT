import { useState } from 'react';
import axios from 'axios';
import {
  ArrowLeft,
  Sun,
  Moon,
  Mail,
  Lock,
  User,
  Eye,
  EyeOff,
  AlertCircle,
  Cpu,
  GitBranch,
  Mic,
  Link2
} from 'lucide-react';
import LogoBlack from './assets/RAIZ_W.png';
import LogoWhite from './assets/RAIZ_B.png';
import {
  getApiUrl,
  getApiHeaders,
  setCustomApiUrl,
  clearCustomApiUrl,
  hasCustomApiUrl,
  describeConnectionError
} from './api';

function getPasswordStrength(password) {
  if (!password) return { level: 0, label: '' };
  let score = 0;
  if (password.length >= 6) score += 1;
  if (password.length >= 10 || (/[A-Z]/.test(password) && /[a-z]/.test(password))) score += 1;
  if (/\d/.test(password) && /[^A-Za-z0-9]/.test(password)) score += 1;

  if (score <= 1) return { level: 1, label: 'Weak' };
  if (score === 2) return { level: 2, label: 'Fair' };
  return { level: 3, label: 'Strong' };
}

function AuthPage({
  mode,
  theme,
  onToggleTheme,
  onSwitchMode,
  onBackToChat,
  onAuthSuccess
}) {
  const isSignup = mode === 'signup';

  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [showServerConfig, setShowServerConfig] = useState(false);
  const [serverUrlInput, setServerUrlInput] = useState(getApiUrl);
  const [serverSavedMsg, setServerSavedMsg] = useState('');

  const strength = getPasswordStrength(password);

  const switchMode = (nextMode) => {
    setError('');
    setPassword('');
    setConfirmPassword('');
    onSwitchMode(nextMode);
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');

    const trimmedEmail = email.trim().toLowerCase();
    const trimmedName = name.trim();

    if (isSignup && trimmedName.length < 2) {
      setError('Please enter your name (at least 2 characters).');
      return;
    }

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail)) {
      setError('Please enter a valid email address.');
      return;
    }

    if (password.length < 6) {
      setError('Password must be at least 6 characters.');
      return;
    }

    if (isSignup && password !== confirmPassword) {
      setError('Passwords do not match.');
      return;
    }

    setSubmitting(true);
    try {
      const apiUrl = getApiUrl();
      const endpoint = isSignup ? '/auth/signup' : '/auth/login';
      const payload = isSignup
        ? { name: trimmedName, email: trimmedEmail, password }
        : { email: trimmedEmail, password };

      const response = await axios.post(`${apiUrl}${endpoint}`, payload, {
        headers: getApiHeaders()
      });

      onAuthSuccess(response.data.token, response.data.user);
    } catch (err) {
      const serverMsg = err.response?.data?.error;
      if (serverMsg) {
        setError(serverMsg);
      } else {
        setError(describeConnectionError(err));
        setShowServerConfig(true);
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleSaveServerUrl = (e) => {
    e.preventDefault();
    const saved = setCustomApiUrl(serverUrlInput);
    setServerUrlInput(saved);
    setError('');
    setServerSavedMsg(`Using backend: ${saved}`);
  };

  const handleResetServerUrl = () => {
    const def = clearCustomApiUrl();
    setServerUrlInput(def);
    setError('');
    setServerSavedMsg(`Reset to default: ${def}`);
  };

  return (
    <div className="auth-page" data-theme={theme}>
      <div className="auth-ambient-glow" aria-hidden="true"></div>

      <header className="auth-topbar">
        <button type="button" className="auth-back-btn" onClick={onBackToChat}>
          <ArrowLeft size={18} />
          <span>Back to chat</span>
        </button>

        <button
          type="button"
          className="theme-toggle"
          onClick={onToggleTheme}
          title={`Switch to ${theme === 'dark' ? 'Light' : 'Dark'} mode`}
        >
          {theme === 'dark' ? <Sun size={20} /> : <Moon size={20} />}
        </button>
      </header>

      <main className="auth-shell">
        <section className="auth-brand-panel">
          <img
            src={theme === 'light' ? LogoBlack : LogoWhite}
            alt="RAIZ"
            className="auth-brand-logo"
          />

          <div className="auth-brand-copy">
            <span className="auth-eyebrow">RAIZ-GPT Workspace</span>
            <h1>Your custom 355M language model, on your terms.</h1>
            <p>
              Run private conversations locally, branch responses inline, and switch
              seamlessly between typing and voice prompts.
            </p>
          </div>

          <div className="auth-feature-list">
            <div className="auth-feature-item">
              <div className="auth-feature-icon">
                <Cpu size={18} />
              </div>
              <div>
                <h3>Custom PyTorch GPT</h3>
                <p>355M parameter transformer running directly on your backend.</p>
              </div>
            </div>

            <div className="auth-feature-item">
              <div className="auth-feature-icon">
                <GitBranch size={18} />
              </div>
              <div>
                <h3>Branching Conversations</h3>
                <p>Edit earlier prompts and compare parallel response paths.</p>
              </div>
            </div>

            <div className="auth-feature-item">
              <div className="auth-feature-icon">
                <Mic size={18} />
              </div>
              <div>
                <h3>Zero-Latency Voice Input</h3>
                <p>Continuous speech-to-text built directly into the prompt bar.</p>
              </div>
            </div>
          </div>
        </section>

        <section className="auth-form-panel">
          <div className="auth-card">
            <div className="auth-tabs" role="tablist">
              <button
                type="button"
                role="tab"
                aria-selected={!isSignup}
                className={`auth-tab ${!isSignup ? 'active' : ''}`}
                onClick={() => switchMode('login')}
              >
                Log in
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={isSignup}
                className={`auth-tab ${isSignup ? 'active' : ''}`}
                onClick={() => switchMode('signup')}
              >
                Sign up
              </button>
            </div>

            <div className="auth-card-header">
              <h2>{isSignup ? 'Create your account' : 'Welcome back'}</h2>
              <p>
                {isSignup
                  ? 'Set up your local RAIZ profile in seconds.'
                  : 'Enter your email and password to continue.'}
              </p>
            </div>

            {error && (
              <div className="auth-error-box" role="alert">
                <AlertCircle size={16} />
                <span>{error}</span>
              </div>
            )}

            <form className="auth-form" onSubmit={handleSubmit} noValidate>
              {isSignup && (
                <div className="auth-field">
                  <label htmlFor="auth-name">Full name</label>
                  <div className="auth-input-wrap">
                    <User size={17} className="auth-field-icon" />
                    <input
                      id="auth-name"
                      type="text"
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      placeholder="Your full name"
                      autoComplete="name"
                      required
                    />
                  </div>
                </div>
              )}

              <div className="auth-field">
                <label htmlFor="auth-email">Email address</label>
                <div className="auth-input-wrap">
                  <Mail size={17} className="auth-field-icon" />
                  <input
                    id="auth-email"
                    type="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="you@example.com"
                    autoComplete="email"
                    required
                  />
                </div>
              </div>

              <div className="auth-field">
                <label htmlFor="auth-password">Password</label>
                <div className="auth-input-wrap">
                  <Lock size={17} className="auth-field-icon" />
                  <input
                    id="auth-password"
                    type={showPassword ? 'text' : 'password'}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder={isSignup ? 'At least 6 characters' : 'Enter your password'}
                    autoComplete={isSignup ? 'new-password' : 'current-password'}
                    required
                  />
                  <button
                    type="button"
                    className="auth-eye-btn"
                    onClick={() => setShowPassword((prev) => !prev)}
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                  >
                    {showPassword ? <EyeOff size={17} /> : <Eye size={17} />}
                  </button>
                </div>

                {isSignup && password && (
                  <div className="password-strength">
                    <div className="strength-bars">
                      <span className={strength.level >= 1 ? `filled level-${strength.level}` : ''}></span>
                      <span className={strength.level >= 2 ? `filled level-${strength.level}` : ''}></span>
                      <span className={strength.level >= 3 ? `filled level-${strength.level}` : ''}></span>
                    </div>
                    <span className={`strength-label level-${strength.level}`}>
                      {strength.label}
                    </span>
                  </div>
                )}
              </div>

              {isSignup && (
                <div className="auth-field">
                  <label htmlFor="auth-confirm">Confirm password</label>
                  <div className="auth-input-wrap">
                    <Lock size={17} className="auth-field-icon" />
                    <input
                      id="auth-confirm"
                      type={showConfirmPassword ? 'text' : 'password'}
                      value={confirmPassword}
                      onChange={(e) => setConfirmPassword(e.target.value)}
                      placeholder="Re-enter your password"
                      autoComplete="new-password"
                      required
                    />
                    <button
                      type="button"
                      className="auth-eye-btn"
                      onClick={() => setShowConfirmPassword((prev) => !prev)}
                      aria-label={showConfirmPassword ? 'Hide password' : 'Show password'}
                    >
                      {showConfirmPassword ? <EyeOff size={17} /> : <Eye size={17} />}
                    </button>
                  </div>
                </div>
              )}

              <button type="submit" className="auth-submit-btn" disabled={submitting}>
                {submitting ? (
                  <span className="auth-btn-spinner"></span>
                ) : null}
                <span>
                  {submitting
                    ? isSignup
                      ? 'Creating account...'
                      : 'Signing in...'
                    : isSignup
                      ? 'Create account'
                      : 'Log in'}
                </span>
              </button>
            </form>

            <div className="auth-card-footer">
              {isSignup ? (
                <span>
                  Already have an account?{' '}
                  <button type="button" onClick={() => switchMode('login')}>
                    Log in
                  </button>
                </span>
              ) : (
                <span>
                  Don&apos;t have an account?{' '}
                  <button type="button" onClick={() => switchMode('signup')}>
                    Sign up
                  </button>
                </span>
              )}

              <div className="auth-server-toggle">
                <button
                  type="button"
                  onClick={() => {
                    setServerSavedMsg('');
                    setShowServerConfig((prev) => !prev);
                  }}
                >
                  <Link2 size={13} />
                  <span>{showServerConfig ? 'Hide backend URL' : 'Backend server URL'}</span>
                </button>
              </div>

              {showServerConfig && (
                <form className="auth-server-box" onSubmit={handleSaveServerUrl}>
                  <label htmlFor="auth-server-url">Colab / API URL</label>
                  <div className="auth-server-row">
                    <input
                      id="auth-server-url"
                      type="url"
                      value={serverUrlInput}
                      onChange={(e) => setServerUrlInput(e.target.value)}
                      placeholder="https://your-id.ngrok-free.dev"
                    />
                    <button type="submit" className="auth-server-save-btn">Save</button>
                    {hasCustomApiUrl() && (
                      <button type="button" className="auth-server-reset-btn" onClick={handleResetServerUrl}>
                        Reset
                      </button>
                    )}
                  </div>
                  {serverSavedMsg && <p className="auth-server-hint">{serverSavedMsg}</p>}
                </form>
              )}
            </div>
          </div>
        </section>
      </main>
    </div>
  );
}

export default AuthPage;
