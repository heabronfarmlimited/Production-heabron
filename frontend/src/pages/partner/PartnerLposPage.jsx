import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import toast from 'react-hot-toast';

import api from '@/lib/api';
import { PageHeader } from '@/components/ui/PageHeader';
import { DataTable, Pagination } from '@/components/ui/DataTable';
import { Card, Code, EmptyState, StatusPill } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { Modal } from '@/components/ui/Modal';
import { Field, Input, Select, Textarea } from '@/components/ui/Input';
import { SubjectPicker, subjectToBody } from '@/components/partner/SubjectPicker';
import { ContactFarmer } from '@/components/partner/ContactFarmer';
import { formatDate, formatNaira, formatNumber, humanize, relativeTime } from '@/lib/utils';
import { statusTabs } from '@/lib/statuses';

/**
 * Purchase orders — what this aggregator has committed to buy.
 *
 * THE SEQUENCE THIS SCREEN ENFORCES
 *
 *   1. Write the order      what we will take, and at what price
 *   2. Record the collection what actually arrived against it
 *   3. Record the payment    what actually left against it
 *
 * Collections are recorded at the weighbridge on the Intake screen, naming
 * the order; the order's totals move on their own. Nothing here adds up
 * figures by hand, because a header that can disagree with its own lines
 * is a header nobody can quote.
 *
 * THE NUMBER THIS SCREEN EXISTS FOR
 *
 * "At risk" — money already handed to a farmer against crop that has not
 * come in. An advance is how a farmer buys seed at planting, and it is
 * also how an aggregator loses a harvest to whoever turns up first with
 * cash. The only defence is seeing, at the moment of writing the next
 * order, that this farmer is already holding one. So the exposure is shown
 * in the form itself, not filed on a report nobody opens.
 */

const PAGE_SIZE = 25;

const TABS = statusTabs('processor_lpo_status', [
  ['', 'All'],
  ['draft', 'Draft'],
  ['sent', 'Sent'],
  ['accepted', 'Accepted'],
  ['ready_for_pickup', 'Ready'],
  ['collected', 'Collected'],
  ['paid', 'Paid'],
]);

/** The button that moves an order on, and what it is called on this screen. */
const ACTION_LABEL = {
  sent: 'Send to farmer',
  accepted: 'Farmer accepted',
  ready_for_pickup: 'Ready for pickup',
  collected: 'Confirm collection',
  paid: 'Mark as paid',
  cancelled: 'Cancel order',
};

const EMPTY = {
  subject: null,
  crop: '',
  season: '',
  quantityKg: '',
  pricePerKg: '',
  expectedDate: '',
  notes: '',
};

