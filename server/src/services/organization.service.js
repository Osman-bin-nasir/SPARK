const organizationsRepository = require('../db/organizations.repository');
const usersRepository = require('../db/users.repository');
const { env } = require('../config/env');
const { HttpError } = require('../utils/http-error');
const policy = require('./member-policy');

function buildJoinLink(joinCode) {
  const botUsername = String(env.telegramBotUsername || '').trim().replace(/^@/, '');

  if (!botUsername || !joinCode) {
    return null;
  }

  return `https://t.me/${botUsername}?start=join_${encodeURIComponent(joinCode)}`;
}

function getWhatsappBotNumber() {
  return String(env.whatsappBotNumber || '').trim().replace(/[^0-9]/g, '');
}

function buildWhatsappMessageLink(message) {
  const botNumber = getWhatsappBotNumber();

  if (!botNumber || !message) {
    return null;
  }

  return `https://wa.me/${botNumber}?text=${encodeURIComponent(message)}`;
}

function buildWhatsappJoinLink(joinCode) {
  const botNumber = String(env.whatsappBotNumber || '').trim().replace(/[^0-9]/g, '');
  const sandboxJoinMessage = String(env.whatsappSandboxJoinMessage || '').trim();

  if (!botNumber || !sandboxJoinMessage || !joinCode) {
    return null;
  }

  return buildWhatsappMessageLink(sandboxJoinMessage);
}

function serializeOrganization(organization) {
  return {
    id: organization.id,
    name: organization.name,
    join_code: organization.join_code,
    join_link: buildJoinLink(organization.join_code),
    whatsapp_bot_number: getWhatsappBotNumber(),
    whatsapp_join_link: buildWhatsappJoinLink(organization.join_code),
    whatsapp_join_message: `join_${organization.join_code}`,
    whatsapp_workspace_join_link: buildWhatsappMessageLink(`join_${organization.join_code}`),
    insights_frequency: organization.insights_frequency,
    insights_recipients: organization.insights_recipients
  };
}

async function getOrganizationTeam({ organizationId }) {
  const [organization, members] = await Promise.all([
    organizationsRepository.findOrganizationById(organizationId),
    organizationsRepository.listOrganizationMembers({ organizationId })
  ]);

  if (!organization) {
    throw new HttpError(404, 'Organization not found');
  }

  return {
    organization: serializeOrganization(organization),
    members
  };
}

async function regenerateOrganizationJoinCode({ organizationId }) {
  const organization = await organizationsRepository.regenerateOrganizationJoinCode({ organizationId });

  if (!organization) {
    throw new HttpError(404, 'Organization not found');
  }

  return {
    organization: serializeOrganization(organization)
  };
}

async function addMemberByEmail({ organizationId, email, role = 'member' }) {
  policy.validateRole(role, { invitation: true });
  const user = await usersRepository.findUserByEmail(email);
  if (!user) {
    throw new HttpError(404, 'User not found. They must create an account first.');
  }
  
  const result = await organizationsRepository.addOrganizationMember({
    organizationId,
    userId: user.id,
    role
  });

  if (result.blocked) {
    throw new HttpError(409, 'User already belongs to another organization');
  }
  
  require('./automation-events').emit('reports-changed');
  return result.membership;
}

async function removeMember({ organizationId, targetUserId, actorId }) {
  return policy.changeMember({ organizationId, targetUserId, actorId, remove: true });
}

async function updateMemberRole({ organizationId, targetUserId, role, actorId }) {
  const membership = await policy.changeMember({ organizationId, targetUserId, role, actorId });
  
  if (!membership) {
    throw new HttpError(404, 'Membership not found');
  }
  
  return membership;
}

async function updateOrganizationSettings({ organizationId, insightsFrequency, insightsRecipients }) {
  if (insightsFrequency && !['weekly', 'monthly', 'none'].includes(insightsFrequency)) {
    throw new HttpError(400, 'Invalid insights frequency: must be weekly, monthly, or none');
  }

  if (insightsRecipients && !['all', 'admins', 'selected'].includes(insightsRecipients)) {
    throw new HttpError(400, 'Invalid insights recipients: must be all, admins, or selected');
  }

  const organization = await organizationsRepository.updateOrganizationSettings({
    organizationId,
    insightsFrequency,
    insightsRecipients
  });

  if (!organization) {
    throw new HttpError(404, 'Organization not found');
  }

  require('./automation-events').emit('reports-changed');
  return organization;
}

async function updateMember({ organizationId, targetUserId, role, receiveInsights, actorId }) {
  if (role !== undefined) return policy.changeMember({ organizationId, targetUserId, role, receiveInsights, actorId });
  const membership = await organizationsRepository.updateOrganizationMember({
    organizationId,
    userId: targetUserId,
    role,
    receiveInsights
  });

  if (!membership) {
    throw new HttpError(404, 'Membership not found');
  }

  require('./automation-events').emit('reports-changed');
  return membership;
}

module.exports = {
  getOrganizationTeam,
  regenerateOrganizationJoinCode,
  addMemberByEmail,
  removeMember,
  updateMemberRole,
  updateOrganizationSettings,
  updateMember
};
