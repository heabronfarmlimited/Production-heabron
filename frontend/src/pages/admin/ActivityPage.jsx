import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';

import api from '@/lib/api';
import { PageHeader } from '@/components/ui/PageHeader';
import { DataTable, Pagination } from '@/components/ui/DataTable';
import { Card, Code, EmptyState, StatusPill } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { Input, Select } from '@/components/ui/Input';
import { Modal } from '@/components/ui/Modal';
import { Tabs } from '@/components/ui/Tabs';
import { formatDateTime, humanize, relativeTime } from '@/lib/utils';
import { ORG_ROLE_LABELS } from '@/lib/brand';

/**
 * The audit log.
 *
 * It used to be one table of actions, and two of its three filters did
 * nothing — `action` and `entityType` were stripped by a validator that
 * never declared them, so the request went out, came back unfiltered, and
 * the page showed everything while appearing to have filtered.
 *
 * It is now three questions, because they are three different questions an
 * administrator asks and none of them was answerable from one table:
 *
 *   WHAT WAS DONE — the action log, with the before and after of each change.
 *   WHO SIGNED IN — including the attempts that failed, which nothing
 *     recorded at all until the auth_events table existed. A burst of
 *     failures against an administrator's account was invisible: there was
 *     no screen that could have shown it, because there was no row.
 *   ONE PERSON — everything one account has ever done, which is the shape of
 *     every question that starts "who changed this".
 *
 * Both tables are append-only in the database: a trigger raises on UPDATE
 * and DELETE. That is what makes this a record rather than a report.
 */
const VIEWS = [
  ['actions', 'What was done'],
  ['logins', 'Sign-ins'],
  ['person', 'One person'],
];

export default function ActivityPage() {
  const [view, setView] = useState('actions');

  return (
    <>
      <PageHeader
        title="Audit log"
        description="Every action and every sign-in, kept permanently. Nothing here can be edited or removed, including by Heabron."
      />

      <Tabs
        ariaLabel="Audit view"
        className="mb-4"
        options={VIEWS}
        value={view}
        onChange={setView}
      />

      {view === 'actions' && <ActionLog />}
      {view === 'logins' && <SignInLog />}
      {view === 'person' && <PersonHistory />}
    </>
  );
}

/* ───────────────────────────────────────────── what was done */

function ActionLog() {
  const [page, setPage] = useState(1);
  const [action, setAction] = useState('');
  const [entityType, setEntityType] = useState('');
  const [search, setSearch] = useState('');
  const [open, setOpen] = useState(null);

  const { data, isLoading, isError, error } = useQuery({
    queryKey: ['admin-activity', page, action, entityType, search],
    queryFn: () =>
      api.list('/admin/activity-logs', {
        params: {
          page,
          pageSize: 50,
          action: action || undefined,
          entityType: entityType || undefined,
          search: search.trim() || undefined,
        },
      }),
  });

  const columns = [
    {
      key: 'created_at',
      label: 'When',
      width: 150,
      render: (r) => <span title={formatDateTime(r.created_at)}>{relativeTime(r.created_at)}</span>,
    },
    {
      key: 'actor',
      label: 'Who',
      render: (r) => (
        <div className="min-w-0">
          <p className="truncate font-medium text-ink">{r.actor?.name || 'Unknown'}</p>
          {r.actor?.publicId && <Code value={r.actor.publicId} />}
        </div>
      ),
    },
    { key: 'action', label: 'Did', render: (r) => humanize(String(r.action || '')) },
    {
      key: 'entity_type',
      label: 'To',
      width: 170,
      render: (r) => (r.entity_type ? humanize(String(r.entity_type)) : '—'),
    },
    {
      key: 'where',
      label: 'From',
      width: 200,
      render: (r) => (
        <div className="min-w-0">
          <p className="truncate text-ink">{placeLabel(r) || 'Unknown'}</p>
          <p className="truncate text-meta text-slate-500">
            {deviceLabel(r) || r.ip_address || ''}
          </p>
        </div>
      ),
    },
  ];

  return (
    <>
      <div className="mb-4 flex flex-wrap gap-2">
        <Input
          className="max-w-xs"
          placeholder="Search by name"
          aria-label="Search the audit log by name"
          value={search}
          onChange={(e) => {
            setSearch(e.target.value);
            setPage(1);
          }}
        />
        <Input
          className="max-w-xs"
          placeholder="Action, e.g. financing_approved"
          aria-label="Filter by action"
          value={action}
          onChange={(e) => {
            setAction(e.target.value);
            setPage(1);
          }}
        />
        <Select
          className="max-w-[14rem]"
          aria-label="Filter by what was acted on"
          value={entityType}
          onChange={(e) => {
            setEntityType(e.target.value);
            setPage(1);
          }}
        >
          <option value="">Anything</option>
          {['farmer', 'cooperative', 'financing_request', 'partner', 'agent_application', 'user'].map(
            (t) => (
              <option key={t} value={t}>
                {humanize(t)}
              </option>
            )
          )}
        </Select>
      </div>

      {isError && <ErrorLine message={error?.message} what="the audit log" />}

      <DataTable
        columns={columns}
        rows={data?.data}
        loading={isLoading}
        onRowClick={setOpen}
        caption="Actions taken on the platform"
        empty={
          <EmptyState
            title="Nothing matches"
            description="No action matches these filters. Clear them to see the whole log."
          />
        }
      />
      <Pagination
        page={data?.meta?.page || page}
        pageSize={data?.meta?.pageSize}
        total={data?.meta?.total}
        onPageChange={setPage}
      />

      {open && <EntryDialog entry={open} onClose={() => setOpen(null)} />}
    </>
  );
}

