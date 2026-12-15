package io.careerpilot.service;

/**
 * Score bands and action cutoffs adapted from career-ops (`lib/score-action.mjs`).
 * MIT License — Copyright (c) 2026 Santiago Fernández de Valderrama.
 */
public final class ScoreAction {

    public static final double SCORE_MIN = 1.0;
    public static final double SCORE_MAX = 5.0;

    private ScoreAction() {}

    public static double clampScore(double value) {
        if (!Double.isFinite(value)) return SCORE_MIN;
        double clamped = Math.min(SCORE_MAX, Math.max(SCORE_MIN, value));
        return Math.round(clamped * 10.0) / 10.0;
    }

    public static String decisionForScore(double score) {
        double s = clampScore(score);
        if (s >= 4.5) return "strong_apply";
        if (s >= 4.0) return "apply";
        if (s >= 3.0) return "consider";
        return "skip";
    }
}
