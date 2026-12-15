package io.careerpilot.service;

import io.careerpilot.model.Models.*;
import org.springframework.stereotype.Service;

import java.util.Base64;
import java.util.List;

/**
 * Step 8 orchestrator for 1-click Auto-Pilot preparation:
 * Sanitize JD -> Evaluate -> (if score >= threshold) Tailor CV -> FactCheck ->
 * Headless PDF -> Outreach & Screening Answers -> Guided Form Autofill payload.
 * Never submits forms or clicks Submit automatically.
 */
@Service
public class AutopilotService {

    private final JdSanitizer jdSanitizer;
    private final EvaluationService evaluationService;
    private final CvRewriterService cvRewriterService;
    private final CvExportService cvExportService;
    private final PdfRenderService pdfRenderService;
    private final OutreachService outreachService;
    private final JdSkillGapService jdSkillGapService;

    public AutopilotService(
            JdSanitizer jdSanitizer,
            EvaluationService evaluationService,
            CvRewriterService cvRewriterService,
            CvExportService cvExportService,
            PdfRenderService pdfRenderService,
            OutreachService outreachService,
            JdSkillGapService jdSkillGapService
    ) {
        this.jdSanitizer = jdSanitizer;
        this.evaluationService = evaluationService;
        this.cvRewriterService = cvRewriterService;
        this.cvExportService = cvExportService;
        this.pdfRenderService = pdfRenderService;
        this.outreachService = outreachService;
        this.jdSkillGapService = jdSkillGapService;
    }

    public AutopilotPacket preparePacket(
            ExtractedJD rawJd,
            int hiddenBlockCount,
            MasterCV rawCv,
            UserProfile profile,
            double minScoreThreshold,
            String pageFormat,
            int maxPages,
            boolean useAi,
            String aiProvider,
            String aiKey,
            String aiModel,
            Runnable consumeExtraAiCreditsIfQualified
    ) {
        if (rawJd == null || rawCv == null) {
            throw new IllegalStateException("Both JD and MasterCV are required for Auto-Pilot.");
        }

        MasterCV cv = cvRewriterService.hydrateMasterCv(rawCv);
        ExtractedJD cleanJd = ensureSanitized(rawJd, hiddenBlockCount);
        EvaluationResult eval = evaluationService.evaluate(cleanJd, cv, profile, useAi, aiProvider, aiKey, aiModel);
        SkillGapReport gapReport = jdSkillGapService.analyze(cleanJd, eval, cv);

        double threshold = minScoreThreshold > 0 ? minScoreThreshold : 3.5;
        if (eval.globalScore() < threshold) {
            return new AutopilotPacket(
                    false,
                    threshold,
                    eval,
                    gapReport,
                    null,
                    null,
                    null,
                    null,
                    null,
                    buildAutofillPayload(cv, profile, eval, null, null, null),
                    String.format(
                            "Evaluated %.1f/5.0 (below %.1f/5.0 Auto-Pilot threshold) — skipped CV tailoring and logged to Tracker.",
                            eval.globalScore(), threshold
                    )
            );
        }

        if (useAi && consumeExtraAiCreditsIfQualified != null) {
            consumeExtraAiCreditsIfQualified.run();
        }

        CvRewriterService.TailorOutput tailorOut = cvRewriterService.tailorCv(
                cv, eval, profile, useAi, aiProvider, aiKey, aiModel
        );

        String fmt = "a4".equalsIgnoreCase(pageFormat) ? "a4" : "letter";
        int pagesBudget = maxPages >= 1 ? maxPages : 1;
        String cvXhtml = cvExportService.renderPdfXhtml(tailorOut.tailoredCv(), fmt);
        PdfRenderService.PdfRenderResult cvRendered = pdfRenderService.renderAndMeasure(cvXhtml, fmt, pagesBudget);
        PdfExportResponse cvPdf = new PdfExportResponse(
                Base64.getEncoder().encodeToString(cvRendered.pdfBytes()),
                cvExportService.buildFilename(tailorOut.tailoredCv(), "pdf"),
                cvRendered.pageCount(),
                cvRendered.maxPages(),
                cvRendered.pageFillPercent(),
                fmt,
                cvRendered.overflows(),
                cvRendered.budgetStatus(),
                cvRendered.budgetWarning(),
                tailorOut.factCheck()
        );

        OutreachPack outreach = outreachService.generate(
                cv, eval, profile, tailorOut.tailoredCv(),
                "recruiter", "hr_application", "direct", "",
                200, useAi, aiProvider, aiKey, aiModel
        );

        String coverXhtml = cvExportService.renderCoverLetterPdfXhtml(outreach, cv, fmt);
        PdfRenderService.PdfRenderResult coverRendered = pdfRenderService.renderAndMeasure(coverXhtml, fmt, 1);
        String coverPdfB64 = Base64.getEncoder().encodeToString(coverRendered.pdfBytes());
        String coverPdfName = cvExportService.buildCoverLetterFilename(outreach, cv, "pdf");

        AutofillFieldPayload autofill = buildAutofillPayload(
                cv, profile, eval, outreach,
                new PdfAttachment(cvPdf.base64Pdf(), cvPdf.filename()),
                new PdfAttachment(coverPdfB64, coverPdfName)
        );

        return new AutopilotPacket(
                true,
                threshold,
                eval,
                tailorOut.skillGap(),
                tailorOut.tailoredCv(),
                tailorOut.factCheck(),
                tailorOut.keywordCoverage(),
                cvPdf,
                outreach,
                autofill,
                String.format(
                        "Packet Ready (Score %.1f/5.0 · %d page PDF · %d%% fill · %d%% keyword coverage). Open the Apply form and click Auto-Fill!",
                        eval.globalScore(), cvPdf.pageCount(), cvPdf.pageFillPercent(), tailorOut.keywordCoverage().coveragePercent()
                )
        );
    }

