import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  FileCode2,
  Printer,
  ShieldCheck,
  Sparkles,
  Wrench,
} from 'lucide-react';
import { backendClient } from '../../../lib/backend-client';
import { downloadBase64Pdf } from '../../../lib/pdf-download';
import { storage } from '../../../lib/storage';
import type { BackendHealth, BackendSettings, QuotaStatus } from '../../../types/ai';
import type {
  FactCheckReport,
  KeywordCoverage,
  PageFormat,
  PdfExportResponse,
  SkillGapReport,
  TailoredCV,
} from '../../../types/cv';
import type { EvaluationResult } from '../../../types/evaluation';
import type { MasterCV, UserProfile } from '../../../types/profile';
import OutreachPrepPanel from './OutreachPrepPanel';

interface Props {
  masterCv: MasterCV | null;
  userProfile: UserProfile;
  backendHealth: BackendHealth | null;
  quota: QuotaStatus | null;
  backendSettings: BackendSettings;
  activeEvaluation: EvaluationResult | null;
  onQuotaUpdate: (q: QuotaStatus) => void;
  onPacketReady?: (evaluationId: string, pdfGenerated: boolean) => void;
  onGoToEvaluate: () => void;
  onGoToProfile: () => void;
}

export default function DraftsView({
  masterCv,
  userProfile,
  backendHealth,
  quota,
  backendSettings,
  activeEvaluation,
  onQuotaUpdate,
  onPacketReady,
  onGoToEvaluate,
  onGoToProfile,
}: Props) {
  const [subTab, setSubTab] = useState<'cv' | 'outreach'>('cv');
  const [tailoredCv, setTailoredCv] = useState<TailoredCV | null>(null);
  const [factCheck, setFactCheck] = useState<FactCheckReport | null>(null);
  const [skillGap, setSkillGap] = useState<SkillGapReport | null>(null);
  const [keywordCoverage, setKeywordCoverage] = useState<KeywordCoverage | null>(null);
  const [loadingAi, setLoadingAi] = useState(false);
  const [loadingQuick, setLoadingQuick] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [exportingPdf, setExportingPdf] = useState(false);
  const [exportingHtml, setExportingHtml] = useState(false);
  const [exportingTex, setExportingTex] = useState(false);
  const [pageFormat, setPageFormat] = useState<PageFormat>('letter');
  const [maxPages, setMaxPages] = useState<1 | 2>(1);
  const [pdfMetrics, setPdfMetrics] = useState<PdfExportResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    async function loadCached() {
      if (!activeEvaluation) {
        setTailoredCv(null);
        setFactCheck(null);
        setSkillGap(null);
        setKeywordCoverage(null);
        return;
      }
      const cache = await storage.getTailoredCvs();
      const cached = cache[activeEvaluation.id] ?? null;
      if (cancelled) return;
      setTailoredCv(cached);
      setFactCheck(null);
      setKeywordCoverage(null);
      setError(null);
      if (masterCv) {
        try {
          const gap = await backendClient.skillGapCheck({
            jd: activeEvaluation.jd,
            evaluation: activeEvaluation,
            cv: masterCv,
          });
          if (!cancelled) setSkillGap(gap);
        } catch {
          // Backend offline; skip pre-tailor gap fetch.
        }
      }
      if (cached && masterCv) {
        try {
          const report = await backendClient.verifyCv({
            tailoredCv: cached,
            cv: masterCv,
            profile: userProfile,
            evaluation: activeEvaluation,
          });
          if (!cancelled) {
            setFactCheck(report);
            setKeywordCoverage(report.keywordCoverage ?? null);
          }
        } catch {
          // Offline or backend stopped; keep cached CV visible.
        }
      }
    }
    void loadCached();
    return () => {
      cancelled = true;
    };
  }, [activeEvaluation?.id]);

  async function handleTailor(useAi: boolean) {
    if (!masterCv || !activeEvaluation) return;
    setError(null);
    setNotice(null);
    if (useAi) setLoadingAi(true);
    else setLoadingQuick(true);

    try {
      const res = await backendClient.tailorCv({
        cv: masterCv,
        evaluation: activeEvaluation,
        profile: userProfile,
        useAi,
      });
      setTailoredCv(res.tailoredCv);
      setFactCheck(res.factCheck);
      setSkillGap(res.skillGap);
      setKeywordCoverage(res.keywordCoverage);
      onQuotaUpdate(res.quota);
      await storage.saveTailoredCv(res.tailoredCv);
      onPacketReady?.(activeEvaluation.id, false);
      setNotice(
        useAi
          ? 'AI-tailored CV ready and checked by CvFactGuard.'
          : 'Supported skills promoted & bullets reordered to prioritize JD keywords (0 AI credits used).',
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to tailor CV.');
    } finally {
      setLoadingAi(false);
      setLoadingQuick(false);
    }
  }

  async function handleVerify() {
    if (!tailoredCv || !masterCv) return;
    setVerifying(true);
    setError(null);
    try {
      const report = await backendClient.verifyCv({
        tailoredCv,
        cv: masterCv,
        profile: userProfile,
        evaluation: activeEvaluation ?? undefined,
      });
      setFactCheck(report);
      if (report.keywordCoverage) setKeywordCoverage(report.keywordCoverage);
      await storage.saveTailoredCv(tailoredCv);
      setNotice(report.passed ? 'Fact-check passed.' : 'Fact-check found issues to fix.');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Fact-check failed.');
    } finally {
      setVerifying(false);
    }
  }

  async function handleExportPdf() {
    if (!tailoredCv || !masterCv) return;
    setExportingPdf(true);
    setError(null);
    try {
      const res = await backendClient.exportCvPdf({
        tailoredCv,
        cv: masterCv,
        profile: userProfile,
        pageFormat,
        maxPages,
      });
      setFactCheck(res.factCheck);
      setPdfMetrics(res);
      downloadBase64Pdf(res.base64Pdf, res.filename);
      onPacketReady?.(tailoredCv.evaluationId, true);
      setNotice(
        res.overflows
          ? `Downloaded ${res.filename} (${res.pageCount} pages — exceeds ${res.maxPages}-page budget).`
          : `Downloaded ${res.filename} (${res.pageCount} page(s), ${res.pageFillPercent}% fill).`,
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to render headless PDF.');
    } finally {
      setExportingPdf(false);
    }
  }

  async function handleExportHtmlPrint() {
    if (!tailoredCv || !masterCv) return;
    setExportingHtml(true);
    setError(null);
    try {
      const res = await backendClient.exportCvHtml({
        tailoredCv,
        cv: masterCv,
        profile: userProfile,
      });
      setFactCheck(res.factCheck);
      const blob = new Blob([res.content], { type: 'text/html;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      if (typeof chrome !== 'undefined' && chrome.tabs?.create) {
        await chrome.tabs.create({ url });
      } else {
        window.open(url, '_blank', 'noopener');
      }
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
      setNotice('Opened ATS Print Preview tab — click "Save as PDF / Print" to save your PDF.');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to generate HTML preview.');
    } finally {
      setExportingHtml(false);
    }
  }

  async function handleExportLatex() {
    if (!tailoredCv || !masterCv) return;
    setExportingTex(true);
    setError(null);
    try {
      const res = await backendClient.exportCvLatex({
        tailoredCv,
        cv: masterCv,
        profile: userProfile,
      });
      setFactCheck(res.factCheck);
      const blob = new Blob([res.content], { type: 'text/plain;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = res.filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 30_000);
      setNotice(`Downloaded ${res.filename}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to export LaTeX (.tex).');
    } finally {
      setExportingTex(false);
    }
  }

  function updateSummary(nextSummary: string) {
    if (!tailoredCv) return;
    const next = { ...tailoredCv, summary: nextSummary };
    setTailoredCv(next);
  }

  function updateExpBullets(expIdx: number, rawLines: string) {
    if (!tailoredCv) return;
    const bullets = rawLines
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean);
    const experience = tailoredCv.experience.map((exp, idx) =>
      idx === expIdx ? { ...exp, bullets } : exp,
    );
    setTailoredCv({ ...tailoredCv, experience });
  }

  if (!masterCv) {
    return (
      <section className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-4 space-y-2">
        <p className="text-xs text-amber-200 font-medium">Master CV required</p>
        <p className="text-[11px] text-slate-300">
          Upload or paste your Master CV first so CareerPilot can anchor every tailored draft to verified facts.
        </p>
        <button
          onClick={onGoToProfile}
          className="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-xs font-medium text-white"
        >
          Go to Profile
        </button>
      </section>
    );
  }

  if (!activeEvaluation) {
    return (
      <section className="rounded-xl border border-slate-800 bg-slate-900/60 p-4 space-y-2">
        <p className="text-xs font-medium text-slate-200">No evaluated job selected</p>
        <p className="text-[11px] text-slate-400">
          Scan and evaluate a job description in the Evaluate tab first, then switch back here to tailor your CV.
        </p>
        <button
          onClick={onGoToEvaluate}
          className="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-xs font-medium text-white"
        >
          Go to Evaluate
        </button>
      </section>
    );
  }

  const aiCreditsAvailable =
    backendSettings.useByok && backendSettings.byokApiKey.trim().length > 0
      ? true
      : (quota?.remaining ?? 0) > 0;
  const aiReady = Boolean(backendHealth?.aiConfigured || (backendSettings.useByok && backendSettings.byokApiKey));

  return (
    <div className="space-y-4">
      {/* Sub-navigation inside Drafts: Tailored CV vs Outreach & Prep */}
      <div className="grid grid-cols-2 gap-1.5 rounded-xl border border-slate-800 bg-slate-900/60 p-1">
        <button
          onClick={() => setSubTab('cv')}
          className={`rounded-lg py-1.5 text-xs font-medium transition ${
            subTab === 'cv'
              ? 'bg-indigo-600 text-white'
              : 'text-slate-400 hover:text-slate-200'
          }`}
        >
          Tailored CV
        </button>
        <button
          onClick={() => setSubTab('outreach')}
          className={`rounded-lg py-1.5 text-xs font-medium transition ${
            subTab === 'outreach'
              ? 'bg-indigo-600 text-white'
              : 'text-slate-400 hover:text-slate-200'
          }`}
        >
          Outreach & Prep
        </button>
      </div>

      {subTab === 'outreach' ? (
        <OutreachPrepPanel
          masterCv={masterCv}
          userProfile={userProfile}
          backendHealth={backendHealth}
          aiReady={aiReady}
          aiCreditsAvailable={aiCreditsAvailable}
          quota={quota}
          activeEvaluation={activeEvaluation}
          tailoredCv={tailoredCv}
          onQuotaUpdate={onQuotaUpdate}
        />
      ) : (
        <>
      {/* Target Role Header & Actions */}
      <section className="rounded-xl border border-slate-800 bg-slate-900/60 p-4 space-y-3">
        <div>
          <p className="text-[11px] uppercase tracking-wider text-indigo-300 font-semibold">
            ATS CV Rewriter (Anti-Fabrication)
          </p>
          <h2 className="text-sm font-semibold text-white truncate">
            {activeEvaluation.jd.title}
          </h2>
          <p className="text-xs text-slate-400 truncate">
            {activeEvaluation.jd.company} · Match {activeEvaluation.globalScore.toFixed(1)}/10
          </p>
        </div>

        <div className="grid grid-cols-2 gap-2">
          <button
            onClick={() => void handleTailor(true)}
            disabled={loadingAi || !backendHealth || !aiReady || !aiCreditsAvailable}
            className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-xs font-medium text-white"
          >
            <Sparkles className="h-3.5 w-3.5" />
            {loadingAi ? 'Tailoring...' : 'Tailor CV (AI)'}
          </button>
          <button
            onClick={() => void handleTailor(false)}
            disabled={loadingQuick || !backendHealth}
            className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg border border-slate-700 bg-slate-950 hover:bg-slate-800 disabled:opacity-50 text-xs font-medium text-slate-200"
          >
            <Wrench className="h-3.5 w-3.5" />
            {loadingQuick ? 'Sorting...' : 'Quick Tailor (0 AI)'}
          </button>
        </div>

        {(!aiReady || !aiCreditsAvailable) && backendHealth && (
          <p className="text-[11px] text-amber-300 bg-amber-500/10 border border-amber-500/30 rounded-lg p-2">
            {!aiReady
              ? 'Tailor CV (AI) needs an AI key in backend .env or BYOK enabled in the Backend tab. Quick Tailor (0 AI) still works.'
              : `Daily free AI quota reached (${quota?.used ?? 0}/${quota?.limit ?? 5} used). Use Quick Tailor (0 AI), increase CAREERPILOT_DAILY_AI_LIMIT / restart backend, or add a BYOK key in the Backend tab.`}
          </p>
        )}

        {error && (
          <p className="text-xs text-red-400 bg-red-500/10 border border-red-500/30 rounded-lg p-2">
            {error}
          </p>
        )}
        {notice && (
          <p className="text-xs text-emerald-300 bg-emerald-500/10 border border-emerald-500/30 rounded-lg p-2">
            {notice}
          </p>
        )}
      </section>

      {/* Pre-Tailor 3-Bucket Skill Gap Check (career-ops Step 4) */}
      {skillGap && (
        <section className="rounded-xl border border-slate-800 bg-slate-900/60 p-4 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] uppercase tracking-wider font-semibold text-slate-300">
              Pre-Tailor Skill Gap Check (0 AI)
            </span>
            <span className="text-[10px] text-slate-400">
              {skillGap.jdSkills.length} JD skill(s)
            </span>
          </div>

          {skillGap.lowConfidenceMessage && (
            <p className="text-[11px] rounded-lg border border-amber-500/30 bg-amber-500/10 p-2 text-amber-200">
              {skillGap.lowConfidenceMessage}
            </p>
          )}

          {skillGap.existing.length > 0 && (
            <div className="space-y-1">
              <p className="text-[10px] text-emerald-300 font-medium">
                In CV Skills ({skillGap.existing.length})
              </p>
              <div className="flex flex-wrap gap-1">
                {skillGap.existing.map((s) => (
                  <span
                    key={s}
                    className="px-2 py-0.5 rounded-full text-[10px] bg-emerald-500/15 text-emerald-300 border border-emerald-500/30"
                  >
                    {s}
                  </span>
                ))}
              </div>
            </div>
          )}

          {skillGap.supportedByResume.length > 0 && (
            <div className="space-y-1">
              <p className="text-[10px] text-indigo-300 font-medium">
                Proven in Experience/Projects — Safe to Highlight ({skillGap.supportedByResume.length})
              </p>
              <div className="flex flex-wrap gap-1">
                {skillGap.supportedByResume.map((s) => (
                  <span
                    key={s}
                    className="px-2 py-0.5 rounded-full text-[10px] bg-indigo-500/15 text-indigo-300 border border-indigo-500/30"
                  >
                    {s}
                  </span>
                ))}
              </div>
            </div>
          )}

          {skillGap.gap.length > 0 && (
            <div className="space-y-1">
              <p className="text-[10px] text-amber-300 font-medium">
                Confirmed Gaps — Missing from Master CV, Never Fabricated ({skillGap.gap.length})
              </p>
              <div className="flex flex-wrap gap-1">
                {skillGap.gap.map((s) => (
                  <span
                    key={s}
                    className="px-2 py-0.5 rounded-full text-[10px] bg-amber-500/15 text-amber-200 border border-amber-500/30"
                  >
                    {s}
                  </span>
                ))}
              </div>
            </div>
          )}
        </section>
      )}

      {tailoredCv && (
        <>
          {/* Fact Guard & Keyword Coverage */}
          <section className="rounded-xl border border-slate-800 bg-slate-900/60 p-4 space-y-2.5">
            {keywordCoverage && (
              <div className="flex items-center justify-between gap-2 pb-2 border-b border-slate-800">
                <span className="text-[11px] font-medium text-slate-300">
                  ATS Keyword Coverage
                </span>
                <span
                  className={`text-xs font-semibold ${
                    keywordCoverage.coveragePercent >= 70
                      ? 'text-emerald-300'
                      : keywordCoverage.coveragePercent >= 40
                        ? 'text-amber-300'
                        : 'text-slate-300'
                  }`}
                >
                  {keywordCoverage.coveragePercent}% ({keywordCoverage.matched.length}/
                  {keywordCoverage.matched.length + keywordCoverage.missing.length})
                </span>
              </div>
            )}
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-xs font-semibold">
                {factCheck?.passed !== false ? (
                  <>
                    <CheckCircle2 className="h-4 w-4 text-emerald-400" />
                    <span className="text-emerald-300">CvFactGuard Verified</span>
                  </>
                ) : (
                  <>
                    <AlertTriangle className="h-4 w-4 text-red-400" />
                    <span className="text-red-300">Fact-Check Errors Detected</span>
                  </>
                )}
              </div>
              <button
                onClick={() => void handleVerify()}
                disabled={verifying || !backendHealth}
                className="inline-flex items-center gap-1 px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-[11px] text-slate-200"
              >
                <ShieldCheck className="h-3 w-3" />
                {verifying ? 'Checking...' : 'Re-Verify'}
              </button>
            </div>

            {factCheck && factCheck.warnings.length > 0 ? (
              <ul className="space-y-1.5">
                {factCheck.warnings.map((w, idx) => (
                  <li
                    key={idx}
                    className={`text-[11px] rounded-lg px-2.5 py-1.5 border ${
                      w.severity === 'error'
                        ? 'border-red-500/30 bg-red-500/10 text-red-200'
                        : 'border-amber-500/30 bg-amber-500/10 text-amber-200'
                    }`}
                  >
                    <span className="font-semibold uppercase mr-1">{w.severity}:</span>
                    {w.message}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-[11px] text-slate-400">
                All titles, dates, companies, and metrics match your Master CV.
              </p>
            )}

            {/* Export Format & Page Budget */}
            <div className="grid grid-cols-2 gap-2 pt-1 border-t border-slate-800 text-[11px]">
              <label className="space-y-0.5">
                <span className="text-slate-400">Page Format</span>
                <select
                  value={pageFormat}
                  onChange={(e) => setPageFormat(e.target.value as PageFormat)}
                  className="w-full rounded-lg border border-slate-800 bg-slate-950 px-2 py-1 text-slate-200"
                >
                  <option value="letter">US Letter</option>
                  <option value="a4">A4 (International)</option>
                </select>
              </label>
              <label className="space-y-0.5">
                <span className="text-slate-400">Page Budget</span>
                <select
                  value={maxPages}
                  onChange={(e) => setMaxPages(Number(e.target.value) as 1 | 2)}
                  className="w-full rounded-lg border border-slate-800 bg-slate-950 px-2 py-1 text-slate-200"
                >
                  <option value={1}>1 Page (Strict)</option>
                  <option value={2}>Up to 2 Pages</option>
                </select>
              </label>
            </div>

            {pdfMetrics && (
              <div
                className={`rounded-lg border p-2.5 space-y-1 text-[11px] ${
                  pdfMetrics.overflows
                    ? 'border-red-500/30 bg-red-500/10 text-red-200'
                    : pdfMetrics.budgetStatus === 'underfilled'
                      ? 'border-amber-500/30 bg-amber-500/10 text-amber-200'
                      : 'border-emerald-500/30 bg-emerald-500/10 text-emerald-200'
                }`}
              >
                <div className="flex items-center justify-between font-semibold">
                  <span>
                    PDF Layout: {pdfMetrics.pageCount} / {pdfMetrics.maxPages} page(s) (
                    {pdfMetrics.pageFormat.toUpperCase()})
                  </span>
                  <span>Page Fill: {pdfMetrics.pageFillPercent}%</span>
                </div>
                {pdfMetrics.budgetWarning && <p>{pdfMetrics.budgetWarning}</p>}
              </div>
            )}

            {/* Export Buttons */}
            <div className="grid grid-cols-3 gap-1.5 pt-1">
              <button
                onClick={() => void handleExportPdf()}
                disabled={exportingPdf || !backendHealth}
                className="inline-flex items-center justify-center gap-1 px-2 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-[11px] font-medium text-white"
              >
                <Download className="h-3.5 w-3.5" />
                {exportingPdf ? 'Rendering...' : 'Download PDF'}
              </button>
              <button
                onClick={() => void handleExportHtmlPrint()}
                disabled={exportingHtml || !backendHealth}
                className="inline-flex items-center justify-center gap-1 px-2 py-2 rounded-lg border border-slate-700 bg-slate-950 hover:bg-slate-800 disabled:opacity-50 text-[11px] font-medium text-slate-200"
              >
                <Printer className="h-3.5 w-3.5" />
                {exportingHtml ? 'Opening...' : 'Print Preview'}
              </button>
              <button
                onClick={() => void handleExportLatex()}
                disabled={exportingTex || !backendHealth}
                className="inline-flex items-center justify-center gap-1 px-2 py-2 rounded-lg border border-slate-700 bg-slate-950 hover:bg-slate-800 disabled:opacity-50 text-[11px] font-medium text-slate-200"
              >
                <FileCode2 className="h-3.5 w-3.5" />
                {exportingTex ? 'Exporting...' : '.tex'}
              </button>
            </div>
          </section>

          {/* Editable Tailored Sections */}
          <section className="rounded-xl border border-slate-800 bg-slate-900/60 p-4 space-y-3">
            <div className="space-y-1">
              <label className="text-[11px] font-medium text-slate-300">Tailored Summary</label>
              <textarea
                rows={4}
                value={tailoredCv.summary}
                onChange={(e) => updateSummary(e.target.value)}
                className="w-full rounded-lg border border-slate-800 bg-slate-950 p-2 text-xs text-slate-100 focus:border-indigo-500 focus:outline-none"
              />
            </div>

            {tailoredCv.experience.map((exp, idx) => (
              <div key={exp.id || idx} className="space-y-1 border-t border-slate-800 pt-2.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-white">
                    {exp.role} · {exp.company}
                  </span>
                  <span className="text-[11px] text-slate-400">{exp.dates}</span>
                </div>
                <textarea
                  rows={Math.max(3, exp.bullets.length + 1)}
                  value={exp.bullets.join('\n')}
                  onChange={(e) => updateExpBullets(idx, e.target.value)}
                  className="w-full rounded-lg border border-slate-800 bg-slate-950 p-2 text-[11px] text-slate-200 focus:border-indigo-500 focus:outline-none"
                />
              </div>
            ))}

            {tailoredCv.projects.length > 0 && (
              <div className="space-y-1.5 border-t border-slate-800 pt-2.5">
                <p className="text-[11px] font-medium text-slate-300">
                  Projects ({tailoredCv.projects.length})
                </p>
                {tailoredCv.projects.map((p, idx) => (
                  <div key={p.id || idx} className="rounded-lg bg-slate-950/70 border border-slate-800 p-2 text-[11px] text-slate-300">
                    <p className="font-semibold text-white">{p.name}</p>
                    {p.bullets.length > 0 && (
                      <p className="text-slate-400 mt-0.5">{p.bullets.join(' · ')}</p>
                    )}
                  </div>
                ))}
              </div>
            )}

            {tailoredCv.education.length > 0 && (
              <div className="space-y-1 border-t border-slate-800 pt-2.5">
                <p className="text-[11px] font-medium text-slate-300">
                  Education ({tailoredCv.education.length})
                </p>
                {tailoredCv.education.map((ed, idx) => (
                  <p key={ed.id || idx} className="text-[11px] text-slate-400">
                    <span className="text-slate-200 font-medium">{ed.institution}</span>
                    {ed.degree ? ` — ${ed.degree}` : ''}
                    {ed.dates ? ` (${ed.dates})` : ''}
                  </p>
                ))}
              </div>
            )}

            {tailoredCv.experience.length === 0 &&
              tailoredCv.projects.length === 0 &&
              tailoredCv.education.length === 0 && (
                <p className="text-[11px] text-amber-300 bg-amber-500/10 border border-amber-500/30 rounded-lg p-2">
                  No structured Experience, Projects, or Education entries were found in your saved Master CV. Open the Profile tab and click “Parse with AI” or add your sections, then re-tailor.
                </p>
              )}
          </section>
        </>
      )}
        </>
      )}
    </div>
  );
}
