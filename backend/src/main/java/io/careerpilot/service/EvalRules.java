package io.careerpilot.service;

import io.careerpilot.model.Models.*;
import org.springframework.stereotype.Service;

import java.time.Instant;
import java.util.*;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

@Service
public class EvalRules {

    private static final Pattern FREE_EMAIL_RE = Pattern.compile(
            "[A-Z0-9._%+-]+@(?:gmail\\.com|yahoo\\.com|hotmail\\.com|outlook\\.com|proton\\.me|protonmail\\.com)\\b",
            Pattern.CASE_INSENSITIVE
    );

    private record FlagRule(Pattern pattern, String message) {}

    private static final List<FlagRule> STATIC_RED_FLAG_PATTERNS = List.of(
            new FlagRule(Pattern.compile("\\b(?:registration\\s+fee|application\\s+fee|security\\s+deposit|pay\\s+for\\s+training|training\\s+fee|laptop\\s+deposit)\\b", Pattern.CASE_INSENSITIVE),
                    "Mentions candidate fees/deposits — high scam risk."),
            new FlagRule(Pattern.compile("\\b(?:employment\\s+bond|service\\s+bond|cheque\\s+submission|submit\\s+original\\s+(?:documents|certificates|passport))\\b", Pattern.CASE_INSENSITIVE),
                    "Mentions restrictive service bond or original document submission."),
            new FlagRule(Pattern.compile("\\b(?:telegram|whatsapp)\\s+(?:only|hr|interview)\\b", Pattern.CASE_INSENSITIVE),
                    "Requests Telegram/WhatsApp-only recruitment contact."),
            new FlagRule(Pattern.compile("\\b(?:unpaid\\s+trial|unpaid\\s+internship|commission\\s+only|100%\\s+commission)\\b", Pattern.CASE_INSENSITIVE),
                    "Unpaid trial or commission-only compensation structure."),
            new FlagRule(Pattern.compile("\\b(?:crypto\\s+wallet|send\\s+usdt|buy\\s+equipment\\s+from\\s+our\\s+vendor)\\b", Pattern.CASE_INSENSITIVE),
                    "Suspicious payment/equipment-purchase language detected.")
    );

    private final SkillExtractor skillExtractor;

    public EvalRules(SkillExtractor skillExtractor) {
        this.skillExtractor = skillExtractor;
    }

    public Set<String> collectMasterCvSkills(MasterCV cv) {
        if (cv == null) return Set.of();
        List<String> parts = new ArrayList<>();
        if (cv.summary() != null) parts.add(cv.summary());
        if (cv.skills() != null) {
            for (SkillGroup g : cv.skills()) {
                if (g.category() != null) parts.add(g.category());
                if (g.items() != null) parts.addAll(g.items());
            }
        }
        if (cv.experience() != null) {
            for (WorkExperience e : cv.experience()) {
                if (e.role() != null) parts.add(e.role());
                if (e.bullets() != null) parts.addAll(e.bullets());
            }
        }
        if (cv.projects() != null) {
            for (ProjectEntry p : cv.projects()) {
                if (p.name() != null) parts.add(p.name());
                if (p.description() != null) parts.add(p.description());
                if (p.tech() != null) parts.addAll(p.tech());
                if (p.bullets() != null) parts.addAll(p.bullets());
            }
        }

        Set<String> all = new LinkedHashSet<>(skillExtractor.extractSkills(String.join("\n", parts)));
        if (cv.skills() != null) {
            for (SkillGroup g : cv.skills()) {
                if (g.items() != null) {
                    for (String item : g.items()) {
                        if (item != null && !item.isBlank()) all.add(item.trim());
                    }
                }
            }
        }
        return all;
    }

