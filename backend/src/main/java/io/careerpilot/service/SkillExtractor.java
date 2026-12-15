package io.careerpilot.service;

import org.springframework.stereotype.Service;

import java.util.*;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Skill vocabulary and canonicalizer adapted from career-ops (`skill-extract.mjs`).
 * MIT License — Copyright (c) 2026 Santiago Fernández de Valderrama.
 */
@Service
public class SkillExtractor {

    private static final List<String> SKILL_TOKENS = List.of(
            // Languages
            "JavaScript", "TypeScript", "Python", "Ruby", "Java", "Golang", "Rust", "PHP",
            "Kotlin", "Swift", "Scala", "Elixir", "C\\+\\+", "C#", "\\.NET", "SQL",
            // Frontend / frameworks
            "React Native", "React", "Angular", "Vue\\.?js", "Svelte", "Next\\.?js",
            "Django", "Flask", "FastAPI", "Rails", "Laravel", "Symfony", "Spring Boot", "Spring",
            "Node\\.?js", "NodeJS", "Tailwind CSS",
            // Data stores
            "MongoDB", "MySQL", "PostgreSQL", "Postgres", "Redis", "Elasticsearch",
            "Snowflake", "BigQuery", "Databricks", "DynamoDB", "Cassandra",
            // APIs / messaging
            "GraphQL", "gRPC", "Kafka", "RabbitMQ", "REST",
            // Cloud / infra
            "AWS", "GCP", "Azure", "Docker", "Kubernetes", "k8s", "Terraform",
            "Ansible", "Helm", "Jenkins", "GitHub Actions", "GitLab CI", "CI/CD",
            "Prometheus", "Grafana", "Datadog", "Supabase", "Inngest",
            // Data / ML / AI
            "PyTorch", "TensorFlow", "scikit-learn", "sklearn", "Pandas", "NumPy", "Spark",
            "Airflow", "dbt", "MLOps", "MLflow", "LangChain", "LlamaIndex",
            "Hugging Face", "HuggingFace", "RAG", "LLMs?", "Large Language Models?",
            "Prompt Engineering", "Computer Vision", "NLP", "Natural Language Processing",
            "Retrieval-Augmented Generation", "Retrieval Augmented Generation",
            "Function Calling", "Tool Calling",
            // Analytics / enterprise
            "Tableau", "Power BI", "Looker", "Salesforce", "SAP",
            // Testing / QA
            "JUnit", "TestNG", "NUnit", "xUnit", "MSTest", "Cucumber", "Mockito",
            "Jest", "pytest", "Selenium", "Playwright", "Cypress", "Karate", "Postman",
            "Vitest", "TDD", "BDD",
            // Observability
            "OpenTelemetry", "OTel", "ELK", "Splunk", "CloudWatch",
            // Certifications / methodologies
            "PMI-ACP", "PMI ACP", "PgMP", "CAPM", "PMBOK", "PMP",
            "PRINCE2", "PRINCE 2",
            "Certified Scrum Product Owner", "Certified ScrumMaster", "Certified Scrum Master", "CSPO",
            "ITIL", "COBIT", "TOGAF",
            "Lean Six Sigma", "Lean Six-Sigma", "Six Sigma", "Six-Sigma",
            "CISSP", "CISM", "CIPP",
            // Marketing / GTM / ops
            "Account-Based Marketing", "Account Based Marketing", "ABM",
            "Demand-Side Platform", "Demand Side Platform", "DSPs", "DSP",
            "Programmatic Advertising", "Programmatic Display", "Programmatic Media", "Programmatic Buying",
            "Media Agency Management", "Media Agencies", "Media Agency",
            "Demand Generation", "Demand Gen", "Marketing Automation", "Marketing Operations",
            "Revenue Operations", "RevOps", "Lifecycle Marketing", "Growth Marketing",
            "Product Marketing", "Partner Marketing", "Performance Marketing", "Field Marketing",
            "Content Marketing", "Email Marketing", "Paid Media", "Paid Social", "Paid Search",
            "Conversion Rate Optimization", "Marketing Mix Modeling", "Media Mix Modeling",
            "Incrementality", "Lead Scoring", "Marketing Attribution",
            "SEMrush", "SEO", "SEM", "PPC",
            "HubSpot", "Marketo", "Pardot", "Braze", "Klaviyo", "OneSignal", "Intercom",
            "Ahrefs", "Demandbase", "6sense", "Google Tag Manager", "Google Analytics",
            "Google Ads", "GA4", "Amplitude", "Mixpanel", "n8n", "Zapier"
    );

