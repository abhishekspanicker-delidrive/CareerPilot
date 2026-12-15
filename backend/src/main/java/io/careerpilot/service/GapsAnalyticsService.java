package io.careerpilot.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import io.careerpilot.model.Models.*;
import io.careerpilot.service.AiGatewayService.AiResult;
import org.springframework.stereotype.Service;

import java.util.*;

/**
 * Step 7 engine ported from career-ops (MIT):
 * - upskill.mjs: presence-per-evaluation recurring skill gaps weighted by (10.0 - score),
 *   removing skills already present in MasterCV and classifying into actionable tiers.
 * - analyze-patterns.mjs: conversion funnel & channel/platform performance stats.
 * - modes/project.md: portfolio project scoring (25% signal, 20% uniqueness, 20% demo,
 *   15% metrics, 10% MVP speed, 10% STAR story) + 2-week 80/20 plan.
 */
@Service
public class GapsAnalyticsService {

    private static final Set<String> APPLIED_PLUS_STATES = Set.of(
            "Applied", "Responded", "Assessment", "Interview", "Offer", "Rejected"
    );
    private static final Set<String> RESPONSE_STATES = Set.of(
            "Responded", "Assessment", "Interview", "Offer"
    );
    private static final Set<String> INTERVIEW_STATES = Set.of("Interview", "Offer");

    private final SkillExtractor skillExtractor;
    private final CvRewriterService cvRewriterService;
    private final AiGatewayService aiGateway;
    private final ObjectMapper objectMapper;

    public GapsAnalyticsService(
            SkillExtractor skillExtractor,
            CvRewriterService cvRewriterService,
            AiGatewayService aiGateway,
            ObjectMapper objectMapper
    ) {
        this.skillExtractor = skillExtractor;
        this.cvRewriterService = cvRewriterService;
        this.aiGateway = aiGateway;
        this.objectMapper = objectMapper;
    }

    public GapsAnalyticsReport analyze(
            List<EvaluationResult> evaluations,
            List<TrackerEntry> trackerEntries,
            MasterCV rawCv
    ) {
        List<EvaluationResult> evalList = evaluations != null ? evaluations : List.of();
        MasterCV cv = cvRewriterService.hydrateMasterCv(rawCv);
        Set<String> cvSkillsLower = collectMasterCvSkillsLower(cv);

        int totalEvals = evalList.size();
        int lowFitCount = 0;

        Map<String, GapAccumulator> accum = new LinkedHashMap<>();
        for (EvaluationResult ev : evalList) {
            boolean isLowFit = ev.globalScore() < 7.0;
            if (isLowFit) lowFitCount++;
            double weight = Math.max(0.5, 10.0 - Math.min(10.0, Math.max(0.0, ev.globalScore())));
            String company = (ev.jd() != null && hasText(ev.jd().company())) ? ev.jd().company().trim() : "Unknown";

            // Count each missing skill at most once per evaluation (presence-based per upskill.mjs)
            Set<String> seenInThisEval = new LinkedHashSet<>();
            if (ev.missingSkills() != null) {
                for (String rawSkill : ev.missingSkills()) {
                    String canon = skillExtractor.canonicalize(rawSkill != null ? rawSkill.trim() : "");
                    if (canon.isBlank()) continue;
                    if (cvSkillsLower.contains(canon.toLowerCase(Locale.ROOT))) continue;
                    seenInThisEval.add(canon);
                }
            }
            if (ev.weightedRequirements() != null) {
                for (WeightedRequirement req : ev.weightedRequirements()) {
                    if (!"missing".equalsIgnoreCase(req.status())) continue;
                    for (String extracted : skillExtractor.extractSkills(req.requirement())) {
                        if (!cvSkillsLower.contains(extracted.toLowerCase(Locale.ROOT))) {
                            seenInThisEval.add(extracted);
                        }
                    }
                }
            }

            for (String skill : seenInThisEval) {
                GapAccumulator acc = accum.computeIfAbsent(skill, s -> new GapAccumulator(s));
                acc.occurrences++;
                if (isLowFit) acc.lowFitOccurrences++;
                acc.impactWeight += weight;
                if (acc.companies.size() < 4) acc.companies.add(company);
            }
        }

        List<RecurringGap> gaps = accum.values().stream()
                .map(a -> {
                    double share = totalEvals == 0 ? 0.0 : Math.round((a.occurrences * 1000.0) / totalEvals) / 10.0;
                    String tier = classifyTier(a.occurrences, share, totalEvals);
                    return new RecurringGap(
                            a.skill,
                            a.occurrences,
                            a.lowFitOccurrences,
                            share,
                            Math.round(a.impactWeight * 10.0) / 10.0,
                            tier,
                            List.copyOf(a.companies)
                    );
                })
                .sorted(Comparator
                        .comparingDouble(RecurringGap::impactWeight)
                        .thenComparingInt(RecurringGap::occurrences)
                        .reversed())
                .toList();

        FunnelStats funnel = computeFunnel(trackerEntries, evalList);
        List<ProjectRecommendation> projects = buildDeterministicProjects(gaps, cv);

        String insight;
        if (totalEvals == 0) {
            insight = "Evaluate at least 2–3 job postings to uncover recurring skill gaps across your target market.";
        } else if (gaps.isEmpty()) {
            insight = "Zero recurring missing skills across " + totalEvals + " evaluated posting(s) — your current stack covers them well.";
        } else {
            RecurringGap top = gaps.get(0);
            insight = "Across " + totalEvals + " evaluated job(s), '" + top.skill() + "' appears in "
                    + top.occurrences() + " posting(s) (" + top.sharePercent() + "%). Prioritize closing top High Priority gaps via a 2-week MVP.";
        }

        return new GapsAnalyticsReport(totalEvals, lowFitCount, gaps, funnel, projects, insight);
    }

