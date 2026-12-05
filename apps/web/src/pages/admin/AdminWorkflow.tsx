import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../../lib/api';
import { ErrorBox, StatusBadge, SuccessBox } from '../../components/ui';

interface StageProps {
  number: string;
  title: string;
  owner: string;
  description: string;
  live: boolean;
  metrics: Array<{ label: string; value: string | number }>;
  children?: React.ReactNode;
  actions: React.ReactNode;
}

function formatDate(value: unknown): string {
  if (typeof value !== 'string') return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'Asia/Kolkata',
  });
}

function sumCounts(value: unknown): number {
  if (value === null || typeof value !== 'object') return 0;
  return Object.values(value as Record<string, number>).reduce((sum, item) => sum + (Number(item) || 0), 0);
}

function countOf(value: unknown, key: string): number {
  if (value === null || typeof value !== 'object') return 0;
  return Number((value as Record<string, unknown>)[key] ?? 0) || 0;
}

function StageCard({ number, title, owner, description, live, metrics, children, actions }: StageProps) {
  return (
    <section id={`stage-${number}`} className="relative scroll-mt-28 pl-12 sm:pl-16">
      <span className="absolute left-0 top-4 grid h-9 w-9 place-items-center rounded-full border-4 border-slate-50 bg-brand-600 text-xs font-bold text-white shadow-sm">
        {number}
      </span>
      <span className="absolute bottom-0 left-4 top-14 w-px bg-slate-200" aria-hidden="true" />
      <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-base font-bold text-ink">{title}</h2>
              <span className="badge bg-slate-100 text-slate-600">{owner}</span>
            </div>
            <p className="mt-1 max-w-2xl text-sm leading-6 text-slate-500">{description}</p>
          </div>
          <span
            className={`badge ${
              live ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-100 text-slate-500'
            }`}
          >
            {live ? 'Live data' : 'Awaiting data'}
          </span>
        </div>

        <div className="mt-4 grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
          {metrics.map((metric) => (
            <div key={metric.label} className="rounded-xl border border-slate-100 bg-slate-50 px-3 py-2">
              <p className="text-[10px] font-bold uppercase tracking-wide text-slate-400">{metric.label}</p>
              <p className="mt-1 text-lg font-bold text-ink">{metric.value}</p>
            </div>
          ))}
        </div>

        {children === undefined ? null : <div className="mt-4">{children}</div>}

        <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-slate-100 pt-4">
          {actions}
        </div>
      </div>
    </section>
  );
}

