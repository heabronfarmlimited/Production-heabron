'use strict';

/**
 * Tests for the researcher notification path, the export formats, and the
 * line between what a researcher may edit about themselves and what they
 * may not.
 *
 * These are the properties that would be expensive to get wrong and cheap
 * to break by accident:
 *
 *   - a notification failure must never undo a decision that was made;
 *   - a receipt must be sent once, not once per callback that arrives;
 *   - a database error must not be forwarded to a researcher's inbox;
 *   - the formats the API accepts must be the formats the database
 *     accepts, or a download 500s after the permission check and before
 *     the audit row;
 *   - the three fields an approval was granted against must not be
 *     editable without review.
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const Module = require('module');

let passed = 0;
let failed = 0;

const pending = [];

/* Collected, then run in order, so the summary below cannot print before
 * the async cases have finished — which would report "0 failed" for tests
 * that had not run yet. */
function test(name, fn) {
  pending.push(async () => {
    try {
      await fn();
      passed += 1;
      console.log(`ok ${passed + failed} - ${name}`);
    } catch (err) {
      failed += 1;
      console.log(`not ok ${passed + failed} - ${name}`);
      console.log(`  ${err.message}`);
    }
  });
}

const root = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');

// ---------------------------------------------------------------------------
// A notification failure must not undo the decision
// ---------------------------------------------------------------------------
/*
 * `notify` is loaded with its two collaborators replaced by ones that
 * always fail. Everything it exports must still resolve. This is a real
 * load of the real module, not a reading of its source: a `try` that
 * someone later narrows to catch only one error type would pass a source
 * check and fail here.
 */
function loadNotifyWithEverythingBroken() {
  const resolved = require.resolve('../src/services/research/notify');
  delete require.cache[resolved];

  const original = Module.prototype.require;
  Module.prototype.require = function patched(request) {
    if (request === '../../config/supabase') {
      return {
        supabaseAdmin() {
          throw new Error('supabase is unreachable');
        },
      };
    }
    if (request === '../email') {
      return {
        safe: () => async () => {
          throw new Error('resend is unreachable');
        },
      };
    }
    if (request === '../../utils/logger') {
      return { warn() {}, error() {}, info() {} };
    }
    return original.apply(this, arguments);
  };
  try {
    return require('../src/services/research/notify');
  } finally {
    Module.prototype.require = original;
    delete require.cache[resolved];
  }
}

const EVENTS = [
  ['applicationSubmitted', ['rid']],
  ['applicationDecided', ['rid', { status: 'approved' }]],
  ['applicationDecided', ['rid', { status: 'rejected', reason: 'no' }]],
  ['applicationDecided', ['rid', { status: 'more_info', reason: 'need doc' }]],
  ['accessDecided', ['rid', { requestNo: 'RSQ-1', decision: 'approved', datasets: ['A'] }]],
  ['accessRevoked', ['rid', { datasetName: 'A', reason: 'done' }]],
  ['paymentReceived', ['rid', { invoiceNo: 'RIN-1', amountNgn: 100 }]],
  ['queryCompleted', ['rid', { queryNo: 'RQ-1', rowCount: 3 }]],
  ['queryFailed', ['rid', { queryNo: 'RQ-1', reason: 'stopped' }]],
  ['termsPublished', [{ version: 'v2' }]],
];

test('every notification swallows a total outage rather than throwing', async () => {
  const notify = loadNotifyWithEverythingBroken();
  for (const [name, args] of EVENTS) {
    assert.strictEqual(typeof notify[name], 'function', `${name} is not exported`);
    // eslint-disable-next-line no-await-in-loop
    await notify[name](...args); // must not reject
  }
});

test('every event the portal raises has a notify function and an email', async () => {
  const notify = loadNotifyWithEverythingBroken();
  const emailSrc = read('src/services/email/index.js');
  const exported = new Set(Object.keys(notify));
  for (const [name] of EVENTS) {
    assert.ok(exported.has(name), `notify.${name} is missing`);
  }
  for (const sender of [
    'sendResearchApplicationSubmitted',
    'sendResearchApplicationApproved',
    'sendResearchApplicationRejected',
    'sendResearchApplicationMoreInfo',
    'sendResearchAccessDecision',
    'sendResearchAccessRevoked',
    'sendResearchPaymentReceived',
    'sendResearchQueryCompleted',
    'sendResearchQueryFailed',
    'sendResearchTermsUpdated',
  ]) {
    assert.ok(emailSrc.includes(`  ${sender},`), `${sender} is not exported from the email service`);
  }
});

