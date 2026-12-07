import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate, useSearchParams } from 'react-router-dom';
import toast from 'react-hot-toast';
import { Download, Info } from 'lucide-react';

import api from '@/lib/api';
import { PageHeader } from '@/components/ui/PageHeader';
import { Card, EmptyState } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { Field, Input, Select } from '@/components/ui/Input';
import { asRows, formatDate, formatNaira, formatNumber, humanize } from '@/lib/utils';

/**
 * Build it, see what it costs, pay, run it, take it away.
 *
 * Four states on one page because they are one task, and the number the
 * researcher is deciding on — the price — has to stay visible from the
 * preview through to the receipt. Previewing is free and the page says
 * so, because a count that looks like a meter running would stop people
 * exploring, which is the one thing this screen should encourage.
 *
 * The price comes from the server's preview and is never recomputed
 * here. A number this page worked out itself could differ from the one
 * being charged, and the researcher would have agreed to the wrong one.
 */
const GRANULARITY = ['national', 'state', 'lga'];

export default function ResearcherQueryPage() {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [params] = useSearchParams();

  const [datasetId, setDatasetId] = useState(params.get('dataset') || '');
  const [fields, setFields] = useState([]);
  const [states, setStates] = useState('');
  const [crops, setCrops] = useState('');
  const [periodStart, setPeriodStart] = useState('');
  const [periodEnd, setPeriodEnd] = useState('');
  const [aggregation, setAggregation] = useState('state');
  const [preview, setPreview] = useState(null);
  const [results, setResults] = useState(null);

  const { data: catalogue } = useQuery({
    queryKey: ['researcher-datasets'],
    queryFn: () => api.get('/researcher/datasets'),
  });
  const available = asRows(catalogue).filter((d) => d.access?.live);

  const { data: dataset } = useQuery({
    queryKey: ['researcher-dataset', datasetId],
    queryFn: () => api.get(`/researcher/datasets/${datasetId}`),
    enabled: Boolean(datasetId),
  });

  // Changing dataset invalidates the field selection and anything priced
  // against it — leaving them would let a researcher pay for a preview of
  // one dataset and run a query against another.
  useEffect(() => {
    setFields([]);
    setPreview(null);
    setResults(null);
  }, [datasetId]);

  const selectable = useMemo(
    () => (dataset?.fields || []).filter((f) => !f.restricted),
    [dataset],
  );

  const grantFields = dataset?.grant?.allowed_fields || [];
  const permitted = grantFields.length
    ? selectable.filter((f) => grantFields.includes(f.name))
    : selectable;

  const previewMutation = useMutation({
    mutationFn: () =>
      api.post('/researcher/queries/preview', {
        queryId: preview?.query?.id,
        datasetId,
        fields,
        states: splitList(states),
        crops: splitList(crops),
        periodStart: periodStart || undefined,
        periodEnd: periodEnd || undefined,
        aggregation,
      }),
    onSuccess: (out) => {
      setPreview(out);
      setResults(null);
    },
    onError: (e) => toast.error(e?.message || 'Could not preview'),
  });

  const pay = useMutation({
    mutationFn: () => api.post(`/researcher/queries/${preview.query.id}/pay`),
    onSuccess: (out) => {
      if (out?.alreadyCovered) {
        toast.success('Already paid for — running it now.');
        return run.mutate();
      }
      // Paystack's hosted checkout. The browser coming back proves
      // nothing; the invoice is settled by asking Paystack server-side.
      if (out?.payment?.authorizationUrl) {
        window.location.href = out.payment.authorizationUrl;
      } else {
        toast.error('Could not start the payment.');
      }
      return undefined;
    },
    onError: (e) => toast.error(e?.message || 'Could not start the payment'),
  });

  const run = useMutation({
    mutationFn: () => api.post(`/researcher/queries/${preview.query.id}/run`),
    onSuccess: (out) => {
      setResults(out);
      qc.invalidateQueries({ queryKey: ['researcher-queries'] });
      toast.success('Query complete.');
    },
    onError: (e) => toast.error(e?.message || 'The query could not be run'),
  });

  const toggleField = (name) =>
    setFields((f) => (f.includes(name) ? f.filter((x) => x !== name) : [...f, name]));

  if (available.length === 0) {
    return (
      <>
        <PageHeader title="Query builder" />
        <EmptyState
          title="No dataset is open to you yet"
          description="Browse the catalogue and request access. Heabron decides what is released."
          action={<Button onClick={() => navigate('/researcher/catalogue')}>Browse the catalogue</Button>}
        />
      </>
    );
  }

  const p = preview?.pricing;
  const paid = preview?.query?.status === 'paid' || preview?.query?.status === 'completed';

  return (
    <>
      <PageHeader
        title="Query builder"
        description="Choose a dataset and fields, preview the count and the price, then pay to run it."
      />

      <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_22rem]">
        <div className="grid gap-5">
          <Card>
            <h2 className="text-lead font-semibold text-ink">1. What are you asking for?</h2>
            <div className="mt-4 grid gap-4">
              <Field label="Dataset" required>
                <Select value={datasetId} onChange={(e) => setDatasetId(e.target.value)} required>
                  <option value="">Choose a dataset</option>
                  {available.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.name}
                    </option>
                  ))}
                </Select>
              </Field>

              {dataset && (
                <Field
                  label={`Fields (${fields.length} chosen)`}
                  hint={
                    grantFields.length
                      ? 'Your grant covers the fields below.'
                      : 'Every field this dataset releases.'
                  }
                >
                  <div className="flex flex-wrap gap-1.5">
                    {permitted.map((f) => {
                      const on = fields.includes(f.name);
                      return (
                        <button
                          key={f.name}
                          type="button"
                          onClick={() => toggleField(f.name)}
                          className={[
                            'rounded border px-2.5 py-1 text-meta transition-colors',
                            on
                              ? 'border-forest-600 bg-forest-700 text-white'
                              : 'border-whisper bg-slate-50 text-ink hover:border-forest-300',
                          ].join(' ')}
                        >
                          {f.label}
                        </button>
                      );
                    })}
                  </div>
                </Field>
              )}
            </div>
          </Card>

          <Card>
            <h2 className="text-lead font-semibold text-ink">2. Narrow it down</h2>
            <div className="mt-4 grid gap-4 sm:grid-cols-2">
              <Field label="States" hint="Comma separated. Blank means everything you are allowed.">
                <Input value={states} onChange={(e) => setStates(e.target.value)} placeholder="Kwara, Niger" />
              </Field>
              <Field label="Crops" hint="Comma separated.">
                <Input value={crops} onChange={(e) => setCrops(e.target.value)} placeholder="maize" />
              </Field>
              <Field label="From">
                <Input type="date" value={periodStart} onChange={(e) => setPeriodStart(e.target.value)} />
              </Field>
              <Field label="To">
                <Input type="date" value={periodEnd} onChange={(e) => setPeriodEnd(e.target.value)} />
              </Field>
              <Field
                label="Aggregation"
                hint={dataset ? `This dataset allows ${humanize(dataset.max_granularity)} at the finest.` : ''}
              >
                <Select value={aggregation} onChange={(e) => setAggregation(e.target.value)}>
                  {GRANULARITY.map((g) => (
                    <option key={g} value={g}>
                      {humanize(g)}
                    </option>
                  ))}
                </Select>
              </Field>
            </div>

            <Button
              className="mt-4"
              onClick={() => previewMutation.mutate()}
              loading={previewMutation.isPending}
              disabled={!datasetId || fields.length === 0}
            >
              Preview count and price
            </Button>
            <p className="mt-2 text-meta text-slate-500">
              Previewing is free. Nothing is charged until you pay.
            </p>
          </Card>

          {results && <Results results={results.result} provenance={results.provenance} queryId={preview.query.id} />}
        </div>

        {/* The price, pinned beside the form so it never scrolls away. */}
        <aside className="lg:sticky lg:top-6">
          <Card>
            <h2 className="text-lead font-semibold text-ink">What it costs</h2>
            {!p ? (
              <p className="mt-3 text-base text-slate-600">
                Preview a query to see how many records match and what they cost.
              </p>
            ) : (
              <>
                <dl className="mt-3 grid gap-2.5">
                  <Line label="Records matched" value={formatNumber(p.matchedRecords)} />
                  {p.alreadyPaidFor > 0 && (
                    <Line
                      label="Already paid for"
                      value={formatNumber(p.alreadyPaidFor)}
                      tone="text-forest-800"
                    />
                  )}
                  <Line label="Billable records" value={formatNumber(p.billableRecords)} />
                  <Line label="Rate" value={`${formatNaira(p.ratePerRecordNgn)} each`} />
                  <div className="flex items-baseline justify-between border-t border-whisper pt-2.5">
                    <dt className="text-base font-medium text-ink">Total</dt>
                    <dd className="font-display text-figure font-bold tabular-nums text-ink">
                      {formatNaira(p.amountNgn)}
                    </dd>
                  </div>
                </dl>

                {p.note && (
                  <p className="mt-3 flex gap-2 rounded-md border border-forest-200 bg-forest-50 px-3 py-2 text-base text-forest-900">
                    <Info size={16} strokeWidth={2} className="mt-0.5 shrink-0" aria-hidden="true" />
                    {p.note}
                  </p>
                )}

                <div className="mt-4 grid gap-2">
                  {paid ? (
                    <Button onClick={() => run.mutate()} loading={run.isPending}>
                      Run the query
                    </Button>
                  ) : (
                    <Button onClick={() => pay.mutate()} loading={pay.isPending}>
                      {p.amountNgn === 0 ? 'Run the query' : `Pay ${formatNaira(p.amountNgn)}`}
                    </Button>
                  )}
                  <p className="text-meta text-slate-500">
                    {p.amountNgn === 0
                      ? 'Nothing to pay for this one.'
                      : 'You will be taken to Paystack and returned here.'}
                  </p>
                </div>
              </>
            )}
          </Card>

          {preview?.provenance && <Provenance provenance={preview.provenance} />}
        </aside>
      </div>
    </>
  );
}

