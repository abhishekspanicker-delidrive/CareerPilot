import type { BackendSettings } from '../types/ai';
import type {
  ApplyQueueState,
  AutofillFieldPayload,
  PatrolConfig,
  PatrolState,
} from '../types/autopilot';
import type { OutreachPack, TailoredCV } from '../types/cv';
import type { EvaluationResult } from '../types/evaluation';
import type { MasterCV, UserProfile } from '../types/profile';
import type { TrackerEntry } from '../types/tracker';

export const STORAGE_KEYS = {
  BACKEND_SETTINGS: 'careerpilot_backend_settings',
  MASTER_CV: 'careerpilot_master_cv',
  USER_PROFILE: 'careerpilot_user_profile',
  EVALUATIONS: 'careerpilot_evaluations',
  TAILORED_CVS: 'careerpilot_tailored_cvs',
  OUTREACH_PACKS: 'careerpilot_outreach_packs',
  TRACKER_ENTRIES: 'careerpilot_tracker_entries',
  AUTOFILL_PAYLOADS: 'careerpilot_autofill_payloads',
  AUTOPILOT_THRESHOLD: 'careerpilot_autopilot_threshold',
  PATROL_CONFIG: 'careerpilot_patrol_config',
  PATROL_STATE: 'careerpilot_patrol_state',
  APPLY_QUEUE_STATE: 'careerpilot_apply_queue_state',
  CLIENT_ID: 'careerpilot_client_id',
} as const;

const KEYS = STORAGE_KEYS;

export const DEFAULT_PATROL_CONFIG: PatrolConfig = {
  sources: [],
  maxJobsPerSource: 8,
  delayMs: 3500,
  scheduleMinutes: 0,
  useAi: false,
};

export const DEFAULT_PATROL_STATE: PatrolState = {
  status: 'idle',
  scannedCount: 0,
  qualifiedCount: 0,
  skippedCount: 0,
  duplicateSkippedCount: 0,
  message: '',
};

export const DEFAULT_APPLY_QUEUE_STATE: ApplyQueueState = {
  status: 'idle',
  filledCount: 0,
  attachedFiles: [],
  filledFields: [],
  unfilledRequired: [],
  warnings: [],
  message: '',
  remainingReadyCount: 0,
};

export const DEFAULT_BACKEND_SETTINGS: BackendSettings = {
  backendUrl: 'http://localhost:8080',
  useByok: false,
  byokVendor: 'gemini',
  byokApiKey: '',
  byokModel: 'gemini-2.5-flash',
};

export const DEFAULT_USER_PROFILE: UserProfile = {
  targetRoles: [],
  workAuthorization: '',
  remotePreference: 'any',
  dealbreakers: [],
  bannedAiPhrases: ['delve', 'testament', 'tapestry', 'thrilled to apply', 'synergy'],
  lockedSections: [],
  screeningDefaults: {
    willingToCommute: '',
    commuteCity: '',
    commuteRadiusKm: 25,
    commuteOutsideAction: '',
    willingToRelocate: '',
    hasBachelorsDegree: '',
    skillYears: {},
    customRules: [],
  },
};

async function getItem<T>(key: string, fallback: T): Promise<T> {
  if (typeof chrome === 'undefined' || !chrome.storage?.local) {
    return fallback;
  }
  const result = await chrome.storage.local.get(key);
  return (result[key] as T | undefined) ?? fallback;
}

async function setItem<T>(key: string, value: T): Promise<void> {
  if (typeof chrome === 'undefined' || !chrome.storage?.local) {
    return;
  }
  await chrome.storage.local.set({ [key]: value });
}

