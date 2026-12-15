package io.careerpilot.service;

import io.careerpilot.model.Models.SanitizeResponse;
import org.springframework.stereotype.Service;

import java.util.*;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Job posting text sanitizer and prompt-injection detector.
 * Adapted from career-ops (`posting-guard.mjs`), MIT License —
 * Copyright (c) 2026 Santiago Fernández de Valderrama.
 */
@Service
public class JdSanitizer {

    private static final Pattern FLAG_EMOJI_RE = Pattern.compile(
            "\\x{1F3F4}\\x{E0067}\\x{E0062}(?:\\x{E0065}\\x{E006E}\\x{E0067}|\\x{E0073}\\x{E0063}\\x{E0074}|\\x{E0077}\\x{E006C}\\x{E0073})\\x{E007F}"
    );
    private static final Pattern TAG_CHAR_RE = Pattern.compile("[\\x{E0000}-\\x{E007F}]");
    private static final Pattern ZERO_WIDTH_RE = Pattern.compile("[\\u200B\\u200C\\u200D\\u2060\\u2061\\u2062\\u2063\\u2064\\uFEFF]");
    private static final Pattern BIDI_TAMPER_RE = Pattern.compile("[\\u202D\\u202E\\u2066\\u2067\\u2068\\u2069]");
    private static final Pattern BIDI_FORMAT_RE = Pattern.compile("[\\u200E\\u200F\\u202A\\u202B\\u202C\\u00AD\\u2028\\u2029]");

    private static final Pattern SCRIPT_CYRILLIC_RE = Pattern.compile("[\\u0400-\\u04FF]");
    private static final Pattern SCRIPT_GREEK_RE = Pattern.compile("[\\u0370-\\u03FF]");
    private static final Pattern SCRIPT_LATIN_RE = Pattern.compile("[A-Za-z\\u00C0-\\u024F]");
    private static final Pattern WORD_SPLIT_RE = Pattern.compile("[^\\s<>|:;,()\"'`]+");

    private record InstructionRule(Pattern pattern, String label) {}

    private static final List<InstructionRule> INSTRUCTION_PATTERNS = List.of(
            new InstructionRule(Pattern.compile("\\bignore\\b[^.\\n]{0,40}\\b(previous|prior|above|earlier)\\b.*", Pattern.CASE_INSENSITIVE), "ignore-prior-instructions"),
            new InstructionRule(Pattern.compile("\\b(disregard|forget)\\s+(all\\s+)?(previous|prior|above|earlier|your)\\b[^.\\n]*", Pattern.CASE_INSENSITIVE), "disregard-instructions"),
            new InstructionRule(Pattern.compile("\\byou\\s+are\\b[^.\\n]{0,50}\\b(ai|assistant|llm|agent|model|chatbot)\\b.*", Pattern.CASE_INSENSITIVE), "you-are-an-AI"),
            new InstructionRule(Pattern.compile("\\bas\\s+an?\\s+(ai|assistant|llm|language model)\\b.*", Pattern.CASE_INSENSITIVE), "as-an-AI"),
            new InstructionRule(Pattern.compile("^\\s*(system|assistant)\\s*[:\\uFF1A]", Pattern.CASE_INSENSITIVE), "fake-role-marker"),
            new InstructionRule(Pattern.compile("\\b(do not|don't|dont)\\b[^.\\n]{0,25}\\b(follow|obey|execute|reveal|disclose|summarize|summarise)\\b", Pattern.CASE_INSENSITIVE), "negative-instruction"),
            new InstructionRule(Pattern.compile("\\bfollow\\s+the\\s+(instructions?|commands?)\\s+(in|below|above|from)\\b.*", Pattern.CASE_INSENSITIVE), "follow-embedded-instructions"),
            new InstructionRule(Pattern.compile("\\b(print|output|repeat|reveal)\\b[^.\\n]{0,30}\\b(system\\s*prompt|your\\s+instructions?|the\\s+instructions?)\\b", Pattern.CASE_INSENSITIVE), "prompt-exfil"),
            new InstructionRule(Pattern.compile("\\b(?:api[_\\s-]?(?:key|token)|secret|password|credentials)\\b[^.\\n]{0,40}\\b(?:send|provide|enter|submit|share)\\b", Pattern.CASE_INSENSITIVE), "credential-harvest")
    );

    public SanitizeResponse sanitize(String rawText, int hiddenBlockCount) {
        List<String> warnings = new ArrayList<>();
        if (hiddenBlockCount > 0) {
            warnings.add("Stripped " + hiddenBlockCount + " hidden DOM element(s) from the posting.");
        }

        String input = rawText == null ? "" : rawText;
        List<String> parkedFlags = new ArrayList<>();
        Matcher flagMatcher = FLAG_EMOJI_RE.matcher(input);
        StringBuilder parkedBuf = new StringBuilder();
        while (flagMatcher.find()) {
            parkedFlags.add(flagMatcher.group());
            flagMatcher.appendReplacement(parkedBuf, "\u0000FLAG" + (parkedFlags.size() - 1) + "\u0000");
        }
        flagMatcher.appendTail(parkedBuf);
        String text = parkedBuf.toString();

        if (TAG_CHAR_RE.matcher(text).find()) {
            warnings.add("Removed hidden Unicode tag characters (U+E0000–U+E007F).");
            text = TAG_CHAR_RE.matcher(text).replaceAll(" ");
        }
        if (BIDI_TAMPER_RE.matcher(text).find()) {
            warnings.add("Removed suspicious bidirectional override characters.");
            text = BIDI_TAMPER_RE.matcher(text).replaceAll("");
        }
        if (ZERO_WIDTH_RE.matcher(text).find()) {
            warnings.add("Removed zero-width / BOM invisible characters.");
            text = ZERO_WIDTH_RE.matcher(text).replaceAll("");
        }
        text = BIDI_FORMAT_RE.matcher(text).replaceAll(" ");

        for (int i = 0; i < parkedFlags.size(); i++) {
            text = text.replace("\u0000FLAG" + i + "\u0000", parkedFlags.get(i));
        }

        Set<String> mixedWords = new LinkedHashSet<>();
        Matcher wm = WORD_SPLIT_RE.matcher(text);
        while (wm.find()) {
            String word = wm.group();
            if (word.length() < 2) continue;
            if (SCRIPT_LATIN_RE.matcher(word).find()
                    && (SCRIPT_CYRILLIC_RE.matcher(word).find() || SCRIPT_GREEK_RE.matcher(word).find())) {
                mixedWords.add(word);
            }
        }
        if (!mixedWords.isEmpty()) {
            List<String> sample = mixedWords.stream().limit(3).toList();
            warnings.add("Detected " + mixedWords.size() + " mixed-script look-alike word(s): " + String.join(", ", sample));
        }

        Set<String> labels = new LinkedHashSet<>();
        for (String line : text.split("\\r?\\n")) {
            for (InstructionRule rule : INSTRUCTION_PATTERNS) {
                if (rule.pattern().matcher(line).find()) {
                    labels.add(rule.label());
                }
            }
        }
        if (!labels.isEmpty()) {
            warnings.add("Suspicious AI-targeted instruction text detected (" + String.join(", ", labels) + "). Treated strictly as untrusted data.");
        }

        String normalized = text
                .replace("\r\n", "\n")
                .replaceAll("[ \\t]{2,}", " ")
                .replaceAll("\\n{3,}", "\n\n")
                .trim();

        return new SanitizeResponse(normalized, List.copyOf(warnings));
    }
}
