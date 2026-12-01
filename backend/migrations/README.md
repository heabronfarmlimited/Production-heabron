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
| `022_supplier_payment_and_failed_delivery.sql` | Paid/unpaid on an order; failed delivery with a reason | **as a script — see below** |
| `023_login_location_source.sql` | Where a login came from, and how we know | SQL Editor |
| `024_processor_lpo.sql` | Purchase orders, collections and payments for aggregators | SQL Editor |
| `025_partner_messages.sql` | A partner reaching a farmer through their field agent | **as a script — see below** |

### The two that must not be wrapped in one transaction

`022` and `025` each add a value to an existing enum and then use it.
PostgreSQL refuses to let a new enum label be USED in the transaction that
added it — wrapped, they fail with `unsafe use of new value "..."`.

Both files carry that warning at the top and are already split into parts
with their own `BEGIN`/`COMMIT`. Run each one **whole, as a script**:

* **Supabase SQL Editor** — paste the whole file and Run. The editor executes
  statements individually, which is what these need.
* **psql** — `psql "$DATABASE_URL" -f migrations/025_partner_messages.sql`.
  Do not add `--single-transaction`.

Anything that wraps the file in one transaction — a migration runner that
does so by default, or `BEGIN;` pasted around the lot — will fail on the
part that uses the new label. That is the failure to expect, and splitting
is the fix, not retrying.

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
