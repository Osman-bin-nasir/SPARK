const crypto = require('node:crypto');

const SAFE_REQUEST_ID_PATTERN = /^[A-Za-z0-9._-]{1,64}$/;

function resolveRequestId(rawHeader) {
  const candidate = typeof rawHeader === 'string' ? rawHeader.trim() : '';
  if (candidate && SAFE_REQUEST_ID_PATTERN.test(candidate)) {
    return candidate;
  }
  return crypto.randomUUID();
}

function requestIdMiddleware(req, res, next) {
  const requestId = resolveRequestId(req.get('x-request-id'));
  req.id = requestId;
  res.setHeader('X-Request-Id', requestId);
  next();
}

module.exports = {
  requestIdMiddleware,
  resolveRequestId
};