export function AdminWorkflow() {
  const [data, setData] = useState<Record<string, any>>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [reconciling, setReconciling] = useState(false);

  async function load() {
    setError(null);
    try {
      const [
        application,
        examination,
        evaluation,
        notification,
        scanBatches,
        answerKeys,
        normalisationRuns,
        publications,
        objections,
        refunds,
        fanouts,
        deliveries,
        allocationRuns,
      ] = await Promise.all([
        api.adminStats(),
        api.examOverview(),
        api.evalOverview(),
        api.notificationStats(),
        api.scanBatches(),
        api.answerKeys(),
        api.normalisationRuns(),
        api.publications(),
        api.adminObjections(),
        api.adminRefunds(),
        api.fanouts(),
        api.departmentDeliveries(),
        api.allocationRuns(),
      ]);
      setData({
        application,
        examination,
        evaluation,
        notification,
        scanBatches: scanBatches.batches ?? [],
        answerKeys: answerKeys.keys ?? [],
        normalisationRuns: normalisationRuns.runs ?? [],
        publications: publications.publications ?? [],
        objections: objections.items ?? [],
        refunds: refunds.refunds ?? [],
        fanouts: fanouts.fanouts ?? [],
        deliveries: deliveries.deliveries ?? [],
        allocationRuns: allocationRuns.runs ?? [],
      });
      setError(null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not load the operations workflow');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load();
  }, []);

  async function reconcileRefunds() {
    setReconciling(true);
    setError(null);
    setMessage(null);
    try {
      const result = await api.adminReconcileRefunds(50);
      setMessage(
        `Refund reconciliation: ${result.scanned} scanned, ${result.completed} completed, ${result.failed} failed, ${result.skipped} skipped.`,
      );
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not reconcile refunds');
    } finally {
      setReconciling(false);
    }
  }

  if (loading) {
    return <div className="card text-sm text-slate-500">Loading examination operations...</div>;
  }

  const application = data.application ?? {};
  const examination = data.examination ?? {};
  const evaluation = data.evaluation ?? {};
  const notification = data.notification ?? {};
  const scanBatches = (data.scanBatches ?? []) as any[];
  const answerKeys = (data.answerKeys ?? []) as any[];
  const normalisationRuns = (data.normalisationRuns ?? []) as any[];
  const publications = (data.publications ?? []) as any[];
  const objections = (data.objections ?? []) as any[];
  const refunds = (data.refunds ?? []) as any[];
  const fanouts = (data.fanouts ?? []) as any[];
  const deliveries = (data.deliveries ?? []) as any[];
  const allocationRuns = (data.allocationRuns ?? []) as any[];
  const latestPublication = publications[0];
  const latestNormalisation = normalisationRuns[0];
  const latestAllocation = allocationRuns[0];
  const sheets = evaluation.sheets ?? {};
  const scanLive = scanBatches.length > 0 || sumCounts(sheets) > 0;
  const keyLive = answerKeys.length > 0;
  const objectionsLive = objections.length > 0 || sumCounts(application.payments) > 0;
  const normalisationLive = normalisationRuns.length > 0;
  const publicationLive = publications.length > 0;
  const notificationLive = sumCounts(notification.notifications) > 0;
  const departmentLive = deliveries.length > 0;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-[11px] font-bold uppercase tracking-[0.18em] text-brand-600">
            Board operations
          </p>
          <h1 className="mt-1 text-2xl font-bold text-ink">Examination workflow</h1>
          <p className="mt-1 max-w-3xl text-sm text-slate-500">
            The complete post-application pipeline: answer-sheet scanning, provisional key,
            objections and refunds, revised key, normalisation and merit, publication, and
            notifications. Open any stage to work on its details.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link to="/admin/recruitments" className="btn-secondary">
            Manage recruitment notifications
          </Link>
          <button type="button" className="btn-secondary" onClick={() => void load()}>
            Refresh workflow
          </button>
        </div>
      </div>

      <div aria-live="polite" className="space-y-3">
        <ErrorBox error={error} />
        <SuccessBox message={message} />
      </div>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {[
          ['Applications', sumCounts(application.applications)],
          ['Candidates', application.candidates ?? 0],
          ['Allocated seats', examination.allocated ?? 0],
          ['Scored sheets', countOf(sheets, 'SCORED')],
          ['Published revisions', publications.length],
          ['Notifications sent', countOf(notification.notifications, 'SENT')],
          ['Department deliveries', deliveries.length],
          ['Admit cards ready', countOf(examination.admitCards, 'READY')],
        ].map(([label, value]) => (
          <div key={String(label)} className="rounded-xl border border-slate-200 bg-white p-4">
            <p className="text-[10px] font-bold uppercase tracking-wide text-slate-400">{String(label)}</p>
            <p className="mt-1 text-2xl font-bold text-ink">{String(value)}</p>
          </div>
        ))}
      </div>

      <nav className="flex gap-2 overflow-x-auto rounded-2xl border border-slate-200 bg-white p-3" aria-label="Workflow stages">
        {[
          ['08', 'Scanning'],
          ['09', 'Provisional key'],
          ['10', 'Objections & payments'],
          ['11', 'Revised key'],
          ['12', 'Normalisation'],
          ['13', 'Publication'],
          ['14', 'SMS / WhatsApp'],
          ['15', 'Departments'],
        ].map(([number, label]) => (
          <a
            key={number}
            href={`#stage-${number}`}
            className="flex shrink-0 items-center gap-2 rounded-lg px-3 py-2 text-xs font-semibold text-slate-600 hover:bg-brand-50 hover:text-brand-700"
          >
            <span className="grid h-6 w-6 place-items-center rounded-full bg-brand-600 text-[10px] font-bold text-white">
              {number}
            </span>
            {label}
          </a>
        ))}
      </nav>

      <div className="space-y-4">
        <StageCard
          number="08"
          title="Answer-sheet scanning and upload"
          owner="Scanning Hub"
          description="District hubs upload sheet images; batches are idempotent, partial retries are safe, and unreadable sheets go to a review queue instead of blocking the batch."
          live={scanLive}
          metrics={[
            { label: 'Scan batches', value: scanBatches.length },
            { label: 'Sheets scored', value: countOf(sheets, 'SCORED') },
            { label: 'Quarantined / review', value: countOf(sheets, 'REJECTED') },
            { label: 'Documents bucket', value: 'S3' },
          ]}
          actions={
            <>
              <Link to="/admin/evaluation" className="btn-primary">
                Open scan ingest
              </Link>
              <a
                href="http://localhost:4014/_control/state"
                target="_blank"
                rel="noreferrer"
                className="btn-secondary"
              >
                Scanning hub simulator
              </a>
              <a
                href="http://localhost:9000"
                target="_blank"
                rel="noreferrer"
                className="btn-secondary"
              >
                Document storage
              </a>
            </>
          }
        >
          {scanBatches.length === 0 ? (
            <p className="rounded-lg border border-dashed border-slate-200 bg-slate-50 px-3 py-3 text-sm text-slate-500">
              No scan batches uploaded yet. Use the evaluation screen to ingest a batch, or run the
              scanning hub simulator.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="min-w-full divide-y divide-slate-100 text-sm">
                <thead>
                  <tr>
                    <th className="th">Batch</th>
                    <th className="th">Hub</th>
                    <th className="th">Status</th>
                    <th className="th">Received</th>
                    <th className="th">Scored</th>
                    <th className="th">Created</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {scanBatches.slice(0, 5).map((batch) => (
                    <tr key={batch.id}>
                      <td className="td font-mono text-xs">{String(batch.id).slice(0, 8)}</td>
                      <td className="td">{batch.hubId}</td>
                      <td className="td"><StatusBadge status={batch.status ?? 'QUEUED'} /></td>
                      <td className="td">{batch.sheetsReceived ?? '—'}</td>
                      <td className="td">{batch.sheetsScored ?? '—'}</td>
                      <td className="td text-xs">{formatDate(batch.createdAt ?? batch.receivedAt)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </StageCard>

        <StageCard
          number="09"
          title="Provisional answer key publication"
          owner="Subject Experts"
          description="Publish a versioned provisional key for each shift. The key version is recorded against every scored sheet so answers and marks remain traceable."
          live={keyLive}
          metrics={[
            { label: 'Key versions', value: answerKeys.length },
            { label: 'Active keys', value: evaluation.activeKeys ?? 0 },
            { label: 'Scored sheets', value: countOf(sheets, 'SCORED') },
            { label: 'Latest key', value: answerKeys[0]?.version ?? '—' },
          ]}
          actions={
            <Link to="/admin/evaluation" className="btn-primary">
              Manage answer keys
            </Link>
          }
        >
          {answerKeys.length === 0 ? (
            <p className="rounded-lg border border-dashed border-slate-200 bg-slate-50 px-3 py-3 text-sm text-slate-500">
              No answer key versions yet. Publish the provisional key from the evaluation screen.
            </p>
          ) : (
            <div className="flex flex-wrap gap-2">
              {answerKeys.slice(0, 6).map((key) => (
                <span key={key.id} className="rounded-lg border border-slate-200 px-3 py-2 text-xs">
                  Shift {String(key.shiftId).slice(0, 8)} · v{key.version} ·{' '}
                  <StatusBadge status={key.status ?? 'ACTIVE'} />
                </span>
              ))}
            </div>
          )}
        </StageCard>

        <StageCard
          number="10"
          title="Candidate objections and payments"
          owner="Candidate / Finance"
          description="Candidates file paid objections; upheld objections create exactly one refund. Failed gateway refunds are retried by the payment worker or manually below."
          live={objectionsLive}
          metrics={[
            { label: 'Objections', value: objections.length },
            { label: 'Successful payments', value: sumCounts(application.payments) },
            { label: 'Refunds', value: refunds.length },
            { label: 'Exam fee collected', value: `₹${((application.revenue?.examFeePaise ?? 0) / 100).toFixed(2)}` },
          ]}
          actions={
            <>
              <Link to="/admin/applications" className="btn-primary">
                Applications, payments &amp; refunds
              </Link>
              <button
                type="button"
                className="btn-secondary"
                onClick={() => void reconcileRefunds()}
                disabled={reconciling}
              >
                {reconciling ? 'Reconciling...' : 'Retry pending refunds'}
              </button>
            </>
          }
        >
          <div className="grid gap-3 lg:grid-cols-2">
            <div className="rounded-xl border border-slate-100 bg-slate-50 p-3">
              <p className="text-xs font-bold uppercase tracking-wide text-slate-500">Recent objections</p>
              {objections.length === 0 ? (
                <p className="mt-2 text-sm text-slate-500">No objections filed.</p>
              ) : (
                <ul className="mt-2 space-y-2 text-sm">
                  {objections.slice(0, 5).map((objection) => (
                    <li key={objection.id} className="flex items-center justify-between gap-3">
                      <span className="truncate text-slate-600">
                        Q{objection.questionId} · {String(objection.applicationId).slice(0, 8)}
                      </span>
                      <StatusBadge status={objection.status} />
                    </li>
                  ))}
                </ul>
              )}
            </div>
            <div className="rounded-xl border border-slate-100 bg-slate-50 p-3">
              <p className="text-xs font-bold uppercase tracking-wide text-slate-500">Refund status</p>
              {refunds.length === 0 ? (
                <p className="mt-2 text-sm text-slate-500">No refunds. Upheld objections will appear here.</p>
              ) : (
                <ul className="mt-2 space-y-2 text-sm">
                  {refunds.slice(0, 5).map((refund) => (
                    <li key={refund.id} className="flex items-center justify-between gap-3">
                      <span className="text-slate-600">₹{((refund.amountPaise ?? 0) / 100).toFixed(2)}</span>
                      <StatusBadge status={refund.status} />
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        </StageCard>

        <StageCard
          number="11"
          title="Revised key and re-evaluation"
          owner="Evaluation Service"
          description="A revised key creates a new version, re-scores affected sheets and records why marks changed. Older key versions remain available for audit."
          live={keyLive || countOf(sheets, 'SCORED') > 0}
          metrics={[
            { label: 'Key versions', value: answerKeys.length },
            { label: 'Scored sheets', value: countOf(sheets, 'SCORED') },
            { label: 'Total sheets', value: sumCounts(sheets) },
            { label: 'Latest key', value: answerKeys[0]?.version ?? '—' },
          ]}
          actions={
            <Link to="/admin/evaluation" className="btn-primary">
              Open re-evaluation
            </Link>
          }
        >
          <p className="text-sm text-slate-500">
            Publishing a revised key from the evaluation screen appends a version and re-scores
            affected sheets. The answer-key version remains attached to each scored sheet.
          </p>
        </StageCard>

        <StageCard
          number="12"
          title="Normalisation and merit list"
          owner="Evaluation Service"
          description="Shift-wise raw marks are normalised with the population standard deviation, then ranked with deterministic tie-breaks. Re-running the same data produces the same version hash."
          live={normalisationLive}
          metrics={[
            { label: 'Normalisation runs', value: normalisationRuns.length },
            { label: 'Completed runs', value: normalisationRuns.filter((run) => run.status === 'COMPLETED').length },
            { label: 'Candidates', value: evaluation.candidates ?? 0 },
            { label: 'Latest hash', value: latestNormalisation?.versionHash ? String(latestNormalisation.versionHash).slice(0, 10) : '—' },
          ]}
          actions={
            <Link to="/admin/evaluation" className="btn-primary">
              Run normalisation / view merit
            </Link>
          }
        >
          {latestNormalisation === undefined ? (
            <p className="rounded-lg border border-dashed border-slate-200 bg-slate-50 px-3 py-3 text-sm text-slate-500">
              No normalisation run yet. Attendance and all expected sheets must be ready first.
            </p>
          ) : (
            <p className="text-sm text-slate-600">
              Latest run {String(latestNormalisation.id).slice(0, 8)} ·{' '}
              <StatusBadge status={latestNormalisation.status} /> · {latestNormalisation.candidateCount ?? 0}{' '}
              candidates
            </p>
          )}
        </StageCard>

        <StageCard
          number="13"
          title="Final result publication"
          owner="Board Admin"
          description="Results are published as numbered revisions. A correction creates a new revision with a reason and notifies affected candidates and departments; nothing changes silently."
          live={publicationLive}
          metrics={[
            { label: 'Publications', value: publications.length },
            { label: 'Latest revision', value: latestPublication?.revision ?? '—' },
            { label: 'Status', value: latestPublication?.status ?? 'NOT PUBLISHED' },
            { label: 'Allocations', value: latestAllocation?.status ?? '—' },
          ]}
          actions={
            <Link to="/admin/evaluation" className="btn-primary">
              Publish / correct results
            </Link>
          }
        >
          {latestPublication === undefined ? (
            <p className="rounded-lg border border-dashed border-slate-200 bg-slate-50 px-3 py-3 text-sm text-slate-500">
              No result revision has been published yet.
            </p>
          ) : (
            <p className="text-sm text-slate-600">
              Revision {latestPublication.revision} · <StatusBadge status={latestPublication.status} /> ·{' '}
              published {formatDate(latestPublication.publishedAt ?? latestPublication.createdAt)}
            </p>
          )}
        </StageCard>

        <StageCard
          number="14"
          title="SMS / WhatsApp notifications"
          owner="Notification Service"
          description="Result, admit-card and objection notifications are deduplicated per recipient and channel, retried, and fall back from SMS to WhatsApp when delivery fails."
          live={notificationLive}
          metrics={[
            { label: 'Sent', value: countOf(notification.notifications, 'SENT') },
            { label: 'Pending', value: countOf(notification.notifications, 'PENDING') },
            { label: 'Failed', value: countOf(notification.notifications, 'FAILED') },
            { label: 'Contacts', value: notification.contacts ?? 0 },
          ]}
          actions={
            <Link to="/admin/notifications" className="btn-primary">
              Notification console
            </Link>
          }
        >
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="rounded-xl border border-slate-100 bg-slate-50 p-3 text-sm text-slate-600">
              <p className="text-xs font-bold uppercase tracking-wide text-slate-500">Fan-outs</p>
              <p className="mt-2">{fanouts.length} result fan-out(s) recorded.</p>
            </div>
            <div className="rounded-xl border border-slate-100 bg-slate-50 p-3 text-sm text-slate-600">
              <p className="text-xs font-bold uppercase tracking-wide text-slate-500">Retry policy</p>
              <p className="mt-2">Capped retries, SMS → WhatsApp fallback, per-recipient dedupe.</p>
            </div>
          </div>
        </StageCard>

        <StageCard
          number="15"
          title="Department selection notifications"
          owner="Departments / Notification"
          description="Signed department feeds deliver the selected-candidate list and every correction. Deliveries are tracked independently and retried until the department acknowledges them."
          live={departmentLive}
          metrics={[
            { label: 'Deliveries', value: deliveries.length },
            { label: 'Delivered', value: deliveries.filter((delivery) => delivery.status === 'DELIVERED').length },
            { label: 'Failed', value: deliveries.filter((delivery) => delivery.status === 'FAILED').length },
            { label: 'Pending', value: deliveries.filter((delivery) => delivery.status === 'PENDING' || delivery.status === 'SENDING').length },
          ]}
          actions={
            <Link to="/admin/notifications" className="btn-primary">
              Department delivery console
            </Link>
          }
        >
          {deliveries.length === 0 ? (
            <p className="rounded-lg border border-dashed border-slate-200 bg-slate-50 px-3 py-3 text-sm text-slate-500">
              No department deliveries yet. Publish a result to fan out the signed selection feed.
            </p>
          ) : (
            <div className="flex flex-wrap gap-2">
              {deliveries.slice(0, 8).map((delivery) => (
                <span key={delivery.id} className="rounded-lg border border-slate-200 px-3 py-2 text-xs">
                  {delivery.departmentId} · <StatusBadge status={delivery.status} />
                </span>
              ))}
            </div>
          )}
        </StageCard>
      </div>
    </div>
  );
}
