package io.careerpilot.service;

import io.careerpilot.model.Models.*;
import org.springframework.stereotype.Service;

import java.util.*;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Deterministic anti-fabrication verifier comparing a TailoredCV against MasterCV
 * and UserProfile constraints. Mirrors career-ops's non-fabrication invariant:
 * - Company names, role titles, and dates must match MasterCV (errors).
 * - Quantified numeric claims in tailored text must appear in MasterCV (warnings).
 * - Tailored skills/keywords not present anywhere in MasterCV are flagged (warnings).
 * - Banned AI fluff phrases from UserProfile are flagged (warnings).
 */
@Service
public class CvFactGuard {

    private static final Pattern NUMBER_TOKEN = Pattern.compile("(?<!\\w)\\d+(?:[.,]\\d+)?(?:%|[kKmMbBxX+])?(?!\\w)");
    private static final Pattern NON_ALNUM = Pattern.compile("[^a-z0-9]+");

    private static final List<String> DEFAULT_BANNED_PHRASES = List.of(
            "synergize", "synergies", "thought leader", "rockstar", "ninja", "guru",
            "results-driven", "dynamic self-starter", "move the needle", "think outside the box"
    );

    public FactCheckReport verify(TailoredCV tailored, MasterCV master, UserProfile profile) {
        List<FactCheckWarning> warnings = new ArrayList<>();
        if (tailored == null || master == null) {
            warnings.add(new FactCheckWarning("error", "cv", "Both master CV and tailored CV are required for verification."));
            return new FactCheckReport(false, warnings);
        }

        // 1. Identity check
        if (!normalizedEquals(tailored.fullName(), master.fullName())) {
            warnings.add(new FactCheckWarning("error", "fullName",
                    "Name changed from master CV ('" + safe(master.fullName()) + "' vs '" + safe(tailored.fullName()) + "')."));
        }

        // 2. Work experience anchor checks (company, role, dates)
        List<WorkExperience> masterExp = master.experience() != null ? master.experience() : List.of();
        List<WorkExperience> tailoredExp = tailored.experience() != null ? tailored.experience() : List.of();

        if (!masterExp.isEmpty() && tailoredExp.size() > masterExp.size()) {
            warnings.add(new FactCheckWarning("error", "experience",
                    "Tailored CV contains more work experience entries (" + tailoredExp.size()
                            + ") than master CV (" + masterExp.size() + ")."));
        }

        Map<String, WorkExperience> masterById = new HashMap<>();
        for (WorkExperience exp : masterExp) {
            if (exp.id() != null && !exp.id().isBlank()) {
                masterById.put(exp.id(), exp);
            }
        }

        Set<String> masterNumbers = collectMasterNumbers(master);
        String masterCorpusLower = buildMasterCorpus(master).toLowerCase(Locale.ROOT);

        for (int i = 0; i < tailoredExp.size(); i++) {
            WorkExperience tExp = tailoredExp.get(i);
            WorkExperience mExp = findMatchingMasterExperience(tExp, masterById, masterExp, i);
            String prefix = "experience[" + i + "]";

            if (mExp == null) {
                warnings.add(new FactCheckWarning("error", prefix,
                        "Unverified experience entry: '" + safe(tExp.role()) + "' at '" + safe(tExp.company()) + "' not found in master CV."));
                continue;
            }

            if (!normalizedEquals(tExp.company(), mExp.company())) {
                warnings.add(new FactCheckWarning("error", prefix + ".company",
                        "Company mismatch: tailored '" + safe(tExp.company()) + "' vs master '" + safe(mExp.company()) + "'."));
            }
            if (!normalizedEquals(tExp.role(), mExp.role())) {
                warnings.add(new FactCheckWarning("error", prefix + ".role",
                        "Job title drift detected: tailored '" + safe(tExp.role()) + "' vs master '" + safe(mExp.role()) + "'."));
            }
            if (hasNonBlank(mExp.dates()) && !normalizedEquals(tExp.dates(), mExp.dates())) {
                warnings.add(new FactCheckWarning("error", prefix + ".dates",
                        "Dates mismatch: tailored '" + safe(tExp.dates()) + "' vs master '" + safe(mExp.dates()) + "'."));
            }

            checkNumbersGrounded(tExp.bullets(), masterNumbers, prefix + ".bullets", warnings);
            checkBannedPhrases(String.join(" ", safeList(tExp.bullets())), profile, prefix + ".bullets", warnings);
        }

        // 3. Summary checks (numbers, banned phrases, locked section check)
        if (isSectionLocked(profile, "summary")
                && hasNonBlank(master.summary())
                && !safe(tailored.summary()).trim().equals(safe(master.summary()).trim())) {
            warnings.add(new FactCheckWarning("warning", "summary",
                    "Summary was modified even though 'summary' is listed in your locked sections."));
        }
        checkNumbersGrounded(List.of(safe(tailored.summary())), masterNumbers, "summary", warnings);
        checkBannedPhrases(safe(tailored.summary()), profile, "summary", warnings);

        // 4. Skills grounding check
        if (tailored.skills() != null) {
            for (SkillGroup group : tailored.skills()) {
                for (String item : safeList(group.items())) {
                    String trimmed = item.trim();
                    if (trimmed.isEmpty()) continue;
                    if (!masterCorpusLower.contains(trimmed.toLowerCase(Locale.ROOT))) {
                        warnings.add(new FactCheckWarning("warning", "skills",
                                "Skill '" + trimmed + "' was not found verbatim in your master CV — confirm you own it before exporting."));
                    }
                }
            }
        }

        // 5. Projects number check
        if (tailored.projects() != null) {
            for (int i = 0; i < tailored.projects().size(); i++) {
                ProjectEntry proj = tailored.projects().get(i);
                checkNumbersGrounded(proj.bullets(), masterNumbers, "projects[" + i + "].bullets", warnings);
            }
        }

        boolean passed = warnings.stream().noneMatch(w -> "error".equalsIgnoreCase(w.severity()));
        return new FactCheckReport(passed, warnings);
    }

