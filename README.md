# CareerPilot

Local-first Chrome Extension (Manifest V3) + **Java 21 Spring Boot** backend for AI-assisted job evaluation, ATS-optimized CV tailoring, tailored outreach, human-in-the-loop form autofill, skill-gap tracking, and company legitimacy checks.

> Inspired by [career-ops](https://github.com/career-ops-hq/career-ops) (MIT).

## Project Structure

- `backend/` — **Java 21 + Maven + Spring Boot** API (SkillExtractor, JdSanitizer, CvParser, EvalRules, QuotaService, AI Gateway, and future Phase 2 Fraud Shield with `dnsjava`)
- `extension/` — **Chrome Extension (MV3)** built with WXT + React + TypeScript + Tailwind CSS (Side Panel UI, DOM JD extractors, Form Autofill, and optional Chrome Nano / Ollama / BYOK fallback)

## Quick Start

### 1. Start the Java 21 Backend (`http://localhost:8080`)

```powershell
cd backend
$env:JAVA_HOME = "C:\Users\LENOVO\.jdks\openjdk-21.0.1"   # if default java on PATH is older
$env:CAREERPILOT_AI_PROVIDER = "gemini"                    # or openrouter / groq / ollama
$env:CAREERPILOT_AI_KEY = "your-free-api-key"              # optional for Quick Score / Quick Extract
mvn spring-boot:run
```

Run Java tests:

```powershell
cd backend
mvn test
```

### 2. Build & Load the Chrome Extension

```powershell
cd extension
npm install
npm run build
```

Load `extension/.output/chrome-mv3` in `chrome://extensions` (Developer mode → Load unpacked).
In the Side Panel **AI Setup** tab, pick **Java Spring Boot Backend (Shared Quota)** (or **Auto** for Chrome Built-in AI / Ollama / BYOK).