function Line({ label, value, tone }) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <dt className="text-base text-slate-600">{label}</dt>
      <dd className={`tabular text-base ${tone || 'text-ink'}`}>{value}</dd>
    </div>
  );
}

/**
 * Where the numbers came from, shown with them.
 *
 * The brief is firm that provenance, verification status and limitations
 * travel with a result, and that estimated or self-reported data is not
 * labelled as independently verified. This is that, and it sits next to
 * the figures rather than behind a link.
 */
function Provenance({ provenance }) {
  return (
    <Card className="mt-4">
      <h2 className="text-base font-medium text-ink">About this data</h2>
      <dl className="mt-2 grid gap-2 text-meta">
        <div>
          <dt className="text-slate-500">Source</dt>
          <dd className="text-ink">{provenance.source}</dd>
        </div>
        <div>
          <dt className="text-slate-500">Coverage</dt>
          <dd className="text-ink">
            {Array.isArray(provenance.coverage.states)
              ? provenance.coverage.states.join(', ')
              : provenance.coverage.states}
            {provenance.coverage.periodStart && ` · from ${formatDate(provenance.coverage.periodStart)}`}
            {provenance.coverage.periodEnd && ` to ${formatDate(provenance.coverage.periodEnd)}`}
          </dd>
        </div>
        {provenance.verificationNote && (
          <div>
            <dt className="text-slate-500">Verification</dt>
            <dd className="text-ink">{provenance.verificationNote}</dd>
          </div>
        )}
        {provenance.limitations && (
          <div>
            <dt className="text-slate-500">Limitations</dt>
            <dd className="text-ink">{provenance.limitations}</dd>
          </div>
        )}
      </dl>
    </Card>
  );
}

