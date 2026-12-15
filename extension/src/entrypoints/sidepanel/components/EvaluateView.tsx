import { useState } from 'react';
import {
  AlertOctagon,
  AlertTriangle,
  Briefcase,
  CheckCircle2,
  ClipboardPaste,
  FileText,
  History,
  MinusCircle,
  ScanSearch,
  ShieldAlert,
  Sparkles,
  Wand2,
  XCircle,
} from 'lucide-react';
import { backendClient } from '../../../lib/backend-client';
import { buildPastedJd } from '../../../lib/jd-dom-extractor';
import { sendRuntimeMessage, type ActiveTabSummary } from '../../../lib/messaging';
import { BAND_META } from '../../../lib/score-bands';
import type { BackendHealth, BackendSettings, QuotaStatus } from '../../../types/ai';
import type { EvaluationResult, ExtractedJD } from '../../../types/evaluation';
import type { MasterCV, UserProfile } from '../../../types/profile';

interface EvaluateViewProps {
  activeTab: ActiveTabSummary | null;
  masterCv: MasterCV | null;
  userProfile: UserProfile;
  backendHealth: BackendHealth | null;
  quota: QuotaStatus | null;
  backendSettings: BackendSettings;
  capturedJd: ExtractedJD | null;
  activeEvaluation: EvaluationResult | null;
  evaluations: EvaluationResult[];
  onCaptureJd: (jd: ExtractedJD) => void;
  onSaveEvaluation: (evaluation: EvaluationResult) => Promise<void>;
  onSelectEvaluation: (evaluation: EvaluationResult) => void;
  onQuotaUpdate: (quota: QuotaStatus) => void;
  onGoToProfile: () => void;
  onGoToDrafts: () => void;
}

