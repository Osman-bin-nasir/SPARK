const { verifyAccessToken } = require('../utils/jwt');
const { HttpError } = require('../utils/http-error');
const sessionService = require('../services/session.service');

async function requireAuth(req, _res, next) {
  const authorization = req.get('authorization');

  if (!authorization || !authorization.startsWith('Bearer ')) {
    next(new HttpError(401, 'Authentication required'));
    return;
  }

  const token = authorization.slice('Bearer '.length).trim();

  if (!token) {
    next(new HttpError(401, 'Authentication required'));
    return;
  }

  try {
    const payload = verifyAccessToken(token);
    if (payload.sid && !(await sessionService.active(payload.sid, payload.sub))) {
      throw new HttpError(401, 'Session revoked');
    }
    req.auth = {
      userId: payload.sub,
      email: payload.email,
      telegramId: payload.telegram_id || null,
      organizationId: payload.organization_id || null
    };
    next();
  } catch (error) {
    next(error);
  }
}

async function optionalAuth(req, _res, next) {
  const authorization = req.get('authorization');

  if (!authorization) {
    next();
    return;
  }

  if (!authorization.startsWith('Bearer ')) {
    next(new HttpError(401, 'Authentication required'));
    return;
  }

  const token = authorization.slice('Bearer '.length).trim();

  if (!token) {
    next(new HttpError(401, 'Authentication required'));
    return;
  }

  try {
    const payload = verifyAccessToken(token);
    if (payload.sid && !(await sessionService.active(payload.sid, payload.sub))) {
      throw new HttpError(401, 'Session revoked');
    }
    req.auth = {
      userId: payload.sub,
      email: payload.email,
      telegramId: payload.telegram_id || null,
      organizationId: payload.organization_id || null
    };
    next();
  } catch (error) {
    next(error);
  }
}

module.exports = { optionalAuth, requireAuth };
