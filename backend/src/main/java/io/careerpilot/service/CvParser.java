package io.careerpilot.service;

import io.careerpilot.model.Models.*;
import org.springframework.stereotype.Service;

import java.time.Instant;
import java.util.*;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

@Service
public class CvParser {

    private static final Pattern EMAIL_RE = Pattern.compile("[A-Z0-9._%+-]+@[A-Z0-9.-]+\\.[A-Z]{2,}", Pattern.CASE_INSENSITIVE);
    private static final Pattern PHONE_CANDIDATE_RE = Pattern.compile("(?:\\+\\d{1,3}[\\s.-]?)?(?:\\(\\d{2,5}\\)[\\s.-]?|\\d{3,5}[\\s.-]?)\\d{3,5}(?:[\\s.-]?\\d{2,5})?");
    private static final Pattern LINKEDIN_RE = Pattern.compile("(?:https?://)?(?:www\\.)?linkedin\\.com/in/[A-Za-z0-9_.-]+", Pattern.CASE_INSENSITIVE);
    private static final Pattern GITHUB_RE = Pattern.compile("(?:https?://)?(?:www\\.)?github\\.com/[A-Za-z0-9_.-]+", Pattern.CASE_INSENSITIVE);
    private static final Pattern URL_RE = Pattern.compile("https?://[^\\s)>,]+", Pattern.CASE_INSENSITIVE);
    private static final Pattern MD_HEADING_RE = Pattern.compile("^#{1,3}\\s+(.+)$");
    private static final Pattern PLAIN_HEADING_RE = Pattern.compile(
            "^(summary|professional summary|career summary|executive summary|profile|about|about me|objective|career objective|"
                    + "experience|work experience|professional experience|relevant experience|employment|employment history|work history|internships?|internship experience|career history|"
                    + "projects?|key projects|personal projects|academic projects|selected projects|"
                    + "education|academic background|educational qualifications?|qualifications?|"
                    + "skills|technical skills|skills summary|key skills|core competencies|skills & tools|technologies|tech stack|"
                    + "certifications?|licenses?|awards?|achievements?)$",
            Pattern.CASE_INSENSITIVE
    );
    private static final Pattern BULLET_PREFIX_RE = Pattern.compile("^[\\u2022\\u25AA\\u25CF\\u25E6\\-*+]\\s*(.+)$");
    private static final Pattern DATE_RANGE_RE = Pattern.compile(
            "(?:(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)[a-z]*\\s+)?(?:19|20)\\d{2}\\s*(?:-|–|—|to)\\s*(?:(?:(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)[a-z]*\\s+)?(?:19|20)\\d{2}|Present|Current|Now)|(?:19|20)\\d{2}\\s*(?:-|–|—|to)\\s*(?:19|20)\\d{2}",
            Pattern.CASE_INSENSITIVE
    );
    private static final Pattern DEGREE_RE = Pattern.compile(
            "\\b(B\\.?Sc|M\\.?Sc|B\\.?Tech|M\\.?Tech|B\\.?E|M\\.?E|B\\.?C\\.?A|M\\.?C\\.?A|Bachelor|Master|Ph\\.?D|Diploma|High School|Higher Secondary|SSLC|HSC|12th|10th)\\b",
            Pattern.CASE_INSENSITIVE
    );

    private final SkillExtractor skillExtractor;

    public CvParser(SkillExtractor skillExtractor) {
        this.skillExtractor = skillExtractor;
    }

