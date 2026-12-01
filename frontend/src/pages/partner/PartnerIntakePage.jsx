import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import toast from 'react-hot-toast';

import api from '@/lib/api';
import { PageHeader } from '@/components/ui/PageHeader';
import { DataTable, Pagination } from '@/components/ui/DataTable';
import { Card, Code, EmptyState } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { Modal } from '@/components/ui/Modal';
import { Field, Input, Select, Textarea } from '@/components/ui/Input';
import { SubjectPicker, subjectToBody } from '@/components/partner/SubjectPicker';
import { formatNaira, formatNumber, relativeTime } from '@/lib/utils';
import { statusValues } from '@/lib/statuses';

/**
 * Intake — produce arriving at the weighbridge.
 *
 * THE DEDUCTION IS THE WHOLE POINT OF THIS SCREEN
 *
 * A farmer is paid on the net weight, and the gap between what they brought
 * and what they are paid for is the most argued-about number in this trade.
 * So the form asks for the gross and the deduction separately, shows the
 * net and the amount as they are typed, and the server recomputes both from
 * the same three figures. An intake note whose arithmetic cannot be
 * re-derived is not evidence of anything.
 *
 * The preview here is for the person at the scale, not for the record — the
 * stored values come back from the server.
 */

const PAGE_SIZE = 25;

/**
 * Only an open batch can take new intake.
 *
 * Through the guard rather than written as a literal: a typo here would
 * send an unknown status to the database and the batch picker would come
 * back empty with no explanation.
 */
const [BATCH_OPEN] = statusValues('processor_batch_status', ['open']);

const EMPTY = {
  subject: null,
  lpoId: '',
  batchId: '',
  crop: '',
  grossWeightKg: '',
  moisturePct: '',
  deductionKg: '',
  grade: '',
  pricePerKg: '',
  notes: '',
};

