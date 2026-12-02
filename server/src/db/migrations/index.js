const initialSchemaMigration = require('./001_initial_schema');
const whatsappIntegrationMigration = require('./002_add_whatsapp_integration');
const timestampTriggersMigration = require('./003_add_timestamp_triggers');
const vendorResolutionMigration = require('./004_vendor_resolution');
const vendorSynonymsBackfillMigration = require('./005_vendor_synonyms_backfill');
const insightsFrequencyMigration = require('./006_add_insights_frequency');
const expandRolesMigration = require('./007_expand_roles_and_insights_recipients');
const adjustVendorAliasesConstraintMigration = require('./008_adjust_vendor_aliases_constraint');
const nativeAutomationMigration = require('./009_native_automation');
const efficientAutomationMigration = require('./010_efficient_automation');
const workspaceInvitationsMigration = require('./011_workspace_invitations');
const botConversationsMigration = require('./012_bot_conversations');
const secureSessionsMigration = require('./013_secure_sessions');
const transactionPerformanceIndexesMigration = require('./014_transaction_performance_indexes');
const queryPerformanceIndexesMigration = require('./015_query_performance_indexes');

const migrations = [
  initialSchemaMigration,
  whatsappIntegrationMigration,
  timestampTriggersMigration,
  vendorResolutionMigration,
  vendorSynonymsBackfillMigration,
  insightsFrequencyMigration,
  expandRolesMigration,
  adjustVendorAliasesConstraintMigration,
  nativeAutomationMigration,
  efficientAutomationMigration,
  workspaceInvitationsMigration,
  botConversationsMigration,
  secureSessionsMigration,
  transactionPerformanceIndexesMigration,
  queryPerformanceIndexesMigration
];

const latestMigrationName = migrations[migrations.length - 1]?.name || null;

module.exports = {
  latestMigrationName,
  migrations
};
