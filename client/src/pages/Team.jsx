import { deferEffect } from '../lib/defer-effect';
import { useState, useEffect, useCallback, useMemo } from 'react';
import { get, post, del, patch } from '../services/http';
import { endpoints } from '../services/endpoints';
import { pageCache } from '../services/page-cache';
import { ExternalLinkCue } from '../components/ui/accessibility';

const ROLES = ['member', 'admin', 'co-founder', 'founder'];
const WHATSAPP_BOT_NUMBER = '14155238886';
const WHATSAPP_BOT_DISPLAY_NUMBER = '+1 (415) 523-8886';
const WHATSAPP_SANDBOX_JOIN_MESSAGE = 'join or-syllable';

function getWhatsappJoinMessage(joinCode) {
  return joinCode ? `join_${joinCode}` : '';
}

function getWhatsappSandboxLink(organization) {
  if (organization?.whatsapp_join_link) {
    return organization.whatsapp_join_link;
  }

  return `https://wa.me/${WHATSAPP_BOT_NUMBER}?text=${encodeURIComponent(WHATSAPP_SANDBOX_JOIN_MESSAGE)}`;
}

function getWhatsappAppJoinLink(organization) {
  const message = organization?.whatsapp_join_message || getWhatsappJoinMessage(organization?.join_code);
  const botNumber = organization?.whatsapp_bot_number || WHATSAPP_BOT_NUMBER;
  return organization?.whatsapp_workspace_join_link
    || `https://wa.me/${botNumber}?text=${encodeURIComponent(message)}`;
}

function getWhatsappDisplayNumber(organization) {
  const botNumber = organization?.whatsapp_bot_number;
  if (!botNumber) {
    return WHATSAPP_BOT_DISPLAY_NUMBER;
  }

  if (/^1\d{10}$/.test(botNumber)) {
    return `+1 (${botNumber.slice(1, 4)}) ${botNumber.slice(4, 7)}-${botNumber.slice(7)}`;
  }

  return `+${botNumber}`;
}

const ROLE_COLORS = {
  founder:      { bg: 'rgba(109, 40, 217, 0.12)', text: 'var(--accent-purple)', border: 'rgba(109, 40, 217, 0.35)' },
  'co-founder': { bg: 'rgba(109, 40, 217, 0.12)', text: 'var(--accent-purple)', border: 'rgba(109, 40, 217, 0.35)' },
  admin:        { bg: 'var(--notice-bg)',          text: 'var(--notice-text)',  border: 'var(--notice-border)' },
  member:       { bg: 'rgba(100, 116, 139, 0.1)',  text: 'var(--text-secondary)', border: 'var(--border-strong)' },
};

function RoleBadge({ role }) {
  const c = ROLE_COLORS[role] || ROLE_COLORS.member;
  return (
    <span style={{
      display: 'inline-block',
      padding: '2px 10px',
      borderRadius: '20px',
      fontSize: '0.75rem',
      fontWeight: 600,
      textTransform: 'capitalize',
      letterSpacing: '0.03em',
      background: c.bg,
      color: c.text,
      border: `1px solid ${c.border}`,
    }}>
      {role}
    </span>
  );
}

function getInitials(email = '') {
  return email.slice(0, 2).toUpperCase();
}

function Avatar({ email }) {
  const colors = ['#4338ca', '#6d28d9', '#be185d', '#0369a1', '#15803d'];
  const idx = (email.charCodeAt(0) || 0) % colors.length;
  return (
    <div aria-hidden="true" style={{
      width: '36px',
      height: '36px',
      borderRadius: '50%',
      background: colors[idx],
      color: '#fff',
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      fontSize: '0.8rem',
      fontWeight: 700,
      flexShrink: 0,
    }}>
      {getInitials(email)}
    </div>
  );
}