export default function PartnerIntakePage() {
  const qc = useQueryClient();
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState(EMPTY);

  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }));

  const { data, isLoading, isError, error } = useQuery({
    queryKey: ['partner-intake', search, page],
    queryFn: () =>
      api.list('/partner/intake', {
        params: { search: search || undefined, page, pageSize: PAGE_SIZE },
      }),
  });

  // Step 2 of the LPO flow: the orders this delivery could be against.
  // Scoped to the chosen supplier, because an order written to one farmer
  // cannot absorb another's crop — the server refuses it, and offering it
  // here would only produce a confusing error at the scale.
  const { data: lpos } = useQuery({
    queryKey: ['partner-lpos-open', form.subject?.kind, form.subject?.id],
    queryFn: () =>
      api.list('/partner/lpos', {
        params: {
          openOnly: true,
          farmerId: form.subject?.kind === 'farmer' ? form.subject.id : undefined,
          pageSize: 100,
        },
      }),
    enabled: open && Boolean(form.subject?.id),
  });

  // Only open batches can take new intake, so only those are offered.
  const { data: batches } = useQuery({
    queryKey: ['partner-batches-open'],
    queryFn: () => api.list('/partner/batches', { params: { status: BATCH_OPEN, pageSize: 100 } }),
    enabled: open,
  });

  const create = useMutation({
    mutationFn: (body) => api.post('/partner/intake', body),
    onSuccess: (row) => {
      qc.invalidateQueries({ queryKey: ['partner-intake'] });
      qc.invalidateQueries({ queryKey: ['partner-batches'] });
      // The order's collected weight and outstanding balance have moved.
      qc.invalidateQueries({ queryKey: ['partner-lpos'] });
      qc.invalidateQueries({ queryKey: ['partner-lpo'] });
      qc.invalidateQueries({ queryKey: ['partner-lpo-exposure'] });
      setOpen(false);
      setForm(EMPTY);
      toast.success(
        `${row?.intake_no || 'Intake'} recorded — ${formatNumber(row?.net_weight_kg)} kg net`,
      );
    },
    onError: (e) => toast.error(e?.message || 'Could not record the intake'),
  });

  const rows = data?.data || [];
  const meta = data?.meta;
  const openBatches = batches?.data || [];
  // A cooperative's orders are filtered here rather than in the query: the
  // list endpoint takes farmerId but not cooperativeId, and sending an
  // unknown parameter would be dropped and quietly return everything.
  const openLpos = (lpos?.data || []).filter((l) =>
    form.subject?.kind === 'cooperative'
      ? l.cooperative_id === form.subject.id
      : l.farmer_id === form.subject?.id,
  );

  const gross = Number(form.grossWeightKg) || 0;
  const deduction = Number(form.deductionKg) || 0;
  const net = Math.max(0, Math.round((gross - deduction) * 100) / 100);
  const amount = Math.round(net * (Number(form.pricePerKg) || 0) * 100) / 100;

  // Caught before the request so the person at the scale is told by the
  // form rather than by a toast after a round trip.
  const deductionTooBig = deduction > gross && form.deductionKg !== '';

  const canSubmit = useMemo(
    () => Boolean(form.subject?.id) && gross > 0 && !deductionTooBig,
    [form.subject, gross, deductionTooBig],
  );

  return (
    <>
      <PageHeader
        title="Intake"
        description="Produce received at your facility, weighed against who supplied it."
        actions={<Button onClick={() => setOpen(true)}>Record intake</Button>}
      />

      <div className="mb-4 flex flex-wrap items-center gap-2">
        <Input
          className="max-w-56"
          placeholder="Intake number"
          value={search}
          onChange={(e) => { setSearch(e.target.value); setPage(1); }}
        />
      </div>

      {isError && (
        <Card padded className="mb-4 border-red-200 bg-red-50/60">
          <p className="text-sm text-red-700">
            Could not load your intake{error?.message ? `: ${error.message}` : ''}.
          </p>
        </Card>
      )}

      <DataTable
        loading={isLoading}
        empty={
          <EmptyState
            title="Nothing received yet"
            description="Record produce as it arrives, against the cooperative or farmer that supplied it."
          />
        }
        columns={[
          {
            key: 'intake_no',
            label: 'Intake',
            render: (r) => (
              <div className="min-w-0">
                <Code value={r.intake_no} className="text-xs" />
                <p className="truncate text-xs text-smoke">
                  {r.crop || '—'}
                  {r.grade ? ` · grade ${r.grade}` : ''}
                </p>
              </div>
            ),
          },
          {
            key: 'subject',
            label: 'From',
            render: (r) => (
              <div className="min-w-0">
                <p className="truncate font-medium text-ink">{r.subject?.name || '—'}</p>
                {r.subject?.publicId ? <Code value={r.subject.publicId} className="text-xs" /> : null}
              </div>
            ),
          },
          {
            key: 'weights',
            label: 'Weight',
            align: 'right',
            render: (r) => (
              <div>
                <p className="font-semibold tabular">{formatNumber(r.net_weight_kg)} kg net</p>
                <p className="text-xs text-smoke tabular">
                  {formatNumber(r.gross_weight_kg)} gross
                  {Number(r.deduction_kg) > 0 ? ` − ${formatNumber(r.deduction_kg)}` : ''}
                  {r.moisture_pct != null ? ` · ${r.moisture_pct}% moisture` : ''}
                </p>
              </div>
            ),
          },
          {
            key: 'amount',
            label: 'Amount',
            align: 'right',
            render: (r) => (Number(r.price_per_kg) ? formatNaira(r.amount) : '—'),
          },
          {
            key: 'lpo',
            label: 'Order',
            render: (r) =>
              r.processor_lpos?.lpo_no ? (
                <Code value={r.processor_lpos.lpo_no} className="text-xs" />
              ) : (
                <span className="text-slate-400">Walk-in</span>
              ),
          },
          {
            key: 'batch',
            label: 'Batch',
            render: (r) =>
              r.processor_batches?.batch_no ? (
                <Code value={r.processor_batches.batch_no} className="text-xs" />
              ) : (
                <span className="text-slate-400">Unassigned</span>
              ),
          },
          { key: 'received_at', label: 'Received', render: (r) => relativeTime(r.received_at) || '—' },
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
        title="Record intake"
        size="lg"
        footer={
          <div className="flex items-center justify-between gap-3">
            <p className="text-sm text-smoke">
              Net <span className="font-semibold tabular text-ink">{formatNumber(net)} kg</span>
              {Number(form.pricePerKg) > 0 && (
                <>
                  {' · '}
                  <span className="font-semibold tabular text-ink">{formatNaira(amount)}</span>
                </>
              )}
            </p>
            <div className="flex gap-2">
              <Button variant="ghost" onClick={() => setOpen(false)}>Cancel</Button>
              <Button
                loading={create.isPending}
                disabled={!canSubmit}
                onClick={() =>
                  create.mutate({
                    ...subjectToBody(form.subject),
                    lpoId: form.lpoId || undefined,
                    batchId: form.batchId || undefined,
                    crop: form.crop || undefined,
                    grossWeightKg: Number(form.grossWeightKg),
                    moisturePct: form.moisturePct === '' ? undefined : Number(form.moisturePct),
                    deductionKg: form.deductionKg === '' ? undefined : Number(form.deductionKg),
                    grade: form.grade || undefined,
                    pricePerKg: form.pricePerKg === '' ? undefined : Number(form.pricePerKg),
                    notes: form.notes || undefined,
                  })
                }
              >
                Record intake
              </Button>
            </div>
          </div>
        }
      >
        <div className="space-y-4">
          <SubjectPicker
            required
            value={form.subject}
            onChange={(s) => setForm((f) => ({ ...f, subject: s, lpoId: '' }))}
            disabled={create.isPending}
          />

          <Field
            label="Against purchase order"
            hint={
              form.subject?.id
                ? 'Links this delivery to what was ordered, so the order shows what is still owed.'
                : 'Choose the supplier first.'
            }
          >
            <Select
              value={form.lpoId}
              onChange={(e) => {
                const chosen = openLpos.find((l) => l.id === e.target.value);
                setForm((f) => ({
                  ...f,
                  lpoId: e.target.value,
                  // The order already says which crop and what price was
                  // agreed. Re-typing them at the scale is how the two
                  // records end up disagreeing.
                  crop: chosen?.crop || f.crop,
                  pricePerKg: chosen ? String(chosen.price_per_kg) : f.pricePerKg,
                }));
              }}
              disabled={!form.subject?.id}
            >
              <option value="">No order — walk-in delivery</option>
              {openLpos.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.lpo_no} · {l.crop} · {formatNumber(l.quantity_kg)} kg at{' '}
                  {formatNaira(l.price_per_kg)}/kg
                </option>
              ))}
            </Select>
          </Field>

          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Crop">
              <Input value={form.crop} onChange={(e) => set('crop', e.target.value)} placeholder="Maize" />
            </Field>
            <Field label="Batch" hint="Only open batches can take new intake.">
              <Select value={form.batchId} onChange={(e) => set('batchId', e.target.value)}>
                <option value="">Leave unassigned</option>
                {openBatches.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.batch_no}{b.crop ? ` · ${b.crop}` : ''}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Gross weight (kg)" required>
              <Input
                type="number"
                min="0"
                step="0.01"
                value={form.grossWeightKg}
                onChange={(e) => set('grossWeightKg', e.target.value)}
              />
            </Field>
            <Field label="Moisture (%)">
              <Input
                type="number"
                min="0"
                max="100"
                step="0.1"
                value={form.moisturePct}
                onChange={(e) => set('moisturePct', e.target.value)}
              />
            </Field>
            <Field
              label="Deduction (kg)"
              error={deductionTooBig ? 'The deduction cannot be more than the gross weight.' : undefined}
              hint="What is taken off for moisture, foreign matter or damage."
            >
              <Input
                type="number"
                min="0"
                step="0.01"
                value={form.deductionKg}
                onChange={(e) => set('deductionKg', e.target.value)}
              />
            </Field>
            <Field label="Grade">
              <Input value={form.grade} onChange={(e) => set('grade', e.target.value)} placeholder="A" />
            </Field>
            <Field label="Price per kg (₦)">
              <Input
                type="number"
                min="0"
                step="0.01"
                value={form.pricePerKg}
                onChange={(e) => set('pricePerKg', e.target.value)}
              />
            </Field>
          </div>

          <Field label="Notes">
            <Textarea rows={2} value={form.notes} onChange={(e) => set('notes', e.target.value)} />
          </Field>
        </div>
      </Modal>
    </>
  );
}
