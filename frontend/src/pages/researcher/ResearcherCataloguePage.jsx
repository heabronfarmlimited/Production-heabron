import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import toast from 'react-hot-toast';
import { CheckCircle2, Lock, ShieldAlert } from 'lucide-react';

import api from '@/lib/api';
import { PageHeader } from '@/components/ui/PageHeader';
import { Card, EmptyState } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { Modal } from '@/components/ui/Modal';
import { Field, Input, Select, Textarea } from '@/components/ui/Input';
import { asRows, formatDate, formatNumber, humanize } from '@/lib/utils';

/**
 * What data exists, and whether this researcher may have it.
 *
 * Browsing is free and shows no records — the brief is explicit. What a
 * card carries is the shape of the data and an honest statement of
 * access: granted, asked for, or not yours. A catalogue that hid the
 * datasets you cannot have would leave a researcher unable to ask for
 * them, which is the opposite of what a catalogue is for.
 *
 * Restricted fields are listed on the detail panel and marked. A
 * researcher seeing that NIN exists and is withheld is better served
 * than one left guessing whether the platform holds it.
 */

const ACCESS = {
  granted: { Icon: CheckCircle2, tone: 'text-forest-800 bg-forest-100', label: 'You have access' },
  none: { Icon: Lock, tone: 'text-slate-600 bg-slate-100', label: 'Request access' },
  blocked: { Icon: ShieldAlert, tone: 'text-rust-700 bg-rust-100', label: 'Access withdrawn' },
};

function accessState(d) {
  if (d.access?.live) return 'granted';
  if (['revoked', 'suspended'].includes(d.access?.status)) return 'blocked';
  return 'none';
}

