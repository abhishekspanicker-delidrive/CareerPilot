package io.careerpilot.service;

import com.fasterxml.jackson.databind.ObjectMapper;
import io.careerpilot.model.Models.*;
import org.junit.jupiter.api.Test;

import java.util.List;

import static org.junit.jupiter.api.Assertions.*;

class CvStep4Tests {

    private final CvFactGuard factGuard = new CvFactGuard();
    private final CvExportService exportService = new CvExportService();
    private final PdfRenderService pdfRenderService = new PdfRenderService();
    private final SkillExtractor skillExtractor = new SkillExtractor();
    private final CvParser cvParser = new CvParser(skillExtractor);
    private final JdSkillGapService jdSkillGapService = new JdSkillGapService(skillExtractor);
    private final CvRewriterService rewriterService = new CvRewriterService(
            null, factGuard, skillExtractor, cvParser, jdSkillGapService, new ObjectMapper()
    );

    private MasterCV sampleMaster() {
        return new MasterCV(
                "Aarav Menon",
                "aarav@example.com",
                "+91 9876543210",
                "Bengaluru, India",
                new Links("linkedin.com/in/aarav", "https://github.com/aarav", ""),
                "Backend engineer with 4 years building Java and Spring Boot APIs.",
                List.of(new WorkExperience(
                        "exp-1",
                        "FinStack",
                        "Software Engineer",
                        "Bengaluru",
                        "2022 - Present",
                        List.of(
                                "Maintained legacy PHP cron scripts",
                                "Built Java 21 Spring Boot billing API reducing p95 latency by 35% with PostgreSQL"
                        )
                )),
                List.of(new ProjectEntry(
                        "proj-1",
                        "PayPulse",
                        "Open-source webhook verifier",
                        List.of("Java", "PostgreSQL"),
                        "https://github.com/aarav/paypulse",
                        List.of("Handled 10k events/min")
                )),
                List.of(new EducationEntry("edu-1", "NIT Calicut", "B.Tech CS", "Kerala", "2018 - 2022", "")),
                List.of(new SkillGroup("Backend", List.of("PHP", "Java", "Spring Boot", "PostgreSQL"))),
                List.of(),
                "Aarav Menon 35% 10k Java Spring Boot PostgreSQL PHP 4 years",
                "2026-12-08T00:00:00Z"
        );
    }

    @Test
    void latexEscapeHandlesSpecialCharsBoldAndUrls() {
        String out = LatexEscape.escape("Reduced **p95_latency** by 35% & saved $100k #1");
        assertEquals("Reduced \\textbf{p95\\_latency} by 35\\% \\& saved \\$100k \\#1", out);

        assertEquals("mailto:a@b.com", LatexEscape.sanitizeUrl("a@b.com"));
        assertEquals("https://github.com/aarav", LatexEscape.sanitizeUrl("github.com/aarav"));
        assertEquals("", LatexEscape.sanitizeUrl("javascript:alert(1)"));
    }

    @Test
    void factGuardPassesCleanTailoredCvAndFlagsDriftOrFabricatedMetrics() {
        MasterCV master = sampleMaster();
        UserProfile profile = new UserProfile(
                List.of("Backend Engineer"), null, "", 30, "hybrid",
                List.of(), List.of("thought leader"), List.of("summary")
        );

        TailoredCV clean = new TailoredCV(
                "eval-1", "Acme", "Java Developer",
                master.fullName(), master.email(), master.phone(), master.location(), master.links(),
                master.summary(), master.experience(), master.projects(), master.education(), master.skills(),
                "2026-12-08T00:00:00Z"
        );
        FactCheckReport cleanReport = factGuard.verify(clean, master, profile);
        assertTrue(cleanReport.passed());
        assertTrue(cleanReport.warnings().isEmpty());

        TailoredCV drifted = new TailoredCV(
                "eval-1", "Acme", "Java Developer",
                master.fullName(), master.email(), master.phone(), master.location(), master.links(),
                "Thought leader with modified summary",
                List.of(new WorkExperience(
                        "exp-1",
                        "FinStack",
                        "Principal Architect", // title drift!
                        "Bengaluru",
                        "2022 - Present",
                        List.of("Improved throughput by 99% using Kubernetes") // ungrounded 99%
                )),
                master.projects(), master.education(),
                List.of(new SkillGroup("Backend", List.of("Rust"))), // Rust not in MasterCV
                "2026-12-08T00:00:00Z"
        );
        FactCheckReport dirtyReport = factGuard.verify(drifted, master, profile);
        assertFalse(dirtyReport.passed());
        assertTrue(dirtyReport.warnings().stream().anyMatch(w -> "error".equals(w.severity()) && w.message().contains("title drift")));
        assertTrue(dirtyReport.warnings().stream().anyMatch(w -> w.message().contains("99%")));
        assertTrue(dirtyReport.warnings().stream().anyMatch(w -> w.message().contains("Rust")));
        assertTrue(dirtyReport.warnings().stream().anyMatch(w -> w.message().contains("thought leader")));
        assertTrue(dirtyReport.warnings().stream().anyMatch(w -> w.message().contains("locked sections")));
    }

