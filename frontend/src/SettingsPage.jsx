import { useState } from 'react';
import axios from 'axios';
import {
  ArrowLeft,
  Sun,
  Moon,
  User,
  Sparkles,
  LogOut,
  AlertCircle,
  CheckCircle2,
  Calendar,
  Clock,
  Server
} from 'lucide-react';
import {
  getApiUrl,
  getDefaultApiUrl,
  getApiHeaders,
  setCustomApiUrl,
  clearCustomApiUrl,
  hasCustomApiUrl,
  describeConnectionError
} from './api';

function formatPlanEndDetails(isoString) {
  if (!isoString) return null;
  const endDate = new Date(isoString);
  if (Number.isNaN(endDate.getTime())) return null;

  const formattedDate = endDate.toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric'
  });

  const diffDays = Math.ceil((endDate.getTime() - Date.now()) / (1000 * 60 * 60 * 24));
  let remainingLabel = '';
  if (diffDays < 0) {
    remainingLabel = 'Expired';
  } else if (diffDays === 0) {
    remainingLabel = 'Ends today';
  } else if (diffDays === 1) {
    remainingLabel = '1 day left';
  } else {
    remainingLabel = `${diffDays} days left`;
  }

  return { formattedDate, remainingLabel, isExpired: diffDays < 0 };
}

