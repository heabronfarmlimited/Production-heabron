import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useNavigate, useParams } from 'react-router-dom';
import { useMutation, useQueryClient } from '@tanstack/react-query';

import api from '@/lib/api';
import { PageHeader } from '@/components/ui/PageHeader';
import { DataTable, Pagination } from '@/components/ui/DataTable';
import { Card, Code, EmptyState, StatusPill } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { asRows, formatDate, formatDateTime, formatNaira, formatNumber, humanize } from '@/lib/utils';

/**
 * Query history and billing, on one page.
 *
 * They are the same ledger read two ways — every charge comes from a
 * query and every completed query has a record count — so a researcher
 * reconciling what they spent against what they got should not be
 * holding two screens side by side.
 */
export default function ResearcherBillingPage() {
  const navigate = useNavigate();
  const [page, setPage] = useState(1);

  const { data: invoices, isLoading } = useQuery({
    queryKey: ['researcher-invoices', page],
    queryFn: () => api.list('/researcher/invoices', { params: { page, pageSize: 25 } }),
  });
  const { data: queries } = useQuery({
    queryKey: ['researcher-queries', 'all'],
    queryFn: () => api.list('/researcher/queries', { params: { pageSize: 100 } }),
  });

  const rows = asRows(invoices?.data);
  const queryRows = asRows(queries?.data);

  const settled = rows.filter((i) => ['paid', 'institutional'].includes(i.status));
  const spent = settled.reduce((s, i) => s + (Number(i.amount_ngn) || 0), 0);
  const outstanding = rows
    .filter((i) => i.status === 'awaiting_payment')
    .reduce((s, i) => s + (Number(i.amount_ngn) || 0), 0);
  const recordsBought = settled.reduce((s, i) => s + (Number(i.record_count) || 0), 0);

  const columns = [
    {
      key: 'invoice_no',
      label: 'Invoice',
      width: 170,
      render: (r) => (
        <div>
          <Code value={r.invoice_no} />
          <p className="mt-0.5 text-meta text-slate-500">{formatDate(r.created_at)}</p>
        </div>
      ),
    },
    {
      key: 'query',
      label: 'Query',
      render: (r) => r.research_queries?.query_no || <span className="text-slate-400">—</span>,
    },
    {
      key: 'record_count',
      label: 'Records',
      width: 110,
      align: 'right',
      render: (r) => formatNumber(r.record_count),
    },
    {
      key: 'rate_ngn',
      label: 'Rate',
      width: 120,
      align: 'right',
      render: (r) => formatNaira(r.rate_ngn),
    },
    {
      key: 'amount_ngn',
      label: 'Amount',
      width: 140,
      align: 'right',
      render: (r) => <span className="font-medium">{formatNaira(r.amount_ngn)}</span>,
    },
    {
      key: 'status',
      label: 'Status',
      width: 170,
      render: (r) => (
        <div>
          <StatusPill status={r.status} label={humanize(r.status)} />
          {r.verified_at && (
            <p className="mt-0.5 text-meta text-slate-500">
              Verified {formatDate(r.verified_at)}
            </p>
          )}
        </div>
      ),
    },
  ];

  return (
    <>
      <PageHeader
        title="Billing and history"
        description="You are charged once per unique farmer record, per dataset. Browsing, previewing and requesting access are free."
      />

      <section className="mb-6 grid gap-2 sm:grid-cols-3">
        <Card><p className="text-meta text-slate-600">Spent</p><p className="mt-1 font-display text-figure font-bold tabular-nums text-ink">{formatNaira(spent)}</p></Card>
        <Card><p className="text-meta text-slate-600">Records bought</p><p className="mt-1 font-display text-figure font-bold tabular-nums text-ink">{formatNumber(recordsBought)}</p></Card>
        <Card className={outstanding > 0 ? 'border-amber-300 bg-amber-50' : undefined}>
          <p className="text-meta text-slate-600">Awaiting payment</p>
          <p className="mt-1 font-display text-figure font-bold tabular-nums text-ink">{formatNaira(outstanding)}</p>
        </Card>
      </section>

      <DataTable
        columns={columns}
        rows={invoices?.data}
        loading={isLoading}
        caption="Invoices"
        empty={
          <EmptyState
            title="Nothing billed yet"
            description="Invoices appear when you pay to run a query."
            action={<Button onClick={() => navigate('/researcher/query')}>Build a query</Button>}
          />
        }
      />
      <Pagination
        page={invoices?.meta?.page || page}
        pageSize={invoices?.meta?.pageSize || 25}
        total={invoices?.meta?.total || 0}
        onPageChange={setPage}
      />

      {queryRows.length > 0 && (
        <Card className="mt-6">
          <h2 className="text-lead font-semibold text-ink">Query history</h2>
          <div className="mt-3 -mx-1 overflow-x-auto">
            <table className="w-full text-base">
              <thead>
                <tr>
                  <th className="t-head">Query</th>
                  <th className="t-head">Dataset</th>
                  <th className="t-head">Project</th>
                  <th className="t-head text-right">Matched</th>
                  <th className="t-head text-right">Billed</th>
                  <th className="t-head">Status</th>
                </tr>
              </thead>
              <tbody>
                {queryRows.map((q) => (
                  <tr key={q.id} className="t-row">
                    <td className="t-cell">
                      <Code value={q.query_no} />
                      <span className="block text-meta text-slate-500">{formatDate(q.created_at)}</span>
                    </td>
                    <td className="t-cell truncate">{q.research_datasets?.name || '—'}</td>
                    <td className="t-cell truncate text-slate-600">{q.research_projects?.title || '—'}</td>
                    <td className="t-cell text-right tabular">{formatNumber(q.matched_records ?? 0)}</td>
                    <td className="t-cell text-right tabular">{formatNumber(q.billable_records ?? 0)}</td>
                    <td className="t-cell"><StatusPill status={q.status} label={humanize(q.status)} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}
    </>
  );
}

/**
 * Where Paystack sends the researcher back to.
 *
 * The browser arriving here proves nothing, so the page immediately asks
 * the server to verify the transaction with Paystack and reports what
 * the server says — not what the URL implies.
 */
export function ResearcherPaymentReturnPage() {
  const { invoiceId } = useParams();
  const navigate = useNavigate();
  const qc = useQueryClient();

  const verify = useMutation({
    mutationFn: () => api.post(`/researcher/invoices/${invoiceId}/verify`),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['researcher-invoices'] });
      qc.invalidateQueries({ queryKey: ['researcher-queries'] });
    },
  });

  const { data, isLoading } = useQuery({
    queryKey: ['researcher-payment-return', invoiceId],
    queryFn: async () => {
      // Verified on arrival rather than on a button: the researcher has
      // already done their part and should not have to ask twice.
      const out = await api.post(`/researcher/invoices/${invoiceId}/verify`);
      return out;
    },
  });

  if (isLoading) {
    return (
      <Card className="mx-auto mt-16 max-w-md text-center">
        <p className="text-base text-slate-600">Checking your payment with Paystack…</p>
      </Card>
    );
  }

  const paid = data?.paid;
  const invoice = data?.invoice;

  return (
    <Card className="mx-auto mt-16 max-w-md">
      <h1 className="text-display font-semibold text-ink">
        {paid ? 'Payment received' : 'Payment not confirmed'}
      </h1>
      <p className="mt-2 text-base text-slate-600">
        {paid
          ? 'Your query is ready to run.'
          : data?.reason || 'Paystack has not confirmed this transaction yet.'}
      </p>

      {invoice && (
        <dl className="mt-5 grid gap-2 border-t border-whisper pt-4 text-base">
          <div className="flex justify-between"><dt className="text-slate-600">Invoice</dt><dd><Code value={invoice.invoice_no} /></dd></div>
          <div className="flex justify-between"><dt className="text-slate-600">Records</dt><dd className="tabular">{formatNumber(invoice.record_count)}</dd></div>
          <div className="flex justify-between"><dt className="text-slate-600">Amount</dt><dd className="tabular font-medium">{formatNaira(invoice.amount_ngn)}</dd></div>
          {invoice.verified_at && (
            <div className="flex justify-between"><dt className="text-slate-600">Verified</dt><dd>{formatDateTime(invoice.verified_at)}</dd></div>
          )}
        </dl>
      )}

      <div className="mt-5 flex flex-wrap gap-2">
        <Button onClick={() => navigate('/researcher/queries')}>
          {paid ? 'Go to my queries' : 'Back to my queries'}
        </Button>
        {!paid && (
          <Button variant="secondary" onClick={() => verify.mutate()} loading={verify.isPending}>
            Check again
          </Button>
        )}
      </div>
    </Card>
  );
}
