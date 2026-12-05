import { useEffect, useState } from 'react';
import { api } from '../../lib/api';
import { ErrorBox, Field, StatusBadge, SuccessBox } from '../../components/ui';

const DEFAULT_KEY = JSON.stringify(
  [
    { questionNumber: 1, correctOptions: ['A'], dropped: false },
    { questionNumber: 2, correctOptions: ['B'], dropped: false },
    { questionNumber: 3, correctOptions: ['C'], dropped: false },
  ],
  null,
  2,
);

const DEFAULT_BATCH = JSON.stringify(
  {
    hubId: 'HUB-NORTH-1',
    sheetsExpected: 1,
    sheets: [
      {
        sheetCode: 'SHEET-0001',
        applicationId: '00000000-0000-0000-0000-000000000000',
        answers: [
          { questionNumber: 1, selectedOptions: ['A'] },
          { questionNumber: 2, selectedOptions: ['D'] },
          { questionNumber: 3, selectedOptions: [] },
        ],
      },
    ],
  },
  null,
  2,
);

export function AdminEvaluation() {
  const [overview, setOverview] = useState<Record<string, any>>({});
  const [shifts, setShifts] = useState<any[]>([]);
  const [keys, setKeys] = useState<any[]>([]);
  const [batches, setBatches] = useState<any[]>([]);
  const [runs, setRuns] = useState<any[]>([]);
  const [publications, setPublications] = useState<any[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const [keyForm, setKeyForm] = useState({ shiftId: '', questions: DEFAULT_KEY });
  const [batchForm, setBatchForm] = useState({ shiftId: '', payload: DEFAULT_BATCH });
  const [publishId, setPublishId] = useState('');
  const [correction, setCorrection] = useState({ publicationId: '', reason: 'Answer key revision' });

  async function load() {
    try {
      const [overviewResponse, shiftResponse, keyResponse, batchResponse, runResponse, pubResponse] =
        await Promise.all([
          api.evalOverview(),
          api.shifts(),
          api.answerKeys(),
          api.scanBatches(),
          api.normalisationRuns(),
          api.publications(),
        ]);
      setOverview(overviewResponse);
      setShifts(shiftResponse.shifts);
      setKeys(keyResponse.keys as any[]);
      setBatches(batchResponse.batches as any[]);
      setRuns(runResponse.runs as any[]);
      setPublications(pubResponse.publications as any[]);
      setError(null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not load evaluation data');
    }
  }

  useEffect(() => {
    void load();
  }, []);

  async function run(action: () => Promise<string>) {
    setError(null);
    setMessage(null);
    try {
      setMessage(await action());
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Action failed');
    }
  }

  function parseJson(value: string): unknown {
    try {
      return JSON.parse(value);
    } catch {
      throw new Error('The JSON in this form is not valid');
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-ink">Evaluation and results</h1>
          <p className="text-sm text-slate-500">
            Answer keys, scan ingest, normalisation, publication and corrections.
          </p>
        </div>
        <button className="btn-secondary" onClick={() => void load()}>
          Refresh
        </button>
      </div>

      <ErrorBox error={error} />
      <SuccessBox message={message} />

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {[
          ['Candidates', overview.candidates],
          ['Scored sheets', overview.sheets?.SCORED ?? 0],
          ['Scan batches', overview.scanBatches],
          ['Active keys', overview.activeKeys],
          ['Normalisation runs', overview.normalisationRuns],
          ['Publications', overview.publications],
          ['Present', overview.attendance?.PRESENT ?? 0],
          ['Absent', overview.attendance?.ABSENT ?? 0],
        ].map(([label, value]) => (
          <div key={String(label)} className="rounded-xl border border-slate-200 bg-white p-4">
            <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">{String(label)}</p>
            <p className="mt-2 text-xl font-bold text-ink">{String(value ?? 0)}</p>
          </div>
        ))}
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <form
          className="card space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            void run(async () => {
              const response = await api.createAnswerKey({
                shiftId: keyForm.shiftId,
                questions: parseJson(keyForm.questions),
                reason: 'Admin key publication',
              });
              return `Answer key v${String(response.key.version)} active; ${String(response.key.rescoredSheets)} sheet(s) re-scored.`;
            });
          }}
        >
          <h2 className="text-sm font-bold uppercase tracking-wide text-slate-500">
            Publish answer key version
          </h2>
          <Field label="Shift">
            <select
              className="input"
              value={keyForm.shiftId}
              onChange={(e) => setKeyForm((f) => ({ ...f, shiftId: e.target.value }))}
              required
            >
              <option value="">Select shift</option>
              {shifts.map((shift) => (
                <option key={shift.id} value={shift.id}>
                  {shift.code} · Day {shift.examDay} / Shift {shift.number}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Questions JSON" hint="correctOptions accepts one option, or the full correct set.">
            <textarea
              className="input h-48 font-mono text-xs"
              value={keyForm.questions}
              onChange={(e) => setKeyForm((f) => ({ ...f, questions: e.target.value }))}
            />
          </Field>
          <button className="btn-primary w-full">Publish key (appends a version)</button>
        </form>

        <form
          className="card space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            void run(async () => {
              const parsed = parseJson(batchForm.payload) as Record<string, unknown>;
              const response = await api.createScanBatch({
                ...parsed,
                hubId: parsed.hubId ?? 'HUB-MANUAL',
                shiftId: batchForm.shiftId,
              });
              return `Batch ${String(response.batchId)}: ${String(response.scored)} scored, ${String(
                response.duplicates,
              )} duplicate(s).`;
            });
          }}
        >
          <h2 className="text-sm font-bold uppercase tracking-wide text-slate-500">Ingest scan batch</h2>
          <Field label="Shift">
            <select
              className="input"
              value={batchForm.shiftId}
              onChange={(e) => setBatchForm((f) => ({ ...f, shiftId: e.target.value }))}
              required
            >
              <option value="">Select shift</option>
              {shifts.map((shift) => (
                <option key={shift.id} value={shift.id}>
                  {shift.code} · Day {shift.examDay} / Shift {shift.number}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Batch JSON" hint="Use a real application id so the sheet can be linked and ranked.">
            <textarea
              className="input h-48 font-mono text-xs"
              value={batchForm.payload}
              onChange={(e) => setBatchForm((f) => ({ ...f, payload: e.target.value }))}
            />
          </Field>
          <button className="btn-primary w-full">Ingest and score</button>
        </form>
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <div className="card space-y-3">
          <h2 className="text-sm font-bold uppercase tracking-wide text-slate-500">Normalise</h2>
          <p className="text-xs text-slate-500">
            Uses present, scored candidates only. Zero-SD shifts receive the overall mean.
          </p>
          <button
            className="btn-primary w-full"
            onClick={() =>
              run(async () => {
                const response = await api.runNormalisation();
                return `Normalised ${String(response.candidateCount)} candidate(s). Hash ${String(
                  response.versionHash,
                ).slice(0, 12)}.`;
              })
            }
          >
            Run normalisation
          </button>
        </div>

        <form
          className="card space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            void run(async () => {
              const response = await api.publishResults({ normalisationId: publishId });
              return `Published revision ${String(response.revision)} with ${String(
                response.resultCount,
              )} record(s).`;
            });
          }}
        >
          <h2 className="text-sm font-bold uppercase tracking-wide text-slate-500">Publish results</h2>
          <Field label="Completed normalisation run">
            <select className="input" value={publishId} onChange={(e) => setPublishId(e.target.value)} required>
              <option value="">Select run</option>
              {runs
                .filter((run) => run.status === 'COMPLETED')
                .map((run) => (
                  <option key={run.id} value={run.id}>
                    {run.id.slice(0, 8)} · {run.candidateCount} candidates
                  </option>
                ))}
            </select>
          </Field>
          <button className="btn-primary w-full">Publish new revision</button>
        </form>

        <form
          className="card space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            void run(async () => {
              const response = await api.correctPublication(
                correction.publicationId,
                correction.reason,
              );
              return `Correction revision ${String(response.revision)} published.`;
            });
          }}
        >
          <h2 className="text-sm font-bold uppercase tracking-wide text-slate-500">Correct a result</h2>
          <Field label="Published revision">
            <select
              className="input"
              value={correction.publicationId}
              onChange={(e) => setCorrection((f) => ({ ...f, publicationId: e.target.value }))}
              required
            >
              <option value="">Select publication</option>
              {publications
                .filter((publication) => publication.status === 'PUBLISHED')
                .map((publication) => (
                  <option key={publication.id} value={publication.id}>
                    Revision {publication.revision} · {publication.resultCount} results
                  </option>
                ))}
            </select>
          </Field>
          <Field label="Reason">
            <input
              className="input"
              value={correction.reason}
              onChange={(e) => setCorrection((f) => ({ ...f, reason: e.target.value }))}
              required
              minLength={3}
            />
          </Field>
          <button className="btn-danger w-full">Re-normalise and correct</button>
        </form>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <div className="card overflow-x-auto">
          <h2 className="text-sm font-bold uppercase tracking-wide text-slate-500">Answer keys</h2>
          <table className="mt-3 min-w-full divide-y divide-slate-200">
            <thead>
              <tr>
                <th className="th">Shift</th>
                <th className="th">Version</th>
                <th className="th">Questions</th>
                <th className="th">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {keys.slice(0, 20).map((key) => (
                <tr key={key.id}>
                  <td className="td font-mono text-xs">{String(key.shiftId).slice(0, 8)}</td>
                  <td className="td">v{key.version}</td>
                  <td className="td">{key.questionsCount}</td>
                  <td className="td">
                    <StatusBadge status={key.status} />
                  </td>
                </tr>
              ))}
              {keys.length === 0 ? (
                <tr>
                  <td className="td text-slate-400" colSpan={4}>
                    No answer keys.
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>

        <div className="card overflow-x-auto">
          <h2 className="text-sm font-bold uppercase tracking-wide text-slate-500">Publications</h2>
          <table className="mt-3 min-w-full divide-y divide-slate-200">
            <thead>
              <tr>
                <th className="th">Revision</th>
                <th className="th">Status</th>
                <th className="th">Results</th>
                <th className="th">Reason</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {publications.map((publication) => (
                <tr key={publication.id}>
                  <td className="td">#{publication.revision}</td>
                  <td className="td">
                    <StatusBadge status={publication.status} />
                  </td>
                  <td className="td">{publication.resultCount}</td>
                  <td className="td max-w-xs truncate text-xs">{publication.reason ?? '—'}</td>
                </tr>
              ))}
              {publications.length === 0 ? (
                <tr>
                  <td className="td text-slate-400" colSpan={4}>
                    No publications.
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>
      </div>

      <div className="card overflow-x-auto">
        <h2 className="text-sm font-bold uppercase tracking-wide text-slate-500">Recent scan batches</h2>
        <table className="mt-3 min-w-full divide-y divide-slate-200">
          <thead>
            <tr>
              <th className="th">Batch</th>
              <th className="th">Hub</th>
              <th className="th">Status</th>
              <th className="th">Received</th>
              <th className="th">Scored</th>
              <th className="th">Rejected</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {batches.slice(0, 20).map((batch) => (
              <tr key={batch.id}>
                <td className="td font-mono text-xs">{batch.id.slice(0, 8)}</td>
                <td className="td">{batch.hubId}</td>
                <td className="td">
                  <StatusBadge status={batch.status} />
                </td>
                <td className="td">{batch.sheetsReceived}</td>
                <td className="td">{batch.sheetsScored}</td>
                <td className="td">{batch.sheetsRejected}</td>
              </tr>
            ))}
            {batches.length === 0 ? (
              <tr>
                <td className="td text-slate-400" colSpan={6}>
                  No scan batches.
                </td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </div>
    </div>
  );
}
