'use strict';
// All routes. Org routes require an organization (subdomain / ?org=); platform routes require
// the root domain. Every route that touches data has a permission; the cross-company test
// walks this router and fails if a route is added without one being tested.
const express = require('express');
const { requireLogin, redirectIfLoggedIn } = require('../middleware/auth');
const { requirePerm } = require('../policy');
const { loginLimiter, resetLimiter, placesLimiter } = require('../middleware/rateLimits');
const { HttpError } = require('../utils/errors');
const authC = require('../controllers/authController');
const pages = require('../controllers/pagesController');
const shiftsC = require('../controllers/shiftsController');
const scheduleC = require('../controllers/scheduleController');
const coverageC = require('../controllers/coverageController');
const messagesC = require('../controllers/messagesController');
const payrollC = require('../controllers/payrollController');
const ratesC = require('../controllers/guardRatesController');
const mfaC = require('../controllers/mfaController');
const meC = require('../controllers/meController');
const officeC = require('../controllers/officeController');
const rolesC = require('../controllers/rolesController');
const platformC = require('../controllers/platformController');
const crudController = require('../controllers/crudController');
const resources = require('../config/resources');
const { siteFormMaps } = require('../middleware/maps');

const requireOrg = (req, res, next) => {
  if (!req.org) throw new HttpError(404, 'Choose your organization first.');
  next();
};
const requireRoot = (req, res, next) => {
  if (req.org) throw new HttpError(404, 'Page not found.');
  next();
};

const router = express.Router();

// --- public / auth (work on both org and root addresses)
router.get('/', authC.root);
router.post('/find', requireRoot, authC.find);
router.get('/login', redirectIfLoggedIn, authC.loginForm);
router.post('/login', loginLimiter, authC.login);
router.post('/logout', authC.logout);
router.get('/password/forgot', authC.forgotForm);
router.post('/password/forgot', resetLimiter, authC.forgot);
router.get('/password/reset/:token', authC.resetForm);
router.post('/password/reset/:token', resetLimiter, authC.reset);
router.get('/login/two-step', mfaC.codeForm);
router.post('/login/two-step', loginLimiter, mfaC.verify);
router.post('/login/two-step/resend', loginLimiter, mfaC.resend);
router.get('/account/two-step/setup', requireLogin, mfaC.setupForm);
router.post('/account/two-step/setup', requireLogin, loginLimiter, mfaC.setup);

// --- organization app
const org = express.Router();
org.use(requireOrg, requireLogin);
org.get('/dashboard', requirePerm('dashboard.view'), pages.dashboard);
// signed in, but the role gives no pages (e.g. a role the company deleted): explain instead of looping
org.get('/no-access', (req, res) => res.status(403).render('errors/error', { status: 403, title: 'No access yet',
  message: 'Your login works, but your role does not give you any pages. Ask your company Owner or Admin to give you a role.' }));
org.get('/schedule', requirePerm('schedule.view'), pages.schedule);
// guard (phone) pages
org.get('/me', requirePerm('me.view'), meC.home);
org.post('/me/clock', requirePerm('me.clock'), meC.clock);
org.post('/me/shifts/:id/ack', requirePerm('me.view'), meC.ack);
org.get('/me/open-shifts', requirePerm('me.openShifts'), meC.openShifts);
org.post('/me/open-shifts/:id/request', requirePerm('me.openShifts'), meC.requestShift);
org.post('/me/open-shifts/:id/take', requirePerm('me.openShifts'), meC.takeShift);
org.post('/me/requests/:id/withdraw', requirePerm('me.openShifts'), meC.withdrawRequest);
org.get('/me/availability', requirePerm('me.availability'), meC.availability);
org.post('/me/availability', requirePerm('me.availability'), meC.addAvailability);
org.post('/me/availability/:id/delete', requirePerm('me.availability'), meC.removeAvailability);
org.get('/me/profile', requirePerm('me.view'), meC.profile);
org.post('/me/password', requirePerm('me.view'), meC.changePassword);

// time clock, open-shift requests, guard availability (office)
org.get('/timeclock', requirePerm('timeclock.view'), officeC.timeclock);
org.get('/timeclock/attention.json', requirePerm('timeclock.view'), officeC.attention);
org.post('/timeclock/:id/ask', requirePerm('hours.query'), officeC.askToVerify);
org.post('/queries/:id/answer', requirePerm('hours.answer'), officeC.answerQuery);
org.post('/timeclock/approve-off-app', requirePerm('timeclock.approve'), officeC.approveOffApp);
org.post('/timeclock/:id/approve', requirePerm('timeclock.approve'), officeC.approve);
org.post('/timeclock/:id/correct', requirePerm('timeclock.approve'), officeC.correct);
org.post('/timeclock/:id/no-show', requirePerm('timeclock.approve'), officeC.noShow);
org.get('/requests', requirePerm('requests.decide'), officeC.requests);
org.post('/requests/:id/approve', requirePerm('requests.decide'), officeC.approveRequest);
org.post('/requests/:id/decline', requirePerm('requests.decide'), officeC.declineRequest);
org.post('/pickups/:id/confirm', requirePerm('requests.decide'), officeC.confirmPickup);
org.post('/pickups/:id/unassign', requirePerm('requests.decide'), officeC.unassignPickup);
org.get('/guards/:id/availability', requirePerm('availability.view'), officeC.guardAvailability);
org.post('/guards/:id/availability', requirePerm('availability.manage'), officeC.addGuardAvailability);
org.post('/guards/:id/availability/:availId/delete', requirePerm('availability.manage'), officeC.removeGuardAvailability);
org.post('/sites/geocode', requirePerm('sites.manage'), officeC.geocode);
org.post('/sites/places/suggest', requirePerm('sites.manage'), placesLimiter, officeC.placeSuggest);
org.post('/sites/places/details', requirePerm('sites.manage'), placesLimiter, officeC.placeDetails);

