import type { EducationEntry, ProjectEntry, SkillGroup, WorkExperience } from './profile';

export interface TailoredCV {
  evaluationId: string;
  targetCompany: string;
  targetRole: string;
  fullName: string;
  email: string;
  phone?: string;
  location?: string;
  links: {
    linkedin?: string;
    github?: string;
    portfolio?: string;
  };
  summary: string;
  experience: WorkExperience[];
  projects: ProjectEntry[];
  education: EducationEntry[];
  skills: SkillGroup[];
  generatedAt: string;
}

export interface FactCheckWarning {
  severity: 'error' | 'warning';
  field: string;
  message: string;
}

export interface FactCheckReport {
  passed: boolean;
  warnings: FactCheckWarning[];
}

export interface SkillGapReport {
  existing: string[];
  supportedByResume: string[];
  gap: string[];
  jdSkills: string[];
  lowConfidenceReason?: string | null;
  lowConfidenceMessage?: string | null;
}

export interface KeywordCoverage {
  coveragePercent: number;
  matched: string[];
  missing: string[];
}

export interface VerifyCvResponse extends FactCheckReport {
  keywordCoverage?: KeywordCoverage | null;
}

export interface CvExportResponse {
  content: string;
  filename: string;
  factCheck: FactCheckReport;
}

export type PageFormat = 'letter' | 'a4';

export interface PdfExportResponse {
  base64Pdf: string;
  filename: string;
  pageCount: number;
  maxPages: number;
  pageFillPercent: number;
  pageFormat: PageFormat;
  overflows: boolean;
  budgetStatus: 'ok' | 'underfilled' | 'overflow';
  budgetWarning?: string | null;
  factCheck: FactCheckReport;
}

export type ContactType = 'recruiter' | 'hiring_manager' | 'peer' | 'referral';
export type EmailVariant = 'hr_application' | 'referral_request' | 'cold_application';
export type OutreachTone = 'direct' | 'formal' | 'warm';

export interface StarStory {
  title: string;
  requirementMatched: string;
  situation: string;
  task: string;
  action: string;
  result: string;
  reflection: string;
}

export interface InterviewQuestion {
  round: string;
  question: string;
  focusArea: string;
  suggestedAngle: string;
}

export interface OutreachPack {
  evaluationId: string;
  targetCompany: string;
  targetRole: string;
  contactType: ContactType;
  emailVariant: EmailVariant;
  coverLetterSubject: string;
  coverLetterBody: string;
  mirroredKeywords: string[];
  linkedinNote: string;
  linkedinCharCount: number;
  linkedinCharLimit: number;
  emailSubject: string;
  emailBody: string;
  attachmentChecklist: string[];
  starStories: StarStory[];
  interviewQuestions: InterviewQuestion[];
  recruiterScreeningTips: string[];
  gapFramingNotes: string[];
  questionsToAsk: string[];
  guardWarnings: string[];
  providerUsed: string;
  generatedAt: string;
}
