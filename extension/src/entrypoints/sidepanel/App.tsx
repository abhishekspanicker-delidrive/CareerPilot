import { useEffect, useState } from 'react';
import {
  Briefcase,
  CheckCircle2,
  ClipboardList,
  FileText,
  RefreshCw,
  Server,
  Settings,
  Sparkles,
  TrendingUp,
  UserCircle2,
} from 'lucide-react';
import { backendClient } from '../../lib/backend-client';
import { sendRuntimeMessage, type ActiveTabSummary } from '../../lib/messaging';
import {
  DEFAULT_BACKEND_SETTINGS,
  DEFAULT_USER_PROFILE,
  STORAGE_KEYS,
  storage,
} from '../../lib/storage';
import type { BackendHealth, BackendSettings, ByokVendor, QuotaStatus } from '../../types/ai';
import type { EvaluationResult, ExtractedJD } from '../../types/evaluation';
import type { MasterCV, UserProfile } from '../../types/profile';
import type { TrackerEntry, TrackerStatus } from '../../types/tracker';
import AutopilotBar from './components/AutopilotBar';
import DraftsView from './components/DraftsView';
import EvaluateView from './components/EvaluateView';
import GapsView from './components/GapsView';
import OnboardingView from './components/OnboardingView';
import TrackerView from './components/TrackerView';

type TabKey = 'evaluate' | 'cv' | 'tracker' | 'gaps' | 'profile' | 'settings';

const VENDOR_DEFAULT_MODELS: Record<ByokVendor, string> = {
  gemini: 'gemini-2.5-flash',
  openrouter: 'meta-llama/llama-3.3-70b-instruct:free',
  groq: 'llama-3.3-70b-versatile',
  openai: 'gpt-4.1-mini',
  ollama: 'qwen2.5:7b',
};

