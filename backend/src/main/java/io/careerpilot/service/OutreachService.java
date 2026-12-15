package io.careerpilot.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import io.careerpilot.model.Models.*;
import io.careerpilot.service.AiGatewayService.AiResult;
import org.springframework.stereotype.Service;

import java.time.Instant;
import java.util.*;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Step 5 generator aligning with career-ops (MIT) modes:
 * - modes/cover.md (research-grounded ATS cover letter)
 * - modes/contacto.md (3-sentence LinkedIn outreach tuned to persona & 200/300 char tier)
 * - modes/email.md (formal/referral/cold email body + attachment checklist, draft-only)
 * - modes/interview-prep.md (STAR+R stories, recruiter vs HM/panel prep, honest gap framing)
 */
@Service
public class OutreachService {

    private static final Pattern NUMBER_TOKEN = Pattern.compile("(?<!\\w)\\d+(?:[.,]\\d+)?(?:%|[kKmMbBxX+])?(?!\\w)");
    private static final List<String> DEFAULT_BANNED_PHRASES = List.of(
            "i'm passionate about", "i am passionate about", "thrilled to apply",
            "synergize", "thought leader", "rockstar", "ninja", "delve", "tapestry", "testament"
    );

    private final AiGatewayService aiGateway;
    private final CvRewriterService cvRewriterService;
    private final JdSkillGapService jdSkillGapService;
    private final ObjectMapper objectMapper;

    public OutreachService(
            AiGatewayService aiGateway,
            CvRewriterService cvRewriterService,
            JdSkillGapService jdSkillGapService,
            ObjectMapper objectMapper
    ) {
        this.aiGateway = aiGateway;
        this.cvRewriterService = cvRewriterService;
        this.jdSkillGapService = jdSkillGapService;
        this.objectMapper = objectMapper;
    }

    public OutreachPack generate(
            MasterCV rawCv,
            EvaluationResult evaluation,
            UserProfile profile,
            TailoredCV tailoredCv,
            String contactType,
            String emailVariant,
            String tone,
            String whyCompany,
            int linkedinCharLimit,
            boolean useAi,
            String aiProvider,
            String aiKey,
            String aiModel
    ) {
        if (rawCv == null || evaluation == null || evaluation.jd() == null) {
            throw new IllegalStateException("Both MasterCV and an evaluated JD are required to generate outreach & prep.");
        }

        MasterCV cv = cvRewriterService.hydrateMasterCv(rawCv);
        SkillGapReport skillGap = jdSkillGapService.analyze(evaluation.jd(), evaluation, cv);

        String normalizedContact = normalizeContactType(contactType);
        String normalizedVariant = normalizeEmailVariant(emailVariant);
        String normalizedTone = nonBlank(tone, "direct").toLowerCase(Locale.ROOT);
        int effectiveCharLimit = (linkedinCharLimit == 300) ? 300 : 200; // Default to safer 200-char LinkedIn free tier per career-ops contacto.md

        OutreachPack rawPack = useAi
                ? generateWithAi(cv, evaluation, profile, tailoredCv, skillGap, normalizedContact, normalizedVariant, normalizedTone, whyCompany, effectiveCharLimit, aiProvider, aiKey, aiModel)
                : generateDeterministically(cv, evaluation, profile, skillGap, normalizedContact, normalizedVariant, normalizedTone, whyCompany, effectiveCharLimit);

        return applyGuardrails(rawPack, cv, profile, evaluation);
    }

