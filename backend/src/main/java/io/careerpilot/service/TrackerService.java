package io.careerpilot.service;

import io.careerpilot.model.Models.*;
import org.springframework.stereotype.Service;

import java.time.Instant;
import java.time.LocalDate;
import java.time.temporal.ChronoUnit;
import java.util.*;

/**
 * Application tracker intelligence ported from career-ops (MIT):
 * - precheck-duplicate.mjs (URL & company+role duplicate detection)
 * - followup-cadence.mjs (Applied >= 7d, Responded >= 2d, Interview >= 1d nudges)
 * - close-stale.mjs (bulk close silent Applied rows >= 60d to Discarded)
 * - tsv-formula-escape.mjs + tracker.md (CSV & Markdown applications.md export)
 */
@Service
public class TrackerService {

    public static final List<String> CANONICAL_STATUSES = List.of(
            "Evaluated", "Ready", "Applied", "Responded", "Assessment",
            "Interview", "Offer", "Rejected", "Discarded", "SKIP"
    );

    public record CloseStaleResult(int affectedCount, List<TrackerEntry> entries) {}

    public List<DuplicateMatch> checkDuplicate(TrackerEntry candidate, List<TrackerEntry> existing) {
        if (candidate == null || existing == null || existing.isEmpty()) return List.of();
        String normUrl = normalizeUrl(candidate.url());
        String normCompany = normalizeToken(candidate.company());
        String normRole = normalizeToken(candidate.role());

        List<DuplicateMatch> matches = new ArrayList<>();
        for (TrackerEntry row : existing) {
            if (candidate.id() != null && candidate.id().equals(row.id())) continue;

            String rowUrl = normalizeUrl(row.url());
            if (!normUrl.isBlank() && normUrl.equals(rowUrl)) {
                matches.add(new DuplicateMatch(row.id(), row.company(), row.role(), row.status(), row.date(), "Exact posting URL match"));
                continue;
            }

            String rowCompany = normalizeToken(row.company());
            String rowRole = normalizeToken(row.role());
            if (!normCompany.isBlank() && normCompany.equals(rowCompany) && !normRole.isBlank() && normRole.equals(rowRole)) {
                matches.add(new DuplicateMatch(row.id(), row.company(), row.role(), row.status(), row.date(), "Same company + role"));
            }
        }
        return matches;
    }

    public TrackerSummary summarize(List<TrackerEntry> entries, LocalDate today) {
        if (entries == null || entries.isEmpty()) {
            return new TrackerSummary(0, Map.of(), 0.0, 0, 0, List.of(), 0);
        }
        Map<String, Integer> byStatus = new LinkedHashMap<>();
        double scoreSum = 0.0;
        int scoredCount = 0;
        int pdfReadyCount = 0;
        int readyToApplyCount = 0;
        int staleAppliedCount = 0;
        List<FollowUpItem> followUps = new ArrayList<>();

        for (TrackerEntry e : entries) {
            String status = normalizeStatus(e.status());
            byStatus.merge(status, 1, Integer::sum);
            if (e.score() != null && e.score() > 0) {
                scoreSum += e.score();
                scoredCount++;
            }
            if (e.pdfReady()) pdfReadyCount++;
            if ("Ready".equals(status) || ("Evaluated".equals(status) && e.score() != null && e.score() >= 6.0)) {
                readyToApplyCount++;
            }

            LocalDate touchDate = parseDate(hasText(e.lastContactAt()) ? e.lastContactAt() : e.date());
            if (touchDate != null) {
                long days = Math.max(0, ChronoUnit.DAYS.between(touchDate, today));
                if ("Applied".equals(status)) {
                    if (days >= 60) staleAppliedCount++;
                    if (days >= 7) {
                        followUps.add(new FollowUpItem(
                                e.id(), nonBlank(e.company(), "?"), nonBlank(e.role(), "Role"),
                                status, days, "Send polite follow-up note (" + days + "d since applied)", true
                        ));
                    }
                } else if ("Responded".equals(status) && days >= 2) {
                    followUps.add(new FollowUpItem(
                            e.id(), nonBlank(e.company(), "?"), nonBlank(e.role(), "Role"),
                            status, days, "Reply / propose interview slots (" + days + "d wait)", true
                    ));
                } else if ("Interview".equals(status) && days >= 1) {
                    followUps.add(new FollowUpItem(
                            e.id(), nonBlank(e.company(), "?"), nonBlank(e.role(), "Role"),
                            status, days, "Send thank-you / log debrief notes", days >= 3
                    ));
                }
            }
        }

        double avgScore = scoredCount == 0 ? 0.0 : Math.round((scoreSum / scoredCount) * 10.0) / 10.0;
        followUps.sort((a, b) -> Long.compare(b.daysSinceTouch(), a.daysSinceTouch()));

        return new TrackerSummary(
                entries.size(),
                byStatus,
                avgScore,
                pdfReadyCount,
                readyToApplyCount,
                followUps,
                staleAppliedCount
        );
    }

