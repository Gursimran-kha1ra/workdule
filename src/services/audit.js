'use strict';
// Audit trail: logins, failed logins, password resets, user changes. Never throws into the request.
const { withOrg, withPlatform } = require('../db/tenant');

async function audit({ orgId = null, userId = null, action, entity = null, entityId = null, meta = {}, ip = null, trx = null }) {
  const row = { org_id: orgId, user_id: userId, action, entity, entity_id: entityId, meta: JSON.stringify(meta), ip };
  try {
    if (trx) return await trx('audit_log').insert(row);
    return orgId ? await withOrg(orgId, (t) => t('audit_log').insert(row)) : await withPlatform((t) => t('audit_log').insert(row));
  } catch (e) {
    console.error('audit log write failed', action, e.message);
  }
}

module.exports = { audit };
