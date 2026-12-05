import { useEffect, useState } from 'react';
import { api } from '../lib/api';
import { ErrorBox, Field, Shell, StatusBadge } from '../components/ui';
import { ResultCard } from './PublicResults';

export function DepartmentPage() {
  const [latest, setLatest] = useState<Record<string, any> | null>(null);
  const [form, setForm] = useState({ applicationNumber: '', dob: '' });
  const [result, setResult] = useState<Record<string, any> | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void api
      .latestResult()
      .then((response) => setLatest(response.publication as Record<string, any> | null))
      .catch(() => setLatest(null));
  }, []);

  async function lookup(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setResult(null);
    try {
      const response = await api.lookupResult(form.applicationNumber.trim(), form.dob);
      const found = response.result as Record<string, any> | null;
      if (found === null) {
        setError('No published result matches those details.');
      } else {
        setResult(found);
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Lookup failed');
    }
  }

  return (
    <Shell nav={[{ to: '/department', label: 'Department console' }]}>
      <div className="mx-auto max-w-3xl space-y-4">
        <div className="card">
          <h1 className="text-xl font-bold text-ink">Department console</h1>
          <p className="mt-1 text-sm text-slate-500">
            Selection lists are delivered by the notification service. This console checks the
            currently published revision and looks up individual candidates.
          </p>
          {latest === null ? (
            <p className="mt-3 text-sm text-slate-400">No result revision has been published.</p>
          ) : (
            <div className="mt-3 flex flex-wrap items-center gap-3 text-sm">
              <StatusBadge status={String(latest.status ?? 'PUBLISHED')} />
              <span>Revision #{String(latest.revision)}</span>
              <span>{String(latest.resultCount)} results</span>
              <span className="text-slate-400">
                {String(latest.publishedAt ?? '').slice(0, 19).replace('T', ' ')}
              </span>
            </div>
          )}
        </div>

        <form className="card grid gap-3 sm:grid-cols-3" onSubmit={lookup}>
          <Field label="Application number">
            <input
              className="input"
              value={form.applicationNumber}
              onChange={(e) => setForm((f) => ({ ...f, applicationNumber: e.target.value }))}
              required
            />
          </Field>
          <Field label="Date of birth">
            <input
              className="input"
              type="date"
              value={form.dob}
              onChange={(e) => setForm((f) => ({ ...f, dob: e.target.value }))}
              required
            />
          </Field>
          <div className="flex items-end">
            <button className="btn-primary w-full">Look up candidate</button>
          </div>
        </form>

        <ErrorBox error={error} />
        {result === null ? null : <ResultCard result={result as never} />}
      </div>
    </Shell>
  );
}
