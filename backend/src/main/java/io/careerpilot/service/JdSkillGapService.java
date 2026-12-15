package io.careerpilot.service;

import io.careerpilot.model.Models.*;
import org.springframework.stereotype.Service;

import java.util.*;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Zero-LLM 3-bucket JD skill-gap classifier and post-tailor ATS keyword coverage
 * checker ported from career-ops (MIT) `jd-skill-gap.mjs` and `keyword-match.mjs`.
 *
 * Classifies extracted JD skills against MasterCV into:
 * - existing: already explicitly listed in MasterCV.skills
 * - supportedByResume: not listed in MasterCV.skills, but proven in Experience / Projects / Summary
 * - gap: not found anywhere in MasterCV (must never be fabricated)
 */
@Service
public class JdSkillGapService {

    private static final Pattern REQUIREMENT_HEADER_RE = Pattern.compile(
            "^#{0,6}\\s*(?:"
                    + "(?:(?:basic|minimum|key|core|job|role|position|technical|essential|desired|desirable|additional|mandatory|general|specific|candidate|professional|education(?:al)?)\\s+){1,2}(?:requirement|qualification)s?"
                    + "|(?:what (?:we(?:'|’)re looking for|you(?:'|’)ll bring|you bring|you need)|who you are|you(?:'|’)ll fit|you have|requirements|qualifications|must have|nice to have|required skills|preferred skills|technical skills|skills(?:\\s*&|\\s+and)\\s+abilities)"
                    + ")\\s*[:：]?\\s*$",
            Pattern.CASE_INSENSITIVE
    );

    private static final Pattern NON_REQUIREMENT_HEADER_RE = Pattern.compile(
            "^#{0,6}\\s*(?:about us|about the company|who we are|our mission|benefits|perks|compensation|what we offer|why join|equal opportunity|eeo|application process|how to apply)\\s*[:：]?\\s*$",
            Pattern.CASE_INSENSITIVE
    );

    private final SkillExtractor skillExtractor;

    public JdSkillGapService(SkillExtractor skillExtractor) {
        this.skillExtractor = skillExtractor;
    }