    public CloseStaleResult closeStale(List<TrackerEntry> entries, int minDays, LocalDate today) {
        if (entries == null || entries.isEmpty()) {
            return new CloseStaleResult(0, List.of());
        }
        int threshold = minDays > 0 ? minDays : 60;
        String todayIso = today.toString();
        int closed = 0;
        List<TrackerEntry> updated = new ArrayList<>(entries.size());

        for (TrackerEntry e : entries) {
            if ("Applied".equals(normalizeStatus(e.status()))) {
                LocalDate touchDate = parseDate(hasText(e.lastContactAt()) ? e.lastContactAt() : e.date());
                if (touchDate != null) {
                    long days = ChronoUnit.DAYS.between(touchDate, today);
                    if (days >= threshold) {
                        closed++;
                        String tag = "no response (auto-closed " + todayIso + ", " + days + "d)";
                        String nextNotes = hasText(e.notes()) ? e.notes().trim() + "; " + tag : tag;
                        updated.add(new TrackerEntry(
                                e.id(), e.evaluationId(), e.date(), e.company(), e.via(), e.role(),
                                e.url(), e.platform(), e.score(), "Discarded", e.pdfReady(),
                                nextNotes, e.lastContactAt(), Instant.now().toString()
                        ));
                        continue;
                    }
                }
            }
            updated.add(e);
        }
        return new CloseStaleResult(closed, updated);
    }

    public String exportCsv(List<TrackerEntry> entries) {
        StringBuilder sb = new StringBuilder();
        sb.append("#,Date,Company,Via,Role,Score,Status,PDF,URL,LastContact,Notes\n");
        if (entries == null) return sb.toString();

        int idx = 1;
        for (TrackerEntry e : entries) {
            String company = hasText(e.company()) ? e.company() : "?";
            String via = hasText(e.via()) ? e.via() : "-";
            String score = e.score() != null ? String.format(Locale.ROOT, "%.1f", e.score()) : "N/A";
            sb.append(idx++).append(',')
                    .append(csvCell(nonBlank(e.date(), ""))).append(',')
                    .append(csvCell(company)).append(',')
                    .append(csvCell(via)).append(',')
                    .append(csvCell(nonBlank(e.role(), ""))).append(',')
                    .append(csvCell(score)).append(',')
                    .append(csvCell(normalizeStatus(e.status()))).append(',')
                    .append(csvCell(e.pdfReady() ? "YES" : "NO")).append(',')
                    .append(csvCell(nonBlank(e.url(), ""))).append(',')
                    .append(csvCell(nonBlank(e.lastContactAt(), ""))).append(',')
                    .append(csvCell(nonBlank(e.notes(), ""))).append('\n');
        }
        return sb.toString();
    }

    public String exportMarkdown(List<TrackerEntry> entries) {
        StringBuilder sb = new StringBuilder();
        sb.append("# CareerPilot Applications Tracker\n\n");
        sb.append("| # | Date | Company | Via | Role | Score | Status | PDF | Notes |\n");
        sb.append("|---|---|---|---|---|---|---|---|---|\n");
        if (entries == null || entries.isEmpty()) return sb.toString();

        int idx = 1;
        for (TrackerEntry e : entries) {
            String company = hasText(e.company()) ? escapeMd(e.company()) : "?";
            String via = hasText(e.via()) ? escapeMd(e.via()) : "—";
            String score = e.score() != null ? String.format(Locale.ROOT, "%.1f/10", e.score()) : "N/A";
            String roleCell = hasText(e.url())
                    ? "[" + escapeMd(nonBlank(e.role(), "Role")) + "](" + e.url().trim() + ")"
                    : escapeMd(nonBlank(e.role(), "Role"));
            sb.append("| ").append(idx++).append(" | ")
                    .append(escapeMd(nonBlank(e.date(), ""))).append(" | ")
                    .append(company).append(" | ")
                    .append(via).append(" | ")
                    .append(roleCell).append(" | ")
                    .append(score).append(" | ")
                    .append(normalizeStatus(e.status())).append(" | ")
                    .append(e.pdfReady() ? "Ready" : "-").append(" | ")
                    .append(escapeMd(nonBlank(e.notes(), ""))).append(" |\n");
        }
        return sb.toString();
    }

    public String normalizeStatus(String status) {
        if (status == null || status.isBlank()) return "Evaluated";
        for (String canonical : CANONICAL_STATUSES) {
            if (canonical.equalsIgnoreCase(status.trim())) {
                return canonical;
            }
        }
        return "Evaluated";
    }

    private static String csvCell(String raw) {
        String val = raw == null ? "" : raw;
        if (!val.isEmpty()) {
            char first = val.charAt(0);
            if (first == '=' || first == '+' || first == '-' || first == '@' || first == '\t' || first == '\r') {
                val = "'" + val; // Formula injection protection per career-ops tsv-formula-escape.mjs
            }
        }
        return "\"" + val.replace("\"", "\"\"") + "\"";
    }

    private static String escapeMd(String s) {
        return s.replace("|", "\\|").replace("\r", " ").replace("\n", " ").trim();
    }

    private static LocalDate parseDate(String isoOrPrefix) {
        if (isoOrPrefix == null || isoOrPrefix.length() < 10) return null;
        try {
            return LocalDate.parse(isoOrPrefix.substring(0, 10));
        } catch (Exception ex) {
            return null;
        }
    }

    private static String normalizeUrl(String url) {
        if (url == null || url.isBlank()) return "";
        String noQuery = url.split("[?#]")[0].trim().toLowerCase(Locale.ROOT);
        return noQuery.replaceAll("/+$", "");
    }

    private static String normalizeToken(String s) {
        if (s == null) return "";
        return s.toLowerCase(Locale.ROOT).replaceAll("[^a-z0-9]+", " ").trim();
    }

    private static boolean hasText(String s) {
        return s != null && !s.isBlank();
    }

    private static String nonBlank(String s, String fallback) {
        return hasText(s) ? s.trim() : fallback;
    }
}
