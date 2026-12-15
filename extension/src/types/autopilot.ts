import type { QuotaStatus } from './ai';
import type {
  FactCheckReport,
  KeywordCoverage,
  OutreachPack,
  PdfExportResponse,
  SkillGapReport,
  TailoredCV,
} from './cv';
import type { EvaluationResult } from './evaluation';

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
  kind: 'input' | 'textarea' | 'select' | 'file';
}

export interface AutofillResult {
  filledCount: number;
  attachedFiles: string[];
  filledFields: AutofillFieldReport[];
  skippedFields: string[];
  warnings: string[];
  frameUrl: string;
}
