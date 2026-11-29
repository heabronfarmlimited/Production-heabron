import { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import toast from 'react-hot-toast';

import api from '@/lib/api';
import { PageHeader } from '@/components/ui/PageHeader';
import { EmptyState, StatusPill } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { Modal } from '@/components/ui/Modal';
import { Field, Textarea } from '@/components/ui/Input';
import { DataTable, Pagination } from '@/components/ui/DataTable';
import { Tabs } from '@/components/ui/Tabs';
import { formatDate, formatDateTime } from '@/lib/utils';
import { statusTabs } from '@/lib/statuses';

/**
 * Duplicate identity flags.
 *
 * A BVN identifies one person. Until now nothing stopped the same one being
 * entered on ten farmers — and since the credit score is computed per farmer
 * row, each clone started clean, which is how one person collects several
 * loans under several identities.
 *
 * Entries are now refused at the point of entry, and each refusal arrives
 * here. The decision is not "is this a duplicate" — the database already
 * established that two records hold one number. It is "which of these two is
 * right", and the answer is usually visible from the names, the phone
 * numbers and the dates alone.
 */
const TABS = statusTabs('duplicate_flag_status', [
  ['open', 'Open'],
  ['released', 'Released'],
  ['rejected', 'Rejected'],
  ['overridden', 'Admitted'],
]);

export default function DuplicatesPage() {
  const [status, setStatus] = useState('open');
  const [kind, setKind] = useState('');
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState(null);
  const qc = useQueryClient();

  const { data: list, isLoading, isError, error } = useQuery({
    queryKey: ['admin-duplicates', status, kind, page],
    queryFn: () =>
      api.list('/admin/duplicates', {
        params: { status, kind: kind || undefined, page, pageSize: 20 },
      }),
  });

  const columns = [
    {
      key: 'kind',
      label: 'Number',
      width: 90,
      render: (r) => <span className="font-medium">{r.label}</span>,
    },
    {
      key: 'existing',
      label: 'Held by',
      render: (r) => (
        <div className="min-w-0">
          <p className="truncate font-medium text-ink">{r.existing?.name || 'Record removed'}</p>
          <p className="truncate text-meta text-slate-500">
            {r.existing?.cooperative || 'No cooperative'}
            {r.existing?.registeredAt ? ` · registered ${formatDate(r.existing.registeredAt)}` : ''}
          </p>
        </div>
      ),
    },
    {
      key: 'attempted',
      label: 'Entered as',
      render: (r) => (
        <div className="min-w-0">
          <p className="truncate font-medium text-ink">{r.attempted?.name || '—'}</p>
          <p className="truncate text-meta text-slate-500">
            {r.attemptWasSaved ? 'Saved record' : 'Entry was refused'}
          </p>
        </div>
      ),
    },
    {
      key: 'raisedAt',
      label: 'Raised',
      // Same as the data-requests table: 150px wraps a full date and time.
      width: 170,
      render: (r) => <span className="whitespace-nowrap">{formatDateTime(r.raisedAt)}</span>,
    },
    {
      key: 'status',
      label: 'Status',
      width: 120,
      render: (r) => <StatusPill status={r.status} />,
    },
  ];

  return (
    <>
      <PageHeader
        title="Duplicate flags"
        description="Two farmer records holding one BVN or NIN. Decide which record is right."
      />

      <div className="mb-4 flex flex-wrap items-center gap-3">
        <Tabs
          ariaLabel="Flag status"
          options={TABS}
          value={status}
          onChange={(v) => {
            setStatus(v);
            setPage(1);
          }}
        />
        <div className="ml-auto">
          <Tabs
            ariaLabel="Identity type"
            options={[['', 'Both'], ['bvn', 'BVN'], ['nin', 'NIN']]}
            value={kind}
            onChange={(v) => {
              setKind(v);
              setPage(1);
            }}
          />
        </div>
      </div>

      {isError && (
        <p className="mb-4 rounded-md border border-rust-200 bg-rust-50 px-4 py-3 text-base text-rust-700">
          {error?.message || 'Could not load the duplicate queue.'}
        </p>
      )}

      <DataTable
        columns={columns}
        rows={list?.data}
        loading={isLoading}
        onRowClick={setSelected}
        caption="Duplicate identity flags"
        empty={
          <EmptyState
            title={status === 'open' ? 'Nothing waiting' : 'Nothing here'}
            description={
              status === 'open'
                ? 'No farmer has been refused for a duplicate BVN or NIN. Refused entries arrive here for a decision.'
                : 'No flags with this outcome yet.'
            }
          />
        }
      />
      <Pagination
        page={list?.meta?.page || page}
        pageSize={list?.meta?.pageSize}
        total={list?.meta?.total}
        onPageChange={setPage}
      />

      {selected && (
        <ResolveDialog
          flagId={selected.id}
          onClose={() => setSelected(null)}
          onResolved={() => {
            setSelected(null);
            qc.invalidateQueries({ queryKey: ['admin-duplicates'] });
          }}
        />
      )}
    </>
  );
}

/** One record, laid out so two of them can be compared down the page. */
function RecordColumn({ title, person, note }) {
  const rows = [
    ['Phone', person?.phone],
    ['Cooperative', person?.cooperative],
    ['Location', [person?.lga, person?.state].filter(Boolean).join(', ')],
    ['Date of birth', person?.dateOfBirth ? formatDate(person.dateOfBirth) : null],
    ['Registered', person?.registeredAt ? formatDate(person.registeredAt) : null],
  ];

  return (
    <div className="rounded-md border border-slate-200 p-4">
      <p className="text-meta font-semibold text-slate-600">{title}</p>
      <p className="mt-1 text-lead font-semibold text-ink">{person?.name || '—'}</p>
      {note && <p className="mt-1 text-meta text-amber-700">{note}</p>}
      <dl className="mt-3 space-y-1.5">
        {rows.map(([label, value]) => (
          <div key={label} className="flex justify-between gap-3 text-base">
            <dt className="text-slate-500">{label}</dt>
            <dd className="text-right text-ink">{value || <span className="text-slate-400">—</span>}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

function ResolveDialog({ flagId, onClose, onResolved }) {
  const [note, setNote] = useState('');
  const [choice, setChoice] = useState(null);

  const { data: flag, isLoading } = useQuery({
    queryKey: ['admin-duplicate', flagId],
    queryFn: () => api.get(`/admin/duplicates/${flagId}`),
  });

  const resolve = useMutation({
    mutationFn: ({ resolution }) =>
      api.post(`/admin/duplicates/${flagId}/resolve`, {
        resolution,
        note: note.trim() || undefined,
      }),
    onSuccess: (_, { resolution }) => {
      const said = {
        release: 'Number released. The agent can enter it on the right farmer.',
        reject: 'Entry rejected.',
        override: 'Both records admitted.',
      };
      toast.success(said[resolution]);
      onResolved();
    },
    onError: (e) => toast.error(e?.message || 'Could not resolve the flag.'),
  });

  const label = flag?.label || 'number';

  return (
    <Modal open onClose={onClose} title={`Duplicate ${label}`} size="lg">
      {isLoading ? (
        <div className="space-y-3">
          <div className="skeleton h-24" />
          <div className="skeleton h-24" />
        </div>
      ) : (
        <>
          <p className="mb-4 text-base text-slate-600">
            Both of these hold the same {label}. One of them is wrong — unless the same person was
            registered twice, in which case both can stand and the newer record is marked.
          </p>

          <div className="grid gap-3 md:grid-cols-2">
            <RecordColumn title={`Currently holds the ${label}`} person={flag?.existing} />
            <RecordColumn
              title="Entered by the agent"
              person={flag?.attempted}
              note={flag?.attemptWasSaved ? null : 'This entry was refused, so no record was created.'}
            />
          </div>

          <div className="mt-5 space-y-2">
            {[
              {
                id: 'release',
                title: `Release the ${label} from the existing record`,
                detail: `The older record's ${label} was wrong. Clearing it lets the agent enter the number on the right farmer.`,
              },
              {
                id: 'reject',
                title: 'Reject the new entry',
                detail: 'The agent typed it wrongly. Nothing changes.',
              },
              {
                id: 'override',
                title: 'Admit both records',
                detail: flag?.attemptWasSaved
                  ? 'Both keep the number. Only do this when you know why — it is recorded against your name.'
                  : 'Not available: the entry was refused, so there is no second record to admit.',
                disabled: !flag?.attemptWasSaved,
              },
            ].map((option) => (
              <label
                key={option.id}
                className={[
                  'flex cursor-pointer items-start gap-3 rounded-md border p-3 transition-colors',
                  option.disabled && 'cursor-not-allowed opacity-50',
                  choice === option.id ? 'border-forest-400 bg-forest-50' : 'border-slate-200 hover:border-slate-300',
                ]
                  .filter(Boolean)
                  .join(' ')}
              >
                <input
                  type="radio"
                  name="resolution"
                  className="mt-1"
                  disabled={option.disabled}
                  checked={choice === option.id}
                  onChange={() => setChoice(option.id)}
                />
                <span>
                  <span className="block text-base font-medium text-ink">{option.title}</span>
                  <span className="block text-meta text-slate-600">{option.detail}</span>
                </span>
              </label>
            ))}
          </div>

          <div className="mt-4">
            <Field
              label={choice === 'override' ? 'Why may both records keep this number?' : 'Note (optional)'}
            >
              <Textarea
                rows={2}
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder={
                  choice === 'override'
                    ? 'Required. This is the one decision a later reader cannot reconstruct.'
                    : 'Anything the next person should know.'
                }
              />
            </Field>
          </div>

          <div className="mt-5 flex justify-end gap-2">
            <Button variant="secondary" onClick={onClose}>
              Cancel
            </Button>
            <Button
              disabled={!choice || (choice === 'override' && note.trim().length < 5)}
              loading={resolve.isPending}
              onClick={() => resolve.mutate({ resolution: choice })}
            >
              Save decision
            </Button>
          </div>
        </>
      )}
    </Modal>
  );
}
