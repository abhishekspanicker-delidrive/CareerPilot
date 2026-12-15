import { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Download,
  FileCheck2,
  FormInput,
  Loader2,
  Rocket,
  SlidersHorizontal,
  AlertTriangle,
} from 'lucide-react';
import { backendClient } from '../../../lib/backend-client';
import { sendRuntimeMessage } from '../../../lib/messaging';
import { downloadBase64Pdf } from '../../../lib/pdf-download';
import { storage } from '../../../lib/storage';
import type { BackendHealth, BackendSettings, QuotaStatus } from '../../../types/ai';
import type { AutofillFieldPayload, AutofillResult, AutopilotPacket } from '../../../types/autopilot';
import type { EvaluationResult, ExtractedJD } from '../../../types/evaluation';
import type { MasterCV, UserProfile } from '../../../types/profile';

interface Props {
  masterCv: MasterCV | null;
  userProfile: UserProfile;
  backendHealth: BackendHealth | null;
  quota: QuotaStatus | null;
  backendSettings: BackendSettings;
  capturedJd: ExtractedJD | null;
  activeEvaluation: EvaluationResult | null;
  onCaptureJd: (jd: ExtractedJD) => void;
  onSaveEvaluation: (evaluation: EvaluationResult) => Promise<void>;
  onPacketReady: (evaluationId: string, pdfGenerated: boolean) => Promise<void>;
  onQuotaUpdate: (quota: QuotaStatus) => void;
  onOpenDrafts: () => void;
}

function buildFallbackPayload(cv: MasterCV, profile: UserProfile): AutofillFieldPayload {
  const fullName = (cv.fullName || '').trim();
  const parts = fullName ? fullName.split(/\s+/) : [];
  return {
    fullName,
    firstName: parts[0] ?? '',
    lastName: parts.length > 1 ? parts.slice(1).join(' ') : '',
    email: cv.email || '',
    phone: cv.phone || '',
    location: cv.location || '',
    linkedin: cv.links?.linkedin || '',
    github: cv.links?.github || '',
    portfolio: cv.links?.portfolio || '',
    workAuthorization: profile.workAuthorization || '',
    noticePeriodDays: profile.noticePeriodDays ?? null,
    whyCompanyAnswer: '',
    coverLetterText: '',
  };
}