    public AutofillFieldPayload buildAutofillFromExisting(
            MasterCV rawCv,
            UserProfile profile,
            EvaluationResult eval,
            TailoredCV tailoredCv,
            OutreachPack outreach,
            String pageFormat,
            int maxPages
    ) {
        MasterCV cv = cvRewriterService.hydrateMasterCv(rawCv);
        String fmt = "a4".equalsIgnoreCase(pageFormat) ? "a4" : "letter";
        PdfAttachment cvAttachment = null;
        if (tailoredCv != null) {
            String cvXhtml = cvExportService.renderPdfXhtml(tailoredCv, fmt);
            PdfRenderService.PdfRenderResult cvRendered = pdfRenderService.renderAndMeasure(cvXhtml, fmt, maxPages >= 1 ? maxPages : 1);
            cvAttachment = new PdfAttachment(
                    Base64.getEncoder().encodeToString(cvRendered.pdfBytes()),
                    cvExportService.buildFilename(tailoredCv, "pdf")
            );
        }
        PdfAttachment coverAttachment = null;
        if (outreach != null) {
            String coverXhtml = cvExportService.renderCoverLetterPdfXhtml(outreach, cv, fmt);
            PdfRenderService.PdfRenderResult coverRendered = pdfRenderService.renderAndMeasure(coverXhtml, fmt, 1);
            coverAttachment = new PdfAttachment(
                    Base64.getEncoder().encodeToString(coverRendered.pdfBytes()),
                    cvExportService.buildCoverLetterFilename(outreach, cv, "pdf")
            );
        }
        return buildAutofillPayload(cv, profile, eval, outreach, cvAttachment, coverAttachment);
    }

    private record PdfAttachment(String base64, String filename) {}

    private ExtractedJD ensureSanitized(ExtractedJD jd, int hiddenBlockCount) {
        if (jd.sanitizedText() != null && !jd.sanitizedText().isBlank()) {
            return jd;
        }
        SanitizeResponse san = jdSanitizer.sanitize(jd.rawText() != null ? jd.rawText() : "", hiddenBlockCount);
        return new ExtractedJD(
                jd.url(), jd.platform(), jd.title(), jd.company(), jd.location(),
                jd.rawText(), san.sanitizedText(), jd.isLikelyClosed(), san.warnings(), jd.extractedAt()
        );
    }

    private AutofillFieldPayload buildAutofillPayload(
            MasterCV cv,
            UserProfile profile,
            EvaluationResult eval,
            OutreachPack outreach,
            PdfAttachment cvAttachment,
            PdfAttachment coverAttachment
    ) {
        String fullName = nonBlank(cv != null ? cv.fullName() : "", "");
        String[] nameParts = fullName.isBlank() ? new String[0] : fullName.split("\\s+");
        String firstName = nameParts.length > 0 ? nameParts[0] : "";
        String lastName = nameParts.length > 1 ? String.join(" ", java.util.Arrays.copyOfRange(nameParts, 1, nameParts.length)) : "";

        String whyAnswer = (outreach != null && hasText(outreach.coverLetterBody()))
                ? summarizeWhyCompany(outreach.coverLetterBody())
                : (eval != null && hasText(eval.summary()) ? eval.summary() : "");

        return new AutofillFieldPayload(
                fullName,
                firstName,
                lastName,
                cv != null ? nonBlank(cv.email(), "") : "",
                cv != null ? nonBlank(cv.phone(), "") : "",
                cv != null ? nonBlank(cv.location(), "") : "",
                cv != null && cv.links() != null ? nonBlank(cv.links().linkedin(), "") : "",
                cv != null && cv.links() != null ? nonBlank(cv.links().github(), "") : "",
                cv != null && cv.links() != null ? nonBlank(cv.links().portfolio(), "") : "",
                profile != null ? nonBlank(profile.workAuthorization(), "") : "",
                profile != null ? profile.noticePeriodDays() : null,
                whyAnswer,
                outreach != null ? nonBlank(outreach.coverLetterBody(), "") : "",
                cvAttachment != null ? cvAttachment.base64() : null,
                cvAttachment != null ? cvAttachment.filename() : null,
                coverAttachment != null ? coverAttachment.base64() : null,
                coverAttachment != null ? coverAttachment.filename() : null
        );
    }

    private static String summarizeWhyCompany(String coverLetterBody) {
        String[] paragraphs = coverLetterBody.split("\\r?\\n\\s*\\r?\\n");
        StringBuilder sb = new StringBuilder();
        for (String p : paragraphs) {
            String t = p.trim();
            if (t.isEmpty() || t.toLowerCase().startsWith("dear ") || t.toLowerCase().startsWith("hello ")
                    || t.toLowerCase().startsWith("sincerely") || t.toLowerCase().startsWith("thank you")) {
                continue;
            }
            if (!sb.isEmpty()) sb.append("\n\n");
            sb.append(t);
            if (sb.length() > 700) break;
        }
        return sb.toString().trim();
    }

    private static boolean hasText(String s) {
        return s != null && !s.isBlank();
    }

    private static String nonBlank(String s, String fallback) {
        return hasText(s) ? s.trim() : fallback;
    }
}