    private OutreachPack generateDeterministically(
            MasterCV cv,
            EvaluationResult evaluation,
            UserProfile profile,
            SkillGapReport skillGap,
            String contactType,
            String emailVariant,
            String tone,
            String whyCompany,
            int linkedinCharLimit
    ) {
        String candidate = nonBlank(cv.fullName(), "Candidate");
        String role = nonBlank(evaluation.jd().title(), "Target Role");
        String company = nonBlank(evaluation.jd().company(), "the team");

        List<String> matchedSkills = new ArrayList<>();
        if (skillGap.existing() != null) matchedSkills.addAll(skillGap.existing());
        if (skillGap.supportedByResume() != null) matchedSkills.addAll(skillGap.supportedByResume());
        List<String> topSkills = matchedSkills.stream().distinct().limit(6).toList();
        String skillSnippet = topSkills.isEmpty() ? "software engineering" : String.join(", ", topSkills);

        String topProof = pickTopProofLine(cv);
        String availability = buildAvailabilitySentence(profile);
        String reason = hasText(whyCompany)
                ? whyCompany.trim()
                : "Your focus on reliable engineering and the scope of the " + role + " role aligns directly with my recent work.";

        // Cover Letter
        String coverSubject = "Application for " + role + " — " + candidate;
        String greeting = "warm".equals(tone) ? "Hello " + company + " team," : "Dear Hiring Team at " + company + ",";
        StringBuilder letter = new StringBuilder();
        letter.append(greeting).append("\n\n");
        letter.append("I am applying for the ").append(role).append(" position at ").append(company).append(". ")
                .append(reason).append("\n\n");
        letter.append("In my recent work, I have built hands-on experience with ").append(skillSnippet).append(". ");
        if (!topProof.isBlank()) {
            letter.append("Specifically: ").append(topProof).append("\n\n");
        } else {
            letter.append("\n");
        }
        if (skillGap.gap() != null && !skillGap.gap().isEmpty()) {
            letter.append("While I have focused primarily on ").append(skillSnippet)
                    .append(" rather than ").append(String.join(", ", skillGap.gap().stream().limit(3).toList()))
                    .append(", my experience shipping production code lets me ramp up quickly on adjacent tools.\n\n");
        }
        if (!availability.isBlank()) {
            letter.append(availability).append("\n\n");
        }
        letter.append("Thank you for your time and consideration.\n\nSincerely,\n").append(candidate);

        // LinkedIn Outreach Note (3-sentence framework matching career-ops contacto.md)
        String shortSkill = topSkills.isEmpty() ? "backend & full-stack" : String.join(", ", topSkills.stream().limit(3).toList());
        String linkedinDraft = switch (contactType) {
            case "hiring_manager" -> "Hi, noticed the " + role + " opening at " + company
                    + ". I bring hands-on experience in " + shortSkill + ". Would love to hear how your team is approaching this role.";
            case "peer" -> "Hi, saw your engineering work at " + company
                    + ". I also build with " + shortSkill + " and would value connecting to learn more about the team's stack.";
            case "referral" -> "Hi, we previously connected around engineering work. I'm applying for " + role
                    + " at " + company + " (" + shortSkill + ") — would you be open to referring me?";
            default -> "Hi, I applied for " + role + " at " + company + ". My background in "
                    + shortSkill + " fits your core stack. Happy to share my CV if helpful.";
        };
        linkedinDraft = trimToCharLimit(linkedinDraft, linkedinCharLimit);

        // Application Email + Attachment Checklist (matching career-ops email.md)
        String emailSubject = switch (emailVariant) {
            case "referral_request" -> "Quick referral ask: " + role + " at " + company + " — " + candidate;
            case "cold_application" -> candidate + " — " + role + " (" + shortSkill + ")";
            default -> "Application: " + role + " at " + company + " — " + candidate;
        };
        StringBuilder email = new StringBuilder();
        if ("referral_request".equals(emailVariant)) {
            email.append("Hi,\n\nI noticed the ").append(role).append(" opening at ").append(company)
                    .append(" and would really appreciate a referral if you think my background fits.\n\n");
        } else if ("cold_application".equals(emailVariant)) {
            email.append("Hello ").append(company).append(" Hiring Team,\n\nI'm reaching out directly regarding engineering opportunities around ")
                    .append(role).append(".\n\n");
        } else {
            email.append("Hello ").append(company).append(" Recruiting Team,\n\nPlease find my tailored CV attached for the ")
                    .append(role).append(" role.\n\n");
        }
        email.append("Key fit points from my CV:\n")
                .append("- Core stack match: ").append(skillSnippet).append("\n");
        if (!topProof.isBlank()) {
            email.append("- Verified highlight: ").append(topProof).append("\n");
        }
        if (!availability.isBlank()) {
            email.append("- Logistics: ").append(availability).append("\n");
        }
        email.append("\nBest regards,\n").append(candidate);
        if (hasText(cv.email())) email.append("\n").append(cv.email());
        if (cv.links() != null && hasText(cv.links().linkedin())) email.append("\n").append(cv.links().linkedin());

        List<String> checklist = buildAttachmentChecklist(cv, role, company);

        // STAR+R Interview Stories & Questions
        List<StarStory> stories = buildDeterministicStories(cv, topSkills);
        List<InterviewQuestion> questions = buildDeterministicQuestions(role, company, topSkills, skillGap);
        List<String> screeningTips = buildScreeningTips(profile, evaluation);
        List<String> gapNotes = buildGapFramingNotes(skillGap, topSkills);
        List<String> questionsToAsk = List.of(
                "What does success look like in the first 90 days for this " + role + " role?",
                "Which parts of the " + company + " stack or architecture are currently evolving fastest?",
                "How do engineering, QA, and product collaborate from design through production release?"
        );

        return new OutreachPack(
                evaluation.id(), company, role, contactType, emailVariant,
                coverSubject, letter.toString(), topSkills,
                linkedinDraft, linkedinDraft.length(), linkedinCharLimit,
                emailSubject, email.toString(), checklist,
                stories, questions, screeningTips, gapNotes, questionsToAsk,
                List.of(), "java-deterministic (0 AI)", Instant.now().toString()
        );
    }

