package io.careerpilot.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import io.careerpilot.model.Models.*;
import io.careerpilot.service.AiGatewayService.AiResult;
import org.springframework.stereotype.Service;

import java.time.Instant;
import java.util.*;

/**
 * Generates an ATS-tailored CV anchored strictly to MasterCV facts.
 * - Deterministic mode (useAi=false): reorders experience/project bullets and skill items
 *   to surface JD-matching evidence first without altering text.
 * - AI mode (useAi=true): tailors summary + bullet phrasing with strict non-fabrication
 *   rules, then restores immutable master CV fields (identity, titles, dates, education)
 *   before running CvFactGuard.
 */
@Service
public class CvRewriterService {

    public record TailorOutput(
            TailoredCV tailoredCv,
            FactCheckReport factCheck,
            SkillGapReport skillGap,
            KeywordCoverage keywordCoverage
    ) {}

    private final AiGatewayService aiGateway;
    private final CvFactGuard factGuard;
    private final SkillExtractor skillExtractor;
    private final CvParser cvParser;
    private final JdSkillGapService jdSkillGapService;
    private final ObjectMapper objectMapper;

    public CvRewriterService(
            AiGatewayService aiGateway,
            CvFactGuard factGuard,
            SkillExtractor skillExtractor,
            CvParser cvParser,
            JdSkillGapService jdSkillGapService,
            ObjectMapper objectMapper
    ) {
        this.aiGateway = aiGateway;
        this.factGuard = factGuard;
        this.skillExtractor = skillExtractor;
        this.cvParser = cvParser;
        this.jdSkillGapService = jdSkillGapService;
        this.objectMapper = objectMapper;
    }

    public TailorOutput tailorCv(
            MasterCV cv,
            EvaluationResult evaluation,
            UserProfile profile,
            boolean useAi,
            String aiProvider,
            String aiKey,
            String aiModel
    ) {
        if (cv == null || evaluation == null || evaluation.jd() == null) {
            throw new IllegalStateException("Both MasterCV and an evaluated JD are required to tailor a CV.");
        }

        MasterCV hydratedCv = hydrateMasterCv(cv);
        SkillGapReport skillGap = jdSkillGapService.analyze(evaluation.jd(), evaluation, hydratedCv);
        List<String> targetKeywords = collectTargetKeywords(evaluation, skillGap);
        TailoredCV tailored = useAi
                ? tailorWithAi(hydratedCv, evaluation, profile, skillGap, targetKeywords, aiProvider, aiKey, aiModel)
                : tailorDeterministically(hydratedCv, evaluation, skillGap, targetKeywords);

        FactCheckReport report = factGuard.verify(tailored, hydratedCv, profile);
        KeywordCoverage coverage = jdSkillGapService.measureTailoredCoverage(skillGap, tailored);
        return new TailorOutput(tailored, report, skillGap, coverage);
    }

    public MasterCV hydrateMasterCv(MasterCV cv) {
        if (cv == null || cv.rawText() == null || cv.rawText().isBlank()) {
            return cv;
        }
        boolean missingExp = cv.experience() == null || cv.experience().isEmpty();
        boolean missingProj = cv.projects() == null || cv.projects().isEmpty();
        boolean missingEdu = cv.education() == null || cv.education().isEmpty();
        if (!missingExp && !missingProj && !missingEdu) {
            return cv;
        }
        MasterCV parsed = cvParser.parseDeterministically(cv.rawText());
        return new MasterCV(
                nonBlank(cv.fullName(), parsed.fullName()),
                nonBlank(cv.email(), parsed.email()),
                cv.phone() != null && !cv.phone().isBlank() ? cv.phone() : parsed.phone(),
                cv.location() != null && !cv.location().isBlank() ? cv.location() : parsed.location(),
                cv.links() != null ? cv.links() : parsed.links(),
                cv.summary() != null && !cv.summary().isBlank() ? cv.summary() : parsed.summary(),
                missingExp ? parsed.experience() : cv.experience(),
                missingProj ? parsed.projects() : cv.projects(),
                missingEdu ? parsed.education() : cv.education(),
                (cv.skills() == null || cv.skills().isEmpty()) ? parsed.skills() : cv.skills(),
                (cv.certifications() == null || cv.certifications().isEmpty()) ? parsed.certifications() : cv.certifications(),
                cv.rawText(),
                cv.updatedAt()
        );
    }

