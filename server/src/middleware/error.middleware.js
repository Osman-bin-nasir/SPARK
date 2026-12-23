function notFoundHandler(_req, res) {
  res.status(404).json({ error: 'Route not found' });
}

function errorHandler(error, req, res, _next) {
  if (error.name === 'TokenExpiredError') {
    res.status(401).json({ error: 'Token expired' });
    return;
  }

  if (error.name === 'JsonWebTokenError') {
    res.status(401).json({ error: 'Invalid token' });
    return;
  }

  if (error.code === '23505') {
    res.status(409).json({ error: 'Resource already exists' });
    return;
  }

  if (error.code === '22P02' || error.code === '22007' || error.code === '22008') {
    res.status(400).json({ error: 'Invalid identifier or parameter format' });
    return;
  }

  if (error.code === '57014') {
    res.status(503).json({
      error: 'Database query timed out. Please retry.',
      ...(req?.id ? { request_id: req.id } : {})
    });
    return;
  }

  const candidate = Number(error.statusCode || error.status || 500);
  const statusCode = Number.isInteger(candidate) && candidate >= 400 && candidate <= 599 ? candidate : 500;
  const message = statusCode >= 500 ? 'Internal server error' : error.message || 'Request failed';

  if (statusCode >= 500) {
    const requestTag = req?.id ? ` [request_id=${req.id}]` : '';
    console.error(`Unhandled server error${requestTag}:`, error?.message || error);
  }

  res.status(statusCode).json({
    error: message,
    ...(statusCode >= 500 && req?.id ? { request_id: req.id } : {})
  });
}

module.exports = { errorHandler, notFoundHandler };
