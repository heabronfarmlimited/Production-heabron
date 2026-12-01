import { useMemo, useState } from 'react';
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
import { asRows, formatDate, formatNaira, relativeTime } from '@/lib/utils';
import { statusTabs, statusValues } from '@/lib/statuses';

/**
 * Input orders placed for the cooperatives and farmers disclosed to this
 * supplier.
 *
 * THE TOTAL IS NOT A FIELD
 *
 * It is computed by the server from quantity x unit price, line by line.
 * The figure shown while the form is open is the same arithmetic done
 * locally so the person can see it as they type — but it is never sent, so
 * a browser that got it wrong cannot write a total that disagrees with the
 * lines it is made of.
 *
 * THE STATUS TRACK IS ONE-WAY
 *
 * draft → placed → confirmed → dispatched → delivered, with cancellation up
 * until delivery. Only the legal next moves are offered, because the dates
 * stamped on the way through are derived from them: a delivery date on an
 * order that was never dispatched is a record nobody can explain.
 */

const PAGE_SIZE = 25;

const STATUS_FILTERS = statusTabs('supplier_order_status', [
  ['', 'All'],
  ['draft', 'Draft'],
  ['placed', 'Placed'],
  ['confirmed', 'Confirmed'],
  ['dispatched', 'Dispatched'],
  ['failed_delivery', 'Failed delivery'],
  ['delivered', 'Delivered'],
  ['cancelled', 'Cancelled'],
]).map(([value, label]) => ({ value, label }));

/**
 * Mirrors the server's own flow table.
 *
 * `failed_delivery` is not an end state — the van goes again — so it offers
 * a retry back to dispatched as well as the outcomes.
 */
const NEXT_MOVES = {
  draft: [['placed', 'Place']],
  placed: [['confirmed', 'Confirm']],
  confirmed: [['dispatched', 'Dispatch']],
  dispatched: [['delivered', 'Mark delivered'], ['failed_delivery', 'Delivery failed']],
  failed_delivery: [['dispatched', 'Try again'], ['delivered', 'Mark delivered']],
  delivered: [],
  cancelled: [],
};

/** Through the guard, so a typo cannot send an unknown value to the API. */
const [FAILED_DELIVERY] = statusValues('supplier_order_status', ['failed_delivery']);
const [UNPAID, PAID] = statusValues('supplier_payment_status', ['unpaid', 'paid']);

const FAILURE_REASONS = statusValues('supplier_delivery_failure_reason', [
  'farmer_not_available',
  'bad_road',
  'rejected',
  'phone_off',
]).map((value, i) => ({
  value,
  label: ['Farmer not available', 'Bad road', 'Rejected by farmer', 'Phone off'][i],
}));

const BLANK_LINE = { productId: '', quantity: '', unitPrice: '' };

