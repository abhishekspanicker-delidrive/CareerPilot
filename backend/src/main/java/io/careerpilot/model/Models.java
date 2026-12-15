package io.careerpilot.model;

import java.util.List;
import java.util.Map;

public class Models {

    public record Links(String linkedin, String github, String portfolio) {}

    public record WorkExperience(
            String id,
            String company,
            String role,
            String location,
            String dates,
            List<String> bullets
    ) {}

    public record ProjectEntry(
            String id,
            String name,
            String description,
            List<String> tech,
            String url,
            List<String> bullets
    ) {}

    public record EducationEntry(
            String id,
            String institution,
            String degree,
            String location,
            String dates,
            String coursework
    ) {}

    public record SkillGroup(String category, List<String> items) {}

    public record CertificationEntry(String title, String org, String year) {}

    public record MasterCV(
            String fullName,
            String email,
            String phone,
            String location,
            Links links,
            String summary,
            List<WorkExperience> experience,
            List<ProjectEntry> projects,
            List<EducationEntry> education,
            List<SkillGroup> skills,
            List<CertificationEntry> certifications,
            String rawText,
            String updatedAt
    ) {}

    public record MinSalary(double amount, String currency, String period) {}

    public record UserProfile(
            List<String> targetRoles,
            MinSalary minSalary,
            String workAuthorization,
            Integer noticePeriodDays,
            String remotePreference,
            List<String> dealbreakers,
            List<String> bannedAiPhrases,
            List<String> lockedSections
    ) {}

    public record ExtractedJD(
            String url,
            String platform,
            String title,
            String company,
            String location,
            String rawText,
            String sanitizedText,
            boolean isLikelyClosed,
            List<String> injectionWarnings,
            String extractedAt
    ) {}

    public record Dimensions(
            double cvMatch,
            double roleAlignment,
            double compensationFit,
            double cultureSignals,
            double redFlagDeductions
    ) {}

    public record WeightedRequirement(
            String requirement,
            String weight,
            String source,
            String status,
            String evidence
    ) {}

    public record EvaluationResult(
            String id,
            ExtractedJD jd,
            double globalScore,
            String decision,
            Dimensions dimensions,
            List<WeightedRequirement> weightedRequirements,
            List<String> missingSkills,
            List<String> redFlags,
            String summary,
            String evaluatedAt,
            String providerUsed
    ) {}

    public record SanitizeResponse(String sanitizedText, List<String> warnings) {}

    public record QuotaStatus(int limit, int used, int remaining, String resetDate) {}

    public record TailoredCV(
            String evaluationId,
            String targetCompany,
            String targetRole,
            String fullName,
            String email,
            String phone,
            String location,
            Links links,
            String summary,
            List<WorkExperience> experience,
            List<ProjectEntry> projects,
            List<EducationEntry> education,
            List<SkillGroup> skills,
            String generatedAt
    ) {}

    public record FactCheckWarning(
            String severity,
            String field,
            String message
    ) {}

    public record FactCheckReport(
            boolean passed,
            List<FactCheckWarning> warnings
    ) {}

    public record SkillGapReport(
            List<String> existing,
            List<String> supportedByResume,
            List<String> gap,
            List<String> jdSkills,
            String lowConfidenceReason,
            String lowConfidenceMessage
    ) {}

    public record KeywordCoverage(
            int coveragePercent,
            List<String> matched,
            List<String> missing
    ) {}

    public record CvExportResponse(
            String content,
            String filename,
            FactCheckReport factCheck
    ) {}

    public record PdfExportResponse(
            String base64Pdf,
            String filename,
            int pageCount,
            int maxPages,
            int pageFillPercent,
            String pageFormat,
            boolean overflows,
            String budgetStatus,
            String budgetWarning,
            FactCheckReport factCheck
    ) {}

    public record StarStory(
            String title,
            String requirementMatched,
            String situation,
            String task,
            String action,
            String result,
            String reflection
    ) {}

    public record InterviewQuestion(
            String round,
            String question,
            String focusArea,
            String suggestedAngle
    ) {}

    public record OutreachPack(
            String evaluationId,
            String targetCompany,
            String targetRole,
            String contactType,
            String emailVariant,
            String coverLetterSubject,
            String coverLetterBody,
            List<String> mirroredKeywords,
            String linkedinNote,
            int linkedinCharCount,
            int linkedinCharLimit,
            String emailSubject,
            String emailBody,
            List<String> attachmentChecklist,
            List<StarStory> starStories,
            List<InterviewQuestion> interviewQuestions,
            List<String> recruiterScreeningTips,
            List<String> gapFramingNotes,
            List<String> questionsToAsk,
            List<String> guardWarnings,
            String providerUsed,
            String generatedAt
    ) {}

    public record TrackerEntry(
            String id,
            String evaluationId,
            String date,
            String company,
            String via,
            String role,
            String url,
            String platform,
            Double score,
            String status,
            boolean pdfReady,
            String notes,
            String lastContactAt,
            String updatedAt
    ) {}

    public record DuplicateMatch(
            String existingId,
            String company,
            String role,
            String status,
            String date,
            String matchReason
    ) {}

    public record FollowUpItem(
            String trackerId,
            String company,
            String role,
            String status,
            long daysSinceTouch,
            String suggestedAction,
            boolean overdue
    ) {}

    public record TrackerSummary(
            int total,
            Map<String, Integer> byStatus,
            double averageScore,
            int pdfReadyCount,
            int readyToApplyCount,
            List<FollowUpItem> followUps,
            int staleAppliedCount
    ) {}

    public record RecurringGap(
            String skill,
            int occurrences,
            int lowFitOccurrences,
            double sharePercent,
            double impactWeight,
            String tier,
            List<String> sampleCompanies
    ) {}

    public record ChannelStat(
            String platform,
            int total,
            int appliedOrBeyond,
            int interviewsOrOffers,
            double avgScore
    ) {}

    public record FunnelStats(
            int evaluatedCount,
            int readyCount,
            int appliedCount,
            int interviewCount,
            int offerCount,
            int rejectedOrSkippedCount,
            double responseRatePercent,
            List<ChannelStat> byPlatform
    ) {}

    public record ProjectRecommendation(
            String title,
            String verdict,
            List<String> targetSkills,
            String whyItMatters,
            double projectScoreOutOf5,
            String week1Mvp,
            String week2InterviewPack,
            List<String> measurableMetrics
    ) {}

    public record GapsAnalyticsReport(
            int totalEvaluationsAnalyzed,
            int lowFitEvaluationsCount,
            List<RecurringGap> recurringGaps,
            FunnelStats funnel,
            List<ProjectRecommendation> recommendedProjects,
            String summaryInsight
    ) {}

    public record AutofillFieldPayload(
            String fullName,
            String firstName,
            String lastName,
            String email,
            String phone,
            String location,
            String linkedin,
            String github,
            String portfolio,
            String workAuthorization,
            Integer noticePeriodDays,
            String whyCompanyAnswer,
            String coverLetterText,
            String cvPdfBase64,
            String cvPdfFilename,
            String coverPdfBase64,
            String coverPdfFilename
    ) {}

    public record AutopilotPacket(
            boolean qualified,
            double minScoreThreshold,
            EvaluationResult evaluation,
            SkillGapReport skillGap,
            TailoredCV tailoredCv,
            FactCheckReport factCheck,
            KeywordCoverage keywordCoverage,
            PdfExportResponse cvPdf,
            OutreachPack outreach,
            AutofillFieldPayload autofillPayload,
            String summaryMessage
    ) {}
}