    public List<String> detectStaticRedFlags(ExtractedJD jd, UserProfile profile) {
        Set<String> flags = new LinkedHashSet<>();
        String text = jd.sanitizedText() != null ? jd.sanitizedText() : "";

        if (jd.isLikelyClosed()) {
            flags.add("Posting contains closed/expired wording.");
        }
        if (jd.injectionWarnings() != null) {
            boolean hasTamperingSignal = jd.injectionWarnings().stream()
                    .filter(Objects::nonNull)
                    .anyMatch(w -> !w.startsWith("Stripped "));
            if (hasTamperingSignal) {
                flags.add("Posting contained suspicious Unicode tampering or AI-targeted instruction lines.");
            }
        }

        Matcher freeEmail = FREE_EMAIL_RE.matcher(text);
        if (freeEmail.find()) {
            flags.add("Uses personal email (" + freeEmail.group() + ") instead of a corporate domain.");
        }

        for (FlagRule rule : STATIC_RED_FLAG_PATTERNS) {
            if (rule.pattern().matcher(text).find()) {
                flags.add(rule.message());
            }
        }

        if (profile != null && profile.dealbreakers() != null) {
            String lower = text.toLowerCase(Locale.ROOT);
            for (String dealbreaker : profile.dealbreakers()) {
                if (dealbreaker != null && !dealbreaker.isBlank()
                        && lower.contains(dealbreaker.trim().toLowerCase(Locale.ROOT))) {
                    flags.add("Matches your dealbreaker: \"" + dealbreaker.trim() + "\".");
                }
            }
        }

        return List.copyOf(flags);
    }

    public EvaluationResult evaluateDeterministically(ExtractedJD jd, MasterCV cv, UserProfile profile) {
        Set<String> cvSkills = collectMasterCvSkills(cv);
        Set<String> cvSkillsLower = new HashSet<>();
        for (String s : cvSkills) {
            cvSkillsLower.add(s.toLowerCase(Locale.ROOT));
        }

        List<String> jdSkills = skillExtractor.extractSkills(jd.sanitizedText());
        List<String> matched = new ArrayList<>();
        List<String> missing = new ArrayList<>();

        for (String skill : jdSkills) {
            if (cvSkillsLower.contains(skill.toLowerCase(Locale.ROOT))) {
                matched.add(skill);
            } else {
                missing.add(skill);
            }
        }

        List<WeightedRequirement> reqs = new ArrayList<>();
        for (String s : matched) {
            reqs.add(new WeightedRequirement(s, "high", "explicit_in_jd", "matched", "Present in your Master CV."));
        }
        for (String s : missing) {
            reqs.add(new WeightedRequirement(s, "high", "explicit_in_jd", "missing", "Not found in your Master CV."));
        }

        double ratio = jdSkills.isEmpty() ? 0.5 : (double) matched.size() / jdSkills.size();
        double cvMatch = ScoreAction.clampScore(1.5 + ratio * 3.5);

        String titleLower = jd.title() == null ? "" : jd.title().toLowerCase(Locale.ROOT);
        boolean roleHit = profile != null && profile.targetRoles() != null && profile.targetRoles().stream()
                .filter(Objects::nonNull)
                .map(String::trim)
                .filter(s -> !s.isEmpty())
                .anyMatch(r -> titleLower.contains(r.toLowerCase(Locale.ROOT)));
        double roleAlignment = roleHit ? 4.5 : 3.5;

        List<String> redFlags = detectStaticRedFlags(jd, profile);
        double redFlagDeductions = ScoreAction.clampScore(Math.max(1.0, 5.0 - redFlags.size() * 1.1));
        double rawGlobal = cvMatch * 0.55 + roleAlignment * 0.25 + redFlagDeductions * 0.20;
        double globalScore = ScoreAction.clampScore(jd.isLikelyClosed() ? Math.min(rawGlobal, 2.5) : rawGlobal);

        String summary = jdSkills.isEmpty()
                ? "No standard tech/domain tokens detected for quick scoring; run AI evaluation for semantic analysis."
                : String.format("Quick keyword check matched %d/%d detected skills (%d missing) with %d static red flag(s).",
                        matched.size(), jdSkills.size(), missing.size(), redFlags.size());

        return new EvaluationResult(
                UUID.randomUUID().toString(),
                jd,
                globalScore,
                ScoreAction.decisionForScore(globalScore),
                new Dimensions(cvMatch, roleAlignment, 3.0, 3.5, redFlagDeductions),
                List.copyOf(reqs),
                List.copyOf(missing),
                redFlags,
                summary,
                Instant.now().toString(),
                "java-deterministic (no AI)"
        );
    }
}