    private TailoredCV tailorDeterministically(
            MasterCV cv,
            EvaluationResult evaluation,
            SkillGapReport skillGap,
            List<String> keywords
    ) {
        List<WorkExperience> reorderedExp = new ArrayList<>();
        if (cv.experience() != null) {
            for (WorkExperience exp : cv.experience()) {
                List<String> bullets = sortByKeywordRelevance(exp.bullets(), keywords);
                reorderedExp.add(new WorkExperience(exp.id(), exp.company(), exp.role(), exp.location(), exp.dates(), bullets));
            }
        }

        List<ProjectEntry> reorderedProjects = new ArrayList<>();
        if (cv.projects() != null) {
            for (ProjectEntry proj : cv.projects()) {
                List<String> bullets = sortByKeywordRelevance(proj.bullets(), keywords);
                reorderedProjects.add(new ProjectEntry(proj.id(), proj.name(), proj.description(), proj.tech(), proj.url(), bullets));
            }
            reorderedProjects.sort((a, b) -> Integer.compare(projectScore(b, keywords), projectScore(a, keywords)));
        }

        List<SkillGroup> reorderedSkills = new ArrayList<>();
        Set<String> seenSkillLower = new HashSet<>();
        if (cv.skills() != null) {
            for (SkillGroup sg : cv.skills()) {
                List<String> items = sortByKeywordRelevance(sg.items(), keywords);
                for (String it : items) seenSkillLower.add(it.toLowerCase(Locale.ROOT));
                reorderedSkills.add(new SkillGroup(sg.category(), items));
            }
        }
        // Promote career-ops `supportedByResume` skills (proven in experience/project prose) into Technical Skills.
        if (skillGap != null && skillGap.supportedByResume() != null && !skillGap.supportedByResume().isEmpty()) {
            List<String> promoted = skillGap.supportedByResume().stream()
                    .filter(s -> !seenSkillLower.contains(s.toLowerCase(Locale.ROOT)))
                    .toList();
            if (!promoted.isEmpty()) {
                reorderedSkills.add(0, new SkillGroup("Core Competencies (From Experience)", promoted));
            }
        }

        return new TailoredCV(
                evaluation.id(),
                nonBlank(evaluation.jd().company(), "Target Company"),
                nonBlank(evaluation.jd().title(), "Target Role"),
                cv.fullName(),
                cv.email(),
                cv.phone(),
                cv.location(),
                cv.links() != null ? cv.links() : new Links("", "", ""),
                cv.summary() != null ? cv.summary() : "",
                reorderedExp,
                reorderedProjects,
                cv.education() != null ? cv.education() : List.of(),
                reorderedSkills,
                Instant.now().toString()
        );
    }

