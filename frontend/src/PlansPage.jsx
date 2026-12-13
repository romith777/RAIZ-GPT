import { useState } from 'react';
import axios from 'axios';
import {
  ArrowLeft,
  Sun,
  Moon,
  Check,
  Sparkles,
  Zap,
  Crown,
  AlertCircle,
  CheckCircle2
} from 'lucide-react';

const PLANS = [
  {
    id: 'standard',
    name: 'Standard',
    icon: Zap,
    monthlyPrice: 0,
    yearlyPrice: 0,
    tagline: 'Core RAIZ-GPT access for everyday tasks and quick exploration.',
    badge: null,
    features: [
      'Access to RAIZ 355M Transformer model',
      'Continuous browser voice-to-text input',
      'Inline prompt editing & response branching',
      'Standard inference queue',
      'Dark & light workspace themes'
    ]
  },
  {
    id: 'plus',
    name: 'Plus',
    icon: Sparkles,
    monthlyPrice: 15,
    yearlyPrice: 12,
    tagline: 'Built for daily builders who want longer outputs and faster turns.',
    badge: 'Most Popular',
    features: [
      'Everything in Standard',
      'Priority inference queue',
      'Extended token generation limits',
      'Early access to fine-tuned checkpoints',
      'Faster multi-branch exploration'
    ]
  },
  {
    id: 'max',
    name: 'Max',
    icon: Crown,
    monthlyPrice: 40,
    yearlyPrice: 32,
    tagline: 'Unrestricted capacity for heavy experimentation and research.',
    badge: 'Maximum Power',
    features: [
      'Everything in Plus',
      'Run up to 3 parallel model instances & chats simultaneously',
      'Experimental SSM / Mamba architecture previews',
      'API key access for external integrations',
      'Dedicated support & custom checkpoint slots'
    ]
  }
];

function PlansPage({
  user,
  theme,
  onToggleTheme,
  onBackToChat,
  onGoToLogin,
  onPlanUpdated
}) {
  const [billing, setBilling] = useState('monthly');
  const [loadingPlan, setLoadingPlan] = useState(null);
  const [error, setError] = useState('');
  const [successMsg, setSuccessMsg] = useState('');

  const currentPlan = (user?.plan || 'standard').toLowerCase();

  const handleSelectPlan = async (planId) => {
    setError('');
    setSuccessMsg('');

    if (!user) {
      onGoToLogin();
      return;
    }

    if (planId === currentPlan) return;

    const token = localStorage.getItem('raiz_token');
    if (!token) {
      onGoToLogin();
      return;
    }

    setLoadingPlan(planId);
    try {
      const apiUrl = import.meta.env.VITE_API_URL || 'http://localhost:7860';
      const res = await axios.post(
        `${apiUrl}/auth/plan`,
        { plan: planId },
        {
          headers: {
            Authorization: `Bearer ${token}`,
            'ngrok-skip-browser-warning': '69420'
          }
        }
      );

      if (res.data?.user) {
        onPlanUpdated(res.data.user);
        const label = planId.charAt(0).toUpperCase() + planId.slice(1);
        setSuccessMsg(`Active plan updated to ${label}.`);
      }
    } catch (err) {
      if (err.response?.status === 401) {
        onGoToLogin();
      } else {
        setError(err.response?.data?.error || 'Could not update plan. Please try again.');
      }
    } finally {
      setLoadingPlan(null);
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

        <div className="subpage-topbar-right">
          {user && (
            <span className={`plan-pill plan-${currentPlan}`}>
              Current plan: {currentPlan.charAt(0).toUpperCase() + currentPlan.slice(1)}
            </span>
          )}
          <button
            type="button"
            className="theme-toggle"
            onClick={onToggleTheme}
            title={`Switch to ${theme === 'dark' ? 'Light' : 'Dark'} mode`}
          >
            {theme === 'dark' ? <Sun size={20} /> : <Moon size={20} />}
          </button>
        </div>
      </header>

      <main className="plans-container">
        <div className="plans-header">
          <span className="auth-eyebrow">RAIZ-GPT Plans</span>
          <h1>Upgrade your workspace</h1>
          <p>
            Choose the tier that matches your workflow. Switch plans anytime from your profile.
          </p>

          <div className="billing-toggle" role="group" aria-label="Billing interval">
            <button
              type="button"
              className={billing === 'monthly' ? 'active' : ''}
              onClick={() => setBilling('monthly')}
            >
              Monthly
            </button>
            <button
              type="button"
              className={billing === 'yearly' ? 'active' : ''}
              onClick={() => setBilling('yearly')}
            >
              Yearly <span className="save-tag">-20%</span>
            </button>
          </div>
        </div>

        {error && (
          <div className="subpage-alert error" role="alert">
            <AlertCircle size={16} />
            <span>{error}</span>
          </div>
        )}

        {successMsg && (
          <div className="subpage-alert success" role="status">
            <CheckCircle2 size={16} />
            <span>{successMsg}</span>
          </div>
        )}

        <div className="plans-grid">
          {PLANS.map((tier) => {
            const Icon = tier.icon;
            const isCurrent = user && currentPlan === tier.id;
            const price = billing === 'yearly' ? tier.yearlyPrice : tier.monthlyPrice;
            const isUpdating = loadingPlan === tier.id;
            const currentIndex = PLANS.findIndex((p) => p.id === currentPlan);
            const tierIndex = PLANS.findIndex((p) => p.id === tier.id);
            const isDowngrade = user && tierIndex < currentIndex;

            let buttonLabel = `Select ${tier.name}`;
            if (!user) {
              buttonLabel = `Sign in for ${tier.name}`;
            } else if (isCurrent) {
              buttonLabel = 'Current plan';
            } else if (isDowngrade) {
              buttonLabel = `Switch to ${tier.name}`;
            } else {
              buttonLabel = `Upgrade to ${tier.name}`;
            }

            return (
              <article
                key={tier.id}
                className={`plan-card ${tier.id === 'plus' ? 'featured' : ''} ${isCurrent ? 'current' : ''}`}
              >
                <div className="plan-card-top">
                  <div className="plan-card-title-row">
                    <div className="plan-icon-badge">
                      <Icon size={18} />
                    </div>
                    <h2>{tier.name}</h2>
                    {isCurrent ? (
                      <span className="plan-badge current-badge">Active</span>
                    ) : tier.badge ? (
                      <span className="plan-badge">{tier.badge}</span>
                    ) : null}
                  </div>

                  <p className="plan-tagline">{tier.tagline}</p>

                  <div className="plan-price-row">
                    <span className="plan-price">${price}</span>
                    <span className="plan-period">
                      {price === 0 ? 'free forever' : `/ month${billing === 'yearly' ? ' (billed yearly)' : ''}`}
                    </span>
                  </div>
                </div>

                <button
                  type="button"
                  className={`plan-cta-btn ${isCurrent ? 'is-current' : ''} ${tier.id === 'plus' && !isCurrent ? 'is-featured' : ''}`}
                  disabled={isCurrent || loadingPlan !== null}
                  onClick={() => handleSelectPlan(tier.id)}
                >
                  {isUpdating ? <span className="auth-btn-spinner"></span> : null}
                  <span>{isUpdating ? 'Updating...' : buttonLabel}</span>
                </button>

                <ul className="plan-features">
                  {tier.features.map((feat) => (
                    <li key={feat}>
                      <Check size={16} className="plan-check" />
                      <span>{feat}</span>
                    </li>
                  ))}
                </ul>
              </article>
            );
          })}
        </div>
      </main>
    </div>
  );
}

export default PlansPage;
