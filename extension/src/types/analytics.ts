export interface RecurringGap {
  skill: string;
  occurrences: number;
  lowFitOccurrences: number;
  sharePercent: number;
  impactWeight: number;
  tier: 'High Priority' | 'Medium Priority' | 'Watchlist' | string;
  sampleCompanies: string[];
}

export interface ChannelStat {
  platform: string;
  total: number;
  appliedOrBeyond: number;
  interviewsOrOffers: number;
  avgScore: number;
}

export interface FunnelStats {
  evaluatedCount: number;
  readyCount: number;
  appliedCount: number;
  interviewCount: number;
  offerCount: number;
  rejectedOrSkippedCount: number;
  responseRatePercent: number;
  byPlatform: ChannelStat[];
}

export interface ProjectRecommendation {
  title: string;
  verdict: string;
  targetSkills: string[];
  whyItMatters: string;
  projectScoreOutOf5: number;
  week1Mvp: string;
  week2InterviewPack: string;
  measurableMetrics: string[];
}

export interface GapsAnalyticsReport {
  totalEvaluationsAnalyzed: number;
  lowFitEvaluationsCount: number;
  recurringGaps: RecurringGap[];
  funnel: FunnelStats;
  recommendedProjects: ProjectRecommendation[];
  summaryInsight: string;
}
