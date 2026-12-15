export type JobSourcePlatform =
  | 'linkedin'
  | 'greenhouse'
  | 'lever'
  | 'ashby'
  | 'workday'
  | 'naukri'
  | 'generic';

export interface ExtractedJD {
  url: string;
  platform: JobSourcePlatform;
  title: string;
  company: string;
  location?: string;
  rawText: string;
  sanitizedText: string;
  isLikelyClosed: boolean;
  injectionWarnings: string[];
  extractedAt: string;
}

export type RequirementWeight = 'critical' | 'high' | 'medium';
export type RequirementMatchStatus = 'matched' | 'partial' | 'missing';

export interface WeightedRequirement {
  requirement: string;
  weight: RequirementWeight;
  source: 'explicit_in_jd' | 'inferred';
  status: RequirementMatchStatus;
  evidence?: string;
}

export type DecisionBand = 'strong_apply' | 'apply' | 'consider' | 'skip';

export interface EvaluationResult {
  id: string;
  jd: ExtractedJD;
  globalScore: number; // 1.0 - 5.0
  decision: DecisionBand;
  dimensions: {
    cvMatch: number;
    roleAlignment: number;
    compensationFit: number;
    cultureSignals: number;
    redFlagDeductions: number;
  };
  weightedRequirements: WeightedRequirement[];
  missingSkills: string[];
  redFlags: string[];
  summary: string;
  evaluatedAt: string;
  providerUsed: string;
}
