package io.careerpilot.controller;

import io.careerpilot.model.Models.*;
import io.careerpilot.service.*;
import io.careerpilot.service.QuotaService.QuotaExceededException;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.client.RestClientResponseException;

import java.time.LocalDate;
import java.util.Base64;
import java.util.List;
import java.util.Map;

@RestController
@RequestMapping("/api/v1")
public class ApiController {

    private final EvaluationService evaluationService;
    private final JdSanitizer jdSanitizer;
    private final SkillExtractor skillExtractor;
    private final QuotaService quotaService;
    private final AiGatewayService aiGateway;
    private final CvRewriterService cvRewriterService;
    private final CvFactGuard cvFactGuard;
    private final CvExportService cvExportService;
    private final JdSkillGapService jdSkillGapService;
    private final OutreachService outreachService;
    private final PdfRenderService pdfRenderService;
    private final TrackerService trackerService;
    private final GapsAnalyticsService gapsAnalyticsService;
    private final AutopilotService autopilotService;

    public ApiController(
            EvaluationService evaluationService,
            JdSanitizer jdSanitizer,
            SkillExtractor skillExtractor,
            QuotaService quotaService,
            AiGatewayService aiGateway,
            CvRewriterService cvRewriterService,
            CvFactGuard cvFactGuard,
            CvExportService cvExportService,
            JdSkillGapService jdSkillGapService,
            OutreachService outreachService,
            PdfRenderService pdfRenderService,
            TrackerService trackerService,
            GapsAnalyticsService gapsAnalyticsService,
            AutopilotService autopilotService
    ) {
        this.evaluationService = evaluationService;
        this.jdSanitizer = jdSanitizer;
        this.skillExtractor = skillExtractor;
        this.quotaService = quotaService;
        this.aiGateway = aiGateway;
        this.cvRewriterService = cvRewriterService;
        this.cvFactGuard = cvFactGuard;
        this.cvExportService = cvExportService;
        this.jdSkillGapService = jdSkillGapService;
        this.outreachService = outreachService;
        this.pdfRenderService = pdfRenderService;
        this.trackerService = trackerService;
        this.gapsAnalyticsService = gapsAnalyticsService;
        this.autopilotService = autopilotService;
    }

    public record ParseCvRequest(String rawText, boolean useAi) {}
    public record EvaluateRequest(ExtractedJD jd, MasterCV cv, UserProfile profile, boolean useAi) {}
    public record SanitizeRequest(String rawText, int hiddenBlockCount) {}
    public record SkillGapRequest(ExtractedJD jd, EvaluationResult evaluation, MasterCV cv) {}
    public record TailorCvRequest(MasterCV cv, EvaluationResult evaluation, UserProfile profile, boolean useAi) {}
    public record VerifyCvRequest(TailoredCV tailoredCv, MasterCV cv, UserProfile profile, EvaluationResult evaluation) {}
    public record ExportCvRequest(TailoredCV tailoredCv, MasterCV cv, UserProfile profile) {}
    public record ExportPdfRequest(TailoredCV tailoredCv, MasterCV cv, UserProfile profile, String pageFormat, Integer maxPages) {}
    public record VerifyCvResponse(boolean passed, List<FactCheckWarning> warnings, KeywordCoverage keywordCoverage) {}
    public record OutreachRequest(
            MasterCV cv,
            EvaluationResult evaluation,
            UserProfile profile,
            TailoredCV tailoredCv,
            String contactType,
            String emailVariant,
            String tone,
            String whyCompany,
            Integer linkedinCharLimit,
            boolean useAi
    ) {}
    public record ExportCoverLetterRequest(OutreachPack outreach, MasterCV cv, String pageFormat, Integer maxPages) {}
    public record TrackerEntriesRequest(List<TrackerEntry> entries) {}
    public record TrackerExportRequest(
            List<TrackerEntry> entries,
            List<EvaluationResult> evaluations,
            Map<String, TailoredCV> tailoredCvs,
            Map<String, OutreachPack> outreachPacks
    ) {}
    public record TrackerDuplicateRequest(TrackerEntry candidate, List<TrackerEntry> entries) {}
    public record TrackerCloseStaleRequest(List<TrackerEntry> entries, Integer minDays) {}
    public record GapsAnalyzeRequest(List<EvaluationResult> evaluations, List<TrackerEntry> entries, MasterCV cv) {}
    public record ProjectIdeasRequest(List<RecurringGap> gaps, MasterCV cv, UserProfile profile, boolean useAi) {}
    public record AutopilotPrepareRequest(
            ExtractedJD jd,
            Integer hiddenBlockCount,
            MasterCV cv,
            UserProfile profile,
            Double minScoreThreshold,
            String pageFormat,
            Integer maxPages,
            boolean useAi
    ) {}
    public record AutopilotAnswersRequest(
            MasterCV cv,
            UserProfile profile,
            EvaluationResult evaluation,
            TailoredCV tailoredCv,
            OutreachPack outreach,
            String pageFormat,
            Integer maxPages
    ) {}