/**
 * One entry, with what actually changed.
 *
 * `before_values` and `after_values` are the reason the log is worth
 * keeping. "Farmer updated" answers nothing; "farm size 2.5 → 11.0 acres,
 * reason: GPS remap" answers the question that was asked.
 */
/**
 * How a row describes the machine it came from.
 *
 * "desktop" on its own does not help a fraud review. "Desktop · Windows ·
 * Chrome 131" is a fingerprint coarse enough to be stable across a
 * session and specific enough that a sign-in from a different one stands
 * out. Rows written before migration 023 have only the device class, so
 * the parts that are missing are dropped rather than printed as blanks.
 */
function deviceLabel(r) {
  const parts = [
    r?.device_type ? humanize(r.device_type) : null,
    r?.os || null,
    r?.client || null,
  ].filter(Boolean);
  return parts.length > 0 ? parts.join(' \u00b7 ') : null;
}

/**
 * Where it came from, and how confident that is.
 *
 * A blank here used to mean three different things: the host did not say,
 * the row predates location being recorded, or nobody looked. An admin
 * tracing a Lagos account that signed in from Abuja needs to tell a
 * host-reported city from one resolved out of an IP address, so the source
 * is shown next to it rather than left implicit.
 */
function placeLabel(r) {
  const place = [r?.city, r?.region, r?.country].filter(Boolean).join(', ');
  if (!place) return null;
  return r?.location_source === 'geoip' ? `${place} (from IP)` : place;
}