export default function EvaluateView({
  activeTab,
  masterCv,
  userProfile,
  backendHealth,
  quota,
  backendSettings,
  capturedJd,
  activeEvaluation,
  evaluations,
  onCaptureJd,
  onSaveEvaluation,
  onSelectEvaluation,
  onQuotaUpdate,
  onGoToProfile,
  onGoToDrafts,
}: EvaluateViewProps) {
  const [scanBusy, setScanBusy] = useState(false);
  const [evalBusy, setEvalBusy] = useState(false);
  const [scanError, setScanError] = useState<string | null>(null);
  const [evalError, setEvalError] = useState<string | null>(null);
  const [showPaste, setShowPaste] = useState(false);
  const [pasteTitle, setPasteTitle] = useState('');
  const [pasteCompany, setPasteCompany] = useState('');
  const [pasteText, setPasteText] = useState('');
  const [detectedSkills, setDetectedSkills] = useState<string[]>([]);

  const cvReady = Boolean(masterCv && (masterCv.fullName.trim() || masterCv.rawText?.trim()));

  async function processJdOnBackend(jd: ExtractedJD, hiddenBlockCount: number): Promise<ExtractedJD> {
    const [sanitized, skillsRes] = await Promise.all([
      backendClient.sanitizeJd(jd.rawText || jd.sanitizedText, hiddenBlockCount),
      backendClient.extractSkills(jd.rawText || jd.sanitizedText),
    ]);
    setDetectedSkills(skillsRes.skills);
    return {
      ...jd,
      sanitizedText: sanitized.sanitizedText,
      injectionWarnings: sanitized.warnings,
    };
  }

  async function handleScanTab() {
    setScanError(null);
    setEvalError(null);
    setScanBusy(true);
    try {
      const tabRes = await sendRuntimeMessage<'GET_ACTIVE_TAB'>({ type: 'GET_ACTIVE_TAB' });
      if (!tabRes.ok) {
        setScanError(tabRes.error);
        return;
      }
      const res = await sendRuntimeMessage<'EXTRACT_JD_FROM_TAB'>({
        type: 'EXTRACT_JD_FROM_TAB',
        tabId: tabRes.tab.tabId,
      });
      if (!res.ok) {
        setScanError(res.error);
        return;
      }
      const processed = await processJdOnBackend(
        res.extraction.jd,
        res.extraction.hiddenBlockCount,
      );
      if (processed.sanitizedText.length < 80) {
        setScanError(
          'Extracted very little job text from this page. Try scrolling down or paste the JD manually.',
        );
      }
      onCaptureJd(processed);
      setShowPaste(false);
    } catch (err) {
      setScanError(err instanceof Error ? err.message : String(err));
    } finally {
      setScanBusy(false);
    }
  }

  async function handleApplyPaste() {
    if (!pasteText.trim()) {
      setScanError('Paste job description text first.');
      return;
    }
    setScanError(null);
    setEvalError(null);
    setScanBusy(true);
    try {
      const jd = buildPastedJd({
        rawText: pasteText,
        title: pasteTitle,
        company: pasteCompany,
        url: activeTab?.url,
      });
      const processed = await processJdOnBackend(jd, 0);
      onCaptureJd(processed);
      setShowPaste(false);
    } catch (err) {
      setScanError(err instanceof Error ? err.message : String(err));
    } finally {
      setScanBusy(false);
    }
  }

  async function handleEvaluate(useAi: boolean) {
    if (!capturedJd || !masterCv) return;
    setEvalBusy(true);
    setEvalError(null);
    try {
      const res = await backendClient.evaluate({
        jd: capturedJd,
        cv: masterCv,
        profile: userProfile,
        useAi,
      });
      onQuotaUpdate(res.quota);
      await onSaveEvaluation(res.evaluation);
    } catch (err) {
      setEvalError(err instanceof Error ? err.message : String(err));
    } finally {
      setEvalBusy(false);
    }
  }

  const bandMeta = activeEvaluation ? BAND_META[activeEvaluation.decision] : null;
  const usingByok = Boolean(backendSettings.useByok && backendSettings.byokApiKey.trim());

  return (
    <section className="space-y-3 pb-4">
      {!cvReady && (
        <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-3.5 flex items-start justify-between gap-3">
          <div className="flex items-start gap-2 text-xs text-amber-200">
            <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5 text-amber-400" />
            <div>
              <div className="font-medium">Master CV not configured yet</div>
              <p className="text-[11px] text-amber-200/80 mt-0.5">
                Upload your PDF or paste your resume so fit scores stay grounded in your real
                background.
              </p>
            </div>
          </div>
          <button
            onClick={onGoToProfile}
            className="shrink-0 px-2.5 py-1.5 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 border border-amber-400/40 text-[11px] font-medium text-amber-100 cursor-pointer"
          >
            Set up CV
          </button>
        </div>
      )}

      {/* JD Capture Controls */}
      <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-3.5 space-y-3">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2 text-xs font-semibold text-indigo-300">
            <Briefcase className="h-4 w-4" />
            <span>1–5 Job Fit & Trust Evaluator</span>
          </div>
        </div>

        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => void handleScanTab()}
            disabled={scanBusy}
            className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-xs font-medium cursor-pointer disabled:opacity-50"
          >
            <ScanSearch className="h-3.5 w-3.5" />
            <span>{scanBusy ? 'Scanning...' : 'Scan Current Tab'}</span>
          </button>
          <button
            type="button"
            onClick={() => setShowPaste((v) => !v)}
            className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg border border-slate-700 hover:bg-slate-800 text-xs font-medium cursor-pointer"
          >
            <ClipboardPaste className="h-3.5 w-3.5" />
            <span>Paste JD</span>
          </button>
        </div>

        {showPaste && (
          <div className="space-y-2 pt-1 border-t border-slate-800">
            <div className="grid grid-cols-2 gap-2">
              <input
                type="text"
                placeholder="Role title (optional)"
                value={pasteTitle}
                onChange={(e) => setPasteTitle(e.target.value)}
                className="rounded-lg bg-slate-950 border border-slate-800 px-2.5 py-1.5 text-xs"
              />
              <input
                type="text"
                placeholder="Company (optional)"
                value={pasteCompany}
                onChange={(e) => setPasteCompany(e.target.value)}
                className="rounded-lg bg-slate-950 border border-slate-800 px-2.5 py-1.5 text-xs"
              />
            </div>
            <textarea
              rows={4}
              placeholder="Paste the full job description here..."
              value={pasteText}
              onChange={(e) => setPasteText(e.target.value)}
              className="w-full rounded-lg bg-slate-950 border border-slate-800 px-2.5 py-2 text-xs"
            />
            <button
              type="button"
              onClick={() => void handleApplyPaste()}
              disabled={scanBusy}
              className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-medium cursor-pointer disabled:opacity-50"
            >
              Load Pasted JD
            </button>
          </div>
        )}

        {scanError && (
          <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 p-2.5 text-[11px] text-rose-300">
            {scanError}
          </div>
        )}
      </div>

      {/* Captured JD + Run Evaluation */}
      {capturedJd && (
        <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-3.5 space-y-3">
          <div className="flex items-start justify-between gap-2">
            <div>
              <h2 className="text-xs font-semibold text-slate-100">{capturedJd.title}</h2>
              <p className="text-[11px] text-slate-400">
                {capturedJd.company}
                {capturedJd.location ? ` · ${capturedJd.location}` : ''}
              </p>
            </div>
            <span className="shrink-0 px-2 py-0.5 rounded-full text-[10px] uppercase tracking-wide bg-slate-800 text-slate-300 border border-slate-700">
              {capturedJd.platform}
            </span>
          </div>

          {capturedJd.isLikelyClosed && (
            <div className="rounded-lg border border-rose-500/40 bg-rose-500/15 px-2.5 py-2 text-[11px] text-rose-200 flex items-start gap-2">
              <AlertOctagon className="h-4 w-4 shrink-0 text-rose-400 mt-0.5" />
              <span>
                <strong>Posting looks closed/expired.</strong> Verify on the employer’s site before
                applying.
              </span>
            </div>
          )}

          {capturedJd.injectionWarnings.length > 0 && (
            <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-2.5 py-2 text-[11px] text-amber-200 space-y-1">
              <div className="flex items-center gap-1.5 font-medium text-amber-300">
                <ShieldAlert className="h-3.5 w-3.5" />
                <span>Posting Guard Alerts (Java)</span>
              </div>
              <ul className="list-disc pl-4 space-y-0.5 text-[10px] text-amber-200/90">
                {capturedJd.injectionWarnings.map((w, idx) => (
                  <li key={idx}>{w}</li>
                ))}
              </ul>
            </div>
          )}

          {detectedSkills.length > 0 && (
            <div className="flex flex-wrap gap-1">
              {detectedSkills.slice(0, 12).map((skill) => (
                <span
                  key={skill}
                  className="px-2 py-0.5 rounded-md bg-slate-950 border border-slate-800 text-[10px] text-indigo-300"
                >
                  {skill}
                </span>
              ))}
            </div>
          )}

          <div className="flex gap-2 pt-1">
            <button
              type="button"
              onClick={() => void handleEvaluate(true)}
              disabled={!cvReady || evalBusy}
              className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-xs font-semibold cursor-pointer disabled:opacity-50"
            >
              <Sparkles className="h-3.5 w-3.5" />
              <span>{evalBusy ? 'Evaluating...' : 'Evaluate Fit (AI)'}</span>
            </button>
            <button
              type="button"
              onClick={() => void handleEvaluate(false)}
              disabled={!cvReady || evalBusy}
              className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg border border-slate-700 hover:bg-slate-800 text-xs font-medium cursor-pointer disabled:opacity-50"
            >
              <Wand2 className="h-3.5 w-3.5" />
              <span>Quick Score</span>
            </button>
          </div>

          {evalError && (
            <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 p-2.5 text-[11px] text-rose-300">
              {evalError}
            </div>
          )}

          <details className="text-[11px]">
            <summary className="cursor-pointer text-slate-400 hover:text-slate-200">
              Sanitized JD Preview ({capturedJd.sanitizedText.length.toLocaleString()} chars)
            </summary>
            <pre className="mt-2 max-h-40 overflow-y-auto whitespace-pre-wrap rounded-lg bg-slate-950 border border-slate-800 p-2.5 text-[10px] text-slate-300 font-sans">
              {capturedJd.sanitizedText}
            </pre>
          </details>
        </div>
      )}

      {/* Evaluation Scorecard */}
      {activeEvaluation && bandMeta && (
        <div className="rounded-xl border border-slate-800 bg-slate-900/80 p-4 space-y-3.5">
          <div className="flex items-start justify-between gap-2">
            <div>
              <div className="text-[11px] text-slate-400">
                {activeEvaluation.jd.company} · {activeEvaluation.jd.title}
              </div>
              <div className="flex items-baseline gap-2 mt-1">
                <span className="text-2xl font-bold text-slate-50">
                  {activeEvaluation.globalScore.toFixed(1)}
                </span>
                <span className="text-xs text-slate-400">/ 5.0</span>
                <span
                  className={`ml-1 px-2 py-0.5 rounded-full text-[11px] font-semibold border ${bandMeta.badgeClass}`}
                >
                  {bandMeta.label}
                </span>
              </div>
            </div>
            <span className="text-[10px] text-slate-500 text-right">
              {activeEvaluation.providerUsed}
            </span>
          </div>

          <p className="text-xs text-slate-300 leading-relaxed">{activeEvaluation.summary}</p>
          <p className="text-[11px] text-slate-400 italic">{bandMeta.guidance}</p>

          <div className="space-y-1.5 pt-1 border-t border-slate-800">
            <DimensionBar label="CV Match" value={activeEvaluation.dimensions.cvMatch} />
            <DimensionBar label="Role Alignment" value={activeEvaluation.dimensions.roleAlignment} />
            <DimensionBar label="Comp Fit" value={activeEvaluation.dimensions.compensationFit} />
            <DimensionBar label="Culture Signals" value={activeEvaluation.dimensions.cultureSignals} />
            <DimensionBar label="Trust / Safety" value={activeEvaluation.dimensions.redFlagDeductions} />
          </div>

          {activeEvaluation.redFlags.length > 0 && (
            <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 p-2.5 space-y-1">
              <div className="text-[11px] font-semibold text-rose-300 flex items-center gap-1.5">
                <ShieldAlert className="h-3.5 w-3.5" />
                <span>Red Flags ({activeEvaluation.redFlags.length})</span>
              </div>
              <ul className="list-disc pl-4 space-y-0.5 text-[11px] text-rose-200/90">
                {activeEvaluation.redFlags.map((flag, i) => (
                  <li key={i}>{flag}</li>
                ))}
              </ul>
            </div>
          )}

          {activeEvaluation.missingSkills.length > 0 && (
            <div className="space-y-1.5">
              <div className="text-[11px] font-medium text-amber-300">
                Missing Skills ({activeEvaluation.missingSkills.length})
              </div>
              <div className="flex flex-wrap gap-1">
                {activeEvaluation.missingSkills.map((skill) => (
                  <span
                    key={skill}
                    className="px-2 py-0.5 rounded-md bg-amber-500/10 border border-amber-500/30 text-[10px] text-amber-200"
                  >
                    {skill}
                  </span>
                ))}
              </div>
            </div>
          )}

          {activeEvaluation.weightedRequirements.length > 0 && (
            <details open className="space-y-2 pt-1 border-t border-slate-800">
              <summary className="cursor-pointer text-[11px] font-medium text-slate-300">
                Requirements Breakdown ({activeEvaluation.weightedRequirements.length})
              </summary>
              <div className="space-y-1.5 max-h-56 overflow-y-auto pr-1">
                {activeEvaluation.weightedRequirements.map((req, idx) => (
                  <div
                    key={idx}
                    className="rounded-lg bg-slate-950/70 border border-slate-800 px-2.5 py-2 text-[11px] space-y-1"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-start gap-1.5 text-slate-200">
                        {req.status === 'matched' ? (
                          <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-400 mt-0.5" />
                        ) : req.status === 'partial' ? (
                          <MinusCircle className="h-3.5 w-3.5 shrink-0 text-amber-400 mt-0.5" />
                        ) : (
                          <XCircle className="h-3.5 w-3.5 shrink-0 text-rose-400 mt-0.5" />
                        )}
                        <span>{req.requirement}</span>
                      </div>
                      <span className="shrink-0 text-[9px] uppercase px-1.5 py-0.5 rounded bg-slate-800 text-slate-400">
                        {req.weight}
                      </span>
                    </div>
                    {req.evidence && (
                      <p className="text-[10px] text-slate-400 pl-5">
                        [{req.source === 'explicit_in_jd' ? 'JD' : 'Inferred'}] {req.evidence}
                      </p>
                    )}
                  </div>
                ))}
              </div>
            </details>
          )}

          <button
            type="button"
            onClick={onGoToDrafts}
            className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-xs font-medium cursor-pointer"
          >
            <FileText className="h-3.5 w-3.5" />
            <span>Tailor CV & Outreach for This Role →</span>
          </button>
        </div>
      )}

      {/* Recent Evaluations */}
      {evaluations.length > 0 && (
        <div className="rounded-xl border border-slate-800 bg-slate-900/40 p-3.5 space-y-2">
          <div className="flex items-center gap-1.5 text-xs font-medium text-slate-300">
            <History className="h-3.5 w-3.5 text-indigo-300" />
            <span>Recent Evaluations ({evaluations.length})</span>
          </div>
          <div className="space-y-1.5 max-h-44 overflow-y-auto">
            {evaluations.slice(0, 8).map((item) => {
              const meta = BAND_META[item.decision];
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onSelectEvaluation(item)}
                  className={`w-full text-left rounded-lg border px-2.5 py-2 text-[11px] flex items-center justify-between gap-2 cursor-pointer transition-colors ${
                    activeEvaluation?.id === item.id
                      ? 'border-indigo-500/50 bg-indigo-500/10'
                      : 'border-slate-800 bg-slate-950/60 hover:bg-slate-800/50'
                  }`}
                >
                  <div className="truncate">
                    <div className="font-medium text-slate-200 truncate">{item.jd.title}</div>
                    <div className="text-[10px] text-slate-400 truncate">{item.jd.company}</div>
                  </div>
                  <span
                    className={`shrink-0 px-2 py-0.5 rounded-full text-[10px] font-semibold border ${meta.badgeClass}`}
                  >
                    {item.globalScore.toFixed(1)}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Java Backend Status */}
      <div className="rounded-xl border border-slate-800 bg-slate-900/40 p-3.5 space-y-2">
        <div className="text-xs font-medium text-slate-300">Java Backend Status</div>
        <div className="grid grid-cols-3 gap-2 text-[11px]">
          <StatusBadge label="Java API" status={backendHealth ? 'ready' : 'offline'} />
          <StatusBadge
            label="AI Mode"
            status={usingByok ? 'byok' : backendHealth?.aiConfigured ? 'ready' : 'no-key'}
          />
          <StatusBadge
            label="AI Quota"
            status={usingByok ? 'unlimited' : quota ? `${quota.remaining}/${quota.limit}` : 'n/a'}
          />
        </div>
      </div>
    </section>
  );
}

function DimensionBar({ label, value }: { label: string; value: number }) {
  const pct = Math.round((value / 5) * 100);
  const color =
    value >= 4.0 ? 'bg-emerald-500' : value >= 3.0 ? 'bg-amber-500' : 'bg-rose-500';
  return (
    <div className="grid grid-cols-[100px_1fr_30px] items-center gap-2 text-[11px]">
      <span className="text-slate-400 truncate">{label}</span>
      <div className="h-1.5 rounded-full bg-slate-800 overflow-hidden">
        <div className={`h-full rounded-full ${color}`} style={{ width: `${pct}%` }} />
      </div>
      <span className="text-right text-slate-300 font-medium">{value.toFixed(1)}</span>
    </div>
  );
}

function StatusBadge({ label, status }: { label: string; status: string }) {
  const isOk = status === 'ready' || status === 'byok' || status === 'unlimited';
  const isWarn = status === 'no-key';
  const cls = isOk
    ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
    : isWarn
      ? 'bg-amber-500/15 text-amber-300 border-amber-500/30'
      : 'bg-slate-950 text-slate-400 border-slate-800';
  return (
    <div className={`rounded-lg border px-2 py-1.5 ${cls}`}>
      <div className="font-medium truncate">{label}</div>
      <div className="text-[10px] opacity-80">{status}</div>
    </div>
  );
}
