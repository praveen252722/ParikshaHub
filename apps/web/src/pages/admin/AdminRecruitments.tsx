import { useCallback, useEffect, useState } from 'react';
import {
  api,
  type RecruitmentInput,
  type RecruitmentNotification,
} from '../../lib/api';
import { ErrorBox, Field, StatusBadge, SuccessBox } from '../../components/ui';

interface FormState {
  title: string;
  notificationNumber: string;
  department: string;
  totalVacancies: string;
  applicationStartAt: string;
  applicationEndAt: string;
  examDate: string;
  description: string;
  postId: string;
  feeRupees: string;
  waiverCategories: string[];
  waiverForPwd: boolean;
  acceptingApplications: boolean;
}

const EMPTY_FORM: FormState = {
  title: '',
  notificationNumber: '',
  department: '',
  totalVacancies: '',
  applicationStartAt: '',
  applicationEndAt: '',
  examDate: '',
  description: '',
  postId: '',
  feeRupees: '500',
  waiverCategories: ['SC', 'ST', 'PWD', 'ESM'],
  waiverForPwd: true,
  acceptingApplications: true,
};

function dateInput(value: string): string {
  return value.slice(0, 10);
}

function toIso(value: string): string {
  return new Date(`${value}T00:00:00.000Z`).toISOString();
}