    private TailoredCV tailorWithAi(
            MasterCV cv,
            EvaluationResult evaluation,
            UserProfile profile,
            SkillGapReport skillGap,
            List<String> keywords,
            String aiProvider,
            String aiKey,
            String aiModel
    ) {
        String systemPrompt = """
                You are an expert ATS CV rewriter following the career-ops pipeline. Return strictly valid JSON (no markdown fences).
                MANDATORY NON-FABRICATION & TAILORING RULES:
                1. NEVER invent companies, job titles, dates, degrees, certifications, skills, or numbers/metrics.
                2. Every metric/number you write MUST come verbatim from the candidate's Master CV.
                3. Preserve all job titles, company names, dates, and chronological order verbatim.
                4. Apply the 6-second clarity rule: make the target role alignment and top JD matches obvious in Summary and the top 1-2 bullets of each experience/project.
                5. Highlight `supportedByResume` skills (already proven in Master CV prose) in Summary / Skills, and NEVER add or imply any skill listed under CONFIRMED SKILL GAPS.
                6. Use natural **bold** around high-signal skills/metrics inside bullets where helpful.
                7. Output JSON matching exact keys:
                  {
                    "summary": "2-3 sentence tailored summary",
                    "experience": [{ "id": "...", "company": "...", "role": "...", "bullets": ["..."] }],
                    "projects": [{ "id": "...", "name": "...", "bullets": ["..."] }],
                    "skills": [{ "category": "...", "items": ["..."] }]
                  }
                """;

        String locked = (profile != null && profile.lockedSections() != null && !profile.lockedSections().isEmpty())
                ? String.join(", ", profile.lockedSections())
                : "none";
        String banned = (profile != null && profile.bannedAiPhrases() != null && !profile.bannedAiPhrases().isEmpty())
                ? String.join(", ", profile.bannedAiPhrases())
                : "synergize, thought leader, rockstar, ninja, results-driven";

        String reqsSummary = formatWeightedRequirements(evaluation);
        String jdExcerpt = formatJdExcerpt(evaluation.jd());
        String existingList = skillGap != null && skillGap.existing() != null ? String.join(", ", skillGap.existing()) : "none";
        String supportedList = skillGap != null && skillGap.supportedByResume() != null ? String.join(", ", skillGap.supportedByResume()) : "none";
        String gapList = skillGap != null && skillGap.gap() != null ? String.join(", ", skillGap.gap()) : "none";

        String userPrompt;
        try {
            userPrompt = """
                    TARGET ROLE: %s at %s
                    EVALUATION SUMMARY: %s

                    STEP 4 SKILL-GAP CLASSIFICATION:
                    - EXISTING SKILLS (already in Skills — safe to lead with): %s
                    - PROVEN IN RESUME PROSE (supportedByResume — promote to Skills/Summary): %s
                    - CONFIRMED SKILL GAPS (MISSING FROM CV — STRICTLY FORBIDDEN TO CLAIM): %s

                    WEIGHTED JD REQUIREMENTS:
                    %s

                    SANITIZED JD EXCERPT:
                    %s

                    TOP KEYWORDS TO EMPHASIZE (ONLY WHERE SUPPORTED BY MASTER CV): %s
                    LOCKED SECTIONS (COPY VERBATIM IF LOCKED): %s
                    BANNED AI PHRASES (DO NOT USE): %s

                    MASTER CV JSON:
                    %s
                    """.formatted(
                    nonBlank(evaluation.jd().title(), "Role"),
                    nonBlank(evaluation.jd().company(), "Company"),
                    nonBlank(evaluation.summary(), "Tailor for role fit."),
                    existingList,
                    supportedList,
                    gapList,
                    reqsSummary,
                    jdExcerpt,
                    String.join(", ", keywords),
                    locked,
                    banned,
                    objectMapper.writeValueAsString(cv)
            );
        } catch (Exception ex) {
            throw new IllegalStateException("Failed to serialize MasterCV for tailoring", ex);
        }

        AiResult result = aiGateway.generateJson(systemPrompt, userPrompt, 0.2, aiProvider, aiKey, aiModel);
        JsonNode root = EvaluationService.parseJsonLenient(objectMapper, result.text());

        String summary = root.path("summary").asText(cv.summary() != null ? cv.summary() : "");
        if (isSectionLocked(profile, "summary") && cv.summary() != null && !cv.summary().isBlank()) {
            summary = cv.summary();
        }

        List<WorkExperience> anchoredExp = anchorExperience(cv.experience(), root.path("experience"));
        List<ProjectEntry> anchoredProjects = anchorProjects(cv.projects(), root.path("projects"));
        anchoredProjects.sort((a, b) -> Integer.compare(projectScore(b, keywords), projectScore(a, keywords)));
        List<SkillGroup> skills = parseSkills(cv.skills(), root.path("skills"));

        return new TailoredCV(
                evaluation.id(),
                nonBlank(evaluation.jd().company(), "Target Company"),
                nonBlank(evaluation.jd().title(), "Target Role"),
                cv.fullName(),
                cv.email(),
                cv.phone(),
                cv.location(),
                cv.links() != null ? cv.links() : new Links("", "", ""),
                summary,
                anchoredExp,
                anchoredProjects,
                cv.education() != null ? cv.education() : List.of(),
                skills,
                Instant.now().toString()
        );
    }

    private List<WorkExperience> anchorExperience(List<WorkExperience> masterList, JsonNode aiArray) {
        if (masterList == null || masterList.isEmpty()) return List.of();
        List<WorkExperience> out = new ArrayList<>();
        for (int i = 0; i < masterList.size(); i++) {
            WorkExperience m = masterList.get(i);
            JsonNode match = findMatchingNode(aiArray, m.id(), m.company(), i);
            List<String> bullets = extractStringArray(match != null ? match.path("bullets") : null);
            if (bullets.isEmpty() && m.bullets() != null) {
                bullets = m.bullets();
            }
            // Anchor immutable company, role, location, and dates from MasterCV.
            out.add(new WorkExperience(m.id(), m.company(), m.role(), m.location(), m.dates(), bullets));
        }
        return out;
    }

    private List<ProjectEntry> anchorProjects(List<ProjectEntry> masterList, JsonNode aiArray) {
        if (masterList == null || masterList.isEmpty()) return List.of();
        List<ProjectEntry> out = new ArrayList<>();
        for (int i = 0; i < masterList.size(); i++) {
            ProjectEntry m = masterList.get(i);
            JsonNode match = findMatchingNode(aiArray, m.id(), m.name(), i);
            List<String> bullets = extractStringArray(match != null ? match.path("bullets") : null);
            if (bullets.isEmpty() && m.bullets() != null) {
                bullets = m.bullets();
            }
            out.add(new ProjectEntry(m.id(), m.name(), m.description(), m.tech(), m.url(), bullets));
        }
        return out;
    }

    private List<SkillGroup> parseSkills(List<SkillGroup> masterSkills, JsonNode aiArray) {
        if (aiArray == null || !aiArray.isArray() || aiArray.isEmpty()) {
            return masterSkills != null ? masterSkills : List.of();
        }
        List<SkillGroup> parsed = new ArrayList<>();
        for (JsonNode n : aiArray) {
            String cat = n.path("category").asText("Skills");
            List<String> items = extractStringArray(n.path("items"));
            if (!items.isEmpty()) {
                parsed.add(new SkillGroup(cat, items));
            }
        }
        return parsed.isEmpty() ? (masterSkills != null ? masterSkills : List.of()) : parsed;
    }