    private OutreachPack generateWithAi(
            MasterCV cv,
            EvaluationResult evaluation,
            UserProfile profile,
            TailoredCV tailoredCv,
            SkillGapReport skillGap,
            String contactType,
            String emailVariant,
            String tone,
            String whyCompany,
            int linkedinCharLimit,
            String aiProvider,
            String aiKey,
            String aiModel
    ) {
        String systemPrompt = """
                You are an expert career coach executing CareerPilot Step 5 (aligned with career-ops cover, contacto, email, and interview-prep modes).
                Return strictly valid JSON (no markdown fences).
                MANDATORY NON-FABRICATION & VOICE RULES:
                - NEVER invent companies, job titles, dates, degrees, projects, or numeric metrics absent from Master CV.
                - NEVER claim or imply the candidate already uses any skill in CONFIRMED SKILL GAPS; frame gaps honestly if discussed.
                - LinkedIn note: 3 sentences tailored to contactType, strictly <= %d characters, NO phone number, NO "I'm passionate about...".
                - No corporate buzzwords (synergize, rockstar, ninja, thought leader, delve, tapestry).
                - Application email: draft-only, include concise fit bullets and signature.
                - Interview prep: concrete STAR+R stories rooted ONLY in real experience/projects from Master CV.

                EXACT JSON OUTPUT SCHEMA:
                {
                  "coverLetterSubject": "...",
                  "coverLetterBody": "...",
                  "mirroredKeywords": ["..."],
                  "linkedinNote": "...",
                  "emailSubject": "...",
                  "emailBody": "...",
                  "starStories": [
                    {
                      "title": "...",
                      "requirementMatched": "...",
                      "situation": "...",
                      "task": "...",
                      "action": "...",
                      "result": "...",
                      "reflection": "..."
                    }
                  ],
                  "interviewQuestions": [
                    {
                      "round": "Recruiter Screen | Hiring Manager | Technical Panel",
                      "question": "...",
                      "focusArea": "...",
                      "suggestedAngle": "..."
                    }
                  ],
                  "recruiterScreeningTips": ["..."],
                  "gapFramingNotes": ["..."],
                  "questionsToAsk": ["..."]
                }
                """.formatted(linkedinCharLimit);

        String role = nonBlank(evaluation.jd().title(), "Target Role");
        String company = nonBlank(evaluation.jd().company(), "Company");
        String jdText = hasText(evaluation.jd().sanitizedText()) ? evaluation.jd().sanitizedText() : nonBlank(evaluation.jd().rawText(), "");
        if (jdText.length() > 3500) jdText = jdText.substring(0, 3500) + "\n...[truncated]";

        String banned = (profile != null && profile.bannedAiPhrases() != null && !profile.bannedAiPhrases().isEmpty())
                ? String.join(", ", profile.bannedAiPhrases())
                : String.join(", ", DEFAULT_BANNED_PHRASES);

        String userPrompt;
        try {
            userPrompt = """
                    TARGET ROLE: %s at %s
                    TONE PREFERENCE: %s
                    CONTACT TYPE FOR LINKEDIN NOTE: %s (strict limit: %d characters)
                    EMAIL VARIANT: %s
                    USER ANGLE / WHY COMPANY: %s
                    BANNED PHRASES: %s
                    WORK AUTH / NOTICE PERIOD: auth=%s, noticeDays=%s

                    SKILL GAP BUCKETS:
                    - existing: %s
                    - supportedByResume: %s
                    - gap (NEVER CLAIM): %s

                    SANITIZED JD:
                    %s

                    TAILORED CV (if already generated, else null):
                    %s

                    VERIFIED MASTER CV:
                    %s
                    """.formatted(
                    role, company, tone, contactType, linkedinCharLimit, emailVariant,
                    nonBlank(whyCompany, "Focus on strongest technical & project alignment from Master CV."),
                    banned,
                    profile != null ? nonBlank(profile.workAuthorization(), "unspecified") : "unspecified",
                    profile != null && profile.noticePeriodDays() != null ? profile.noticePeriodDays() : "unspecified",
                    String.join(", ", skillGap.existing()),
                    String.join(", ", skillGap.supportedByResume()),
                    String.join(", ", skillGap.gap()),
                    jdText,
                    tailoredCv != null ? objectMapper.writeValueAsString(tailoredCv) : "null",
                    objectMapper.writeValueAsString(cv)
            );
        } catch (Exception ex) {
            throw new IllegalStateException("Failed to serialize context for outreach generation", ex);
        }

        AiResult res = aiGateway.generateJson(systemPrompt, userPrompt, 0.35, aiProvider, aiKey, aiModel);
        JsonNode root = EvaluationService.parseJsonLenient(objectMapper, res.text());

        String coverSubject = nonBlank(root.path("coverLetterSubject").asText(""), "Application for " + role + " — " + nonBlank(cv.fullName(), "Candidate"));
        String coverBody = root.path("coverLetterBody").asText("");
        List<String> mirrored = extractStrings(root.path("mirroredKeywords"));
        String linkedin = root.path("linkedinNote").asText("");
        String emailSubject = nonBlank(root.path("emailSubject").asText(""), "Application: " + role + " at " + company);
        String emailBody = root.path("emailBody").asText("");

        List<StarStory> stories = new ArrayList<>();
        for (JsonNode n : root.path("starStories")) {
            String title = n.path("title").asText("").trim();
            if (title.isEmpty()) continue;
            stories.add(new StarStory(
                    title,
                    n.path("requirementMatched").asText(""),
                    n.path("situation").asText(""),
                    n.path("task").asText(""),
                    n.path("action").asText(""),
                    n.path("result").asText(""),
                    n.path("reflection").asText("")
            ));
        }

        List<InterviewQuestion> questions = new ArrayList<>();
        for (JsonNode n : root.path("interviewQuestions")) {
            String q = n.path("question").asText("").trim();
            if (q.isEmpty()) continue;
            questions.add(new InterviewQuestion(
                    n.path("round").asText("Technical Panel"),
                    q,
                    n.path("focusArea").asText(""),
                    n.path("suggestedAngle").asText("")
            ));
        }

        List<String> screeningTips = extractStrings(root.path("recruiterScreeningTips"));
        List<String> gapNotes = extractStrings(root.path("gapFramingNotes"));
        List<String> questionsToAsk = extractStrings(root.path("questionsToAsk"));

        return new OutreachPack(
                evaluation.id(), company, role, contactType, emailVariant,
                coverSubject, coverBody, mirrored,
                linkedin, linkedin.length(), linkedinCharLimit,
                emailSubject, emailBody, buildAttachmentChecklist(cv, role, company),
                stories, questions, screeningTips, gapNotes, questionsToAsk,
                List.of(), res.provider() + " (" + res.model() + ")", Instant.now().toString()
        );
    }

