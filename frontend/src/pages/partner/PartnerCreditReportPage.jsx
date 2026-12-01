import { useMemo, useState } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  ArrowLeft, AlertTriangle, Download, MapPin, MapPinOff, Sprout,
  CheckCircle2, Circle, Clock, Wallet, ChevronRight,
} from 'lucide-react';
import api from '@/lib/api';
import { PageHeader } from '@/components/ui/PageHeader';
import { Card, Code, MetricCard, TierPill, Skeleton, StatusPill } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { FarmMap } from '@/components/ui/FarmMap';
import { LineChart, Line, ResponsiveContainer, XAxis, YAxis, Tooltip } from 'recharts';
import {
  farmList,
  farmerLandAcres,
  formatNaira,
  formatDate,
  formatNumber,
  formatScore,
  initials,
  primaryFarm,
  sumAmounts,
} from '@/lib/utils';

const TONNE_KG = 1000;

// Canonical value -> label maps, kept in step with the field app's
// mobile/src/core/api/domainConstants.ts so a farmer's soil type reads the same
// in the dashboard as in the app that captured it. The API returns the stored
// value (snake_case); an unknown value falls through to `cap()` rather than
// being replaced with an invented label, because soil_type and water_source are
// free TEXT server-side (the validator accepts any label so a slightly
// different option never 422s a farmer onboarding).
const SOIL_LABELS = {
  sandy: 'Sandy',
  lateritic_red_brown: 'Lateritic (Red/Brown)',
  forest: 'Forest',
  alluvial: 'Alluvial',
  hydromorphic_fadama: 'Hydromorphic (Fadama)',
};
const WATER_LABELS = {
  rain_fed: 'Rain-fed',
  river_stream: 'River / Stream',
  well: 'Well',
  borehole: 'Borehole',
  artificial_irrigation: 'Irrigation Canal',
  dam_reservoir: 'Dam / Reservoir',
  pond: 'Pond',
  other: 'Other',
};
const PRICE_CONTEXT_LABELS = {
  distress: 'Distress',
  market: 'Market',
  confirmed: 'Confirmed',
  pre_agreed: 'Pre-agreed',
};

export default function PartnerCreditReportPage({ type }) {
  const params = useParams();
  const navigate = useNavigate();
  const id = type === 'farmer' ? params.farmerId : params.cooperativeId;

  const { data: report, isLoading, isError, error } = useQuery({
    queryKey: ['partner-report', type, id],
    queryFn: () => api.get(`/partner/credit/${type === 'farmer' ? 'farmers' : 'cooperatives'}/${id}/report`),
    enabled: !!id,
  });

  if (isLoading) return <Skeleton className="h-64" />;
  // FIXED — a load failure rendered a bare "Report not available." with no
  // reason and no way back, and the farmer branch then dereferenced
  // report.subject on a partial response.
  const missing = type === 'farmer' ? !report?.subject : !report?.cooperative;
  if (isError || missing) {
    return (
      <Card padded>
        <p className="py-10 text-center text-smoke">
          {isError
            ? `Could not load this credit report${error?.message ? `: ${error.message}` : ''}.`
            : 'This credit report is not available to your organization.'}
        </p>
        <div className="flex justify-center">
          <Button variant="secondary" onClick={() => navigate(-1)}>Go back</Button>
        </div>
      </Card>
    );
  }

  return type === 'farmer'
    ? <FarmerProfile report={report} onBack={() => navigate(-1)} />
    : <CooperativeReport report={report} onBack={() => navigate(-1)} />;
}

/* ===========================================================================
 * FARMER PROFILE — rich, tabbed (design: Heabron_FarmerProfile_DesignFlow)
 * =========================================================================== */
