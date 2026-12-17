'use strict';
// CRUD controller factory. One resource definition (src/config/resources/*.js) produces:
//   GET  /<path>               list        (perms.view)
//   GET  /<path>/new           add form    (perms.manage)
//   POST /<path>               create
//   GET  /<path>/:id/edit      edit form
//   POST /<path>/:id           update
//   POST /<path>/:id/delete    delete
// Optional hooks on the resource: afterLoad(record, req) adds virtual field values for the form,
// afterSave(row, data, { req, mode, trx }) stores them; fields with `virtual: true` are not table columns.
// recordLinks(record, req) -> [{ href, label, icon }] shows extra buttons on the edit page.
// Fields carry their own permission (e.g. rates): fields the user may not see are not shown,
// and fields they may not edit are not in the validation schema, so they cannot be posted.
const express = require('express');
const { z } = require('zod');
const { can, requirePerm } = require('../policy');
const { isUuid } = require('../db/tenant');
const { HttpError, notFound, PG } = require('../utils/errors');
const { audit } = require('../services/audit');

function crudController(resource) {
  const { path, model, perms, fields } = resource;
  const router = express.Router();
  const base = `/${path}`;

  // fd.when(): fields that depend on a feature switch (e.g. no password field when invites are on)
  const visibleFields = (user) => fields.filter((fd) => (!fd.perm || can(user, fd.perm)) && (!fd.when || fd.when()));
  const editableFields = (user, mode) => visibleFields(user).filter((fd) =>
    (!fd.editPerm || can(user, fd.editPerm)) && (!fd.only || fd.only === mode) && fd.schema);
  const schemaFor = (user, mode) =>
    z.object(Object.fromEntries(editableFields(user, mode).map((fd) => [fd.name, fd.schema])));

  async function optionsFor(req) {
    const out = {};
    for (const fd of visibleFields(req.user)) {
      if (fd.options) out[fd.name] = typeof fd.options === 'function' ? await fd.options(req) : fd.options;
    }
    return out;
  }

  async function loadRecord(req) {
    if (!isUuid(req.params.id)) throw notFound(resource.label);
    const row = await model.forOrg(req.org.id).find(req.params.id);
    if (!row) throw notFound(resource.label);
    if (resource.canEdit && !resource.canEdit(req.user, row)) throw new HttpError(403, `You cannot change this ${resource.label.toLowerCase()}.`);
    return row;
  }

  async function renderForm(req, res, { record, values, errors = {}, status = 200 }) {
    const mode = record ? 'edit' : 'create';
    res.status(status).render('pages/crud/form', {
      title: `${record ? 'Edit' : 'Add'} ${resource.label.toLowerCase()}`,
      resource, record, values, errors, mode,
      // custom: drawn by resource.formExtra; virtual without a type: list-only column
      fields: visibleFields(req.user).filter((fd) => !fd.custom && (!fd.virtual || fd.type) && (!fd.only || fd.only === mode)),
      editable: new Set(editableFields(req.user, mode).map((fd) => fd.name)),
      options: await optionsFor(req), base,
      links: record && resource.recordLinks ? resource.recordLinks(record, req).filter(Boolean) : [],
    });
  }

  /** Turn DB constraint errors into form messages instead of a 500. */
  function dbErrors(err) {
    if (err.code === PG.UNIQUE) return { [resource.uniqueField || fields[0].name]: 'This already exists.' };
    if (err.code === PG.FOREIGN_KEY) return { _form: 'One of the selected options is not valid for your organization.' };
    if (err.code === PG.CHECK) return { _form: 'One of the values is not allowed.' };
    return null;
  }

  async function save(req, res, record) {
    const mode = record ? 'edit' : 'create';
    const parsed = schemaFor(req.user, mode).safeParse(req.body);
    if (!parsed.success) {
      const errors = Object.fromEntries(parsed.error.issues.map((i) => [i.path[0], i.message]));
      return renderForm(req, res, { record, values: req.body, errors, status: 422 });
    }
    let data = parsed.data;
    if (resource.beforeSave) data = await resource.beforeSave(data, { req, record, mode });
    const virtual = fields.filter((fd) => fd.virtual).map((fd) => fd.name);
    const columns = Object.fromEntries(Object.entries(data).filter(([k]) => !virtual.includes(k)));
    try {
      const repo = model.forOrg(req.org.id);
      const row = record ? await repo.update(record.id, columns) : await repo.create(columns);
      if (resource.afterSave) await resource.afterSave(row, data, { req, mode });
      await audit({ orgId: req.org.id, userId: req.user.id, action: `${path}.${mode}`, entity: path, entityId: row?.id, ip: req.ip });
    } catch (err) {
      const errors = dbErrors(err);
      if (!errors) throw err;
      return renderForm(req, res, { record, values: req.body, errors, status: 422 });
    }
    req.flash('success', resource.savedMessage ? resource.savedMessage(mode) : `${resource.label} saved.`);
    res.redirect(base);
  }

  router.get('/', requirePerm(perms.view), async (req, res) => {
    const repo = model.forOrg(req.org.id);
    const rows = resource.list ? await resource.list(repo, req) : await repo.all();
    res.render('pages/crud/index', {
      title: resource.labelPlural, resource, rows, base,
      columns: visibleFields(req.user).filter((fd) => fd.list),
      canManage: can(req.user, perms.manage),
    });
  });
  router.get('/new', requirePerm(perms.manage), (req, res) =>
    renderForm(req, res, { values: resource.defaults ? resource.defaults(req) : {} }));
  router.post('/', requirePerm(perms.manage), (req, res) => save(req, res, null));
  router.get('/:id/edit', requirePerm(perms.manage), async (req, res) => {
    const record = await loadRecord(req);
    const values = resource.afterLoad ? await resource.afterLoad({ ...record }, req) : record;
    renderForm(req, res, { record, values });
  });
  router.post('/:id', requirePerm(perms.manage), async (req, res) => save(req, res, await loadRecord(req)));
  router.post('/:id/delete', requirePerm(perms.manage), async (req, res) => {
    const record = await loadRecord(req);
    try {
      await model.forOrg(req.org.id).remove(record.id);
      await audit({ orgId: req.org.id, userId: req.user.id, action: `${path}.delete`, entity: path, entityId: record.id, ip: req.ip });
      req.flash('success', `${resource.label} deleted.`);
    } catch (err) {
      if (err.code !== PG.FOREIGN_KEY) throw err;
      req.flash('danger', `${resource.label} is in use (for example by shifts), so it can't be deleted.${resource.inactiveHint ? ' ' + resource.inactiveHint : ''}`);
    }
    res.redirect(base);
  });

  return router;
}

module.exports = crudController;
