import type { BackendHealth, QuotaStatus } from '../types/ai';
import type { GapsAnalyticsReport, ProjectRecommendation, RecurringGap } from '../types/analytics';
import type { AutofillFieldPayload, AutopilotPrepareResponse } from '../types/autopilot';
import type {
  ContactType,
  CvExportResponse,
  EmailVariant,
  KeywordCoverage,
  OutreachPack,
  OutreachTone,
  PageFormat,
  PdfExportResponse,
  SkillGapReport,
  TailoredCV,
  VerifyCvResponse,
} from '../types/cv';
import type { EvaluationResult, ExtractedJD } from '../types/evaluation';
import type { MasterCV, UserProfile } from '../types/profile';
import type { DuplicateMatch, TrackerEntry, TrackerSummary } from '../types/tracker';
import { storage } from './storage';

function cleanBaseUrl(url: string): string {
  return url.trim().replace(/\/+$/, '');
}

async function getRequestContext() {
  const [settings, clientId] = await Promise.all([
    storage.getBackendSettings(),
    storage.getClientId(),
  ]);
  const baseUrl = cleanBaseUrl(settings.backendUrl);
  if (!baseUrl) {
    throw new Error('Java backend URL is not configured.');
  }

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'X-User-Id': clientId,
  };

  if (settings.useByok && settings.byokApiKey.trim()) {
    headers['X-Ai-Provider'] = settings.byokVendor;
    headers['X-Ai-Key'] = settings.byokApiKey.trim();
    if (settings.byokModel.trim()) {
      headers['X-Ai-Model'] = settings.byokModel.trim();
    }
  }

  return { baseUrl, headers };
}

async function postJson<T>(path: string, body: unknown): Promise<T> {
  const { baseUrl, headers } = await getRequestContext();
  let res: Response;
  try {
    res = await fetch(`${baseUrl}${path}`, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
    });
  } catch {
    throw new Error(`Java backend unreachable at ${baseUrl}. Make sure Spring Boot is running.`);
  }

  if (!res.ok) {
    const errBody = (await res.json().catch(() => null)) as { error?: string } | null;
    throw new Error(errBody?.error || `Java backend error (${res.status}): ${res.statusText}`);
  }

  return (await res.json()) as T;
}

