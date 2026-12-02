import { deferEffect } from '../lib/defer-effect';
import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { get, post } from '../services/http';
import { endpoints } from '../services/endpoints';
import { pageCache } from '../services/page-cache';
import { ConfirmDialog } from '../components/ui/accessibility';
import '../styles/dashboard.css';

function StatusBadge({ icon, loading, connected, hoverText }) {
  let dotColor = 'var(--accent-red)';
  let pillStyle = {
    background: 'var(--error-bg)',
    color: 'var(--error-text)',
    border: '1px solid var(--error-border)'
  };
  let text = 'Not connected';
  let isSpinning = false;

  if (loading) {
    dotColor = 'var(--accent-amber)';
    pillStyle = {
      background: 'var(--warning-bg)',
      color: 'var(--warning-text)',
      border: '1px solid var(--warning-border)'
    };
    text = 'Checking status...';
    isSpinning = true;
  } else if (connected) {
    dotColor = 'var(--accent-green)';
    pillStyle = {
      background: 'var(--success-bg)',
      color: 'var(--success-text)',
      border: '1px solid var(--success-border)'
    };
    text = 'Connected';
  }

  if (hoverText && !loading) {
    text = hoverText;
  }

  return (
    <div style={{ display: 'inline-flex', alignItems: 'center', gap: '14px' }}>
      <div aria-hidden="true" style={{ position: 'relative', display: 'inline-flex', flexShrink: 0 }}>
        {icon}
        <div style={{
          position: 'absolute',
          top: '-4px',
          right: '-4px',
          width: '16px',
          height: '16px',
          borderRadius: '50%',
          backgroundColor: dotColor,
          border: '2px solid var(--card)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          boxShadow: '0 1px 2px rgba(0,0,0,0.15)'
        }}>
          {isSpinning && (
            <svg style={{ animation: 'spark-spin 1s linear infinite' }} width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round"><path d="M21 12a9 9 0 1 1-6.219-8.56"/></svg>
          )}
        </div>
      </div>
      <span
        style={{
          ...pillStyle,
          display: 'inline-flex',
          alignItems: 'center',
          padding: '2px 10px',
          borderRadius: '999px',
          fontSize: '0.74rem',
          fontWeight: 600,
          lineHeight: 1.4
        }}
      >
        {text}
      </span>
    </div>
  );
}