test('no researcher template is sent by a channel this project does not use', () => {
  const sources = [
    read('src/services/research/notify.js'),
    read('src/templates/email/templates.js'),
  ].join('\n');
  // The agreement with the client: email only. A `sendSms`, a Twilio
  // client or a `to_phone` reaching this path is a change of policy, not
  // a refactor.
  assert.ok(!/\bsendSms\b|twilio|termii|\bSMS_|smsClient/i.test(sources), 'an SMS path appeared');
});

// ---------------------------------------------------------------------------
// One receipt, not one per callback
// ---------------------------------------------------------------------------
test('the receipt is sent inside the branch that actually settled the invoice', () => {
  const src = read('src/controllers/researcher.query.controller.js');

  // Everything after the guarded update is only reached by the ONE caller
  // whose update returned a row. Finding the call before that guard would
  // mean a webhook and a browser callback each mailing a receipt.
  const guard = src.indexOf("if (!upd.data) {");
  const call = src.indexOf('notify.paymentReceived');
  assert.ok(guard > 0, 'the settle guard has moved or gone');
  assert.ok(call > guard, 'paymentReceived is called before the race guard');

  // And the guard must still be the early return it was.
  const after = src.slice(guard, guard + 320);
  assert.ok(/return \{ invoice: fresh\.data, changed: false \}/.test(after), 'the guard no longer returns early');
});

test('a failed query tells the researcher it stopped without forwarding the database error', () => {
  const src = read('src/controllers/researcher.query.controller.js');
  const block = src.slice(src.indexOf("logger.error({ err: err.message, query: query.query_no }"));
  const call = block.slice(0, block.indexOf('throw err;'));
  assert.ok(call.includes('notify.queryFailed'), 'the researcher is not told the query failed');
  assert.ok(!/reason:\s*err\.message/.test(call), 'the raw error is being mailed to the researcher');
});