export default function App() {
  const [activeNav, setActiveNav] = useState<TabKey>('evaluate');
  const [activeTab, setActiveTab] = useState<ActiveTabSummary | null>(null);
  const [backendHealth, setBackendHealth] = useState<BackendHealth | null>(null);
  const [quota, setQuota] = useState<QuotaStatus | null>(null);
  const [settings, setSettings] = useState<BackendSettings>(DEFAULT_BACKEND_SETTINGS);
  const [masterCv, setMasterCv] = useState<MasterCV | null>(null);
  const [userProfile, setUserProfile] = useState<UserProfile>(DEFAULT_USER_PROFILE);
  const [capturedJd, setCapturedJd] = useState<ExtractedJD | null>(null);
  const [evaluations, setEvaluations] = useState<EvaluationResult[]>([]);
  const [activeEvaluation, setActiveEvaluation] = useState<EvaluationResult | null>(null);
  const [trackerEntries, setTrackerEntries] = useState<TrackerEntry[]>([]);
  const [savedNotice, setSavedNotice] = useState(false);

  async function refreshState() {
    const [tabRes, statusRes, storedSettings, storedCv, storedProfile, storedEvaluations, storedTracker] =
      await Promise.all([
        sendRuntimeMessage<'GET_ACTIVE_TAB'>({ type: 'GET_ACTIVE_TAB' }),
        sendRuntimeMessage<'CHECK_BACKEND_STATUS'>({ type: 'CHECK_BACKEND_STATUS' }),
        storage.getBackendSettings(),
        storage.getMasterCV(),
        storage.getUserProfile(),
        storage.getEvaluations(),
        storage.getTrackerEntries(),
      ]);
    if (tabRes.ok) setActiveTab(tabRes.tab);
    if (statusRes.ok) {
      setBackendHealth(statusRes.health);
      setQuota(statusRes.quota);
    }
    setSettings(storedSettings);
    setMasterCv(storedCv);
    setUserProfile(storedProfile);
    setEvaluations(storedEvaluations);
    setTrackerEntries(storedTracker);
    if (!activeEvaluation && storedEvaluations[0]) {
      setActiveEvaluation(storedEvaluations[0]);
    }
  }

  useEffect(() => {
    void refreshState();

    if (typeof chrome === 'undefined' || !chrome.storage?.onChanged) return;
    const listener = (
      changes: Record<string, chrome.storage.StorageChange>,
      area: string,
    ) => {
      if (area !== 'local') return;
      const evalChange = changes[STORAGE_KEYS.EVALUATIONS];
      if (evalChange?.newValue) {
        setEvaluations(evalChange.newValue as EvaluationResult[]);
      }
      const trackerChange = changes[STORAGE_KEYS.TRACKER_ENTRIES];
      if (trackerChange?.newValue) {
        setTrackerEntries(trackerChange.newValue as TrackerEntry[]);
      }
    };
    chrome.storage.onChanged.addListener(listener);
    return () => chrome.storage.onChanged.removeListener(listener);
  }, []);

  async function handleSaveSettings() {
    await storage.saveBackendSettings(settings);
    const [health, q] = await Promise.all([
      backendClient.checkHealth(settings.backendUrl),
      backendClient.getQuota(settings.backendUrl),
    ]);
    setBackendHealth(health);
    setQuota(q);
    setSavedNotice(true);
    setTimeout(() => setSavedNotice(false), 2000);
  }

  async function handleSaveProfileAndCv(cv: MasterCV, profile: UserProfile) {
    await Promise.all([storage.saveMasterCV(cv), storage.saveUserProfile(profile)]);
    setMasterCv(cv);
    setUserProfile(profile);
  }

  async function handleSaveEvaluation(evaluation: EvaluationResult) {
    await storage.saveEvaluation(evaluation);
    const updated = await storage.getEvaluations();
    setEvaluations(updated);
    setActiveEvaluation(evaluation);

    // Auto-sync into Application Tracker (matching career-ops auto-pipeline tracking without regressing active statuses).
    const currentTracker = await storage.getTrackerEntries();
    const today = new Date().toISOString().slice(0, 10);
    const existingRow = currentTracker.find(
      (t) =>
        t.evaluationId === evaluation.id ||
        (evaluation.jd.url && t.url && t.url === evaluation.jd.url),
    );
    const initialStatus: TrackerStatus = evaluation.globalScore < 3.0 ? 'SKIP' : 'Evaluated';
    const nextRow: TrackerEntry = existingRow
      ? {
          ...existingRow,
          evaluationId: evaluation.id,
          score: evaluation.globalScore,
          company: evaluation.jd.company || existingRow.company,
          role: evaluation.jd.title || existingRow.role,
          updatedAt: new Date().toISOString(),
        }
      : {
          id: `trk-${evaluation.id}`,
          evaluationId: evaluation.id,
          date: today,
          company: evaluation.jd.company || '?',
          role: evaluation.jd.title || 'Role',
          url: evaluation.jd.url,
          platform: evaluation.jd.platform,
          score: evaluation.globalScore,
          status: initialStatus,
          pdfReady: false,
          notes: evaluation.redFlags.length > 0 ? evaluation.redFlags.join('; ') : '',
          updatedAt: new Date().toISOString(),
        };
    const nextTracker = await storage.upsertTrackerEntry(nextRow);
    setTrackerEntries(nextTracker);
  }

  async function handlePacketReady(evaluationId: string, pdfGenerated: boolean) {
    const currentTracker = await storage.getTrackerEntries();
    const next = currentTracker.map((entry) => {
      if (entry.evaluationId !== evaluationId) return entry;
      const nextStatus: TrackerStatus = entry.status === 'Evaluated' ? 'Ready' : entry.status;
      return {
        ...entry,
        status: nextStatus,
        pdfReady: entry.pdfReady || pdfGenerated,
        updatedAt: new Date().toISOString(),
      };
    });
    await storage.saveTrackerEntries(next);
    setTrackerEntries(next);
  }

  async function handleUpdateTrackerEntries(next: TrackerEntry[]) {
    await storage.saveTrackerEntries(next);
    setTrackerEntries(next);
  }

  function handleCaptureJd(jd: ExtractedJD) {
    setCapturedJd(jd);
    // Clear previous job's scorecard so a stale evaluation never appears under a newly scanned JD
    setActiveEvaluation((prev) =>
      prev && prev.jd.url === jd.url && prev.jd.title === jd.title ? prev : null,
    );
  }

  function handleSelectEvaluation(evaluation: EvaluationResult) {
    setActiveEvaluation(evaluation);
    setCapturedJd(evaluation.jd);
  }

  const cvReady = Boolean(masterCv && (masterCv.fullName.trim() || masterCv.rawText?.trim()));

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 flex flex-col">
      {/* Header */}
      <header className="border-b border-slate-800 px-4 py-3 flex items-center justify-between bg-slate-900/70">
        <div className="flex items-center gap-2">
          <div className="h-7 w-7 rounded-lg bg-indigo-500/20 border border-indigo-400/40 flex items-center justify-center text-indigo-300">
            <Sparkles className="h-4 w-4" />
          </div>
          <div>
            <h1 className="text-sm font-semibold tracking-tight">CareerPilot</h1>
            <p className="text-[11px] text-slate-400">Java-Backed AI Job Copilot</p>
          </div>
        </div>
        <button
          onClick={() => void refreshState()}
          title="Refresh active tab & Java backend status"
          className="p-1.5 rounded-md border border-slate-800 hover:bg-slate-800 text-slate-300 cursor-pointer"
        >
          <RefreshCw className="h-3.5 w-3.5" />
        </button>
      </header>

      {/* Active Tab Pill */}
      <div className="px-4 py-2 border-b border-slate-800/80 bg-slate-900/30 flex items-center justify-between gap-2 text-xs">
        <div className="truncate text-slate-300">
          <span className="text-slate-500 mr-1">Tab:</span>
          {activeTab ? activeTab.title : 'No active tab detected'}
        </div>
        <span
          className={`shrink-0 px-2 py-0.5 rounded-full text-[10px] font-medium border ${
            cvReady
              ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
              : 'bg-amber-500/15 text-amber-300 border-amber-500/30'
          }`}
        >
          {cvReady ? 'CV Ready' : 'Setup CV'}
        </span>
      </div>

      {/* Step 8: Persistent Auto-Pilot Bar */}
      <AutopilotBar
        masterCv={masterCv}
        userProfile={userProfile}
        backendHealth={backendHealth}
        quota={quota}
        backendSettings={settings}
        capturedJd={capturedJd}
        activeEvaluation={activeEvaluation}
        trackerEntries={trackerEntries}
        onCaptureJd={handleCaptureJd}
        onSaveEvaluation={handleSaveEvaluation}
        onPacketReady={handlePacketReady}
        onQuotaUpdate={setQuota}
        onOpenDrafts={() => setActiveNav('cv')}
      />

      {/* Main Content */}
      <main className="flex-1 p-4 space-y-4 overflow-y-auto">
        {activeNav === 'evaluate' && (
          <EvaluateView
            activeTab={activeTab}
            masterCv={masterCv}
            userProfile={userProfile}
            backendHealth={backendHealth}
            quota={quota}
            backendSettings={settings}
            capturedJd={capturedJd}
            activeEvaluation={activeEvaluation}
            evaluations={evaluations}
            onCaptureJd={handleCaptureJd}
            onSaveEvaluation={handleSaveEvaluation}
            onSelectEvaluation={handleSelectEvaluation}
            onQuotaUpdate={setQuota}
            onGoToProfile={() => setActiveNav('profile')}
            onGoToDrafts={() => setActiveNav('cv')}
          />
        )}

        {activeNav === 'cv' && (
          <DraftsView
            masterCv={masterCv}
            userProfile={userProfile}
            backendHealth={backendHealth}
            quota={quota}
            backendSettings={settings}
            activeEvaluation={activeEvaluation}
            onQuotaUpdate={setQuota}
            onPacketReady={(id, pdf) => void handlePacketReady(id, pdf)}
            onGoToEvaluate={() => setActiveNav('evaluate')}
            onGoToProfile={() => setActiveNav('profile')}
          />
        )}

        {activeNav === 'tracker' && (
          <TrackerView
            entries={trackerEntries}
            evaluations={evaluations}
            backendHealth={backendHealth}
            onUpdateEntries={handleUpdateTrackerEntries}
            onOpenDraftsForEvaluation={(ev) => {
              handleSelectEvaluation(ev);
              setActiveNav('cv');
            }}
          />
        )}

        {activeNav === 'gaps' && (
          <GapsView
            evaluations={evaluations}
            trackerEntries={trackerEntries}
            masterCv={masterCv}
            userProfile={userProfile}
            backendHealth={backendHealth}
            quota={quota}
            backendSettings={settings}
            onQuotaUpdate={setQuota}
          />
        )}

        {activeNav === 'profile' && (
          <OnboardingView
            initialCv={masterCv}
            initialProfile={userProfile}
            onQuotaUpdate={setQuota}
            onSave={handleSaveProfileAndCv}
          />
        )}

        {activeNav === 'settings' && (
          <section className="space-y-3">
            <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-4 space-y-3">
              <div className="flex items-center gap-2 text-sm font-medium text-indigo-300">
                <Server className="h-4 w-4" />
                <span>Java Backend & Optional BYOK</span>
              </div>

              <label className="block space-y-1 text-xs">
                <span className="text-slate-300">Java Spring Boot Backend URL</span>
                <input
                  type="text"
                  placeholder="http://localhost:8080"
                  value={settings.backendUrl}
                  onChange={(e) => setSettings({ ...settings, backendUrl: e.target.value })}
                  className="w-full rounded-lg bg-slate-950 border border-slate-800 px-2.5 py-1.5 text-xs"
                />
              </label>

              <label className="flex items-center gap-2 text-xs text-slate-300 pt-1 cursor-pointer">
                <input
                  type="checkbox"
                  checked={settings.useByok}
                  onChange={(e) => setSettings({ ...settings, useByok: e.target.checked })}
                  className="rounded border-slate-700 bg-slate-950"
                />
                <span>Use my own AI API key (bypasses daily server quota)</span>
              </label>

              {settings.useByok && (
                <div className="space-y-2.5 pt-2 border-t border-slate-800">
                  <div className="grid grid-cols-2 gap-2">
                    <label className="block space-y-1 text-xs">
                      <span className="text-slate-300">Provider</span>
                      <select
                        value={settings.byokVendor}
                        onChange={(e) => {
                          const vendor = e.target.value as ByokVendor;
                          setSettings({
                            ...settings,
                            byokVendor: vendor,
                            byokModel: VENDOR_DEFAULT_MODELS[vendor],
                          });
                        }}
                        className="w-full rounded-lg bg-slate-950 border border-slate-800 px-2.5 py-1.5 text-xs"
                      >
                        <option value="gemini">Google Gemini (Free Tier)</option>
                        <option value="openrouter">OpenRouter (:free)</option>
                        <option value="groq">Groq (Free Tier)</option>
                        <option value="openai">OpenAI</option>
                        <option value="ollama">Ollama (Backend Local)</option>
                      </select>
                    </label>
                    <label className="block space-y-1 text-xs">
                      <span className="text-slate-300">Model</span>
                      <input
                        type="text"
                        value={settings.byokModel}
                        onChange={(e) => setSettings({ ...settings, byokModel: e.target.value })}
                        className="w-full rounded-lg bg-slate-950 border border-slate-800 px-2.5 py-1.5 text-xs"
                      />
                    </label>
                  </div>

                  <label className="block space-y-1 text-xs">
                    <span className="text-slate-300">API Key (sent via header to Java backend)</span>
                    <input
                      type="password"
                      placeholder="Paste your API key"
                      value={settings.byokApiKey}
                      onChange={(e) => setSettings({ ...settings, byokApiKey: e.target.value })}
                      className="w-full rounded-lg bg-slate-950 border border-slate-800 px-2.5 py-1.5 text-xs"
                    />
                  </label>
                </div>
              )}

              <div className="flex items-center gap-2 pt-1">
                <button
                  onClick={() => void handleSaveSettings()}
                  className="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-xs font-medium cursor-pointer"
                >
                  Save & Check Backend
                </button>
                {savedNotice && (
                  <span className="inline-flex items-center gap-1 text-xs text-emerald-400">
                    <CheckCircle2 className="h-3.5 w-3.5" /> Saved
                  </span>
                )}
              </div>

              <div className="rounded-lg bg-slate-950 border border-slate-800 p-2.5 text-[11px] text-slate-400 space-y-1">
                <div>
                  Status:{' '}
                  <strong className={backendHealth ? 'text-emerald-300' : 'text-rose-300'}>
                    {backendHealth ? `Online (Java ${backendHealth.javaVersion})` : 'Offline'}
                  </strong>
                </div>
                {quota && (
                  <div>
                    Daily Server AI Quota: <strong>{quota.remaining}</strong> / {quota.limit}{' '}
                    remaining (resets {quota.resetDate})
                  </div>
                )}
              </div>
            </div>
          </section>
        )}
      </main>

      {/* Bottom Nav */}
      <nav className="border-t border-slate-800 bg-slate-900/90 grid grid-cols-6 text-[10px]">
        <NavBtn
          active={activeNav === 'evaluate'}
          onClick={() => setActiveNav('evaluate')}
          icon={<Briefcase className="h-4 w-4" />}
          label="Evaluate"
        />
        <NavBtn
          active={activeNav === 'cv'}
          onClick={() => setActiveNav('cv')}
          icon={<FileText className="h-4 w-4" />}
          label="Drafts"
        />
        <NavBtn
          active={activeNav === 'tracker'}
          onClick={() => setActiveNav('tracker')}
          icon={<ClipboardList className="h-4 w-4" />}
          label="Tracker"
        />
        <NavBtn
          active={activeNav === 'gaps'}
          onClick={() => setActiveNav('gaps')}
          icon={<TrendingUp className="h-4 w-4" />}
          label="Gaps"
        />
        <NavBtn
          active={activeNav === 'profile'}
          onClick={() => setActiveNav('profile')}
          icon={<UserCircle2 className="h-4 w-4" />}
          label="Profile"
        />
        <NavBtn
          active={activeNav === 'settings'}
          onClick={() => setActiveNav('settings')}
          icon={<Settings className="h-4 w-4" />}
          label="Backend"
        />
      </nav>
    </div>
  );
}

function NavBtn({
  active,
  onClick,
  icon,
  label,
}: {
  active: boolean;
  onClick: () => void;
  icon: React.ReactNode;
  label: string;
}) {
  return (
    <button
      onClick={onClick}
      className={`py-2.5 flex flex-col items-center gap-1 cursor-pointer ${
        active ? 'text-indigo-400 bg-slate-800/50' : 'text-slate-400 hover:text-slate-200'
      }`}
    >
      {icon}
      <span>{label}</span>
    </button>
  );
}