export default function PartnerLposPage() {
  const qc = useQueryClient();
  const [page, setPage] = useState(1);
  const [status, setStatus] = useState('');
  const [search, setSearch] = useState('');
  const [openId, setOpenId] = useState(null);
  const [creating, setCreating] = useState(false);
  const [form, setForm] = useState(EMPTY);

  const set = (k, val) => setForm((f) => ({ ...f, [k]: val }));

  const { data, isLoading, isError, error } = useQuery({
    queryKey: ['partner-lpos', status, search, page],
    queryFn: () =>
      api.list('/partner/lpos', {
        params: {
          status: status || undefined,
          search: search || undefined,
          page,
          pageSize: PAGE_SIZE,
        },
      }),
  });

  // Everything still outstanding, across every farmer. The headline on this
  // screen, because it is the figure that decides whether to write another.
  const { data: exposure } = useQuery({
    queryKey: ['partner-lpo-exposure'],
    queryFn: () => api.get('/partner/lpos/exposure'),
  });

  const create = useMutation({
    mutationFn: (body) => api.post('/partner/lpos', body),
    onSuccess: (row) => {
      toast.success(`${row?.lpo_no || 'Order'} written as a draft`);
      setCreating(false);
      setForm(EMPTY);
      qc.invalidateQueries({ queryKey: ['partner-lpos'] });
    },
    onError: (e) => toast.error(e?.message || 'Could not write the order'),
  });

  const submit = (e) => {
    e.preventDefault();
    if (!form.subject) return toast.error('Choose the farmer or cooperative first');
    create.mutate({
      ...subjectToBody(form.subject),
      crop: form.crop.trim(),
      season: form.season.trim() || undefined,
      quantityKg: Number(form.quantityKg),
      pricePerKg: Number(form.pricePerKg),
      expectedDate: form.expectedDate || undefined,
      notes: form.notes.trim() || undefined,
    });
  };

  const orderValue =
    Number(form.quantityKg) > 0 && Number(form.pricePerKg) > 0
      ? Number(form.quantityKg) * Number(form.pricePerKg)
      : null;

  // The exposure on the farmer currently chosen in the form — the warning
  // that has to appear before the order is written, not after.
  const chosenRisk = (exposure?.rows || []).filter(
    (r) =>
      (form.subject?.kind === 'farmer' && r.farmer_id === form.subject.id) ||
      (form.subject?.kind === 'cooperative' && r.cooperative_id === form.subject.id)
  );
  const chosenRiskTotal = chosenRisk.reduce((sum, r) => sum + (Number(r.atRisk) || 0), 0);

  const columns = [
    {
      key: 'lpo_no',
      label: 'Order',
      width: 150,
      render: (r) => (
        <div className="min-w-0">
          <Code value={r.lpo_no} />
          <p className="mt-0.5 text-meta text-slate-500">{relativeTime(r.created_at)}</p>
        </div>
      ),
    },
    {
      key: 'subject',
      label: 'Supplier',
      render: (r) => (
        <div className="min-w-0">
          <p className="truncate font-medium text-ink">{r.subject?.name || 'Unknown'}</p>
          {r.subject?.publicId && <Code value={r.subject.publicId} />}
        </div>
      ),
    },
    {
      key: 'crop',
      label: 'Crop',
      width: 170,
      render: (r) => (
        <div className="min-w-0">
          <p className="truncate text-ink">{r.crop ? humanize(r.crop) : '—'}</p>
          <p className="text-meta text-slate-500">
            {formatNumber(r.quantity_kg)} kg
            {Number(r.collected_kg) > 0 && ` · ${formatNumber(r.collected_kg)} kg in`}
          </p>
        </div>
      ),
    },
    {
      key: 'total_amount',
      label: 'Value',
      width: 150,
      align: 'right',
      render: (r) => (
        <div>
          <p className="tabular text-ink">{formatNaira(r.total_amount)}</p>
          <p className="text-meta text-slate-500">{formatNaira(r.price_per_kg)}/kg</p>
        </div>
      ),
    },
    {
      key: 'outstanding',
      label: 'Owed',
      width: 150,
      align: 'right',
      render: (r) =>
        Number(r.atRisk) > 0 ? (
          // The advance that has not been covered by a delivery. Called out
          // in red because it is the exposure, not a routine balance.
          <div>
            <p className="tabular font-medium text-rust-700">{formatNaira(r.atRisk)}</p>
            <p className="text-meta text-rust-600">Advance, nothing in</p>
          </div>
        ) : (
          <p className="tabular text-ink">{formatNaira(r.outstanding)}</p>
        ),
    },
    {
      key: 'status',
      label: 'Stage',
      width: 150,
      render: (r) => <StatusPill status={r.status} label={humanize(r.status)} />,
    },
  ];

  const totalAtRisk = Number(exposure?.totalAtRisk) || 0;

  return (
    <>
      <PageHeader
        title="Purchase orders"
        description="What you have committed to buy, what has come in against it, and what has been paid."
        actions={<Button onClick={() => setCreating(true)}>Write an order</Button>}
      />

      {totalAtRisk > 0 && (
        <Card className="mb-5 border-amber-300 bg-amber-50">
          <p className="text-base font-medium text-ink">
            {formatNaira(totalAtRisk)} in advances is out against crop that has not arrived.
          </p>
          <p className="mt-1 text-base text-slate-700">
            Across {formatNumber(exposure.rows.length)}{' '}
            {exposure.rows.length === 1 ? 'order' : 'orders'}. Check it before writing another
            advance to the same supplier.
          </p>
        </Card>
      )}

      <div className="mb-4 flex flex-wrap items-center gap-2">
        <div className="flex flex-wrap gap-1">
          {TABS.map(([value, label]) => (
            <button
              key={value || 'all'}
              type="button"
              onClick={() => {
                setStatus(value);
                setPage(1);
              }}
              className={[
                'rounded-md px-3 py-1.5 text-base transition-colors',
                status === value
                  ? 'bg-forest-700 font-medium text-white'
                  : 'text-slate-600 hover:bg-slate-100',
              ].join(' ')}
            >
              {label}
            </button>
          ))}
        </div>
        <Input
          className="max-w-xs"
          placeholder="Order number"
          aria-label="Search by order number"
          value={search}
          onChange={(e) => {
            setSearch(e.target.value);
            setPage(1);
          }}
        />
      </div>

      {isError && (
        <p className="mb-4 rounded-md border border-rust-200 bg-rust-50 px-4 py-3 text-base text-rust-700">
          Could not load the orders{error?.message ? `: ${error.message}` : ''}.
        </p>
      )}

      <DataTable
        columns={columns}
        rows={data?.data}
        loading={isLoading}
        onRowClick={(r) => setOpenId(r.id)}
        caption="Purchase orders"
        empty={
          <EmptyState
            title="No purchase order yet"
            description="Write one to commit to a quantity and a price, then record what comes in against it."
            action={<Button onClick={() => setCreating(true)}>Write an order</Button>}
          />
        }
      />
      <Pagination
        page={data?.meta?.page || page}
        pageSize={data?.meta?.pageSize || PAGE_SIZE}
        total={data?.meta?.total || 0}
        onPageChange={setPage}
      />

      {openId && <LpoDialog lpoId={openId} onClose={() => setOpenId(null)} />}

      <Modal
        open={creating}
        onClose={() => setCreating(false)}
        title="Write a purchase order"
        size="lg"
      >
        <form onSubmit={submit} className="grid gap-4">
          <SubjectPicker value={form.subject} onChange={(v) => set('subject', v)} required />

          {chosenRiskTotal > 0 && (
            <div className="rounded-md border border-rust-300 bg-rust-50 px-3 py-2">
              <p className="text-base font-medium text-rust-800">
                This supplier is already holding {formatNaira(chosenRiskTotal)} in advances.
              </p>
              <ul className="mt-1 space-y-0.5">
                {chosenRisk.map((r) => (
                  <li key={r.id} className="text-meta text-rust-700">
                    {r.lpo_no} · {humanize(r.crop || 'crop')} · {formatNaira(r.atRisk)} out, nothing
                    delivered
                  </li>
                ))}
              </ul>
            </div>
          )}

          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Crop" required>
              <Input
                value={form.crop}
                onChange={(e) => set('crop', e.target.value)}
                placeholder="Maize"
                required
              />
            </Field>
            <Field label="Season" hint="Optional">
              <Input
                value={form.season}
                onChange={(e) => set('season', e.target.value)}
                placeholder="2026 wet"
              />
            </Field>
            <Field label="Quantity (kg)" required>
              <Input
                type="number"
                min="1"
                step="any"
                value={form.quantityKg}
                onChange={(e) => set('quantityKg', e.target.value)}
                required
              />
            </Field>
            <Field label="Price per kg" required>
              <Input
                type="number"
                min="0"
                step="any"
                value={form.pricePerKg}
                onChange={(e) => set('pricePerKg', e.target.value)}
                required
              />
            </Field>
            <Field label="Expected by" hint="Optional">
              <Input
                type="date"
                value={form.expectedDate}
                onChange={(e) => set('expectedDate', e.target.value)}
              />
            </Field>
          </div>

          <Field label="Notes" hint="Optional">
            <Textarea
              rows={2}
              value={form.notes}
              onChange={(e) => set('notes', e.target.value)}
              placeholder="Grade, moisture limit, collection point"
            />
          </Field>

          {orderValue !== null && (
            <p className="text-base text-slate-700">
              Order value <span className="font-medium text-ink">{formatNaira(orderValue)}</span>.
              The server works this out again from the quantity and price.
            </p>
          )}

          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setCreating(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={create.isPending}>
              Write order
            </Button>
          </div>
        </form>
      </Modal>
    </>
  );
}

/* ──────────────────────────────────────────── one order, in full */

function LpoDialog({ lpoId, onClose }) {
  const qc = useQueryClient();
  const [amount, setAmount] = useState('');
  const [method, setMethod] = useState('');
  const [reference, setReference] = useState('');
  const [reason, setReason] = useState('');

  const { data, isLoading } = useQuery({
    queryKey: ['partner-lpo', lpoId],
    queryFn: () => api.get(`/partner/lpos/${lpoId}`),
  });

  const refresh = () => {
    qc.invalidateQueries({ queryKey: ['partner-lpo', lpoId] });
    qc.invalidateQueries({ queryKey: ['partner-lpos'] });
    qc.invalidateQueries({ queryKey: ['partner-lpo-exposure'] });
  };

  const move = useMutation({
    mutationFn: (body) => api.patch(`/partner/lpos/${lpoId}/status`, body),
    onSuccess: (row) => {
      toast.success(`${row?.lpo_no || 'Order'} is now ${humanize(row?.status || '')}`);
      setReason('');
      refresh();
    },
    onError: (e) => toast.error(e?.message || 'Could not move the order'),
  });

  const pay = useMutation({
    mutationFn: (body) => api.post('/partner/lpo-payments', body),
    onSuccess: (out) => {
      toast.success(
        out?.payment?.kind === 'advance' ? 'Advance recorded' : 'Payment recorded'
      );
      setAmount('');
      setMethod('');
      setReference('');
      refresh();
    },
    onError: (e) => toast.error(e?.message || 'Could not record the payment'),
  });

  if (isLoading || !data) {
    return (
      <Modal open onClose={onClose} title="Purchase order" size="lg">
        <p className="py-10 text-center text-base text-slate-500">Loading…</p>
      </Modal>
    );
  }

  const next = data.allowedNext || [];
  const settled = next.length === 0;
  // Before anything is collected, a payment is an advance. The server
  // decides this too; saying so on the button stops it being a surprise.
  const isAdvance = Number(data.collected_kg) <= 0;

  return (
    <Modal open onClose={onClose} title={`Order ${data.lpo_no}`} size="lg">
      <div className="flex flex-wrap items-baseline justify-between gap-3">
        <div>
          <p className="text-lead font-semibold text-ink">{data.subject?.name || 'Unknown'}</p>
          {data.subject?.publicId && <Code value={data.subject.publicId} />}
        </div>
        <div className="flex items-center gap-2">
          {/* Chasing a harvest is the other half of this screen. The
              message goes to the field agent; no number changes hands. */}
          <ContactFarmer
            subject={data.subject}
            lpoId={lpoId}
            variant="secondary"
            label={data.subject?.kind === 'cooperative' ? 'Contact co-op' : 'Contact farmer'}
          />
          <StatusPill status={data.status} label={humanize(data.status)} />
        </div>
      </div>

      <dl className="mt-4 grid gap-3 border-t border-slate-200 pt-4 sm:grid-cols-4">
        <Figure label="Crop" value={data.crop ? humanize(data.crop) : '—'} sub={data.season} />
        <Figure
          label="Ordered"
          value={`${formatNumber(data.quantity_kg)} kg`}
          sub={`${formatNaira(data.price_per_kg)}/kg · ${formatNaira(data.total_amount)}`}
        />
        <Figure
          label="Collected"
          value={`${formatNumber(data.collected_kg)} kg`}
          sub={Number(data.collected_kg) > 0 ? formatNaira(data.collected_value) : 'Nothing yet'}
        />
        <Figure
          label="Outstanding"
          value={formatNaira(data.outstanding)}
          sub={
            Number(data.advance_paid) > 0
              ? `${formatNaira(data.advance_paid)} paid as advance`
              : `${formatNaira(data.amount_paid)} paid`
          }
          tone={Number(data.atRisk) > 0 ? 'alert' : undefined}
        />
      </dl>

      {Number(data.atRisk) > 0 && (
        <p className="mt-3 rounded-md border border-rust-200 bg-rust-50 px-3 py-2 text-base text-rust-700">
          {formatNaira(data.atRisk)} has been paid against this order and nothing has been
          delivered.
        </p>
      )}

      {data.expected_date && (
        <p className="mt-3 text-base text-slate-600">
          Expected by {formatDate(data.expected_date)}.
        </p>
      )}
      {data.notes && <p className="mt-2 text-base text-slate-700">{data.notes}</p>}

      {/* Actions */}
      {!settled && (
        <div className="mt-5 border-t border-slate-200 pt-4">
          <p className="text-base font-medium text-ink">What happens next</p>
          <div className="mt-2 flex flex-wrap gap-2">
            {next
              .filter((s) => s !== 'cancelled')
              .map((s) => (
                <Button
                  key={s}
                  variant={s === 'paid' ? 'primary' : 'secondary'}
                  disabled={move.isPending}
                  onClick={() => move.mutate({ status: s })}
                >
                  {ACTION_LABEL[s] || humanize(s)}
                </Button>
              ))}
          </div>
          {next.includes('collected') && Number(data.collected_kg) <= 0 && (
            <p className="mt-2 text-meta text-slate-600">
              Record the weighbridge intake against this order first — Intake, then pick{' '}
              {data.lpo_no}.
            </p>
          )}
          {next.includes('cancelled') && (
            <div className="mt-3 flex flex-wrap items-end gap-2">
              <Field label="Reason for cancelling" className="min-w-[16rem] flex-1">
                <Input
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  placeholder="Farmer withdrew"
                />
              </Field>
              <Button
                variant="danger"
                disabled={!reason.trim() || move.isPending}
                onClick={() => move.mutate({ status: 'cancelled', reason: reason.trim() })}
              >
                Cancel order
              </Button>
            </div>
          )}
        </div>
      )}

      {/* Collections */}
      <Section title="Collections" count={data.collections?.length || 0}>
        {(data.collections || []).length === 0 ? (
          <p className="py-4 text-base text-slate-500">
            Nothing has been weighed in against this order.
          </p>
        ) : (
          <table className="w-full text-base">
            <thead>
              <tr>
                <th className="t-head">Note</th>
                <th className="t-head">When</th>
                <th className="t-head text-right">Net</th>
                <th className="t-head text-right">Value</th>
              </tr>
            </thead>
            <tbody>
              {data.collections.map((c) => (
                <tr key={c.id} className="t-row">
                  <td className="t-cell">
                    <Code value={c.intake_no} />
                  </td>
                  <td className="t-cell text-slate-600">{formatDate(c.received_at)}</td>
                  <td className="t-cell text-right tabular">{formatNumber(c.net_weight_kg)} kg</td>
                  <td className="t-cell text-right tabular">{formatNaira(c.amount)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Section>

      {/* Payments */}
      <Section title="Payments" count={data.payments?.length || 0}>
        {(data.payments || []).length === 0 ? (
          <p className="py-4 text-base text-slate-500">Nothing has been paid against this order.</p>
        ) : (
          <table className="w-full text-base">
            <thead>
              <tr>
                <th className="t-head">Payment</th>
                <th className="t-head">When</th>
                <th className="t-head">Kind</th>
                <th className="t-head text-right">Amount</th>
              </tr>
            </thead>
            <tbody>
              {data.payments.map((p) => (
                <tr key={p.id} className="t-row">
                  <td className="t-cell">
                    <Code value={p.payment_no} />
                    {p.reference && (
                      <span className="ml-2 text-meta text-slate-500">{p.reference}</span>
                    )}
                  </td>
                  <td className="t-cell text-slate-600">{formatDate(p.paid_at)}</td>
                  <td className="t-cell">
                    <span className={p.kind === 'advance' ? 'text-rust-700' : 'text-slate-700'}>
                      {humanize(p.kind)}
                    </span>
                    {p.method && <span className="text-meta text-slate-500"> · {p.method}</span>}
                  </td>
                  <td className="t-cell text-right tabular">{formatNaira(p.amount)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}

        {!settled && (
          <form
            className="mt-3 flex flex-wrap items-end gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              pay.mutate({
                lpoId,
                amount: Number(amount),
                method: method.trim() || undefined,
                reference: reference.trim() || undefined,
              });
            }}
          >
            <Field label={isAdvance ? 'Advance amount' : 'Amount'} className="w-40">
              <Input
                type="number"
                min="1"
                step="any"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                required
              />
            </Field>
            <Field label="Method" className="w-40">
              <Select value={method} onChange={(e) => setMethod(e.target.value)}>
                <option value="">Not stated</option>
                <option value="cash">Cash</option>
                <option value="transfer">Bank transfer</option>
                <option value="wallet">Wallet</option>
              </Select>
            </Field>
            <Field label="Reference" className="min-w-[10rem] flex-1">
              <Input
                value={reference}
                onChange={(e) => setReference(e.target.value)}
                placeholder="Teller or transfer reference"
              />
            </Field>
            <Button type="submit" disabled={!amount || pay.isPending}>
              {isAdvance ? 'Record advance' : 'Record payment'}
            </Button>
          </form>
        )}
        {!settled && isAdvance && (
          <p className="mt-2 text-meta text-slate-600">
            Nothing has been collected yet, so this will be recorded as an advance.
          </p>
        )}
      </Section>
    </Modal>
  );
}

function Figure({ label, value, sub, tone }) {
  return (
    <div>
      <dt className="text-meta text-slate-600">{label}</dt>
      <dd
        className={[
          'mt-0.5 text-lead font-semibold tabular',
          tone === 'alert' ? 'text-rust-700' : 'text-ink',
        ].join(' ')}
      >
        {value}
      </dd>
      {sub && <dd className="text-meta text-slate-500">{sub}</dd>}
    </div>
  );
}

function Section({ title, count, children }) {
  return (
    <div className="mt-5 border-t border-slate-200 pt-4">
      <div className="flex items-baseline justify-between gap-3">
        <p className="text-base font-medium text-ink">{title}</p>
        {count > 0 && <span className="text-meta text-slate-500">{formatNumber(count)}</span>}
      </div>
      <div className="mt-2">{children}</div>
    </div>
  );
}
