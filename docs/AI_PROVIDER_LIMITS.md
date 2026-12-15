# AI Provider Limits & Free-Tier Comparison

Reference guide for configuring `CAREERPILOT_AI_PROVIDER` in `backend/.env` or BYOK keys in the **CareerPilot** Chrome Extension.

> **Token budget per job:** One full CareerPilot AI job evaluation (`MasterCV` + `UserProfile` + sanitized `JD`) typically uses **~3,000–6,000 input tokens** and **~600–1,000 output tokens** (~4K–7K total tokens).

---

## 1. Quick Comparison Table

| Provider | Cost | Card / Billing Required? | Key / Endpoint | Minute Limit (RPM / Concurrency) | Daily Limit (RPD / TPD) | Data Privacy (Free Tier) | Best Use Case |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **Google AI Studio** (`gemini-2.5-flash`) | **\$0** Free Tier *(Paid available)* | **No** | `AIza...` (`generativelanguage.googleapis.com`) | ~10–15 RPM, 1M TPM *(Pro: ~2–5 RPM)* | ~500–1,500 RPD *(Pro: ~50–100 RPD)* | Free-tier prompts may be used to improve Google products | Best free solo key & strong JSON quality |
| **Vertex AI Express Mode** (`AQ....`) | **90-day trial** *(then Paid)* | **Yes** *(GCP billing required once trial/API enabled)* | `AQ....` (`aiplatform.googleapis.com`) | Project/region GCP quotas | Trial / GCP quota | Zero training on customer data | Production GCP migration path |
| **OpenRouter** (`openrouter/free`) | **\$0** (`:free` models) | **No** | `sk-or-v1-...` (`openrouter.ai`) | ~20 RPM | **50 RPD** (no credits) / **1,000 RPD** (with \$10+ one-time credit top-up) | Depends on underlying `:free` model provider | Zero-card free backup & multi-model testing |0
| **Groq** (`llama-3.3-70b-versatile`) | **\$0** Free Tier *(Paid available)* | **No** | `gsk_...` (`api.groq.com`) | ~10–30 RPM, ~12K TPM *(check Console → Limits)* | ~1,000 RPD, ~100K–200K TPD | Check Groq terms; paid tier has zero retention option | Ultra-fast responses; watch 12K TPM on huge JDs |
| **Ollama (Local)** | **\$0** forever | **No** | Local (`http://localhost:11434`) | Unlimited (hardware-bound) | Unlimited | **100% private / offline** | Privacy-first users with 8–16+ GB RAM/GPU |
| **Ollama Cloud** (`:cloud` models) | **\$0** Pay-As-You-Go / **\$20** Pro / **\$100** Max | For paid/credits | Ollama Cloud key | **3 concurrent** (Free/Pro) / **10 concurrent** (Max) | Monthly credit pool (\$60 Pro / \$300 Max) | Zero data retention | Personal CLI/coding workloads *(tight concurrency for shared servers)* |
| **Chrome Built-in AI** (Gemini Nano) | **\$0** forever | **No** | Browser `LanguageModel` API | Unlimited (device WebGPU/CPU-bound) | Unlimited | **100% on-device** | Future client-side zero-server tasks *(hardware & context dependent)* |
| **CareerPilot Deterministic Mode** (`useAi: false`) | **\$0** forever | **No** | Java Backend (`EvalRules` / `CvParser`) | Unlimited | Unlimited | Local / your backend | **Quick Score**, **Quick Extract**, `/jd/sanitize`, `/skills/extract` |

---

## 2. Important Nuances to Watch

1. **RPM vs. TPM on Groq:**
   - Even if Groq allows up to 1,000 RPD, **~12,000 TPM** (tokens per minute) means running **3 large job evaluations (~5K tokens each) inside the same 60 seconds** can trigger a `429` until the minute window resets.
2. **OpenRouter `50 RPD` vs. `1,000 RPD`:**
   - A fresh \$0 OpenRouter account gets **50 free requests/day**. Buying **\$10 of credits once** (no recurring fee; the \$10 remains in your balance) raises the `:free` daily cap to **1,000 requests/day**.
3. **Google AI Studio (`AIza...`) vs. Vertex Express (`AQ....`):**
   - Keys starting with **`AIza...`** use `generativelanguage.googleapis.com` and have an ongoing free tier without GCP billing.
   - Keys starting with **`AQ....`** use `aiplatform.googleapis.com` (Vertex AI) and will fail with `403 BILLING_DISABLED` if your GCP project has no billing account.
4. **Provider Limits Change Periodically:**
   - Check live quotas in each provider's console:
     - Google AI Studio: `https://aistudio.google.com/rate-limit`
     - OpenRouter: `https://openrouter.ai/settings/keys`
     - Groq: `https://console.groq.com/settings/limits`

---

## 3. Recommended Setup for CareerPilot

- **Personal / Testing Now:**
  - **OpenRouter (`openrouter/free`)** or **Google AI Studio (`AIza...` + `gemini-2.5-flash`)** in `backend/.env`, plus **Quick Score (`useAi: false`)** for instant zero-token screening.
- **Multi-User Shared Backend:**
  - Keep `CAREERPILOT_DAILY_AI_LIMIT=5` on the Java backend so free server keys aren't drained by one user, backed by a **paid pay-as-you-go Flash/mini API** (higher RPM/TPM, pennies per 100 evaluations).
  - Encourage heavy users to toggle **BYOK** in the extension's **Backend** tab so they use their own key (`X-Ai-Key`) and bypass your server quota completely.