    @GetMapping("/health")
    public Map<String, Object> health() {
        return Map.of(
                "status", "ok",
                "service", "careerpilot-backend",
                "javaVersion", System.getProperty("java.version"),
                "aiConfigured", aiGateway.isConfigured()
        );
    }

    @GetMapping("/quota")
    public QuotaStatus quota(@RequestHeader(value = "X-User-Id", defaultValue = "anonymous") String userId) {
        return quotaService.getStatus(userId);
    }

    @PostMapping("/jd/sanitize")
    public SanitizeResponse sanitizeJd(@RequestBody SanitizeRequest req) {
        return jdSanitizer.sanitize(req.rawText(), req.hiddenBlockCount());
    }

    @PostMapping("/skills/extract")
    public Map<String, List<String>> extractSkills(@RequestBody Map<String, String> body) {
        return Map.of("skills", skillExtractor.extractSkills(body.getOrDefault("text", "")));
    }

    @PostMapping("/cv/parse")
    public Map<String, Object> parseCv(
            @RequestHeader(value = "X-User-Id", defaultValue = "anonymous") String userId,
            @RequestHeader(value = "X-Ai-Provider", required = false) String aiProvider,
            @RequestHeader(value = "X-Ai-Key", required = false) String aiKey,
            @RequestHeader(value = "X-Ai-Model", required = false) String aiModel,
            @RequestBody ParseCvRequest req
    ) {
        boolean usingByok = aiKey != null && !aiKey.isBlank();
        QuotaStatus quota = (req.useAi() && !usingByok)
                ? quotaService.reserveAiCredit(userId)
                : quotaService.getStatus(userId);
        MasterCV cv = evaluationService.parseCv(req.rawText(), req.useAi(), aiProvider, aiKey, aiModel);
        return Map.of("cv", cv, "quota", quota);
    }

    @PostMapping("/evaluate")
    public Map<String, Object> evaluate(
            @RequestHeader(value = "X-User-Id", defaultValue = "anonymous") String userId,
            @RequestHeader(value = "X-Ai-Provider", required = false) String aiProvider,
            @RequestHeader(value = "X-Ai-Key", required = false) String aiKey,
            @RequestHeader(value = "X-Ai-Model", required = false) String aiModel,
            @RequestBody EvaluateRequest req
    ) {
        boolean usingByok = aiKey != null && !aiKey.isBlank();
        QuotaStatus quota = (req.useAi() && !usingByok)
                ? quotaService.reserveAiCredit(userId)
                : quotaService.getStatus(userId);
        EvaluationResult evaluation = evaluationService.evaluate(
                req.jd(), req.cv(), req.profile(), req.useAi(), aiProvider, aiKey, aiModel
        );
        return Map.of("evaluation", evaluation, "quota", quota);
    }

    @PostMapping("/cv/skill-gap")
    public SkillGapReport skillGapCheck(@RequestBody SkillGapRequest req) {
        MasterCV hydrated = cvRewriterService.hydrateMasterCv(req.cv());
        return jdSkillGapService.analyze(req.jd(), req.evaluation(), hydrated);
    }

