import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  ExternalLink,
  FileCheck2,
  FormInput,
  Loader2,
  Radar,
  Rocket,
  SlidersHorizontal,
  Square,
} from 'lucide-react';
import { enrichPayloadWithProfile } from '../../../lib/autofill';
import { backendClient } from '../../../lib/backend-client';
import { sendRuntimeMessage } from '../../../lib/messaging';
import { downloadBase64Pdf } from '../../../lib/pdf-download';
import {
  DEFAULT_APPLY_QUEUE_STATE,
  DEFAULT_PATROL_CONFIG,
  DEFAULT_PATROL_STATE,
  STORAGE_KEYS,
  storage,
} from '../../../lib/storage';
import type { BackendHealth, BackendSettings, QuotaStatus } from '../../../types/ai';
import type {
  ApplyQueueState,
  AutofillFieldPayload,
  AutofillResult,
  AutopilotPacket,
  PatrolConfig,
  PatrolState,
} from '../../../types/autopilot';
import type { EvaluationResult, ExtractedJD } from '../../../types/evaluation';
import type { MasterCV, UserProfile } from '../../../types/profile';
import type { TrackerEntry } from '../../../types/tracker';
import PortalPatrolDrawer from './PortalPatrolDrawer';

interface Props {
  masterCv: MasterCV | null;
  userProfile: UserProfile;
  backendHealth: BackendHealth | null;
  quota: QuotaStatus | null;
  backendSettings: BackendSettings;
  capturedJd: ExtractedJD | null;
  activeEvaluation: EvaluationResult | null;
  trackerEntries: TrackerEntry[];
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
  trackerEntries,
  onCaptureJd,
  onSaveEvaluation,
  onPacketReady,
  onQuotaUpdate,
  onOpenDrafts,
}: Props) {
  const [threshold, setThreshold] = useState<number>(3.5);
  const [preferAi, setPreferAi] = useState<boolean>(true);
  const [showConfig, setShowConfig] = useState<boolean>(false);
  const [showPatrolConfig, setShowPatrolConfig] = useState<boolean>(false);
  const [patrolConfig, setPatrolConfig] = useState<PatrolConfig>(DEFAULT_PATROL_CONFIG);
  const [patrolState, setPatrolState] = useState<PatrolState>(DEFAULT_PATROL_STATE);
  const [applyState, setApplyState] = useState<ApplyQueueState>(DEFAULT_APPLY_QUEUE_STATE);
  const [autoAdvanceQueue, setAutoAdvanceQueue] = useState<boolean>(true);
  const [applyBusy, setApplyBusy] = useState<boolean>(false);
  const [preparing, setPreparing] = useState<boolean>(false);
  const [autofilling, setAutofilling] = useState<boolean>(false);
  const [lastPacket, setLastPacket] = useState<AutopilotPacket | null>(null);
  const [cachedPayload, setCachedPayload] = useState<AutofillFieldPayload | null>(null);
  const [autofillResult, setAutofillResult] = useState<AutofillResult | null>(null);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void storage.getAutopilotThreshold().then(setThreshold);
    void storage.getPatrolConfig().then(setPatrolConfig);
    void storage.getPatrolState().then(setPatrolState);
    void storage.getApplyQueueState().then(setApplyState);

    if (typeof chrome === 'undefined' || !chrome.storage?.onChanged) return;
    const listener = (
      changes: Record<string, chrome.storage.StorageChange>,
      area: string,
    ) => {
      if (area !== 'local') return;
      const stateChange = changes[STORAGE_KEYS.PATROL_STATE];
      if (stateChange?.newValue) {
        setPatrolState(stateChange.newValue as PatrolState);
      }
      const configChange = changes[STORAGE_KEYS.PATROL_CONFIG];
      if (configChange?.newValue) {
        setPatrolConfig(configChange.newValue as PatrolConfig);
      }
      const applyChange = changes[STORAGE_KEYS.APPLY_QUEUE_STATE];
      if (applyChange?.newValue) {
        setApplyState(applyChange.newValue as ApplyQueueState);
      }
    };
    chrome.storage.onChanged.addListener(listener);
    return () => chrome.storage.onChanged.removeListener(listener);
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
  const readyEntries = trackerEntries.filter((e) => e.status === 'Ready' && Boolean(e.url));
  const nextReadyEntry = readyEntries[0] ?? null;
  const patrolRunning = patrolState.status === 'running';

  async function handleStartOrStopPatrol() {
    setError(null);
    if (patrolRunning) {
      await sendRuntimeMessage<'STOP_PORTAL_PATROL'>({ type: 'STOP_PORTAL_PATROL' });
      return;
    }
    if (!cvReady) {
      setError('Set up your Master CV in the Profile tab first.');
      return;
    }
    if (!backendHealth) {
      setError('Java backend is offline. Start Spring Boot on port 8080 first.');
      return;
    }
    if (patrolConfig.sources.filter((s) => s.enabled).length === 0) {
      setShowPatrolConfig(true);
      setError(
        'No patrol sources added yet. Click "+ Add ..." inside Portal Patrol & Schedule below first, then click Patrol Portals.',
      );
      return;
    }
    const res = await sendRuntimeMessage<'START_PORTAL_PATROL'>({ type: 'START_PORTAL_PATROL' });
    if (!res.ok) {
      setError(res.error);
    } else {
      setPatrolState(res.state);
    }
  }

  async function handleStartApplyQueue() {
    if (!nextReadyEntry?.url) return;
    setApplyBusy(true);
    setError(null);
    setStatusNotice(null);
    try {
      const res = await sendRuntimeMessage<'START_APPLY_QUEUE'>({ type: 'START_APPLY_QUEUE' });
      if (!res.ok) {
        setError(res.error);
      } else {
        setApplyState(res.state);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to start Auto-Apply queue.');
    } finally {
      setApplyBusy(false);
    }
  }

  async function handleResumeApply() {
    setApplyBusy(true);
    setError(null);
    try {
      const res = await sendRuntimeMessage<'RESUME_APPLY_QUEUE'>({ type: 'RESUME_APPLY_QUEUE' });
      if (!res.ok) setError(res.error);
      else setApplyState(res.state);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to resume application.');
    } finally {
      setApplyBusy(false);
    }
  }

  async function handleConfirmSubmit() {
    setApplyBusy(true);
    setError(null);
    try {
      const res = await sendRuntimeMessage<'CONFIRM_SUBMIT_APPLY'>({
        type: 'CONFIRM_SUBMIT_APPLY',
        autoAdvance: autoAdvanceQueue,
      });
      if (!res.ok) setError(res.error);
      else setApplyState(res.state);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Submit confirmation failed.');
    } finally {
      setApplyBusy(false);
    }
  }

  async function handleMarkAppliedAndNext() {
    setApplyBusy(true);
    setError(null);
    try {
      const res = await sendRuntimeMessage<'MARK_APPLIED_AND_NEXT'>({
        type: 'MARK_APPLIED_AND_NEXT',
        autoAdvance: autoAdvanceQueue,
      });
      if (!res.ok) setError(res.error);
      else setApplyState(res.state);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to mark Applied.');
    } finally {
      setApplyBusy(false);
    }
  }

  async function handleSkipCurrentApply() {
    setApplyBusy(true);
    setError(null);
    try {
      const res = await sendRuntimeMessage<'SKIP_CURRENT_APPLY'>({ type: 'SKIP_CURRENT_APPLY' });
      if (!res.ok) setError(res.error);
      else setApplyState(res.state);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to skip role.');
    } finally {
      setApplyBusy(false);
    }
  }

  async function handleDiscardCurrentApply() {
    setApplyBusy(true);
    setError(null);
    try {
      const res = await sendRuntimeMessage<'DISCARD_CURRENT_APPLY'>({
        type: 'DISCARD_CURRENT_APPLY',
        autoAdvance: autoAdvanceQueue,
      });
      if (!res.ok) setError(res.error);
      else setApplyState(res.state);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to discard closed job.');
    } finally {
      setApplyBusy(false);
    }
  }

  async function handleStopApplyQueue() {
    await sendRuntimeMessage<'STOP_APPLY_QUEUE'>({ type: 'STOP_APPLY_QUEUE' });
    setApplyState(DEFAULT_APPLY_QUEUE_STATE);
  }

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
        payload: enrichPayloadWithProfile(payload, userProfile, activeEvaluation?.jd?.location),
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
            onClick={() => setShowPatrolConfig((v) => !v)}
            title="Configure Portal Patrol & Schedule"
            className={`p-1 rounded-md border text-slate-300 cursor-pointer ${
              showPatrolConfig
                ? 'border-indigo-500/50 bg-indigo-500/20 text-indigo-200'
                : 'border-slate-800 hover:bg-slate-800'
            }`}
          >
            <Radar className="h-3 w-3" />
          </button>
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

      <div className="grid grid-cols-2 gap-2">
        <button
          type="button"
          onClick={() => void handleStartOrStopPatrol()}
          disabled={preparing || applyBusy || (!patrolRunning && (!cvReady || !backendHealth))}
          className={`inline-flex items-center justify-center gap-1.5 px-2.5 py-1 rounded-lg border text-[11px] font-medium cursor-pointer disabled:opacity-50 ${
            patrolRunning
              ? 'border-rose-500/50 bg-rose-500/15 text-rose-200 hover:bg-rose-500/25'
              : 'border-slate-700 bg-slate-950/70 hover:bg-slate-800 text-slate-200'
          }`}
        >
          {patrolRunning ? (
            <Square className="h-3 w-3" />
          ) : (
            <Radar className="h-3 w-3 text-indigo-300" />
          )}
          <span>
            {patrolRunning
              ? 'Stop Patrol'
              : patrolConfig.scheduleMinutes > 0
                ? `Patrol (${patrolConfig.scheduleMinutes}m)`
                : 'Patrol Portals'}
          </span>
        </button>

        <button
          type="button"
          onClick={() => void handleStartApplyQueue()}
          disabled={applyBusy || !nextReadyEntry}
          title={
            nextReadyEntry
              ? `Open ${nextReadyEntry.company} — ${nextReadyEntry.role}, fill steps, and confirm before submit`
              : 'No Ready jobs with URL in Tracker yet'
          }
          className="inline-flex items-center justify-center gap-1.5 px-2.5 py-1 rounded-lg border border-emerald-500/35 bg-emerald-950/40 hover:bg-emerald-900/50 disabled:opacity-45 text-[11px] font-medium text-emerald-200 cursor-pointer"
        >
          {applyBusy ? (
            <Loader2 className="h-3 w-3 animate-spin" />
          ) : (
            <ExternalLink className="h-3 w-3 text-emerald-300" />
          )}
          <span>Auto-Apply ({readyEntries.length} Ready)</span>
        </button>
      </div>

      {/* Step 8/9: Guided Auto-Apply Confirmation Card */}
      {applyState.status !== 'idle' && (
        <div
          className={`rounded-lg border p-2.5 space-y-2 text-[11px] ${
            applyState.status === 'awaiting_confirmation'
              ? 'border-emerald-500/50 bg-emerald-950/40 text-emerald-100'
              : applyState.status === 'closed'
                ? 'border-rose-500/45 bg-rose-500/10 text-rose-100'
                : applyState.status === 'needs_input' || applyState.status === 'error'
                  ? 'border-amber-500/45 bg-amber-500/10 text-amber-100'
                  : 'border-indigo-500/35 bg-indigo-500/10 text-indigo-100'
          }`}
        >
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <div className="font-semibold flex items-center gap-1.5">
                {(applyState.status === 'opening' ||
                  applyState.status === 'filling' ||
                  applyState.status === 'submitting') && (
                  <Loader2 className="h-3.5 w-3.5 animate-spin shrink-0" />
                )}
                <span>
                  {applyState.status === 'awaiting_confirmation'
                    ? applyState.submitButtonLabel
                      ? 'Confirm Before Submitting'
                      : 'Review & Submit on Page'
                    : applyState.status === 'closed'
                      ? 'Job Closed / Unavailable'
                      : applyState.status === 'needs_input'
                        ? 'Input Needed on Page'
                        : applyState.status === 'completed'
                          ? 'Apply Queue Update'
                          : 'Auto-Applying...'}
                </span>
              </div>
              {applyState.company && (
                <p className="text-[10px] opacity-85 truncate">
                  {applyState.company} · {applyState.role}
                  {applyState.score != null ? ` (${applyState.score.toFixed(1)}/5)` : ''}
                </p>
              )}
            </div>
            <button
              type="button"
              onClick={() => void handleStopApplyQueue()}
              className="text-[10px] text-slate-400 hover:text-slate-200 shrink-0 cursor-pointer"
            >
              Dismiss
            </button>
          </div>

          <p className="text-[11px] leading-snug">{applyState.message}</p>

          {applyState.filledFields.length > 0 && (
            <div className="flex flex-wrap gap-1">
              {applyState.filledFields.map((f, idx) => (
                <span
                  key={`${f.field}-${idx}`}
                  className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-slate-950/80 border border-slate-800 text-[10px] text-slate-200"
                >
                  <FileCheck2 className="h-2.5 w-2.5 text-emerald-400" />
                  {f.field}
                </span>
              ))}
            </div>
          )}

          {applyState.unfilledRequired.length > 0 && (
            <div className="rounded bg-slate-950/70 border border-amber-500/30 p-1.5 text-[10px] text-amber-200">
              Missing required: {applyState.unfilledRequired.join(', ')}
            </div>
          )}

          {applyState.warnings.length > 0 && (
            <div className="rounded bg-slate-950/70 border border-slate-700/80 p-1.5 text-[10px] text-slate-300 space-y-0.5">
              {applyState.warnings.map((w, idx) => (
                <p key={idx}>{w}</p>
              ))}
            </div>
          )}

          {applyState.status === 'closed' && (
            <div className="flex items-center gap-1.5 pt-0.5">
              <button
                type="button"
                disabled={applyBusy}
                onClick={() => void handleDiscardCurrentApply()}
                className="flex-1 px-2.5 py-1.5 rounded-md bg-rose-600 hover:bg-rose-500 disabled:opacity-50 text-[11px] font-semibold text-white cursor-pointer"
              >
                Discard &amp; Next
              </button>
              <button
                type="button"
                onClick={() => void handleStopApplyQueue()}
                className="px-2.5 py-1.5 rounded-md border border-slate-700 bg-slate-900 hover:bg-slate-800 text-[11px] text-slate-200 cursor-pointer"
              >
                Dismiss
              </button>
            </div>
          )}

          {applyState.status === 'awaiting_confirmation' && (
            <div className="space-y-1.5 pt-0.5">
              <div className="flex flex-wrap gap-1.5">
                {applyState.submitButtonLabel && (
                  <button
                    type="button"
                    disabled={applyBusy}
                    onClick={() => void handleConfirmSubmit()}
                    className="flex-1 inline-flex items-center justify-center gap-1 px-2.5 py-1.5 rounded-md bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-[11px] font-semibold text-white cursor-pointer"
                  >
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    <span>Confirm &amp; Submit</span>
                  </button>
                )}
                <button
                  type="button"
                  disabled={applyBusy}
                  onClick={() => void handleMarkAppliedAndNext()}
                  className="px-2.5 py-1.5 rounded-md border border-emerald-500/40 bg-emerald-950/50 hover:bg-emerald-900/60 disabled:opacity-50 text-[11px] font-medium text-emerald-200 cursor-pointer"
                >
                  Mark Applied &amp; Next
                </button>
                <button
                  type="button"
                  disabled={applyBusy}
                  onClick={() => void handleSkipCurrentApply()}
                  className="px-2 py-1.5 rounded-md border border-slate-700 bg-slate-900 hover:bg-slate-800 text-[11px] text-slate-300 cursor-pointer"
                >
                  Skip
                </button>
              </div>
              <label className="flex items-center gap-1.5 text-[10px] text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={autoAdvanceQueue}
                  onChange={(e) => setAutoAdvanceQueue(e.target.checked)}
                  className="rounded border-slate-700 bg-slate-900"
                />
                <span>Automatically open next Ready job after confirming</span>
              </label>
            </div>
          )}

          {applyState.status === 'needs_input' && (
            <div className="flex gap-1.5 pt-0.5">
              <button
                type="button"
                disabled={applyBusy}
                onClick={() => void handleResumeApply()}
                className="flex-1 px-2.5 py-1.5 rounded-md bg-amber-600 hover:bg-amber-500 disabled:opacity-50 text-[11px] font-semibold text-white cursor-pointer"
              >
                Resume &amp; Continue
              </button>
              <button
                type="button"
                disabled={applyBusy}
                onClick={() => void handleMarkAppliedAndNext()}
                className="px-2 py-1.5 rounded-md border border-slate-700 bg-slate-900 hover:bg-slate-800 text-[11px] text-slate-200 cursor-pointer"
              >
                Mark Applied
              </button>
              <button
                type="button"
                disabled={applyBusy}
                onClick={() => void handleSkipCurrentApply()}
                className="px-2 py-1.5 rounded-md border border-slate-700 bg-slate-900 hover:bg-slate-800 text-[11px] text-slate-300 cursor-pointer"
              >
                Skip
              </button>
            </div>
          )}
        </div>
      )}

      {showPatrolConfig && (
        <PortalPatrolDrawer
          config={patrolConfig}
          onChange={(next) => {
            setPatrolConfig(next);
            if (next.sources.some((s) => s.enabled)) {
              setError(null);
            }
          }}
        />
      )}

      {patrolState.message && (
        <div
          className={`rounded-lg border px-2.5 py-1.5 text-[11px] flex items-start justify-between gap-2 ${
            patrolState.status === 'paused_auth' || patrolState.status === 'error'
              ? 'border-amber-500/35 bg-amber-500/10 text-amber-200'
              : patrolState.status === 'running'
                ? 'border-indigo-500/35 bg-indigo-500/10 text-indigo-200'
                : 'border-slate-700 bg-slate-950/70 text-slate-300'
          }`}
        >
          <div className="flex items-start gap-1.5">
            {patrolState.status === 'running' && (
              <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin mt-0.5 text-indigo-300" />
            )}
            <span>{patrolState.message}</span>
          </div>
          {patrolState.status === 'paused_auth' && patrolState.pausedTabUrl && (
            <button
              type="button"
              onClick={() => void chrome.tabs?.create?.({ url: patrolState.pausedTabUrl })}
              className="shrink-0 text-[10px] underline text-amber-300 cursor-pointer"
            >
              Open Tab
            </button>
          )}
        </div>
      )}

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