    public SkillGapReport analyze(ExtractedJD jd, EvaluationResult evaluation, MasterCV cv) {
        String jdText = pickJdText(jd, evaluation);
        if (jdText.isBlank()) {
            return new SkillGapReport(
                    List.of(), List.of(), List.of(), List.of(),
                    "empty-jd",
                    "The JD text is empty, so nothing was classified. Scan a job posting first."
            );
        }

        ReqScanResult scan = scanRequirementLines(jdText);
        Set<String> jdSkillsSet = new LinkedHashSet<>();
        if (scan.sawRequirementSection && !scan.requirementText.isBlank()) {
            jdSkillsSet.addAll(skillExtractor.extractSkills(scan.requirementText));
        }

        // Fallback to full sanitized JD + evaluation requirements if explicit header yielded nothing
        if (jdSkillsSet.isEmpty()) {
            jdSkillsSet.addAll(skillExtractor.extractSkills(jdText));
            if (evaluation != null && evaluation.weightedRequirements() != null) {
                for (WeightedRequirement req : evaluation.weightedRequirements()) {
                    if (req.requirement() != null && !req.requirement().isBlank()) {
                        jdSkillsSet.addAll(skillExtractor.extractSkills(req.requirement()));
                    }
                }
            }
            if (evaluation != null && evaluation.missingSkills() != null) {
                for (String s : evaluation.missingSkills()) {
                    String canon = skillExtractor.canonicalize(s);
                    if (!canon.isBlank()) jdSkillsSet.add(canon);
                }
            }
        }

        List<String> jdSkills = new ArrayList<>(jdSkillsSet);
        String lowConfReason = null;
        String lowConfMsg = null;

        if (jdSkills.isEmpty()) {
            if (!scan.sawRequirementSection) {
                lowConfReason = "no-requirements-section";
                lowConfMsg = "No requirements section was recognized in this JD and no clear skill tokens were extracted. Review the full JD before tailoring.";
            } else {
                lowConfReason = "no-skill-candidates";
                lowConfMsg = "A requirements section was scanned, but zero skill tokens were extracted. Read the JD requirements directly before tailoring.";
            }
            return new SkillGapReport(List.of(), List.of(), List.of(), List.of(), lowConfReason, lowConfMsg);
        }

        // Build namedSkills (from MasterCV.skills) vs proseText (from Summary/Experience/Projects/Education)
        Set<String> namedSkillLower = new HashSet<>();
        Set<String> namedSkillCanon = new HashSet<>();
        if (cv != null && cv.skills() != null) {
            for (SkillGroup sg : cv.skills()) {
                if (sg.items() == null) continue;
                for (String item : sg.items()) {
                    if (item == null || item.isBlank()) continue;
                    String trimmed = item.trim();
                    namedSkillLower.add(trimmed.toLowerCase(Locale.ROOT));
                    namedSkillCanon.add(skillExtractor.canonicalize(trimmed).toLowerCase(Locale.ROOT));
                    for (String extracted : skillExtractor.extractSkills(trimmed)) {
                        namedSkillCanon.add(extracted.toLowerCase(Locale.ROOT));
                    }
                }
            }
        }

        String proseText = buildResumeProse(cv);
        Set<String> proseCanon = new HashSet<>();
        for (String s : skillExtractor.extractSkills(proseText)) {
            proseCanon.add(s.toLowerCase(Locale.ROOT));
        }
        String namedSkillsJoined = String.join(" ", namedSkillLower);

        List<String> existing = new ArrayList<>();
        List<String> supportedByResume = new ArrayList<>();
        List<String> gap = new ArrayList<>();

        for (String skill : jdSkills) {
            String canon = skillExtractor.canonicalize(skill);
            String canonLower = canon.toLowerCase(Locale.ROOT);
            boolean isKnown = skillExtractor.extractSkills(skill).stream()
                    .anyMatch(s -> s.equalsIgnoreCase(canon));

            if (isKnown) {
                if (namedSkillCanon.contains(canonLower)) {
                    existing.add(canon);
                } else if (proseCanon.contains(canonLower)) {
                    supportedByResume.add(canon);
                } else {
                    gap.add(canon);
                }
            } else {
                if (namedSkillLower.contains(canonLower) || containsWord(namedSkillsJoined, skill)) {
                    existing.add(skill);
                } else if (containsWord(proseText, skill)) {
                    supportedByResume.add(skill);
                } else {
                    gap.add(skill);
                }
            }
        }

        return new SkillGapReport(
                List.copyOf(existing),
                List.copyOf(supportedByResume),
                List.copyOf(gap),
                List.copyOf(jdSkills),
                lowConfReason,
                lowConfMsg
        );
    }

    public KeywordCoverage measureTailoredCoverage(SkillGapReport gapReport, TailoredCV tailored) {
        if (gapReport == null || gapReport.jdSkills() == null || gapReport.jdSkills().isEmpty() || tailored == null) {
            return new KeywordCoverage(0, List.of(), List.of());
        }
        String tailoredCorpus = buildTailoredCorpus(tailored);
        Set<String> tailoredSkillsLower = new HashSet<>();
        for (String s : skillExtractor.extractSkills(tailoredCorpus)) {
            tailoredSkillsLower.add(s.toLowerCase(Locale.ROOT));
        }
        if (tailored.skills() != null) {
            for (SkillGroup sg : tailored.skills()) {
                if (sg.items() == null) continue;
                for (String item : sg.items()) {
                    if (item == null || item.isBlank()) continue;
                    tailoredSkillsLower.add(item.trim().toLowerCase(Locale.ROOT));
                    tailoredSkillsLower.add(skillExtractor.canonicalize(item.trim()).toLowerCase(Locale.ROOT));
                }
            }
        }

        List<String> matched = new ArrayList<>();
        List<String> missing = new ArrayList<>();
        for (String jdSkill : gapReport.jdSkills()) {
            String canonLower = skillExtractor.canonicalize(jdSkill).toLowerCase(Locale.ROOT);
            if (tailoredSkillsLower.contains(canonLower) || containsWord(tailoredCorpus, jdSkill)) {
                matched.add(jdSkill);
            } else {
                missing.add(jdSkill);
            }
        }
        int total = gapReport.jdSkills().size();
        int percent = total == 0 ? 0 : (int) Math.round((matched.size() * 100.0) / total);
        return new KeywordCoverage(percent, List.copyOf(matched), List.copyOf(missing));
    }

    private record ReqScanResult(boolean sawRequirementSection, String requirementText) {}

