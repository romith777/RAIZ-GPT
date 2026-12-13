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
  CheckCircle2
} from 'lucide-react';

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

  const currentPlan = (user?.plan || 'standard').toLowerCase();
  const planLabel = currentPlan.charAt(0).toUpperCase() + currentPlan.slice(1);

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
      const apiUrl = import.meta.env.VITE_API_URL || 'http://localhost:7860';
      const res = await axios.patch(
        `${apiUrl}/auth/profile`,
        { name: trimmed },
        {
          headers: {
            Authorization: `Bearer ${token}`,
            'ngrok-skip-browser-warning': '69420'
          }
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
        setError(err.response?.data?.error || 'Could not save settings.');
      }
    } finally {
      setSaving(false);
    }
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
                </div>
                <p className="settings-muted">
                  Compare Standard, Plus, and Max tiers or switch plans anytime.
                </p>
              </div>
              <button type="button" className="settings-secondary-btn" onClick={onOpenPlans}>
                Upgrade plans
              </button>
            </div>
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