export const storage = {
  getBackendSettings: async (): Promise<BackendSettings> => {
    const stored = await getItem<Partial<BackendSettings>>(KEYS.BACKEND_SETTINGS, {});
    return {
      ...DEFAULT_BACKEND_SETTINGS,
      ...stored,
      backendUrl: stored.backendUrl?.trim() || DEFAULT_BACKEND_SETTINGS.backendUrl,
    };
  },
  saveBackendSettings: (settings: BackendSettings) =>
    setItem(KEYS.BACKEND_SETTINGS, settings),

  getMasterCV: () => getItem<MasterCV | null>(KEYS.MASTER_CV, null),
  saveMasterCV: (cv: MasterCV) => setItem(KEYS.MASTER_CV, cv),

  getUserProfile: async (): Promise<UserProfile> => {
    const stored = await getItem<Partial<UserProfile>>(KEYS.USER_PROFILE, {});
    return {
      ...DEFAULT_USER_PROFILE,
      ...stored,
      screeningDefaults: {
        ...DEFAULT_USER_PROFILE.screeningDefaults,
        ...(stored.screeningDefaults ?? {}),
      },
    };
  },
  saveUserProfile: (profile: UserProfile) => setItem(KEYS.USER_PROFILE, profile),

  getEvaluations: () => getItem<EvaluationResult[]>(KEYS.EVALUATIONS, []),
  saveEvaluation: async (evaluation: EvaluationResult) => {
    const existing = await getItem<EvaluationResult[]>(KEYS.EVALUATIONS, []);
    const filtered = existing.filter((e) => e.id !== evaluation.id);
    await setItem(KEYS.EVALUATIONS, [evaluation, ...filtered].slice(0, 200));
  },

  getTailoredCvs: () => getItem<Record<string, TailoredCV>>(KEYS.TAILORED_CVS, {}),
  saveTailoredCv: async (cv: TailoredCV) => {
    const existing = await getItem<Record<string, TailoredCV>>(KEYS.TAILORED_CVS, {});
    await setItem(KEYS.TAILORED_CVS, {
      ...existing,
      [cv.evaluationId]: cv,
    });
  },

  getOutreachPacks: () => getItem<Record<string, OutreachPack>>(KEYS.OUTREACH_PACKS, {}),
  saveOutreachPack: async (pack: OutreachPack) => {
    const existing = await getItem<Record<string, OutreachPack>>(KEYS.OUTREACH_PACKS, {});
    await setItem(KEYS.OUTREACH_PACKS, {
      ...existing,
      [pack.evaluationId]: pack,
    });
  },

  getTrackerEntries: () => getItem<TrackerEntry[]>(KEYS.TRACKER_ENTRIES, []),
  saveTrackerEntries: (entries: TrackerEntry[]) =>
    setItem(KEYS.TRACKER_ENTRIES, entries),
  upsertTrackerEntry: async (entry: TrackerEntry) => {
    const existing = await getItem<TrackerEntry[]>(KEYS.TRACKER_ENTRIES, []);
    const filtered = existing.filter((e) => e.id !== entry.id);
    const next = [entry, ...filtered];
    await setItem(KEYS.TRACKER_ENTRIES, next);
    return next;
  },

  getAutofillPayloads: () =>
    getItem<Record<string, AutofillFieldPayload>>(KEYS.AUTOFILL_PAYLOADS, {}),
  saveAutofillPayload: async (evaluationId: string, payload: AutofillFieldPayload) => {
    const existing = await getItem<Record<string, AutofillFieldPayload>>(
      KEYS.AUTOFILL_PAYLOADS,
      {},
    );
    const keys = Object.keys(existing).filter((k) => k !== evaluationId);
    const trimmed: Record<string, AutofillFieldPayload> = { [evaluationId]: payload };
    for (const k of keys.slice(0, 4)) {
      const val = existing[k];
      if (val) trimmed[k] = val;
    }
    await setItem(KEYS.AUTOFILL_PAYLOADS, trimmed);
  },

  getAutopilotThreshold: () => getItem<number>(KEYS.AUTOPILOT_THRESHOLD, 3.5),
  saveAutopilotThreshold: (threshold: number) =>
    setItem(KEYS.AUTOPILOT_THRESHOLD, threshold),

  getPatrolConfig: async (): Promise<PatrolConfig> => {
    const stored = await getItem<Partial<PatrolConfig>>(KEYS.PATROL_CONFIG, {});
    return {
      ...DEFAULT_PATROL_CONFIG,
      ...stored,
      sources: Array.isArray(stored.sources) ? stored.sources : [],
    };
  },
  savePatrolConfig: (config: PatrolConfig) => setItem(KEYS.PATROL_CONFIG, config),

  getPatrolState: async (): Promise<PatrolState> => {
    const stored = await getItem<Partial<PatrolState>>(KEYS.PATROL_STATE, {});
    return { ...DEFAULT_PATROL_STATE, ...stored };
  },
  savePatrolState: (state: PatrolState) => setItem(KEYS.PATROL_STATE, state),

  getApplyQueueState: async (): Promise<ApplyQueueState> => {
    const stored = await getItem<Partial<ApplyQueueState>>(KEYS.APPLY_QUEUE_STATE, {});
    return { ...DEFAULT_APPLY_QUEUE_STATE, ...stored };
  },
  saveApplyQueueState: (state: ApplyQueueState) =>
    setItem(KEYS.APPLY_QUEUE_STATE, state),

  getClientId: async () => {
    if (typeof chrome === 'undefined' || !chrome.storage?.local) {
      return 'test-client-id';
    }
    const existing = await getItem<string | null>(KEYS.CLIENT_ID, null);
    if (existing) return existing;
    const created = crypto.randomUUID();
    await setItem(KEYS.CLIENT_ID, created);
    return created;
  },
};
