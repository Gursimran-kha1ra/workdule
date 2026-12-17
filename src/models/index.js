'use strict';
const db = require('../db/knex');
const BaseModel = require('./BaseModel');

// ----- Organizations: the one table without org_id. Read by the tenant middleware.
const organizations = {
  findBySlug: (slug) => db('organizations').where({ slug }).first(),
  findById: (id) => db('organizations').where({ id }).first(),
  list: () => db('organizations').orderBy('name'),
  stats: async () => (await db.raw('SELECT * FROM platform_org_stats()')).rows,
};

// ----- Simple tenant models
const clients = new BaseModel('clients', { orderBy: 'name' });
const positions = new BaseModel('positions', { orderBy: ['sort', 'name'] });
const teams = new BaseModel('teams', { orderBy: ['sort', 'name'] });
const guardPayRates = new BaseModel('guard_pay_rates', { orderBy: 'effective_from' });
const timeEntries = new BaseModel('time_entries', { updatedAt: false });

class SiteModel extends BaseModel {
  scoped({ run, q }) {
    return {
      // Lists show the client name next to each site.
      allWithClient: () => run((t) => q(t).join('clients', 'clients.id', 'sites.client_id')
        .select('sites.*', 'clients.name as client_name').orderBy('sites.name')),
    };
  }
}
const sites = new SiteModel('sites', { orderBy: 'name' });

class GuardModel extends BaseModel {
  scoped({ run, q }) {
    return {
      findByName: (name) => run((t) => q(t).whereRaw('lower(name) = lower(?)', [name]).first()),
      allWithTeam: () => run((t) => q(t).leftJoin('teams', 'teams.id', 'guards.team_id')
        .select('guards.*', 'teams.name as team_name').orderBy('guards.name')),
    };
  }
}
const guards = new GuardModel('guards', { orderBy: 'name' });

class UserModel extends BaseModel {
  scoped({ run, q }) {
    return {
      findByEmail: (email) => run((t) => q(t).whereRaw('lower(email) = lower(?)', [email]).first()),
    };
  }
}
const users = new UserModel('users', {
  orderBy: 'name',
  // never select password_hash into lists
  columns: ['id', 'org_id', 'email', 'name', 'role', 'guard_id', 'active', 'last_login_at', 'mfa_enabled_at', 'invited_at', 'email_verified_at', 'created_at'],
});

class ShiftModel extends BaseModel {
  scoped({ run, q }) {
    return {
      /** Shifts between two dates (inclusive) with the names the grid needs. */
      between: (from, to, { includeCancelled = false } = {}) => run((t) => {
        const query = q(t)
          .whereBetween('shifts.date', [from, to])
          .join('sites', 'sites.id', 'shifts.site_id')
          .join('positions', 'positions.id', 'shifts.position_id')
          .leftJoin('guards', 'guards.id', 'shifts.guard_id')
          .leftJoin('time_entries', 'time_entries.shift_id', 'shifts.id')
          .select('shifts.*', 'sites.name as site_name', 'positions.name as position_name',
            'positions.code as position_code', 'positions.color as position_color',
            'positions.counts_for_coverage', 'positions.sort as position_sort', 'guards.name as guard_name',
            'time_entries.clock_in', 'time_entries.clock_out', 'time_entries.no_show', 'time_entries.approved_at',
            'time_entries.recorded_in_at', 'time_entries.recorded_out_at', 'time_entries.status as entry_status')
          .orderBy([{ column: 'shifts.date' }, { column: 'shifts.start_time' }, { column: 'positions.sort' }]);
        if (!includeCancelled) query.whereNot('shifts.status', 'cancelled');
        return query;
      }),
    };
  }
}
const shifts = new ShiftModel('shifts', { orderBy: ['date', 'start_time'] });

class RequirementModel extends BaseModel {
  scoped({ run, q }) {
    return {
      between: (from, to, siteId) => run((t) => q(t).whereBetween('requirements.date', [from, to])
        .modify((x) => (siteId ? x.where('requirements.site_id', siteId) : x))
        .join('sites', 'sites.id', 'requirements.site_id')
        .leftJoin('positions', 'positions.id', 'requirements.position_id')
        .select('requirements.*', 'sites.name as site_name', 'positions.name as position_name')
        .orderBy([{ column: 'requirements.date' }, { column: 'requirements.start_time' }])),
    };
  }
}
const requirements = new RequirementModel('requirements', { orderBy: ['date', 'start_time'] });

const shiftNotes = new BaseModel('shift_notes', { orderBy: 'created_at', updatedAt: false });
const shiftTasks = new BaseModel('shift_tasks', { orderBy: ['sort', 'created_at'], updatedAt: false });
const shiftEvents = new BaseModel('shift_events', { orderBy: 'created_at', updatedAt: false });
const siteSupervisors = new BaseModel('site_supervisors', { updatedAt: false });

class MessageLogModel extends BaseModel {
  scoped({ run, q }) {
    return {
      recent: ({ batch, limit = 200, excludeKinds = [] } = {}) => run((t) => q(t).leftJoin('guards', 'guards.id', 'message_logs.guard_id')
        .modify((x) => (batch ? x.where('message_logs.publish_batch', batch) : x))
        .modify((x) => (excludeKinds.length ? x.whereNotIn('message_logs.kind', excludeKinds) : x))
        .select('message_logs.*', 'guards.name as guard_name').orderBy('message_logs.created_at', 'desc').limit(limit)),
    };
  }
}
const messageLogs = new MessageLogModel('message_logs', { orderBy: 'created_at', updatedAt: false });

const availability = new BaseModel('availability', { orderBy: ['date', 'weekday'], updatedAt: false });
const openShiftRequests = new BaseModel('open_shift_requests', { orderBy: 'created_at', updatedAt: false });

module.exports = {
  availability, openShiftRequests,
  db, organizations, clients, sites, positions, teams, guards, guardPayRates, users, shifts, timeEntries,
  requirements, shiftNotes, shiftTasks, shiftEvents, siteSupervisors, messageLogs,
};