function SettingsPage({
  user,
  theme,
  onToggleTheme,
  onBackToChat,
  onOpenPlans,
  onGoToLogin,
  onProfileUpdated,
  onLogout
}) {
  const [name, setName] = useState(user?.name || '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [savedMsg, setSavedMsg] = useState('');
  const [serverUrl, setServerUrl] = useState(getApiUrl);
  const [testingServer, setTestingServer] = useState(false);

  const currentPlan = (user?.plan || 'standard').toLowerCase();
  const planLabel = currentPlan.charAt(0).toUpperCase() + currentPlan.slice(1);
  const rawBilling = (user?.billingCycle || '').toLowerCase();
  const billingLabel = currentPlan === 'standard'
    ? 'Free forever'
    : rawBilling === 'yearly'
      ? 'Yearly'
      : rawBilling === 'monthly'
        ? 'Monthly'
        : 'Not selected yet';
  const planEndDetails = currentPlan === 'standard' ? null : formatPlanEndDetails(user?.planEndsAt);

  const handleSaveName = async (e) => {
    e.preventDefault();
    setError('');
    setSavedMsg('');

    const trimmed = name.trim();
    if (trimmed.length < 2) {
      setError('Display name must be at least 2 characters.');
      return;
    }

    const token = localStorage.getItem('raiz_token');
    if (!token) {
      onGoToLogin();
      return;
    }

    setSaving(true);
    try {
      const apiUrl = getApiUrl();
      const res = await axios.patch(
        `${apiUrl}/auth/profile`,
        { name: trimmed },
        {
          headers: getApiHeaders({ Authorization: `Bearer ${token}` })
        }
      );

      if (res.data?.user) {
        onProfileUpdated(res.data.user);
        setSavedMsg('Profile updated.');
      }
    } catch (err) {
      if (err.response?.status === 401) {
        onGoToLogin();
      } else {
        setError(describeConnectionError(err));
      }
    } finally {
      setSaving(false);
    }
  };

  const handleSaveServerUrl = async (e) => {
    e.preventDefault();
    setError('');
    setSavedMsg('');
    const nextUrl = setCustomApiUrl(serverUrl);
    setServerUrl(nextUrl);

    setTestingServer(true);
    try {
      const res = await axios.get(`${nextUrl}/health`, { headers: getApiHeaders(), timeout: 8000 });
      const readyText = res.data?.modelReady ? 'model ready' : 'server reachable';
      setSavedMsg(`Connected to ${nextUrl} (${readyText}).`);
    } catch (err) {
      setError(describeConnectionError(err, nextUrl));
    } finally {
      setTestingServer(false);
    }
  };

  const handleResetServerUrl = () => {
    const def = clearCustomApiUrl();
    setServerUrl(def);
    setError('');
    setSavedMsg(`Backend URL reset to ${def}.`);
  };

  return (
    <div className="subpage" data-theme={theme}>
      <div className="auth-ambient-glow" aria-hidden="true"></div>

      <header className="subpage-topbar">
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

      <main className="settings-container">
        <div className="settings-header">
          <span className="auth-eyebrow">Workspace</span>
          <h1>Settings</h1>
          <p>Manage your RAIZ profile, active subscription plan, and appearance.</p>
        </div>

        {error && (
          <div className="subpage-alert error" role="alert">
            <AlertCircle size={16} />
            <span>{error}</span>
          </div>
        )}

        {savedMsg && (
          <div className="subpage-alert success" role="status">
            <CheckCircle2 size={16} />
            <span>{savedMsg}</span>
          </div>
        )}

        <div className="settings-stack">
          <section className="settings-card">
            <div className="settings-card-head">
              <User size={18} />
              <h2>Profile</h2>
            </div>

            {user ? (
              <form className="settings-form" onSubmit={handleSaveName}>
                <div className="auth-field">
                  <label htmlFor="settings-name">Display name</label>
                  <div className="auth-input-wrap settings-input-wrap">
                    <input
                      id="settings-name"
                      type="text"
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      placeholder="Your full name"
                    />
                  </div>
                </div>

                <div className="auth-field">
                  <label htmlFor="settings-email">Email</label>
                  <div className="auth-input-wrap settings-input-wrap">
                    <input
                      id="settings-email"
                      type="email"
                      value={user.email}
                      disabled
                    />
                  </div>
                </div>

                <div className="settings-actions">
                  <button
                    type="submit"
                    className="settings-primary-btn"
                    disabled={saving || name.trim() === user.name}
                  >
                    {saving ? 'Saving...' : 'Save changes'}
                  </button>
                </div>
              </form>
            ) : (
              <div className="settings-row">
                <p className="settings-muted">Sign in to manage your RAIZ profile.</p>
                <button type="button" className="settings-primary-btn" onClick={onGoToLogin}>
                  Sign in
                </button>
              </div>
            )}
          </section>

          <section className="settings-card">
            <div className="settings-card-head">
              <Sparkles size={18} />
              <h2>Subscription &amp; Plan</h2>
            </div>

            <div className="settings-row">
              <div>
                <div className="settings-plan-line">
                  <span>Current plan:</span>
                  <span className={`plan-pill plan-${currentPlan}`}>{planLabel}</span>
                  {user && currentPlan !== 'standard' && (rawBilling === 'yearly' || rawBilling === 'monthly') && (
                    <span className="plan-pill billing-pill">{billingLabel}</span>
                  )}
                </div>
                <p className="settings-muted">
                  Compare Standard, Plus, and Max tiers or switch plans anytime.
                </p>
              </div>
              <button type="button" className="settings-secondary-btn" onClick={onOpenPlans}>
                {currentPlan === 'max' ? 'Browse plans' : 'Upgrade plans'}
              </button>
            </div>

            {user && (
              <div className="settings-plan-details">
                <div className="settings-plan-detail-item">
                  <span className="settings-detail-label">
                    <Clock size={14} />
                    <span>Billing cycle</span>
                  </span>
                  <span className="settings-detail-value">{billingLabel}</span>
                </div>

                <div className="settings-plan-detail-item">
                  <span className="settings-detail-label">
                    <Calendar size={14} />
                    <span>Plan ends on</span>
                  </span>
                  <span className={`settings-detail-value ${planEndDetails?.isExpired ? 'is-expired' : ''}`}>
                    {currentPlan === 'standard'
                      ? 'Does not expire'
                      : planEndDetails
                        ? `${planEndDetails.formattedDate} (${planEndDetails.remainingLabel})`
                        : 'Select Monthly or Yearly in Plans'}
                  </span>
                </div>
              </div>
            )}
          </section>

          <section className="settings-card">
            <div className="settings-card-head">
              {theme === 'dark' ? <Moon size={18} /> : <Sun size={18} />}
              <h2>Appearance</h2>
            </div>

            <div className="settings-row">
              <div>
                <strong>Theme</strong>
                <p className="settings-muted">
                  Currently using {theme === 'dark' ? 'Dark' : 'Light'} mode across chat and pages.
                </p>
              </div>
              <button type="button" className="settings-secondary-btn" onClick={onToggleTheme}>
                Switch to {theme === 'dark' ? 'Light' : 'Dark'}
              </button>
            </div>
          </section>

          <section className="settings-card">
            <div className="settings-card-head">
              <Server size={18} />
              <h2>Backend Server</h2>
            </div>

            <form className="settings-form" onSubmit={handleSaveServerUrl}>
              <div className="auth-field">
                <label htmlFor="settings-server-url">Colab / API URL</label>
                <div className="auth-input-wrap settings-input-wrap">
                  <input
                    id="settings-server-url"
                    type="url"
                    value={serverUrl}
                    onChange={(e) => setServerUrl(e.target.value)}
                    placeholder="https://your-id.ngrok-free.dev"
                  />
                </div>
                <p className="settings-muted">
                  Default: {getDefaultApiUrl()}
                </p>
              </div>

              <div className="settings-actions">
                {hasCustomApiUrl() && (
                  <button
                    type="button"
                    className="settings-secondary-btn"
                    onClick={handleResetServerUrl}
                  >
                    Reset default
                  </button>
                )}
                <button
                  type="submit"
                  className="settings-primary-btn"
                  disabled={testingServer}
                >
                  {testingServer ? 'Testing...' : 'Save & test connection'}
                </button>
              </div>
            </form>
          </section>

          {user && (
            <section className="settings-card danger">
              <div className="settings-row">
                <div>
                  <strong>Session</strong>
                  <p className="settings-muted">Sign out of your account on this device.</p>
                </div>
                <button type="button" className="settings-logout-btn" onClick={onLogout}>
                  <LogOut size={16} />
                  <span>Log out</span>
                </button>
              </div>
            </section>
          )}
        </div>
      </main>
    </div>
  );
}

export default SettingsPage;