export default function PartnerOrdersPage() {
  const qc = useQueryClient();
  const [page, setPage] = useState(1);
  const [status, setStatus] = useState('');
  /** The order whose delivery failed, while the reason is being chosen. */
  const [failing, setFailing] = useState(null);
  const [open, setOpen] = useState(false);
  const [subject, setSubject] = useState(null);
  const [expectedDate, setExpectedDate] = useState('');
  const [notes, setNotes] = useState('');
  const [lines, setLines] = useState([{ ...BLANK_LINE }]);

  const { data, isLoading, isError, error } = useQuery({
    queryKey: ['partner-orders', status, page],
    queryFn: () =>
      api.list('/partner/orders', {
        params: { status: status || undefined, page, pageSize: PAGE_SIZE },
      }),
  });

  const { data: catalogue } = useQuery({
    queryKey: ['partner-catalogue-active'],
    queryFn: () => api.list('/partner/catalogue', { params: { pageSize: 200 } }),
    enabled: open,
  });

  const products = catalogue?.data || [];

  const create = useMutation({
    mutationFn: (body) => api.post('/partner/orders', body),
    onSuccess: (order) => {
      qc.invalidateQueries({ queryKey: ['partner-orders'] });
      setOpen(false);
      setSubject(null);
      setLines([{ ...BLANK_LINE }]);
      setNotes('');
      setExpectedDate('');
      toast.success(`Order ${order?.order_no || ''} created`.trim());
    },
    onError: (e) => toast.error(e?.message || 'Could not create the order'),
  });

  const move = useMutation({
    mutationFn: ({ id, next, failureReason, failureNote }) =>
      api.patch(`/partner/orders/${id}/status`, {
        status: next,
        // Only sent for a failed delivery — the server refuses it otherwise,
        // because a reason attached to a successful delivery is noise that
        // would show up in the count of why deliveries fail.
        ...(next === FAILED_DELIVERY ? { failureReason, failureNote: failureNote || undefined } : {}),
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['partner-orders'] });
      setFailing(null);
      toast.success('Order updated');
    },
    onError: (e) => toast.error(e?.message || 'Could not update the order'),
  });

  /*
    Payment is its own call, not a step in the flow: an order can be paid
    before it is dispatched, on the doorstep, or weeks after delivery.
  */
  const pay = useMutation({
    mutationFn: ({ id, next }) => api.patch(`/partner/orders/${id}/payment`, { paymentStatus: next }),
    onSuccess: (_d, v) => {
      qc.invalidateQueries({ queryKey: ['partner-orders'] });
      toast.success(v.next === PAID ? 'Marked paid' : 'Marked unpaid');
    },
    onError: (e) => toast.error(e?.message || 'Could not record the payment'),
  });

  const rows = data?.data || [];
  const meta = data?.meta;

  const validLines = lines.filter(
    (l) => l.productId && Number(l.quantity) > 0 && l.unitPrice !== '',
  );

  // Shown as you type. Not submitted — the server recomputes it.
  const runningTotal = useMemo(
    () => validLines.reduce((s, l) => s + Number(l.quantity) * Number(l.unitPrice), 0),
    [validLines],
  );

  const setLine = (i, patch) =>
    setLines((ls) => ls.map((l, idx) => (idx === i ? { ...l, ...patch } : l)));

  /** Choosing a product pre-fills its latest price, which is usually right. */
  const chooseProduct = (i, productId) => {
    const p = products.find((x) => x.id === productId);
    const latest = asRows(p?.supplier_prices).slice().sort(
      (a, b) => new Date(b.created_at || 0) - new Date(a.created_at || 0),
    )[0];
    setLine(i, { productId, unitPrice: latest ? String(latest.unit_price) : '' });
  };

  return (
    <>
      <PageHeader
        title="Orders"
        description="Input orders for the cooperatives and farmers disclosed to you."
        actions={<Button onClick={() => setOpen(true)}>New order</Button>}
      />

      <div className="mb-4 flex flex-wrap gap-2">
        {STATUS_FILTERS.map((s) => (
          <button
            key={s.value}
            type="button"
            aria-pressed={status === s.value}
            onClick={() => { setStatus(s.value); setPage(1); }}
            className={`rounded-lg px-3 py-1.5 text-sm ${
              status === s.value ? 'bg-forest-500 text-white' : 'bg-white text-smoke hover:bg-bone'
            }`}
          >
            {s.label}
          </button>
        ))}
      </div>

      {isError && (
        <Card padded className="mb-4 border-red-200 bg-red-50/60">
          <p className="text-sm text-red-700">
            Could not load your orders{error?.message ? `: ${error.message}` : ''}.
          </p>
        </Card>
      )}

      <DataTable
        loading={isLoading}
        empty={
          <EmptyState
            title={status ? `No ${status} orders` : 'No orders yet'}
            description="Create an order against a cooperative or farmer Heabron has disclosed to you."
          />
        }
        columns={[
          {
            key: 'order_no',
            label: 'Order',
            render: (r) => (
              <div className="min-w-0">
                <Code value={r.order_no} className="text-xs" />
                <p className="truncate text-xs text-smoke">
                  {(r.supplier_order_items || []).length} line
                  {(r.supplier_order_items || []).length === 1 ? '' : 's'}
                </p>
              </div>
            ),
          },
          {
            key: 'subject',
            label: 'For',
            render: (r) => (
              <div className="min-w-0">
                <p className="truncate font-medium text-ink">{r.subject?.name || '—'}</p>
                {r.subject?.publicId ? <Code value={r.subject.publicId} className="text-xs" /> : null}
              </div>
            ),
          },
          {
            key: 'total_amount',
            label: 'Total',
            align: 'right',
            render: (r) => <span className="font-semibold tabular">{formatNaira(r.total_amount)}</span>,
          },
          {
            key: 'status',
            label: 'Status',
            render: (r) => (
              <div className="min-w-0">
                <StatusPill status={r.status} />
                {/* Why it failed, and how many times the van has been out.
                    A second failed attempt is a different conversation. */}
                {r.status === FAILED_DELIVERY && r.failure_reason ? (
                  <p className="mt-1 text-meta text-rust-600">
                    {FAILURE_REASONS.find((x) => x.value === r.failure_reason)?.label || r.failure_reason}
                    {r.delivery_attempts > 1 ? ` · attempt ${r.delivery_attempts}` : ''}
                  </p>
                ) : null}
              </div>
            ),
          },
          {
            key: 'payment_status',
            label: 'Payment',
            render: (r) =>
              r.status === 'draft' ? (
                <span className="text-meta text-slate-400">—</span>
              ) : (
                <button
                  type="button"
                  disabled={pay.isPending && pay.variables?.id === r.id}
                  onClick={() => pay.mutate({ id: r.id, next: r.payment_status === PAID ? UNPAID : PAID })}
                  className={`rounded-full border px-2.5 py-1 text-meta font-medium transition-colors ${
                    r.payment_status === PAID
                      ? 'border-forest-200 bg-forest-50 text-forest-700 hover:border-forest-300'
                      : 'border-amber-200 bg-amber-50 text-amber-800 hover:border-amber-300'
                  }`}
                  title={r.payment_status === PAID ? 'Mark unpaid' : 'Mark paid'}
                >
                  {r.payment_status === PAID ? 'Paid' : 'Unpaid'}
                </button>
              ),
          },
          {
            key: 'expected_date',
            label: 'Expected',
            // `formatDate`, not toLocaleDateString: every other date in both
            // portals reads "18 Nov 2026", and 12/10/2026 is two different days
            // depending on where you are reading it.
            render: (r) => formatDate(r.expected_date),
          },
          { key: 'created_at', label: 'Created', render: (r) => relativeTime(r.created_at) || '—' },
          {
            key: 'act',
            label: '',
            render: (r) => {
              const moves = NEXT_MOVES[r.status] || [];
              return (
                <div className="flex justify-end gap-1">
                  {moves.map(([next, label]) => (
                    <Button
                      key={next}
                      variant="ghost"
                      loading={move.isPending && move.variables?.id === r.id}
                      // A failed delivery cannot be recorded without a
                      // reason, so it asks rather than firing a request the
                      // server will refuse.
                      onClick={() =>
                        next === FAILED_DELIVERY
                          ? setFailing({ id: r.id, orderNo: r.order_no, reason: '', note: '' })
                          : move.mutate({ id: r.id, next })
                      }
                    >
                      {label}
                    </Button>
                  ))}
                  {/* A failed delivery is where somebody reaches for the
                      phone. There is no number to reach for — the message
                      goes to the field agent, who delivers it. */}
                  {r.status === FAILED_DELIVERY && r.subject?.id ? (
                    <ContactFarmer
                      subject={r.subject}
                      orderId={r.id}
                      variant="ghost"
                      label={r.subject.kind === 'farmer' ? 'Contact farmer' : 'Contact co-op'}
                    />
                  ) : null}
                  {r.status !== 'delivered' && r.status !== 'cancelled' ? (
                    <Button variant="ghost" onClick={() => move.mutate({ id: r.id, next: 'cancelled' })}>
                      Cancel
                    </Button>
                  ) : null}
                </div>
              );
            },
          },
        ]}
        rows={rows}
      />
      <Pagination
        page={meta?.page || page}
        pageSize={meta?.pageSize || PAGE_SIZE}
        total={meta?.total || 0}
        onPageChange={setPage}
      />

      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title="New order"
        size="lg"
        footer={
          <div className="flex items-center justify-between gap-3">
            <p className="text-sm text-smoke">
              Total <span className="font-semibold tabular text-ink">{formatNaira(runningTotal)}</span>
            </p>
            <div className="flex gap-2">
              <Button variant="ghost" onClick={() => setOpen(false)}>Cancel</Button>
              <Button
                loading={create.isPending}
                disabled={!subject?.id || validLines.length === 0}
                onClick={() =>
                  create.mutate({
                    ...subjectToBody(subject),
                    status: 'draft',
                    expectedDate: expectedDate || undefined,
                    notes: notes || undefined,
                    items: validLines.map((l) => ({
                      productId: l.productId,
                      quantity: Number(l.quantity),
                      unitPrice: Number(l.unitPrice),
                    })),
                  })
                }
              >
                Create order
              </Button>
            </div>
          </div>
        }
      >
        <div className="space-y-4">
          <SubjectPicker required value={subject} onChange={setSubject} disabled={create.isPending} />

          <div>
            <p className="mb-2 text-sm font-medium text-ink">Lines</p>
            {products.length === 0 ? (
              <p className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
                Your catalogue is empty. Add what you supply under Catalogue first.
              </p>
            ) : (
              <div className="space-y-2">
                {lines.map((line, i) => {
                  const p = products.find((x) => x.id === line.productId);
                  return (
                    <div key={i} className="grid items-end gap-2 sm:grid-cols-[2fr_1fr_1fr_auto]">
                      <Field label={i === 0 ? 'Product' : undefined}>
                        <Select
                          value={line.productId}
                          onChange={(e) => chooseProduct(i, e.target.value)}
                        >
                          <option value="">Choose…</option>
                          {products.map((x) => (
                            <option key={x.id} value={x.id}>
                              {x.name}{x.sku ? ` (${x.sku})` : ''}
                            </option>
                          ))}
                        </Select>
                      </Field>
                      <Field label={i === 0 ? `Quantity` : undefined} hint={p?.unit}>
                        <Input
                          type="number"
                          min="0"
                          step="0.01"
                          value={line.quantity}
                          onChange={(e) => setLine(i, { quantity: e.target.value })}
                        />
                      </Field>
                      <Field label={i === 0 ? 'Unit price (₦)' : undefined}>
                        <Input
                          type="number"
                          min="0"
                          step="0.01"
                          value={line.unitPrice}
                          onChange={(e) => setLine(i, { unitPrice: e.target.value })}
                        />
                      </Field>
                      <Button
                        variant="ghost"
                        disabled={lines.length === 1}
                        onClick={() => setLines((ls) => ls.filter((_, idx) => idx !== i))}
                      >
                        Remove
                      </Button>
                    </div>
                  );
                })}
                <Button variant="ghost" onClick={() => setLines((ls) => [...ls, { ...BLANK_LINE }])}>
                  Add another line
                </Button>
              </div>
            )}
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Expected delivery">
              <Input type="date" value={expectedDate} onChange={(e) => setExpectedDate(e.target.value)} />
            </Field>
          </div>
          <Field label="Notes">
            <Textarea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} />
          </Field>
        </div>
      </Modal>

      {/*
        WHY A FAILED DELIVERY ASKS BEFORE IT RECORDS.

        The reason is the whole point of the status: it exists so failures
        can be counted by cause, and "bad road" eleven times in one LGA is
        an operational decision that cannot be read out of a notes field.
        The server and the database both refuse a failure without one, so
        asking here is what turns a constraint violation into a question.
      */}
      <Modal
        open={Boolean(failing)}
        onClose={() => setFailing(null)}
        title={`Delivery failed${failing?.orderNo ? ` — ${failing.orderNo}` : ''}`}
        footer={
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setFailing(null)}>Cancel</Button>
            <Button
              loading={move.isPending}
              disabled={!failing?.reason}
              onClick={() =>
                move.mutate({
                  id: failing.id,
                  next: FAILED_DELIVERY,
                  failureReason: failing.reason,
                  failureNote: failing.note,
                })
              }
            >
              Record failed delivery
            </Button>
          </div>
        }
      >
        <div className="space-y-4">
          <p className="text-sm text-slate-600">
            The order stays open. You can send the van again, or mark it delivered if the
            goods reach the farmer another way.
          </p>
          <Field label="What happened?" required>
            <Select
              value={failing?.reason || ''}
              onChange={(e) => setFailing((x) => ({ ...x, reason: e.target.value }))}
            >
              <option value="">Choose a reason</option>
              {FAILURE_REASONS.map((r) => (
                <option key={r.value} value={r.value}>{r.label}</option>
              ))}
            </Select>
          </Field>
          <Field label="Anything else" hint="Optional — for whoever picks this up next.">
            <Textarea
              rows={2}
              value={failing?.note || ''}
              onChange={(e) => setFailing((x) => ({ ...x, note: e.target.value }))}
            />
          </Field>
        </div>
      </Modal>
    </>
  );
}
