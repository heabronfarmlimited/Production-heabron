'use strict';

/**
 * Checking, counting, pricing and running a researcher's query.
 *
 * THE GRANT IS THE AUTHORITY
 *
 * Not the access request, which is only what was asked for. Not the
 * dataset's access class on its own. Not anything the client sends. Every
 * run re-reads the grant from the database and re-checks it, because a
 * grant can be narrowed, suspended or allowed to expire between the
 * preview that priced a query and the execution that delivers it — and the
 * brief is explicit that permissions are re-checked at execution and at
 * export, not only when the query was built.
 *
 * WHAT IS COUNTED IS NOT WHAT IS CHARGED
 *
 * `matched` is how many farmer records the filters select. `billable` is
 * how many of those this researcher has not already paid for in this
 * dataset. A repeated query, a retry after a failure, a second export:
 * matched stays the same, billable goes to zero. The ledger
 * (`research_billed_records`) is the memory, and its primary key is what
 * makes the guarantee hold under two payments racing each other.
 *
 * SMALL GROUPS ARE SUPPRESSED
 *
 * An aggregate over three farmers in one LGA is those three farmers with a
 * label on it. Cells below `research.min_group_size` are returned with
 * their counts and no figures, so the researcher can see that the cell
 * exists and was withheld rather than silently reading a gap as a zero.
 */

const {
  datasetByCode,
  selectableFields,
  readableColumns,
  withinGranularity,
  billsPerFarmer,
  GRANULARITY,
} = require('./catalogue');

/** PostgREST falls over on very long URLs, so `in` lists go in chunks. */
const CHUNK = 150;
const MAX_ROWS = 50000;

const chunk = (arr, size = CHUNK) => {
  const out = [];
  for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
  return out;
};

/**
 * A number, or null when there was never a measurement.
 *
 * The null check comes first because `Number(null)` is 0 and `Number('')`
 * is 0, both finite. Without it a farmer whose yield was never recorded
 * counts as a farmer who harvested nothing, which drags down every mean
 * the portal sells — and the figure looks perfectly reasonable, so
 * nobody would have queried it.
 */