    public MasterCV parseDeterministically(String rawText) {
        String cleaned = rawText == null ? "" : rawText.trim();
        List<String> lines = Arrays.stream(cleaned.split("\\r?\\n"))
                .map(String::trim)
                .filter(s -> !s.isEmpty())
                .toList();

        String email = firstMatch(EMAIL_RE, cleaned);
        String phone = extractPhone(cleaned);
        String linkedin = normalizeUrl(firstMatch(LINKEDIN_RE, cleaned));
        String github = normalizeUrl(firstMatch(GITHUB_RE, cleaned));

        String portfolio = null;
        Matcher urlMatcher = URL_RE.matcher(cleaned);
        while (urlMatcher.find()) {
            String candidate = normalizeUrl(urlMatcher.group());
            if (candidate != null && !candidate.toLowerCase(Locale.ROOT).contains("linkedin.com")
                    && !candidate.toLowerCase(Locale.ROOT).contains("github.com")) {
                portfolio = candidate;
                break;
            }
        }

        Map<String, String> sections = splitSections(cleaned);
        String summary = firstSection(sections,
                "summary", "professional summary", "career summary", "profile", "about", "about me", "objective", "career objective");

        String expBlock = firstSection(sections,
                "experience", "work experience", "professional experience", "employment", "employment history", "career history", "internships", "internship");
        String projBlock = firstSection(sections,
                "projects", "project", "key projects", "personal projects", "academic projects");
        String eduBlock = firstSection(sections,
                "education", "academic background", "qualifications");
        String certBlock = firstSection(sections,
                "certifications", "certification", "licenses", "license", "awards", "award", "achievements", "achievement");

        List<WorkExperience> experience = parseExperience(expBlock);
        List<ProjectEntry> projects = parseProjects(projBlock);
        List<EducationEntry> education = parseEducation(eduBlock);
        List<CertificationEntry> certifications = parseCertifications(certBlock);

        List<String> skills = skillExtractor.extractSkills(cleaned);
        List<SkillGroup> skillGroups = skills.isEmpty()
                ? List.of()
                : List.of(new SkillGroup("Technical Skills", skills));

        return new MasterCV(
                guessFullName(lines, email),
                email == null ? "" : email,
                phone,
                null,
                new Links(linkedin, github, portfolio),
                summary,
                experience,
                projects,
                education,
                skillGroups,
                certifications,
                cleaned,
                Instant.now().toString()
        );
    }

    private List<WorkExperience> parseExperience(String block) {
        if (block == null || block.isBlank()) return List.of();
        List<List<String>> chunks = splitIntoEntryChunks(block);
        List<WorkExperience> out = new ArrayList<>();
        int idx = 1;
        for (List<String> chunk : chunks) {
            if (chunk.isEmpty()) continue;
            List<String> headerLines = new ArrayList<>();
            List<String> bullets = new ArrayList<>();
            for (String line : chunk) {
                Matcher bm = BULLET_PREFIX_RE.matcher(line);
                if (bm.matches()) {
                    bullets.add(bm.group(1).trim());
                } else if (bullets.isEmpty() && headerLines.size() < 2) {
                    headerLines.add(line);
                } else {
                    bullets.add(line);
                }
            }
            if (headerLines.isEmpty() && !bullets.isEmpty()) {
                headerLines.add(bullets.remove(0));
            }
            String first = headerLines.isEmpty() ? "" : headerLines.get(0);
            String second = headerLines.size() > 1 ? headerLines.get(1) : "";

            String dates = extractDateRange(first + " " + second);
            String cleanFirst = removeDateRange(first);
            String cleanSecond = removeDateRange(second);

            String role = cleanFirst;
            String company = cleanSecond;
            if (cleanFirst.contains("|") || cleanFirst.contains(" - ") || cleanFirst.contains(" — ") || cleanFirst.contains(" at ")) {
                String[] parts = cleanFirst.split("\\s*(?:\\||—|–| - |\\bat\\b)\\s*", 2);
                role = parts[0].trim();
                if (parts.length > 1 && company.isBlank()) {
                    company = parts[1].trim();
                }
            }
            if (company.isBlank()) {
                company = "Experience";
            }
            out.add(new WorkExperience(
                    "exp-" + idx++,
                    company,
                    role.isBlank() ? "Contributor" : role,
                    "",
                    dates,
                    bullets
            ));
        }
        return out;
    }

    private List<ProjectEntry> parseProjects(String block) {
        if (block == null || block.isBlank()) return List.of();
        List<List<String>> chunks = splitIntoEntryChunks(block);
        List<ProjectEntry> out = new ArrayList<>();
        int idx = 1;
        for (List<String> chunk : chunks) {
            if (chunk.isEmpty()) continue;
            String header = stripBulletPrefix(chunk.get(0));
            String name = header;
            String inlineTech = "";
            if (header.contains("|")) {
                String[] parts = header.split("\\|", 2);
                name = parts[0].trim();
                inlineTech = parts[1].trim();
            } else if (header.contains(":")) {
                String[] parts = header.split(":", 2);
                if (parts[0].trim().length() <= 60) {
                    name = parts[0].trim();
                    inlineTech = parts[1].trim();
                }
            }
            List<String> bullets = new ArrayList<>();
            for (int i = 1; i < chunk.size(); i++) {
                bullets.add(stripBulletPrefix(chunk.get(i)));
            }
            String joined = String.join(" ", chunk);
            List<String> tech = skillExtractor.extractSkills(inlineTech.isBlank() ? joined : inlineTech);
            String url = firstMatch(URL_RE, joined);
            String description = bullets.isEmpty() && !inlineTech.isBlank() && tech.isEmpty() ? inlineTech : "";
            out.add(new ProjectEntry(
                    "proj-" + idx++,
                    name.isBlank() ? "Project " + (idx - 1) : name,
                    description,
                    tech,
                    url == null ? "" : url,
                    bullets
            ));
        }
        return out;
    }