    @Test
    void deterministicTailorPrioritizesJdMatchedBulletsAndRendersExports() {
        MasterCV master = sampleMaster();
        EvaluationResult eval = new EvaluationResult(
                "eval-1",
                new ExtractedJD("https://example.com", "generic", "Senior Java Engineer", "Trois Infotech",
                        "Remote", "Need Java, Spring Boot, PostgreSQL", "Need Java, Spring Boot, PostgreSQL",
                        false, List.of(), "2026-12-08T00:00:00Z"),
                8.5, "Apply Now",
                new Dimensions(8.5, 9.0, 8.0, 8.0, 0.0),
                List.of(new WeightedRequirement("Java & Spring Boot", "high", "explicit_in_jd", "met", "Built Java 21 Spring Boot billing API")),
                List.of(), List.of(), "Strong fit.", "2026-12-08T00:00:00Z", "java-deterministic (no AI)"
        );

        CvRewriterService.TailorOutput out = rewriterService.tailorCv(master, eval, null, false, null, null, null);
        assertTrue(out.factCheck().passed());
        // The Java/Spring Boot/PostgreSQL bullet must be prioritized ahead of the PHP cron bullet.
        assertTrue(out.tailoredCv().experience().get(0).bullets().get(0).contains("Java 21 Spring Boot"));

        String html = exportService.renderHtml(out.tailoredCv());
        assertTrue(html.contains("Aarav Menon"));
        assertTrue(html.contains("window.print()"));
        assertTrue(html.contains("font-variant-ligatures: none"));

        String tex = exportService.renderLatex(out.tailoredCv());
        assertTrue(tex.contains("\\documentclass[letterpaper,11pt]{article}"));
        assertTrue(tex.contains("35\\%"));
        assertTrue(tex.contains("\\end{document}"));
    }

    @Test
    void sparseMasterCvWithEmptyListsHydratesExperienceProjectsAndEducationFromRawText() {
        String raw = """
                M Vishnu Narayan
                +91-9846068375 | vishnunarayan453@gmail.com

                SUMMARY
                B.Sc. Computer Science graduate building Java and React applications.

                EXPERIENCE
                Software Developer Intern | TechNova (2024 - 2025)
                - Built REST APIs with Java and Spring Boot backed by PostgreSQL.
                - Created React dashboard components with Tailwind CSS.

                PROJECTS
                CareerPilot | Java, Spring Boot, React
                - Built ATS resume evaluator and exporter.

                EDUCATION
                B.Sc. Computer Science | University of Calicut (2021 - 2024)
                """;
        MasterCV sparse = new MasterCV(
                "M Vishnu Narayan", "vishnunarayan453@gmail.com", "+91-9846068375", null,
                new Links(null, null, null),
                "B.Sc. Computer Science graduate building Java and React applications.",
                List.of(), List.of(), List.of(),
                List.of(new SkillGroup("Detected Skills", List.of("Java", "Spring Boot", "React"))),
                List.of(),
                raw,
                "2026-12-14T00:00:00Z"
        );
        EvaluationResult eval = new EvaluationResult(
                "eval-2",
                new ExtractedJD("https://example.com", "linkedin", "Software Developer", "Acme",
                        "Remote", "Java Spring Boot React", "Java Spring Boot React",
                        false, List.of(), "2026-12-14T00:00:00Z"),
                7.5, "Apply Now",
                new Dimensions(7.5, 8.0, 7.0, 7.0, 0.0),
                List.of(), List.of(), List.of(), "Good fit.", "2026-12-14T00:00:00Z", "java-deterministic (no AI)"
        );

        CvRewriterService.TailorOutput out = rewriterService.tailorCv(sparse, eval, null, false, null, null, null);
        assertTrue(out.factCheck().passed());
        assertFalse(out.tailoredCv().experience().isEmpty());
        assertFalse(out.tailoredCv().projects().isEmpty());
        assertFalse(out.tailoredCv().education().isEmpty());
        assertEquals("University of Calicut", out.tailoredCv().education().get(0).institution());
    }