    @PostMapping("/cv/tailor")
    public Map<String, Object> tailorCv(
            @RequestHeader(value = "X-User-Id", defaultValue = "anonymous") String userId,
            @RequestHeader(value = "X-Ai-Provider", required = false) String aiProvider,
            @RequestHeader(value = "X-Ai-Key", required = false) String aiKey,
            @RequestHeader(value = "X-Ai-Model", required = false) String aiModel,
            @RequestBody TailorCvRequest req
    ) {
        boolean usingByok = aiKey != null && !aiKey.isBlank();
        QuotaStatus quota = (req.useAi() && !usingByok)
                ? quotaService.reserveAiCredit(userId)
                : quotaService.getStatus(userId);
        CvRewriterService.TailorOutput output = cvRewriterService.tailorCv(
                req.cv(), req.evaluation(), req.profile(), req.useAi(), aiProvider, aiKey, aiModel
        );
        return Map.of(
                "tailoredCv", output.tailoredCv(),
                "factCheck", output.factCheck(),
                "skillGap", output.skillGap(),
                "keywordCoverage", output.keywordCoverage(),
                "quota", quota
        );
    }

    @PostMapping("/cv/verify")
    public VerifyCvResponse verifyCv(@RequestBody VerifyCvRequest req) {
        MasterCV hydrated = cvRewriterService.hydrateMasterCv(req.cv());
        FactCheckReport report = cvFactGuard.verify(req.tailoredCv(), hydrated, req.profile());
        KeywordCoverage coverage = req.evaluation() != null
                ? jdSkillGapService.measureTailoredCoverage(
                        jdSkillGapService.analyze(req.evaluation().jd(), req.evaluation(), hydrated),
                        req.tailoredCv()
                )
                : null;
        return new VerifyCvResponse(report.passed(), report.warnings(), coverage);
    }

    @PostMapping("/cv/export/html")
    public CvExportResponse exportCvHtml(@RequestBody ExportCvRequest req) {
        FactCheckReport report = req.cv() != null
                ? cvFactGuard.verify(req.tailoredCv(), cvRewriterService.hydrateMasterCv(req.cv()), req.profile())
                : new FactCheckReport(true, List.of());
        String html = cvExportService.renderHtml(req.tailoredCv());
        String filename = cvExportService.buildFilename(req.tailoredCv(), "html");
        return new CvExportResponse(html, filename, report);
    }

    @PostMapping("/cv/export/latex")
    public CvExportResponse exportCvLatex(@RequestBody ExportCvRequest req) {
        FactCheckReport report = req.cv() != null
                ? cvFactGuard.verify(req.tailoredCv(), cvRewriterService.hydrateMasterCv(req.cv()), req.profile())
                : new FactCheckReport(true, List.of());
        String tex = cvExportService.renderLatex(req.tailoredCv());
        String filename = cvExportService.buildFilename(req.tailoredCv(), "tex");
        return new CvExportResponse(tex, filename, report);
    }

    @PostMapping("/cv/export/pdf")
    public PdfExportResponse exportCvPdf(@RequestBody ExportPdfRequest req) {
        FactCheckReport report = req.cv() != null
                ? cvFactGuard.verify(req.tailoredCv(), cvRewriterService.hydrateMasterCv(req.cv()), req.profile())
                : new FactCheckReport(true, List.of());
        String format = (req.pageFormat() != null && "a4".equalsIgnoreCase(req.pageFormat())) ? "a4" : "letter";
        int maxPages = req.maxPages() != null ? req.maxPages() : 1;
        String xhtml = cvExportService.renderPdfXhtml(req.tailoredCv(), format);
        PdfRenderService.PdfRenderResult rendered = pdfRenderService.renderAndMeasure(xhtml, format, maxPages);
        String filename = cvExportService.buildFilename(req.tailoredCv(), "pdf");
        return new PdfExportResponse(
                Base64.getEncoder().encodeToString(rendered.pdfBytes()),
                filename,
                rendered.pageCount(),
                rendered.maxPages(),
                rendered.pageFillPercent(),
                format,
                rendered.overflows(),
                rendered.budgetStatus(),
                rendered.budgetWarning(),
                report
        );
    }

