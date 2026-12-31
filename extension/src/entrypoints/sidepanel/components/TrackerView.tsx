import { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Bell,
  CheckCircle2,
  ClipboardList,
  Download,
  ExternalLink,
  FileText,
  Plus,
  Trash2,
} from 'lucide-react';
import { backendClient } from '../../../lib/backend-client';
import { storage } from '../../../lib/storage';
import type { BackendHealth } from '../../../types/ai';
import type { EvaluationResult } from '../../../types/evaluation';
import {
  TRACKER_STATUSES,
  type DuplicateMatch,
  type TrackerEntry,
  type TrackerStatus,
  type TrackerSummary,
} from '../../../types/tracker';

interface Props {
  entries: TrackerEntry[];
  evaluations: EvaluationResult[];
  backendHealth: BackendHealth | null;
  onUpdateEntries: (next: TrackerEntry[]) => Promise<void>;
  onOpenDraftsForEvaluation: (evaluation: EvaluationResult) => void;
}

type FilterMode = 'ALL' | 'READY' | 'APPLIED' | 'INTERVIEW' | 'FOLLOWUPS';

function downloadTextFile(content: string, filename: string, mimeType: string) {
  const withBom = mimeType.includes('text/csv') ? `\uFEFF${content}` : content;
  const blob = new Blob([withBom], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

function escapeCsvCellLocal(raw: string): string {
  let val = raw ?? '';
  if (val.length > 0 && /^[=+\-@\t\r]/.test(val)) {
    val = `'${val}`;
  }
  return `"${val.replace(/"/g, '""')}"`;
}

function buildLocalCsvFallback(
  entries: TrackerEntry[],
  evaluations: EvaluationResult[],
  tailoredCvs: Record<string, unknown>,
  outreachPacks: Record<string, unknown>,
): string {
  const header =
    '#,Date,Company,Via,Role,Location,Platform,Score,Decision,Status,PDF,TailoredCV,OutreachReady,CVMatch,RoleAlignment,CompensationFit,CultureSignals,RedFlagDeductions,MatchedRequirements,MissingSkills,RedFlags,Summary,PostingClosed,InjectionWarnings,ProviderUsed,EvaluatedAt,LastContact,UpdatedAt,URL,Notes,TrackerID,EvaluationID\n';
  const evalById = new Map(evaluations.map((ev) => [ev.id, ev]));
  const rows = entries.map((e, i) => {
    const ev =
      (e.evaluationId ? evalById.get(e.evaluationId) : undefined) ??
      evaluations.find((cand) => e.url && cand.jd?.url === e.url);
    const jd = ev?.jd;
    const dim = ev?.dimensions;
    const evalId = e.evaluationId || ev?.id || '';
    const matched = (ev?.weightedRequirements ?? [])
      .filter((r) => r.status === 'matched')
      .map((r) => r.requirement)
      .join('; ');
    const cols = [
      String(i + 1),
      e.date || '',
      e.company || jd?.company || '?',
      e.via || '-',
      e.role || jd?.title || '',
      jd?.location || '',
      e.platform || jd?.platform || '',
      e.score != null ? e.score.toFixed(1) : ev ? ev.globalScore.toFixed(1) : 'N/A',
      ev?.decision || '',
      e.status,
      e.pdfReady ? 'YES' : 'NO',
      evalId && evalId in tailoredCvs ? 'YES' : 'NO',
      evalId && evalId in outreachPacks ? 'YES' : 'NO',
      dim ? dim.cvMatch.toFixed(1) : '',
      dim ? dim.roleAlignment.toFixed(1) : '',
      dim ? dim.compensationFit.toFixed(1) : '',
      dim ? dim.cultureSignals.toFixed(1) : '',
      dim ? dim.redFlagDeductions.toFixed(1) : '',
      matched,
      (ev?.missingSkills ?? []).join('; '),
      (ev?.redFlags ?? []).join('; '),
      ev?.summary || '',
      jd ? (jd.isLikelyClosed ? 'YES' : 'NO') : '',
      (jd?.injectionWarnings ?? []).join('; '),
      ev?.providerUsed || '',
      ev?.evaluatedAt || '',
      e.lastContactAt || '',
      e.updatedAt || '',
      e.url || jd?.url || '',
      e.notes || '',
      e.id || '',
      evalId,
    ];
    return `${cols.map((c, colIdx) => (colIdx === 0 ? c : escapeCsvCellLocal(c))).join(',')}\n`;
  });
  return `${header}${rows.join('')}`;
}

export default function TrackerView({
  entries,
  evaluations,
  backendHealth,
  onUpdateEntries,
  onOpenDraftsForEvaluation,
}: Props) {
  const [summary, setSummary] = useState<TrackerSummary | null>(null);
  const [filter, setFilter] = useState<FilterMode>('ALL');
  const [showAddForm, setShowAddForm] = useState(false);
  const [company, setCompany] = useState('');
  const [via, setVia] = useState('');
  const [role, setRole] = useState('');
  const [url, setUrl] = useState('');
  const [status, setStatus] = useState<TrackerStatus>('Applied');
  const [notes, setNotes] = useState('');
  const [dupWarning, setDupWarning] = useState<DuplicateMatch[] | null>(null);
  const [busyAction, setBusyAction] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    async function loadSummary() {
      if (!backendHealth) return;
      try {
        const res = await backendClient.summarizeTracker(entries);
        if (!cancelled) setSummary(res);
      } catch {
        // Ignore transient offline errors; local list stays visible.
      }
    }
    void loadSummary();
    return () => {
      cancelled = true;
    };
  }, [entries, backendHealth]);

  const overdueIds = useMemo(
    () => new Set((summary?.followUps ?? []).map((f) => f.trackerId)),
    [summary],
  );

  const visibleEntries = useMemo(() => {
    return entries.filter((e) => {
      if (filter === 'READY') {
        return e.status === 'Ready' || (e.status === 'Evaluated' && (e.score ?? 0) >= 6.0);
      }
      if (filter === 'APPLIED') {
        return e.status === 'Applied' || e.status === 'Responded' || e.status === 'Assessment';
      }
      if (filter === 'INTERVIEW') {
        return e.status === 'Interview' || e.status === 'Offer';
      }
      if (filter === 'FOLLOWUPS') {
        return overdueIds.has(e.id);
      }
      return true;
    });
  }, [entries, filter, overdueIds]);

  async function handleStatusChange(id: string, nextStatus: TrackerStatus) {
    const today = new Date().toISOString().slice(0, 10);
    const next = entries.map((e) => {
      if (e.id !== id) return e;
      const shouldStampContact =
        nextStatus === 'Applied' || nextStatus === 'Responded' || nextStatus === 'Interview';
      return {
        ...e,
        status: nextStatus,
        lastContactAt: shouldStampContact ? today : e.lastContactAt,
        updatedAt: new Date().toISOString(),
      };
    });
    await onUpdateEntries(next);
  }

  async function handleNotesBlur(id: string, nextNotes: string) {
    const next = entries.map((e) =>
      e.id === id ? { ...e, notes: nextNotes, updatedAt: new Date().toISOString() } : e,
    );
    await onUpdateEntries(next);
  }

  async function handleLogContactToday(id: string) {
    const today = new Date().toISOString().slice(0, 10);
    const next = entries.map((e) =>
      e.id === id ? { ...e, lastContactAt: today, updatedAt: new Date().toISOString() } : e,
    );
    await onUpdateEntries(next);
    setNotice(`Logged touchpoint today (${today}).`);
  }

  async function handleDelete(id: string) {
    await onUpdateEntries(entries.filter((e) => e.id !== id));
  }

  async function handleAddManual(force = false) {
    if (!role.trim()) {
      setError('Role title is required.');
      return;
    }
    const today = new Date().toISOString().slice(0, 10);
    const candidate: TrackerEntry = {
      id: `trk-${crypto.randomUUID()}`,
      date: today,
      company: company.trim() || '?',
      via: via.trim() || undefined,
      role: role.trim(),
      url: url.trim() || undefined,
      platform: 'manual',
      score: null,
      status,
      pdfReady: false,
      notes: notes.trim(),
      lastContactAt: status === 'Applied' || status === 'Interview' ? today : undefined,
      updatedAt: new Date().toISOString(),
    };

    if (!force && backendHealth && entries.length > 0) {
      setBusyAction(true);
      try {
        const dup = await backendClient.checkTrackerDuplicate(candidate, entries);
        if (dup.duplicate) {
          setDupWarning(dup.matches);
          setBusyAction(false);
          return;
        }
      } catch {
        // Proceed if duplicate check fails.
      }
      setBusyAction(false);
    }

    await onUpdateEntries([candidate, ...entries]);
    setCompany('');
    setVia('');
    setRole('');
    setUrl('');
    setNotes('');
    setDupWarning(null);
    setShowAddForm(false);
    setError(null);
    setNotice('Added manual entry to tracker.');
  }

  async function handleCloseStale() {
    if (!backendHealth) return;
    setBusyAction(true);
    setError(null);
    try {
      const res = await backendClient.closeStaleTracker(entries, 60);
      if (res.affectedCount > 0) {
        await onUpdateEntries(res.entries);
        setNotice(`Closed ${res.affectedCount} silent Applied row(s) (>= 60 days) to Discarded.`);
      } else {
        setNotice('No Applied rows older than 60 days.');
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to close stale entries.');
    } finally {
      setBusyAction(false);
    }
  }

  async function handleExport(kind: 'csv' | 'md') {
    setBusyAction(true);
    setError(null);
    try {
      if (kind === 'csv') {
        const [tailoredCvs, outreachPacks] = await Promise.all([
          storage.getTailoredCvs(),
          storage.getOutreachPacks(),
        ]);
        const res = backendHealth
          ? await backendClient.exportTrackerCsv(entries, {
              evaluations,
              tailoredCvs,
              outreachPacks,
            })
          : {
              content: buildLocalCsvFallback(entries, evaluations, tailoredCvs, outreachPacks),
              filename: `careerpilot-applications-${new Date().toISOString().slice(0, 10)}.csv`,
            };
        downloadTextFile(res.content, res.filename, 'text/csv;charset=utf-8');
        setNotice(`Downloaded ${res.filename} (${entries.length} role(s) with full evaluation details).`);
      } else {
        if (!backendHealth) return;
        const res = await backendClient.exportTrackerMarkdown(entries);
        downloadTextFile(res.content, res.filename, 'text/markdown;charset=utf-8');
        setNotice(`Downloaded ${res.filename}`);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Export failed.');
    } finally {
      setBusyAction(false);
    }
  }

  return (
    <div className="space-y-3.5">
      {/* Header & Summary */}
      <section className="rounded-xl border border-slate-800 bg-slate-900/60 p-4 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 text-sm font-medium text-indigo-300">
            <ClipboardList className="h-4 w-4" />
            <span>Pipeline & Apply Queue</span>
          </div>
          <button
            onClick={() => {
              setShowAddForm((v) => !v);
              setDupWarning(null);
              setError(null);
            }}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-[11px] font-medium text-white"
          >
            <Plus className="h-3.5 w-3.5" />
            Add Role
          </button>
        </div>

        <div className="grid grid-cols-4 gap-1.5 text-center">
          <StatBox label="Total" value={String(summary?.total ?? entries.length)} />
          <StatBox label="Ready Queue" value={String(summary?.readyToApplyCount ?? 0)} accent="text-emerald-300" />
          <StatBox label="Avg Score" value={summary && summary.averageScore > 0 ? summary.averageScore.toFixed(1) : '—'} />
          <StatBox label="PDF Ready" value={String(summary?.pdfReadyCount ?? entries.filter((e) => e.pdfReady).length)} />
        </div>

        {/* Export & Bulk Close-Stale */}
        <div className="flex flex-wrap gap-1.5 pt-1 border-t border-slate-800">
          <button
            onClick={() => void handleExport('csv')}
            disabled={busyAction || entries.length === 0}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-700 bg-slate-950 hover:bg-slate-800 disabled:opacity-50 text-[11px] text-slate-200"
          >
            <Download className="h-3 w-3" />
            Export CSV
          </button>
          <button
            onClick={() => void handleExport('md')}
            disabled={busyAction || !backendHealth || entries.length === 0}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-700 bg-slate-950 hover:bg-slate-800 disabled:opacity-50 text-[11px] text-slate-200"
          >
            <FileText className="h-3 w-3" />
            applications.md
          </button>
          {summary && summary.staleAppliedCount > 0 && (
            <button
              onClick={() => void handleCloseStale()}
              disabled={busyAction}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-amber-500/40 bg-amber-500/10 hover:bg-amber-500/20 text-[11px] text-amber-200"
            >
              Close {summary.staleAppliedCount} Stale (&ge;60d)
            </button>
          )}
        </div>

        {notice && (
          <p className="text-[11px] text-emerald-300 bg-emerald-500/10 border border-emerald-500/30 rounded-lg p-2">
            {notice}
          </p>
        )}
        {error && (
          <p className="text-[11px] text-red-400 bg-red-500/10 border border-red-500/30 rounded-lg p-2">
            {error}
          </p>
        )}
      </section>

      {/* Manual Add Drawer (career-ops manual add + ? unknown company + Via) */}
      {showAddForm && (
        <section className="rounded-xl border border-indigo-500/30 bg-slate-900/80 p-3.5 space-y-2.5 text-xs">
          <p className="font-semibold text-indigo-300">Add Role Manually</p>
          <div className="grid grid-cols-2 gap-2">
            <input
              type="text"
              placeholder='Company (or "?" if confidential)'
              value={company}
              onChange={(e) => setCompany(e.target.value)}
              className="rounded-lg border border-slate-800 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-100"
            />
            <input
              type="text"
              placeholder="Via agency (optional)"
              value={via}
              onChange={(e) => setVia(e.target.value)}
              className="rounded-lg border border-slate-800 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-100"
            />
          </div>
          <input
            type="text"
            placeholder="Role title *"
            value={role}
            onChange={(e) => setRole(e.target.value)}
            className="w-full rounded-lg border border-slate-800 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-100"
          />
          <div className="grid grid-cols-2 gap-2">
            <input
              type="url"
              placeholder="Job URL (for duplicate check)"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              className="rounded-lg border border-slate-800 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-100"
            />
            <select
              value={status}
              onChange={(e) => setStatus(e.target.value as TrackerStatus)}
              className="rounded-lg border border-slate-800 bg-slate-950 px-2 py-1.5 text-xs text-slate-100"
            >
              {TRACKER_STATUSES.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          </div>
          <input
            type="text"
            placeholder="Notes (e.g., fintech, referred by ...)"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            className="w-full rounded-lg border border-slate-800 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-100"
          />

          {dupWarning && dupWarning.length > 0 && (
            <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-2 space-y-1 text-[11px] text-amber-200">
              <div className="flex items-center gap-1 font-semibold">
                <AlertCircle className="h-3.5 w-3.5" />
                <span>Duplicate Warning</span>
              </div>
              {dupWarning.map((m) => (
                <p key={m.existingId}>
                  • {m.company} — {m.role} ({m.status} on {m.date}) · {m.matchReason}
                </p>
              ))}
              <button
                onClick={() => void handleAddManual(true)}
                className="mt-1 px-2.5 py-1 rounded bg-amber-600 hover:bg-amber-500 text-white text-[11px]"
              >
                Add Anyway
              </button>
            </div>
          )}

          <div className="flex justify-end gap-2">
            <button
              onClick={() => setShowAddForm(false)}
              className="px-2.5 py-1 rounded-lg bg-slate-800 text-slate-300"
            >
              Cancel
            </button>
            <button
              onClick={() => void handleAddManual(false)}
              disabled={busyAction}
              className="px-3 py-1 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white font-medium"
            >
              Save Role
            </button>
          </div>
        </section>
      )}

      {/* Follow-up Cadence Banner */}
      {summary && summary.followUps.length > 0 && (
        <section className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 space-y-1.5">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-amber-200">
            <Bell className="h-3.5 w-3.5" />
            <span>Follow-ups Due ({summary.followUps.length})</span>
          </div>
          {summary.followUps.slice(0, 3).map((f) => (
            <div key={f.trackerId} className="flex items-center justify-between gap-2 text-[11px] text-amber-100">
              <span className="truncate">
                <strong>{f.company}</strong> — {f.suggestedAction}
              </span>
              <button
                onClick={() => void handleLogContactToday(f.trackerId)}
                className="shrink-0 px-2 py-0.5 rounded bg-amber-600/80 hover:bg-amber-500 text-[10px] text-white"
              >
                Log Touch
              </button>
            </div>
          ))}
        </section>
      )}

      {/* Filter Chips */}
      <div className="flex flex-wrap gap-1.5 text-[11px]">
        {(
          [
            ['ALL', `All (${entries.length})`],
            ['READY', `Ready Queue (${summary?.readyToApplyCount ?? 0})`],
            ['APPLIED', 'In Flight'],
            ['INTERVIEW', 'Interview / Offer'],
            ['FOLLOWUPS', `Follow-ups (${summary?.followUps.length ?? 0})`],
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            onClick={() => setFilter(key)}
            className={`px-2.5 py-1 rounded-full border ${
              filter === key
                ? 'border-indigo-500 bg-indigo-500/20 text-indigo-200'
                : 'border-slate-800 bg-slate-900/60 text-slate-400 hover:text-slate-200'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {/* Tracker Entries */}
      {visibleEntries.length === 0 ? (
        <section className="rounded-xl border border-slate-800 bg-slate-900/40 p-4 text-center text-xs text-slate-400">
          No applications match this filter yet. Evaluate a job in Evaluate or click Add Role above.
        </section>
      ) : (
        <div className="space-y-2.5">
          {visibleEntries.map((entry) => {
            const linkedEval = entry.evaluationId
              ? evaluations.find((ev) => ev.id === entry.evaluationId)
              : undefined;
            return (
              <article
                key={entry.id}
                className="rounded-xl border border-slate-800 bg-slate-900/60 p-3 space-y-2"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <h3 className="text-xs font-semibold text-white truncate">{entry.role}</h3>
                    <p className="text-[11px] text-slate-400 truncate">
                      {entry.company === '?' ? `Confidential${entry.via ? ` (via ${entry.via})` : ''}` : entry.company}
                      {entry.company !== '?' && entry.via ? ` via ${entry.via}` : ''} · {entry.date}
                    </p>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    {entry.score != null && (
                      <span className="px-1.5 py-0.5 rounded bg-slate-800 text-[10px] font-semibold text-indigo-300">
                        {entry.score.toFixed(1)}
                      </span>
                    )}
                    {entry.pdfReady && (
                      <span
                        title="Tailored CV Ready"
                        className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-emerald-500/15 border border-emerald-500/30 text-[10px] text-emerald-300"
                      >
                        <CheckCircle2 className="h-2.5 w-2.5" /> PDF
                      </span>
                    )}
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <select
                    value={entry.status}
                    onChange={(e) => void handleStatusChange(entry.id, e.target.value as TrackerStatus)}
                    className="rounded-lg border border-slate-800 bg-slate-950 px-2 py-1 text-[11px] text-slate-200"
                  >
                    {TRACKER_STATUSES.map((s) => (
                      <option key={s} value={s}>
                        {s}
                      </option>
                    ))}
                  </select>

                  {linkedEval && (
                    <button
                      onClick={() => onOpenDraftsForEvaluation(linkedEval)}
                      className="px-2 py-1 rounded bg-indigo-600/80 hover:bg-indigo-500 text-[10px] font-medium text-white"
                    >
                      Open Drafts
                    </button>
                  )}

                  {entry.url && (
                    <a
                      href={entry.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      title="Open job posting"
                      className="p-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-300"
                    >
                      <ExternalLink className="h-3 w-3" />
                    </a>
                  )}

                  <button
                    onClick={() => void handleDelete(entry.id)}
                    title="Delete row"
                    className="ml-auto p-1 rounded hover:bg-red-500/15 text-slate-500 hover:text-red-300"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>

                <input
                  type="text"
                  defaultValue={entry.notes}
                  placeholder="Notes..."
                  onBlur={(e) => {
                    if (e.target.value !== entry.notes) {
                      void handleNotesBlur(entry.id, e.target.value);
                    }
                  }}
                  className="w-full rounded border border-slate-800/80 bg-slate-950/60 px-2 py-1 text-[11px] text-slate-300 placeholder:text-slate-600"
                />
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}

function StatBox({
  label,
  value,
  accent = 'text-white',
}: {
  label: string;
  value: string;
  accent?: string;
}) {
  return (
    <div className="rounded-lg border border-slate-800 bg-slate-950/80 py-1.5 px-1">
      <div className={`text-sm font-bold ${accent}`}>{value}</div>
      <div className="text-[10px] text-slate-400">{label}</div>
    </div>
  );
}