    private OutreachPack applyGuardrails(
            OutreachPack pack,
            MasterCV cv,
            UserProfile profile,
            EvaluationResult evaluation
    ) {
        List<String> warnings = new ArrayList<>();

        // 1. LinkedIn phone check + char limit trim (per career-ops contacto.md)
        String linkedin = pack.linkedinNote() == null ? "" : pack.linkedinNote().trim();
        if (hasText(cv.phone()) && linkedin.contains(cv.phone().trim())) {
            linkedin = linkedin.replace(cv.phone().trim(), "").replaceAll("\\s{2,}", " ").trim();
            warnings.add("Removed phone number from LinkedIn note (contacto rule).");
        }
        if (linkedin.length() > pack.linkedinCharLimit()) {
            warnings.add("LinkedIn note exceeded " + pack.linkedinCharLimit() + " chars (" + linkedin.length() + "); trimmed cleanly.");
            linkedin = trimToCharLimit(linkedin, pack.linkedinCharLimit());
        }

        // 2. Banned AI phrase scan across coverLetter + linkedin + email
        Set<String> banned = new LinkedHashSet<>(DEFAULT_BANNED_PHRASES);
        if (profile != null && profile.bannedAiPhrases() != null) {
            for (String b : profile.bannedAiPhrases()) {
                if (hasText(b)) banned.add(b.trim().toLowerCase(Locale.ROOT));
            }
        }
        String candidateProse = (pack.coverLetterBody() + "\n" + linkedin + "\n" + pack.emailBody()).toLowerCase(Locale.ROOT);
        for (String phrase : banned) {
            if (candidateProse.contains(phrase)) {
                warnings.add("Contains banned/generic phrase '" + phrase + "' — consider editing before sending.");
            }
        }

        // 3. Ungrounded number check against MasterCV + JD/Profile context
        Set<String> knownNumbers = collectGroundedNumbers(cv, profile);
        String outreachNumbersText = pack.coverLetterBody() + "\n" + pack.emailBody() + "\n" + linkedin;
        Matcher nm = NUMBER_TOKEN.matcher(outreachNumbersText);
        while (nm.find()) {
            String tok = nm.group().toLowerCase(Locale.ROOT);
            if (tok.matches("(19|20)\\d{2}") || "90".equals(tok) || "1".equals(tok) || "2".equals(tok) || "3".equals(tok)) continue;
            if (!knownNumbers.contains(tok)) {
                warnings.add("Metric/number '" + nm.group() + "' in outreach draft is not in Master CV — verify before sending.");
            }
        }

        return new OutreachPack(
                pack.evaluationId(), pack.targetCompany(), pack.targetRole(),
                pack.contactType(), pack.emailVariant(),
                pack.coverLetterSubject(), pack.coverLetterBody(), pack.mirroredKeywords(),
                linkedin, linkedin.length(), pack.linkedinCharLimit(),
                pack.emailSubject(), pack.emailBody(), pack.attachmentChecklist(),
                pack.starStories(), pack.interviewQuestions(),
                pack.recruiterScreeningTips(), pack.gapFramingNotes(), pack.questionsToAsk(),
                List.copyOf(warnings), pack.providerUsed(), pack.generatedAt()
        );
    }