    @Test
    void skillGapThreeBucketsAndCoverageMirrorCareerOpsStep4() {
        MasterCV cv = new MasterCV(
                "Aarav Menon", "aarav@example.com", "+91 9876543210", "Bengaluru",
                new Links("", "", ""),
                "Backend engineer experienced with Docker deployments.",
                List.of(new WorkExperience(
                        "exp-1", "FinStack", "Software Engineer", "Bengaluru", "2022 - Present",
                        List.of("Built Spring Boot microservices and managed PostgreSQL databases in Docker.")
                )),
                List.of(),
                List.of(),
                // Notice: Docker is NOT listed in MasterCV.skills, only in experience/summary prose!
                List.of(new SkillGroup("Backend", List.of("Java", "Spring Boot", "PostgreSQL"))),
                List.of(),
                "",
                "2026-12-14T00:00:00Z"
        );
        ExtractedJD jd = new ExtractedJD(
                "https://example.com", "generic", "Backend Engineer", "Acme", "Remote",
                "Requirements:\n- Java, Spring Boot, Docker, and Kubernetes experience",
                "Requirements:\n- Java, Spring Boot, Docker, and Kubernetes experience",
                false, List.of(), "2026-12-14T00:00:00Z"
        );

        SkillGapReport gap = jdSkillGapService.analyze(jd, null, cv);
        assertNull(gap.lowConfidenceReason());
        assertTrue(gap.existing().contains("Java"));
        assertTrue(gap.existing().contains("Spring Boot"));
        assertTrue(gap.supportedByResume().contains("Docker"));
        assertTrue(gap.gap().contains("Kubernetes"));

        // Quick Tailor (0 AI) promotes supportedByResume ("Docker") into skills and measures coverage.
        EvaluationResult eval = new EvaluationResult(
                "eval-gap", jd, 8.0, "Apply Now",
                new Dimensions(8.0, 8.0, 8.0, 8.0, 0.0),
                List.of(), List.of("Kubernetes"), List.of(), "Strong fit.",
                "2026-12-14T00:00:00Z", "java-deterministic (no AI)"
        );
        CvRewriterService.TailorOutput out = rewriterService.tailorCv(cv, eval, null, false, null, null, null);
        assertTrue(out.factCheck().passed());
        assertEquals(75, out.keywordCoverage().coveragePercent());
        assertTrue(out.keywordCoverage().matched().contains("Docker"));
        assertEquals(List.of("Kubernetes"), out.keywordCoverage().missing());

        // Low-confidence check on JD with no requirement section or skills
        ExtractedJD vagueJd = new ExtractedJD(
                "https://example.com", "linkedin", "Engineer", "Talent500", "Remote",
                "Hiring for one of our clients.", "Hiring for one of our clients.",
                false, List.of(), "2026-12-14T00:00:00Z"
        );
        SkillGapReport lowConf = jdSkillGapService.analyze(vagueJd, null, cv);
        assertEquals("no-requirements-section", lowConf.lowConfidenceReason());
    }

    @Test
    void headlessPdfRendererProducesValidPdfWithPageCountAndFillPercentage() {
        TailoredCV cv = new TailoredCV(
                "eval-pdf", "Trois", "Java Engineer",
                "Aarav Menon", "aarav@example.com", "+91 9876543210", "Bengaluru",
                new Links("linkedin.com/in/aarav", "github.com/aarav", ""),
                "Backend engineer experienced in Java 21, Spring Boot, and PostgreSQL.",
                sampleMaster().experience(),
                sampleMaster().projects(),
                sampleMaster().education(),
                sampleMaster().skills(),
                "2026-12-14T00:00:00Z"
        );
        String xhtml = exportService.renderPdfXhtml(cv, "letter");
        PdfRenderService.PdfRenderResult rendered = pdfRenderService.renderAndMeasure(xhtml, "letter", 1);

        assertTrue(rendered.pdfBytes().length > 1000);
        assertEquals('%', (char) rendered.pdfBytes()[0]);
        assertEquals('P', (char) rendered.pdfBytes()[1]);
        assertEquals('D', (char) rendered.pdfBytes()[2]);
        assertEquals('F', (char) rendered.pdfBytes()[3]);
        assertEquals(1, rendered.pageCount());
        assertFalse(rendered.overflows());
        assertTrue(rendered.pageFillPercent() > 15 && rendered.pageFillPercent() <= 100);
    }
}
