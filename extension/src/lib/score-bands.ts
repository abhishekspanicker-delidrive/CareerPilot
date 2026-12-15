import type { DecisionBand } from '../types/evaluation';

export const BAND_META: Record<
  DecisionBand,
  { label: string; guidance: string; badgeClass: string }
> = {
  strong_apply: {
    label: 'Strong Apply',
    guidance: 'High alignment. Prioritize tailoring your CV and applying.',
    badgeClass: 'bg-emerald-500/20 text-emerald-300 border-emerald-400/40',
  },
  apply: {
    label: 'Apply',
    guidance: 'Good match. Worth a tailored application.',
    badgeClass: 'bg-teal-500/20 text-teal-300 border-teal-400/40',
  },
  consider: {
    label: 'Consider',
    guidance: 'Partial fit. Apply only if you have a specific reason or referral.',
    badgeClass: 'bg-amber-500/20 text-amber-300 border-amber-400/40',
  },
  skip: {
    label: 'Skip',
    guidance: 'Weak fit or major blockers. Recommended to skip.',
    badgeClass: 'bg-rose-500/20 text-rose-300 border-rose-400/40',
  },
};
