import { useState } from 'react';
import { api } from '../lib/api';
import { ErrorBox, Field, Shell } from '../components/ui';

interface ResultView {
  applicationNumber: string;
  fullName: string;
  rank: number;
  rawMarks: number;
  normalisedMarks: number;
  wrongCount: number;
  revision: number;
  publishedAt: string | null;
  status: string;
}

export function ResultCard({ result }: { result: ResultView }) {
  return (
    <div className="card">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">
            Application {result.applicationNumber}
          </p>
          <h2 className="mt-1 text-xl font-bold text-ink">{result.fullName}</h2>
        </div>
        <span className="badge bg-emerald-100 text-emerald-800">REVISION {result.revision}</span>
      </div>
      <div className="mt-5 grid gap-3 sm:grid-cols-4">
        <div className="rounded-lg bg-slate-50 p-3">
          <p className="text-xs text-slate-500">Rank</p>
          <p className="text-xl font-bold text-ink">{result.rank}</p>
        </div>
        <div className="rounded-lg bg-slate-50 p-3">
          <p className="text-xs text-slate-500">Normalised</p>
          <p className="text-xl font-bold text-ink">{result.normalisedMarks.toFixed(2)}</p>
        </div>
        <div className="rounded-lg bg-slate-50 p-3">
          <p className="text-xs text-slate-500">Raw</p>
          <p className="text-xl font-bold text-ink">{result.rawMarks.toFixed(2)}</p>
        </div>
        <div className="rounded-lg bg-slate-50 p-3">
          <p className="text-xs text-slate-500">Wrong</p>
          <p className="text-xl font-bold text-ink">{result.wrongCount}</p>
        </div>
      </div>
      <p className="mt-3 text-xs text-slate-400">
        Published {result.publishedAt?.slice(0, 19).replace('T', ' ') ?? '—'} · status {result.status}
      </p>
    </div>
  );
}

export function PublicResultsPage() {
  const [applicationNumber, setApplicationNumber] = useState('');
  const [dob, setDob] = useState('');
  const [result, setResult] = useState<ResultView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setResult(null);
    try {
      const response = await api.lookupResult(applicationNumber.trim(), dob);
      const found = response.result as ResultView | null;
      if (found === null) {
        setError('No published result matches that application number and date of birth.');
      } else {
        setResult(found);
      }
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : 'No published result matches those details.',
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <Shell>
      <div className="mx-auto max-w-2xl space-y-4">
        <div className="card">
          <h1 className="text-xl font-bold text-ink">Public result lookup</h1>
          <p className="mt-1 text-sm text-slate-500">
            Enter your application number and date of birth exactly as registered. Wrong details and
            unknown applications return the same response.
          </p>
          <form className="mt-4 grid gap-3 sm:grid-cols-2" onSubmit={submit}>
            <Field label="Application number">
              <input
                className="input"
                value={applicationNumber}
                onChange={(e) => setApplicationNumber(e.target.value)}
                placeholder="PSB-2026-XXXXXXXX"
                required
              />
            </Field>
            <Field label="Date of birth">
              <input
                className="input"
                type="date"
                value={dob}
                onChange={(e) => setDob(e.target.value)}
                required
              />
            </Field>
            <div className="sm:col-span-2">
              <button className="btn-primary w-full" disabled={busy}>
                {busy ? 'Checking...' : 'Check result'}
              </button>
            </div>
          </form>
        </div>
        <ErrorBox error={error} />
        {result === null ? null : <ResultCard result={result} />}
      </div>
    </Shell>
  );
}
