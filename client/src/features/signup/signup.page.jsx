import { useState } from 'react';
import { Link } from 'react-router-dom';
import { post } from '../../services/http';
import { endpoints } from '../../services/endpoints';
import AuthLayout from '../auth/auth-layout';
import { isInputValidationError } from '../../lib/accessibility';

function EyeIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12Z" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" />
      <circle cx="12" cy="12" r="3" stroke="currentColor" strokeWidth="1.7" />
    </svg>
  );
}

function EyeOffIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path d="M3 3l18 18" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
      <path d="M10.6 6.1A9.6 9.6 0 0 1 12 6c6 0 9.5 6 9.5 6a17 17 0 0 1-2.8 3.5M6.3 7.6A17 17 0 0 0 2.5 12S6 18 12 18a9.5 9.5 0 0 0 3.2-.5" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function SignupPage({ onSuccess, onSwitchToLogin, notice, telegramMode, whatsappMode, telegramToken, whatsappToken, invitation, invitationToken }) {
  const [email, setEmail] = useState(invitation?.email || '');
  const [password, setPassword] = useState('');
  const [workspaceName, setWorkspaceName] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [validationError, setValidationError] = useState('');
  const [requestError, setRequestError] = useState('');
  const createsWorkspace = !invitation && !telegramMode && !whatsappMode;

  const eyebrow = 'SPARK';
  const title = invitation ? `Join ${invitation.organization_name}` : telegramMode
    ? 'Create and link'
    : whatsappMode
      ? 'Create and link'
      : 'Create your workspace';
  const subtitle = invitation ? `Create your account to join as ${invitation.role}.` : telegramMode
    ? 'Create an account to link your Telegram.'
    : whatsappMode
      ? 'Create an account to link your WhatsApp.'
      : 'Start a new workspace. Joining a team? Use its invitation link.';
  const submitLabel = loading
    ? 'Creating account…'
    : telegramMode
      ? 'Create account and link Telegram'
      : whatsappMode
        ? 'Create account and link WhatsApp'
        : 'Create account';

  async function handleSubmit(event) {
    event.preventDefault();
    if (loading) return;
    setValidationError('');
    setRequestError('');
    setLoading(true);

    try {
      const payload = { email, password };
      if (invitationToken) payload.invitation_token = invitationToken;
      if (createsWorkspace) payload.organization_name = workspaceName.trim();

      if (telegramToken) {
        payload.telegram_token = telegramToken;
      }

      if (whatsappToken) {
        payload.whatsapp_token = whatsappToken;
      }

      const result = await post(endpoints.register, payload);
      await onSuccess(result);
    } catch (err) {
      if (isInputValidationError(err)) {
        setValidationError(err.message);
      } else {
        setRequestError(err.message);
      }
    } finally {
      setLoading(false);
    }
  }

  return (
    <AuthLayout signup onSwitch={onSwitchToLogin}>
          <p className="auth-form-eyebrow">{eyebrow}</p>
          <h1 className="auth-title" id="auth-title">{title}</h1>
          <p className="auth-subtitle">{subtitle}</p>

          {notice && (
            <p className="auth-message is-notice" role="status" aria-live="polite">
              {notice}
            </p>
          )}

          <form className="auth-form" onSubmit={handleSubmit} aria-busy={loading}>
            {createsWorkspace && <div className="auth-field">
              <label className="auth-label" htmlFor="signup-workspace">Workspace name</label>
              <div className="auth-input-wrap"><input className="auth-input" id="signup-workspace" name="organization_name"
                value={workspaceName} onChange={event => { setWorkspaceName(event.target.value); if (validationError) setValidationError(''); }} placeholder="Your company or team"
                maxLength={120} aria-invalid={Boolean(validationError)} aria-describedby={validationError ? 'signup-validation-error' : undefined} required /></div>
            </div>}
            <div className="auth-field">
              <label className="auth-label" htmlFor="signup-email">Work email</label>
              <div className="auth-input-wrap">
                <input
                  className="auth-input"
                  id="signup-email"
                  name="email"
                  type="email"
                  value={email}
                  readOnly={Boolean(invitation)}
                  onChange={(event) => {
                    setEmail(event.target.value);
                    if (validationError) setValidationError('');
                  }}
                  placeholder="you@company.com"
                  autoComplete="email"
                  autoCapitalize="none"
                  spellCheck="false"
                  aria-invalid={Boolean(validationError)}
                  aria-describedby={validationError ? 'signup-validation-error' : undefined}
                  required
                />
              </div>
            </div>

            <div className="auth-field">
              <label className="auth-label" htmlFor="signup-password">Password</label>
              <div className="auth-input-wrap">
                <input
                  className="auth-input has-toggle"
                  id="signup-password"
                  name="password"
                  type={showPassword ? 'text' : 'password'}
                  value={password}
                  onChange={(event) => {
                    setPassword(event.target.value);
                    if (validationError) setValidationError('');
                  }}
                  placeholder="At least 8 characters"
                  autoComplete="new-password"
                  minLength={8}
                  aria-invalid={Boolean(validationError)}
                  aria-describedby={validationError ? 'signup-password-hint signup-validation-error' : 'signup-password-hint'}
                  required
                />
                <button
                  type="button"
                  className="auth-toggle"
                  onClick={() => setShowPassword((current) => !current)}
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                  aria-pressed={showPassword}
                >
                  {showPassword ? <EyeOffIcon /> : <EyeIcon />}
                </button>
              </div>
              <span id="signup-password-hint" className="auth-hint">Use 8 or more characters.</span>
            </div>

            {validationError && (
              <p id="signup-validation-error" className="auth-message is-error" role="alert">
                {validationError}
              </p>
            )}

            {requestError && (
              <p className="auth-message is-error" role="alert">
                {requestError}
              </p>
            )}

            <button className="auth-submit" type="submit" disabled={loading}>
              {loading && <span className="auth-spinner" aria-hidden="true" />}
              <span>{submitLabel}</span>
            </button>
          </form>

          <p className="auth-footer-note">
            Already have an account?{' '}
            <button type="button" className="auth-link" onClick={onSwitchToLogin}>
              Sign in
            </button>
          </p>

          <p className="auth-legal">
            By continuing, you agree to our{' '}
            <Link to="/terms-of-service">Terms</Link>
            {' '}and{' '}
            <Link to="/privacy-policy">Privacy Policy</Link>
            .
          </p>

    </AuthLayout>
  );
}

export default SignupPage;