    private static WorkExperience findMatchingMasterExperience(
            WorkExperience tExp,
            Map<String, WorkExperience> masterById,
            List<WorkExperience> masterExp,
            int index
    ) {
        if (tExp.id() != null && masterById.containsKey(tExp.id())) {
            return masterById.get(tExp.id());
        }
        for (WorkExperience candidate : masterExp) {
            if (normalizedEquals(tExp.company(), candidate.company())
                    && normalizedEquals(tExp.role(), candidate.role())) {
                return candidate;
            }
        }
        if (index < masterExp.size()) {
            return masterExp.get(index);
        }
        return null;
    }

    private static void checkNumbersGrounded(
            List<String> lines,
            Set<String> masterNumbers,
            String field,
            List<FactCheckWarning> warnings
    ) {
        if (lines == null) return;
        for (String line : lines) {
            if (line == null || line.isBlank()) continue;
            Matcher m = NUMBER_TOKEN.matcher(line);
            while (m.find()) {
                String token = m.group().toLowerCase(Locale.ROOT);
                // Ignore common 4-digit years when master CV text may store dates separately
                if (token.matches("(19|20)\\d{2}")) continue;
                if (!masterNumbers.contains(token)) {
                    warnings.add(new FactCheckWarning("warning", field,
                            "Metric/number '" + m.group() + "' does not appear in your master CV — verify before sending."));
                }
            }
        }
    }

    private static void checkBannedPhrases(
            String text,
            UserProfile profile,
            String field,
            List<FactCheckWarning> warnings
    ) {
        if (text == null || text.isBlank()) return;
        String lower = text.toLowerCase(Locale.ROOT);
        Set<String> phrases = new LinkedHashSet<>(DEFAULT_BANNED_PHRASES);
        if (profile != null && profile.bannedAiPhrases() != null) {
            for (String custom : profile.bannedAiPhrases()) {
                if (custom != null && !custom.isBlank()) {
                    phrases.add(custom.trim().toLowerCase(Locale.ROOT));
                }
            }
        }
        for (String phrase : phrases) {
            if (lower.contains(phrase)) {
                warnings.add(new FactCheckWarning("warning", field,
                        "Contains generic/banned AI phrase '" + phrase + "'."));
            }
        }
    }

    private static Set<String> collectMasterNumbers(MasterCV master) {
        Set<String> numbers = new HashSet<>();
        String corpus = buildMasterCorpus(master);
        Matcher m = NUMBER_TOKEN.matcher(corpus);
        while (m.find()) {
            numbers.add(m.group().toLowerCase(Locale.ROOT));
        }
        return numbers;
    }

    private static String buildMasterCorpus(MasterCV master) {
        StringBuilder sb = new StringBuilder();
        sb.append(safe(master.summary())).append('\n');
        sb.append(safe(master.rawText())).append('\n');
        if (master.experience() != null) {
            for (WorkExperience e : master.experience()) {
                sb.append(safe(e.company())).append(' ').append(safe(e.role())).append(' ').append(safe(e.dates())).append('\n');
                for (String b : safeList(e.bullets())) sb.append(b).append('\n');
            }
        }
        if (master.projects() != null) {
            for (ProjectEntry p : master.projects()) {
                sb.append(safe(p.name())).append(' ').append(safe(p.description())).append('\n');
                for (String t : safeList(p.tech())) sb.append(t).append(' ');
                for (String b : safeList(p.bullets())) sb.append(b).append('\n');
            }
        }
        if (master.education() != null) {
            for (EducationEntry ed : master.education()) {
                sb.append(safe(ed.institution())).append(' ').append(safe(ed.degree())).append(' ').append(safe(ed.dates())).append('\n');
            }
        }
        if (master.skills() != null) {
            for (SkillGroup g : master.skills()) {
                sb.append(safe(g.category())).append(' ');
                for (String item : safeList(g.items())) sb.append(item).append(' ');
            }
        }
        return sb.toString();
    }

    private static boolean isSectionLocked(UserProfile profile, String section) {
        if (profile == null || profile.lockedSections() == null) return false;
        return profile.lockedSections().stream().anyMatch(s -> section.equalsIgnoreCase(safe(s).trim()));
    }

    private static boolean normalizedEquals(String a, String b) {
        return normalize(a).equals(normalize(b));
    }

    private static String normalize(String s) {
        if (s == null) return "";
        return NON_ALNUM.matcher(s.toLowerCase(Locale.ROOT)).replaceAll(" ").trim();
    }

    private static boolean hasNonBlank(String s) {
        return s != null && !s.isBlank();
    }

    private static String safe(String s) {
        return s == null ? "" : s;
    }

    private static List<String> safeList(List<String> list) {
        return list == null ? List.of() : list;
    }
}
