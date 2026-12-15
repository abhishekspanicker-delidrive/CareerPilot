package io.careerpilot.service;

import com.fasterxml.jackson.databind.ObjectMapper;
import io.careerpilot.model.Models.*;
import org.junit.jupiter.api.Test;

import java.util.List;

import static org.junit.jupiter.api.Assertions.*;

class GapsStep7Tests {

    private final SkillExtractor skillExtractor = new SkillExtractor();
    private final CvParser cvParser = new CvParser(skillExtractor);
    private final CvFactGuard factGuard = new CvFactGuard();
    private final JdSkillGapService jdSkillGapService = new JdSkillGapService(skillExtractor);
    private final ObjectMapper objectMapper = new ObjectMapper();
    private final CvRewriterService rewriterService = new CvRewriterService(
            null, factGuard, skillExtractor, cvParser, jdSkillGapService, objectMapper
    );
    private final GapsAnalyticsService service = new GapsAnalyticsService(
            skillExtractor, rewriterService, null, objectMapper
    );

    @Test
    void aggregatesRecurringGapsWeightedByLowFitScoreAndFiltersMasterCvSkills() {
        MasterCV cv = new MasterCV(
                "Priya Nair", "priya@example.com", "", "",
                new Links("", "", ""), "Backend Java developer",
                List.of(), List.of(), List.of(),
                List.of(new SkillGroup("Backend", List.of("Java", "Spring Boot"))),
                List.of(), "", "2026-12-15T00:00:00Z"
        );

        EvaluationResult ev1 = new EvaluationResult(
                "e1",
                new ExtractedJD("https://a.com/1", "linkedin", "Java Dev", "Acme", "", "", "", false, List.of(), ""),
                3.2, "Skip", new Dimensions(3, 4, 5, 5, 0),
                List.of(), List.of("Docker", "Kubernetes", "Java"), List.of(), "", "", ""
        );
        EvaluationResult ev2 = new EvaluationResult(
                "e2",
                new ExtractedJD("https://a.com/2", "naukri", "Backend Dev", "Beta", "", "", "", false, List.of(), ""),
                5.5, "Review", new Dimensions(5, 6, 5, 5, 0),
                List.of(), List.of("Docker", "AWS"), List.of(), "", "", ""
        );

        List<TrackerEntry> tracker = List.of(
                new TrackerEntry("t1", "e1", "2026-12-14", "Acme", "", "Java Dev", "", "linkedin", 3.2, "SKIP", false, "", "", ""),
                new TrackerEntry("t2", "e2", "2026-12-15", "Beta", "", "Backend Dev", "", "naukri", 5.5, "Applied", true, "", "2026-12-15", "")
        );

        GapsAnalyticsReport report = service.analyze(List.of(ev1, ev2), tracker, cv);
        assertEquals(2, report.totalEvaluationsAnalyzed());
        assertEquals(2, report.lowFitEvaluationsCount());
        // "Java" must be filtered out since it is in MasterCV; "Docker" should be top with 2 occurrences.
        assertFalse(report.recurringGaps().stream().anyMatch(g -> "Java".equalsIgnoreCase(g.skill())));
        RecurringGap top = report.recurringGaps().get(0);
        assertEquals("Docker", top.skill());
        assertEquals(2, top.occurrences());
        assertEquals("High Priority", top.tier());
        assertEquals(100.0, top.sharePercent());
        assertFalse(report.recommendedProjects().isEmpty());
        assertEquals(2, report.funnel().evaluatedCount());
        assertEquals(1, report.funnel().appliedCount());
    }
}