    @PostMapping("/outreach/generate")
    public Map<String, Object> generateOutreach(
            @RequestHeader(value = "X-User-Id", defaultValue = "anonymous") String userId,
            @RequestHeader(value = "X-Ai-Provider", required = false) String aiProvider,
            @RequestHeader(value = "X-Ai-Key", required = false) String aiKey,
            @RequestHeader(value = "X-Ai-Model", required = false) String aiModel,
            @RequestBody OutreachRequest req
    ) {
        boolean usingByok = aiKey != null && !aiKey.isBlank();
        QuotaStatus quota = (req.useAi() && !usingByok)
                ? quotaService.reserveAiCredit(userId)
                : quotaService.getStatus(userId);
        int limit = req.linkedinCharLimit() != null ? req.linkedinCharLimit() : 200;
        OutreachPack outreach = outreachService.generate(
                req.cv(), req.evaluation(), req.profile(), req.tailoredCv(),
                req.contactType(), req.emailVariant(), req.tone(), req.whyCompany(),
                limit, req.useAi(), aiProvider, aiKey, aiModel
        );
        return Map.of("outreach", outreach, "quota", quota);
    }

    @PostMapping("/outreach/cover-letter/html")
    public Map<String, String> exportCoverLetterHtml(@RequestBody ExportCoverLetterRequest req) {
        String html = cvExportService.renderCoverLetterHtml(req.outreach(), req.cv());
        String filename = cvExportService.buildCoverLetterFilename(req.outreach(), req.cv());
        return Map.of("content", html, "filename", filename);
    }

    @PostMapping("/outreach/cover-letter/pdf")
    public PdfExportResponse exportCoverLetterPdf(@RequestBody ExportCoverLetterRequest req) {
        String format = (req.pageFormat() != null && "a4".equalsIgnoreCase(req.pageFormat())) ? "a4" : "letter";
        int maxPages = req.maxPages() != null ? req.maxPages() : 1;
        String xhtml = cvExportService.renderCoverLetterPdfXhtml(req.outreach(), req.cv(), format);
        PdfRenderService.PdfRenderResult rendered = pdfRenderService.renderAndMeasure(xhtml, format, maxPages);
        String filename = cvExportService.buildCoverLetterFilename(req.outreach(), req.cv(), "pdf");
        return new PdfExportResponse(
                Base64.getEncoder().encodeToString(rendered.pdfBytes()),
                filename,
                rendered.pageCount(),
                rendered.maxPages(),
                rendered.pageFillPercent(),
                format,
                rendered.overflows(),
                rendered.budgetStatus(),
                rendered.budgetWarning(),
                new FactCheckReport(true, List.of())
        );
    }

    @PostMapping("/tracker/summary")
    public TrackerSummary summarizeTracker(@RequestBody TrackerEntriesRequest req) {
        return trackerService.summarize(req.entries(), LocalDate.now());
    }

    @PostMapping("/tracker/duplicate-check")
    public Map<String, Object> checkTrackerDuplicate(@RequestBody TrackerDuplicateRequest req) {
        List<DuplicateMatch> matches = trackerService.checkDuplicate(req.candidate(), req.entries());
        return Map.of("duplicate", !matches.isEmpty(), "matches", matches);
    }

    @PostMapping("/tracker/close-stale")
    public TrackerService.CloseStaleResult closeStaleTracker(@RequestBody TrackerCloseStaleRequest req) {
        int days = req.minDays() != null ? req.minDays() : 60;
        return trackerService.closeStale(req.entries(), days, LocalDate.now());
    }

    @PostMapping("/tracker/export/csv")
    public Map<String, String> exportTrackerCsv(@RequestBody TrackerExportRequest req) {
        return Map.of(
                "content", trackerService.exportCsv(req.entries(), req.evaluations(), req.tailoredCvs(), req.outreachPacks()),
                "filename", "careerpilot-applications-" + LocalDate.now() + ".csv"
        );
    }

    @PostMapping("/tracker/export/markdown")
    public Map<String, String> exportTrackerMarkdown(@RequestBody TrackerEntriesRequest req) {
        return Map.of(
                "content", trackerService.exportMarkdown(req.entries()),
                "filename", "applications-" + LocalDate.now() + ".md"
        );
    }