export const backendClient = {
  checkHealth: async (baseUrl: string): Promise<BackendHealth | null> => {
    const clean = cleanBaseUrl(baseUrl);
    if (!clean) return null;
    try {
      const res = await fetch(`${clean}/api/v1/health`, { method: 'GET' });
      if (!res.ok) return null;
      return (await res.json()) as BackendHealth;
    } catch {
      return null;
    }
  },

  getQuota: async (baseUrl: string): Promise<QuotaStatus | null> => {
    const clean = cleanBaseUrl(baseUrl);
    if (!clean) return null;
    try {
      const clientId = await storage.getClientId();
      const res = await fetch(`${clean}/api/v1/quota`, {
        method: 'GET',
        headers: { 'X-User-Id': clientId },
      });
      if (!res.ok) return null;
      return (await res.json()) as QuotaStatus;
    } catch {
      return null;
    }
  },

  sanitizeJd: (rawText: string, hiddenBlockCount = 0) =>
    postJson<{ sanitizedText: string; warnings: string[] }>('/api/v1/jd/sanitize', {
      rawText,
      hiddenBlockCount,
    }),

  extractSkills: (text: string) =>
    postJson<{ skills: string[] }>('/api/v1/skills/extract', { text }),

  parseCv: (rawText: string, useAi: boolean) =>
    postJson<{ cv: MasterCV; quota: QuotaStatus }>('/api/v1/cv/parse', {
      rawText,
      useAi,
    }),

  evaluate: (payload: {
    jd: ExtractedJD;
    cv: MasterCV;
    profile: UserProfile;
    useAi: boolean;
  }) =>
    postJson<{ evaluation: EvaluationResult; quota: QuotaStatus }>('/api/v1/evaluate', payload),

  skillGapCheck: (payload: {
    jd?: ExtractedJD;
    evaluation?: EvaluationResult;
    cv: MasterCV;
  }) => postJson<SkillGapReport>('/api/v1/cv/skill-gap', payload),

  tailorCv: (payload: {
    cv: MasterCV;
    evaluation: EvaluationResult;
    profile: UserProfile;
    useAi: boolean;
  }) =>
    postJson<{
      tailoredCv: TailoredCV;
      factCheck: VerifyCvResponse;
      skillGap: SkillGapReport;
      keywordCoverage: KeywordCoverage;
      quota: QuotaStatus;
    }>('/api/v1/cv/tailor', payload),

  verifyCv: (payload: {
    tailoredCv: TailoredCV;
    cv: MasterCV;
    profile: UserProfile;
    evaluation?: EvaluationResult;
  }) => postJson<VerifyCvResponse>('/api/v1/cv/verify', payload),

  exportCvHtml: (payload: { tailoredCv: TailoredCV; cv: MasterCV; profile: UserProfile }) =>
    postJson<CvExportResponse>('/api/v1/cv/export/html', payload),

  exportCvLatex: (payload: { tailoredCv: TailoredCV; cv: MasterCV; profile: UserProfile }) =>
    postJson<CvExportResponse>('/api/v1/cv/export/latex', payload),

  exportCvPdf: (payload: {
    tailoredCv: TailoredCV;
    cv: MasterCV;
    profile: UserProfile;
    pageFormat: PageFormat;
    maxPages: 1 | 2;
  }) => postJson<PdfExportResponse>('/api/v1/cv/export/pdf', payload),

  generateOutreach: (payload: {
    cv: MasterCV;
    evaluation: EvaluationResult;
    profile: UserProfile;
    tailoredCv?: TailoredCV | null;
    contactType: ContactType;
    emailVariant: EmailVariant;
    tone: OutreachTone;
    whyCompany: string;
    linkedinCharLimit: 200 | 300;
    useAi: boolean;
  }) =>
    postJson<{ outreach: OutreachPack; quota: QuotaStatus }>('/api/v1/outreach/generate', payload),

  exportCoverLetterHtml: (payload: { outreach: OutreachPack; cv: MasterCV }) =>
    postJson<{ content: string; filename: string }>('/api/v1/outreach/cover-letter/html', payload),

  exportCoverLetterPdf: (payload: {
    outreach: OutreachPack;
    cv: MasterCV;
    pageFormat?: PageFormat;
    maxPages?: 1 | 2;
  }) => postJson<PdfExportResponse>('/api/v1/outreach/cover-letter/pdf', payload),

  summarizeTracker: (entries: TrackerEntry[]) =>
    postJson<TrackerSummary>('/api/v1/tracker/summary', { entries }),

  checkTrackerDuplicate: (candidate: TrackerEntry, entries: TrackerEntry[]) =>
    postJson<{ duplicate: boolean; matches: DuplicateMatch[] }>(
      '/api/v1/tracker/duplicate-check',
      { candidate, entries },
    ),

  closeStaleTracker: (entries: TrackerEntry[], minDays = 60) =>
    postJson<{ affectedCount: number; entries: TrackerEntry[] }>(
      '/api/v1/tracker/close-stale',
      { entries, minDays },
    ),

  exportTrackerCsv: (
    entries: TrackerEntry[],
    details?: {
      evaluations?: EvaluationResult[];
      tailoredCvs?: Record<string, TailoredCV>;
      outreachPacks?: Record<string, OutreachPack>;
    },
  ) =>
    postJson<{ content: string; filename: string }>('/api/v1/tracker/export/csv', {
      entries,
      ...(details ?? {}),
    }),

  exportTrackerMarkdown: (entries: TrackerEntry[]) =>
    postJson<{ content: string; filename: string }>(
      '/api/v1/tracker/export/markdown',
      { entries },
    ),

  analyzeGaps: (payload: {
    evaluations: EvaluationResult[];
    entries: TrackerEntry[];
    cv: MasterCV | null;
  }) => postJson<GapsAnalyticsReport>('/api/v1/analytics/gaps', payload),

  recommendProjects: (payload: {
    gaps: RecurringGap[];
    cv: MasterCV | null;
    profile: UserProfile;
    useAi: boolean;
  }) =>
    postJson<{ projects: ProjectRecommendation[]; quota: QuotaStatus }>(
      '/api/v1/analytics/projects',
      payload,
    ),

  prepareAutopilot: (payload: {
    jd: ExtractedJD;
    hiddenBlockCount?: number;
    cv: MasterCV;
    profile: UserProfile;
    minScoreThreshold?: number;
    pageFormat?: PageFormat;
    maxPages?: 1 | 2;
    useAi: boolean;
  }) => postJson<AutopilotPrepareResponse>('/api/v1/autopilot/prepare', payload),

  getAutopilotAnswers: (payload: {
    cv: MasterCV;
    profile: UserProfile;
    evaluation?: EvaluationResult | null;
    tailoredCv?: TailoredCV | null;
    outreach?: OutreachPack | null;
    pageFormat?: PageFormat;
    maxPages?: 1 | 2;
  }) => postJson<AutofillFieldPayload>('/api/v1/autopilot/answers', payload),
};
