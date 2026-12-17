'use strict';
// Every tenant model extends this. All access goes through forOrg(orgId[, trx]):
//   - each query is filtered by org_id in code (first lock), and
//   - runs in a transaction with app.org_id set, so PostgreSQL RLS checks it too (second lock).
// org_id and id can never be set or changed from input data.
const { withOrg } = require('../db/tenant');

const PROTECTED = ['id', 'org_id', 'created_at', 'updated_at'];
const clean = (row) => Object.fromEntries(Object.entries(row || {}).filter(([k]) => !PROTECTED.includes(k)));

class BaseModel {
  /**
   * @param {string} table
   * @param {object} [opts]
   * @param {string|string[]} [opts.orderBy] default ordering for all()
   * @param {string[]} [opts.columns] columns returned by all()/find() (default: *)
   * @param {boolean} [opts.updatedAt] table has an updated_at column (default true)
   */
  constructor(table, { orderBy = 'created_at', columns = ['*'], updatedAt = true } = {}) {
    this.table = table;
    this.updatedAt = updatedAt;
    this.orderBy = Array.isArray(orderBy) ? orderBy : [orderBy];
    this.columns = columns;
  }

  forOrg(orgId, trx) {
    if (!orgId) throw new Error(`${this.table}.forOrg() called without an organization id`);
    const table = this.table;
    // Reuse the caller's transaction (already has app.org_id) or open a scoped one.
    const run = (fn) => (trx ? fn(trx) : withOrg(orgId, fn));
    const q = (t) => t(table).where(`${table}.org_id`, orgId);
    const ctx = { orgId, table, run, q, trx };

    const repo = {
      all: (where = {}) => run((t) => q(t).where(where).select(this.columns).orderBy(this.orderBy)),
      find: (id) => run((t) => q(t).where(`${table}.id`, id).first(this.columns)),
      count: (where = {}) => run(async (t) => Number((await q(t).where(where).count({ n: '*' }).first()).n)),
      create: (row) => run(async (t) => (await t(table).insert({ ...clean(row), org_id: orgId }).returning('*'))[0]),
      update: (id, row) => run(async (t) =>
        (await q(t).where(`${table}.id`, id).update({ ...clean(row), ...(this.updatedAt ? { updated_at: t.fn.now() } : {}) }).returning('*'))[0]),
      remove: (id) => run((t) => q(t).where(`${table}.id`, id).del()),
      /** Options for a <select>: [{ value, label }] */
      options: (labelCol = 'name', where = {}) => run(async (t) =>
        (await q(t).where(where).select('id', labelCol).orderBy(labelCol)).map((r) => ({ value: r.id, label: r[labelCol] }))),
    };
    return Object.assign(repo, this.scoped(ctx));
  }

  /** Override to add model-specific queries. Receives { orgId, table, run, q, trx }. */
  scoped() { return {}; }
}

module.exports = BaseModel;
