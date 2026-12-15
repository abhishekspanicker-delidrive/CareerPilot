import { useEffect, useState } from 'react';
import {
  BarChart3,
  FolderGit2,
  RefreshCw,
  Sparkles,
  TrendingUp,
} from 'lucide-react';
import { backendClient } from '../../../lib/backend-client';
import type { BackendHealth, BackendSettings, QuotaStatus } from '../../../types/ai';
import type { GapsAnalyticsReport, ProjectRecommendation } from '../../../types/analytics';
import type { EvaluationResult } from '../../../types/evaluation';
import type { MasterCV, UserProfile } from '../../../types/profile';
import type { TrackerEntry } from '../../../types/tracker';

interface Props {
  evaluations: EvaluationResult[];
  trackerEntries: TrackerEntry[];
  masterCv: MasterCV | null;
  userProfile: UserProfile;
  backendHealth: BackendHealth | null;
  quota: QuotaStatus | null;
  backendSettings: BackendSettings;
  onQuotaUpdate: (q: QuotaStatus) => void;
}

export default function GapsView({
  evaluations,
  trackerEntries,
  masterCv,
  userProfile,
  backendHealth,
  quota,
  backendSettings,
  onQuotaUpdate,
}: Props) {
  const [report, setReport] = useState<GapsAnalyticsReport | null>(null);
  const [customProjects, setCustomProjects] = useState<ProjectRecommendation[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadingAiProjects, setLoadingAiProjects] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function refreshAnalytics() {
    if (!backendHealth) return;
    setLoading(true);
    setError(null);
    try {
      const res = await backendClient.analyzeGaps({
        evaluations,
        entries: trackerEntries,
        cv: masterCv,
      });
      setReport(res);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to compute skill gaps.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void refreshAnalytics();
  }, [evaluations.length, trackerEntries.length, backendHealth?.status]);

  async function handleGenerateAiProjects() {
    if (!report || report.recurringGaps.length === 0) return;
    setLoadingAiProjects(true);
    setError(null);
    try {
      const res = await backendClient.recommendProjects({
        gaps: report.recurringGaps,
        cv: masterCv,
        profile: userProfile,
        useAi: true,
      });
      setCustomProjects(res.projects);
      onQuotaUpdate(res.quota);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to generate AI portfolio ideas.');
    } finally {
      setLoadingAiProjects(false);
    }
  }

  const aiCreditsAvailable =
    backendSettings.useByok && backendSettings.byokApiKey.trim().length > 0
      ? true
      : (quota?.remaining ?? 0) > 0;
  const aiReady = Boolean(
    backendHealth?.aiConfigured || (backendSettings.useByok && backendSettings.byokApiKey),
  );

  const displayedProjects = customProjects ?? report?.recommendedProjects ?? [];

  return (
    <div className="space-y-4">
      {/* Insight & Refresh */}
      <section className="rounded-xl border border-slate-800 bg-slate-900/60 p-4 space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 text-sm font-medium text-indigo-300">
            <TrendingUp className="h-4 w-4" />
            <span>Recurring Skill Gaps & Funnel</span>
          </div>
          <button
            onClick={() => void refreshAnalytics()}
            disabled={loading || !backendHealth}
            className="inline-flex items-center gap-1 px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 disabled:opacity-50 text-[11px] text-slate-200"
          >
            <RefreshCw className={`h-3 w-3 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>

        <p className="text-xs text-slate-300">
          {report?.summaryInsight ??
            (backendHealth
              ? 'Loading analytics from your evaluated jobs and tracker...'
              : 'Start the Java backend to analyze recurring skill gaps across postings.')}
        </p>

        {error && (
          <p className="text-xs text-red-400 bg-red-500/10 border border-red-500/30 rounded-lg p-2">
            {error}
          </p>
        )}
      </section>

      {report && (
        <>
          {/* Conversion Funnel & Channels (analyze-patterns) */}
          <section className="rounded-xl border border-slate-800 bg-slate-900/60 p-4 space-y-2.5">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-indigo-300">
                <BarChart3 className="h-3.5 w-3.5" />
                <span>Pipeline Funnel & Channels</span>
              </div>
              <span className="text-[10px] text-slate-400">
                Reply Rate: {report.funnel.responseRatePercent}%
              </span>
            </div>

            <div className="grid grid-cols-4 gap-1.5 text-center">
              <MiniStat label="Evaluated" value={report.funnel.evaluatedCount} />
              <MiniStat label="Ready" value={report.funnel.readyCount} />
              <MiniStat label="Applied" value={report.funnel.appliedCount} />
              <MiniStat label="Interview+" value={report.funnel.interviewCount} />
            </div>

            {report.funnel.byPlatform.length > 0 && (
              <div className="space-y-1 pt-1 border-t border-slate-800">
                {report.funnel.byPlatform.map((ch) => (
                  <div
                    key={ch.platform}
                    className="flex items-center justify-between text-[11px] text-slate-300"
                  >
                    <span className="uppercase font-medium text-slate-200">{ch.platform}</span>
                    <span className="text-slate-400">
                      {ch.total} seen · {ch.appliedOrBeyond} applied · avg{' '}
                      {ch.avgScore > 0 ? ch.avgScore.toFixed(1) : '—'}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* Recurring Missing Skills */}
          <section className="rounded-xl border border-slate-800 bg-slate-900/60 p-4 space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-indigo-300">
                Missing Skills Across {report.totalEvaluationsAnalyzed} Evaluation(s)
              </span>
              <span className="text-[10px] text-slate-400">Weighted by (10 - score)</span>
            </div>

            {report.recurringGaps.length === 0 ? (
              <p className="text-xs text-slate-400">
                No missing skills recorded yet. Evaluate more job postings in the Evaluate tab.
              </p>
            ) : (
              <div className="space-y-2">
                {report.recurringGaps.slice(0, 12).map((g) => (
                  <div
                    key={g.skill}
                    className="rounded-lg border border-slate-800 bg-slate-950/70 p-2.5 space-y-1"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-white">{g.skill}</span>
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-medium border ${
                          g.tier === 'High Priority'
                            ? 'border-red-500/35 bg-red-500/15 text-red-300'
                            : g.tier === 'Medium Priority'
                              ? 'border-amber-500/35 bg-amber-500/15 text-amber-300'
                              : 'border-slate-700 bg-slate-800 text-slate-300'
                        }`}
                      >
                        {g.tier}
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-400">
                      Seen in {g.occurrences}/{report.totalEvaluationsAnalyzed} job(s) ({g.sharePercent}
                      %) · impact {g.impactWeight}
                      {g.sampleCompanies.length > 0
                        ? ` · e.g. ${g.sampleCompanies.join(', ')}`
                        : ''}
                    </p>
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* Portfolio Project Blueprints (modes/project.md) */}
          <section className="rounded-xl border border-slate-800 bg-slate-900/60 p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-indigo-300">
                <FolderGit2 className="h-3.5 w-3.5" />
                <span>Portfolio Project Blueprints</span>
              </div>
              <button
                onClick={() => void handleGenerateAiProjects()}
                disabled={
                  loadingAiProjects ||
                  !backendHealth ||
                  !aiReady ||
                  !aiCreditsAvailable ||
                  report.recurringGaps.length === 0
                }
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-[10px] font-medium text-white"
              >
                <Sparkles className="h-3 w-3" />
                {loadingAiProjects ? 'Designing...' : 'Tailor Ideas (AI)'}
              </button>
            </div>

            {displayedProjects.length === 0 ? (
              <p className="text-xs text-slate-400">
                Once recurring skill gaps appear, CareerPilot generates 2-week 80/20 MVP plans scored on the career-ops 6-dimension project rubric.
              </p>
            ) : (
              <div className="space-y-2.5">
                {displayedProjects.map((proj, idx) => (
                  <article
                    key={idx}
                    className="rounded-lg border border-slate-800 bg-slate-950/70 p-3 space-y-1.5 text-[11px]"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <h3 className="text-xs font-semibold text-white">{proj.title}</h3>
                      <span className="shrink-0 px-2 py-0.5 rounded bg-emerald-500/15 border border-emerald-500/30 text-[10px] font-semibold text-emerald-300">
                        {proj.verdict} · {proj.projectScoreOutOf5.toFixed(1)}/5
                      </span>
                    </div>
                    <p className="text-slate-300">{proj.whyItMatters}</p>
                    <div className="flex flex-wrap gap-1">
                      {proj.targetSkills.map((sk) => (
                        <span
                          key={sk}
                          className="px-1.5 py-0.5 rounded bg-indigo-500/15 text-indigo-300 text-[10px]"
                        >
                          {sk}
                        </span>
                      ))}
                    </div>
                    <p className="text-slate-400">
                      <strong className="text-slate-200">Week 1 MVP:</strong> {proj.week1Mvp}
                    </p>
                    <p className="text-slate-400">
                      <strong className="text-slate-200">Week 2 Interview Pack:</strong>{' '}
                      {proj.week2InterviewPack}
                    </p>
                    {proj.measurableMetrics.length > 0 && (
                      <p className="text-slate-400">
                        <strong className="text-slate-200">Target Metrics:</strong>{' '}
                        {proj.measurableMetrics.join(' · ')}
                      </p>
                    )}
                  </article>
                ))}
              </div>
            )}
          </section>
        </>
      )}
    </div>
  );
}

function MiniStat({ label, value }: { label: string; value: number }) {
  return (
    <div className="rounded-lg border border-slate-800 bg-slate-950/80 py-1.5">
      <div className="text-sm font-bold text-white">{value}</div>
      <div className="text-[10px] text-slate-400">{label}</div>
    </div>
  );
}