function EntryDialog({ entry, onClose }) {
  const before = entry.before_values || {};
  const after = entry.after_values || {};
  const fields = [...new Set([...Object.keys(before), ...Object.keys(after)])];

  return (
    <Modal open onClose={onClose} title={humanize(String(entry.action || 'Entry'))} size="lg">
      <dl className="grid gap-3 sm:grid-cols-2">
        <Pair label="When" value={formatDateTime(entry.created_at)} />
        <Pair label="Who" value={entry.actor?.name || 'Unknown'} />
        <Pair label="Their ID" value={entry.actor?.publicId} mono />
        <Pair label="Role" value={entry.actor?.role ? humanize(entry.actor.role) : null} />
        <Pair label="From" value={placeLabel(entry)} />
        <Pair label="IP address" value={entry.ip_address} mono />
        <Pair label="Device" value={deviceLabel(entry)} />
        <Pair label="Acted on" value={entry.entity_type ? humanize(entry.entity_type) : null} />
        <Pair label="Record" value={entry.entity_id} mono />
      </dl>

      {entry.reason && (
        <div className="mt-5">
          <p className="text-base font-medium text-ink">Reason given</p>
          <p className="mt-1 rounded-md bg-slate-50 px-3 py-2 text-base text-slate-700">
            {entry.reason}
          </p>
        </div>
      )}

      {fields.length > 0 && (
        <div className="mt-5">
          <p className="text-base font-medium text-ink">What changed</p>
          <table className="mt-2 w-full">
            <thead>
              <tr>
                <th className="t-head">Field</th>
                <th className="t-head">Was</th>
                <th className="t-head">Became</th>
              </tr>
            </thead>
            <tbody>
              {fields.map((f) => (
                <tr key={f} className="t-row">
                  <td className="t-cell text-slate-600">{humanize(f)}</td>
                  <td className="t-cell text-slate-500">{renderValue(before[f])}</td>
                  <td className="t-cell font-medium text-ink">{renderValue(after[f])}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Modal>
  );
}

/* ───────────────────────────────────────────── who signed in */

const OUTCOMES = [
  ['', 'Everything'],
  ['failure', 'Failed attempts'],
  ['success', 'Successful'],
];

function SignInLog() {
  const [page, setPage] = useState(1);
  const [outcome, setOutcome] = useState('');
  const [search, setSearch] = useState('');

  const { data, isLoading, isError, error } = useQuery({
    queryKey: ['admin-logins', page, outcome, search],
    queryFn: () =>
      api.list('/admin/audit/logins', {
        params: {
          page,
          pageSize: 50,
          outcome: outcome || undefined,
          search: search.trim() || undefined,
        },
      }),
  });

  const rows = data?.data || [];
  const flagged = rows.filter((r) => r.flags?.length > 0).length;

  const columns = [
    {
      key: 'created_at',
      label: 'When',
      width: 150,
      render: (r) => <span title={formatDateTime(r.created_at)}>{relativeTime(r.created_at)}</span>,
    },
    {
      key: 'who',
      label: 'Account',
      render: (r) => (
        <div className="min-w-0">
          <p className="truncate font-medium text-ink">{r.full_name || r.email || 'Unknown'}</p>
          {r.public_id ? (
            <Code value={r.public_id} />
          ) : (
            <p className="text-meta text-slate-500">No account with this address</p>
          )}
        </div>
      ),
    },
    {
      key: 'event',
      label: 'What happened',
      render: (r) => (
        <div className="min-w-0">
          <p className="text-ink">{humanize(String(r.event || ''))}</p>
          {/*
            * The flags are the point of this view. A single failure is
            * someone mistyping their password; five in a quarter of an hour
            * is not, and neither is a successful sign-in from a country
            * this account has never used.
            */}
          {r.flags?.map((f) => (
            <p key={f.kind} className="text-meta text-rust-700">
              {f.detail}
            </p>
          ))}
        </div>
      ),
    },
    {
      key: 'where',
      label: 'From',
      width: 190,
      render: (r) => (
        <div className="min-w-0">
          <p className="truncate text-slate-700">{placeLabel(r) || 'Unknown'}</p>
          <p className="truncate text-meta text-slate-500" title={r.ip_address || ''}>
            {[deviceLabel(r), r.ip_address].filter(Boolean).join(' \u00b7 ')}
          </p>
        </div>
      ),
    },
    {
      key: 'succeeded',
      label: 'Outcome',
      width: 120,
      render: (r) => (
        <StatusPill
          status={r.succeeded ? 'approved' : 'rejected'}
          label={r.succeeded ? 'Succeeded' : 'Failed'}
        />
      ),
    },
  ];

  return (
    <>
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <Tabs
          ariaLabel="Sign-in outcome"
          options={OUTCOMES}
          value={outcome}
          onChange={(v) => {
            setOutcome(v);
            setPage(1);
          }}
        />
        <Input
          className="max-w-xs"
          placeholder="Search by email"
          aria-label="Search sign-ins by email"
          value={search}
          onChange={(e) => {
            setSearch(e.target.value);
            setPage(1);
          }}
        />
        {flagged > 0 && <p className="text-base text-rust-700">{flagged} on this page worth a look</p>}
      </div>

      {isError && <ErrorLine message={error?.message} what="the sign-in log" />}

      <DataTable
        columns={columns}
        rows={rows}
        loading={isLoading}
        caption="Sign-ins and attempts"
        empty={
          <EmptyState
            title={outcome === 'failure' ? 'No failed attempts' : 'Nothing recorded'}
            description={
              outcome === 'failure'
                ? 'Nobody has failed to sign in. Failed attempts are recorded here with the address they came from.'
                : 'Sign-ins are recorded from the moment this version went live, not before it.'
            }
          />
        }
      />
      <Pagination
        page={data?.meta?.page || page}
        pageSize={data?.meta?.pageSize}
        total={data?.meta?.total}
        onPageChange={setPage}
      />
    </>
  );
}

/* ───────────────────────────────────────────── one person */

function PersonHistory() {
  const [typed, setTyped] = useState('');
  const [publicId, setPublicId] = useState('');

  const { data, isLoading, isError, error } = useQuery({
    queryKey: ['admin-user-history', publicId],
    queryFn: () => api.get(`/admin/audit/users/${encodeURIComponent(publicId)}`),
    enabled: publicId.length > 0,
  });

  const user = data?.user;

  return (
    <>
      <form
        className="mb-5 flex flex-wrap items-end gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          setPublicId(typed.trim().toUpperCase());
        }}
      >
        <div className="w-full max-w-sm">
          <label className="block text-base font-medium text-ink" htmlFor="audit-public-id">
            Account ID
          </label>
          <p className="mb-1.5 text-meta text-slate-500">
            The ID shown beside a person&rsquo;s name, such as HB-FA-NAS-0042.
          </p>
          <Input
            id="audit-public-id"
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
            placeholder="HB-FA-NAS-0042"
          />
        </div>
        <Button type="submit" disabled={typed.trim().length < 4}>
          Look up
        </Button>
      </form>

      {!publicId && (
        <Card>
          <EmptyState
            title="Who are you looking for?"
            description="Enter an account ID to see everything that account has done and every time it has signed in."
          />
        </Card>
      )}

      {isError && <ErrorLine message={error?.message || 'No account with that ID'} what="that account" />}

      {isLoading && publicId && (
        <div className="space-y-2">
          {Array.from({ length: 4 }).map((_, i) => (
            <div key={i} className="skeleton h-16" />
          ))}
        </div>
      )}

      {user && (
        <>
          <Card className="mb-5">
            <div className="flex flex-wrap items-baseline justify-between gap-3">
              <div>
                <p className="text-section font-semibold text-ink">{user.name || 'Name not set'}</p>
                <p className="mt-0.5 text-base text-slate-600">{user.email}</p>
              </div>
              <Code value={user.publicId} />
            </div>
            <dl className="mt-4 grid gap-3 border-t border-slate-200 pt-4 sm:grid-cols-3">
              <Pair label="Account" value={user.status ? humanize(user.status) : null} />
              <Pair label="Role" value={user.role ? humanize(user.role) : null} />
              <Pair
                label="In their organisation"
                value={user.orgRole ? ORG_ROLE_LABELS[user.orgRole] : null}
              />
              <Pair label="Area" value={user.currentArea} />
              <Pair label="Joined" value={user.createdAt ? formatDateTime(user.createdAt) : null} />
              <Pair
                label="Last signed in"
                value={user.lastLoginAt ? formatDateTime(user.lastLoginAt) : 'Never'}
              />
            </dl>
          </Card>

          <div className="grid items-start gap-5 lg:grid-cols-2">
            <Card>
              <h3 className="text-lead font-semibold text-ink">What they did</h3>
              <p className="mt-0.5 text-base text-slate-600">Their last 200 actions.</p>
              <HistoryList
                rows={data.actions}
                empty="This account has not done anything yet."
                line={(a) => humanize(String(a.action || ''))}
                sub={(a) => (a.entity_type ? humanize(String(a.entity_type)) : null)}
              />
            </Card>

            <Card>
              <h3 className="text-lead font-semibold text-ink">How they signed in</h3>
              <p className="mt-0.5 text-base text-slate-600">Their last 200 attempts.</p>
              <HistoryList
                rows={data.logins}
                empty="No sign-in has been recorded for this account."
                line={(e) => humanize(String(e.event || ''))}
                sub={(e) =>
                  [
                    e.succeeded ? null : 'failed',
                    placeLabel(e),
                    deviceLabel(e),
                    ...(e.flags || []).map((f) => f.detail),
                  ]
                    .filter(Boolean)
                    .join(' · ')
                }
                tone={(e) => (e.succeeded ? null : 'bad')}
              />
            </Card>
          </div>
        </>
      )}
    </>
  );
}

function HistoryList({ rows, empty, line, sub, tone }) {
  if (!rows || rows.length === 0) {
    return <p className="py-8 text-center text-base text-slate-500">{empty}</p>;
  }
  return (
    <ul className="mt-3 max-h-[26rem] divide-y divide-slate-100 overflow-auto">
      {rows.map((r) => (
        <li key={r.id} className="flex items-baseline justify-between gap-3 py-2.5">
          <div className="min-w-0">
            <p className={`truncate text-base ${tone?.(r) === 'bad' ? 'text-rust-700' : 'text-ink'}`}>
              {line(r)}
            </p>
            {sub(r) && <p className="truncate text-meta text-slate-500">{sub(r)}</p>}
          </div>
          <span className="shrink-0 text-meta text-slate-500" title={formatDateTime(r.created_at)}>
            {relativeTime(r.created_at)}
          </span>
        </li>
      ))}
    </ul>
  );
}

/* ───────────────────────────────────────────── shared bits */

function Pair({ label, value, mono }) {
  return (
    <div>
      <dt className="text-meta text-slate-500">{label}</dt>
      <dd className="mt-0.5 text-base text-ink">
        {value ? mono ? <Code value={value} /> : value : <span className="text-slate-400">—</span>}
      </dd>
    </div>
  );
}

function ErrorLine({ message, what }) {
  return (
    <p className="mb-4 rounded-md border border-rust-200 bg-rust-50 px-4 py-3 text-base text-rust-700">
      Could not load {what}
      {message ? `: ${message}` : '.'}
    </p>
  );
}

/** A value from before/after, printed so a null is distinguishable from "". */
function renderValue(value) {
  if (value === null || value === undefined) return <span className="text-slate-400">not set</span>;
  if (value === '') return <span className="text-slate-400">empty</span>;
  if (typeof value === 'boolean') return value ? 'yes' : 'no';
  if (typeof value === 'object') return JSON.stringify(value);
  return String(value);
}
