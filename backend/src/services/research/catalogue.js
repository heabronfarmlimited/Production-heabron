'use strict';

/**
 * What a researcher can buy, and where it actually comes from.
 *
 * TWO HALVES, OWNED IN DIFFERENT PLACES
 *
 * This file owns the mapping: which real table stands behind each dataset,
 * which column holds the farmer, the state, the crop and the date, and what
 * every field is called. That is engineering and belongs in code, where it
 * is reviewed and cannot drift from the schema without a test noticing.
 *
 * `research_datasets` in the database owns the prose and the policy: the
 * description a researcher reads, the access class, the granularity cap,
 * the limitations, whether it is published at all. Those are judgements
 * Heabron has to be able to revise without a deployment.
 *
 * `syncCatalogue()` pushes this file's structure into those tables without
 * touching the editable prose, so adding a dataset here makes it appear for
 * an administrator to describe and publish — never published by default.
 *
 * NOTHING HERE IS INVENTED
 *
 * Every field below is a column that exists. The brief is explicit: map the
 * catalogue to real available data and flag what is missing rather than
 * describing coverage the platform does not have. A dataset with no honest
 * source is not listed, and `verify-research-catalogue.js` checks every
 * column named here against the migrations.
 *
 * THE RESTRICTED LIST IS THE POINT
 *
 * `restricted: true` marks a column that exists and is never served to a
 * researcher by any grant: NIN, BVN, phone numbers, street addresses, farm
 * coordinates, names. They are listed rather than omitted so the catalogue
 * is honest about what the platform holds — a researcher can see that the
 * data exists and that they cannot have it, which is a better answer than
 * pretending it is not there. `selectableFields()` is what the query engine
 * uses, and it never returns them.
 */

/** Aggregation levels, coarse to fine. The index is the comparison. */
const GRANULARITY = Object.freeze(['national', 'state', 'lga', 'cooperative', 'record']);

/** True when `a` is no finer than `b`. */
function withinGranularity(a, b) {
  return GRANULARITY.indexOf(a) <= GRANULARITY.indexOf(b);
}