/* ──────────────────────────────────────────────── results */

function Results({ results, provenance, queryId }) {
  // Memoised on `results` rather than on a fresh `|| []` array, which is a
  // new object every render and would rebuild the column list each time.
  const rows = useMemo(() => results?.rows || [], [results]);
  const columns = useMemo(() => [...new Set(rows.flatMap((r) => Object.keys(r)))], [rows]);

  const download = () => {
    // Straight to the API so the file streams and the export is logged
    // server-side, rather than being rebuilt from what this page holds.
    window.open(`/api/researcher/queries/${queryId}/export?format=csv`, '_blank', 'noopener');
  };

  return (
    <Card>
      <div className="flex flex-wrap items-baseline justify-between gap-3">
        <div>
          <h2 className="text-lead font-semibold text-ink">Results</h2>
          <p className="mt-0.5 text-meta text-slate-500">
            {formatNumber(rows.length)} {rows.length === 1 ? 'row' : 'rows'} ·{' '}
            {humanize(results.aggregation)} level
            {results.suppressed > 0 && ` · ${formatNumber(results.suppressed)} withheld`}
          </p>
        </div>
        <Button variant="secondary" onClick={download}>
          <Download size={16} strokeWidth={2} aria-hidden="true" />
          Download CSV
        </Button>
      </div>

      {results.suppressed > 0 && (
        <p className="mt-3 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-base text-ink">
          {formatNumber(results.suppressed)} {results.suppressed === 1 ? 'group covers' : 'groups cover'} too
          few farmers to report without identifying them. They are listed with their counts and no
          figures.
        </p>
      )}

      {rows.length === 0 ? (
        <p className="py-8 text-center text-base text-slate-500">Nothing matched those filters.</p>
      ) : (
        <div className="mt-4 -mx-1 overflow-x-auto">
          <table className="w-full text-base">
            <thead>
              <tr>
                {columns.map((c) => (
                  <th key={c} className="t-head whitespace-nowrap">
                    {prettyColumn(c)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r, i) => (
                <tr key={r.group || i} className={`t-row ${r.suppressed ? 'bg-amber-50/60' : ''}`}>
                  {columns.map((c) => (
                    <td key={c} className="t-cell whitespace-nowrap tabular">
                      {renderCell(r[c])}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {provenance && (
        <p className="mt-4 border-t border-whisper pt-3 text-meta text-slate-500">
          {provenance.dataset} · retrieved {formatDate(provenance.retrievedAt)} ·{' '}
          {provenance.verificationNote || 'No verification note recorded.'}
        </p>
      )}
    </Card>
  );
}

/** `actual_yield_tonnes__mean` reads better as "Actual yield tonnes — mean". */
function prettyColumn(c) {
  if (!c.includes('__')) return humanize(c);
  const [field, stat] = c.split('__');
  return `${humanize(field)} — ${stat}`;
}

function renderCell(v) {
  if (v === null || v === undefined || v === '') return '—';
  if (typeof v === 'boolean') return v ? 'Yes' : 'No';
  if (typeof v === 'object') {
    return Object.entries(v)
      .map(([k, n]) => `${k}: ${n}`)
      .join(', ');
  }
  if (typeof v === 'number') return formatNumber(v);
  return String(v);
}

const splitList = (s) =>
  s
    .split(',')
    .map((x) => x.trim())
    .filter(Boolean);
