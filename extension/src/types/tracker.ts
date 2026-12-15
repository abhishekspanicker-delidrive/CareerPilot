export type TrackerStatus =
  | 'Evaluated'
  | 'Ready'
  | 'Applied'
  | 'Responded'
  | 'Assessment'
  | 'Interview'
  | 'Offer'
  | 'Rejected'
  | 'Discarded'
  | 'SKIP';

export const TRACKER_STATUSES: TrackerStatus[] = [
  'Evaluated',
  'Ready',
  'Applied',
  'Responded',
  'Assessment',
  'Interview',
  'Offer',
  'Rejected',
  'Discarded',
  'SKIP',
];

export interface TrackerEntry {
  id: string;
  evaluationId?: string;
  date: string;
  company: string;
  via?: string;
  role: string;
  url?: string;
  platform?: string;
  score?: number | null;
  status: TrackerStatus;
  pdfReady: boolean;
  notes: string;
  lastContactAt?: string;
  updatedAt: string;
}

export interface DuplicateMatch {
  existingId: string;
  company: string;
  role: string;
  status: TrackerStatus;
  date: string;
  matchReason: string;
}

export interface FollowUpItem {
  trackerId: string;
  company: string;
  role: string;
  status: TrackerStatus;
  daysSinceTouch: number;
  suggestedAction: string;
  overdue: boolean;
}

export interface TrackerSummary {
  total: number;
  byStatus: Record<string, number>;
  averageScore: number;
  pdfReadyCount: number;
  readyToApplyCount: number;
  followUps: FollowUpItem[];
  staleAppliedCount: number;
}