    public List<ProjectRecommendation> generateAiProjects(
            List<RecurringGap> gaps,
            MasterCV rawCv,
            UserProfile profile,
            String aiProvider,
            String aiKey,
            String aiModel
    ) {
        if (gaps == null || gaps.isEmpty()) {
            return List.of();
        }
        MasterCV cv = cvRewriterService.hydrateMasterCv(rawCv);
        List<String> topGapSkills = gaps.stream().limit(6).map(RecurringGap::skill).toList();
        String targetRoles = (profile != null && profile.targetRoles() != null && !profile.targetRoles().isEmpty())
                ? String.join(", ", profile.targetRoles())
                : "Software Engineer";

        String systemPrompt = """
                You are a technical career mentor designing portfolio projects per career-ops modes/project.md.
                Return strictly valid JSON (no markdown fences).
                Score each project on the 6-dimension rubric (1-5 weighted: 25%% role signal, 20%% uniqueness, 20%% 2-min live demo, 15%% measurable metrics, 10%% 1-week MVP speed, 10%% STAR story potential).
                Design 2 realistic, non-trivial projects that bridge the candidate's real stack with their TOP MISSING JD SKILLS.
                OUTPUT SCHEMA:
                {
                  "projects": [
                    {
                      "title": "...",
                      "verdict": "BUILD",
                      "targetSkills": ["..."],
                      "whyItMatters": "...",
                      "projectScoreOutOf5": 4.4,
                      "week1Mvp": "...",
                      "week2InterviewPack": "...",
                      "measurableMetrics": ["..."]
                    }
                  ]
                }
                """;

        String userPrompt = """
                TARGET ROLES: %s
                EXISTING CANDIDATE SKILLS: %s
                TOP RECURRING MISSING JD SKILLS TO BRIDGE: %s
                CANDIDATE SUMMARY: %s
                """.formatted(
                targetRoles,
                String.join(", ", collectMasterCvSkillsDisplay(cv)),
                String.join(", ", topGapSkills),
                nonBlank(cv != null ? cv.summary() : "", "Software engineering candidate")
        );

        AiResult res = aiGateway.generateJson(systemPrompt, userPrompt, 0.35, aiProvider, aiKey, aiModel);
        JsonNode root = EvaluationService.parseJsonLenient(objectMapper, res.text());
        List<ProjectRecommendation> out = new ArrayList<>();
        for (JsonNode n : root.path("projects")) {
            String title = n.path("title").asText("").trim();
            if (title.isEmpty()) continue;
            List<String> skills = new ArrayList<>();
            for (JsonNode s : n.path("targetSkills")) {
                String txt = s.asText("").trim();
                if (!txt.isEmpty()) skills.add(txt);
            }
            List<String> metrics = new ArrayList<>();
            for (JsonNode m : n.path("measurableMetrics")) {
                String txt = m.asText("").trim();
                if (!txt.isEmpty()) metrics.add(txt);
            }
            out.add(new ProjectRecommendation(
                    title,
                    nonBlank(n.path("verdict").asText(""), "BUILD"),
                    skills,
                    n.path("whyItMatters").asText(""),
                    Math.min(5.0, Math.max(1.0, n.path("projectScoreOutOf5").asDouble(4.2))),
                    n.path("week1Mvp").asText(""),
                    n.path("week2InterviewPack").asText(""),
                    metrics
            ));
        }
        return out.isEmpty() ? buildDeterministicProjects(gaps, cv) : out;
    }

