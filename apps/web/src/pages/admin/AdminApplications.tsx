import { useEffect, useState } from 'react';
import { api } from '../../lib/api';
import { ErrorBox, StatusBadge, SuccessBox } from '../../components/ui';

export function AdminApplications() {
  const [applications, setApplications] = useState<any[]>([]);
  const [objections, setObjections] = useState<any[]>([]);
  const [refunds, setRefunds] = useState<any[]>([]);
  const [filter, setFilter] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  async function load() {
    try {
      const [applicationResponse, objectionResponse, refundResponse] = await Promise.all([
        api.adminApplications(filter.length === 0 ? undefined : filter),
        api.adminObjections(),
        api.adminRefunds(),
      ]);
      setApplications(applicationResponse.items as any[]);
      setObjections(objectionResponse.items as any[]);
      setRefunds(refundResponse.refunds as any[]);
      setError(null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not load applications');
    }
  }

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filter]);

  async function decide(id: string, decision: 'UPHELD' | 'REJECTED') {
    setError(null);
    setMessage(null);
    try {
      await api.decideObjection(id, {
        decision,
        reason: decision === 'UPHELD' ? 'Answer key corrected' : 'Objection without merit',
      });
      setMessage(
        decision === 'UPHELD'
          ? 'Objection upheld; a single refund has been queued.'
          : 'Objection rejected.',
      );
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Decision failed');
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-ink">Applications and objections</h1>
          <p className="text-sm text-slate-500">Fee state, waiver and objection adjudication.</p>
        </div>
        <div className="flex items-center gap-2">
          <select className="input w-48" value={filter} onChange={(e) => setFilter(e.target.value)}>
            <option value="">All statuses</option>
            {['DRAFT', 'FEE_PENDING', 'FEE_WAIVED', 'FEE_PAID'].map((status) => (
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

      <div className="card overflow-x-auto">
        <h2 className="text-sm font-bold uppercase tracking-wide text-slate-500">Applications</h2>
        <table className="mt-3 min-w-full divide-y divide-slate-200">
          <thead>
            <tr>
              <th className="th">Number</th>
              <th className="th">Candidate</th>
              <th className="th">Category</th>
              <th className="th">Status</th>
              <th className="th">Fee</th>
              <th className="th">Payments</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {applications.map((application) => (
              <tr key={application.id}>
                <td className="td font-mono text-xs">{application.applicationNumber}</td>
                <td className="td">
                  {application.candidate?.fullName}
                  <span className="block text-xs text-slate-400">
                    {application.candidate?.email}
                  </span>
                </td>
                <td className="td">
                  {application.candidate?.category}
                  {application.candidate?.isPwd ? ' · PwD' : ''}
                </td>
                <td className="td">
                  <StatusBadge status={application.status} />
                </td>
                <td className="td">₹{(application.feePaise / 100).toFixed(2)}</td>
                <td className="td text-xs">
                  {(application.payments as any[])
                    .map((payment) => `${payment.purpose}:${payment.status}`)
                    .join(', ') || '—'}
                </td>
              </tr>
            ))}
            {applications.length === 0 ? (
              <tr>
                <td className="td text-slate-400" colSpan={6}>
                  No applications yet.
                </td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </div>

      <div className="card overflow-x-auto">
        <h2 className="text-sm font-bold uppercase tracking-wide text-slate-500">Objections</h2>
        <table className="mt-3 min-w-full divide-y divide-slate-200">
          <thead>
            <tr>
              <th className="th">Question</th>
              <th className="th">Application</th>
              <th className="th">Reason</th>
              <th className="th">Status</th>
              <th className="th">Refund</th>
              <th className="th">Decision</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {objections.map((objection) => (
              <tr key={objection.id}>
                <td className="td">{objection.questionId}</td>
                <td className="td text-xs font-mono">{objection.applicationId?.slice(0, 8)}</td>
                <td className="td max-w-xs truncate text-xs">{objection.reason}</td>
                <td className="td">
                  <StatusBadge status={objection.status} />
                </td>
                <td className="td">
                  {objection.refund === null || objection.refund === undefined ? (
                    '—'
                  ) : (
                    <StatusBadge status={objection.refund.status} />
                  )}
                </td>
                <td className="td">
                  {objection.status === 'SUBMITTED' ? (
                    <div className="flex gap-1">
                      <button
                        className="btn-primary px-2 py-1 text-xs"
                        onClick={() => void decide(objection.id, 'UPHELD')}
                      >
                        Uphold
                      </button>
                      <button
                        className="btn-danger px-2 py-1 text-xs"
                        onClick={() => void decide(objection.id, 'REJECTED')}
                      >
                        Reject
                      </button>
                    </div>
                  ) : (
                    <span className="text-xs text-slate-400">decided</span>
                  )}
                </td>
              </tr>
            ))}
            {objections.length === 0 ? (
              <tr>
                <td className="td text-slate-400" colSpan={6}>
                  No objections filed.
                </td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </div>

      <div className="card overflow-x-auto">
        <h2 className="text-sm font-bold uppercase tracking-wide text-slate-500">Refunds</h2>
        <table className="mt-3 min-w-full divide-y divide-slate-200">
          <thead>
            <tr>
              <th className="th">Refund</th>
              <th className="th">Amount</th>
              <th className="th">Status</th>
              <th className="th">Completed</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {refunds.map((refund) => (
              <tr key={refund.id}>
                <td className="td font-mono text-xs">{refund.id.slice(0, 8)}</td>
                <td className="td">₹{(refund.amountPaise / 100).toFixed(2)}</td>
                <td className="td">
                  <StatusBadge status={refund.status} />
                </td>
                <td className="td text-xs">{refund.completedAt ?? '—'}</td>
              </tr>
            ))}
            {refunds.length === 0 ? (
              <tr>
                <td className="td text-slate-400" colSpan={4}>
                  No refunds.
                </td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </div>
    </div>
  );
}