    private static ReqScanResult scanRequirementLines(String jdText) {
        boolean sawReq = false;
        boolean inReq = false;
        List<String> reqLines = new ArrayList<>();
        for (String line : jdText.split("\\r?\\n")) {
            String trimmed = line.trim();
            if (trimmed.isEmpty()) continue;
            if (REQUIREMENT_HEADER_RE.matcher(trimmed).matches()) {
                sawReq = true;
                inReq = true;
                continue;
            }
            if (NON_REQUIREMENT_HEADER_RE.matcher(trimmed).matches()) {
                inReq = false;
                continue;
            }
            if (inReq) {
                reqLines.add(trimmed);
            }
        }
        return new ReqScanResult(sawReq, String.join("\n", reqLines));
    }

    private static String pickJdText(ExtractedJD jd, EvaluationResult evaluation) {
        if (jd != null) {
            if (jd.sanitizedText() != null && !jd.sanitizedText().isBlank()) return jd.sanitizedText();
            if (jd.rawText() != null && !jd.rawText().isBlank()) return jd.rawText();
        }
        if (evaluation != null && evaluation.jd() != null) {
            if (evaluation.jd().sanitizedText() != null && !evaluation.jd().sanitizedText().isBlank()) {
                return evaluation.jd().sanitizedText();
            }
            if (evaluation.jd().rawText() != null && !evaluation.jd().rawText().isBlank()) {
                return evaluation.jd().rawText();
            }
        }
        return "";
    }

    private static String buildResumeProse(MasterCV cv) {
        if (cv == null) return "";
        StringBuilder sb = new StringBuilder();
        if (cv.summary() != null) sb.append(cv.summary()).append('\n');
        if (cv.experience() != null) {
            for (WorkExperience exp : cv.experience()) {
                if (exp.role() != null) sb.append(exp.role()).append(' ');
                if (exp.company() != null) sb.append(exp.company()).append('\n');
                if (exp.bullets() != null) {
                    for (String b : exp.bullets()) sb.append(b).append('\n');
                }
            }
        }
        if (cv.projects() != null) {
            for (ProjectEntry p : cv.projects()) {
                if (p.name() != null) sb.append(p.name()).append(' ');
                if (p.description() != null) sb.append(p.description()).append(' ');
                if (p.tech() != null) sb.append(String.join(", ", p.tech())).append(' ');
                if (p.bullets() != null) {
                    for (String b : p.bullets()) sb.append(b).append('\n');
                }
            }
        }
        if (cv.education() != null) {
            for (EducationEntry ed : cv.education()) {
                if (ed.degree() != null) sb.append(ed.degree()).append(' ');
                if (ed.coursework() != null) sb.append(ed.coursework()).append('\n');
            }
        }
        // If structured fields are all empty, fall back to rawText.
        boolean noStructured = (cv.experience() == null || cv.experience().isEmpty())
                && (cv.projects() == null || cv.projects().isEmpty());
        if (noStructured && cv.rawText() != null) {
            sb.append(cv.rawText()).append('\n');
        }
        return sb.toString();
    }

    private static String buildTailoredCorpus(TailoredCV cv) {
        StringBuilder sb = new StringBuilder();
        if (cv.summary() != null) sb.append(cv.summary()).append('\n');
        if (cv.experience() != null) {
            for (WorkExperience exp : cv.experience()) {
                if (exp.role() != null) sb.append(exp.role()).append(' ');
                if (exp.bullets() != null) {
                    for (String b : exp.bullets()) sb.append(b).append('\n');
                }
            }
        }
        if (cv.projects() != null) {
            for (ProjectEntry p : cv.projects()) {
                if (p.name() != null) sb.append(p.name()).append(' ');
                if (p.description() != null) sb.append(p.description()).append(' ');
                if (p.tech() != null) sb.append(String.join(", ", p.tech())).append(' ');
                if (p.bullets() != null) {
                    for (String b : p.bullets()) sb.append(b).append('\n');
                }
            }
        }
        if (cv.skills() != null) {
            for (SkillGroup sg : cv.skills()) {
                if (sg.items() != null) sb.append(String.join(", ", sg.items())).append('\n');
            }
        }
        return sb.toString();
    }

    private static boolean containsWord(String text, String token) {
        if (text == null || text.isBlank() || token == null || token.isBlank()) return false;
        String escaped = Pattern.quote(token.trim());
        Pattern p = Pattern.compile("(?<!\\w)" + escaped + "(?!\\w)", Pattern.CASE_INSENSITIVE);
        return p.matcher(text).find();
    }
}