    @PostMapping("/analytics/gaps")
    public GapsAnalyticsReport analyzeGaps(@RequestBody GapsAnalyzeRequest req) {
        return gapsAnalyticsService.analyze(req.evaluations(), req.entries(), req.cv());
    }

    @PostMapping("/analytics/projects")
    public Map<String, Object> recommendProjects(
            @RequestHeader(value = "X-User-Id", defaultValue = "anonymous") String userId,
            @RequestHeader(value = "X-Ai-Provider", required = false) String aiProvider,
            @RequestHeader(value = "X-Ai-Key", required = false) String aiKey,
            @RequestHeader(value = "X-Ai-Model", required = false) String aiModel,
            @RequestBody ProjectIdeasRequest req
    ) {
        boolean usingByok = aiKey != null && !aiKey.isBlank();
        QuotaStatus quota = (req.useAi() && !usingByok)
                ? quotaService.reserveAiCredit(userId)
                : quotaService.getStatus(userId);
        List<ProjectRecommendation> projects = req.useAi()
                ? gapsAnalyticsService.generateAiProjects(req.gaps(), req.cv(), req.profile(), aiProvider, aiKey, aiModel)
                : gapsAnalyticsService.buildDeterministicProjects(req.gaps(), req.cv());
        return Map.of("projects", projects, "quota", quota);
    }

    @PostMapping("/autopilot/prepare")
    public Map<String, Object> prepareAutopilot(
            @RequestHeader(value = "X-User-Id", defaultValue = "anonymous") String userId,
            @RequestHeader(value = "X-Ai-Provider", required = false) String aiProvider,
            @RequestHeader(value = "X-Ai-Key", required = false) String aiKey,
            @RequestHeader(value = "X-Ai-Model", required = false) String aiModel,
            @RequestBody AutopilotPrepareRequest req
    ) {
        boolean usingByok = aiKey != null && !aiKey.isBlank();
        if (req.useAi() && !usingByok) {
            quotaService.reserveAiCredit(userId);
        }
        int hiddenCount = req.hiddenBlockCount() != null ? req.hiddenBlockCount() : 0;
        double threshold = req.minScoreThreshold() != null ? req.minScoreThreshold() : 3.5;
        int maxPages = req.maxPages() != null ? req.maxPages() : 1;
        AutopilotPacket packet = autopilotService.preparePacket(
                req.jd(),
                hiddenCount,
                req.cv(),
                req.profile(),
                threshold,
                req.pageFormat(),
                maxPages,
                req.useAi(),
                aiProvider,
                aiKey,
                aiModel,
                () -> {
                    if (req.useAi() && !usingByok) {
                        quotaService.reserveAiCredit(userId);
                    }
                }
        );
        return Map.of("packet", packet, "quota", quotaService.getStatus(userId));
    }

    @PostMapping("/autopilot/answers")
    public AutofillFieldPayload getAutofillAnswers(@RequestBody AutopilotAnswersRequest req) {
        int maxPages = req.maxPages() != null ? req.maxPages() : 1;
        return autopilotService.buildAutofillFromExisting(
                req.cv(),
                req.profile(),
                req.evaluation(),
                req.tailoredCv(),
                req.outreach(),
                req.pageFormat(),
                maxPages
        );
    }

    @ExceptionHandler(QuotaExceededException.class)
    public ResponseEntity<Map<String, String>> handleQuotaExceeded(QuotaExceededException ex) {
        return ResponseEntity.status(HttpStatus.TOO_MANY_REQUESTS)
                .body(Map.of("error", ex.getMessage()));
    }

    @ExceptionHandler(IllegalStateException.class)
    public ResponseEntity<Map<String, String>> handleIllegalState(IllegalStateException ex) {
        return ResponseEntity.status(HttpStatus.BAD_REQUEST)
                .body(Map.of("error", ex.getMessage()));
    }

    @ExceptionHandler(RestClientResponseException.class)
    public ResponseEntity<Map<String, String>> handleUpstreamAiError(RestClientResponseException ex) {
        return ResponseEntity.status(HttpStatus.BAD_GATEWAY)
                .body(Map.of("error", "AI provider error (" + ex.getStatusCode().value() + "): " + ex.getResponseBodyAsString()));
    }
}
