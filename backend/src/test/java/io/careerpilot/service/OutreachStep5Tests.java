package io.careerpilot.service;

import com.fasterxml.jackson.databind.ObjectMapper;
import io.careerpilot.model.Models.*;
import org.junit.jupiter.api.Test;

import java.util.List;

import static org.junit.jupiter.api.Assertions.*;

class OutreachStep5Tests {

    private final CvFactGuard factGuard = new CvFactGuard();
    private final SkillExtractor skillExtractor = new SkillExtractor();
    private final CvParser cvParser = new CvParser(skillExtractor);
    private final JdSkillGapService jdSkillGapService = new JdSkillGapService(skillExtractor);
    private final ObjectMapper objectMapper = new ObjectMapper();
    private final CvRewriterService rewriterService = new CvRewriterService(
            null, factGuard, skillExtractor, cvParser, jdSkillGapService, objectMapper
    );
    private final OutreachService outreachService = new OutreachService(
            null, rewriterService, jdSkillGapService, objectMapper
    );
    private final CvExportService exportService = new CvExportService();

    @Test
    void deterministicOutreachRespectsLinkedInTierLimitAndNoPhoneAndGeneratesPrep() {
        MasterCV cv = new MasterCV(
                "M Vishnu Narayan",
                "vishnunarayan453@gmail.com",
                "+91-9846068375",
                "Kerala, India",
                new Links("https://linkedin.com/in/vishnu", "https://github.com/vishnu", ""),
                "B.Sc. CS graduate building Java and Spring Boot applications.",
                List.of(new WorkExperience(
                        "exp-1", "TechNova", "Java Developer Intern", "Kochi", "2024 - 2025",
                        List.of("Built REST APIs with Java, Spring Boot, and PostgreSQL reducing response time by 30%")
                )),
                List.of(new ProjectEntry(
                        "proj-1", "CareerPilot", "ATS evaluation copilot", List.of("Java", "React"), "", List.of()
                )),
                List.of(new EducationEntry("edu-1", "University of Calicut", "B.Sc. CS", "", "2021 - 2024", "")),
                List.of(new SkillGroup("Backend", List.of("Java", "Spring Boot", "PostgreSQL"))),
                List.of(),
                "30% Java Spring Boot PostgreSQL React",
                "2026-12-14T00:00:00Z"
        );
        UserProfile profile = new UserProfile(
                List.of("Java Developer"), null, "Indian Citizen", 15, "hybrid",
                List.of(), List.of("synergize"), List.of()
        );
        ExtractedJD jd = new ExtractedJD(
                "https://linkedin.com/jobs/view/123", "linkedin", "Java Developer", "Acme Systems",
                "Bengaluru", "Requirements:\n- Java, Spring Boot, PostgreSQL, Docker",
                "Requirements:\n- Java, Spring Boot, PostgreSQL, Docker",
                false, List.of(), "2026-12-14T00:00:00Z"
        );
        EvaluationResult eval = new EvaluationResult(
                "eval-step5", jd, 8.2, "Apply Now",
                new Dimensions(8.2, 8.5, 8.0, 8.0, 0.0),
                List.of(), List.of("Docker"), List.of(), "Strong backend match.",
                "2026-12-14T00:00:00Z", "java-deterministic (no AI)"
        );

        OutreachPack pack200 = outreachService.generate(
                cv, eval, profile, null,
                "hiring_manager", "hr_application", "direct",
                "Your backend API platform matches my recent Spring Boot experience.",
                200, false, null, null, null
        );

        assertTrue(pack200.linkedinCharCount() <= 200);
        assertEquals(pack200.linkedinNote().length(), pack200.linkedinCharCount());
        assertFalse(pack200.linkedinNote().contains("+91-9846068375"));
        assertTrue(pack200.coverLetterBody().contains("Acme Systems"));
        assertTrue(pack200.coverLetterBody().contains("30%"));
        assertFalse(pack200.attachmentChecklist().isEmpty());
        assertFalse(pack200.starStories().isEmpty());
        assertFalse(pack200.interviewQuestions().isEmpty());
        assertTrue(pack200.gapFramingNotes().stream().anyMatch(n -> n.contains("Docker")));

        String coverHtml = exportService.renderCoverLetterHtml(pack200, cv);
        assertTrue(coverHtml.contains("M Vishnu Narayan"));
        assertTrue(coverHtml.contains("window.print()"));
        assertTrue(coverHtml.contains("Acme Systems"));
    }

    @Test
    void trimToCharLimitRespectsWordBoundariesAndLength() {
        String longText = "Hi there, I noticed the Senior Java Platform Engineer opening at Acme Financial Systems and wanted to share how my 5 years building microservices fits cleanly with your roadmap.";
        String trimmed = OutreachService.trimToCharLimit(longText, 120);
        assertTrue(trimmed.length() <= 120);
        assertTrue(trimmed.endsWith("..."));
    }
}
