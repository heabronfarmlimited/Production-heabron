'use strict';

const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const morgan = require('morgan');

const config = require('./config');
const logger = require('./utils/logger');
const { standardLimiter } = require('./middleware/rateLimit');
const { notFoundHandler, errorHandler } = require('./middleware/error');
const routes = require('./routes');
const swagger = require('./config/swagger');

const app = express();

app.set('trust proxy', 1);
app.disable('x-powered-by');

// Security headers. CSP is disabled because we load Swagger UI from a CDN
// (unpkg.com) and there's no consistent way to enumerate every script source
// the frontend may need without breaking things. crossOriginEmbedderPolicy
// is disabled so the Swagger HTML can pull in cross-origin CDN assets.
app.use(
  helmet({
    contentSecurityPolicy: false,
    crossOriginEmbedderPolicy: false,
  })
);

// ─── CORS ────────────────────────────────────────────────────────────────────
// `ALLOWED_ORIGINS` is a comma-separated list of allowed origins, or `*` to
// allow any. There's a subtlety the original code got wrong: browsers reject
// any response that has BOTH `Access-Control-Allow-Origin: *` AND
// `Access-Control-Allow-Credentials: true`. When the list is `*`, we must
// echo back the request's `Origin` instead of literally sending "*" — that
// way credentialed and non-credentialed cross-origin requests both work.
const allowedOrigins = (process.env.ALLOWED_ORIGINS || '*')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean);
const allowAll = allowedOrigins.includes('*');

// A deployment that allows every origin is almost never intended. This is not
// fatal — authentication is Bearer-header only, so there is no cookie for
// another origin to ride on, and failing closed here would take down a live
// dashboard whose origin had simply never been configured. So it warns loudly
// instead, and `.env.example` documents the variable.
if (allowAll && config.isDeployed) {
  logger.warn(
    {
      allowedOrigins,
      hint: 'Set ALLOWED_ORIGINS to a comma-separated list of dashboard origins.',
    },
    'CORS is open to every origin on a deployed environment'
  );
}

app.use(
  cors({
    origin: (origin, cb) => {
      // Same-origin and server-to-server requests have no `Origin` header.
      // Allow them unconditionally.
      if (!origin) return cb(null, true);
      if (allowAll) return cb(null, origin); // echo back, NOT '*' — credentials require this
      if (allowedOrigins.includes(origin)) return cb(null, origin);
      // FIXED — this called back with an Error, which Express routes to the
      // global error handler: a browser from a non-allowed origin got a 500
      // "Something went wrong" (logged as an unhandled server error) instead
      // of a CORS rejection. Returning `false` denies the origin without
      // manufacturing a server fault. `middleware/error.js` also maps any
      // remaining CORS error to a 403 rather than a 500.
      logger.warn({ origin }, 'CORS origin rejected');
      return cb(null, false);
    },
    credentials: true,
  })
);

// Body parsers
/*
 * Keep the raw body for Paystack's webhook.
 *
 * The signature is an HMAC over the exact bytes Paystack sent. Re-encoding
 * the parsed object with JSON.stringify gives different bytes the moment
 * key order or number formatting differs, so the signature never matches
 * and either every callback is rejected or — far worse — somebody "fixes"
 * it by not checking. Only this one route keeps the buffer; everything
 * else is parsed as before.
 */
app.use(
  express.json({
    limit: '2mb',
    verify: (req, _res, buf) => {
      if (req.originalUrl && req.originalUrl.startsWith('/api/webhooks/paystack')) {
        req.rawBody = buf;
      }
    },
  }),
);
app.use(express.urlencoded({ extended: true, limit: '2mb' }));

// Request logging
if (!config.isProd) {
  app.use(morgan('dev'));
} else {
  app.use(morgan('combined', { stream: { write: (msg) => logger.info(msg.trim()) } }));
}

// Global rate limit (excludes health, swagger and provider webhooks)
app.use((req, res, next) => {
  if (req.path.startsWith('/api/docs') || req.path === '/api/health' || req.path === '/api') return next();
  // Paystack retries a delivery it could not complete. Throttling those
  // retries drops payment confirmations, and the endpoint is protected by
  // a signature rather than by volume.
  if (req.path.startsWith('/api/webhooks/')) return next();
  return standardLimiter(req, res, next);
});

// API routes
app.use('/api', routes);

// Swagger docs
try {
  swagger.mount(app, '/api/docs');
  logger.info('Swagger UI mounted at /api/docs');
} catch (err) {
  logger.warn({ err: err.message }, 'Swagger spec not loaded');
}

// 404 + error handlers
app.use(notFoundHandler);
app.use(errorHandler);

// FIXED — there was no process-level safety net. An unhandled rejection
// anywhere outside a request (a background promise, a bad `await` in module
// init) was swallowed by Node's default warning, and on recent Node versions
// `unhandledRejection` TERMINATES the process by default — so a stray promise
// could take the whole API down with nothing in the logs explaining why.
// These handlers make such a failure visible, and deliberately do not exit:
// on a serverless host the platform owns the process lifecycle.
process.on('unhandledRejection', (reason) => {
  logger.error(
    { err: reason instanceof Error ? reason.message : String(reason), stack: reason?.stack },
    'unhandled promise rejection'
  );
});
process.on('uncaughtException', (err) => {
  logger.error({ err: err.message, stack: err.stack }, 'uncaught exception');
});

// On Vercel, the file is required and Express handles the request. Locally
// we start a listening server.
if (require.main === module) {
  app.listen(config.port, () => {
    logger.info(`Heabron CoopScore API listening on :${config.port} (${config.env})`);
  });
}

module.exports = app;