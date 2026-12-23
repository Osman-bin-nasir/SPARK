const express = require('express');
const cors = require('cors');
const morgan = require('morgan');
const helmet = require('helmet');
const { rateLimit } = require('express-rate-limit');
const path = require('path');
const fs = require('fs');
const { env } = require('./config/env');
const { pool } = require('./db/pool');
const routes = require('./routes');
const { createCompressionMiddleware } = require('./middleware/compression.middleware');
const { requestIdMiddleware } = require('./middleware/request-id.middleware');
const { notFoundHandler, errorHandler } = require('./middleware/error.middleware');

const app = express();
app.disable('x-powered-by');
// Set TRUST_PROXY_HOPS to the exact number of trusted reverse proxies. Do not
// trust arbitrary forwarded chains; Render is the default single ingress.
const trustProxyHops = process.env.TRUST_PROXY_HOPS === undefined
  ? (process.env.RENDER === 'true' ? 1 : 0)
  : Number(process.env.TRUST_PROXY_HOPS);
if (!Number.isInteger(trustProxyHops) || trustProxyHops < 0 || trustProxyHops > 5) {
  throw new Error('TRUST_PROXY_HOPS must be an integer from 0 to 5');
}
app.set('trust proxy', trustProxyHops);
app.use(helmet({ contentSecurityPolicy: { directives: {
  defaultSrc:["'self'"], scriptSrc:["'self'",'https://va.vercel-scripts.com'],
  styleSrc:["'self'","'unsafe-inline'",'https://fonts.googleapis.com'], fontSrc:["'self'",'https://fonts.gstatic.com','data:'],
  imgSrc:["'self'",'data:','blob:'], frameSrc:["'self'",'blob:'], connectSrc:["'self'",env.publicApiBaseUrl||"'self'",'https://vitals.vercel-insights.com'],
  upgradeInsecureRequests:env.nodeEnv==='development'?null:[]
} }, referrerPolicy: { policy: 'no-referrer' } }));
const defaultJsonParser = express.json();
const signedWebhookJsonParser = express.json({
  limit: env.ingestionMaxBodyBytes,
  verify: (req, _res, buffer) => {
    req.rawBody = Buffer.from(buffer);
  }
});

function alternateWwwOrigin(origin) {
  const url = new URL(origin);
  url.hostname = url.hostname.startsWith('www.') ? url.hostname.slice(4) : `www.${url.hostname}`;
  return url.origin;
}

const allowedOrigins = new Set([env.appBaseUrl, env.publicApiBaseUrl].filter(Boolean));
if (env.appBaseUrl) allowedOrigins.add(alternateWwwOrigin(env.appBaseUrl));
if (env.nodeEnv === 'development') {
  for (const port of [5173, 8000]) allowedOrigins.add(`http://localhost:${port}`);
}
app.use(cors({ credentials:true, origin(origin, done) {
  if (!origin || allowedOrigins.has(origin)) return done(null, true);
  return done(Object.assign(new Error('Origin not allowed'), { statusCode: 403 }));
} }));
const authLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 30,
  standardHeaders: 'draft-8', legacyHeaders: false,
  message: { error: 'Too many authentication attempts. Please try again later.' } });
const refreshLimiter=rateLimit({windowMs:15*60*1000,limit:120,standardHeaders:'draft-8',legacyHeaders:false});
app.use('/api/auth', (req,res,next)=>['/refresh','/logout'].includes(req.path)
  ? refreshLimiter(req,res,next) : authLimiter(req,res,next));
app.use((req, res, next) => {
  if (/^\/api\/(auth\/(telegram|whatsapp|create-telegram-login|create-whatsapp-login)\/?|ingestion\/text\/?|(telegram|whatsapp)(?:\/.*)?)$/.test(req.path)) {
    signedWebhookJsonParser(req, res, next);
    return;
  }

  defaultJsonParser(req, res, next);
});
app.use(requestIdMiddleware);
// OAuth codes and one-time bot login tokens must never enter access logs.
morgan.token('safe-path', req => req.path);
morgan.token('request-id', req => req.id || '-');
app.use(morgan(':request-id :method :safe-path :status :response-time ms'));
app.use(createCompressionMiddleware());

app.get('/health', (_req, res) => {
  res.status(200).json({ status: 'ok' });
});

app.get('/health/ready', async (_req, res) => {
  const startedAt = process.hrtime.bigint();
  res.setHeader('Cache-Control', 'no-store');
  try {
    await pool.query('SELECT 1');
    const latencyMs = Number((Number(process.hrtime.bigint() - startedAt) / 1e6).toFixed(2));
    res.status(200).json({
      status: 'ok',
      database: 'connected',
      latency_ms: latencyMs
    });
  } catch (error) {
    console.error('Readiness probe database check failed:', error?.message || error);
    res.status(503).json({
      status: 'degraded',
      database: 'unavailable'
    });
  }
});

app.use('/api', routes);

const publicDirectory = path.join(__dirname, '..', 'public');
const clientIndex = path.join(publicDirectory, 'index.html');

if (fs.existsSync(clientIndex)) {
  app.use(express.static(publicDirectory, {
    index: false,
    setHeaders(res, filePath) {
      if (path.extname(filePath).toLowerCase() === '.html') {
        res.setHeader('Cache-Control', 'no-cache');
        return;
      }

      const relativePath = path.relative(publicDirectory, filePath);
      const isHashedAsset = relativePath.startsWith(`assets${path.sep}`)
        && /-[\w-]{8}\.[^.]+$/.test(path.basename(relativePath));
      res.setHeader('Cache-Control', isHashedAsset
        ? 'public, max-age=31536000, immutable'
        : 'public, max-age=3600');
    }
  }));
  app.use('/assets', notFoundHandler);
  app.get('/{*splat}', (req, res, next) => {
    if (req.path === '/api' || req.path.startsWith('/api/')) {
      next();
      return;
    }

    // index.html references hashed bundles, so it must be revalidated.
    res.setHeader('Cache-Control', 'no-cache');
    res.sendFile(clientIndex);
  });
}

app.use(notFoundHandler);
app.use(errorHandler);

module.exports = app;