export default function ResearcherCataloguePage() {
  const navigate = useNavigate();
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('');
  const [openId, setOpenId] = useState(null);
  const [basket, setBasket] = useState([]);
  const [requesting, setRequesting] = useState(false);

  const { data, isLoading } = useQuery({
    queryKey: ['researcher-datasets', category, search],
    queryFn: () =>
      api.get('/researcher/datasets', {
        params: { category: category || undefined, search: search || undefined },
      }),
  });

  const rows = asRows(data);
  const categories = useMemo(
    () => [...new Set(rows.map((d) => d.category).filter(Boolean))].sort(),
    [rows],
  );

  const inBasket = (id) => basket.some((b) => b.datasetId === id);
  const toggle = (d) =>
    setBasket((b) =>
      inBasket(d.id) ? b.filter((x) => x.datasetId !== d.id) : [...b, { datasetId: d.id, name: d.name, fields: [] }],
    );

  return (
    <>
      <PageHeader
        title="Data catalogue"
        description="Descriptions, coverage and fields. Browsing is free and shows no farmer records."
        actions={
          basket.length > 0 && (
            <Button onClick={() => setRequesting(true)}>
              Request access to {basket.length}
            </Button>
          )
        }
      />

      <div className="mb-5 flex flex-wrap gap-2">
        <Input
          className="max-w-xs"
          placeholder="Search datasets"
          aria-label="Search datasets"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <Select
          className="max-w-[12rem]"
          aria-label="Category"
          value={category}
          onChange={(e) => setCategory(e.target.value)}
        >
          <option value="">All categories</option>
          {categories.map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </Select>
      </div>

      {isLoading ? (
        <p className="p-8 text-center text-base text-slate-500">Loading…</p>
      ) : rows.length === 0 ? (
        <EmptyState
          title="Nothing published yet"
          description="Heabron has not published any datasets to the catalogue."
        />
      ) : (
        <div className="grid gap-4 lg:grid-cols-2">
          {rows.map((d) => {
            const state = ACCESS[accessState(d)];
            const { Icon } = state;
            return (
              <Card key={d.id} className="flex flex-col">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-meta uppercase tracking-wide text-slate-500">{d.category}</p>
                    <h2 className="mt-0.5 text-lead font-semibold text-ink">{d.name}</h2>
                  </div>
                  <span
                    className={`flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-1 text-meta font-medium ${state.tone}`}
                  >
                    <Icon size={14} strokeWidth={2} aria-hidden="true" />
                    {state.label}
                  </span>
                </div>

                <p className="mt-2 flex-1 text-base text-slate-600">{d.description}</p>

                <dl className="mt-3 flex flex-wrap gap-x-6 gap-y-1 text-meta text-slate-500">
                  <div>
                    <dt className="inline">Fields: </dt>
                    <dd className="inline text-ink">{formatNumber(d.fieldCount)}</dd>
                  </div>
                  <div>
                    <dt className="inline">Finest cut: </dt>
                    <dd className="inline text-ink">{humanize(d.max_granularity)}</dd>
                  </div>
                  {d.last_refreshed_at && (
                    <div>
                      <dt className="inline">Updated: </dt>
                      <dd className="inline text-ink">{formatDate(d.last_refreshed_at)}</dd>
                    </div>
                  )}
                </dl>

                <div className="mt-4 flex flex-wrap gap-2 border-t border-whisper pt-3">
                  <Button variant="secondary" onClick={() => setOpenId(d.id)}>
                    Details
                  </Button>
                  {d.access?.live ? (
                    <Button variant="ghost" onClick={() => navigate(`/researcher/query?dataset=${d.id}`)}>
                      Build a query
                    </Button>
                  ) : (
                    <Button
                      variant={inBasket(d.id) ? 'primary' : 'ghost'}
                      onClick={() => toggle(d)}
                    >
                      {inBasket(d.id) ? 'Added to request' : 'Add to request'}
                    </Button>
                  )}
                </div>
              </Card>
            );
          })}
        </div>
      )}

      {openId && <DatasetDialog datasetId={openId} onClose={() => setOpenId(null)} />}
      {requesting && (
        <RequestDialog
          basket={basket}
          onClose={() => setRequesting(false)}
          onDone={() => {
            setBasket([]);
            setRequesting(false);
            navigate('/researcher/access-requests');
          }}
        />
      )}
    </>
  );
}

/* ─────────────────────────────────────────── one dataset */

function DatasetDialog({ datasetId, onClose }) {
  const { data, isLoading } = useQuery({
    queryKey: ['researcher-dataset', datasetId],
    queryFn: () => api.get(`/researcher/datasets/${datasetId}`),
  });

  if (isLoading || !data) {
    return (
      <Modal open onClose={onClose} title="Dataset" size="lg">
        <p className="py-10 text-center text-base text-slate-500">Loading…</p>
      </Modal>
    );
  }

  const available = data.fields.filter((f) => !f.restricted);
  const withheld = data.fields.filter((f) => f.restricted);

  return (
    <Modal open onClose={onClose} title={data.name} size="lg">
      <p className="text-base text-slate-700">{data.description}</p>

      <dl className="mt-4 grid gap-3 border-t border-whisper pt-4 sm:grid-cols-3">
        <Fact label="Category" value={data.category} />
        <Fact label="Finest cut allowed" value={humanize(data.max_granularity)} />
        <Fact label="Access class" value={humanize(data.access_class)} />
        <Fact
          label="Coverage"
          value={
            data.period_start || data.period_end
              ? `${data.period_start ? formatDate(data.period_start) : 'start'} – ${data.period_end ? formatDate(data.period_end) : 'now'}`
              : 'All records on the platform'
          }
        />
        <Fact label="Updated" value={data.last_refreshed_at ? formatDate(data.last_refreshed_at) : 'Not stated'} />
        <Fact
          label="Charged"
          value={data.billsPerFarmerRecord ? 'Per unique farmer record' : 'Not charged per record'}
        />
      </dl>

      {data.verification_note && (
        <Note title="How verified this is" body={data.verification_note} />
      )}
      {data.limitations && <Note title="Limitations" body={data.limitations} />}
      {data.restrictions && <Note title="Restrictions" body={data.restrictions} />}

      <Section title={`Fields you can ask for (${available.length})`}>
        <ul className="flex flex-wrap gap-1.5">
          {available.map((f) => (
            <li key={f.name} className="rounded border border-whisper bg-slate-50 px-2 py-1 text-meta text-ink">
              {f.label}
            </li>
          ))}
        </ul>
      </Section>

      {withheld.length > 0 && (
        <Section title={`Held but never released (${withheld.length})`}>
          <p className="mb-2 text-meta text-slate-600">
            These exist on the record and are not available to researchers through any grant.
          </p>
          <ul className="flex flex-wrap gap-1.5">
            {withheld.map((f) => (
              <li
                key={f.name}
                className="flex items-center gap-1 rounded border border-rust-200 bg-rust-50 px-2 py-1 text-meta text-rust-700"
              >
                <Lock size={12} strokeWidth={2} aria-hidden="true" />
                {f.label}
              </li>
            ))}
          </ul>
        </Section>
      )}

      {data.sourceTables?.length > 0 && (
        <p className="mt-5 border-t border-whisper pt-3 text-meta text-slate-500">
          Source: {data.sourceTables.join(', ')}
        </p>
      )}
    </Modal>
  );
}

function Fact({ label, value }) {
  return (
    <div>
      <dt className="text-meta text-slate-500">{label}</dt>
      <dd className="mt-0.5 text-base text-ink">{value}</dd>
    </div>
  );
}

function Note({ title, body }) {
  return (
    <div className="mt-4 rounded-md border border-whisper bg-slate-50 px-3 py-2">
      <p className="text-meta font-medium uppercase tracking-wide text-slate-500">{title}</p>
      <p className="mt-1 text-base text-slate-700">{body}</p>
    </div>
  );
}

function Section({ title, children }) {
  return (
    <div className="mt-5 border-t border-whisper pt-4">
      <p className="mb-2 text-base font-medium text-ink">{title}</p>
      {children}
    </div>
  );
}

/* ──────────────────────────────────── asking for access */

function RequestDialog({ basket, onClose, onDone }) {
  const qc = useQueryClient();
  const [purpose, setPurpose] = useState('');
  const [justification, setJustification] = useState('');
  const [states, setStates] = useState('');
  const [crops, setCrops] = useState('');
  const [projectId, setProjectId] = useState('');

  const { data: projects } = useQuery({
    queryKey: ['researcher-projects', 'all'],
    queryFn: () => api.list('/researcher/projects', { params: { pageSize: 100 } }),
  });

  const submit = useMutation({
    mutationFn: () =>
      api.post('/researcher/access-requests', {
        projectId: projectId || undefined,
        purpose: purpose.trim(),
        justification: justification.trim(),
        states: splitList(states),
        crops: splitList(crops),
        items: basket.map((b) => ({ datasetId: b.datasetId, fields: [] })),
      }),
    onSuccess: () => {
      toast.success('Request submitted. Heabron will review it.');
      qc.invalidateQueries({ queryKey: ['researcher-access-requests'] });
      onDone();
    },
    onError: (e) => toast.error(e?.message || 'Could not submit the request'),
  });

  return (
    <Modal open onClose={onClose} title="Request data access" size="lg">
      <p className="text-base text-slate-600">
        Submitting costs nothing. Heabron decides what is released, and may allow less than you
        ask for.
      </p>

      <ul className="mt-4 flex flex-wrap gap-1.5">
        {basket.map((b) => (
          <li key={b.datasetId} className="rounded border border-forest-200 bg-forest-50 px-2 py-1 text-meta text-forest-900">
            {b.name}
          </li>
        ))}
      </ul>

      <form
        className="mt-5 grid gap-4 border-t border-whisper pt-4"
        onSubmit={(e) => {
          e.preventDefault();
          submit.mutate();
        }}
      >
        <Field label="Project" hint="Optional — ties the request to a piece of work.">
          <Select value={projectId} onChange={(e) => setProjectId(e.target.value)}>
            <option value="">No project</option>
            {asRows(projects?.data).map((p) => (
              <option key={p.id} value={p.id}>
                {p.title}
              </option>
            ))}
          </Select>
        </Field>

        <Field label="Purpose" required hint="One line on what you will do with it.">
          <Input value={purpose} onChange={(e) => setPurpose(e.target.value)} required minLength={10} />
        </Field>

        <Field
          label="Justification"
          required
          hint="Why this data, at this level of detail, for this question. A reviewer weighs this."
        >
          <Textarea rows={4} value={justification} onChange={(e) => setJustification(e.target.value)} required minLength={30} />
        </Field>

        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="States" hint="Comma separated. Leave blank for no preference.">
            <Input value={states} onChange={(e) => setStates(e.target.value)} placeholder="Kwara, Niger" />
          </Field>
          <Field label="Crops" hint="Comma separated.">
            <Input value={crops} onChange={(e) => setCrops(e.target.value)} placeholder="maize, soya_beans" />
          </Field>
        </div>

        <div className="flex justify-end gap-2">
          <Button type="button" variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" loading={submit.isPending}>
            Submit request
          </Button>
        </div>
      </form>
    </Modal>
  );
}

const splitList = (s) =>
  s
    .split(',')
    .map((x) => x.trim())
    .filter(Boolean);
