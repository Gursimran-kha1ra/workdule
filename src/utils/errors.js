'use strict';
class HttpError extends Error {
  constructor(status, message, extra = {}) {
    super(message);
    this.status = status;
    Object.assign(this, extra);
  }
}
const notFound = (what = 'Page') => new HttpError(404, `${what} not found.`);

/** Postgres error codes we turn into user-facing validation messages instead of a 500. */
const PG = { UNIQUE: '23505', FOREIGN_KEY: '23503', CHECK: '23514', INVALID_TEXT: '22P02' };

module.exports = { HttpError, notFound, PG };
