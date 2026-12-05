import { useEffect, useState } from 'react';
import { Outlet } from 'react-router-dom';
import { Shell } from '../../components/ui';
import { api } from '../../lib/api';

const NAV = [
  { to: '/admin', label: 'Workflow' },
  { to: '/admin/recruitments', label: 'Recruitments' },
  { to: '/admin/applications', label: 'Applications' },
  { to: '/admin/examination', label: 'Examination' },
  { to: '/admin/evaluation', label: 'Evaluation' },
  { to: '/admin/notifications', label: 'Notifications' },
];

export function AdminLayout() {
  return (
    <Shell nav={NAV}>
      <Outlet />
    </Shell>
  );
}

function pretty(value: unknown): string {
  return JSON.stringify(value, null, 2);
}

export function AdminOverview() {
  const [data, setData] = useState<Record<string, any>>({});
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void (async () => {
      try {
        const [app, exam, evaluation, notification] = await Promise.all([
          api.adminStats(),
          api.examOverview(),
          api.evalOverview(),
          api.notificationStats(),
        ]);
        setData({ app, exam, evaluation, notification });
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : 'Could not load overview');
      }
    })();
  }, []);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-ink">Board overview</h1>
        <p className="text-sm text-slate-500">
          Live counts from all four services. Every number is read from its own database.
        </p>
      </div>
      {error === null ? null : (
        <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-700">
          {error}
        </div>
      )}

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard label="Candidates" value={data.app?.candidates ?? '—'} />
        <StatCard label="Applications" value={sumStatuses(data.app?.applications)} />
        <StatCard label="Active centres" value={data.exam?.activeCentres ?? '—'} />
        <StatCard label="Allocated" value={data.exam?.allocated ?? '—'} />
        <StatCard label="Scored sheets" value={data.evaluation?.sheets?.SCORED ?? 0} />
        <StatCard label="Publications" value={data.evaluation?.publications ?? 0} />
        <StatCard label="Notifications sent" value={data.notification?.notifications?.SENT ?? 0} />
        <StatCard label="Notifications failed" value={data.notification?.notifications?.FAILED ?? 0} />
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        {[
          ['Application service', data.app],
          ['Examination service', data.exam],
          ['Evaluation service', data.evaluation],
          ['Notification service', data.notification],
        ].map(([label, value]) => (
          <div key={String(label)} className="card">
            <h2 className="text-sm font-bold uppercase tracking-wide text-slate-500">{String(label)}</h2>
            <pre className="mt-2 max-h-64 overflow-auto rounded-lg bg-slate-900 p-3 text-xs text-slate-100">
              {value === undefined ? 'loading...' : pretty(value)}
            </pre>
          </div>
        ))}
      </div>
    </div>
  );
}

function StatCard({ label, value }: { label: string; value: unknown }) {
  return (
    <div className="rounded-xl border border-slate-200 bg-white p-4">
      <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">{label}</p>
      <p className="mt-2 text-2xl font-bold text-ink">{String(value)}</p>
    </div>
  );
}

function sumStatuses(value: unknown): number | string {
  if (value === null || typeof value !== 'object') {
    return '—';
  }
  return Object.values(value as Record<string, number>).reduce((sum, item) => sum + item, 0);
}