    private FunnelStats computeFunnel(List<TrackerEntry> trackerEntries, List<EvaluationResult> evals) {
        List<TrackerEntry> rows = trackerEntries != null ? trackerEntries : List.of();
        int evaluated = Math.max(rows.size(), evals.size());
        int ready = 0;
        int applied = 0;
        int responded = 0;
        int interview = 0;
        int offer = 0;
        int rejectedOrSkipped = 0;

        Map<String, ChannelAcc> channels = new LinkedHashMap<>();
        for (TrackerEntry e : rows) {
            String st = nonBlank(e.status(), "Evaluated");
            if ("Ready".equals(st)) ready++;
            if (APPLIED_PLUS_STATES.contains(st)) applied++;
            if (RESPONSE_STATES.contains(st)) responded++;
            if (INTERVIEW_STATES.contains(st)) interview++;
            if ("Offer".equals(st)) offer++;
            if ("Rejected".equals(st) || "Discarded".equals(st) || "SKIP".equals(st)) rejectedOrSkipped++;

            String platform = nonBlank(e.platform(), "generic").toLowerCase(Locale.ROOT);
            ChannelAcc ca = channels.computeIfAbsent(platform, p -> new ChannelAcc(p));
            ca.total++;
            if (APPLIED_PLUS_STATES.contains(st)) ca.applied++;
            if (INTERVIEW_STATES.contains(st)) ca.interviews++;
            if (e.score() != null && e.score() > 0) {
                ca.scoreSum += e.score();
                ca.scoredCount++;
            }
        }

        double responseRate = applied == 0 ? 0.0 : Math.round((responded * 1000.0) / applied) / 10.0;
        List<ChannelStat> byPlatform = channels.values().stream()
                .map(c -> new ChannelStat(
                        c.platform,
                        c.total,
                        c.applied,
                        c.interviews,
                        c.scoredCount == 0 ? 0.0 : Math.round((c.scoreSum / c.scoredCount) * 10.0) / 10.0
                ))
                .sorted(Comparator.comparingInt(ChannelStat::total).reversed())
                .toList();

        return new FunnelStats(evaluated, ready, applied, interview, offer, rejectedOrSkipped, responseRate, byPlatform);
    }