    private List<EducationEntry> parseEducation(String block) {
        if (block == null || block.isBlank()) return List.of();
        List<List<String>> chunks = splitIntoEntryChunks(block);
        List<EducationEntry> out = new ArrayList<>();
        int idx = 1;
        for (List<String> chunk : chunks) {
            if (chunk.isEmpty()) continue;
            String combined = String.join(" | ", chunk);
            String dates = extractDateRange(combined);
            String line1 = removeDateRange(stripBulletPrefix(chunk.get(0)));
            String line2 = chunk.size() > 1 ? removeDateRange(stripBulletPrefix(chunk.get(1))) : "";

            String institution = line1;
            String degree = line2;
            if (line1.contains("|") || line1.contains(" - ") || line1.contains(" — ")) {
                String[] parts = line1.split("\\s*(?:\\||—|–| - )\\s*", 2);
                String firstPart = parts[0].trim();
                String secondPart = parts.length > 1 ? parts[1].trim() : "";
                if (!secondPart.isBlank() && DEGREE_RE.matcher(firstPart).find() && !DEGREE_RE.matcher(secondPart).find()) {
                    degree = firstPart;
                    institution = secondPart;
                } else {
                    institution = firstPart;
                    if (!secondPart.isBlank() && degree.isBlank()) {
                        degree = secondPart;
                    }
                }
            } else if (DEGREE_RE.matcher(line1).find() && !line2.isBlank() && !DEGREE_RE.matcher(line2).find()) {
                degree = line1;
                institution = line2;
            }
            String extra = chunk.size() > 2
                    ? String.join("; ", chunk.subList(2, chunk.size()).stream().map(CvParser::stripBulletPrefix).toList())
                    : "";
            out.add(new EducationEntry(
                    "edu-" + idx++,
                    institution.isBlank() ? "University / Institution" : institution,
                    degree,
                    "",
                    dates,
                    extra
            ));
        }
        return out;
    }

    private List<CertificationEntry> parseCertifications(String block) {
        if (block == null || block.isBlank()) return List.of();
        List<CertificationEntry> out = new ArrayList<>();
        for (String line : block.split("\\r?\\n")) {
            String clean = stripBulletPrefix(line.trim());
            if (clean.isBlank()) continue;
            out.add(new CertificationEntry(clean, "", extractDateRange(clean)));
        }
        return out;
    }

    private static List<List<String>> splitIntoEntryChunks(String block) {
        List<String> lines = Arrays.stream(block.split("\\r?\\n"))
                .map(String::trim)
                .toList();

        boolean hasBlankSeparators = lines.stream().anyMatch(String::isEmpty);
        if (hasBlankSeparators) {
            List<List<String>> chunks = new ArrayList<>();
            List<String> current = new ArrayList<>();
            for (String line : lines) {
                if (line.isEmpty()) {
                    if (!current.isEmpty()) {
                        chunks.add(current);
                        current = new ArrayList<>();
                    }
                } else {
                    current.add(line);
                }
            }
            if (!current.isEmpty()) chunks.add(current);
            if (chunks.size() > 1) return chunks;
        }

        List<List<String>> chunks = new ArrayList<>();
        List<String> current = new ArrayList<>();
        boolean sawBullet = false;
        for (String line : lines) {
            if (line.isEmpty()) continue;
            boolean isBullet = BULLET_PREFIX_RE.matcher(line).matches();
            boolean looksLikeHeader = !isBullet && (DATE_RANGE_RE.matcher(line).find() || line.contains("|") || sawBullet);
            if (looksLikeHeader && !current.isEmpty() && sawBullet) {
                chunks.add(current);
                current = new ArrayList<>();
                sawBullet = false;
            }
            if (isBullet) sawBullet = true;
            current.add(line);
        }
        if (!current.isEmpty()) chunks.add(current);
        return chunks;
    }