const DATASETS = Object.freeze({
  farmer_demographics: {
    name: 'Farmer demographics',
    category: 'Farmers',
    description:
      'Who the farmers on the platform are: where they live, household size, education and verification status.',
    sourceTables: ['farmers'],
    table: 'farmers',
    farmerKey: 'id',
    stateColumn: 'state',
    lgaColumn: 'lga',
    cooperativeColumn: 'cooperative_id',
    dateColumn: 'created_at',
    cropColumn: null,
    defaultGranularity: 'state',
    fields: [
      { name: 'state', label: 'State', type: 'text' },
      { name: 'lga', label: 'LGA', type: 'text' },
      { name: 'gender', label: 'Gender', type: 'enum' },
      { name: 'date_of_birth', label: 'Date of birth', type: 'date', restricted: true },
      { name: 'household_size', label: 'Household size', type: 'integer' },
      { name: 'dependents', label: 'Dependents', type: 'integer' },
      { name: 'education_level', label: 'Education level', type: 'enum' },
      { name: 'member_since', label: 'Member since', type: 'date' },
      { name: 'credit_tier', label: 'Credit tier', type: 'enum' },
      { name: 'nin_verification_status', label: 'NIN verification status', type: 'enum' },
      // Present on the record, never served. See the note at the top.
      { name: 'full_name', label: 'Full name', type: 'text', restricted: true },
      { name: 'phone', label: 'Phone', type: 'text', restricted: true },
      { name: 'address', label: 'Address', type: 'text', restricted: true },
      { name: 'nin', label: 'NIN', type: 'text', restricted: true },
      { name: 'bvn', label: 'BVN', type: 'text', restricted: true },
    ],
    verificationNote:
      'Demographic details are collected by field agents at registration. NIN and BVN verification status reflects a third-party check; other fields are self-reported.',
    limitations:
      'Covers farmers registered on Heabron CoopScore only. Not a sample of Nigerian farmers generally.',
  },

  seasonal_production: {
    name: 'Seasonal production and yields',
    category: 'Production',
    description:
      'Crop, land area, expected and actual yield per farmer per season, with the field agent verification status of each record.',
    sourceTables: ['seasonal_productions'],
    table: 'seasonal_productions',
    farmerKey: 'farmer_id',
    stateColumn: null, // joined from the farmer
    lgaColumn: null,
    cooperativeColumn: null,
    dateColumn: 'created_at',
    cropColumn: 'crop',
    seasonColumn: 'season',
    defaultGranularity: 'state',
    fields: [
      { name: 'season', label: 'Season', type: 'text' },
      { name: 'crop', label: 'Crop', type: 'text' },
      { name: 'cycle_number', label: 'Cycle number', type: 'integer' },
      { name: 'farm_size_acres', label: 'Farm size (acres)', type: 'numeric' },
      { name: 'expected_yield_tonnes', label: 'Expected yield (t)', type: 'numeric' },
      { name: 'actual_yield_tonnes', label: 'Actual yield (t)', type: 'numeric' },
      { name: 'benchmark_yield_tonnes', label: 'Benchmark yield (t)', type: 'numeric' },
      { name: 'yield_ratio', label: 'Yield ratio', type: 'numeric' },
      { name: 'verification_status', label: 'Verification status', type: 'enum' },
      { name: 'seed_type', label: 'Seed type', type: 'text' },
      { name: 'fertilizer_used', label: 'Fertiliser used', type: 'text' },
      { name: 'harvest_date', label: 'Harvest date', type: 'date' },
      { name: 'estimated_farm_income', label: 'Estimated farm income', type: 'numeric' },
    ],
    verificationNote:
      'Expected yield and estimated income are the farmer’s own figures. Actual yield is verified by a field agent only where verification_status says so — filter on it before treating a figure as confirmed.',
    limitations:
      'Unverified and self-reported rows are included and must not be presented as independently measured.',
  },

  credit_scores: {
    name: 'Credit scores',
    category: 'Credit',
    description:
      'The computed credit score and tier per farmer, with the component sub-scores and the model version that produced them.',
    sourceTables: ['credit_scores'],
    table: 'credit_scores',
    farmerKey: 'farmer_id',
    stateColumn: null,
    dateColumn: 'last_calculated_at',
    cropColumn: null,
    defaultGranularity: 'state',
    fields: [
      { name: 'final_credit_score', label: 'Credit score', type: 'numeric' },
      { name: 'credit_tier', label: 'Credit tier', type: 'enum' },
      { name: 'production_score', label: 'Production sub-score', type: 'numeric' },
      { name: 'repayment_score', label: 'Repayment sub-score', type: 'numeric' },
      { name: 'repayment_rate_score', label: 'Repayment rate sub-score', type: 'numeric' },
      { name: 'timeliness_score', label: 'Timeliness sub-score', type: 'numeric' },
      { name: 'default_history_score', label: 'Default history sub-score', type: 'numeric' },
      { name: 'cycle_count', label: 'Completed cycles', type: 'integer' },
      { name: 'is_first_cycle', label: 'First cycle', type: 'boolean' },
      { name: 'has_active_default', label: 'Has active default', type: 'boolean' },
      { name: 'model_version', label: 'Model version', type: 'text' },
    ],
    verificationNote:
      'Scores are produced by Heabron’s own model from platform activity. They are not a bureau score and are not comparable to one.',
    limitations:
      'A farmer with no production or repayment history is unscored and absent from this dataset rather than scored zero.',
  },

  financing: {
    name: 'Financing and repayment',
    category: 'Credit',
    description:
      'Loan requests, approved and disbursed amounts, repayment progress and outcome, per farmer and cooperative.',
    sourceTables: ['financing_requests'],
    table: 'financing_requests',
    farmerKey: 'farmer_id',
    stateColumn: null,
    cooperativeColumn: 'cooperative_id',
    dateColumn: 'created_at',
    cropColumn: null,
    seasonColumn: 'season',
    defaultGranularity: 'state',
    fields: [
      { name: 'season', label: 'Season', type: 'text' },
      { name: 'cycle_number', label: 'Cycle number', type: 'integer' },
      { name: 'loan_amount', label: 'Amount requested', type: 'numeric' },
      { name: 'approved_amount', label: 'Amount approved', type: 'numeric' },
      { name: 'disbursed_amount', label: 'Amount disbursed', type: 'numeric' },
      { name: 'total_repaid', label: 'Total repaid', type: 'numeric' },
      { name: 'status', label: 'Status', type: 'enum' },
      { name: 'purpose', label: 'Purpose', type: 'text' },
      { name: 'repayment_window_days', label: 'Repayment window (days)', type: 'integer' },
      { name: 'due_date', label: 'Due date', type: 'date' },
      { name: 'disbursement_account_details', label: 'Disbursement account', type: 'text', restricted: true },
    ],
    verificationNote:
      'Disbursement and repayment figures come from recorded transactions on the platform.',
    limitations:
      'A request that was never forwarded to a lender has no approved or disbursed amount; those are null, not zero.',
  },

  cooperatives: {
    name: 'Cooperatives',
    category: 'Farmers',
    description:
      'Registered cooperatives: size, primary crop, location, tier and average member credit score.',
    sourceTables: ['cooperatives'],
    table: 'cooperatives',
    // A cooperative is not a farmer, so nothing here is billed per farmer
    // record. See `billsPerFarmer` in the engine.
    farmerKey: null,
    stateColumn: 'state',
    lgaColumn: 'lga',
    dateColumn: 'created_at',
    cropColumn: 'primary_crop',
    defaultGranularity: 'state',
    fields: [
      { name: 'state', label: 'State', type: 'text' },
      { name: 'lga', label: 'LGA', type: 'text' },
      { name: 'total_members', label: 'Members', type: 'integer' },
      { name: 'primary_crop', label: 'Primary crop', type: 'text' },
      { name: 'crops_supported', label: 'Crops supported', type: 'text[]' },
      { name: 'estimated_land_size', label: 'Estimated land (acres)', type: 'numeric' },
      { name: 'cooperative_tier', label: 'Tier', type: 'enum' },
      { name: 'average_credit_score', label: 'Average member score', type: 'numeric' },
      { name: 'name', label: 'Cooperative name', type: 'text', restricted: true },
      { name: 'leader_name', label: 'Leader name', type: 'text', restricted: true },
      { name: 'leader_phone', label: 'Leader phone', type: 'text', restricted: true },
      { name: 'gps_lat', label: 'Latitude', type: 'numeric', restricted: true },
      { name: 'gps_lng', label: 'Longitude', type: 'numeric', restricted: true },
    ],
    verificationNote:
      'Membership counts and land estimates are reported by the cooperative at registration.',
    limitations:
      'Cooperative rows are organisations, not farmers, and are not charged per farmer record.',
  },
});

