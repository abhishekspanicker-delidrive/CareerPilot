package io.careerpilot.service;

import java.net.URI;
import java.util.Locale;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Deterministic LaTeX escaping and URL sanitization ported from
 * career-ops (MIT) lib/latex-escape.mjs so tailored CVs never break compilation
 * or inject raw LaTeX control sequences.
 */
public final class LatexEscape {

    public enum Mode {
        TEXT,
        URL,
        RAW
    }

    private static final Pattern MARKDOWN_BOLD = Pattern.compile("\\*\\*([^*]+)\\*\\*");
    private static final Pattern MULTI_SPACE = Pattern.compile("\\s+");

    private LatexEscape() {}

    public static String escape(String text) {
        return escape(text, Mode.TEXT);
    }

    public static String escape(String text, Mode mode) {
        if (text == null || text.isBlank()) {
            return "";
        }
        String normalized = text.replace("\r\n", "\n").replace("\r", "\n");
        if (mode == Mode.RAW) {
            return normalized;
        }
        if (mode == Mode.URL) {
            return escapeUrl(normalized.trim());
        }

        StringBuilder out = new StringBuilder(normalized.length() + 16);
        for (int i = 0; i < normalized.length(); i++) {
            char c = normalized.charAt(i);
            switch (c) {
                case '\\' -> out.append("\\textbackslash{}");
                case '{' -> out.append("\\{");
                case '}' -> out.append("\\}");
                case '^' -> out.append("\\textasciicircum{}");
                case '~' -> out.append("\\textasciitilde{}");
                case '_' -> out.append("\\_");
                case '&' -> out.append("\\&");
                case '%' -> out.append("\\%");
                case '$' -> out.append("\\$");
                case '#' -> out.append("\\#");
                case '<' -> out.append("\\textless{}");
                case '>' -> out.append("\\textgreater{}");
                case '|' -> out.append("\\textbar{}");
                case '\u00b1' -> out.append("$\\pm$");
                case '\u2192' -> out.append("$\\to$");
                case '\u2013' -> out.append("--");
                case '\u2014' -> out.append("---");
                case '\u2022' -> out.append("");
                case '\u00a0' -> out.append(' ');
                default -> {
                    if (c >= 0x20 || c == '\n' || c == '\t') {
                        out.append(c);
                    }
                }
            }
        }

        // Convert **bold** to \textbf{...} AFTER escaping so inner content cannot inject commands.
        String escaped = out.toString();
        Matcher boldMatcher = MARKDOWN_BOLD.matcher(escaped);
        StringBuilder finalSb = new StringBuilder(escaped.length());
        while (boldMatcher.find()) {
            boldMatcher.appendReplacement(finalSb, Matcher.quoteReplacement("\\textbf{" + boldMatcher.group(1) + "}"));
        }
        boldMatcher.appendTail(finalSb);

        return MULTI_SPACE.matcher(finalSb.toString().replace('\n', ' ')).replaceAll(" ").trim();
    }

    public static String sanitizeUrl(String rawUrl) {
        if (rawUrl == null || rawUrl.isBlank()) {
            return "";
        }
        String candidate = rawUrl.trim();
        if (!candidate.matches("(?i)^[a-z][a-z0-9+.-]*:.*")) {
            if (candidate.contains("@") && !candidate.contains("/")) {
                return "mailto:" + candidate;
            }
            candidate = "https://" + candidate;
        }
        try {
            URI uri = URI.create(candidate);
            String scheme = uri.getScheme();
            if (scheme == null) {
                return "";
            }
            String lower = scheme.toLowerCase(Locale.ROOT);
            if ("http".equals(lower) || "https".equals(lower) || "mailto".equals(lower)) {
                return candidate;
            }
            return "";
        } catch (IllegalArgumentException ex) {
            return "";
        }
    }

    private static String escapeUrl(String url) {
        return url
                .replace("\\", "")
                .replace("{", "")
                .replace("}", "")
                .replace("%", "\\%")
                .replace("#", "\\#")
                .replace("&", "\\&")
                .replace("_", "\\_");
    }
}
