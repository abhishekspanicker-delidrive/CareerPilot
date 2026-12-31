import type { QuotaStatus } from './ai';
import type {
  FactCheckReport,
  KeywordCoverage,
  OutreachPack,
  PdfExportResponse,
  SkillGapReport,
  TailoredCV,
} from './cv';
import type { EvaluationResult, JobSourcePlatform } from './evaluation';
import type { ScreeningDefaults } from './profile';

export interface AutofillFieldPayload {
  fullName: string;
  firstName: string;
  lastName: string;
  email: string;
  phone: string;
  location: string;
  linkedin: string;
  github: string;
  portfolio: string;
  workAuthorization: string;
  noticePeriodDays?: number | null;
  whyCompanyAnswer: string;
  coverLetterText: string;
  cvPdfBase64?: string | null;
  cvPdfFilename?: string | null;
  coverPdfBase64?: string | null;
  coverPdfFilename?: string | null;
  targetJobLocation?: string;
  screeningDefaults?: ScreeningDefaults;
}

export interface AutopilotPacket {
  qualified: boolean;
  minScoreThreshold: number;
  evaluation: EvaluationResult;
  skillGap: SkillGapReport;
  tailoredCv?: TailoredCV | null;
  factCheck?: FactCheckReport | null;
  keywordCoverage?: KeywordCoverage | null;
  cvPdf?: PdfExportResponse | null;
  outreach?: OutreachPack | null;
  autofillPayload: AutofillFieldPayload;
  summaryMessage: string;
}

export interface AutopilotPrepareResponse {
  packet: AutopilotPacket;
  quota: QuotaStatus;
}

export interface AutofillFieldReport {
  field: string;
  matchedLabel: string;
  kind: 'input' | 'textarea' | 'select' | 'file' | 'radio';
}

export interface AutofillResult {
  filledCount: number;
  attachedFiles: string[];
  filledFields: AutofillFieldReport[];
  skippedFields: string[];
  warnings: string[];
  frameUrl: string;
}

export type PortalKind =
  | 'linkedin'
  | 'naukri'
  | 'public_feeds_api'
  | 'greenhouse_api'
  | 'lever_api'
  | 'ashby_api';

export interface PortalSource {
  id: string;
  kind: PortalKind;
  label: string;
  target: string;
  enabled: boolean;
}

export interface PatrolConfig {
  sources: PortalSource[];
  maxJobsPerSource: number;
  delayMs: number;
  scheduleMinutes: number;
  useAi: boolean;
}

export type PatrolStatus =
  | 'idle'
  | 'running'
  | 'paused_auth'
  | 'completed'
  | 'stopped'
  | 'error';

export interface PatrolState {
  status: PatrolStatus;
  currentPortal?: string;
  scannedCount: number;
  qualifiedCount: number;
  skippedCount: number;
  duplicateSkippedCount: number;
  message: string;
  pausedTabUrl?: string;
  lastRunAt?: string;
}

export interface DiscoveredJobLink {
  url: string;
  title?: string;
  company?: string;
  location?: string;
  platform: JobSourcePlatform;
}

export interface ApplicationStepInfo {
  hasOpenForm: boolean;
  hasCaptcha: boolean;
  submitButtonLabel?: string;
  reviewButtonLabel?: string;
  nextButtonLabel?: string;
  unfilledRequired: string[];
}

export type ApplyQueueStatus =
  | 'idle'
  | 'opening'
  | 'filling'
  | 'awaiting_confirmation'
  | 'needs_input'
  | 'closed'
  | 'submitting'
  | 'completed'
  | 'error';

export interface ApplyQueueState {
  status: ApplyQueueStatus;
  trackerId?: string;
  evaluationId?: string;
  company?: string;
  role?: string;
  score?: number | null;
  url?: string;
  tabId?: number;
  filledCount: number;
  attachedFiles: string[];
  filledFields: AutofillFieldReport[];
  unfilledRequired: string[];
  warnings: string[];
  submitButtonLabel?: string;
  message: string;
  remainingReadyCount: number;
}