// schedule actions
org.get('/schedule/publish', requirePerm('shifts.publish'), scheduleC.publishPreview);
org.post('/schedule/publish', requirePerm('shifts.publish'), scheduleC.publish);
org.post('/schedule/copy-week', requirePerm('shifts.edit'), scheduleC.copyWeek);
org.post('/schedule/generate', requirePerm('shifts.generate'), scheduleC.generate);
org.get('/schedule/summary', requirePerm('schedule.view'), scheduleC.summary);

// shift editor
org.get('/shifts/new', requirePerm('shifts.edit'), shiftsC.newForm);
org.post('/shifts', requirePerm('shifts.edit'), shiftsC.save);
org.get('/shifts/:id/edit', requirePerm('schedule.view'), shiftsC.editForm);
org.post('/shifts/:id', requirePerm('shifts.edit'), shiftsC.save);
org.post('/shifts/:id/remove', requirePerm('shifts.edit'), shiftsC.remove);
org.post('/shifts/:id/notes', requirePerm('shifts.edit'), shiftsC.addNote);
org.post('/shifts/:id/tasks', requirePerm('shifts.edit'), shiftsC.addTask);
org.post('/shifts/:id/tasks/:taskId/toggle', requirePerm('shifts.edit'), shiftsC.toggleTask);

// coverage and client requirements
org.get('/coverage', requirePerm('coverage.view'), coverageC.coverage);
org.get('/requirements', requirePerm('requirements.view'), coverageC.list);
org.post('/requirements', requirePerm('requirements.manage'), coverageC.addRange);
org.get('/requirements/:id/edit', requirePerm('requirements.manage'), coverageC.editForm);
org.post('/requirements/:id', requirePerm('requirements.manage'), coverageC.update);
org.post('/requirements/:id/delete', requirePerm('requirements.manage'), coverageC.remove);

// payroll (hours + owner pay summary; no tax calculations)
org.get('/payroll', requirePerm('payroll.view'), payrollC.index);
org.post('/payroll/messages', requirePerm('payroll.view'), payrollC.prepare);
org.post('/payroll/settings', requirePerm('payroll.view'), payrollC.saveSettings);
org.post('/payroll/export', requirePerm('payroll.view'), payrollC.exportHours);
org.get('/payroll/export', requirePerm('payroll.view'), payrollC.downloadHours);

// guard messages
org.get('/messages', requirePerm('messages.view'), messagesC.list);
org.post('/messages/:id/sent', requirePerm('messages.view'), messagesC.markSent);

// company roles (built-in adjustments + the company's own roles)
org.get('/roles', requirePerm('roles.manage'), rolesC.index);
org.get('/roles/new', requirePerm('roles.manage'), rolesC.newForm);
org.post('/roles', requirePerm('roles.manage'), rolesC.create);
org.get('/roles/:key/edit', requirePerm('roles.manage'), rolesC.editForm);
org.post('/roles/:key', requirePerm('roles.manage'), rolesC.update);
org.post('/roles/:key/reset', requirePerm('roles.manage'), rolesC.reset);

// two-step reset for a user who lost their phone (before the generic /users routes)
org.get('/users/:id/mfa-reset', requirePerm('users.manage'), mfaC.resetForm);
org.post('/users/:id/mfa-reset', requirePerm('users.manage'), mfaC.reset);
org.get('/users/:id/invite', requirePerm('users.manage'), mfaC.inviteForm);
org.post('/users/:id/invite', requirePerm('users.manage'), mfaC.resendInvite);

// guard pay-rate history (before the generic /guards routes)
org.get('/guards/:id/rates', requirePerm('rates.view'), ratesC.list);
org.post('/guards/:id/rates', requirePerm('rates.edit'), ratesC.add);
org.post('/guards/:id/rates/:rateId/delete', requirePerm('rates.edit'), ratesC.remove);

// site form: Google address suggestions + satellite map when the company has the google_maps module
// (middleware only: each calls next() into the generic /sites routes below)
for (const p of ['/sites/new', '/sites/:id/edit']) org.get(p, requirePerm('sites.manage'), siteFormMaps);
for (const p of ['/sites', '/sites/:id']) org.post(p, requirePerm('sites.manage'), siteFormMaps); // form re-shown after a validation error

for (const r of Object.values(resources)) org.use(`/${r.path}`, crudController(r));

// --- platform console (root domain only)
const platform = express.Router();
platform.use(requireRoot, requireLogin);
platform.get('/orgs', requirePerm('platform.orgs.view'), platformC.list);
platform.get('/orgs/new', requirePerm('platform.orgs.manage'), platformC.newForm);
platform.post('/orgs', requirePerm('platform.orgs.manage'), platformC.create);
platform.get('/orgs/:id', requirePerm('platform.orgs.view'), platformC.show);
platform.post('/orgs/:id/plan', requirePerm('platform.orgs.manage'), platformC.setPlan);
platform.post('/orgs/:id/modules/:module', requirePerm('platform.orgs.manage'), platformC.setModule);
platform.post('/orgs/:id/status', requirePerm('platform.orgs.manage'), platformC.setStatus);
platform.get('/plans', requirePerm('platform.orgs.view'), platformC.plans);

router.use('/platform', platform);
router.use('/', org);

module.exports = router;
