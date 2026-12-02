module.exports = {
  name: '015_query_performance_indexes',
  transactional: false,
  async up(client) {
    const indexes = [
      {
        name: 'idx_vendor_aliases_org_normalized',
        table: 'vendor_aliases',
        definition: '(organization_id, normalized_alias)'
      },
      {
        name: 'idx_transactions_org_pending_date',
        table: 'transactions',
        definition: "(organization_id, transaction_date DESC, created_at DESC, id DESC) WHERE status = 'pending_review'"
      },
      {
        name: 'idx_transactions_org_vendor_date',
        table: 'transactions',
        definition: '(organization_id, vendor_id, transaction_date DESC)'
      },
      {
        name: 'idx_auth_sessions_active_family_user',
        table: 'auth_sessions',
        definition: '(family_id, user_id, expires_at) WHERE revoked_at IS NULL'
      },
      {
        name: 'idx_audit_logs_transaction_id',
        table: 'audit_logs',
        definition: '(transaction_id)'
      }
    ];

    for (const { name, table, definition } of indexes) {
      const { rows } = await client.query(
        'SELECT indisvalid FROM pg_index WHERE indexrelid = to_regclass($1)',
        [name]
      );

      if (rows[0]?.indisvalid) continue;

      // An interrupted concurrent build can leave an invalid index behind.
      if (rows.length) await client.query(`DROP INDEX CONCURRENTLY ${name}`);

      await client.query(`CREATE INDEX CONCURRENTLY ${name} ON ${table} ${definition}`);
    }
  }
};
