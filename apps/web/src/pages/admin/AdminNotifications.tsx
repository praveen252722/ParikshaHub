import { useEffect, useState } from 'react';
import { api } from '../../lib/api';
import { ErrorBox, StatusBadge, SuccessBox } from '../../components/ui';

export function AdminNotifications() {
  const [stats, setStats] = useState<Record<string, any>>({});
  const [notifications, setNotifications] = useState<any[]>([]);
  const [fanouts, setFanouts] = useState<any[]>([]);
  const [deliveries, setDeliveries] = useState<any[]>([]);
  const [filter, setFilter] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  async function load() {
    try {
      const [statResponse, listResponse, fanoutResponse, deliveryResponse] = await Promise.all([
        api.notificationStats(),
        api.notifications(filter.length === 0 ? undefined : filter),
        api.fanouts(),
        api.departmentDeliveries(),
      ]);
      setStats(statResponse);
      setNotifications(listResponse.items as any[]);
      setFanouts(fanoutResponse.fanouts as any[]);
      setDeliveries(deliveryResponse.deliveries as any[]);
      setError(null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not load notifications');
    }
  }

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filter]);

  async function retry(id: string) {
    setMessage(null);
    setError(null);
    try {
      await api.retryNotification(id);
      setMessage('Notification re-queued.');
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Retry failed');
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-ink">Notifications</h1>
          <p className="text-sm text-slate-500">
            SMS and WhatsApp with fallback, deduplicated per event and recipient. Department
            deliveries are tracked separately.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <select className="input w-44" value={filter} onChange={(e) => setFilter(e.target.value)}>
            <option value="">All statuses</option>
            {['PENDING', 'SENDING', 'SENT', 'FAILED'].map((status) => (
              <option key={status}>{status}</option>
            ))}
          </select>
          <button className="btn-secondary" onClick={() => void load()}>
            Refresh
          </button>
        </div>
      </div>

      <ErrorBox error={error} />
      <SuccessBox message={message} />

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {[
          ['Sent', stats.notifications?.SENT ?? 0],
          ['Pending', stats.notifications?.PENDING ?? 0],
          ['Failed', stats.notifications?.FAILED ?? 0],
          ['Contacts', stats.contacts ?? 0],
          ['Fan-outs complete', stats.fanouts?.COMPLETED ?? 0],
          ['Fan-outs failed', stats.fanouts?.FAILED ?? 0],
          ['Departments delivered', stats.departments?.DELIVERED ?? 0],
          ['Departments failed', stats.departments?.FAILED ?? 0],
        ].map(([label, value]) => (
          <div key={String(label)} className="rounded-xl border border-slate-200 bg-white p-4">
            <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">{String(label)}</p>
            <p className="mt-2 text-xl font-bold text-ink">{String(value)}</p>
          </div>
        ))}
      </div>

      <div className="card overflow-x-auto">
        <h2 className="text-sm font-bold uppercase tracking-wide text-slate-500">Recent notifications</h2>
        <table className="mt-3 min-w-full divide-y divide-slate-200">
          <thead>
            <tr>
              <th className="th">Recipient</th>
              <th className="th">Channel</th>
              <th className="th">Template</th>
              <th className="th">Status</th>
              <th className="th">Attempts</th>
              <th className="th">Error</th>
              <th className="th">Action</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {notifications.slice(0, 40).map((notification) => (
              <tr key={notification.id}>
                <td className="td font-mono text-xs">{notification.recipient}</td>
                <td className="td">
                  {notification.channel}
                  {notification.fallbackChannel ? ` → ${notification.fallbackChannel}` : ''}
                </td>
                <td className="td text-xs">{notification.template}</td>
                <td className="td">
                  <StatusBadge status={notification.status} />
                </td>
                <td className="td">{notification.attempts}</td>
                <td className="td max-w-xs truncate text-xs text-rose-600">
                  {notification.lastError ?? '—'}
                </td>
                <td className="td">
                  {notification.status === 'FAILED' ? (
                    <button
                      className="btn-secondary px-2 py-1 text-xs"
                      onClick={() => void retry(notification.id)}
                    >
                      Retry
                    </button>
                  ) : (
                    '—'
                  )}
                </td>
              </tr>
            ))}
            {notifications.length === 0 ? (
              <tr>
                <td className="td text-slate-400" colSpan={7}>
                  No notifications yet.
                </td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <div className="card overflow-x-auto">
          <h2 className="text-sm font-bold uppercase tracking-wide text-slate-500">Result fan-outs</h2>
          <table className="mt-3 min-w-full divide-y divide-slate-200">
            <thead>
              <tr>
                <th className="th">Publication</th>
                <th className="th">Kind</th>
                <th className="th">Status</th>
                <th className="th">Created</th>
                <th className="th">Total</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {fanouts.map((fanout) => (
                <tr key={fanout.id}>
                  <td className="td font-mono text-xs">{String(fanout.publicationId).slice(0, 8)}</td>
                  <td className="td">{fanout.kind}</td>
                  <td className="td">
                    <StatusBadge status={fanout.status} />
                  </td>
                  <td className="td">{fanout.created}</td>
                  <td className="td">{fanout.total}</td>
                </tr>
              ))}
              {fanouts.length === 0 ? (
                <tr>
                  <td className="td text-slate-400" colSpan={5}>
                    No fan-outs.
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>

        <div className="card overflow-x-auto">
          <h2 className="text-sm font-bold uppercase tracking-wide text-slate-500">
            Department deliveries
          </h2>
          <table className="mt-3 min-w-full divide-y divide-slate-200">
            <thead>
              <tr>
                <th className="th">Department</th>
                <th className="th">Kind</th>
                <th className="th">Revision</th>
                <th className="th">Status</th>
                <th className="th">Attempts</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {deliveries.map((delivery) => (
                <tr key={delivery.id}>
                  <td className="td">{delivery.departmentId}</td>
                  <td className="td">{delivery.kind}</td>
                  <td className="td">{delivery.resultRevision}</td>
                  <td className="td">
                    <StatusBadge status={delivery.status} />
                  </td>
                  <td className="td">{delivery.attempts}</td>
                </tr>
              ))}
              {deliveries.length === 0 ? (
                <tr>
                  <td className="td text-slate-400" colSpan={5}>
                    No department deliveries.
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
