import { useQuery } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { Database, FileSearch, FolderOpen, Receipt } from 'lucide-react';

import api from '@/lib/api';
import { PageHeader } from '@/components/ui/PageHeader';
import { Card, MetricCard, StatusPill, Code } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { asRows, formatDate, formatNaira, formatNumber, humanize } from '@/lib/utils';

/**
 * Where a researcher lands, and what they do next.
 *
 * The shape follows the order of the work: what you are allowed to see,
 * what you are working on, what you have asked for, what you have spent.
 * A researcher with no grants yet is told that in the place the number
 * would be, rather than shown four zeroes and left to work out which of
 * them is the problem.
 */
export default function ResearcherDashboardPage() {
  const navigate = useNavigate();

  const { data: me } = useQuery({ queryKey: ['researcher-me'], queryFn: () => api.get('/researcher/me') });
  const { data: datasets } = useQuery({
    queryKey: ['researcher-datasets'],
    queryFn: () => api.get('/researcher/datasets'),
  });
  const { data: projects } = useQuery({
    queryKey: ['researcher-projects', 1],
    queryFn: () => api.list('/researcher/projects', { params: { pageSize: 5 } }),
  });
  const { data: queries } = useQuery({
    queryKey: ['researcher-queries', 'recent'],
    queryFn: () => api.list('/researcher/queries', { params: { pageSize: 5 } }),
  });
  const { data: invoices } = useQuery({
    queryKey: ['researcher-invoices', 'recent'],
    queryFn: () => api.list('/researcher/invoices', { params: { pageSize: 5 } }),
  });

  const all = asRows(datasets);
  const live = all.filter((d) => d.access?.live);
  const queryRows = asRows(queries?.data);
  const invoiceRows = asRows(invoices?.data);

  const spent = invoiceRows
    .filter((i) => i.status === 'paid' || i.status === 'institutional')
    .reduce((sum, i) => sum + (Number(i.amount_ngn) || 0), 0);
  const recordsBought = queryRows
    .filter((q) => q.status === 'completed')
    .reduce((sum, q) => sum + (Number(q.billable_records) || 0), 0);

  const termsOutstanding = me?.terms?.current && !me.terms.accepted;

  return (
    <>
      <PageHeader
        title={`Welcome${me?.account?.full_name ? `, ${me.account.full_name.split(' ')[0]}` : ''}`}
        description={me?.profile?.institution || 'Researcher portal'}
        actions={<Button onClick={() => navigate('/researcher/query')}>Build a query</Button>}
      />

      {termsOutstanding && (
        <Card className="mb-5 border-amber-300 bg-amber-50">
          <p className="text-base font-medium text-ink">
            Accept the current research terms before requesting data.
          </p>
          <Button className="mt-3" onClick={() => navigate('/researcher/terms')}>
            Read and accept
          </Button>
        </Card>
      )}

      <section className="mb-6 grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
        <MetricCard
          label="Datasets you can query"
          value={formatNumber(live.length)}
          sub={`${formatNumber(all.length)} in the catalogue`}
          icon={Database}
        />
        <MetricCard
          label="Projects"
          value={formatNumber(projects?.meta?.total ?? 0)}
          icon={FolderOpen}
        />
        <MetricCard
          label="Records bought"
          value={formatNumber(recordsBought)}
          sub="Each one charged once"
          icon={FileSearch}
        />
        <MetricCard label="Spent" value={formatNaira(spent)} icon={Receipt} />
      </section>

      {live.length === 0 && (
        <Card className="mb-6">
          <h2 className="text-lead font-semibold text-ink">You have no dataset access yet</h2>
          <p className="mt-1 text-base text-slate-600">
            Browsing the catalogue is free. Find what you need, then request access to it —
            Heabron decides what is released, and only then can you build a query.
          </p>
          <Button className="mt-3" onClick={() => navigate('/researcher/catalogue')}>
            Browse the catalogue
          </Button>
        </Card>
      )}

      <div className="grid items-start gap-5 lg:grid-cols-2">
        <Card>
          <div className="flex items-baseline justify-between gap-3">
            <h2 className="text-lead font-semibold text-ink">Recent queries</h2>
            <Button variant="ghost" onClick={() => navigate('/researcher/queries')}>
              All queries
            </Button>
          </div>
          {queryRows.length === 0 ? (
            <p className="py-8 text-center text-base text-slate-500">Nothing yet.</p>
          ) : (
            <table className="mt-3 w-full text-base">
              <thead>
                <tr>
                  <th className="t-head">Query</th>
                  <th className="t-head">Dataset</th>
                  <th className="t-head text-right">Records</th>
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
                    <td className="t-cell text-right tabular">{formatNumber(q.matched_records ?? 0)}</td>
                    <td className="t-cell">
                      <StatusPill status={q.status} label={humanize(q.status)} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Card>

        <Card>
          <div className="flex items-baseline justify-between gap-3">
            <h2 className="text-lead font-semibold text-ink">Billing</h2>
            <Button variant="ghost" onClick={() => navigate('/researcher/billing')}>
              All invoices
            </Button>
          </div>
          {invoiceRows.length === 0 ? (
            <p className="py-8 text-center text-base text-slate-500">
              Nothing billed. Browsing, previewing and requesting access are all free.
            </p>
          ) : (
            <table className="mt-3 w-full text-base">
              <thead>
                <tr>
                  <th className="t-head">Invoice</th>
                  <th className="t-head text-right">Records</th>
                  <th className="t-head text-right">Amount</th>
                  <th className="t-head">Status</th>
                </tr>
              </thead>
              <tbody>
                {invoiceRows.map((i) => (
                  <tr key={i.id} className="t-row">
                    <td className="t-cell">
                      <Code value={i.invoice_no} />
                      <span className="block text-meta text-slate-500">{formatDate(i.created_at)}</span>
                    </td>
                    <td className="t-cell text-right tabular">{formatNumber(i.record_count)}</td>
                    <td className="t-cell text-right tabular">{formatNaira(i.amount_ngn)}</td>
                    <td className="t-cell">
                      <StatusPill status={i.status} label={humanize(i.status)} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Card>
      </div>
    </>
  );
}
