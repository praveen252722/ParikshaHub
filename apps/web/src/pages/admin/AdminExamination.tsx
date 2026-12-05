import { useEffect, useState } from 'react';
import { api } from '../../lib/api';
import { ErrorBox, Field, StatusBadge, SuccessBox } from '../../components/ui';

export function AdminExamination() {
  const [districts, setDistricts] = useState<any[]>([]);
  const [shifts, setShifts] = useState<any[]>([]);
  const [centres, setCentres] = useState<any[]>([]);
  const [runs, setRuns] = useState<any[]>([]);
  const [overview, setOverview] = useState<Record<string, any>>({});
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const [districtForm, setDistrictForm] = useState({ code: '', name: '' });
  const [shiftForm, setShiftForm] = useState({
    code: 'S1',
    examDay: '1',
    number: '1',
    startsAt: '2026-12-12T09:00',
    endsAt: '2026-12-12T11:00',
  });
  const [centreForm, setCentreForm] = useState({
    districtId: '',
    code: '',
    name: '',
    capacity: '600',
    groundFloorSeats: '20',
    scribeSeats: '20',
  });
  const [cancel, setCancel] = useState({ centreId: '', reason: 'Building unavailable' });

  async function load() {
    try {
      const [districtResponse, shiftResponse, centreResponse, runResponse, overviewResponse] =
        await Promise.all([
          api.districts(),
          api.shifts(),
          api.listCentres(),
          api.allocationRuns(),
          api.examOverview(),
        ]);
      setDistricts(districtResponse.districts);
      setShifts(shiftResponse.shifts);
      setCentres(centreResponse.centres as any[]);
      setRuns(runResponse.runs as any[]);
      setOverview(overviewResponse);
      setError(null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not load examination data');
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

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-ink">Examination setup</h1>
          <p className="text-sm text-slate-500">
            Districts, centres, shifts, deterministic allocation and admit cards.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            className="btn-primary"
            onClick={() =>
              run(async () => {
                const response = await api.runAllocation();
                return `Allocation run ${String(response.runId)} ${response.queued ? 'queued' : 'not queued'}.`;
              })
            }
          >
            Run allocation
          </button>
          <button
            className="btn-secondary"
            onClick={() =>
              run(async () => {
                const response = await api.runAdmitCards();
                return `Admit-card run queued for allocation ${String(response.runId)}.`;
              })
            }
          >
            Generate admit cards
          </button>
        </div>
      </div>

      <ErrorBox error={error} />
      <SuccessBox message={message} />

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {[
          ['Districts', overview.districts],
          ['Active centres', overview.activeCentres],
          ['Candidates', overview.candidates],
          ['Allocated', overview.allocated],
          ['Unallocated', overview.unallocated],
          ['Closures', overview.centreClosures],
          ['Shifts', overview.shifts],
          ['Admit cards', JSON.stringify(overview.admitCards ?? {})],
        ].map(([label, value]) => (
          <div key={String(label)} className="rounded-xl border border-slate-200 bg-white p-4">
            <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">{String(label)}</p>
            <p className="mt-2 text-xl font-bold text-ink">{String(value ?? '—')}</p>
          </div>
        ))}
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <form
          className="card space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            void run(async () => {
              await api.createDistrict(districtForm);
              setDistrictForm({ code: '', name: '' });
              return 'District saved.';
            });
          }}
        >
          <h2 className="text-sm font-bold uppercase tracking-wide text-slate-500">Add district</h2>
          <Field label="Code">
            <input
              className="input"
              value={districtForm.code}
              onChange={(e) => setDistrictForm((f) => ({ ...f, code: e.target.value }))}
              required
            />
          </Field>
          <Field label="Name">
            <input
              className="input"
              value={districtForm.name}
              onChange={(e) => setDistrictForm((f) => ({ ...f, name: e.target.value }))}
              required
            />
          </Field>
          <button className="btn-secondary w-full">Save district</button>
          <p className="text-xs text-slate-400">{districts.length} districts configured</p>
        </form>

        <form
          className="card space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            void run(async () => {
              await api.createShift({
                code: shiftForm.code,
                examDay: Number(shiftForm.examDay),
                number: Number(shiftForm.number),
                startsAt: new Date(shiftForm.startsAt).toISOString(),
                endsAt: new Date(shiftForm.endsAt).toISOString(),
              });
              return 'Shift saved. Add centres after all shifts exist.';
            });
          }}
        >
          <h2 className="text-sm font-bold uppercase tracking-wide text-slate-500">Add shift</h2>
          <div className="grid grid-cols-3 gap-2">
            <Field label="Code">
              <input
                className="input"
                value={shiftForm.code}
                onChange={(e) => setShiftForm((f) => ({ ...f, code: e.target.value }))}
                required
              />
            </Field>
            <Field label="Day">
              <input
                className="input"
                type="number"
                value={shiftForm.examDay}
                onChange={(e) => setShiftForm((f) => ({ ...f, examDay: e.target.value }))}
                required
              />
            </Field>
            <Field label="Shift">
              <input
                className="input"
                type="number"
                value={shiftForm.number}
                onChange={(e) => setShiftForm((f) => ({ ...f, number: e.target.value }))}
                required
              />
            </Field>
          </div>
          <Field label="Starts at">
            <input
              className="input"
              type="datetime-local"
              value={shiftForm.startsAt}
              onChange={(e) => setShiftForm((f) => ({ ...f, startsAt: e.target.value }))}
              required
            />
          </Field>
          <Field label="Ends at">
            <input
              className="input"
              type="datetime-local"
              value={shiftForm.endsAt}
              onChange={(e) => setShiftForm((f) => ({ ...f, endsAt: e.target.value }))}
              required
            />
          </Field>
          <button className="btn-secondary w-full">Save shift</button>
          <p className="text-xs text-slate-400">{shifts.length} shifts configured</p>
        </form>

        <form
          className="card space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            void run(async () => {
              await api.createCentre({
                districtId: centreForm.districtId,
                code: centreForm.code,
                name: centreForm.name,
                capacity: Number(centreForm.capacity),
                groundFloorSeats: Number(centreForm.groundFloorSeats),
                scribeSeats: Number(centreForm.scribeSeats),
              });
              setCentreForm((f) => ({ ...f, code: '', name: '' }));
              return 'Centre saved with capacity for every shift.';
            });
          }}
        >
          <h2 className="text-sm font-bold uppercase tracking-wide text-slate-500">Add centre</h2>
          <Field label="District">
            <select
              className="input"
              value={centreForm.districtId}
              onChange={(e) => setCentreForm((f) => ({ ...f, districtId: e.target.value }))}
              required
            >
              <option value="">Select district</option>
              {districts.map((district) => (
                <option key={district.id} value={district.id}>
                  {district.name}
                </option>
              ))}
            </select>
          </Field>
          <div className="grid grid-cols-2 gap-2">
            <Field label="Code">
              <input
                className="input"
                value={centreForm.code}
                onChange={(e) => setCentreForm((f) => ({ ...f, code: e.target.value }))}
                required
              />
            </Field>
            <Field label="Name">
              <input
                className="input"
                value={centreForm.name}
                onChange={(e) => setCentreForm((f) => ({ ...f, name: e.target.value }))}
                required
              />
            </Field>
          </div>
          <div className="grid grid-cols-3 gap-2">
            <Field label="Seats">
              <input
                className="input"
                type="number"
                value={centreForm.capacity}
                onChange={(e) => setCentreForm((f) => ({ ...f, capacity: e.target.value }))}
                required
              />
            </Field>
            <Field label="Ground">
              <input
                className="input"
                type="number"
                value={centreForm.groundFloorSeats}
                onChange={(e) => setCentreForm((f) => ({ ...f, groundFloorSeats: e.target.value }))}
                required
              />
            </Field>
            <Field label="Scribe">
              <input
                className="input"
                type="number"
                value={centreForm.scribeSeats}
                onChange={(e) => setCentreForm((f) => ({ ...f, scribeSeats: e.target.value }))}
                required
              />
            </Field>
          </div>
          <button className="btn-secondary w-full">Save centre</button>
          <p className="text-xs text-slate-400">{centres.length} centres configured</p>
        </form>
      </div>

      <div className="card overflow-x-auto">
        <h2 className="text-sm font-bold uppercase tracking-wide text-slate-500">Allocation runs</h2>
        <table className="mt-3 min-w-full divide-y divide-slate-200">
          <thead>
            <tr>
              <th className="th">Run</th>
              <th className="th">Status</th>
              <th className="th">Assigned</th>
              <th className="th">Unallocated</th>
              <th className="th">Plan hash</th>
              <th className="th">Finished</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {runs.map((run) => (
              <tr key={run.id}>
                <td className="td font-mono text-xs">{run.id.slice(0, 8)}</td>
                <td className="td">
                  <StatusBadge status={run.status} />
                </td>
                <td className="td">{run.assignments}</td>
                <td className="td">{run.unallocated}</td>
                <td className="td font-mono text-xs">{run.planHash?.slice(0, 12) ?? '—'}</td>
                <td className="td text-xs">{run.finishedAt?.slice(0, 19).replace('T', ' ') ?? '—'}</td>
              </tr>
            ))}
            {runs.length === 0 ? (
              <tr>
                <td className="td text-slate-400" colSpan={6}>
                  No allocation runs yet.
                </td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </div>

      <form
        className="card"
        onSubmit={(e) => {
          e.preventDefault();
          void run(async () => {
            const response = await api.cancelCentre(cancel.centreId, cancel.reason);
            return `Centre closed. ${String(response.moved)} candidate(s) moved.`;
          });
        }}
      >
        <h2 className="text-sm font-bold uppercase tracking-wide text-slate-500">Close a centre</h2>
        <div className="mt-3 grid gap-2 sm:grid-cols-3">
          <select
            className="input"
            value={cancel.centreId}
            onChange={(e) => setCancel((f) => ({ ...f, centreId: e.target.value }))}
            required
          >
            <option value="">Select centre</option>
            {centres.map((centre) => (
              <option key={centre.id} value={centre.id}>
                {centre.code} · {centre.name}
              </option>
            ))}
          </select>
          <input
            className="input"
            value={cancel.reason}
            onChange={(e) => setCancel((f) => ({ ...f, reason: e.target.value }))}
            required
          />
          <button className="btn-danger">Close and reallocate</button>
        </div>
      </form>
    </div>
  );
}