function formatDate(value: string): string {
  return new Date(value).toLocaleDateString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

export function AdminRecruitments() {
  const [items, setItems] = useState<RecruitmentNotification[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<RecruitmentNotification | null>(null);
  const [form, setForm] = useState<FormState>(EMPTY_FORM);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const response = await api.adminRecruitments();
      setItems(response.items);
      setError(null);
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : 'Could not load recruitment notifications',
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  function openCreate() {
    setEditing(null);
    setForm(EMPTY_FORM);
    setFormOpen(true);
    setError(null);
    setMessage(null);
  }

  function openEdit(item: RecruitmentNotification) {
    setEditing(item);
    setForm({
      title: item.title,
      notificationNumber: item.notificationNumber,
      department: item.department,
      totalVacancies: String(item.totalVacancies),
      applicationStartAt: dateInput(item.applicationStartAt),
      applicationEndAt: dateInput(item.applicationEndAt),
      examDate: dateInput(item.examDate),
      description: item.description ?? '',
      postId: item.postId ?? '',
      feeRupees: String(item.feePaise / 100),
      waiverCategories: item.waiverCategories,
      waiverForPwd: item.waiverForPwd,
      acceptingApplications: item.acceptingApplications,
    });
    setFormOpen(true);
    setError(null);
    setMessage(null);
  }

  function validate(): string | null {
    if (form.title.trim().length < 3) {
      return 'Title must be at least 3 characters.';
    }
    if (form.notificationNumber.trim().length < 2) {
      return 'Notification number is required.';
    }
    if (form.department.trim().length < 2) {
      return 'Department is required.';
    }
    if (form.totalVacancies.trim().length === 0 || Number(form.totalVacancies) < 0) {
      return 'Total vacancies must be zero or more.';
    }
    if (form.feeRupees.trim().length === 0 || Number(form.feeRupees) < 0) {
      return 'Examination fee must be zero or more.';
    }
    if (
      form.applicationStartAt.length === 0 ||
      form.applicationEndAt.length === 0 ||
      form.examDate.length === 0
    ) {
      return 'Application start, application closing and examination dates are required.';
    }
    if (
      new Date(form.applicationStartAt).getTime() >=
      new Date(form.applicationEndAt).getTime()
    ) {
      return 'Application start date must be before the closing date.';
    }
    return null;
  }

  function payload(): RecruitmentInput {
    return {
      title: form.title.trim(),
      notificationNumber: form.notificationNumber.trim(),
      department: form.department.trim(),
      totalVacancies: Number(form.totalVacancies),
      applicationStartAt: toIso(form.applicationStartAt),
      applicationEndAt: toIso(form.applicationEndAt),
      examDate: toIso(form.examDate),
      description: form.description.trim().length === 0 ? undefined : form.description.trim(),
      postId: form.postId.trim().length === 0 ? undefined : form.postId.trim(),
      feePaise: Math.round(Number(form.feeRupees) * 100),
      waiverCategories: form.waiverCategories,
      waiverForPwd: form.waiverForPwd,
      acceptingApplications: form.acceptingApplications,
    };
  }

  async function save(publish: boolean) {
    const validation = validate();
    if (validation !== null) {
      setError(validation);
      setMessage(null);
      return;
    }

    setSaving(true);
    setError(null);
    setMessage(null);
    try {
      let id: string;
      if (editing === null) {
        const created = await api.createRecruitment(payload());
        id = created.recruitment.id;
      } else {
        await api.updateRecruitment(editing.id, payload());
        id = editing.id;
      }

      if (publish) {
        await api.publishRecruitment(id);
        setMessage('Notification published. It is now visible on the public homepage.');
      } else {
        setMessage(editing === null ? 'Draft saved.' : 'Notification updated.');
      }

      setFormOpen(false);
      setEditing(null);
      setForm(EMPTY_FORM);
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not save the notification');
    } finally {
      setSaving(false);
    }
  }

  async function publishExisting(item: RecruitmentNotification) {
    setError(null);
    setMessage(null);
    try {
      await api.publishRecruitment(item.id);
      setMessage(`${item.title} published.`);
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not publish the notification');
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-ink">Recruitment notifications</h1>
          <p className="text-sm text-slate-500">
            Create drafts, publish official notifications and control what appears on the public
            homepage.
          </p>
        </div>
        <button type="button" className="btn-primary" onClick={openCreate}>
          New notification
        </button>
      </div>

      <div aria-live="polite" className="space-y-3">
        <ErrorBox error={error} />
        <SuccessBox message={message} />
      </div>

      {formOpen ? (
        <form
          className="card space-y-4"
          onSubmit={(event) => {
            event.preventDefault();
            void save(false);
          }}
        >
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="text-lg font-bold text-ink">
                {editing === null ? 'Create recruitment notification' : 'Edit recruitment notification'}
              </h2>
              <p className="mt-1 text-sm text-slate-500">
                Drafts are hidden from the public homepage. Publish when the notification is ready.
              </p>
            </div>
            <button
              type="button"
              className="btn-secondary"
              onClick={() => {
                setFormOpen(false);
                setEditing(null);
                setError(null);
              }}
            >
              Cancel
            </button>
          </div>

          <div className="grid gap-4 md:grid-cols-2">
            <div className="md:col-span-2">
              <Field label="Recruitment title">
                <input
                  className="input"
                  value={form.title}
                  onChange={(event) => setForm({ ...form, title: event.target.value })}
                  required
                />
              </Field>
            </div>
            <Field label="Notification number">
              <input
                className="input"
                value={form.notificationNumber}
                onChange={(event) =>
                  setForm({ ...form, notificationNumber: event.target.value })
                }
                placeholder="SSB/2026/001"
                required
              />
            </Field>
            <Field label="Department">
              <input
                className="input"
                value={form.department}
                onChange={(event) => setForm({ ...form, department: event.target.value })}
                placeholder="Staff Selection Board"
                required
              />
            </Field>
            <Field label="Total vacancies">
              <input
                className="input"
                type="number"
                min={0}
                value={form.totalVacancies}
                onChange={(event) => setForm({ ...form, totalVacancies: event.target.value })}
                required
              />
            </Field>
            <Field label="Post ID" hint="Optional. Matches the postId used by candidate applications.">
              <input
                className="input"
                value={form.postId}
                onChange={(event) => setForm({ ...form, postId: event.target.value })}
                placeholder="PSB-CLERK-2026"
              />
            </Field>
            <Field label="Examination fee (₹)">
              <input
                className="input"
                type="number"
                min={0}
                step={1}
                value={form.feeRupees}
                onChange={(event) => setForm({ ...form, feeRupees: event.target.value })}
                required
              />
            </Field>
            <div className="flex items-end pb-2">
              <label className="flex items-center gap-2 text-sm font-medium text-slate-700">
                <input
                  type="checkbox"
                  className="h-4 w-4 rounded border-slate-300 text-brand-600 focus:ring-brand-500"
                  checked={form.waiverForPwd}
                  onChange={(event) => setForm({ ...form, waiverForPwd: event.target.checked })}
                />
                Waive fee for PwD candidates
              </label>
            </div>
            <div className="md:col-span-2">
              <span className="label">Fee waiver categories</span>
              <div className="flex flex-wrap gap-4 rounded-xl border border-slate-200 p-3">
                {['SC', 'ST', 'PWD', 'ESM'].map((category) => (
                  <label key={category} className="flex items-center gap-2 text-sm font-medium text-slate-700">
                    <input
                      type="checkbox"
                      className="h-4 w-4 rounded border-slate-300 text-brand-600 focus:ring-brand-500"
                      checked={form.waiverCategories.includes(category)}
                      onChange={(event) =>
                        setForm({
                          ...form,
                          waiverCategories: event.target.checked
                            ? [...form.waiverCategories, category]
                            : form.waiverCategories.filter((value) => value !== category),
                        })
                      }
                    />
                    {category}
                  </label>
                ))}
              </div>
              <p className="mt-1 text-xs text-slate-400">
                Candidates in these categories pay zero. The fee is calculated from this recruitment
                configuration when the application is saved.
              </p>
            </div>
            <Field label="Application start date">
              <input
                className="input"
                type="date"
                value={form.applicationStartAt}
                onChange={(event) =>
                  setForm({ ...form, applicationStartAt: event.target.value })
                }
                required
              />
            </Field>
            <Field label="Application closing date">
              <input
                className="input"
                type="date"
                value={form.applicationEndAt}
                onChange={(event) =>
                  setForm({ ...form, applicationEndAt: event.target.value })
                }
                required
              />
            </Field>
            <Field label="Examination date">
              <input
                className="input"
                type="date"
                value={form.examDate}
                onChange={(event) => setForm({ ...form, examDate: event.target.value })}
                required
              />
            </Field>
            <div className="flex items-end pb-2">
              <label className="flex items-center gap-2 text-sm font-medium text-slate-700">
                <input
                  type="checkbox"
                  className="h-4 w-4 rounded border-slate-300 text-brand-600 focus:ring-brand-500"
                  checked={form.acceptingApplications}
                  onChange={(event) =>
                    setForm({ ...form, acceptingApplications: event.target.checked })
                  }
                />
                Accepting applications
              </label>
            </div>
            <div className="md:col-span-2">
              <Field label="Description" hint="Shown on the notification detail view.">
                <textarea
                  className="input min-h-24"
                  rows={3}
                  value={form.description}
                  onChange={(event) => setForm({ ...form, description: event.target.value })}
                />
              </Field>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 border-t border-slate-100 pt-4">
            <button type="submit" className="btn-secondary" disabled={saving}>
              {saving
                ? 'Saving...'
                : editing === null
                  ? 'Save draft'
                  : editing.status === 'PUBLISHED'
                    ? 'Save changes'
                    : 'Save draft'}
            </button>
            {editing === null || editing.status !== 'PUBLISHED' ? (
              <button
                type="button"
                className="btn-primary"
                disabled={saving}
                onClick={() => void save(true)}
              >
                {saving ? 'Publishing...' : 'Publish'}
              </button>
            ) : null}
            <span className="text-xs text-slate-400">
              Only published notifications are returned by the public API.
            </span>
          </div>
        </form>
      ) : null}

      <div className="card overflow-x-auto">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-bold uppercase tracking-wide text-slate-500">
            All notifications
          </h2>
          <button type="button" className="btn-secondary px-3 py-1.5 text-xs" onClick={() => void load()}>
            Refresh
          </button>
        </div>
        <table className="mt-3 min-w-full divide-y divide-slate-200">
          <thead>
            <tr>
              <th className="th">Notification</th>
              <th className="th">Department</th>
              <th className="th">Vacancies</th>
              <th className="th">Application window</th>
              <th className="th">Exam</th>
              <th className="th">Status</th>
              <th className="th">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {items.map((item) => (
              <tr key={item.id}>
                <td className="td">
                  <span className="block font-semibold text-ink">{item.title}</span>
                  <span className="block text-xs text-slate-400">{item.notificationNumber}</span>
                </td>
                <td className="td">{item.department}</td>
                <td className="td">{item.totalVacancies.toLocaleString('en-IN')}</td>
                <td className="td text-xs">
                  {formatDate(item.applicationStartAt)} – {formatDate(item.applicationEndAt)}
                </td>
                <td className="td text-xs">{formatDate(item.examDate)}</td>
                <td className="td">
                  <div className="flex flex-wrap gap-1">
                    <StatusBadge status={item.status} />
                    {item.status === 'PUBLISHED' ? (
                      <StatusBadge
                        status={item.closingSoon ? 'CLOSING_SOON' : item.applicationStatus}
                      />
                    ) : null}
                  </div>
                </td>
                <td className="td">
                  <div className="flex flex-wrap gap-1">
                    <button
                      type="button"
                      className="btn-secondary px-2 py-1 text-xs"
                      onClick={() => openEdit(item)}
                    >
                      Edit
                    </button>
                    {item.status === 'DRAFT' ? (
                      <button
                        type="button"
                        className="btn-primary px-2 py-1 text-xs"
                        onClick={() => void publishExisting(item)}
                      >
                        Publish
                      </button>
                    ) : null}
                  </div>
                </td>
              </tr>
            ))}
            {items.length === 0 ? (
              <tr>
                <td className="td text-slate-400" colSpan={7}>
                  {loading
                    ? 'Loading notifications...'
                    : 'No notifications yet. Create the first recruitment notification.'}
                </td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </div>
    </div>
  );
}