    private static JsonNode findMatchingNode(JsonNode array, String id, String label, int index) {
        if (array == null || !array.isArray()) return null;
        for (JsonNode n : array) {
            if (id != null && !id.isBlank() && id.equals(n.path("id").asText(""))) return n;
            if (label != null && !label.isBlank() && label.equalsIgnoreCase(n.path("company").asText(""))) return n;
            if (label != null && !label.isBlank() && label.equalsIgnoreCase(n.path("name").asText(""))) return n;
        }
        return index < array.size() ? array.get(index) : null;
    }

    private static List<String> extractStringArray(JsonNode node) {
        if (node == null || !node.isArray()) return List.of();
        List<String> out = new ArrayList<>();
        for (JsonNode n : node) {
            String s = n.asText("").trim();
            if (!s.isEmpty()) out.add(s);
        }
        return out;
    }

    private List<String> collectTargetKeywords(EvaluationResult evaluation, SkillGapReport skillGap) {
        Set<String> keywords = new LinkedHashSet<>();
        if (skillGap != null && skillGap.jdSkills() != null) {
            keywords.addAll(skillGap.jdSkills());
        }
        if (evaluation.jd() != null && evaluation.jd().sanitizedText() != null) {
            keywords.addAll(skillExtractor.extractSkills(evaluation.jd().sanitizedText()));
        }
        if (evaluation.weightedRequirements() != null) {
            for (WeightedRequirement req : evaluation.weightedRequirements()) {
                if (req.requirement() != null && !req.requirement().isBlank()) {
                    keywords.addAll(skillExtractor.extractSkills(req.requirement()));
                }
            }
        }
        return new ArrayList<>(keywords);
    }

    private static int projectScore(ProjectEntry p, List<String> keywords) {
        if (p == null) return 0;
        StringBuilder sb = new StringBuilder();
        if (p.name() != null) sb.append(p.name()).append(' ');
        if (p.description() != null) sb.append(p.description()).append(' ');
        if (p.tech() != null) sb.append(String.join(" ", p.tech())).append(' ');
        if (p.bullets() != null) sb.append(String.join(" ", p.bullets()));
        return keywordHits(sb.toString(), keywords);
    }

    private static String formatWeightedRequirements(EvaluationResult evaluation) {
        if (evaluation.weightedRequirements() == null || evaluation.weightedRequirements().isEmpty()) {
            return "(No weighted requirements listed; rely on sanitized JD excerpt.)";
        }
        StringBuilder sb = new StringBuilder();
        for (WeightedRequirement req : evaluation.weightedRequirements()) {
            sb.append("- [").append(req.weight()).append(" | ").append(req.status()).append("] ")
                    .append(req.requirement());
            if (req.evidence() != null && !req.evidence().isBlank()) {
                sb.append(" (CV evidence: ").append(req.evidence()).append(')');
            }
            sb.append('\n');
        }
        return sb.toString().trim();
    }

    private static String formatJdExcerpt(ExtractedJD jd) {
        if (jd == null) return "";
        String text = (jd.sanitizedText() != null && !jd.sanitizedText().isBlank())
                ? jd.sanitizedText()
                : (jd.rawText() != null ? jd.rawText() : "");
        return text.length() > 4500 ? text.substring(0, 4500) + "\n...[truncated]" : text;
    }

    private static List<String> sortByKeywordRelevance(List<String> items, List<String> keywords) {
        if (items == null || items.isEmpty() || keywords == null || keywords.isEmpty()) {
            return items != null ? new ArrayList<>(items) : List.of();
        }
        List<String> sorted = new ArrayList<>(items);
        sorted.sort((a, b) -> Integer.compare(keywordHits(b, keywords), keywordHits(a, keywords)));
        return sorted;
    }

    private static int keywordHits(String text, List<String> keywords) {
        if (text == null || text.isBlank()) return 0;
        String lower = text.toLowerCase(Locale.ROOT);
        int hits = 0;
        for (String kw : keywords) {
            if (lower.contains(kw.toLowerCase(Locale.ROOT))) {
                hits++;
            }
        }
        return hits;
    }

    private static boolean isSectionLocked(UserProfile profile, String section) {
        if (profile == null || profile.lockedSections() == null) return false;
        return profile.lockedSections().stream().anyMatch(s -> section.equalsIgnoreCase(s != null ? s.trim() : ""));
    }

    private static String nonBlank(String s, String fallback) {
        return (s != null && !s.isBlank()) ? s.trim() : fallback;
    }
}