    public List<ProjectRecommendation> buildDeterministicProjects(List<RecurringGap> gaps, MasterCV rawCv) {
        MasterCV cv = cvRewriterService.hydrateMasterCv(rawCv);
        if (gaps == null || gaps.isEmpty()) return List.of();
        List<String> topSkills = gaps.stream().limit(4).map(RecurringGap::skill).toList();
        Set<String> lower = new HashSet<>();
        for (String s : topSkills) lower.add(s.toLowerCase(Locale.ROOT));

        List<ProjectRecommendation> out = new ArrayList<>();
        String baseStack = summarizeBaseStack(cv);

        if (lower.contains("docker") || lower.contains("kubernetes") || lower.contains("ci/cd") || lower.contains("jenkins") || lower.contains("aws") || lower.contains("azure")) {
            List<String> target = topSkills.stream()
                    .filter(s -> Set.of("docker", "kubernetes", "ci/cd", "jenkins", "aws", "azure", "terraform").contains(s.toLowerCase(Locale.ROOT)))
                    .toList();
            if (target.isEmpty()) target = topSkills;
            out.add(new ProjectRecommendation(
                    "Production CI/CD & Containerized Service Lab",
                    "BUILD",
                    target,
                    "Closes the #1 deployment/DevOps blocker (" + String.join(", ", target) + ") on top of your " + baseStack + " codebase.",
                    4.4,
                    "Containerize a real " + baseStack + " API with multi-stage Dockerfile, compose Postgres/Redis, and run automated tests + build pipeline on every push.",
                    "Deploy live health/metrics dashboard (p95 latency + container build time), write a 1-page architecture + rollback postmortem for interviews.",
                    List.of("Docker image size reduction (%)", "CI build-to-deploy time (seconds)", "Automated test pass rate & p95 endpoint latency")
            ));
        }

        if (lower.contains("kafka") || lower.contains("redis") || lower.contains("microservices") || lower.contains("system design") || out.isEmpty()) {
            List<String> focus = topSkills.stream().limit(3).toList();
            out.add(new ProjectRecommendation(
                    "Event-Driven & Observable " + focus.get(0) + " Benchmark App",
                    "BUILD",
                    focus,
                    "Directly bridges your verified " + baseStack + " skills with recurring missing JD keywords (" + String.join(", ", focus) + ").",
                    4.2,
                    "Build a focused end-to-end service integrating " + String.join(" + ", focus) + " with deterministic seed data and repeatable load benchmark.",
                    "Record a 2-minute architecture walkthrough + publish benchmark charts & trade-off STAR+R story for technical screens.",
                    List.of("Throughput (req/sec)", "Cache hit / queue lag metric", "Zero failed requests under 100 concurrent calls")
            ));
        }
        return out;
    }

    private static String classifyTier(int occurrences, double sharePercent, int totalEvals) {
        if (occurrences >= 3 || (totalEvals >= 2 && sharePercent >= 50.0)) return "High Priority";
        if (occurrences >= 2 || (totalEvals >= 2 && sharePercent >= 25.0)) return "Medium Priority";
        return "Watchlist";
    }

    private static Set<String> collectMasterCvSkillsLower(MasterCV cv) {
        Set<String> out = new HashSet<>();
        for (String s : collectMasterCvSkillsDisplay(cv)) {
            out.add(s.toLowerCase(Locale.ROOT));
        }
        return out;
    }

    private static List<String> collectMasterCvSkillsDisplay(MasterCV cv) {
        if (cv == null) return List.of();
        Set<String> out = new LinkedHashSet<>();
        if (cv.skills() != null) {
            for (SkillGroup sg : cv.skills()) {
                if (sg.items() != null) {
                    for (String item : sg.items()) {
                        if (hasText(item)) out.add(item.trim());
                    }
                }
            }
        }
        return new ArrayList<>(out);
    }

    private static String summarizeBaseStack(MasterCV cv) {
        List<String> skills = collectMasterCvSkillsDisplay(cv);
        if (skills.isEmpty()) return "existing backend";
        return String.join("/", skills.stream().limit(3).toList());
    }

    private static class GapAccumulator {
        final String skill;
        int occurrences = 0;
        int lowFitOccurrences = 0;
        double impactWeight = 0.0;
        final Set<String> companies = new LinkedHashSet<>();

        GapAccumulator(String skill) {
            this.skill = skill;
        }
    }

    private static class ChannelAcc {
        final String platform;
        int total = 0;
        int applied = 0;
        int interviews = 0;
        double scoreSum = 0.0;
        int scoredCount = 0;

        ChannelAcc(String platform) {
            this.platform = platform;
        }
    }

    private static boolean hasText(String s) {
        return s != null && !s.isBlank();
    }

    private static String nonBlank(String s, String fallback) {
        return hasText(s) ? s.trim() : fallback;
    }
}
