package io.careerpilot.service;

import io.careerpilot.config.AppConfig.QuotaProperties;
import io.careerpilot.model.Models.QuotaStatus;
import org.springframework.stereotype.Service;

import java.time.LocalDate;
import java.time.ZoneOffset;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicInteger;

/**
 * Daily per-user quota service (in-memory for Phase 1 MVP; swap to Redis/Postgres in production).
 */
@Service
public class QuotaService {

    private final QuotaProperties quotaProperties;
    private final ConcurrentHashMap<String, DailyBucket> buckets = new ConcurrentHashMap<>();

    private record DailyBucket(LocalDate date, AtomicInteger used) {}

    public QuotaService(QuotaProperties quotaProperties) {
        this.quotaProperties = quotaProperties;
    }

    public QuotaStatus getStatus(String userId) {
        String key = normalizeUser(userId);
        LocalDate today = LocalDate.now(ZoneOffset.UTC);
        DailyBucket bucket = buckets.compute(key, (k, existing) ->
                (existing == null || !existing.date().equals(today))
                        ? new DailyBucket(today, new AtomicInteger(0))
                        : existing
        );
        int limit = quotaProperties.getDailyAiLimit();
        int used = bucket.used().get();
        return new QuotaStatus(limit, used, Math.max(0, limit - used), today.plusDays(1).toString());
    }

    public QuotaStatus consumeAiCredit(String userId) {
        String key = normalizeUser(userId);
        LocalDate today = LocalDate.now(ZoneOffset.UTC);
        DailyBucket bucket = buckets.compute(key, (k, existing) ->
                (existing == null || !existing.date().equals(today))
                        ? new DailyBucket(today, new AtomicInteger(0))
                        : existing
        );

        int limit = quotaProperties.getDailyAiLimit();
        int current = bucket.used().updateAndGet(val -> val < limit ? val + 1 : val);
        if (current > limit) {
            throw new QuotaExceededException("Daily free AI quota exceeded (" + limit + "/day). Add your own free BYOK key or wait until " + today.plusDays(1) + ".");
        }
        // Check if we actually incremented or were already at limit before increment
        return getStatus(key);
    }

    public synchronized QuotaStatus reserveAiCredit(String userId) {
        QuotaStatus before = getStatus(userId);
        if (before.remaining() <= 0) {
            throw new QuotaExceededException(
                    "Daily free AI quota exceeded (" + before.limit() + "/day). Switch to Chrome Nano, Ollama, or BYOK in AI Setup."
            );
        }
        buckets.get(normalizeUser(userId)).used().incrementAndGet();
        return getStatus(userId);
    }

    private static String normalizeUser(String userId) {
        return (userId == null || userId.isBlank()) ? "anonymous" : userId.trim();
    }

    public static class QuotaExceededException extends RuntimeException {
        public QuotaExceededException(String message) {
            super(message);
        }
    }
}