    private static List<StarStory> buildDeterministicStories(MasterCV cv, List<String> topSkills) {
        List<StarStory> stories = new ArrayList<>();
        String skillLabel = topSkills.isEmpty() ? "Core Stack" : String.join(", ", topSkills.stream().limit(3).toList());
        if (cv.experience() != null && !cv.experience().isEmpty()) {
            WorkExperience exp = cv.experience().get(0);
            String firstBullet = (exp.bullets() != null && !exp.bullets().isEmpty()) ? exp.bullets().get(0) : "";
            stories.add(new StarStory(
                    exp.role() + " at " + exp.company(),
                    skillLabel,
                    "During my role as " + exp.role() + " at " + exp.company() + (hasText(exp.dates()) ? " (" + exp.dates() + ")" : ""),
                    "Deliver reliable technical outcomes aligned with team priorities.",
                    firstBullet.isBlank() ? "Implemented production deliverables using verified project stack." : firstBullet,
                    "Shipped verified deliverables documented on CV.",
                    "Clarify tradeoffs made, edge cases caught early, and what you would optimize next."
            ));
        }
        if (cv.projects() != null && !cv.projects().isEmpty()) {
            ProjectEntry proj = cv.projects().get(0);
            String bullet = (proj.bullets() != null && !proj.bullets().isEmpty()) ? proj.bullets().get(0) : proj.description();
            stories.add(new StarStory(
                    "Project: " + proj.name(),
                    proj.tech() != null && !proj.tech().isEmpty() ? String.join(", ", proj.tech()) : skillLabel,
                    "Built " + proj.name() + " to solve a concrete engineering problem end-to-end.",
                    "Design, implement, and test core architecture cleanly.",
                    hasText(bullet) ? bullet : "Built end-to-end features using verified stack.",
                    "Delivered working project with testable components.",
                    "Be ready to explain data flow, debugging steps, and scaling bottlenecks."
            ));
        }
        return stories;
    }