/** The dataset definition, or null. */
function datasetByCode(code) {
  return Object.prototype.hasOwnProperty.call(DATASETS, code) ? DATASETS[code] : null;
}

/**
 * The fields a researcher may ever receive from this dataset.
 *
 * The one function the query engine is allowed to ask. Everything
 * restricted is filtered here, once, so no caller has to remember.
 */
function selectableFields(code) {
  const ds = datasetByCode(code);
  if (!ds) return [];
  return ds.fields.filter((f) => !f.restricted);
}

/** True when `field` may be served from `code`. */
function isSelectable(code, field) {
  return selectableFields(code).some((f) => f.name === field);
}

/** Every column this dataset is allowed to read, including its join keys. */
function readableColumns(code, requested) {
  const ds = datasetByCode(code);
  if (!ds) return [];
  const allowed = new Set(selectableFields(code).map((f) => f.name));
  const picked = (requested || []).filter((f) => allowed.has(f));
  const keys = [ds.farmerKey, ds.stateColumn, ds.lgaColumn, ds.cooperativeColumn, ds.dateColumn, ds.cropColumn, ds.seasonColumn];
  for (const k of keys) if (k) picked.push(k);
  return [...new Set(picked)];
}

/**
 * Whether this dataset is sold by the farmer record.
 *
 * Cooperatives are organisations. Charging ₦500 "per unique farmer record"
 * for a table whose rows are not farmers would be billing for something
 * other than what was agreed, so those datasets carry no per-record charge
 * at all rather than a charge computed off the wrong unit.
 */
function billsPerFarmer(code) {
  const ds = datasetByCode(code);
  return Boolean(ds && ds.farmerKey);
}

module.exports = {
  DATASETS,
  GRANULARITY,
  withinGranularity,
  datasetByCode,
  selectableFields,
  isSelectable,
  readableColumns,
  billsPerFarmer,
};