    private static final Pattern SKILL_PATTERN = Pattern.compile(
            "(?<!\\w)(?:" + String.join("|", SKILL_TOKENS) + ")(?!\\w)",
            Pattern.CASE_INSENSITIVE
    );

    private static final Pattern SAFE_CERT_PATTERN = Pattern.compile("(?<!\\w)SAFe(?!\\w)");
    private static final Pattern GO_SKILL_PATTERN = Pattern.compile("(?<!\\w)Go(?![\\w-])");
    private static final Pattern FINE_TUNING_PATTERN = Pattern.compile("(?<!\\w)fine[- ]?tuning(?!\\w)", Pattern.CASE_INSENSITIVE);
    private static final Pattern MODEL_FINE_TUNING = Pattern.compile(
            "(?<!\\w)models?\\s+fine[- ]?tuning(?!\\w)|(?<!\\w)fine[- ]?tuning\\s+(?:of\\s+)?models?(?!\\w)",
            Pattern.CASE_INSENSITIVE
    );
    private static final Pattern LIST_ENTRY_SEPARATOR = Pattern.compile("([,;:|/()\\[\\]\"•·])");
    private static final Pattern FINE_TUNING_ENTRY = Pattern.compile("^(?:[-*+]\\s+)?[*_]*fine[- ]?tuning[*_.]*$", Pattern.CASE_INSENSITIVE);

    private static final Set<String> MODEL_SKILLS = Set.of(
            "PyTorch", "TensorFlow", "scikit-learn", "MLOps", "MLflow", "LangChain",
            "LlamaIndex", "Hugging Face", "RAG", "LLMs", "Prompt Engineering",
            "Computer Vision", "NLP"
    );

    private static final Map<String, String> DISPLAY = new HashMap<>();
    private static final Map<String, String> CANONICAL = new HashMap<>();

    static {
        for (String token : SKILL_TOKENS) {
            String display = token.replace("\\", "").replace("?", "");
            DISPLAY.put(display.toLowerCase(Locale.ROOT), display);
        }

        CANONICAL.put("k8s", "Kubernetes");
        CANONICAL.put("golang", "Go");
        CANONICAL.put("postgres", "PostgreSQL");
        CANONICAL.put("nodejs", "Node.js");
        CANONICAL.put("node.js", "Node.js");
        CANONICAL.put("nodejs.", "Node.js");
        CANONICAL.put("vuejs", "Vue.js");
        CANONICAL.put("vue.js", "Vue.js");
        CANONICAL.put("nextjs", "Next.js");
        CANONICAL.put("next.js", "Next.js");
        CANONICAL.put("tailwind css", "Tailwind CSS");
        CANONICAL.put("llm", "LLMs");
        CANONICAL.put("llms", "LLMs");
        CANONICAL.put("finetuning", "Fine-tuning");
        CANONICAL.put("fine-tuning", "Fine-tuning");
        CANONICAL.put("fine tuning", "Fine-tuning");
        CANONICAL.put("power bi", "Power BI");
        CANONICAL.put("github actions", "GitHub Actions");
        CANONICAL.put("gitlab ci", "GitLab CI");
        CANONICAL.put("ci/cd", "CI/CD");
        CANONICAL.put("hugging face", "Hugging Face");
        CANONICAL.put("huggingface", "Hugging Face");
        CANONICAL.put("react native", "React Native");
        CANONICAL.put("prompt engineering", "Prompt Engineering");
        CANONICAL.put("computer vision", "Computer Vision");
        CANONICAL.put("scikit-learn", "scikit-learn");
        CANONICAL.put("sklearn", "scikit-learn");
        CANONICAL.put("c++", "C++");
        CANONICAL.put("c#", "C#");
        CANONICAL.put(".net", ".NET");
        CANONICAL.put("nlp", "NLP");
        CANONICAL.put("rag", "RAG");
        CANONICAL.put("sql", "SQL");
        CANONICAL.put("aws", "AWS");
        CANONICAL.put("gcp", "GCP");
        CANONICAL.put("grpc", "gRPC");
        CANONICAL.put("dbt", "dbt");
        CANONICAL.put("mlops", "MLOps");
        CANONICAL.put("mlflow", "MLflow");
        CANONICAL.put("otel", "OpenTelemetry");
        CANONICAL.put("large language model", "LLMs");
        CANONICAL.put("large language models", "LLMs");
        CANONICAL.put("retrieval-augmented generation", "RAG");
        CANONICAL.put("retrieval augmented generation", "RAG");
        CANONICAL.put("natural language processing", "NLP");
        CANONICAL.put("pmp", "PMP");
        CANONICAL.put("pmi-acp", "PMI-ACP");
        CANONICAL.put("pmi acp", "PMI-ACP");
        CANONICAL.put("pgmp", "PgMP");
        CANONICAL.put("capm", "CAPM");
        CANONICAL.put("pmbok", "PMBOK");
        CANONICAL.put("prince2", "PRINCE2");
        CANONICAL.put("prince 2", "PRINCE2");
        CANONICAL.put("cspo", "CSPO");
        CANONICAL.put("certified scrummaster", "Certified ScrumMaster");
        CANONICAL.put("certified scrum master", "Certified ScrumMaster");
        CANONICAL.put("certified scrum product owner", "CSPO");
        CANONICAL.put("itil", "ITIL");
        CANONICAL.put("cobit", "COBIT");
        CANONICAL.put("togaf", "TOGAF");
        CANONICAL.put("lean six sigma", "Lean Six Sigma");
        CANONICAL.put("lean six-sigma", "Lean Six Sigma");
        CANONICAL.put("six sigma", "Six Sigma");
        CANONICAL.put("six-sigma", "Six Sigma");
        CANONICAL.put("cissp", "CISSP");
        CANONICAL.put("cism", "CISM");
        CANONICAL.put("cipp", "CIPP");
        CANONICAL.put("account-based marketing", "ABM");
        CANONICAL.put("account based marketing", "ABM");
        CANONICAL.put("demand-side platform", "DSP");
        CANONICAL.put("demand side platform", "DSP");
        CANONICAL.put("dsps", "DSP");
        CANONICAL.put("programmatic advertising", "Programmatic");
        CANONICAL.put("programmatic display", "Programmatic");
        CANONICAL.put("programmatic media", "Programmatic");
        CANONICAL.put("programmatic buying", "Programmatic");
        CANONICAL.put("media agency management", "Media Agency Management");
        CANONICAL.put("media agencies", "Media Agency Management");
        CANONICAL.put("media agency", "Media Agency Management");
        CANONICAL.put("demand gen", "Demand Generation");
        CANONICAL.put("revenue operations", "RevOps");
        CANONICAL.put("marketing mix modeling", "Media Mix Modeling");
    }