    private static String stripBulletPrefix(String line) {
        if (line == null) return "";
        Matcher m = BULLET_PREFIX_RE.matcher(line.trim());
        return m.matches() ? m.group(1).trim() : line.trim();
    }

    private static String extractDateRange(String text) {
        if (text == null) return "";
        Matcher m = DATE_RANGE_RE.matcher(text);
        return m.find() ? m.group().trim() : "";
    }

    private static String removeDateRange(String text) {
        if (text == null) return "";
        return DATE_RANGE_RE.matcher(text)
                .replaceAll("")
                .replaceAll("\\(\\s*\\)", "")
                .replaceAll("[|\\-–—,\\s]+$", "")
                .trim();
    }

    private static String firstSection(Map<String, String> sections, String... keys) {
        for (String key : keys) {
            if (sections.containsKey(key)) {
                return sections.get(key);
            }
        }
        return "";
    }

    private static String firstMatch(Pattern p, String text) {
        Matcher m = p.matcher(text);
        return m.find() ? m.group() : null;
    }

    private static String extractPhone(String text) {
        Matcher m = PHONE_CANDIDATE_RE.matcher(text);
        while (m.find()) {
            String raw = m.group().trim();
            String digits = raw.replaceAll("\\D", "");
            if (digits.length() >= 10 && digits.length() <= 15) {
                return raw;
            }
        }
        return null;
    }

    private static String normalizeUrl(String url) {
        if (url == null || url.isBlank()) return null;
        String cleaned = url.replaceAll("[.,;)]+$", "");
        return cleaned.toLowerCase(Locale.ROOT).startsWith("http") ? cleaned : "https://" + cleaned;
    }

    private static String guessFullName(List<String> lines, String email) {
        for (int i = 0; i < Math.min(6, lines.size()); i++) {
            String line = lines.get(i).replaceFirst("^#+\\s*", "").trim();
            if (line.isEmpty()) continue;
            if (EMAIL_RE.matcher(line).find() || extractPhone(line) != null
                    || line.toLowerCase(Locale.ROOT).contains("linkedin.com")
                    || line.toLowerCase(Locale.ROOT).contains("github.com")
                    || line.toLowerCase(Locale.ROOT).contains("http")) {
                continue;
            }
            if (line.length() >= 3 && line.length() <= 60 && !line.contains("|") && !line.contains("•")) {
                return line;
            }
            if (line.contains("|") || line.contains("•")) {
                String first = line.split("[|•]")[0].trim();
                if (first.length() >= 3 && first.length() <= 50) return first;
            }
        }
        if (email != null && email.contains("@")) {
            return email.substring(0, email.indexOf('@')).replaceAll("[._-]+", " ");
        }
        return "";
    }

    private static Map<String, String> splitSections(String rawText) {
        Map<String, String> sections = new LinkedHashMap<>();
        String currentKey = "header";
        List<String> bucket = new ArrayList<>();

        for (String line : rawText.split("\\r?\\n")) {
            String trimmed = line.trim();
            Matcher md = MD_HEADING_RE.matcher(trimmed);
            String heading = null;
            if (md.matches()) {
                heading = md.group(1);
            } else if (trimmed.length() <= 45) {
                String cleaned = trimmed.replaceAll("[:*_]", "").trim();
                if (PLAIN_HEADING_RE.matcher(cleaned).matches()) {
                    heading = cleaned;
                }
            }
            if (heading != null) {
                flush(sections, currentKey, bucket);
                currentKey = heading.toLowerCase(Locale.ROOT).replaceAll("[^a-z\\s]", "").replaceAll("\\s+", " ").trim();
            } else {
                bucket.add(line);
            }
        }
        flush(sections, currentKey, bucket);
        return sections;
    }

    private static void flush(Map<String, String> sections, String key, List<String> bucket) {
        String content = String.join("\n", bucket).trim();
        if (!content.isEmpty()) {
            sections.merge(key, content, (a, b) -> a + "\n" + b);
        }
        bucket.clear();
    }
}
