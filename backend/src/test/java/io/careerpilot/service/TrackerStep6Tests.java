package io.careerpilot.service;

import io.careerpilot.model.Models.*;
import org.junit.jupiter.api.Test;

import java.time.LocalDate;
import java.util.List;

import static org.junit.jupiter.api.Assertions.*;

class TrackerStep6Tests {

    private final TrackerService trackerService = new TrackerService();

    @Test
    void duplicateDetectionMatchesNormalizedUrlAndCompanyPlusRole() {
        List<TrackerEntry> existing = List.of(
                new TrackerEntry("t1", "e1", "2026-12-01", "Trois", "", "Java Engineer",
                        "https://linkedin.com/jobs/view/123/?trackingId=abc", "linkedin",
                        8.2, "Applied", true, "", "2026-12-01", "2026-12-01T00:00:00Z"),
                new TrackerEntry("t2", "e2", "2026-12-02", "Acme", "Hays", "Backend Engineer",
                        "https://acme.com/jobs/99", "generic",
                        7.5, "Evaluated", false, "", "", "2026-12-02T00:00:00Z")
        );

        TrackerEntry sameUrl = new TrackerEntry("t3", null, "2026-12-14", "Other", "", "Other Role",
                "https://linkedin.com/jobs/view/123", "linkedin", null, "Evaluated", false, "", "", "");
        assertEquals(1, trackerService.checkDuplicate(sameUrl, existing).size());

        TrackerEntry sameCompanyRole = new TrackerEntry("t4", null, "2026-12-14", "Acme", "", "Backend Engineer",
                "https://boards.greenhouse.io/acme/1", "greenhouse", null, "Evaluated", false, "", "", "");
        List<DuplicateMatch> matches = trackerService.checkDuplicate(sameCompanyRole, existing);
        assertEquals(1, matches.size());
        assertEquals("Same company + role", matches.get(0).matchReason());
    }

    @Test
    void summaryFollowUpsAndCloseStaleMirrorCareerOpsCadence() {
        LocalDate today = LocalDate.of(2026, 12, 14);
        List<TrackerEntry> entries = List.of(
                new TrackerEntry("t1", "e1", "2026-12-01", "Trois", "", "Java Engineer", "", "linkedin",
                        8.4, "Applied", true, "Applied online", "2026-12-01", ""),
                new TrackerEntry("t2", "e2", "2026-09-01", "OldCorp", "", "Backend Dev", "", "linkedin",
                        7.0, "Applied", false, "Initial note", "2026-09-01", ""),
                new TrackerEntry("t3", "e3", "2026-12-13", "ReadyCo", "", "Full Stack", "", "generic",
                        8.0, "Ready", true, "", "", "")
        );

        TrackerSummary summary = trackerService.summarize(entries, today);
        assertEquals(3, summary.total());
        assertEquals(2, summary.pdfReadyCount());
        assertEquals(1, summary.readyToApplyCount());
        assertEquals(1, summary.staleAppliedCount());
        assertEquals(2, summary.followUps().size());

        TrackerService.CloseStaleResult closed = trackerService.closeStale(entries, 60, today);
        assertEquals(1, closed.affectedCount());
        TrackerEntry closedRow = closed.entries().stream().filter(r -> "t2".equals(r.id())).findFirst().orElseThrow();
        assertEquals("Discarded", closedRow.status());
        assertTrue(closedRow.notes().contains("auto-closed 2026-12-14"));
    }

    @Test
    void exportsProtectAgainstCsvFormulaInjectionAndFormatMarkdownTable() {
        List<TrackerEntry> entries = List.of(
                new TrackerEntry("t1", "e1", "2026-12-14", "=CMD()", "Hays", "Java Dev",
                        "https://example.com/1", "generic", 8.5, "Applied", true, "+10% bump", "2026-12-14", "")
        );

        String csv = trackerService.exportCsv(entries);
        assertTrue(csv.contains("\"'=CMD()\""));
        assertTrue(csv.contains("\"'+10% bump\""));

        String md = trackerService.exportMarkdown(entries);
        assertTrue(md.contains("| # | Date | Company | Via | Role | Score | Status | PDF | Notes |"));
        assertTrue(md.contains("[Java Dev](https://example.com/1)"));
        assertTrue(md.contains("| Ready |"));
    }

    @Test
    void csvExportIncludesEvaluationLocationsSkillsTailoredAndOutreachDetails() {
        TrackerEntry entry = new TrackerEntry(
                "trk-1", "eval-1", "2026-12-29", "JMR Consulting", "", "Java Backend Developer",
                "https://www.linkedin.com/jobs/view/4504799027/", "linkedin",
                4.6, "Ready", true, "Strong backend match", "2026-12-29", "2026-12-29T10:00:00Z"
        );
        ExtractedJD jd = new ExtractedJD(
                "https://www.linkedin.com/jobs/view/4504799027/", "linkedin",
                "Java Backend Developer", "JMR Consulting", "Bengaluru, Karnataka, India",
                "raw", "sanitized", false, java.util.List.of(), "2026-12-29T09:55:00Z"
        );
        EvaluationResult eval = new EvaluationResult(
                "eval-1", jd, 4.6, "strong_apply",
                new Dimensions(4.8, 4.7, 4.2, 4.5, 0.0),
                java.util.List.of(new WeightedRequirement("Java / Spring Boot", "critical", "explicit_in_jd", "matched", "5y")),
                java.util.List.of("Kafka"),
                java.util.List.of(),
                "Great Java Spring Boot alignment.",
                "2026-12-29T09:56:00Z",
                "deterministic"
        );
        TailoredCV tailoredCv = new TailoredCV(
                "eval-1", "JMR Consulting", "Java Backend Developer", "Vishnu", "headline", "summary",
                java.util.List.of(), java.util.List.of(), java.util.List.of(), java.util.List.of(), java.util.List.of(), "en"
        );

        String csv = trackerService.exportCsv(
                java.util.List.of(entry),
                java.util.List.of(eval),
                java.util.Map.of("eval-1", tailoredCv),
                java.util.Map.of()
        );
        assertTrue(csv.contains("Location,Platform,Score,Decision,Status,PDF,TailoredCV,OutreachReady,CVMatch"));
        assertTrue(csv.contains("Bengaluru, Karnataka, India"));
        assertTrue(csv.contains("strong_apply"));
        assertTrue(csv.contains("Java / Spring Boot"));
        assertTrue(csv.contains("Kafka"));
        assertTrue(csv.contains("Great Java Spring Boot alignment."));
        assertTrue(csv.contains("deterministic"));
    }
}