export default function TeamPage({ activeOrganizationId, token, user }) {
  const organizationId = activeOrganizationId || '';
  const myRole = user?.organizations?.find(o => o.id === organizationId)?.role || 'member';
  const isFounder = ['founder', 'co-founder'].includes(myRole);

  const [members, setMembers] = useState([]);
  const [invitations, setInvitations] = useState([]);
  const [createdInvitation, setCreatedInvitation] = useState(null);
  const inviteLink = createdInvitation?.url || '';
  const [invitationError, setInvitationError] = useState('');
  const [revokingInvite, setRevokingInvite] = useState('');
  const [orgInfo, setOrgInfo] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  // Add member form
  const [addEmail, setAddEmail] = useState('');
  const [addRole, setAddRole] = useState('member');
  const [adding, setAdding] = useState(false);
  const [addError, setAddError] = useState('');

  // Inline role change state: { [userId]: newRole }
  const [pendingRoles, setPendingRoles] = useState({});
  const [savingRole, setSavingRole] = useState('');

   // { [userId]: boolean }

  // Confirm delete state
  const [confirmDeleteId, setConfirmDeleteId] = useState('');
  const [deleting, setDeleting] = useState('');

  const authHeaders = useMemo(() => ({ token, headers: { 'X-Organization-Id': organizationId } }), [token, organizationId]);

  const fetchTeam = useCallback(async () => {
    if (!token || !organizationId) { setLoading(false); return; }

    // Serve from cache immediately if present
    const cached = pageCache.get('team', organizationId);
    if (cached) {
      setMembers(cached.data.members || []);
      setInvitations(cached.data.invitations || []);
      setOrgInfo(cached.data.organization || null);
      setLoading(false);
      if (!pageCache.isStale('team', organizationId)) return;
    }

    if (!cached) setLoading(true);
    setError('');
    setInvitationError('');
    let team;
    let pending;
    const rosterRequest = get(endpoints.organizationsTeam, authHeaders)
      .then(result => {
        team = result;
        setMembers(result.members || []);
        setOrgInfo(result.organization || null);
      })
      .catch(err => { if (!cached) setError(err.message || 'Failed to load team.'); })
      .finally(() => setLoading(false));
    const invitationsRequest = get(endpoints.organizationsTeamInvitations, authHeaders)
      .then(result => { pending = result.items || []; setInvitations(pending); })
      .catch(err => setInvitationError(`Pending invitations could not be loaded: ${err.message || 'Please try again.'}`));
    await Promise.allSettled([rosterRequest, invitationsRequest]);
    if (team && pending) pageCache.set('team', organizationId, { ...team, invitations: pending });
    else pageCache.bust('team', organizationId);
  }, [token, organizationId, authHeaders]);

  useEffect(() => deferEffect(() => { fetchTeam();
  }), [fetchTeam]);

  async function handleAddMember(e) {
    e.preventDefault();
    if (adding || !addEmail.trim()) return;
    setAdding(true);
    setAddError('');
    setNotice('');
    try {
      const finalRole = addRole;
      const result = await post(
        endpoints.organizationsTeamInvitations,
        { email: addEmail.trim().toLowerCase(), role: finalRole },
        authHeaders
      );
      setAddEmail('');
      setAddRole('member');

      setCreatedInvitation({ id: result.invitation.id, url: result.invite_url });
      setNotice(`Invitation created for ${addEmail.trim()}. Copy the link and share it with them.`);
      pageCache.bust('team', organizationId);
      fetchTeam();
    } catch (err) {
      setAddError(err.message || 'Failed to create invitation.');
    } finally {
      setAdding(false);
    }
  }

  async function revokeInvitation(id) {
    if (revokingInvite) return;
    setRevokingInvite(id); setError('');
    try {
      await del(`${endpoints.organizationsTeamInvitations}/${id}`, authHeaders);
      setInvitations(items => items.filter(item => item.id !== id));
      setCreatedInvitation(current => current?.id === id ? null : current);
      pageCache.bust('team', organizationId);
      setNotice('Invitation revoked.');
    } catch (failure) { setError(failure.message || 'Failed to revoke invitation.'); }
    finally { setRevokingInvite(''); }
  }

  async function handleRemoveMember(userId, email) {
    setDeleting(userId);
    setNotice('');
    try {
      await del(`${endpoints.organizationsTeamMembers}/${userId}`, authHeaders);
      setMembers(prev => prev.filter(m => m.user_id !== userId));
      setConfirmDeleteId('');
      setNotice(`${email} has been removed.`);
      // Update cache optimistically
      const cached = pageCache.get('team', organizationId);
      if (cached) pageCache.set('team', organizationId, { ...cached.data, members: cached.data.members.filter(m => m.user_id !== userId) });
      pageCache.bust('insights_config', organizationId);
    } catch (err) {
      setError(err.message || 'Failed to remove member.');
    } finally {
      setDeleting('');
    }
  }

  async function handleUpdateRole(userId, email) {
    const newRole = pendingRoles[userId];
    if (newRole === undefined) return;
    setSavingRole(userId);
    setNotice('');
    try {
      await patch(
        `${endpoints.organizationsTeamMembers}/${userId}`,
        { role: newRole },
        authHeaders
      );
      setMembers(prev => prev.map(m => m.user_id === userId ? { ...m, role: newRole } : m));
      setPendingRoles(prev => { const next = { ...prev }; delete next[userId]; return next; });

      setNotice(`${email}'s role updated to ${newRole}.`);
      // Update cache optimistically
      const cached = pageCache.get('team', organizationId);
      if (cached) pageCache.set('team', organizationId, { ...cached.data, members: cached.data.members.map(m => m.user_id === userId ? { ...m, role: newRole } : m) });
      pageCache.bust('insights_config', organizationId);
    } catch (err) {
      setError(err.message || 'Failed to update role.');
    } finally {
      setSavingRole('');
    }
  }

  const formatDate = (iso) => {
    if (!iso) return '—';
    try { return new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }); }
    catch { return '—'; }
  };

  return (
    <div className="premium-page-container">
      {/* Header */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: '32px', flexWrap: 'wrap', gap: '16px' }}>
        <div>
          <h1 style={{ fontSize: '1.5rem', fontWeight: 600, margin: '0 0 6px 0' }}>Team Management</h1>
          <p style={{ color: 'var(--text-secondary)', margin: 0, fontSize: '0.9rem' }}>
            {orgInfo?.name || 'Your Organization'} · {members.length} {members.length === 1 ? 'member' : 'members'}
          </p>
        </div>
        {orgInfo?.join_link && (
          <a
            href={orgInfo.join_link}
            target="_blank"
            rel="noreferrer"
            style={{
              display: 'inline-flex', alignItems: 'center', gap: '6px',
              padding: '8px 16px', borderRadius: '6px', fontSize: '0.85rem', fontWeight: 600,
              background: 'var(--notice-bg)', color: 'var(--notice-text)', border: '1px solid var(--notice-border)',
              textDecoration: 'none',
            }}
          >
            <svg aria-hidden="true" focusable="false" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z"/></svg>
            Telegram Invite Link
            <ExternalLinkCue />
          </a>
        )}
      </div>

      {/* Notices */}
      {notice && (
        <div role="status" aria-live="polite" style={{ marginBottom: '20px', padding: '12px 16px', borderRadius: '8px', background: 'var(--success-bg)', border: '1px solid var(--success-border)', color: 'var(--success-text)', fontSize: '0.875rem' }}>
          {notice}
        </div>
      )}
      {error && (
        <div role="alert" style={{ marginBottom: '20px', padding: '12px 16px', borderRadius: '8px', background: 'var(--error-bg)', border: '1px solid var(--error-border)', color: 'var(--error-text)', fontSize: '0.875rem' }}>
          {error}
        </div>
      )}

      {/* Add Member Card — founder only */}
      {isFounder && (
        <section className="premium-card" aria-labelledby="team-invite-heading" style={{ marginBottom: '24px' }}>
          <div className="premium-card-header">
            <h2 id="team-invite-heading" className="premium-card-title">Invite New Member</h2>
          </div>
          <div style={{ padding: '22px 24px 24px' }}>
            <form onSubmit={handleAddMember} style={{ display: 'flex', gap: '12px', alignItems: 'flex-end', flexWrap: 'wrap' }}>
              <div style={{ flex: '1 1 260px' }}>
                <label htmlFor="invite-email" style={{ display: 'block', fontSize: '0.78rem', textTransform: 'uppercase', fontWeight: 600, color: 'var(--text-secondary)', marginBottom: '8px' }}>
                  Email Address
                </label>
                <input
                  id="invite-email"
                  className="premium-input"
                  type="email"
                  placeholder="teammate@example.com"
                  value={addEmail}
                  onChange={e => { setAddEmail(e.target.value); setAddError(''); }}
                  style={{ width: '100%' }}
                  disabled={adding}
                  aria-invalid={Boolean(addError)}
                  aria-describedby={addError ? 'invite-email-error' : undefined}
                  required
                />
              </div>
              <div style={{ flex: '0 0 150px' }}>
                <label htmlFor="invite-role" style={{ display: 'block', fontSize: '0.78rem', textTransform: 'uppercase', fontWeight: 600, color: 'var(--text-secondary)', marginBottom: '8px' }}>
                  Role
                </label>
                {<select
                    id="invite-role"
                    className="premium-input"
                    value={addRole}
                    onChange={e => setAddRole(e.target.value)}
                    disabled={adding}
                    style={{ width: '100%' }}
                  >
                    {ROLES.filter(r => r !== 'founder').map(r => (
                      <option key={r} value={r}>
                        {r.charAt(0).toUpperCase() + r.slice(1)}
                      </option>
                    ))}
                  </select>}
              </div>
              <div style={{ padding: '0 0 1px' }}>
                <button
                  type="submit"
                  disabled={adding || !addEmail.trim()}
                  style={{ whiteSpace: 'nowrap', opacity: adding ? 0.7 : 1, padding: '0 18px' }}
                >
                  {adding ? 'Creating…' : '+ Create invitation'}
                </button>
              </div>
            </form>
            {addError && (
              <p id="invite-email-error" role="alert" style={{ color: 'var(--error-text)', fontSize: '0.85rem', margin: '10px 0 0' }}>{addError}</p>
            )}
            <p style={{ marginTop: '12px', fontSize: '0.8rem', color: 'var(--text-muted)', marginBottom: 0 }}>
              Invite by email, then share the link. New members create their account directly in this workspace. Links expire in 7 days; email is not sent automatically.
            </p>
            {inviteLink && <div style={{ display: 'flex', gap: '10px', marginTop: '14px', flexWrap: 'wrap' }}>
              <input aria-label="Invitation link" value={inviteLink} readOnly style={{ flex: '1 1 240px', minWidth: 0 }} />
              <button type="button" onClick={async () => {
                try { await navigator.clipboard.writeText(inviteLink); setNotice('Invitation link copied.'); }
                catch { setAddError('Select the invitation link and copy it manually.'); }
              }}>Copy link</button>
            </div>}
            {invitationError && <p role="alert" style={{ color: 'var(--accent-red)', marginTop: '12px', fontSize: '.85rem' }}>{invitationError}</p>}
            {invitations.length > 0 && <section aria-labelledby="pending-invitations-heading" style={{ marginTop: '22px' }}>
              <h3 id="pending-invitations-heading" style={{ margin: '0 0 12px', fontSize: '0.95rem' }}>Pending invitations</h3>
              {invitations.map(invitation => <div key={invitation.id} style={{ display: 'flex', gap: '12px', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', padding: '10px 0', borderTop: '1px solid var(--border)' }}>
                <div style={{ minWidth: 0, overflowWrap: 'anywhere' }}><strong>{invitation.email}</strong><div style={{ color: 'var(--text-secondary)', fontSize: '.8rem', marginTop: '4px' }}>{invitation.role} · Expires {formatDate(invitation.expires_at)}</div></div>
                <button
                  type="button"
                  className="secondary-btn"
                  aria-label={`Revoke invitation for ${invitation.email}`}
                  disabled={Boolean(revokingInvite)}
                  onClick={() => revokeInvitation(invitation.id)}
                >
                  {revokingInvite === invitation.id ? 'Revoking…' : 'Revoke'}
                </button>
              </div>)}
            </section>}
          </div>
        </section>
      )}

      {/* Team Table */}
      <section className="premium-card" aria-labelledby="team-members-heading" style={{ padding: 0, overflow: 'hidden' }}>
        <div className="premium-card-header" style={{ padding: '18px 24px' }}>
          <h2 id="team-members-heading" className="premium-card-title">Members</h2>
        </div>

        {loading ? (
          <div role="status" aria-live="polite" style={{ padding: '48px', textAlign: 'center', color: 'var(--text-secondary)' }}>
            <div style={{ marginBottom: '12px' }}>
              <svg aria-hidden="true" focusable="false" style={{ animation: 'spin 1s linear infinite' }} width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M21 12a9 9 0 11-6.219-8.56"/></svg>
            </div>
            Loading team…
          </div>
        ) : members.length === 0 ? (
          <div style={{ padding: '48px', textAlign: 'center', color: 'var(--text-secondary)' }}>
            No members found. Add your first team member above.
          </div>
        ) : (
          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse' }}>
              <caption className="sr-only">Organization team members</caption>
              <thead>
                <tr style={{ borderBottom: '1px solid var(--border)' }}>
                  {['Member', 'Role', 'Joined', isFounder ? 'Actions' : ''].filter(Boolean).map(h => (
                    <th key={h} scope="col" style={{ padding: '10px 24px', textAlign: 'left', fontSize: '0.72rem', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.08em', color: 'var(--text-muted)' }}>
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {members.map((m, i) => {
                  const isMe = m.user_id === user?.id;
                  const isOtherFounder = m.role === 'founder' && !isMe;
                  const pendingRole = pendingRoles[m.user_id];
                  const roleChanged = pendingRole && pendingRole !== m.role;
                  const isDeleting = deleting === m.user_id;
                  const confirmingDelete = confirmDeleteId === m.user_id;

                  return (
                    <tr key={m.user_id} style={{ borderBottom: i < members.length - 1 ? '1px solid var(--border)' : 'none', transition: 'background 0.15s' }}
                      onMouseEnter={e => e.currentTarget.style.background = 'var(--panel-soft)'}
                      onMouseLeave={e => e.currentTarget.style.background = 'transparent'}
                    >
                      {/* Member Info */}
                      <td style={{ padding: '14px 24px' }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                          <Avatar email={m.email} />
                          <div>
                            <div style={{ fontWeight: 500, fontSize: '0.9rem' }}>
                              {m.email}
                              {isMe && <span style={{ marginLeft: '8px', fontSize: '0.72rem', color: 'var(--text-muted)', fontWeight: 400 }}>(you)</span>}
                            </div>
                            {m.telegram_id && (
                              <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)', marginTop: '2px', display: 'flex', alignItems: 'center', gap: '4px' }}>
                                <svg aria-hidden="true" focusable="false" width="12" height="12" viewBox="0 0 24 24" fill="none"><circle cx="12" cy="12" r="12" fill="#2AABEE"/><path fill="#fff" d="M5.4 11.8l11.4-4.4c.5-.2.9.1.8.6l-1.9 9.1c-.1.5-.4.7-.8.4l-2.3-1.7-1.1 1.1c-.1.1-.3.2-.5.2l.2-2.4 4.3-3.9c.2-.2-.1-.3-.3-.1l-5.3 3.3-2.3-.7c-.5-.2-.5-.5.1-.7z"/></svg>
                                Telegram Linked
                              </div>
                            )}
                            {m.whatsapp_id && (
                              <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)', marginTop: '2px', display: 'flex', alignItems: 'center', gap: '4px' }}>
                                <svg aria-hidden="true" focusable="false" width="12" height="12" viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg" fill="#25D366"><path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0012.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 005.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 00-3.48-8.413Z"/></svg>
                                WhatsApp Linked
                              </div>
                            )}
                          </div>
                        </div>
                      </td>

                      {/* Role */}
                      <td style={{ padding: '14px 24px' }}>
                        {isFounder && !isMe && !isOtherFounder ? (
                          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                            <select
                              aria-label={`Role for ${m.email}`}
                              className="premium-input"
                              value={pendingRole || m.role}
                              onChange={e => setPendingRoles(prev => ({ ...prev, [m.user_id]: e.target.value }))}
                              style={{ padding: '6px 10px', fontSize: '0.83rem', minWidth: '110px', height: '36px' }}
                              disabled={savingRole === m.user_id}
                            >
                              {ROLES.filter(r => r !== 'founder' || myRole === 'founder').map(r => (
                                <option key={r} value={r}>
                                  {r.charAt(0).toUpperCase() + r.slice(1)}
                                </option>
                              ))}
                              {!ROLES.includes(m.role) && (
                                <option value={m.role}>
                                  {m.role}
                                </option>
                              )}
                            </select>
                            {roleChanged && (
                              <button
                                type="button"
                                aria-label={`Save role for ${m.email}`}
                                onClick={() => handleUpdateRole(m.user_id, m.email)}
                                disabled={savingRole === m.user_id}
                                style={{ height: '36px', padding: '0 12px', fontSize: '0.8rem', background: 'var(--btn-primary-bg)', color: '#fff', border: 'none', borderRadius: '6px', cursor: 'pointer', opacity: savingRole === m.user_id ? 0.7 : 1 }}
                              >
                                {savingRole === m.user_id ? '…' : 'Save'}
                              </button>
                            )}
                          </div>
                        ) : (
                          <RoleBadge role={m.role} />
                        )}
                      </td>

                      {/* Joined */}
                      <td style={{ padding: '14px 24px', fontSize: '0.85rem', color: 'var(--text-secondary)' }}>
                        {formatDate(m.joined_at)}
                      </td>

                      {/* Actions (founder only) */}
                      {isFounder && (
                        <td style={{ padding: '14px 24px' }}>
                          {!isMe && !isOtherFounder && (
                            confirmingDelete ? (
                              <div role="group" aria-label={`Confirm removing ${m.email}`} style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                                <span style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>Remove?</span>
                                <button
                                  type="button"
                                  aria-label={`Confirm removing ${m.email}`}
                                  onClick={() => handleRemoveMember(m.user_id, m.email)}
                                  disabled={isDeleting}
                                  style={{ height: '34px', padding: '0 12px', fontSize: '0.8rem', background: 'var(--error-bg)', color: 'var(--error-text)', border: '1px solid var(--error-border)', borderRadius: '6px', cursor: 'pointer' }}
                                >
                                  {isDeleting ? '…' : 'Confirm'}
                                </button>
                                <button
                                  type="button"
                                  aria-label={`Cancel removing ${m.email}`}
                                  onClick={() => setConfirmDeleteId('')}
                                  style={{ height: '34px', padding: '0 12px', fontSize: '0.8rem', background: 'transparent', color: 'var(--text-secondary)', border: '1px solid var(--border-strong)', borderRadius: '6px', cursor: 'pointer' }}
                                >
                                  Cancel
                                </button>
                              </div>
                            ) : (
                              <button
                                type="button"
                                aria-label={`Remove ${m.email} from team`}
                                onClick={() => setConfirmDeleteId(m.user_id)}
                                style={{ height: '34px', padding: '0 14px', fontSize: '0.8rem', background: 'transparent', color: 'var(--error-text)', border: '1px solid var(--error-border)', borderRadius: '6px', cursor: 'pointer' }}
                              >
                                Remove
                              </button>
                            )
                          )}
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Invite Links — single combined card */}
      {isFounder && (orgInfo?.join_link || orgInfo?.whatsapp_join_link || orgInfo?.join_code) && (
        <section className="premium-card" aria-labelledby="team-invite-links-heading" style={{ marginTop: '24px' }}>
          <div className="premium-card-header">
            <h2 id="team-invite-links-heading" className="premium-card-title">Invite Links</h2>
          </div>

          <div style={{ padding: '20px 22px 24px', display: 'flex', flexDirection: 'row', flexWrap: 'wrap', gap: '24px' }}>

            {/* Telegram row */}
            {orgInfo?.join_link && (
              <div style={{ flex: '1 1 300px', minWidth: 0 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '10px' }}>
                  <svg aria-hidden="true" focusable="false" width="22" height="22" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" style={{ flexShrink: 0 }}>
                    <circle cx="12" cy="12" r="12" fill="#2AABEE"/>
                    <path fill="#fff" d="M5.4 11.8l11.4-4.4c.5-.2.9.1.8.6l-1.9 9.1c-.1.5-.4.7-.8.4l-2.3-1.7-1.1 1.1c-.1.1-.3.2-.5.2l.2-2.4 4.3-3.9c.2-.2-.1-.3-.3-.1l-5.3 3.3-2.3-.7c-.5-.2-.5-.5.1-.7z"/>
                  </svg>
                  <h3 style={{ margin: 0, fontSize: '0.88rem', fontWeight: 600, color: 'var(--text)' }}>Telegram</h3>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: '12px', flexWrap: 'wrap' }}>
                  <a
                    href={orgInfo.join_link}
                    target="_blank"
                    rel="noreferrer"
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      maxWidth: '100%',
                      padding: '10px 18px',
                      borderRadius: '8px',
                      background: 'var(--panel-soft)',
                      border: '1px solid var(--border-strong)',
                      color: 'var(--accent-telegram)',
                      textDecoration: 'none',
                      fontFamily: 'monospace',
                      fontSize: '0.9rem',
                      fontWeight: 600,
                      overflowWrap: 'anywhere',
                    }}
                  >
                    {orgInfo.join_link}
                    <ExternalLinkCue />
                  </a>
                  <button
                    type="button"
                    onClick={() => navigator.clipboard.writeText(orgInfo.join_link).then(() => setNotice('Telegram join link copied!'))}
                    style={{ height: '42px', padding: '0 18px', fontSize: '0.85rem', background: 'transparent', border: '1px solid var(--border-strong)', borderRadius: '8px', cursor: 'pointer', color: 'var(--text-primary)', whiteSpace: 'nowrap' }}
                  >
                    Copy Link
                  </button>
                </div>
              </div>
            )}

            {/* WhatsApp row */}
            {(orgInfo?.whatsapp_join_link || orgInfo?.join_code) && (
              <div style={{ flex: '1 1 300px', minWidth: 0 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '10px' }}>
                  <svg aria-hidden="true" focusable="false" width="22" height="22" viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg" fill="#25D366" style={{ flexShrink: 0 }}>
                    <path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0012.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 005.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 00-3.48-8.413Z"/>
                  </svg>
                  <h3 style={{ margin: 0, fontSize: '0.88rem', fontWeight: 600, color: 'var(--text)' }}>WhatsApp</h3>
                </div>
                <div style={{ marginBottom: '12px', color: 'var(--text-secondary)', fontSize: '0.85rem', lineHeight: 1.65 }}>
                  <strong style={{ color: 'var(--text)' }}>WhatsApp setup takes two messages to {getWhatsappDisplayNumber(orgInfo)}:</strong>
                  <ol style={{ margin: '8px 0 0', paddingLeft: '20px' }}>
                    <li>
                      Send <code style={{ color: 'var(--accent-whatsapp)', fontWeight: 700 }}>{WHATSAPP_SANDBOX_JOIN_MESSAGE}</code> to connect to the Twilio sandbox.
                    </li>
                    <li>
                      After Twilio confirms, send <code style={{ color: 'var(--accent-whatsapp)', fontWeight: 700 }}>{orgInfo.whatsapp_join_message || getWhatsappJoinMessage(orgInfo.join_code)}</code> to join this SPARK workspace.
                    </li>
                  </ol>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: '12px', flexWrap: 'wrap' }}>
                  <a
                    href={getWhatsappSandboxLink(orgInfo)}
                    target="_blank"
                    rel="noreferrer"
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      padding: '10px 18px',
                      borderRadius: '8px',
                      background: 'var(--btn-success-bg)',
                      border: '1px solid var(--btn-success-bg)',
                      color: '#fff',
                      textDecoration: 'none',
                      fontSize: '0.9rem',
                      fontWeight: 700,
                    }}
                  >
                    1. Connect to Twilio
                    <ExternalLinkCue />
                  </a>
                  <a
                    href={getWhatsappAppJoinLink(orgInfo)}
                    target="_blank"
                    rel="noreferrer"
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      padding: '10px 18px',
                      borderRadius: '8px',
                      background: 'var(--panel-soft)',
                      border: '1px solid var(--success-border)',
                      color: 'var(--accent-whatsapp)',
                      textDecoration: 'none',
                      fontSize: '0.9rem',
                      fontWeight: 700,
                    }}
                  >
                    2. Join SPARK workspace
                    <ExternalLinkCue />
                  </a>
                  <button
                    type="button"
                    onClick={() => {
                      const message = orgInfo.whatsapp_join_message || getWhatsappJoinMessage(orgInfo.join_code);
                      navigator.clipboard.writeText(message).then(() => setNotice('SPARK join message copied!'));
                    }}
                    style={{ height: '42px', padding: '0 18px', fontSize: '0.85rem', background: 'transparent', border: '1px solid var(--border-strong)', borderRadius: '8px', cursor: 'pointer', color: 'var(--text-primary)', whiteSpace: 'nowrap' }}
                  >
                    Copy SPARK Message
                  </button>
                </div>
              </div>
            )}

          </div>
        </section>
      )}

      <style>{`
        @keyframes spin { to { transform: rotate(360deg); } }
        .premium-input { background: var(--panel-soft); border: 1px solid var(--border-strong); border-radius: 6px; padding: 9px 12px; color: var(--text); font-size: 0.875rem; transition: border-color 0.2s; }
        .premium-input:focus { border-color: var(--focus-ring); }
      `}</style>
    </div>
  );
}
