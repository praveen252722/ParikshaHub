import { useState } from 'react';
import { api } from '../lib/api';
import { ErrorBox, Field, Shell, StatusBadge } from '../components/ui';

export function ScannerPage() {
  const [token, setToken] = useState('');
  const [result, setResult] = useState<Record<string, any> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function verify(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setResult(null);
    try {
      const response = await api.verifyAdmitCard(token.trim());
      setResult(response);
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : 'Card could not be verified. Treat the candidate as unverified.',
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <Shell nav={[{ to: '/scanner', label: 'Scanner console' }]}>
      <div className="mx-auto max-w-2xl space-y-4">
        <div className="card">
          <h1 className="text-xl font-bold text-ink">Admit-card verification</h1>
          <p className="mt-1 text-sm text-slate-500">
            Paste the QR payload (or scan it into this field). Verification re-checks the live card
            version and allocation, so a superseded or cancelled card fails even with a valid
            signature.
          </p>
          <form className="mt-4 space-y-3" onSubmit={verify}>
            <Field label="QR payload">
              <textarea
                className="input h-32 font-mono text-xs"
                value={token}
                onChange={(e) => setToken(e.target.value)}
                required
              />
            </Field>
            <button className="btn-primary w-full" disabled={busy}>
              {busy ? 'Verifying...' : 'Verify card'}
            </button>
          </form>
        </div>

        <ErrorBox error={error} />

        {result === null ? null : result.valid ? (
          <div className="card border-emerald-200">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-bold text-emerald-700">Card valid</h2>
              <StatusBadge status="PRESENT" />
            </div>
            <dl className="mt-3 grid gap-2 text-sm sm:grid-cols-2">
              <div>
                <dt className="text-xs text-slate-500">Application</dt>
                <dd className="font-mono text-xs">{result.card?.applicationId}</dd>
              </div>
              <div>
                <dt className="text-xs text-slate-500">Card version</dt>
                <dd>v{result.card?.version}</dd>
              </div>
              <div>
                <dt className="text-xs text-slate-500">Centre</dt>
                <dd>
                  {result.centre?.name} ({result.centre?.code})
                </dd>
              </div>
              <div>
                <dt className="text-xs text-slate-500">Shift</dt>
                <dd>
                  {result.shift?.code} · Day {result.shift?.examDay} / Shift {result.shift?.number}
                </dd>
              </div>
            </dl>
          </div>
        ) : (
          <div className="card border-rose-200">
            <h2 className="text-lg font-bold text-rose-700">Card not valid</h2>
            <p className="mt-1 text-sm text-rose-600">Reason: {String(result.reason ?? 'UNKNOWN')}</p>
            <p className="mt-2 text-xs text-slate-500">
              Do not admit the candidate on the strength of the printed card alone.
            </p>
          </div>
        )}
      </div>
    </Shell>
  );
}