const num = (v) => {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

/** Raised for anything the researcher did wrong, or is not allowed. */
class QueryRefused extends Error {
  constructor(message, status = 403) {
    super(message);
    this.name = 'QueryRefused';
    this.status = status;
  }
}

/* ────────────────────────────────────────────────────── settings */

async function pricing(sb) {
  const { data } = await sb
    .from('platform_settings')
    .select('key, value')
    .in('key', ['research.price_per_record_ngn', 'research.min_group_size']);
  const map = new Map((data || []).map((r) => [r.key, r.value]));
  // Defaults match migration 028's seed. If the settings row is missing the
  // portal still prices consistently rather than charging nothing.
  const rate = num(map.get('research.price_per_record_ngn'));
  const minGroup = num(map.get('research.min_group_size'));
  return {
    rate: rate === null ? 500 : rate,
    minGroup: minGroup === null ? 5 : minGroup,
  };
}

/* ───────────────────────────────────────────────── authorisation */

/**
 * The live grant for this researcher and dataset, or a refusal.
 *
 * Expiry is checked here and not left to the status column: a grant runs
 * out on a date, and no row is written when that date passes.
 */
async function liveGrant(sb, researcherId, datasetId) {
  const { data, error } = await sb
    .from('researcher_access_grants')
    .select('*')
    .eq('researcher_id', researcherId)
    .eq('dataset_id', datasetId)
    .maybeSingle();
  if (error) throw error;
  if (!data) throw new QueryRefused('You have no approved access to this dataset.');
  if (data.status === 'revoked' || data.status === 'suspended') {
    throw new QueryRefused(`Your access to this dataset is ${data.status}.`);
  }
  if (data.expires_at && new Date(data.expires_at) <= new Date()) {
    throw new QueryRefused('Your access to this dataset has expired.');
  }
  if (data.status !== 'active') {
    throw new QueryRefused('Your access to this dataset is not active.');
  }
  return data;
}

/**
 * Check a spec against the dataset, the grant and the researcher's standing.
 *
 * Returns the spec normalised to what is actually permitted. Narrowing
 * rather than refusing is deliberate for geography: a researcher granted
 * three states who asks for five gets the three, which is the useful
 * answer. Asking for a field they do not hold is refused outright, because
 * silently dropping a column would hand back a result that looks complete
 * and is not.
 */
async function authorise(sb, { researcher, datasetRow, spec }) {
  if (researcher.status !== 'approved') {
    throw new QueryRefused('Your researcher account is not approved.');
  }
  const ds = datasetByCode(datasetRow.code);
  if (!ds) {
    throw new QueryRefused(`Dataset "${datasetRow.code}" has no source mapping.`, 500);
  }
  if (!datasetRow.is_published) {
    throw new QueryRefused('That dataset is not available.', 404);
  }

  const grant = await liveGrant(sb, researcher.id, datasetRow.id);

  // --- fields ---
  const allowed = new Set(selectableFields(datasetRow.code).map((f) => f.name));
  // An empty allowed_fields on the grant means every non-restricted field.
  const granted = (grant.allowed_fields || []).length
    ? new Set(grant.allowed_fields.filter((f) => allowed.has(f)))
    : allowed;

  const wanted = Array.isArray(spec.fields) ? spec.fields : [];
  if (wanted.length === 0) throw new QueryRefused('Choose at least one field.', 400);

  const refused = wanted.filter((f) => !granted.has(f));
  if (refused.length) {
    // Named, so the researcher can remove them or ask for them — not a
    // bare "denied" they cannot act on.
    throw new QueryRefused(
      `You do not have access to: ${refused.join(', ')}. Request these fields before querying them.`,
    );
  }

  // --- geography ---
  const grantStates = (grant.states || []).filter(Boolean);
  const askedStates = (spec.states || []).filter(Boolean);
  let states = askedStates;
  if (grantStates.length) {
    states = askedStates.length
      ? askedStates.filter((s) => grantStates.includes(s))
      : grantStates;
    if (states.length === 0) {
      throw new QueryRefused(
        `Your access covers ${grantStates.join(', ')}. The states you asked for are outside it.`,
      );
    }
  }

  // --- crops ---
  const grantCrops = (grant.crops || []).filter(Boolean);
  const askedCrops = (spec.crops || []).filter(Boolean);
  let crops = askedCrops;
  if (grantCrops.length) {
    crops = askedCrops.length ? askedCrops.filter((c) => grantCrops.includes(c)) : grantCrops;
    if (crops.length === 0) {
      throw new QueryRefused(`Your access covers these crops only: ${grantCrops.join(', ')}.`);
    }
  }

  // --- period ---
  const clampStart = laterOf(spec.periodStart, grant.period_start);
  const clampEnd = earlierOf(spec.periodEnd, grant.period_end);
  if (clampStart && clampEnd && clampStart > clampEnd) {
    throw new QueryRefused('The period you asked for falls outside your approved period.');
  }

  // --- granularity ---
  // The dataset's cap and the grant's cap both apply; the coarser wins. A
  // grant cannot widen what the dataset itself allows.
  const cap = withinGranularity(datasetRow.max_granularity, grant.max_granularity)
    ? datasetRow.max_granularity
    : grant.max_granularity;
  const asked = spec.aggregation || cap;
  if (!GRANULARITY.includes(asked)) throw new QueryRefused('Unknown aggregation level.', 400);
  if (!withinGranularity(asked, cap)) {
    throw new QueryRefused(
      `You may see this dataset aggregated to ${cap} at the finest. You asked for ${asked}.`,
    );
  }

  return {
    grant,
    ds,
    normalised: {
      fields: wanted,
      states,
      crops,
      periodStart: clampStart,
      periodEnd: clampEnd,
      aggregation: asked,
    },
  };
}

const laterOf = (a, b) => (a && b ? (a > b ? a : b) : a || b || null);
const earlierOf = (a, b) => (a && b ? (a < b ? a : b) : a || b || null);

/* ──────────────────────────────────────────────────── fetching */

/**
 * The rows this query selects, farmer-level, before aggregation.
 *
 * Geography lives on `farmers` for most datasets, so when a dataset has no
 * state column of its own the farmers in scope are resolved first and the
 * rows filtered by that set. Doing it the other way — fetching every
 * production row and discarding — reads the whole table to answer a
 * one-state question.
 */
async function fetchRows(sb, { ds, datasetRow, spec }) {
  const columns = readableColumns(datasetRow.code, spec.fields);

  // Which farmers are in geographic scope, when the table cannot say.
  let farmerScope = null;
  if (!ds.stateColumn && ds.farmerKey && spec.states.length) {
    const res = await sb.from('farmers').select('id').in('state', spec.states).limit(MAX_ROWS);
    if (res.error) throw res.error;
    farmerScope = (res.data || []).map((r) => r.id);
    if (farmerScope.length === 0) return { rows: [], farmerStates: new Map() };
  }

  const base = () => {
    let q = sb.from(ds.table).select(columns.join(', '));
    if (ds.stateColumn && spec.states.length) q = q.in(ds.stateColumn, spec.states);
    if (ds.cropColumn && spec.crops.length) q = q.in(ds.cropColumn, spec.crops);
    if (ds.dateColumn && spec.periodStart) q = q.gte(ds.dateColumn, spec.periodStart);
    if (ds.dateColumn && spec.periodEnd) q = q.lte(ds.dateColumn, spec.periodEnd);
    return q;
  };

  let rows = [];
  if (farmerScope) {
    for (const group of chunk(farmerScope)) {
      const res = await base().in(ds.farmerKey, group).limit(MAX_ROWS);
      if (res.error) throw res.error;
      rows.push(...(res.data || []));
    }
  } else {
    const res = await base().limit(MAX_ROWS);
    if (res.error) throw res.error;
    rows = res.data || [];
  }

  // Where each farmer is, for aggregating by geography.
  const farmerStates = new Map();
  if (!ds.stateColumn && ds.farmerKey) {
    const ids = [...new Set(rows.map((r) => r[ds.farmerKey]).filter(Boolean))];
    for (const group of chunk(ids)) {
      const res = await sb.from('farmers').select('id, state, lga, cooperative_id').in('id', group);
      if (res.error) throw res.error;
      for (const f of res.data || []) farmerStates.set(f.id, f);
    }
  }

  return { rows, farmerStates };
}

/* ───────────────────────────────────────────── counting and price */

/**
 * How many records match, how many are billable, and what that costs.
 *
 * Nothing here charges anything. The brief is firm that browsing,
 * previewing and requesting access are all free; this runs on preview and
 * again at payment, and the figure it produces is frozen onto the query
 * row so the price cannot move under the researcher between the two.
 */
async function priceQuery(sb, { researcher, datasetRow, ds, spec }) {
  const { rows } = await fetchRows(sb, { ds, datasetRow, spec });
  const { rate } = await pricing(sb);

  if (!billsPerFarmer(datasetRow.code)) {
    // Not sold per farmer record — see catalogue.billsPerFarmer.
    return { matched: rows.length, billable: 0, rate, amount: 0, farmerIds: [] };
  }

  const farmerIds = [...new Set(rows.map((r) => r[ds.farmerKey]).filter(Boolean))];

  // Which of these has this researcher already paid for, in this dataset?
  const alreadyBilled = new Set();
  for (const group of chunk(farmerIds)) {
    const res = await sb
      .from('research_billed_records')
      .select('farmer_id')
      .eq('researcher_id', researcher.id)
      .eq('dataset_id', datasetRow.id)
      .in('farmer_id', group);
    if (res.error) throw res.error;
    for (const r of res.data || []) alreadyBilled.add(r.farmer_id);
  }

  const billableIds = farmerIds.filter((id) => !alreadyBilled.has(id));
  return {
    matched: farmerIds.length,
    billable: billableIds.length,
    rate,
    amount: Math.round(billableIds.length * rate * 100) / 100,
    farmerIds: billableIds,
  };
}

/* ───────────────────────────────────────────────────── execution */

/**
 * Run an authorised, paid query and shape the result.
 *
 * Returns aggregated rows by default. Row-level output happens only where
 * both the dataset and the grant allow `record`, and even then it carries
 * no farmer identifier — the brief forbids direct identifiers through
 * ordinary researcher access, and a stable per-farmer key would let two
 * datasets be joined back into one identified file.
 */
async function execute(sb, { datasetRow, ds, spec }) {
  const { rows, farmerStates } = await fetchRows(sb, { ds, datasetRow, spec });
  const { minGroup } = await pricing(sb);

  const placeOf = (row) => {
    if (ds.stateColumn) {
      return {
        state: row[ds.stateColumn] || null,
        lga: ds.lgaColumn ? row[ds.lgaColumn] || null : null,
        cooperative_id: ds.cooperativeColumn ? row[ds.cooperativeColumn] || null : null,
      };
    }
    const f = farmerStates.get(row[ds.farmerKey]) || {};
    return { state: f.state || null, lga: f.lga || null, cooperative_id: f.cooperative_id || null };
  };

  if (spec.aggregation === 'record') {
    return {
      aggregation: 'record',
      rows: rows.map((row) => {
        const out = {};
        for (const f of spec.fields) out[f] = row[f] ?? null;
        const p = placeOf(row);
        out.state = p.state;
        out.lga = p.lga;
        return out;
      }),
      suppressed: 0,
    };
  }

  // --- group, then summarise ---
  const keyOf = (row) => {
    const p = placeOf(row);
    if (spec.aggregation === 'national') return 'All Nigeria';
    if (spec.aggregation === 'state') return p.state || 'Unknown';
    if (spec.aggregation === 'lga') return `${p.state || 'Unknown'} / ${p.lga || 'Unknown'}`;
    return p.cooperative_id || 'Unknown';
  };

  const groups = new Map();
  for (const row of rows) {
    const k = keyOf(row);
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(row);
  }

  const numericFields = spec.fields.filter((name) => {
    const f = (ds.fields || []).find((x) => x.name === name);
    return f && (f.type === 'numeric' || f.type === 'integer');
  });
  const categoricalFields = spec.fields.filter((f) => !numericFields.includes(f));

  const out = [];
  let suppressed = 0;

  for (const [group, groupRows] of [...groups.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    const farmers = ds.farmerKey
      ? new Set(groupRows.map((r) => r[ds.farmerKey]).filter(Boolean)).size
      : groupRows.length;

    if (farmers < minGroup) {
      // Shown, not hidden. A missing row reads as "no data here", which is
      // a different and wrong claim.
      suppressed += 1;
      out.push({ group, records: groupRows.length, farmers, suppressed: true });
      continue;
    }

    const cell = { group, records: groupRows.length, farmers, suppressed: false };
    for (const f of numericFields) {
      const values = groupRows.map((r) => num(r[f])).filter((v) => v !== null);
      cell[`${f}__n`] = values.length;
      if (values.length) {
        const sum = values.reduce((a, b) => a + b, 0);
        const sorted = [...values].sort((a, b) => a - b);
        cell[`${f}__mean`] = Math.round((sum / values.length) * 10000) / 10000;
        cell[`${f}__sum`] = Math.round(sum * 10000) / 10000;
        cell[`${f}__median`] = sorted[Math.floor(sorted.length / 2)];
        cell[`${f}__min`] = sorted[0];
        cell[`${f}__max`] = sorted[sorted.length - 1];
      }
    }
    for (const f of categoricalFields) {
      const counts = {};
      for (const r of groupRows) {
        const v = r[f];
        const key = v === null || v === undefined || v === '' ? 'Unknown' : String(v);
        counts[key] = (counts[key] || 0) + 1;
      }
      cell[`${f}__counts`] = counts;
    }
    out.push(cell);
  }

  return { aggregation: spec.aggregation, rows: out, suppressed };
}

/** Provenance shown beside every result, per the brief. */
function provenance(datasetRow, ds, spec) {
  return {
    dataset: datasetRow.name,
    source: (ds.sourceTables || []).join(', '),
    coverage: {
      states: spec.states.length ? spec.states : 'All states on the platform',
      crops: spec.crops.length ? spec.crops : 'All crops',
      periodStart: spec.periodStart,
      periodEnd: spec.periodEnd,
    },
    lastRefreshedAt: datasetRow.last_refreshed_at || null,
    verificationNote: datasetRow.verification_note || ds.verificationNote || null,
    limitations: datasetRow.limitations || ds.limitations || null,
    retrievedAt: new Date().toISOString(),
  };
}

module.exports = {
  QueryRefused,
  pricing,
  liveGrant,
  authorise,
  fetchRows,
  priceQuery,
  execute,
  provenance,
  chunk,
};