export function FarmerProfile({ report, onBack, extraActions, backLabel = 'All farmers' }) {
  const f = report?.subject || {};
  // The primary farm, for the single-farm fields; acreage is summed below.
  const farm = primaryFarm(f);
  const landAcres = farmerLandAcres(f);
  const farms = farmList(f);
  const score = report?.score || {};
  const tier = score.credit_tier;

  const loans = Array.isArray(report?.financingHistory) ? report.financingHistory : [];
  // FIXED — repaymentHistory already excludes voided rows server-side, but the
  // filter is cheap and makes the intent explicit if that ever changes.
  const repayments = (Array.isArray(report?.repaymentHistory) ? report.repaymentHistory : []).filter((r) => !r.voided);

  const finishedLoans = loans.filter((l) => ['disbursed', 'completed'].includes(l.status));
  // FIXED — money was summed with float addition over NUMERIC(12,2) values,
  // which drifts (e.g. 150000.00000000003). sumAmounts accumulates in kobo.
  const totalDisbursed = sumAmounts(loans, 'disbursed_amount');
  const totalRepaid = sumAmounts(repayments, 'amount_paid');
  const repaymentRate = totalDisbursed > 0 ? Math.round((totalRepaid / totalDisbursed) * 100) : null;

  const productions = Array.isArray(report?.seasonalProductions) ? report.seasonalProductions : [];
  const marketRecords = Array.isArray(report?.marketAccess) ? report.marketAccess : [];
  /*
    Field notes are internal, and a partner's report does not carry them.

    `fieldNotes` is ABSENT from the partner response rather than empty, so
    presence of the key is what decides whether this page has a notes tab at
    all. An empty tab would tell a lender there were no observations, which
    is a claim about the farmer; no tab says the notes are not theirs to
    read, which is the truth.
  */
  const notesVisible = Array.isArray(report?.fieldNotes);
  const notes = notesVisible ? report.fieldNotes : [];

  /*
    SCORED, OR SIMPLY NOT ASSESSED YET?

    A farmer with no recorded season and no financing scores 0, and 0 falls
    into Grade D — so a record created yesterday was opening with the worst
    grade in the system and a red "At-Risk" banner, from no evidence at all.
    The server now says which of the two this is; the fallback repeats the
    same reasoning from the rows in hand, so the page is right on a deploy
    where the API is a version behind.
  */
  const unscored = report?.scoreStatus
    ? report.scoreStatus === 'unscored'
    : score.final_credit_score == null || (productions.length === 0 && loans.length === 0);

  // The matching flag is dropped for the same reason. Filtered rather than
  // trusted blindly: this page is also rendered against the older response.
  const riskFlags = (Array.isArray(report?.riskFlags) ? report.riskFlags : [])
    .filter((r) => !(unscored && r.type === 'low_tier'));

  /*
    THE TABS CARRY THEIR OWN COUNTS, AND THE PAGE OPENS ON ONE THAT HAS DATA.

    Four tabs that all said "nothing yet" was most of what this screen showed
    for a farmer early in their first season: the reviewer had to click each
    one to discover there was nothing behind any of them. The count is on the
    label, so where the evidence is can be read without clicking, and the
    first tab holding something is the one that opens.
  */
  const tabs = useMemo(() => [
    { key: 'cycles', label: 'Financing cycles', count: loans.length },
    { key: 'yield', label: 'Yield history', count: productions.length },
    { key: 'market', label: 'Market access', count: marketRecords.length },
    ...(notesVisible ? [{ key: 'notes', label: 'Field notes', count: notes.length }] : []),
  ], [loans.length, productions.length, marketRecords.length, notes.length, notesVisible]);

  const noActivity = tabs.every((t) => t.count === 0);
  const [chosenTab, setChosenTab] = useState(null);
  const tab = chosenTab ?? (tabs.find((t) => t.count > 0)?.key || 'cycles');

  const place = placeLabel(f.lga, f.state);
  const coordsOffshore = isOutsideNigeria(farm?.gps_lat, farm?.gps_lng);
  const verifiedSeasons = productions.filter((p) => p.verification_status === 'verified').length;

  return (
    <>
      <button type="button" onClick={onBack} className="mb-4 inline-flex items-center gap-2 text-sm text-smoke hover:text-ink">
        <ArrowLeft className="size-4" /> {backLabel}
      </button>

      {/*
        The heading says who and where; the identity card below owns the ID.

        The public ID used to lead this description AND sit under the avatar
        forty pixels further down, alongside the name in both places — two
        lines saying the same three things. The ID belongs with the photo,
        which is the part of the page a reader treats as the identity card,
        and `place` keeps the state from being printed twice over.
      */}
      <PageHeader
        title={f.full_name || 'Farmer'}
        description={[f.cooperatives?.name || 'Independent', place].filter(Boolean).join(' · ')}
        actions={<>{extraActions}<Button variant="secondary" className="no-print" onClick={() => window.print()}><Download className="size-4" /> Export PDF</Button></>}
      />

      {/*
        The flags run ALONGSIDE the heading rather than under it. As a stacked
        list this was a full-width card holding one short sentence, with two
        thirds of the row empty — the single emptiest thing on the page.
      */}
      {riskFlags.length > 0 && (
        <Card padded className="mb-6 border-red-200 bg-red-50/70">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <p className="inline-flex shrink-0 items-center gap-2 font-semibold text-red-900">
              <AlertTriangle className="size-4 text-red-600" /> Needs attention
            </p>
            <ul className="flex flex-1 flex-wrap items-center gap-2 text-sm text-red-800">
              {riskFlags.map((r, i) => (
                <li key={r.type || i} className="rounded-full border border-red-200 bg-white/70 px-2.5 py-1">
                  {r.message}
                </li>
              ))}
            </ul>
          </div>
        </Card>
      )}

      {/*
        IDENTITY ACROSS THE PAGE, NOT DOWN A 260px RAIL.

        Ten facts stacked in a narrow left column made this record three
        screens tall with the right-hand two thirds of every one of them
        empty — which is most of what "it doesn't look matured, some part are
        empty" was describing. The same ten facts read in four columns, the
        page opens with who this farmer is, and nothing below has to carry
        the width on its own.
      */}
      <Card className="mb-5">
        <div className="flex flex-col gap-6 sm:flex-row sm:items-start">
          <div className="flex shrink-0 flex-col items-center gap-2 text-center sm:w-[200px]">
            {f.farmer_photo_url ? (
              <img
                src={f.farmer_photo_url}
                alt=""
                className="size-[72px] rounded-full border-[3px] border-forest-500 object-cover"
                onError={(e) => { e.currentTarget.style.display = 'none'; e.currentTarget.nextElementSibling.style.display = 'grid'; }}
              />
            ) : null}
            <div
              className="grid size-[72px] place-items-center rounded-full border-[3px] border-forest-500 bg-forest-50 text-lead font-semibold text-forest-700"
              style={{ display: f.farmer_photo_url ? 'none' : 'grid' }}
            >
              {initials(f.full_name)}
            </div>
            {/*
              The farmer's public ID — `FM-LA-000006-1`.

              This line used to print the first eight characters of the row's
              UUID, which is what the review called "a shortened system hash
              standing in for an ID": meaningless to a farmer, unsayable over
              the phone, and not the identifier on their consent form or in
              the field app. `ID pending` covers the window between a record
              syncing and the server allocating its number.
            */}
            {f.public_id
              ? <Code value={f.public_id} />
              : <span className="text-meta text-smoke">ID pending</span>}
            {/* `tier` is suppressed where the farmer has not been assessed:
                TierPill renders its own "Not yet scored" for a null tier,
                rather than Grade D for an absence of evidence. */}
            <TierPill tier={unscored ? null : tier} />
          </div>

          <dl className="grid flex-1 gap-x-6 gap-y-4 border-t border-whisper/60 pt-5 sm:grid-cols-2 sm:border-l sm:border-t-0 sm:pl-6 sm:pt-0 lg:grid-cols-3 xl:grid-cols-5">
            <Fact label="Gender" value={cap(f.gender)} />
            <Fact label="Age" value={ageFromDob(f.date_of_birth)} />
            <Fact label="Phone" value={maskPhone(f.phone)} />
            <Fact label="State" value={f.state} />
            {/* The LGA is free text captured in the field, and agents
                routinely type the state into it, so this read "Surulere
                Lagos State" beside a State field already saying Lagos. */}
            <Fact label="LGA" value={lgaLabel(f.lga, f.state)} />
            <Fact label="Cooperative" value={f.cooperatives?.name || 'Independent'} />
            <Fact label="Member since" value={f.member_since ? formatDate(f.member_since) : '—'} />
            <Fact label="Seasons farmed" value={farm?.years_experience ? `${farm.years_experience} yrs` : '—'} />
            <Fact label="NIN" value={<VerifyMark ok={f.nin_verification_status === 'verified'} pending={f.nin_verification_status === 'pending'} />} />
            {/* bvn_verification_status defaults to 'pending' for every
                farmer, so this said "Pending" even when no BVN was ever
                collected. Show whether one is on file first. */}
            <Fact
              label="BVN"
              value={
                f.bvn
                  ? <VerifyMark ok={f.bvn_verification_status === 'verified'} pending={f.bvn_verification_status === 'pending'} label="Linked" />
                  : <span className="text-smoke">Not provided</span>
              }
            />
          </dl>
        </div>
      </Card>

      {/* THE ASSESSMENT — the three cards a lender reads first, across the
          full width rather than squeezed into one half of it. */}
      <div className="mb-5 grid gap-5 lg:grid-cols-3">
        <CreditScoreCard score={score} unscored={unscored} trend={report?.trend} />
        <FinancingSummaryCard
          totalDisbursed={totalDisbursed}
          totalRepaid={totalRepaid}
          repaymentRate={repaymentRate}
          cyclesCompleted={finishedLoans.length}
          loanCount={loans.length}
          score={score}
        />
        <VerificationCard
          ninVerified={f.nin_verification_status === 'verified'}
          boundaryWalked={!!farm?.gps_mapped && !coordsOffshore}
          coordsOffshore={coordsOffshore}
          verifiedSeasons={verifiedSeasons}
          seasonCount={productions.length}
          cycleCount={finishedLoans.length}
          updatedAt={f.updated_at}
        />
      </div>

      {/* THE EVIDENCE. minmax(0,1fr) rather than 1fr: the cycle and offtake
          tables scroll horizontally, and a bare 1fr track is sized by its
          content, so a wide table stretched the grid and pushed the whole
          page sideways. */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-[340px_minmax(0,1fr)]">
        <div className="space-y-5">
          <Card>
            <h3 className="font-semibold text-ink mb-3 flex items-center gap-2"><Sprout className="size-4 text-forest-500" /> Farm details</h3>
            <dl className="text-sm divide-y divide-whisper/50">
              {/*
                Summed across every farm. This was one plot's acreage, which
                contradicted the production score printed beside it — the
                score divides by the farmer's whole land.
              */}
              {/*
                `> 0`, not `!= null`. A farm recorded with no size sums to
                zero, and "0.00 acres" printed next to "1 plot · GPS mapped"
                asserts a farm of no land — which is a different claim from
                "nobody has measured it yet", and the one a lender would take
                at face value.
              */}
              <Row
                label="Total acreage"
                value={
                  landAcres > 0
                    ? `${formatScore(landAcres, 2)} acres${farms.length > 1 ? ` across ${farms.length} farms` : ''}`
                    : farms.length > 0
                      ? <span className="font-normal text-smoke">Not measured</span>
                      : '—'
                }
              />
              <Row label="Primary crop" value={cap(farm?.crop_type) || cap(f.cooperatives?.primary_crop)} />
              <Row label="Secondary crops" value={(farm?.secondary_crops || []).map(cap).join(', ') || '—'} />
              {/* Not a plain tick when the coordinates land abroad: a green
                  "Mapped" directly above a warning that the position is in
                  another country is the page contradicting itself. */}
              <Row
                label="GPS mapped"
                value={
                  coordsOffshore
                    ? <span className="inline-flex items-center gap-1 font-medium text-harvest-700"><MapPinOff className="size-3.5" /> Needs re-walking</span>
                    : <VerifyMark ok={!!farm?.gps_mapped} label="Mapped" />
                }
              />
              <Row label="Plot count" value={farm?.plot_count ? `${farm.plot_count} plot${farm.plot_count > 1 ? 's' : ''}` : '—'} />
              {/* FIXED — printed the stored value verbatim, so
                  'hydromorphic_fadama' / 'rain_fed' leaked to the screen.
                  Mapped value -> label, falling back to a title-cased value
                  because these two columns are free text server-side. */}
              <Row label="Soil type" value={SOIL_LABELS[farm?.soil_type] || cap(farm?.soil_type)} />
              <Row label="Water source" value={WATER_LABELS[farm?.water_source] || cap(farm?.water_source)} />
            </dl>
            <div className="mt-4 rounded-xl overflow-hidden border border-whisper bg-bone/60">
              {/*
                Three states, not two. Exact farm coordinates are withheld
                from partner-facing responses — a farm boundary is as
                identifying as a home address, and the consent a farmer gives
                covers their data being used for scoring, not their land being
                locatable by anyone with a partner login.

                So a mapped farm with no coordinates must NOT fall through to
                "not yet GPS-mapped": that would tell a lender the boundary
                was never walked when it was, and the mapped status is part of
                what the verification score is built on.
              */}
              {farm?.gps_lat && farm?.gps_lng && !coordsOffshore ? (
                <FarmMap lat={Number(farm.gps_lat)} lng={Number(farm.gps_lng)} label={place} height={170} />
              ) : coordsOffshore ? (
                /*
                  A FARM THAT PLOTS IN ANOTHER COUNTRY IS A FINDING, NOT A MAP.

                  This record said "Surulere, Lagos" and drew a pin in Accra.
                  The embed does what it is given, so a swapped pair or a
                  handset that never got a fix produced a confident map of
                  the wrong country under a verified address — the worst way
                  for a credit file to be wrong, because it looks checked.
                  Outside Nigeria the coordinates are shown as the suspect
                  data they are and the reviewer is told to re-walk it.
                */
                <div className="grid min-h-[170px] place-items-center bg-harvest-50/60 p-4 text-center">
                  <div>
                    <MapPinOff className="mx-auto mb-1.5 size-5 text-harvest-600" />
                    <p className="text-sm font-medium text-harvest-800">Recorded position is outside Nigeria</p>
                    <p className="mt-0.5 text-meta text-smoke">
                      {Number(farm.gps_lat).toFixed(5)}, {Number(farm.gps_lng).toFixed(5)}
                      {place ? ` · recorded as ${place}` : ''}
                    </p>
                    <p className="mt-1 text-meta text-harvest-700">The boundary needs re-walking before this is used.</p>
                  </div>
                </div>
              ) : (
                <div className="grid min-h-[140px] place-items-center p-4 text-center">
                  <div className="text-xs text-smoke">
                    <MapPin className="mx-auto mb-1 size-5 text-forest-400" />
                    {farm?.gps_mapped
                      ? 'Boundary walked and verified — exact location withheld'
                      : 'Farm not yet GPS-mapped'}
                    {place && <div className="mt-0.5">{place}</div>}
                  </div>
                </div>
              )}
            </div>
          </Card>

        </div>

        <div className="space-y-5">
          {/*
            A RECORD WITH NO HISTORY SAYS SO ONCE.

            Four tabs over four "nothing yet" messages was furniture standing
            in for content, and it was most of this screen for a farmer in
            their first season. With nothing behind any tab the strip is not
            drawn at all and the panel says what is outstanding instead —
            which is the actual answer to "why is this page empty".
          */}
          {noActivity ? (
            <Card>
              <h3 className="font-semibold text-ink">No activity on this record yet</h3>
              <p className="mt-1 max-w-[62ch] text-sm text-slate-600">
                The farmer is onboarded, but nothing has been captured against this record
                yet. It stays unscored until a season or a financing cycle is recorded —
                these are what a field agent adds next.
              </p>
              <ul className="mt-4 grid gap-2 sm:grid-cols-2">
                <OutstandingItem label="Seasonal production" hint="Crop, inputs and harvest for a season" />
                <OutstandingItem label="Market access" hint="Who buys the produce, and at what price" />
                <OutstandingItem label="Financing cycle" hint="Created when a request is approved and disbursed" />
                {notesVisible && (
                  <OutstandingItem label="Field notes" hint="Added by the field agent on a visit" />
                )}
              </ul>
            </Card>
          ) : (
            <Card padded={false}>
              <div className="flex overflow-x-auto border-b border-whisper/60 px-2">
                {tabs.map((t) => (
                  <button type="button"
                    key={t.key}
                    onClick={() => setChosenTab(t.key)}
                    aria-current={tab === t.key ? 'true' : undefined}
                    className={`-mb-px flex items-center gap-1.5 whitespace-nowrap border-b-2 px-4 py-3 text-sm font-medium transition-colors ${
                      tab === t.key ? 'border-forest-500 font-semibold text-forest-700' : 'border-transparent text-smoke hover:text-ink'
                    }`}
                  >
                    {t.label}
                    {/* The count on the label, so an empty tab does not have
                        to be opened to discover that it is empty. */}
                    <span className={`rounded-full px-1.5 py-0.5 text-[11px] tabular ${
                      t.count === 0 ? 'bg-bone text-slate-400' : tab === t.key ? 'bg-forest-100 text-forest-700' : 'bg-bone text-smoke'
                    }`}>
                      {t.count}
                    </span>
                  </button>
                ))}
              </div>
              <div className="p-5">
                {tab === 'cycles' && <CyclesTab loans={loans} repayments={repayments} />}
                {tab === 'yield' && <YieldTab productions={productions} />}
                {tab === 'market' && <MarketTab records={marketRecords} />}
                {tab === 'notes' && <NotesTab notes={notes} />}
              </div>
            </Card>
          )}
        </div>
      </div>
    </>
  );
}

/* ---------- score card (Yield 60 / Repayment 40) ---------- */
function CreditScoreCard({ score = {}, unscored = false, trend }) {
  /*
    THE SCORE'S OWN HISTORY, WHICH THE REPORT WAS ALREADY FETCHING.

    `credit_score_history` comes back on every one of these responses and
    nothing on the farmer's page drew it — the number was presented as though
    it had always been what it is. Where the score came from matters more
    than where it stands: 78 on the way up and 78 on the way down are two
    different farmers. Non-numeric rows are dropped (a NULL final_score
    produced a NaN that broke the whole line on the cooperative chart), and
    one point is not a trend, so the line needs two.
  */
  const history = (Array.isArray(trend) ? trend : [])
    .map((h, i) => ({ i, score: Number(h.final_score) }))
    .filter((p) => Number.isFinite(p.score));
  const showTrend = !unscored && history.length >= 2;
  const movement = showTrend
    ? Math.round((history[history.length - 1].score - history[0].score) * 10) / 10
    : null;

  // FIXED — an unscored farmer has no credit_scores row at all, so this card
  // drew a confident "0 out of 100" ring. Distinguish "no score yet" from a
  // genuine zero.
  //
  // `unscored` extends that to the other half of the same problem: a farmer
  // WITH a row, scored 0 off no evidence at all. The breakdown is withheld
  // there too — three zeroes under a ring reads as a damning assessment, and
  // nothing has been assessed.
  const hasScore = !unscored
    && score.final_credit_score != null
    && Number.isFinite(Number(score.final_credit_score));
  const final = Number(score.final_credit_score || 0);
  const yieldPts = Number(score.production_score || 0);
  const repayPts = Number(score.repayment_score || 0);
  const pct = hasScore ? Math.max(0, Math.min(final, 100)) : 0;
  const dash = 2 * Math.PI * 42;
  return (
    <Card>
      <p className="section-title mb-1">Heabron credit score</p>
      <div className="flex items-center gap-5">
        <div className="relative size-[96px] shrink-0">
          <svg viewBox="0 0 100 100" className="size-full -rotate-90">
            <circle cx="50" cy="50" r="42" fill="none" stroke="#F0EDE6" strokeWidth="9" />
            {hasScore && (
              <circle cx="50" cy="50" r="42" fill="none" stroke="#2C6B47" strokeWidth="9" strokeLinecap="round"
                strokeDasharray={dash} strokeDashoffset={dash - (dash * pct) / 100} />
            )}
          </svg>
          <div className="absolute inset-0 grid place-items-center text-center">
            <div>
              <div className="font-display text-2xl font-bold leading-none text-forest-700">{hasScore ? final.toFixed(0) : '—'}</div>
              <div className="text-[9px] text-smoke">out of 100</div>
            </div>
          </div>
        </div>

        {hasScore ? (
          <div className="flex-1 space-y-2.5">
            <BreakdownRow label="Yield performance" value={yieldPts} max={60} />
            <BreakdownRow label="Repayment" value={repayPts} max={40} />
            {/* The repayment sub-scores, named. These read "Rate /25", "Time
                /10", "Def /5" — abbreviations of a spec nobody looking at
                this page has in front of them. */}
            <div className="grid grid-cols-3 gap-2 pt-1">
              <MiniStat label="On-time rate" value={score.repayment_rate_score} max={25} />
              <MiniStat label="Timeliness" value={score.timeliness_score} max={10} />
              <MiniStat label="Defaults" value={score.default_history_score} max={5} />
            </div>
          </div>
        ) : (
          <div className="flex-1">
            <p className="text-sm font-semibold text-ink">Not yet scored</p>
            <p className="mt-1 text-sm text-slate-600">
              A score needs a recorded season or a financing cycle. Nothing has been
              captured against this farmer yet, so no grade has been assigned.
            </p>
          </div>
        )}
      </div>
      {hasScore && (
        <p className="mt-3 text-sm font-semibold text-forest-700">
          {tierLabel(score.credit_tier)}{score.is_first_cycle ? ' · First cycle' : ''}
        </p>
      )}

      {showTrend && (
        <div className="mt-3 border-t border-whisper/60 pt-3">
          <div className="flex items-baseline justify-between">
            <p className="text-meta text-smoke">Score over {history.length} calculations</p>
            <p className={`text-meta font-semibold ${
              movement > 0 ? 'text-forest-700' : movement < 0 ? 'text-red-700' : 'text-smoke'
            }`}>
              {movement > 0 ? '+' : ''}{movement} since first
            </p>
          </div>
          <div className="mt-1.5 h-[54px]">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={history} margin={{ top: 4, right: 4, bottom: 0, left: 4 }}>
                {/* The axis is hidden but its domain is not 0-100: a score
                    moving 72 -> 78 is invisible on a full-height axis, and
                    the movement is the thing this line is here to show. */}
                <YAxis hide domain={['dataMin - 4', 'dataMax + 4']} />
                <XAxis dataKey="i" hide />
                <Tooltip
                  cursor={{ stroke: '#C9D4CD' }}
                  formatter={(v) => [`${v}`, 'Score']}
                  labelFormatter={(i) => `Calculation ${i + 1}`}
                  contentStyle={{ fontSize: 12, borderRadius: 10, border: '1px solid #E4E7E5' }}
                />
                <Line type="monotone" dataKey="score" stroke="#2C6B47" strokeWidth={2} dot={false} isAnimationActive={false} />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </div>
      )}
    </Card>
  );
}

function FinancingSummaryCard({ totalDisbursed, totalRepaid, repaymentRate, cyclesCompleted, loanCount = 0, score = {} }) {
  /*
    A farmer who has never borrowed got four boxes reading ₦0, ₦0, — and 0.
    Four zeroes is a statement about a farmer's repayment, and there is
    nothing here to make a statement about: they have not borrowed. The card
    says that once, in words, and the recommended limit — which is the one
    figure that IS meaningful before a first loan — still shows if there is
    one.
  */
  if (loanCount === 0) {
    return (
      <Card>
        <p className="section-title mb-1">Financing summary</p>
        <p className="mt-2 text-sm font-semibold text-ink">No financing yet</p>
        <p className="mt-1 text-sm text-slate-600">
          Nothing has been disbursed to this farmer, so there is no repayment record to show.
        </p>
        {Number(score.recommended_loan_max || 0) > 0 && (
          <div className="mt-3 rounded-xl border border-forest-100 bg-forest-50 p-3">
            <p className="flex items-center gap-1.5 text-meta font-semibold text-forest-700">
              <Wallet className="size-3.5" /> Recommended loan limit
            </p>
            <p className="mt-0.5 font-display text-lg font-bold text-forest-800">
              {formatNaira(score.recommended_loan_min)} — {formatNaira(score.recommended_loan_max)}
            </p>
            {score.recommended_loan_reason && <p className="mt-0.5 text-meta text-smoke">{score.recommended_loan_reason}</p>}
          </div>
        )}
      </Card>
    );
  }
  return (
    <Card>
      <p className="section-title mb-1">Financing summary</p>
      <div className="grid grid-cols-2 gap-3 mt-2">
        <StatBox label="Total disbursed" value={formatNaira(totalDisbursed)} />
        <StatBox label="Total repaid" value={formatNaira(totalRepaid)} />
        <StatBox label="Repayment rate" value={repaymentRate != null ? `${repaymentRate}%` : '—'} tone={repaymentRate === 100 ? 'green' : 'default'} />
        <StatBox label="Cycles completed" value={formatNumber(cyclesCompleted)} />
      </div>
      {Number(score.recommended_loan_max || 0) > 0 && (
        <div className="mt-3 rounded-xl bg-forest-50 border border-forest-100 p-3">
          <p className="text-meta font-semibold text-forest-700 flex items-center gap-1.5">
            <Wallet className="size-3.5" /> Recommended loan limit
          </p>
          <p className="font-display text-lg font-bold text-forest-800 mt-0.5">
            {formatNaira(score.recommended_loan_min)} — {formatNaira(score.recommended_loan_max)}
          </p>
          {score.recommended_loan_reason && <p className="text-meta text-smoke mt-0.5">{score.recommended_loan_reason}</p>}
        </div>
      )}
    </Card>
  );
}

/**
 * WHAT HAS BEEN VERIFIED, AND WHAT HAS NOT.
 *
 * This was five grey pills reading "NIN verified", "Yield verified", "0
 * cycles done" — with no way to tell a claim from a label. Grey meant "not
 * yet" and green meant "done", and nothing on the card said so, so a chip
 * reading "Yield verified" on a farmer with no verified yield was indis-
 * tinguishable from one on a farmer who had three. Each line now states its
 * own answer in full, and the mark beside it only repeats what the words
 * already say.
 */
function VerificationCard({
  ninVerified, boundaryWalked, coordsOffshore,
  verifiedSeasons = 0, seasonCount = 0, cycleCount = 0, updatedAt,
}) {
  const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
  return (
    <Card>
      <p className="section-title mb-3">Verification</p>
      <ul className="space-y-2.5">
        <QualityRow ok={ninVerified} done="Identity verified against NIN" todo="NIN not verified yet" />
        <QualityRow
          ok={boundaryWalked}
          done="Farm boundary walked"
          todo={coordsOffshore ? 'Boundary recorded outside Nigeria' : 'Boundary not walked yet'}
        />
        <QualityRow
          ok={verifiedSeasons > 0}
          done={`${plural(verifiedSeasons, 'season')} verified`}
          todo={seasonCount > 0 ? `${plural(seasonCount, 'season')} awaiting verification` : 'No seasons recorded yet'}
        />
        <QualityRow
          ok={cycleCount > 0}
          done={`${plural(cycleCount, 'financing cycle')} on record`}
          todo="No financing cycles yet"
        />
      </ul>
      <p className="mt-3 border-t border-whisper/60 pt-2.5 text-meta text-smoke">
        Record last updated {formatDate(updatedAt)}
      </p>
    </Card>
  );
}

/* ---------- tabs ---------- */
function CyclesTab({ loans = [], repayments = [] }) {
  if (loans.length === 0) return <Empty>No financing cycles yet.</Empty>;
  // Sum in integer kobo so repeated additions of NUMERIC(12,2) don't drift.
  const repaidByLoan = repayments.reduce((m, r) => {
    const kobo = Math.round((Number(r.amount_paid) || 0) * 100);
    m[r.financing_request_id] = (m[r.financing_request_id] || 0) + kobo;
    return m;
  }, {});
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead><tr className="text-left text-xs uppercase text-smoke border-b border-whisper/60">
          <th className="py-2 pr-4">Cycle</th><th className="py-2 pr-4">Season</th><th className="py-2 pr-4">Disbursed</th>
          <th className="py-2 pr-4">Repaid</th><th className="py-2 pr-4">Rate</th><th className="py-2 pr-4">Status</th>
        </tr></thead>
        <tbody>
          {loans.slice().reverse().map((l, i) => {
            const disbursed = Number(l.disbursed_amount || l.approved_amount || 0);
            const repaid = (repaidByLoan[l.id] || 0) / 100;
            const rate = disbursed > 0 ? Math.round((repaid / disbursed) * 100) : 0;
            return (
              <tr key={l.id} className="border-b border-whisper/40 last:border-0">
                <td className="py-2.5 pr-4 font-medium">Cycle {l.cycle_number || i + 1}</td>
                <td className="py-2.5 pr-4 text-smoke">{cap(l.season) || formatDate(l.created_at)}</td>
                <td className="py-2.5 pr-4 font-semibold">{disbursed ? formatNaira(disbursed) : '—'}</td>
                <td className="py-2.5 pr-4">{repaid ? formatNaira(repaid) : '—'}</td>
                <td className="py-2.5 pr-4 font-semibold text-forest-700">{disbursed ? `${rate}%` : '—'}</td>
                <td className="py-2.5 pr-4"><StatusPill status={l.status} /></td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function YieldTab({ productions = [] }) {
  if (productions.length === 0) return <Empty>No seasonal yield records yet.</Empty>;
  const withYield = productions.filter((p) => p.actual_yield_tonnes != null);
  // FIXED — `Math.max(...list, 1)` spread an unbounded array (a farmer with
  // hundreds of seasons can blow the argument limit) and a NaN entry poisoned
  // the max, making every bar width NaN%. Reduce and filter instead.
  const maxKg = withYield.reduce((max, p) => {
    const kg = Number(p.actual_yield_tonnes) * TONNE_KG;
    return Number.isFinite(kg) && kg > max ? kg : max;
  }, 1);
  const avgAch = withYield.length
    ? (withYield.reduce((s, p) => s + (Number(p.yield_achievement_rate) || 0), 0) / withYield.length) * 100
    : null;
  // The API orders seasons newest-first (expected_harvest_date desc), so the
  // "latest season" is the FIRST row, not the last.
  const latest = productions[0];
  return (
    <div className="grid md:grid-cols-2 gap-6">
      <div>
        {/*
          ONE ROW PER SEASON, WITH WHAT WAS GROWN AND ON HOW MUCH LAND.

          This was a list of bars: season name and yield, and nothing else.
          Crop, farm size and verification appeared only for the newest
          season, in the panel on the right — so a reviewer asking the
          obvious question of a credit file, "what has this farmer grown
          over the last three years and did it check out", could see the
          tonnage move but not what the tonnage was, on how much land, or
          whether anybody had confirmed it.

          The bar is kept as a column: the shape of the record is worth
          seeing at a glance, and it costs one cell.
        */}
        <p className="text-xs uppercase text-smoke mb-3">Season by season</p>
        <div className="-mx-1 overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-whisper/60 text-left text-xs uppercase text-smoke">
                <th className="py-2 pr-3 font-medium">Season</th>
                <th className="py-2 pr-3 font-medium">Crop</th>
                <th className="py-2 pr-3 text-right font-medium">Land</th>
                <th className="py-2 pr-3 text-right font-medium">Yield</th>
                <th className="py-2 font-medium">Status</th>
              </tr>
            </thead>
            <tbody>
              {productions.map((p) => {
                const kg = Number(p.actual_yield_tonnes || 0) * TONNE_KG;
                const acres = Number(p.farm_size_acres);
                return (
                  <tr key={p.id} className="border-b border-whisper/40 align-top last:border-0">
                    <td className="py-2.5 pr-3">
                      <p className="font-medium text-ink">
                        {p.season || formatDate(p.expected_harvest_date) || '—'}
                      </p>
                      {/* The bar the old view was made of, kept as a sense
                          of scale against the farmer's own best season. */}
                      {p.actual_yield_tonnes != null && (
                        <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-bone">
                          <div
                            className="h-full bg-forest-500"
                            style={{ width: `${Math.max(2, Math.min(100, (kg / maxKg) * 100))}%` }}
                          />
                        </div>
                      )}
                    </td>
                    <td className="py-2.5 pr-3">{cap(p.crop) || '—'}</td>
                    <td className="py-2.5 pr-3 text-right tabular">
                      {/* `> 0`, not `!= null`: a season recorded with no
                          land is not a season farmed on no land. */}
                      {acres > 0 ? `${formatScore(acres, 2)} ac` : <span className="text-slate-400">—</span>}
                    </td>
                    <td className="py-2.5 pr-3 text-right tabular">
                      {p.actual_yield_tonnes != null ? (
                        <>
                          <span className="font-medium text-ink">{formatNumber(kg)} kg</span>
                          {p.yield_achievement_rate != null && (
                            <span className="block text-meta text-smoke">
                              {Math.round(Number(p.yield_achievement_rate) * 100)}% of expected
                            </span>
                          )}
                        </>
                      ) : (
                        <span className="text-slate-400">Not harvested</span>
                      )}
                    </td>
                    <td className="py-2.5"><StatusPill status={p.verification_status} /></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <div className="mt-4 rounded-xl bg-bone/70 p-3 text-sm space-y-1">
          <KV label="Seasons reported" value={withYield.length} />
          <KV label="Avg achievement" value={avgAch != null ? `${avgAch.toFixed(0)}%` : '—'} tone={avgAch != null && avgAch >= 90 ? 'green' : 'default'} />
          <KV label="Verified seasons" value={productions.filter((p) => p.verification_status === 'verified').length} />
        </div>
      </div>
      <div>
        <p className="text-xs uppercase text-smoke mb-3">Latest season inputs</p>
        {!latest ? <Empty>No data.</Empty> : (
          <dl className="text-sm divide-y divide-whisper/50">
            <Row label="Crop" value={cap(latest.crop)} />
            <Row label="Seed type" value={latest.seed_type || '—'} />
            <Row label="Fertilizer" value={latest.fertilizer_used || '—'} />
            <Row label="Herbicide" value={latest.herbicide_used == null ? '—' : latest.herbicide_used ? 'Yes' : 'No'} />
            <Row label="Post-harvest storage" value={latest.post_harvest_storage || '—'} />
            <Row label="Est. farm income" value={latest.estimated_farm_income != null ? formatNaira(latest.estimated_farm_income) : '—'} />
            <Row label="Verification" value={<StatusPill status={latest.verification_status} />} />
          </dl>
        )}
        {latest && <EvidenceGallery production={latest} />}
      </div>
    </div>
  );
}

function EvidenceGallery({ production }) {
  const imgs = [
    ...(Array.isArray(production.harvest_photo_urls) ? production.harvest_photo_urls.map((u) => ({ u, label: 'Harvest' })) : []),
    ...(production.warehouse_receipt_url ? [{ u: production.warehouse_receipt_url, label: 'Warehouse receipt' }] : []),
    ...(production.buyer_receipt_url ? [{ u: production.buyer_receipt_url, label: 'Buyer receipt' }] : []),
    ...(production.agent_signature_url ? [{ u: production.agent_signature_url, label: 'Agent signature' }] : []),
  ].filter((x) => x.u);
  if (imgs.length === 0) return null;
  return (
    <div className="mt-4">
      <p className="text-xs uppercase text-smoke mb-2">Verification evidence</p>
      <div className="grid grid-cols-3 gap-2">
        {imgs.map((img, i) => (
          <a key={i} href={img.u} target="_blank" rel="noreferrer" className="block group" title={img.label}>
            <img
              src={img.u}
              alt={img.label}
              className="w-full h-20 object-cover rounded-lg border border-whisper group-hover:opacity-90"
              onError={(e) => { e.currentTarget.parentElement.style.display = 'none'; }}
            />
            <span className="block text-[10px] text-smoke mt-0.5 truncate">{img.label}</span>
          </a>
        ))}
      </div>
    </div>
  );
}

function MarketTab({ records = [] }) {
  if (records.length === 0) return <Empty>No offtake history recorded yet.</Empty>;
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead><tr className="text-left text-xs uppercase text-smoke border-b border-whisper/60">
          <th className="py-2 pr-4">Year</th><th className="py-2 pr-4">Buyer</th><th className="py-2 pr-4">Price / ton</th>
          <th className="py-2 pr-4">Context</th><th className="py-2 pr-4">Confirmed</th>
        </tr></thead>
        <tbody>
          {records.map((m) => (
            <tr key={m.id} className="border-b border-whisper/40 last:border-0">
              <td className="py-2.5 pr-4 font-medium">{m.season_year || '—'}</td>
              <td className="py-2.5 pr-4">{m.buyer_name || '—'}</td>
              <td className="py-2.5 pr-4 font-semibold">{m.price_per_ton != null ? formatNaira(m.price_per_ton) : '—'}</td>
              {/* FIXED — printed the raw enum, and only replaced the first
                  underscore ('pre_agreed' -> 'pre agreed'). */}
              <td className="py-2.5 pr-4 text-smoke">{PRICE_CONTEXT_LABELS[m.price_context] || cap(m.price_context) || '—'}</td>
              <td className="py-2.5 pr-4">{m.is_confirmed ? <span className="text-forest-600 font-medium">✓ Yes</span> : '—'}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function NotesTab({ notes = [] }) {
  if (notes.length === 0) return <Empty>No field notes yet.</Empty>;
  return (
    <ol className="relative border-l-2 border-whisper/70 ml-2 space-y-5">
      {notes.map((n) => (
        <li key={n.id} className="ml-5 relative">
          {/* FIXED — these used bg-gold-500 / bg-gold-50 / text-gold-700, but
              there is no `gold` colour in tailwind.config.js (the accent scale
              is `harvest`). Tailwind emitted nothing for them, so an "amber"
              field note rendered with no dot colour and an unstyled tag.
              field_notes.tag_variant is 'green' | 'amber' | 'neutral'. */}
          <span className={`absolute -left-[27px] top-1 size-3 rounded-full ${
            n.tag_variant === 'amber' ? 'bg-harvest-400' : n.tag_variant === 'neutral' ? 'bg-smoke' : 'bg-forest-500'
          }`} />
          <div className="flex items-center gap-2 flex-wrap">
            <p className="font-semibold text-ink text-sm">{n.title || cap(n.note_type)}</p>
            {n.tag_label && (
              <span className={`text-meta px-2 py-0.5 rounded-full ${
                n.tag_variant === 'amber' ? 'bg-harvest-50 text-harvest-700'
                  : n.tag_variant === 'neutral' ? 'bg-bone text-smoke'
                  : 'bg-forest-50 text-forest-700'
              }`}>{n.tag_label}</span>
            )}
          </div>
          <p className="text-meta text-smoke">{formatDate(n.event_date)}</p>
          {n.body && <p className="text-sm text-ink/80 mt-1 leading-relaxed">{n.body}</p>}
        </li>
      ))}
    </ol>
  );
}

/* ---------- small shared bits ---------- */
function Row({ label, value }) {
  return (
    <div className="flex items-center justify-between py-2 gap-3">
      <dt className="text-smoke">{label}</dt>
      <dd className="font-medium text-ink text-right">{value || '—'}</dd>
    </div>
  );
}
/** One labelled fact in the identity banner: label above, value below. */
function Fact({ label, value }) {
  const empty = value === null || value === undefined || value === '' || value === '—';
  return (
    <div className="min-w-0">
      <dt className="text-meta text-smoke">{label}</dt>
      <dd className={`truncate text-sm font-medium ${empty ? 'text-slate-400' : 'text-ink'}`}>
        {empty ? 'Not recorded' : value}
      </dd>
    </div>
  );
}
function KV({ label, value, tone }) {
  return (
    <div className="flex justify-between">
      <span className="text-smoke">{label}</span>
      <span className={`font-semibold ${tone === 'green' ? 'text-forest-600' : 'text-ink'}`}>{value}</span>
    </div>
  );
}
function MiniStat({ label, value, max }) {
  return (
    <div className="rounded-lg bg-bone/70 px-1 py-1.5 text-center">
      {/* FIXED — printed a hard "0" for a missing sub-score, which reads as a
          real zero rather than "no data". */}
      <div className="text-sm font-semibold tabular text-ink">
        {formatScore(value, 0)}
        {max != null && value != null && <span className="font-normal text-smoke"> / {max}</span>}
      </div>
      <div className="text-[10px] leading-tight text-smoke">{label}</div>
    </div>
  );
}
function StatBox({ label, value, tone }) {
  return (
    <div className={`rounded-xl p-3 text-center ${tone === 'green' ? 'bg-forest-50' : 'bg-bone/70'}`}>
      <div className={`font-display text-base font-bold ${tone === 'green' ? 'text-forest-700' : 'text-ink'}`}>{value}</div>
      <div className="text-meta text-smoke mt-0.5">{label}</div>
    </div>
  );
}
function VerifyMark({ ok, pending, label }) {
  if (ok) return <span className="text-forest-600 font-medium inline-flex items-center gap-1"><CheckCircle2 className="size-3.5" /> {label || 'Verified'}</span>;
  if (pending) return <span className="text-harvest-700 inline-flex items-center gap-1"><Clock className="size-3.5" /> Pending</span>;
  return <span className="text-smoke">—</span>;
}
/**
 * One verification fact, stating its own answer.
 *
 * The mark is never the only carrier of the outcome: `done` and `todo` are
 * different sentences, so the row is unambiguous in a print-out, in greyscale
 * and to someone who does not see the two colours apart.
 */
function QualityRow({ ok, done, todo }) {
  return (
    <li className="flex items-start gap-2 text-sm">
      {ok
        ? <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-forest-600" />
        : <Circle className="mt-0.5 size-4 shrink-0 text-slate-300" />}
      <span className={ok ? 'text-ink' : 'text-slate-500'}>{ok ? done : todo}</span>
    </li>
  );
}

/** Something not captured yet, on a record with no activity. */
function OutstandingItem({ label, hint }) {
  return (
    <li className="rounded-xl border border-whisper bg-bone/50 px-3 py-2">
      <p className="text-sm font-medium text-ink">{label}</p>
      <p className="text-meta text-smoke">{hint}</p>
    </li>
  );
}
function BreakdownRow({ label, value, max }) {
  const v = Number(value || 0);
  const pct = (v / max) * 100;
  return (
    <div>
      <div className="flex items-center justify-between text-sm mb-1">
        <span className="text-smoke text-xs">{label}</span>
        <span className="tabular font-semibold text-ink">{v.toFixed(0)} / {max}</span>
      </div>
      <div className="h-1.5 bg-bone rounded-full overflow-hidden">
        <div className="h-full bg-forest-500" style={{ width: `${Math.min(pct, 100)}%` }} />
      </div>
    </div>
  );
}
function Empty({ children }) {
  return <p className="text-sm text-smoke py-8 text-center">{children}</p>;
}
function cap(s) {
  if (s === null || s === undefined || s === '') return '';
  return String(s).replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
}
function tierLabel(t) {
  return { A: 'Grade A', B: 'Grade B', C: 'Grade C', D: 'Grade D' }[t] || 'Not yet scored';
}
/**
 * The LGA with the state taken off the end of it.
 *
 * `lga` is free text typed in the field, and "Surulere Lagos State" is what
 * gets typed. Printed beside a State row already reading Lagos, and joined
 * with it for the location line, that gave "Surulere Lagos State, Lagos".
 *
 * Only a trailing match is removed, so "Lagos Island" — a real LGA that
 * begins with its state's name — survives intact.
 */
function lgaLabel(lga, state) {
  const s = String(state || '').trim().replace(/\s+state$/i, '');
  let l = String(lga || '').trim().replace(/\s+state$/i, '');
  if (s && l.toLowerCase().endsWith(s.toLowerCase())) {
    l = l.slice(0, -s.length).replace(/[,\s]+$/, '');
  }
  return l;
}

/** "Surulere, Lagos" — the one line that says where a farm is. */
function placeLabel(lga, state) {
  const s = String(state || '').trim().replace(/\s+state$/i, '');
  return [lgaLabel(lga, state), s].filter(Boolean).join(', ');
}

/**
 * Does this pair of coordinates fall outside Nigeria?
 *
 * Nigeria's extent, with a degree of slack at each edge. A farm recorded
 * outside it is not a map to be drawn — it is a swapped lat/lng pair, a
 * handset that never got a fix, or a record captured somewhere else, and in
 * every one of those cases a confident pin under a verified address is worse
 * than no pin at all.
 *
 * `false` for a missing or unreadable pair: that is a separate state with its
 * own message, and this function must not claim a farm is abroad because its
 * coordinates are absent.
 */
function isOutsideNigeria(rawLat, rawLng) {
  if (rawLat == null || rawLng == null || rawLat === '' || rawLng === '') return false;
  const lat = Number(rawLat);
  const lng = Number(rawLng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return false;
  return lat < 3.9 || lat > 14.1 || lng < 2.5 || lng > 14.8;
}

function maskPhone(p) {
  // FIXED — assumed a string; a numeric phone from an import threw on .slice.
  if (!p) return '—';
  const s = String(p);
  return s.length > 6 ? `${s.slice(0, 6)} *** ${s.slice(-4)}` : s;
}
function ageFromDob(dob) {
  if (!dob) return '—';
  const d = new Date(dob);
  if (Number.isNaN(d.getTime())) return '—';
  const now = new Date();
  let age = now.getFullYear() - d.getFullYear();
  const m = now.getMonth() - d.getMonth();
  if (m < 0 || (m === 0 && now.getDate() < d.getDate())) age--;
  return age > 0 && age < 130 ? `${age}` : '—';
}

/* ===========================================================================
 * COOPERATIVE REPORT (kept intact)
 * =========================================================================== */
function CooperativeReport({ report, onBack }) {
  const navigate = useNavigate();
  const c = report?.cooperative || {};
  const score = report?.score;
  const members = Array.isArray(report?.members) ? report.members : [];
  // Drop non-numeric points — a null final_score produced a NaN datum that
  // silently broke the whole recharts line.
  const trend = (Array.isArray(report?.scoreTrend) ? report.scoreTrend : [])
    .map((h, i) => ({ idx: i + 1, score: Number(h.final_score) }))
    .filter((p) => Number.isFinite(p.score));

  return (
    <>
      <button type="button" onClick={onBack} className="mb-4 inline-flex items-center gap-2 text-sm text-smoke hover:text-ink">
        <ArrowLeft className="size-4" /> Back
      </button>
      <PageHeader
        title={c.name || 'Cooperative'}
        description={[c.public_id, placeLabel(c.lga, c.state)].filter(Boolean).join(' · ')}
        actions={<Button variant="secondary" className="no-print" onClick={() => window.print()}><Download className="size-4" /> Print / PDF</Button>}
      />
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mb-6">
        {/* FIXED — `score.average_score.toFixed(1)` threw when Postgres
            returned the NUMERIC as a string, and `|| '—'` turned a real 0 into
            an em-dash. */}
        <MetricCard label="Average score" value={formatScore(score?.average_score)} sub={score?.cooperative_tier ? `Tier ${score.cooperative_tier}` : 'Unscored'} tone="primary" />
        <MetricCard label="Total members" value={formatNumber(score?.total_farmers || 0)} />
        <MetricCard label="Scored members" value={formatNumber(score?.scored_farmers || 0)} />
        <MetricCard label="Grade D" value={formatNumber(score?.tier_d_count || 0)} sub="Lowest grade members" />
      </div>
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 mb-6">
        <Card>
          <p className="section-title mb-1">Member distribution</p>
          <h3 className="text-lead font-semibold mb-5">By tier</h3>
          <div className="space-y-2">
            {['A', 'B', 'C', 'D'].map((t) => (
              <div key={t} className="flex items-center justify-between text-sm">
                <TierPill tier={t} />
                <span className="tabular font-semibold">{formatNumber(score?.[`tier_${t.toLowerCase()}_count`] || 0)}</span>
              </div>
            ))}
          </div>
        </Card>
        <Card>
          <p className="section-title mb-1">Score history</p>
          <h3 className="text-lead font-semibold mb-5">Member score average</h3>
          {trend.length === 0 ? (
            <p className="text-sm text-smoke py-12 text-center">No history yet.</p>
          ) : (
            <ResponsiveContainer width="100%" height={220}>
              <LineChart data={trend}>
                <XAxis dataKey="idx" tick={{ fontSize: 11, fill: '#6B7370' }} axisLine={false} tickLine={false} />
                <YAxis domain={[0, 100]} tick={{ fontSize: 11, fill: '#6B7370' }} axisLine={false} tickLine={false} />
                <Tooltip />
                <Line type="monotone" dataKey="score" stroke="#2C6B47" strokeWidth={2.5} />
              </LineChart>
            </ResponsiveContainer>
          )}
        </Card>
      </div>
      <Card padded className="mb-6">
        <p className="section-title mb-1">Members</p>
        <h3 className="text-lead font-semibold mb-1">Cooperative members</h3>
        <p className="text-sm text-smoke mb-4">
          {members.length === 0
            ? 'No farmers are registered to this cooperative yet.'
            : `${formatNumber(members.length)} member${members.length === 1 ? '' : 's'} — select any row to open their full borrower profile.`}
          {members.length > 100 && ' Showing the first 100.'}
        </p>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead><tr className="text-left text-xs uppercase text-smoke border-b border-whisper/60">
              <th className="py-2 px-3">Farmer</th><th className="py-2 px-3">Crop</th><th className="py-2 px-3">Farm size</th>
              <th className="py-2 px-3">NIN</th><th className="py-2 px-3">Tier</th><th className="py-2 px-3">Score</th><th className="py-2 px-3"></th>
            </tr></thead>
            <tbody>
              {members.slice(0, 100).map((m) => {
                const s = Array.isArray(m.credit_scores) ? m.credit_scores[0] : m.credit_scores;
                const memberAcres = farmerLandAcres(m);
                return (
                  <tr
                    key={m.id}
                    onClick={() => navigate(`/partner/reports/farmer/${m.id}`)}
                    tabIndex={0}
                    role="button"
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); navigate(`/partner/reports/farmer/${m.id}`); }
                    }}
                    className="border-b border-whisper/40 last:border-0 hover:bg-bone/50 cursor-pointer transition-colors focus-visible:outline-none focus-visible:bg-bone"
                  >
                    <td className="py-2.5 px-3">
                      <div className="flex items-center gap-2.5">
                        <div className="size-8 rounded-full bg-forest-50 grid place-items-center text-forest-700 text-meta font-semibold">
                          {initials(m.full_name)}
                        </div>
                        <div>
                          <div className="font-medium text-ink">{m.full_name}</div>
                          {/* Each member by their public ID — a lender
                              picking a borrower out of this table needs the
                              reference, not just a name. */}
                          {m.public_id && <Code value={m.public_id} className="text-xs" />}
                          <div className="text-meta text-smoke capitalize">{m.gender || ''}{m.lga ? ` · ${m.lga}` : ''}</div>
                        </div>
                      </div>
                    </td>
                    <td className="py-2.5 px-3 capitalize">{primaryFarm(m)?.crop_type || '—'}</td>
                    {/* `> 0`, not `!= null`: a farm recorded with no size
                        sums to zero, and "0.00 ac" asserts a member farming
                        no land, which is a different claim from nobody
                        having measured it. Same fault as the farmer page. */}
                    <td className="py-2.5 px-3">
                      {memberAcres > 0
                        ? `${formatScore(memberAcres, 2)} ac`
                        : <span className="text-slate-400">Not measured</span>}
                    </td>
                    <td className="py-2.5 px-3"><StatusPill status={m.nin_verification_status || 'pending'} /></td>
                    <td className="py-2.5 px-3"><TierPill tier={s?.credit_tier} /></td>
                    <td className="py-2.5 px-3 tabular font-semibold">{formatScore(s?.final_credit_score, 0)}</td>
                    <td className="py-2.5 px-3 text-right">
                      <ChevronRight className="size-4 text-smoke inline" aria-hidden="true" />
                      <span className="sr-only">Open borrower profile</span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Card>
    </>
  );
}