export default function AutopilotBar({
  masterCv,
  userProfile,
  backendHealth,
  quota,
  backendSettings,
  capturedJd,
  activeEvaluation,
  onCaptureJd,
  onSaveEvaluation,
  onPacketReady,
  onQuotaUpdate,
  onOpenDrafts,
}: Props) {
  const [threshold, setThreshold] = useState<number>(3.5);
  const [preferAi, setPreferAi] = useState<boolean>(true);
  const [showConfig, setShowConfig] = useState<boolean>(false);
  const [preparing, setPreparing] = useState<boolean>(false);
  const [autofilling, setAutofilling] = useState<boolean>(false);
  const [lastPacket, setLastPacket] = useState<AutopilotPacket | null>(null);
  const [cachedPayload, setCachedPayload] = useState<AutofillFieldPayload | null>(null);
  const [autofillResult, setAutofillResult] = useState<AutofillResult | null>(null);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void storage.getAutopilotThreshold().then(setThreshold);
  }, []);

  useEffect(() => {
    let cancelled = false;
    async function loadCachedPayload() {
      if (!activeEvaluation?.id) {
        setCachedPayload(null);
        return;
      }
      const payloads = await storage.getAutofillPayloads();
      if (!cancelled) {
        setCachedPayload(payloads[activeEvaluation.id] ?? null);
      }
    }
    void loadCachedPayload();
    return () => {
      cancelled = true;
    };
  }, [activeEvaluation?.id]);

  const cvReady = Boolean(masterCv && (masterCv.fullName.trim() || masterCv.rawText?.trim()));
  const usingByok = Boolean(backendSettings.useByok && backendSettings.byokApiKey.trim());
  const aiReady = Boolean(backendHealth?.aiConfigured || usingByok);
  const aiCreditsAvailable = usingByok ? true : (quota?.remaining ?? 0) >= 2;
  const effectiveUseAi = preferAi && aiReady && aiCreditsAvailable;

  async function handleThresholdChange(next: number) {
    setThreshold(next);
    await storage.saveAutopilotThreshold(next);
  }

  async function handleAutoPrepare() {
    if (!masterCv || !cvReady) {
      setError('Set up your Master CV in the Profile tab first.');
      return;
    }
    if (!backendHealth) {
      setError('Java backend is offline. Start Spring Boot on port 8080 first.');
      return;
    }

    setPreparing(true);
    setError(null);
    setStatusNotice(null);
    setAutofillResult(null);

    try {
      let jdToPrepare: ExtractedJD | null = null;
      let hiddenBlockCount = 0;

      const tabRes = await sendRuntimeMessage<'GET_ACTIVE_TAB'>({ type: 'GET_ACTIVE_TAB' });
      if (tabRes.ok) {
        const extractRes = await sendRuntimeMessage<'EXTRACT_JD_FROM_TAB'>({
          type: 'EXTRACT_JD_FROM_TAB',
          tabId: tabRes.tab.tabId,
        });
        if (extractRes.ok) {
          const textLen = (extractRes.extraction.jd.rawText || '').trim().length;
          if (textLen >= 60) {
            jdToPrepare = extractRes.extraction.jd;
            hiddenBlockCount = extractRes.extraction.hiddenBlockCount;
          }
        }
      }

      if (!jdToPrepare && capturedJd) {
        jdToPrepare = capturedJd;
      }

      if (!jdToPrepare) {
        setError(
          'Could not extract a job description from the active tab. Open a job posting or paste the JD in Evaluate.',
        );
        return;
      }

      const res = await backendClient.prepareAutopilot({
        jd: jdToPrepare,
        hiddenBlockCount,
        cv: masterCv,
        profile: userProfile,
        minScoreThreshold: threshold,
        pageFormat: 'letter',
        maxPages: 1,
        useAi: effectiveUseAi,
      });

      const { packet } = res;
      onQuotaUpdate(res.quota);
      onCaptureJd(packet.evaluation.jd);
      await onSaveEvaluation(packet.evaluation);

      if (packet.tailoredCv) {
        await storage.saveTailoredCv(packet.tailoredCv);
      }
      if (packet.outreach) {
        await storage.saveOutreachPack(packet.outreach);
      }
      await storage.saveAutofillPayload(packet.evaluation.id, packet.autofillPayload);
      setCachedPayload(packet.autofillPayload);
      setLastPacket(packet);

      if (packet.qualified) {
        await onPacketReady(packet.evaluation.id, Boolean(packet.cvPdf));
      }
      setStatusNotice(packet.summaryMessage);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Auto-Prepare pipeline failed.');
    } finally {
      setPreparing(false);
    }
  }

  async function handleAutoFill() {
    if (!masterCv || !cvReady) {
      setError('Set up your Master CV in the Profile tab first.');
      return;
    }

    setAutofilling(true);
    setError(null);
    setStatusNotice(null);
    setAutofillResult(null);

    try {
      const tabRes = await sendRuntimeMessage<'GET_ACTIVE_TAB'>({ type: 'GET_ACTIVE_TAB' });
      if (!tabRes.ok) {
        setError(tabRes.error);
        return;
      }

      let payload =
        (lastPacket && lastPacket.evaluation.id === activeEvaluation?.id
          ? lastPacket.autofillPayload
          : null) ?? cachedPayload;

      if (!payload) {
        if (backendHealth) {
          const [tailoredMap, outreachMap] = await Promise.all([
            storage.getTailoredCvs(),
            storage.getOutreachPacks(),
          ]);
          const evalId = activeEvaluation?.id;
          const tailoredCv = evalId ? tailoredMap[evalId] ?? null : null;
          const outreach = evalId ? outreachMap[evalId] ?? null : null;

          payload = await backendClient.getAutopilotAnswers({
            cv: masterCv,
            profile: userProfile,
            evaluation: activeEvaluation,
            tailoredCv,
            outreach,
            pageFormat: 'letter',
            maxPages: 1,
          });
          if (evalId) {
            await storage.saveAutofillPayload(evalId, payload);
            setCachedPayload(payload);
          }
        } else {
          payload = buildFallbackPayload(masterCv, userProfile);
        }
      }

      const fillRes = await sendRuntimeMessage<'AUTOFILL_FORM_IN_TAB'>({
        type: 'AUTOFILL_FORM_IN_TAB',
        tabId: tabRes.tab.tabId,
        payload,
      });

      if (!fillRes.ok) {
        setError(fillRes.error);
        return;
      }

      setAutofillResult(fillRes.result);
      if (fillRes.result.filledCount === 0) {
        setStatusNotice(
          'No matching empty form fields detected on this tab. Open the ATS Apply or Easy Apply form first.',
        );
      } else {
        const filesNote =
          fillRes.result.attachedFiles.length > 0
            ? ` · Attached ${fillRes.result.attachedFiles.join(', ')}`
            : '';
        setStatusNotice(
          `Auto-filled ${fillRes.result.filledCount} field(s)${filesNote}. Review all fields before submitting.`,
        );
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Auto-Fill failed.');
    } finally {
      setAutofilling(false);
    }
  }

  return (
    <section className="px-3.5 py-2.5 border-b border-slate-800 bg-slate-900/75 space-y-2">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-[11px] font-semibold text-indigo-300">
          <Rocket className="h-3.5 w-3.5" />
          <span>Auto-Pilot</span>
          <span className="text-[10px] font-normal text-slate-400">
            (Min {threshold.toFixed(1)}/5 · {effectiveUseAi ? 'AI' : '0-AI'})
          </span>
        </div>
        <div className="flex items-center gap-1">
          {lastPacket?.cvPdf && (
            <button
              type="button"
              onClick={() =>
                downloadBase64Pdf(lastPacket.cvPdf!.base64Pdf, lastPacket.cvPdf!.filename)
              }
              title={`Download ${lastPacket.cvPdf.filename}`}
              className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-emerald-500/40 bg-emerald-500/15 hover:bg-emerald-500/25 text-[10px] font-medium text-emerald-200 cursor-pointer"
            >
              <Download className="h-3 w-3" />
              <span>PDF</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => setShowConfig((v) => !v)}
            title="Auto-Pilot threshold & AI settings"
            className={`p-1 rounded-md border text-slate-300 cursor-pointer ${
              showConfig
                ? 'border-indigo-500/50 bg-indigo-500/20 text-indigo-200'
                : 'border-slate-800 hover:bg-slate-800'
            }`}
          >
            <SlidersHorizontal className="h-3 w-3" />
          </button>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-2">
        <button
          type="button"
          onClick={() => void handleAutoPrepare()}
          disabled={preparing || autofilling || !cvReady || !backendHealth}
          className="inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-[11px] font-semibold text-white cursor-pointer"
        >
          {preparing ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <Rocket className="h-3.5 w-3.5" />
          )}
          <span>{preparing ? 'Preparing...' : '1-Click Auto-Prepare'}</span>
        </button>

        <button
          type="button"
          onClick={() => void handleAutoFill()}
          disabled={preparing || autofilling || !cvReady}
          className="inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-emerald-500/40 bg-emerald-600/20 hover:bg-emerald-600/30 disabled:opacity-50 text-[11px] font-semibold text-emerald-200 cursor-pointer"
        >
          {autofilling ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <FormInput className="h-3.5 w-3.5" />
          )}
          <span>{autofilling ? 'Filling...' : 'Auto-Fill Open Form'}</span>
        </button>
      </div>

      {showConfig && (
        <div className="rounded-lg border border-slate-800 bg-slate-950/80 p-2.5 flex items-center justify-between gap-2 text-[11px]">
          <label className="flex items-center gap-1.5 text-slate-300">
            <span>Min Score:</span>
            <select
              value={threshold}
              onChange={(e) => void handleThresholdChange(Number(e.target.value))}
              className="rounded border border-slate-700 bg-slate-900 px-1.5 py-0.5 text-[11px] text-slate-100"
            >
              <option value={3.0}>3.0 / 5.0</option>
              <option value={3.5}>3.5 / 5.0</option>
              <option value={4.0}>4.0 / 5.0</option>
              <option value={4.5}>4.5 / 5.0</option>
            </select>
          </label>
          <label className="flex items-center gap-1.5 text-slate-300 cursor-pointer">
            <input
              type="checkbox"
              checked={preferAi}
              onChange={(e) => setPreferAi(e.target.checked)}
              className="rounded border-slate-700 bg-slate-900"
            />
            <span>Use AI if ready</span>
          </label>
        </div>
      )}

      {error && (
        <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-2.5 py-1.5 text-[11px] text-rose-300 flex items-start gap-1.5">
          <AlertTriangle className="h-3.5 w-3.5 shrink-0 mt-0.5" />
          <span>{error}</span>
        </div>
      )}

      {statusNotice && (
        <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1.5 text-[11px] text-emerald-200 space-y-1">
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-start gap-1.5">
              <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-400 mt-0.5" />
              <span>{statusNotice}</span>
            </div>
            {lastPacket?.qualified && (
              <button
                type="button"
                onClick={onOpenDrafts}
                className="shrink-0 text-[10px] underline text-indigo-300 hover:text-indigo-200 cursor-pointer"
              >
                Open Drafts
              </button>
            )}
          </div>

          {autofillResult && autofillResult.filledFields.length > 0 && (
            <div className="flex flex-wrap gap-1 pt-0.5">
              {autofillResult.filledFields.map((f, idx) => (
                <span
                  key={`${f.field}-${idx}`}
                  className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-slate-950/80 border border-slate-800 text-[10px] text-slate-300"
                >
                  <FileCheck2 className="h-2.5 w-2.5 text-emerald-400" />
                  {f.field}
                </span>
              ))}
            </div>
          )}

          {autofillResult && autofillResult.warnings.length > 0 && (
            <p className="text-[10px] text-amber-300">{autofillResult.warnings.join(' ')}</p>
          )}
        </div>
      )}
    </section>
  );
}