function IntegrationsPage({ activeOrganizationId, onOpenTeam, token, user, onUpdateUser }) {
  const [searchParams] = useSearchParams();
  const [loading, setLoading] = useState(true);
  const [disconnecting, setDisconnecting] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [driveStatus, setDriveStatus] = useState({ connected: false });
  const [pendingDisconnect, setPendingDisconnect] = useState(null);

  const organizationId = activeOrganizationId || user?.default_organization_id || user?.organizations?.[0]?.id || '';
  const organizations = user?.organizations || [];
  const organization = organizations.find((o) => o.id === organizationId);
  const driveParam = searchParams.get('drive');
  const driveMessage = searchParams.get('message');
  const isTelegramLinked = Boolean(user?.telegram_id);
  const isWhatsappLinked = Boolean(user?.whatsapp_id);

  async function confirmDisconnect() {
    if (!pendingDisconnect || disconnecting) {
      return;
    }

    const service = pendingDisconnect;

    try {
      setDisconnecting(true);
      setError('');
      setNotice('');
      const endpoint = service === 'telegram' ? endpoints.unlinkTelegram : endpoints.unlinkWhatsapp;
      const result = await post(endpoint, {}, { token });
      if (onUpdateUser) {
        onUpdateUser(result.user);
      }
      setNotice(`${service === 'telegram' ? 'Telegram' : 'WhatsApp'} disconnected.`);
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setDisconnecting(false);
      setPendingDisconnect(null);
    }
  }

  useEffect(() => deferEffect(() => {
    if (!token || !organizationId) {
      setLoading(false);
      return;
    }

    let isActive = true;
    const cached = pageCache.get('integrations_drive', organizationId);

    if (cached) {
      setDriveStatus(cached.data);
      setLoading(false);
      if (!pageCache.isStale('integrations_drive', organizationId)) return;
    }

    async function loadStatus() {
      try {
        if (!cached) setLoading(true);
        setError('');

        const result = await get(endpoints.googleDriveStatus, {
          token,
          headers: {
            'X-Organization-Id': organizationId
          }
        });

        if (!isActive) return;

        pageCache.set('integrations_drive', organizationId, result);
        setDriveStatus(result);
      } catch (requestError) {
        if (!isActive) return;
        if (!cached) setError(requestError.message);
      } finally {
        if (isActive) setLoading(false);
      }
    }

    loadStatus();

    return () => {
      isActive = false;
    };
  }), [organizationId, token]);

  async function connectDrive() {
    if (!organizationId) {
      setError('No organization is selected for this account.');
      return;
    }

    try {
      setError('');
      const result = await post(
        endpoints.googleDriveConnectUrl,
        {},
        {
          token,
          headers: {
            'X-Organization-Id': organizationId
          }
        }
      );

      if (!result.url) {
        throw new Error('Google Drive connect URL is missing');
      }

      window.location.href = result.url;
    } catch (requestError) {
      setError(requestError.message);
    }
  }

  return (
    <div className="premium-page-container">
      <style>{`
        @keyframes spark-spin {
          100% { transform: rotate(360deg); }
        }
      `}</style>

      <ConfirmDialog
        open={Boolean(pendingDisconnect)}
        title={pendingDisconnect === 'telegram' ? 'Disconnect Telegram?' : 'Disconnect WhatsApp?'}
        message={
          pendingDisconnect === 'telegram'
            ? 'You will stop receiving Telegram alerts and chat submissions until you link Telegram again.'
            : 'You will stop receiving WhatsApp alerts and receipt submissions until you link WhatsApp again.'
        }
        confirmLabel={disconnecting ? 'Disconnecting...' : 'Disconnect'}
        cancelLabel="Cancel"
        tone="danger"
        busy={disconnecting}
        onCancel={() => setPendingDisconnect(null)}
        onConfirm={confirmDisconnect}
      />

      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end', marginBottom: '32px' }}>
        <div>
          <h1 style={{ fontSize: '1.5rem', fontWeight: '600', margin: '0 0 8px 0' }}>Connected Services</h1>
          <p style={{ color: 'var(--text-secondary)', margin: 0, fontSize: '0.9rem' }}>
            Manage third-party integrations, storage connections, and AI modules for{' '}
            <strong>{organization?.name || organizationId}</strong>.
          </p>
        </div>
      </div>

      {driveParam === 'connected' && <p className="notice" role="status" aria-live="polite" style={{ marginBottom: '24px' }}>Google Drive connected successfully.</p>}
      {notice && <p className="notice" role="status" aria-live="polite" style={{ marginBottom: '24px' }}>{notice}</p>}
      {driveParam === 'error' && <p className="error" role="alert" style={{ marginBottom: '24px' }}>{driveMessage || 'Google Drive connection failed.'}</p>}
      {error && <p className="error" role="alert" style={{ marginBottom: '24px' }}>{error}</p>}

      {/* Responsive card grid */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 340px), 1fr))', gap: '24px', alignItems: 'start' }}>

        {/* Google Drive */}
        <section className="premium-card" aria-labelledby="integration-drive-heading" style={{ display: 'flex', flexDirection: 'column', padding: 0, overflow: 'hidden' }}>
          <div style={{ padding: '24px', borderBottom: '1px solid var(--border)' }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '12px', flexWrap: 'wrap', marginBottom: '12px' }}>
              <h2 id="integration-drive-heading" style={{ margin: 0, fontSize: '1.1rem', color: 'var(--text)' }}>Google Drive</h2>
              <StatusBadge loading={loading} connected={driveStatus.connected}
                icon={<svg aria-hidden="true" focusable="false" width="34" height="34" viewBox="0 0 87.3 78" xmlns="http://www.w3.org/2000/svg"><path d="m6.6 66.85 3.85 6.65c.8 1.4 1.95 2.5 3.3 3.3l13.75-23.8h-27.5c0 1.55.4 3.1 1.2 4.5z" fill="#0066da"/><path d="m43.65 25-13.75-23.8c-1.35.8-2.5 1.9-3.3 3.3l-25.4 44a9.06 9.06 0 0 0 -1.2 4.5h27.5z" fill="#00ac47"/><path d="m73.55 76.8c1.35-.8 2.5-1.9 3.3-3.3l1.6-2.75 7.65-13.25c.8-1.4 1.2-2.95 1.2-4.5h-27.502l5.852 11.5z" fill="#ea4335"/><path d="m43.65 25 13.75-23.8c-1.35-.8-2.9-1.2-4.5-1.2h-18.5c-1.6 0-3.15.45-4.5 1.2z" fill="#00832d"/><path d="m59.8 53h-32.3l-13.75 23.8c1.35.8 2.9 1.2 4.5 1.2h50.8c1.6 0 3.15-.45 4.5-1.2z" fill="#2684fc"/><path d="m73.4 26.5-12.7-22c-.8-1.4-1.95-2.5-3.3-3.3l-13.75 23.8 16.15 28h27.45c0-1.55-.4-3.1-1.2-4.5z" fill="#ffba00"/></svg>}
              />
            </div>
            <p style={{ margin: 0, fontSize: '0.875rem', color: 'var(--text-secondary)', lineHeight: 1.6 }}>
              Connect your organization&apos;s Google Drive to automatically store uploaded finance documents and generate reports.
            </p>
            <p style={{ margin: '10px 0 0', fontSize: '0.8rem', color: 'var(--text-secondary)', lineHeight: 1.6 }}>
              SPARK requests Google Drive file access only for files, folders, and Google Sheets reports created or used
              through SPARK. After approval, SPARK stores the connected Google email, an encrypted refresh token, Drive
              file or folder IDs, and app-created spreadsheet IDs so uploads and transaction reports stay in sync. It
              does not request access to browse every file in your Drive. Review the{' '}
              <Link className="legal-link" to="/privacy-policy">Privacy Policy</Link>
              {' '}and{' '}
              <Link className="legal-link" to="/terms-of-service">Terms</Link>
              .
            </p>
          </div>
          <div style={{ padding: '16px 24px', flex: 1 }}>
            {driveStatus.connected ? (
              <div>
                <div style={{ fontSize: '0.72rem', fontWeight: 700, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.06em', marginBottom: '4px' }}>Connected Account</div>
                <div style={{ color: 'var(--text)', fontSize: '0.9rem' }}>{driveStatus.google_email || 'No email available'}</div>
              </div>
            ) : (
              <p style={{ margin: 0, fontSize: '0.85rem', color: 'var(--text-muted)' }}>Not connected. Click below to authorize.</p>
            )}
          </div>
          <div style={{ padding: '14px 24px', borderTop: '1px solid var(--border)', background: 'var(--panel-soft)' }}>
            <button
              type="button"
              onClick={connectDrive}
              disabled={loading || !organizationId}
              className={driveStatus.connected ? 'secondary-btn' : ''}
              style={{ width: '100%' }}
            >
              {driveStatus.connected ? 'Reconnect Google Drive' : 'Connect Google Drive'}
            </button>
          </div>
        </section>

        {/* Telegram */}
        <section className="premium-card" aria-labelledby="integration-telegram-heading" style={{ display: 'flex', flexDirection: 'column', padding: 0, overflow: 'hidden' }}>
          <div style={{ padding: '24px', borderBottom: '1px solid var(--border)' }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '12px', flexWrap: 'wrap', marginBottom: '12px' }}>
              <h2 id="integration-telegram-heading" style={{ margin: 0, fontSize: '1.1rem', color: 'var(--text)' }}>Telegram Bot</h2>
              <StatusBadge loading={false} connected={isTelegramLinked} hoverText={isTelegramLinked ? 'Linked' : 'Not linked'}
                icon={<svg aria-hidden="true" focusable="false" width="34" height="34" viewBox="0 0 24 24" fill="none"><circle cx="12" cy="12" r="12" fill="#2AABEE"/><path fill="#fff" d="M5.4 11.8l11.4-4.4c.5-.2.9.1.8.6l-1.9 9.1c-.1.5-.4.7-.8.4l-2.3-1.7-1.1 1.1c-.1.1-.3.2-.5.2l.2-2.4 4.3-3.9c.2-.2-.1-.3-.3-.1l-5.3 3.3-2.3-.7c-.5-.2-.5-.5.1-.7z"/></svg>}
              />
            </div>
            <p style={{ margin: 0, fontSize: '0.875rem', color: 'var(--text-secondary)', lineHeight: 1.6 }}>
              Get instant alerts, submit expenses via chat, and query your startup&apos;s financial metrics directly from Telegram.
            </p>
          </div>
          <div style={{ padding: '16px 24px', flex: 1 }}>
            <div style={{ fontSize: '0.72rem', fontWeight: 700, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.06em', marginBottom: '4px' }}>
              {isTelegramLinked ? 'Linked Account' : 'Join Link'}
            </div>
            <div style={{ color: 'var(--text)', fontSize: '0.9rem' }}>
              {isTelegramLinked
                ? `Telegram linked${user?.telegram_id ? ` (${user.telegram_id})` : ''}`
                : 'Retrieve invite link from the Team page'}
            </div>
          </div>
          <div style={{ padding: '14px 24px', borderTop: '1px solid var(--border)', background: 'var(--panel-soft)', display: 'flex', gap: '12px' }}>
            <button type="button" className="secondary-btn" onClick={onOpenTeam} style={{ flex: 1 }}>
              View on Team
            </button>
            {isTelegramLinked && (
              <button
                type="button"
                className="secondary-btn"
                onClick={() => setPendingDisconnect('telegram')}
                style={{ flex: 1, borderColor: 'var(--error-border)', color: 'var(--error-text)' }}
              >
                Disconnect Telegram
              </button>
            )}
          </div>
        </section>

        {/* WhatsApp */}
        <section className="premium-card" aria-labelledby="integration-whatsapp-heading" style={{ display: 'flex', flexDirection: 'column', padding: 0, overflow: 'hidden' }}>
          <div style={{ padding: '24px', borderBottom: '1px solid var(--border)' }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '12px', flexWrap: 'wrap', marginBottom: '12px' }}>
              <h2 id="integration-whatsapp-heading" style={{ margin: 0, fontSize: '1.1rem', color: 'var(--text)' }}>WhatsApp Bot</h2>
              <StatusBadge loading={false} connected={isWhatsappLinked} hoverText={isWhatsappLinked ? 'Linked' : 'Not linked'}
                icon={<svg aria-hidden="true" focusable="false" width="34" height="34" viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg" fill="#25D366"><path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0012.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 005.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 00-3.48-8.413Z"/></svg>}
              />
            </div>
            <p style={{ margin: 0, fontSize: '0.875rem', color: 'var(--text-secondary)', lineHeight: 1.6 }}>
              Submit expenses, upload receipts, and check organizational metrics using WhatsApp messages.
            </p>
          </div>
          <div style={{ padding: '16px 24px', flex: 1 }}>
            <div style={{ fontSize: '0.72rem', fontWeight: 700, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.06em', marginBottom: '4px' }}>
              {isWhatsappLinked ? 'Linked Account' : 'Join Link'}
            </div>
            <div style={{ color: 'var(--text)', fontSize: '0.9rem' }}>
              {isWhatsappLinked
                ? `WhatsApp linked${user?.whatsapp_id ? ` (${user.whatsapp_id})` : ''}`
                : 'Retrieve invite link or join code from the Team page'}
            </div>
          </div>
          <div style={{ padding: '14px 24px', borderTop: '1px solid var(--border)', background: 'var(--panel-soft)', display: 'flex', gap: '12px' }}>
            <button type="button" className="secondary-btn" onClick={onOpenTeam} style={{ flex: 1 }}>
              View on Team
            </button>
            {isWhatsappLinked && (
              <button
                type="button"
                className="secondary-btn"
                onClick={() => setPendingDisconnect('whatsapp')}
                style={{ flex: 1, borderColor: 'var(--error-border)', color: 'var(--error-text)' }}
              >
                Disconnect WhatsApp
              </button>
            )}
          </div>
        </section>

        {/* Google Sheets */}
        <section className="premium-card" aria-labelledby="integration-sheets-heading" style={{ display: 'flex', flexDirection: 'column', padding: 0, overflow: 'hidden' }}>
          <div style={{ padding: '24px', borderBottom: '1px solid var(--border)' }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '12px', flexWrap: 'wrap', marginBottom: '12px' }}>
              <h2 id="integration-sheets-heading" style={{ margin: 0, fontSize: '1.1rem', color: 'var(--text)' }}>Google Sheets Sync</h2>
              <StatusBadge loading={loading} connected={driveStatus.connected} hoverText={driveStatus.connected ? 'Ready' : 'Needs Drive'}
                icon={<svg aria-hidden="true" focusable="false" width="34" height="34" viewBox="0 0 24 24" fill="none"><path fill="#0F9D58" d="M14.5 2H5C4.4 2 4 2.4 4 3v18c0 .6.4 1 1 1h14c.6 0 1-.4 1-1V7.5L14.5 2z"/><path fill="#000" fillOpacity=".2" d="M14.5 8h5.5l-5.5-6v6z"/><path fill="#fff" d="M8 12h8v2H8v-2zm0 4h8v2H8v-2zm0-8h5v2H8V8z"/></svg>}
              />
            </div>
            <p style={{ margin: 0, fontSize: '0.875rem', color: 'var(--text-secondary)', lineHeight: 1.6 }}>
              Export organisation-specific transaction views into Google Sheets with dedicated `1M`, `3M`, `6M`, and `12M` tabs for high-volume browsing.
            </p>
          </div>
          <div style={{ padding: '16px 24px', flex: 1 }}>
            {driveStatus.connected ? (
              <p style={{ margin: 0, fontSize: '0.85rem', color: 'var(--text-muted)', lineHeight: 1.6 }}>
                Google Sheets is available from the Transactions page. Sheet edits stay in Sheets only and do not update database transactions.
              </p>
            ) : (
              <p style={{ margin: 0, fontSize: '0.85rem', color: 'var(--text-muted)', lineHeight: 1.6 }}>
                Connect Google Drive first so SPARK can create and sync the organisation&apos;s Google Sheet.
              </p>
            )}
          </div>
          <div style={{ padding: '14px 24px', borderTop: '1px solid var(--border)', background: 'var(--panel-soft)' }}>
            {!driveStatus.connected ? (
              <button type="button" onClick={connectDrive} disabled={loading || !organizationId} style={{ width: '100%' }}>
                Connect to Enable Sheets
              </button>
            ) : (
              <button type="button" className="secondary-btn" disabled style={{ width: '100%' }}>
                Open from Transactions
              </button>
            )}
          </div>
        </section>

        {/* AI Services */}
        <section className="premium-card" aria-labelledby="integration-ai-heading" style={{ display: 'flex', flexDirection: 'column', padding: 0, overflow: 'hidden' }}>
          <div style={{ padding: '24px', borderBottom: '1px solid var(--border)' }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '12px', flexWrap: 'wrap', marginBottom: '12px' }}>
              <h2 id="integration-ai-heading" style={{ margin: 0, fontSize: '1.1rem', color: 'var(--text)' }}>AI Services (LLM &amp; OCR)</h2>
              <StatusBadge loading={false} connected={true} hoverText="System Active"
                icon={<svg aria-hidden="true" focusable="false" width="34" height="34" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="10"/><line x1="2" y1="12" x2="22" y2="12"/><path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"/></svg>}
              />
            </div>
            <p style={{ margin: 0, fontSize: '0.875rem', color: 'var(--text-secondary)', lineHeight: 1.6 }}>
              Power the financial insight assistant and automated receipt OCR capabilities with advanced AI processing.
            </p>
          </div>
          <div style={{ padding: '16px 24px', flex: 1 }}>
            <div style={{ fontSize: '0.72rem', fontWeight: 700, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.06em', marginBottom: '4px' }}>Capabilities</div>
            <div style={{ color: 'var(--text)', fontSize: '0.9rem' }}>Receipt parsing · Financial assistant</div>
          </div>
          <div style={{ padding: '14px 24px', borderTop: '1px solid var(--border)', background: 'var(--panel-soft)' }}>
            <button type="button" className="secondary-btn" disabled style={{ width: '100%' }}>
              System Managed
            </button>
          </div>
        </section>

      </div>
    </div>
  );
}
export default IntegrationsPage;
