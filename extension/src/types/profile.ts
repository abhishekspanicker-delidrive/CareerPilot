export interface WorkExperience {
  id: string;
  company: string;
  role: string;
  location?: string;
  dates: string;
  bullets: string[];
}

export interface ProjectEntry {
  id: string;
  name: string;
  description?: string;
  tech: string[];
  url?: string;
  bullets: string[];
}

export interface EducationEntry {
  id: string;
  institution: string;
  degree: string;
  location?: string;
  dates: string;
  coursework?: string;
}

export interface SkillGroup {
  category: string;
  items: string[];
}

export interface MasterCV {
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
  certifications?: Array<{ title: string; org?: string; year?: string }>;
  rawText?: string;
  updatedAt: string;
}

export type YesNoPreference = '' | 'yes' | 'no';
export type CommutePreference = '' | 'yes' | 'no' | 'local_only';

export interface ScreeningAnswerRule {
  keyword: string;
  answer: string;
}

export interface ScreeningDefaults {
  defaultYearsOfExperience?: number;
  skillYears?: Record<string, number>;
  willingToCommute?: CommutePreference;
  commuteCity?: string;
  commuteRadiusKm?: number;
  commuteOutsideAction?: '' | 'no';
  willingToRelocate?: YesNoPreference;
  hasBachelorsDegree?: YesNoPreference;
  currentSalary?: string;
  expectedSalary?: string;
  customRules?: ScreeningAnswerRule[];
}

export interface UserProfile {
  targetRoles: string[];
  minSalary?: {
    amount: number;
    currency: string;
    period: 'annual' | 'monthly';
  };
  workAuthorization: string;
  noticePeriodDays?: number;
  remotePreference: 'remote' | 'hybrid' | 'onsite' | 'any';
  dealbreakers: string[];
  bannedAiPhrases: string[];
  lockedSections: string[];
  screeningDefaults?: ScreeningDefaults;
}