// ---------------------------------------------------------------------------
// Export formats: the API and the database have to agree
// ---------------------------------------------------------------------------
function dbExportFormats() {
  // Last definition wins, the way the migrations run.
  let found = null;
  for (const file of fs.readdirSync(path.join(root, 'migrations')).sort()) {
    if (!file.endsWith('.sql')) continue;
    const sql = read(path.join('migrations', file));
    const matches = [...sql.matchAll(/research_exports[\s\S]{0,400}?format\s+TEXT\s+NOT NULL\s+CHECK\s*\(\s*format\s+IN\s*\(([^)]*)\)/gi)];
    const alters = [...sql.matchAll(/ADD CONSTRAINT research_exports_format_check\s*\n?\s*CHECK\s*\(\s*format\s+IN\s*\(([^)]*)\)/gi)];
    const last = [...matches, ...alters].pop();
    if (last) found = last[1];
  }
  assert.ok(found, 'no CHECK on research_exports.format found in any migration');
  return found.split(',').map((v) => v.trim().replace(/'/g, '')).sort();
}

test('the formats the API accepts are exactly the formats the database accepts', () => {
  const src = read('src/controllers/researcher.query.controller.js');
  const m = src.match(/const EXPORT_FORMATS = \[([^\]]*)\]/);
  assert.ok(m, 'EXPORT_FORMATS has gone');
  const api = m[1].split(',').map((v) => v.trim().replace(/'/g, '')).filter(Boolean).sort();

  assert.deepStrictEqual(api, dbExportFormats(),
    'a format the API accepts would be refused by the CHECK — the download would 500 after the permission check and before the export was logged');
});

test('the validator accepts exactly the same formats', () => {
  const src = read('src/validators/domain.js');
  const m = src.match(/researchExportQuery = Joi\.object\(\{[\s\S]*?valid\(([^)]*)\)/);
  assert.ok(m, 'the export validator has gone');
  const allowed = m[1].split(',').map((v) => v.trim().replace(/'/g, '')).filter(Boolean).sort();
  assert.deepStrictEqual(allowed, dbExportFormats(), 'the validator and the database disagree');
});

test('every export is logged before any bytes are written', () => {
  const src = read('src/controllers/researcher.query.controller.js');
  const fn = src.slice(src.indexOf('async function exportQuery'), src.indexOf('async function listExports'));

  const insert = fn.indexOf("from('research_exports')");
  const audit = fn.indexOf("action: 'research_export'");
  assert.ok(insert > 0 && audit > 0, 'the export is no longer recorded');

  for (const sends of ['res.send(book)', 'res.send(csv)', 'return ok(res, { result', 'return ok(res, {\n      summary']) {
    const at = fn.indexOf(sends);
    if (at === -1) continue;
    assert.ok(at > insert, `a response is written before the export row: ${sends}`);
    assert.ok(at > audit, `a response is written before the audit entry: ${sends}`);
  }

  // And the authorisation that precedes both.
  assert.ok(fn.indexOf('prepare(sb,') < insert, 'the permission re-check no longer runs first');
});

test('a PDF or JSON export is recorded under its own format, not disguised as a CSV', () => {
  const src = read('src/controllers/researcher.query.controller.js');
  const fn = src.slice(src.indexOf('async function exportQuery'), src.indexOf('async function listExports'));
  // The insert takes the requested format verbatim. If someone ever
  // hard-codes 'csv' there, the export history stops being true.
  assert.ok(/research_exports'\)\s*\.insert\(\{[\s\S]{0,200}?\bformat,/.test(fn),
    "the export row no longer records the format that was actually requested");
});

// ---------------------------------------------------------------------------
// What an approved researcher may change about themselves
// ---------------------------------------------------------------------------
test('the approved purpose cannot be rewritten through the profile endpoint', () => {
  const v = require('../src/validators/domain');
  const schema = v.researcherProfileUpdate;
  assert.ok(schema, 'researcherProfileUpdate is missing');

  for (const field of ['researchTitle', 'researchObjective', 'intendedUse', 'status', 'supportingDocUrl']) {
    const { error } = schema.validate({ institution: 'ABU', [field]: 'rewritten' });
    assert.ok(error, `${field} was accepted — an approval would stay attached to a purpose nobody reviewed`);
  }

  const okCase = schema.validate({
    fullName: 'Dr Ada Nwosu',
    institution: 'Ahmadu Bello University',
    department: 'Agricultural Economics',
    country: 'Nigeria',
  });
  assert.ok(!okCase.error, `a legitimate update was refused: ${okCase.error && okCase.error.message}`);

  // An empty body is not an update.
  assert.ok(schema.validate({}).error, 'an empty update was accepted');
});

test('the controller writes only the permitted columns', () => {
  const src = read('src/controllers/researcher.controller.js');
  const fn = src.slice(src.indexOf('async function updateOwnProfile'), src.indexOf('async function supportContact'));
  for (const col of ['research_title', 'research_objective', 'intended_use', 'status =', 'reviewed_by']) {
    assert.ok(!fn.includes(col), `updateOwnProfile writes ${col}`);
  }
  assert.ok(fn.includes('patch.institution'), 'institution is no longer editable');
});

test('the support contact is read from settings, not hard-coded', () => {
  const src = read('src/controllers/researcher.controller.js');
  const fn = src.slice(src.indexOf('async function supportContact'));
  assert.ok(fn.includes('platform_settings'), 'support contact is not read from settings');
  assert.ok(!/@heabron/i.test(fn.slice(0, fn.indexOf('module.exports'))), 'an address is hard-coded in the controller');
});

// ---------------------------------------------------------------------------
// Routing
// ---------------------------------------------------------------------------
test('notifications are reachable before approval; data is not', () => {
  const src = read('src/routes/researcher.routes.js');

  const notif = src.match(/router\.get\('\/notifications',([^)]*)\)/);
  assert.ok(notif, 'the notifications route is gone');
  assert.ok(notif[1].includes('requireResearcher'), 'notifications are not gated at all');
  assert.ok(!notif[1].includes('approved'), 'notifications sit behind approval — the researcher could never read their own decision');

  for (const route of ['/datasets', '/queries', '/exports', '/invoices']) {
    const m = src.match(new RegExp(`router\\.get\\('${route}',([^)]*)\\)`));
    assert.ok(m, `the ${route} route is gone`);
    assert.ok(m[1].includes('...approved'), `${route} is not behind approval`);
  }
});

(async () => {
  for (const t of pending) await t();
  console.log(`\n# ${passed + failed} tests, ${passed} passed, ${failed} failed`);
  if (failed > 0) process.exit(1);
})();