    private static List<InterviewQuestion> buildDeterministicQuestions(
            String role,
            String company,
            List<String> topSkills,
            SkillGapReport gap
    ) {
        List<InterviewQuestion> out = new ArrayList<>();
        out.add(new InterviewQuestion(
                "Recruiter Screen",
                "Walk me through your background and why the " + role + " role at " + company + " fits your goals.",
                "Role alignment & availability",
                "Lead with your verified strengths (" + (topSkills.isEmpty() ? "core stack" : String.join(", ", topSkills.stream().limit(3).toList())) + "), concrete project proof, and clear notice period."
        ));
        if (!topSkills.isEmpty()) {
            out.add(new InterviewQuestion(
                    "Technical Panel",
                    "Tell me about a production challenge or design decision involving " + topSkills.get(0) + ".",
                    topSkills.get(0),
                    "Pick a concrete bug, performance bottleneck, or schema/API tradeoff directly from your Master CV."
            ));
        }
        if (gap.gap() != null && !gap.gap().isEmpty()) {
            String missing = gap.gap().get(0);
            out.add(new InterviewQuestion(
                    "Hiring Manager",
                    "This role uses " + missing + ". How would you approach ramping up if you haven't used it deeply yet?",
                    "Gap handling (" + missing + ")",
                    "Acknowledge honestly without bluffing, map it to your closest verified fundamentals, and share how you'd learn it in week 1."
            ));
        }
        return out;
    }

    private static List<String> buildScreeningTips(UserProfile profile, EvaluationResult evaluation) {
        List<String> tips = new ArrayList<>();
        if (profile != null && hasText(profile.workAuthorization())) {
            tips.add("Work authorization: " + profile.workAuthorization());
        }
        if (profile != null && profile.noticePeriodDays() != null) {
            tips.add("Availability / notice period: " + profile.noticePeriodDays() + " days");
        }
        if (profile != null && profile.minSalary() != null && profile.minSalary().amount() > 0) {
            tips.add("Target compensation floor: " + (long) profile.minSalary().amount() + " " + nonBlank(profile.minSalary().currency(), ""));
        }
        if (evaluation.redFlags() != null && !evaluation.redFlags().isEmpty()) {
            tips.add("Probe these evaluation flags during recruiter screen: " + String.join("; ", evaluation.redFlags()));
        }
        if (tips.isEmpty()) {
            tips.add("Keep your 60-second intro crisp: current stack, strongest metric/project, and why this role.");
        }
        return tips;
    }

    private static List<String> buildGapFramingNotes(SkillGapReport skillGap, List<String> matched) {
        List<String> notes = new ArrayList<>();
        if (skillGap.supportedByResume() != null && !skillGap.supportedByResume().isEmpty()) {
            notes.add("Emphasize in answers (already proven in prose): " + String.join(", ", skillGap.supportedByResume()));
        }
        if (skillGap.gap() != null && !skillGap.gap().isEmpty()) {
            notes.add("Confirmed gaps (do not claim; frame around "
                    + (matched.isEmpty() ? "transferable fundamentals" : matched.get(0)) + "): "
                    + String.join(", ", skillGap.gap()));
        }
        return notes;
    }

