import { useEffect, useMemo, useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import toast from 'react-hot-toast';

import api from '@/lib/api';
import { PageHeader } from '@/components/ui/PageHeader';
import { Card, EmptyState } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { Field, Input, Textarea } from '@/components/ui/Input';
import { Modal } from '@/components/ui/Modal';
import { DataTable } from '@/components/ui/DataTable';
import { asRows, formatDate, formatNaira } from '@/lib/utils';

/**
 * The numbers behind every loan limit.
 *
 * Three figures and a table of input costs decide how much each farmer on
 * the platform may borrow. They have been in the database since the loan
 * work shipped and there was no way to change them except an SQL console, so
 * in practice they were constants that happened to live in a table.
 *
 * The page is built around explaining what each number does, because the
 * person changing it is deciding credit policy for several thousand
 * smallholders and the field label alone does not say that. The worked
 * example under the form is the honest version of a help tooltip: it shows
 * what the current settings mean for one real-shaped farmer.
 */
const GRADE_RULES = [
  ['A', '1.0×', '2.0×', 'Score 95 or above'],
  ['B', '0.75×', '1.5×', 'Score 85 to 94'],
  ['C', '0.5×', '1.0×', 'Score 75 to 84'],
  ['D', '—', '—', 'Below 75 — no limit offered'],
];

export default function LoanSettingsPage() {
  const qc = useQueryClient();
  const [draft, setDraft] = useState({});
  const [reason, setReason] = useState('');
  const [addingCost, setAddingCost] = useState(false);

  const { data, isLoading, isError, error } = useQuery({
    queryKey: ['admin-loan-settings'],
    queryFn: () => api.get('/admin/settings/loan-limits'),
  });

  // `data?.settings || []` inline would be a new array on every render, and
  // the effect below depends on it. useMemo keeps the identity stable so the
  // draft is not reset under the person typing into it on every re-render —
  // which is what listing `data` and ignoring `settings` was papering over.
  const settings = useMemo(() => asRows(data?.settings), [data]);

  // The draft starts as whatever is saved, and only the fields actually
  // touched are sent — so two administrators editing different figures on
  // the same screen do not overwrite each other's.
  useEffect(() => {
    if (!settings.length) return;
    setDraft(Object.fromEntries(settings.map((s) => [s.key, s.value ?? ''])));
  }, [settings]);

  const changed = settings.filter(
    (s) => String(draft[s.key] ?? '') !== String(s.value ?? '')
  );

  const save = useMutation({
    mutationFn: () =>
      api.patch('/admin/settings/loan-limits', {
        settings: Object.fromEntries(changed.map((s) => [s.key, Number(draft[s.key])])),
        reason: reason.trim() || undefined,
      }),
    onSuccess: () => {
      toast.success('Saved. New limits apply at the next scoring run.');
      setReason('');
      qc.invalidateQueries({ queryKey: ['admin-loan-settings'] });
    },
    onError: (e) =>
      toast.error(e?.response?.data?.error?.message || e?.message || 'Could not save'),
  });

  const ceiling = Number(draft['loan.land_ceiling_pct'] ?? 0);
  const perAcre = Number(draft['loan.default_input_cost_per_acre_ngn'] ?? 0);
  const starter = Number(draft['loan.starter_limit_ngn'] ?? 0);

  return (
    <>
      <PageHeader
        title="Loan limits"
        description="What a farmer may borrow, and the figures behind it. Changes apply at the next scoring run, not retroactively."
      />

      {isError && (
        <p className="mb-5 rounded-md border border-rust-200 bg-rust-50 px-4 py-3 text-base text-rust-700">
          Could not load the settings{error?.message ? `: ${error.message}` : ''}. Do not save until
          they load.
        </p>
      )}

      <div className="grid items-start gap-5 lg:grid-cols-3">
        <div className="space-y-5 lg:col-span-2">
          <Card>
            <h2 className="text-lead font-semibold text-ink">Platform figures</h2>
            <p className="mt-1 max-w-[62ch] text-base text-slate-600">
              These apply to every farmer. A change here moves the limit for everyone whose score
              is recalculated afterwards.
            </p>

            {isLoading ? (
              <div className="mt-5 space-y-3">
                {Array.from({ length: 3 }).map((_, i) => (
                  <div key={i} className="skeleton h-16" />
                ))}
              </div>
            ) : (
              <div className="mt-5 space-y-4">
                {settings.map((s) => (
                  <Field
                    key={s.key}
                    label={s.label}
                    hint={`${s.help} Between ${s.min.toLocaleString()} and ${s.max.toLocaleString()}.`}
                  >
                    <Input
                      type="number"
                      min={s.min}
                      max={s.max}
                      step="1"
                      value={draft[s.key] ?? ''}
                      onChange={(e) => setDraft((d) => ({ ...d, [s.key]: e.target.value }))}
                      className="max-w-[16rem]"
                    />
                    {s.value === null && (
                      <p className="mt-1 text-meta text-rust-700">
                        Not present in the database. Run migration 016 before saving.
                      </p>
                    )}
                    {s.updatedAt && (
                      <p className="mt-1 text-meta text-slate-500">
                        Last changed {formatDate(s.updatedAt)}
                      </p>
                    )}
                  </Field>
                ))}
              </div>
            )}

            {changed.length > 0 && (
              <div className="mt-5 border-t border-slate-200 pt-4">
                <Field
                  label="Why are you changing this?"
                  hint="Recorded in the audit log beside the old and new values."
                >
                  <Textarea
                    rows={2}
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                    placeholder="Fertiliser prices rose about 30% this season."
                  />
                </Field>
                <div className="mt-4 flex items-center justify-between gap-3">
                  <p className="text-base text-slate-600">
                    {changed.length} figure{changed.length === 1 ? '' : 's'} changed.
                  </p>
                  <div className="flex gap-2">
                    <Button
                      variant="secondary"
                      onClick={() =>
                        setDraft(Object.fromEntries(settings.map((s) => [s.key, s.value ?? ''])))
                      }
                    >
                      Discard
                    </Button>
                    <Button loading={save.isPending} onClick={() => save.mutate()}>
                      Save changes
                    </Button>
                  </div>
                </div>
              </div>
            )}
          </Card>

          <Card>
            <div className="flex flex-wrap items-baseline justify-between gap-3">
              <div>
                <h2 className="text-lead font-semibold text-ink">Input cost per acre</h2>
                <p className="mt-1 text-base text-slate-600">
                  What it costs to plant one acre, by crop and state. A crop with no figure here
                  uses the platform default above.
                </p>
              </div>
              <Button variant="secondary" onClick={() => setAddingCost(true)}>
                Set a cost
              </Button>
            </div>

            <div className="mt-4">
              <p className="mb-3 text-base text-slate-600">
                A limit looks for the crop and state first, then the crop anywhere, then the
                platform default. So a maize figure for Benue beats a maize figure for anywhere,
                which beats the default.
              </p>
              <DataTable
                columns={[
                  { key: 'crop', label: 'Crop', render: (r) => <span className="capitalize">{r.crop}</span> },
                  {
                    key: 'state',
                    label: 'State',
                    width: 150,
                    render: (r) =>
                      r.state === 'default' ? (
                        <span className="text-slate-500">Anywhere</span>
                      ) : (
                        r.state
                      ),
                  },
                  { key: 'season', label: 'Season', width: 130, render: (r) => r.season || 'Any' },
                  {
                    key: 'cost',
                    label: 'Per acre',
                    width: 150,
                    render: (r) => formatNaira(r.costPerAcreNgn),
                  },
                  { key: 'source', label: 'Source', render: (r) => r.source || '—' },
                ]}
                rows={data?.inputCosts}
                loading={isLoading}
                caption="Input costs per acre"
                empty={
                  <EmptyState
                    title="No crop-specific costs yet"
                    description="Every crop is costed at the platform default until you set one. A maize figure and a cassava figure are not the same number."
                    action={<Button onClick={() => setAddingCost(true)}>Set a cost</Button>}
                  />
                }
              />
            </div>
          </Card>
        </div>

        {/* What these numbers mean, in one farmer. */}
        <div className="space-y-5">
          <Card>
            <h2 className="text-lead font-semibold text-ink">What this means</h2>
            <p className="mt-1 text-base text-slate-600">
              A grade B farmer with 3 verified acres of a crop with no benchmark, who last repaid
              ₦200,000 in full.
            </p>
            <dl className="mt-4 space-y-2.5 text-base">
              <Row label="Input cost of their land" value={formatNaira(perAcre * 3)} />
              <Row
                label={`Ceiling at ${ceiling || 0}%`}
                value={formatNaira(Math.round((perAcre * 3 * (ceiling || 0)) / 100))}
              />
              <Row label="Grade B earns 1.5× their last loan" value={formatNaira(300000)} />
              <Row
                label="They are offered"
                value={formatNaira(
                  Math.min(300000, Math.round((perAcre * 3 * (ceiling || 0)) / 100))
                )}
                strong
              />
            </dl>
            <p className="mt-4 text-meta text-slate-500">
              The lower of the two always wins. A farmer with a long repayment record and two acres
              is still limited by the two acres.
            </p>
          </Card>

          <Card>
            <h2 className="text-lead font-semibold text-ink">What each grade earns</h2>
            <table className="mt-3 w-full">
              <thead>
                <tr>
                  <th className="t-head">Grade</th>
                  <th className="t-head">First</th>
                  <th className="t-head">Repeat</th>
                </tr>
              </thead>
              <tbody>
                {GRADE_RULES.map(([grade, first, repeat, when]) => (
                  <tr key={grade} className="t-row">
                    <td className="t-cell">
                      <span className="flex items-center gap-2">
                        <span className={`grade-${grade}`}>{grade}</span>
                        <span className="text-meta text-slate-500">{when}</span>
                      </span>
                    </td>
                    <td className="t-cell tabular">{first}</td>
                    <td className="t-cell tabular">{repeat}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="mt-3 text-meta text-slate-500">
              A multiple of what the farmer last repaid in full. These are set in the scoring
              service, not here — changing them is a code change, deliberately.
            </p>
          </Card>

          <Card>
            <h2 className="text-lead font-semibold text-ink">With no history</h2>
            <p className="mt-1 text-base text-slate-600">
              {starter > 0 ? (
                <>
                  A farmer who has never repaid a loan is offered{' '}
                  <strong className="text-ink">{formatNaira(starter)}</strong>, still capped by
                  their verified land.
                </>
              ) : (
                <>
                  A farmer who has never repaid a loan is offered nothing, and shows as{' '}
                  <strong className="text-ink">not yet scored</strong> rather than as a refusal.
                  Raise the starter limit above zero to change that.
                </>
              )}
            </p>
          </Card>
        </div>
      </div>

      {addingCost && (
        <InputCostDialog
          existing={asRows(data?.inputCosts)}
          onClose={() => setAddingCost(false)}
          onSaved={() => {
            setAddingCost(false);
            qc.invalidateQueries({ queryKey: ['admin-loan-settings'] });
          }}
        />
      )}

    </>
  );
}

function Row({ label, value, strong }) {
  return (
    <div className="flex items-baseline justify-between gap-3 border-b border-slate-100 pb-2.5 last:border-0 last:pb-0">
      <dt className="text-slate-600">{label}</dt>
      <dd className={strong ? 'font-semibold tabular text-ink' : 'tabular text-ink'}>{value}</dd>
    </div>
  );
}

function InputCostDialog({ existing, onClose, onSaved }) {
  const [form, setForm] = useState({
    crop: '',
    state: '',
    costPerAcreNgn: '',
    season: '',
    source: '',
  });

  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));

  const save = useMutation({
    mutationFn: () =>
      api.put('/admin/settings/input-costs', {
        crop: form.crop.trim().toLowerCase(),
        state: form.state.trim() || 'default',
        costPerAcreNgn: Number(form.costPerAcreNgn),
        season: form.season.trim() || undefined,
        source: form.source.trim() || undefined,
      }),
    onSuccess: () => {
      toast.success('Cost saved.');
      onSaved();
    },
    onError: (e) =>
      toast.error(e?.response?.data?.error?.message || e?.message || 'Could not save'),
  });

  // An existing row for the same crop, state and season is replaced, not
  // added beside. Saying so beforehand is better than a surprise afterwards.
  const replacing = existing.find(
    (c) =>
      c.crop === form.crop.trim().toLowerCase() &&
      c.state === (form.state.trim() || 'default') &&
      (c.season || '') === form.season.trim()
  );

  const ready = form.crop.trim().length >= 2 && Number(form.costPerAcreNgn) > 0;

  return (
    <Modal open onClose={onClose} title="Input cost per acre" size="md">
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Crop" required>
          <Input value={form.crop} onChange={set('crop')} placeholder="maize" />
        </Field>
        <Field label="State" hint="Leave empty to apply anywhere.">
          <Input value={form.state} onChange={set('state')} placeholder="Benue" />
        </Field>
        <Field label="Cost per acre" required hint="Naira.">
          <Input
            type="number"
            min="1"
            value={form.costPerAcreNgn}
            onChange={set('costPerAcreNgn')}
            placeholder="150000"
          />
        </Field>
        <Field label="Season" hint="Leave empty to apply to every season.">
          <Input value={form.season} onChange={set('season')} placeholder="2027 wet" />
        </Field>
        <div className="sm:col-span-2">
          <Field label="Where this figure came from" hint="The next person will want to know.">
            <Input value={form.source} onChange={set('source')} placeholder="NAERLS 2026 input survey" />
          </Field>
        </div>
      </div>

      {replacing && (
        <p className="mt-4 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-base text-slate-700">
          This replaces the existing figure of {formatNaira(replacing.costPerAcreNgn)}.
        </p>
      )}

      <div className="mt-5 flex justify-end gap-2">
        <Button variant="secondary" onClick={onClose}>
          Cancel
        </Button>
        <Button disabled={!ready} loading={save.isPending} onClick={() => save.mutate()}>
          Save cost
        </Button>
      </div>
    </Modal>
  );
}
