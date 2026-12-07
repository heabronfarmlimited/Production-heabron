# Migrations

## Fresh database

Run **`000_heabron_system_schema.sql`** once in the Supabase SQL Editor
(New query → paste → Run).

It is the single consolidated schema: every enum, table, index, RLS policy,
trigger, grant, storage bucket and seed row the API needs. It is idempotent
(`CREATE ... IF NOT EXISTS`, `ADD COLUMN IF NOT EXISTS`,
`ADD VALUE IF NOT EXISTS`), so it is safe on a new database, safe to re-run, and
safe to run on top of an older schema.

That is the only file you need for a new environment. `010` below is already
included in it.

## Existing database

Apply anything numbered above the last file you ran, **in order**. Every file
is idempotent, so re-running one that has already been applied is safe and
prints `NOTICE ... already exists, skipping`.

| File | What it unlocks | How to run it |
|---|---|---|
| `010_settlement_rejected_notification.sql` | An agent is told when a cash-out is refused | SQL Editor |
| `011`–`017` | See each file's own header | SQL Editor |
| `018_audit_trail.sql` | Names, locations and devices on the audit log | SQL Editor |
| `019`–`020` | Record IDs; farmer demographics on the admin dashboard | SQL Editor |
| `021_partner_modules.sql` | Insurance, input supply and offtake for partners | SQL Editor |
| `022_supplier_payment_and_failed_delivery.sql` | Paid/unpaid on an order; adds the `failed_delivery` status | SQL Editor — **then run 026** |
| `023_login_location_source.sql` | Where a login came from, and how we know | SQL Editor |
| `024_processor_lpo.sql` | Purchase orders, collections and payments for aggregators | SQL Editor |
| `025_partner_messages.sql` | A partner reaching a farmer through their field agent | SQL Editor |
| `026_supplier_failed_delivery_rules.sql` | The constraint and index that use `failed_delivery` | SQL Editor — **after 022** |
| `027_researcher_role.sql` | Adds the `researcher` role | SQL Editor — **then run 028** |
| `028_researcher_portal.sql` | The researcher portal: applications, terms, catalogue, access grants, queries, invoices, exports | SQL Editor — **after 027** |
| `029_researcher_notifications.sql` | Researcher notification types, the `json` export format and the support contact | SQL Editor |

### Why 022 and 026 are two files

PostgreSQL will not let a new enum label be **used** in the same transaction
that added it. `022` adds `failed_delivery`; the CHECK constraint and the
partial index that reference it live in `026`.

Splitting one file into sections with their own `BEGIN`/`COMMIT` does **not**
solve this in the Supabase SQL Editor: the editor runs a whole pasted file as
one transaction and does not honour transaction control inside it. An earlier
version of 022 tried exactly that and failed with:

```
ERROR: 55P04: unsafe use of new value "failed_delivery" of enum type supplier_order_status
HINT:  New enum values must be committed before they can be used.
```

Two files run as two separate executions is the only thing that reliably
creates the commit boundary. So: paste `022`, Run, then paste `026`, Run.
Both are idempotent, so re-running either is safe.

If `026` gives that error, `022` has not been run yet. Run it on its own
first.

`025` needs no split — adding a label inside a transaction is fine, and
nothing in that file uses the one it adds. (It briefly had a partial index
on `WHERE type = 'partner_message'`, which caused the same failure. That
index served no query the app runs: notifications are only ever read by
`(user_id, is_read)`, which `idx_notifications_user` has covered since
migration 000. It was removed rather than worked around.)

## `legacy/`

The superseded per-change migrations (`000_initial_schema.sql` and `001`–`009`).
They are kept as the record of what was applied to the existing database, and
should **not** be run on a new one — `000_heabron_system_schema.sql` already
contains all of them.

They were moved here because the folder previously held two different files
both numbered `000` (`000_initial_schema.sql` and
`000_heabron_system_schema.sql`), which left the starting point ambiguous, plus
five duplicate snapshot directories (`migration 3`, `migration c`,
`migration new 2`, `migration new correction`, `migrations 4`) from repeated
downloads. Those directories have been removed. Before removing them, every
file inside was checked against its top-level counterpart: all were byte
identical except `007_storage_buckets.sql`, whose SQL was identical and whose
comments differed only in that the copy contradicted itself about whether two
buckets were public.

## A note on storage buckets

The `public` flag in the schema's `storage.buckets` insert must stay in step
with `isPublic` in the `BUCKETS` map in
`src/controllers/uploads.controller.js`, because that map decides whether the
API hands back a permanent public URL or an expiring signed one. A mismatch
fails quietly in both directions — a private bucket marked public leaks, and a
public bucket treated as private yields an expiring link to a file that is
readable anyway.

`npm test` enforces this: the check *"storage: every bucket the code writes to
is created by the schema"* asserts that every bucket an upload kind targets
exists and that its public flag matches.

## Checking the whole chain before you paste anything

```bash
cd backend
PGHOST=127.0.0.1 PGPORT=5433 ./scripts/check-migration-chain.sh
```

It needs a local PostgreSQL. It applies every file above in order to a
throwaway database **the way the Supabase editor does** — stripping each
file's own `BEGIN`/`COMMIT` and wrapping the whole file in one transaction
— and reports each file's real exit code.

That last detail is the point. `psql` honours an embedded `COMMIT`, so a
file that adds an enum label and then uses it passes under plain `psql` and
fails in the editor with `55P04: unsafe use of new value`. Merging 026 back
into 022 and running this script reproduces that error exactly, which is how
the split was verified.

## Checking every PostgREST embed

```bash
cd backend && npm run check:embeds     # needs PostgREST on :3999
```

A `select` like `profiles:user_id (full_name)` is resolved from a FOREIGN
KEY. Where the column has none — because it points at `auth.users`, or is
polymorphic like `partner_data_grants.entity_id` — PostgREST rejects the
whole request with `PGRST200`, and the failure is invisible anywhere the
caller catches and logs. That is how researcher notification emails
stopped being sent without a single error reaching a screen.

This walks every `.from(...).select(...)` in `src/` and runs it against a
real schema cache, so a broken relationship fails here instead of in
production.