    public String canonicalize(String token) {
        if (token == null) return "";
        String key = token.toLowerCase(Locale.ROOT);
        if (CANONICAL.containsKey(key)) return CANONICAL.get(key);
        if (DISPLAY.containsKey(key)) return DISPLAY.get(key);
        return token;
    }

    private boolean listsFineTuning(String line) {
        Matcher sep = LIST_ENTRY_SEPARATOR.matcher(line);
        List<String> parts = new ArrayList<>();
        int last = 0;
        while (sep.find()) {
            parts.add(line.substring(last, sep.start()));
            parts.add(sep.group(1));
            last = sep.end();
        }
        parts.add(line.substring(last));

        for (int i = 0; i < parts.size(); i += 2) {
            String entry = parts.get(i).trim();
            String nextSep = (i + 1 < parts.size()) ? parts.get(i + 1) : "";
            if (!":".equals(nextSep) && FINE_TUNING_ENTRY.matcher(entry).matches()) {
                return true;
            }
        }
        return false;
    }

    private boolean mentionsFineTuning(String text) {
        for (String line : text.split("\n")) {
            if (!FINE_TUNING_PATTERN.matcher(line).find()) continue;
            if (MODEL_FINE_TUNING.matcher(line).find()) return true;
            if (listsFineTuning(line)) return true;
            Matcher m = SKILL_PATTERN.matcher(line);
            while (m.find()) {
                if (MODEL_SKILLS.contains(canonicalize(m.group()))) return true;
            }
        }
        return false;
    }

    public List<String> extractSkills(String text) {
        if (text == null || text.isBlank()) return List.of();
        Set<String> found = new LinkedHashSet<>();
        Matcher m = SKILL_PATTERN.matcher(text);
        while (m.find()) {
            found.add(canonicalize(m.group()));
        }
        if (GO_SKILL_PATTERN.matcher(text).find()) found.add("Go");
        if (SAFE_CERT_PATTERN.matcher(text).find()) found.add("SAFe");
        if (mentionsFineTuning(text)) found.add("Fine-tuning");
        return List.copyOf(found);
    }
}