    private static List<String> buildAttachmentChecklist(MasterCV cv, String role, String company) {
        String cleanCompany = company.toLowerCase(Locale.ROOT).replaceAll("[^a-z0-9]+", "-").replaceAll("(^-|-$)", "");
        List<String> items = new ArrayList<>();
        items.add("Tailored CV PDF (export via Drafts -> Preview / Print PDF for " + cleanCompany + ")");
        items.add("Verify email subject matches: " + role);
        if (cv.links() != null && hasText(cv.links().github())) {
            items.add("Confirm GitHub profile/repo links are public: " + cv.links().github());
        }
        return items;
    }

    private static Set<String> collectGroundedNumbers(MasterCV cv, UserProfile profile) {
        Set<String> set = new HashSet<>();
        StringBuilder sb = new StringBuilder();
        if (cv.rawText() != null) sb.append(cv.rawText()).append(' ');
        if (cv.summary() != null) sb.append(cv.summary()).append(' ');
        if (cv.experience() != null) {
            for (WorkExperience e : cv.experience()) {
                if (e.bullets() != null) sb.append(String.join(" ", e.bullets())).append(' ');
            }
        }
        if (cv.projects() != null) {
            for (ProjectEntry p : cv.projects()) {
                if (p.bullets() != null) sb.append(String.join(" ", p.bullets())).append(' ');
            }
        }
        if (profile != null && profile.noticePeriodDays() != null) {
            set.add(String.valueOf(profile.noticePeriodDays()));
        }
        Matcher m = NUMBER_TOKEN.matcher(sb.toString());
        while (m.find()) {
            set.add(m.group().toLowerCase(Locale.ROOT));
        }
        return set;
    }

    static String trimToCharLimit(String text, int maxChars) {
        if (text == null) return "";
        String cleaned = text.replaceAll("\\s+", " ").trim();
        if (cleaned.length() <= maxChars) return cleaned;
        String slice = cleaned.substring(0, Math.max(0, maxChars - 3));
        int lastSpace = slice.lastIndexOf(' ');
        if (lastSpace > maxChars / 2) {
            slice = slice.substring(0, lastSpace);
        }
        return slice.replaceAll("[,;:\\s]+$", "") + "...";
    }

    private static String normalizeContactType(String type) {
        if (type == null) return "recruiter";
        return switch (type.trim().toLowerCase(Locale.ROOT)) {
            case "hiring_manager", "hiring manager", "hm" -> "hiring_manager";
            case "peer", "team_peer" -> "peer";
            case "referral", "internal_referral" -> "referral";
            default -> "recruiter";
        };
    }

    private static String normalizeEmailVariant(String variant) {
        if (variant == null) return "hr_application";
        return switch (variant.trim().toLowerCase(Locale.ROOT)) {
            case "referral_request", "referral" -> "referral_request";
            case "cold_application", "cold" -> "cold_application";
            default -> "hr_application";
        };
    }

    private static String pickTopProofLine(MasterCV cv) {
        if (cv.experience() != null) {
            for (WorkExperience e : cv.experience()) {
                if (e.bullets() != null && !e.bullets().isEmpty()) {
                    return e.bullets().get(0);
                }
            }
        }
        if (cv.projects() != null) {
            for (ProjectEntry p : cv.projects()) {
                if (p.bullets() != null && !p.bullets().isEmpty()) {
                    return p.name() + " — " + p.bullets().get(0);
                }
            }
        }
        return "";
    }

    private static String buildAvailabilitySentence(UserProfile profile) {
        if (profile == null) return "";
        List<String> parts = new ArrayList<>();
        if (hasText(profile.workAuthorization())) parts.add("Work authorization: " + profile.workAuthorization());
        if (profile.noticePeriodDays() != null) parts.add("Notice period: " + profile.noticePeriodDays() + " days");
        return parts.isEmpty() ? "" : String.join(" | ", parts) + ".";
    }

    private static List<String> extractStrings(JsonNode node) {
        if (node == null || !node.isArray()) return List.of();
        List<String> out = new ArrayList<>();
        for (JsonNode n : node) {
            String s = n.asText("").trim();
            if (!s.isEmpty()) out.add(s);
        }
        return out;
    }

    private static boolean hasText(String s) {
        return s != null && !s.isBlank();
    }

    private static String nonBlank(String s, String fallback) {
        return hasText(s) ? s.trim() : fallback;
    }
}
