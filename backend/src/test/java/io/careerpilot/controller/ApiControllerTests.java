package io.careerpilot.controller;

import io.careerpilot.model.Models.*;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;

import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.options;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@SpringBootTest
@AutoConfigureMockMvc
class ApiControllerTests {

    @Autowired
    private MockMvc mockMvc;

    @Test
    void healthAndQuotaEndpointsReturnOk() throws Exception {
        mockMvc.perform(get("/api/v1/health"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("ok"))
                .andExpect(jsonPath("$.service").value("careerpilot-backend"));

        mockMvc.perform(get("/api/v1/quota").header("X-User-Id", "user-test-1"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.limit").value(5))
                .andExpect(jsonPath("$.remaining").value(5));
    }

    @Test
    void corsAllowsChromeExtensionOrigin() throws Exception {
        mockMvc.perform(options("/api/v1/evaluate")
                        .header("Origin", "chrome-extension://abcdefghijklmnop")
                        .header("Access-Control-Request-Method", "POST")
                        .header("Access-Control-Request-Headers", "content-type,x-user-id,x-ai-provider,x-ai-key,x-ai-model"))
                .andExpect(status().isOk())
                .andExpect(header().string("Access-Control-Allow-Origin", "chrome-extension://abcdefghijklmnop"));
    }

    @Test
    void evaluateQuickScoreWorksEndToEndWithoutConsumingAiQuota() throws Exception {
        String payload = """
                {
                  "useAi": false,
                  "jd": {
                    "url": "https://linkedin.com/jobs/view/1",
                    "platform": "linkedin",
                    "title": "Senior Java Developer",
                    "company": "Trois Infotech",
                    "rawText": "Looking for Java, Spring Boot, PostgreSQL, MongoDB.",
                    "sanitizedText": "",
                    "isLikelyClosed": false,
                    "injectionWarnings": []
                  },
                  "cv": {
                    "fullName": "Aarav",
                    "email": "a@example.com",
                    "skills": [{"category": "Backend", "items": ["Java", "Spring Boot", "PostgreSQL"]}],
                    "experience": [],
                    "projects": [],
                    "education": []
                  },
                  "profile": {"targetRoles": ["Java Developer"], "dealbreakers": []}
                }
                """;
        mockMvc.perform(post("/api/v1/evaluate")
                        .header("X-User-Id", "quota-check-user")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(payload))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.evaluation.providerUsed").value("java-deterministic (no AI)"))
                .andExpect(jsonPath("$.evaluation.missingSkills[0]").value("MongoDB"))
                .andExpect(jsonPath("$.quota.remaining").value(5));
    }

    @Test
    void parseCvDeterministicEndpointWorksWithoutAiKey() throws Exception {
        String payload = """
                {"rawText":"Priya Nair\\npriya@example.com\\nJava, Spring Boot, PostgreSQL","useAi":false}
                """;
        mockMvc.perform(post("/api/v1/cv/parse")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(payload))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.cv.fullName").value("Priya Nair"))
                .andExpect(jsonPath("$.cv.email").value("priya@example.com"));
    }

    @Test
    void tailorAndExportEndpointsWorkEndToEndWithoutAiQuota() throws Exception {
        String tailorPayload = """
                {
                  "useAi": false,
                  "cv": {
                    "fullName": "Priya Nair",
                    "email": "priya@example.com",
                    "phone": "+91 9999999999",
                    "location": "Kochi",
                    "links": {"linkedin": "linkedin.com/in/priya", "github": "", "portfolio": ""},
                    "summary": "Java backend developer",
                    "experience": [{
                      "id": "exp-1",
                      "company": "FinCorp",
                      "role": "Backend Engineer",
                      "location": "Kochi",
                      "dates": "2023 - Present",
                      "bullets": ["Maintained batch scripts", "Built Spring Boot APIs with PostgreSQL improving throughput by 25%"]
                    }],
                    "projects": [],
                    "education": [{"id": "ed-1", "institution": "CUSAT", "degree": "B.Tech", "location": "Kochi", "dates": "2019 - 2023", "coursework": ""}],
                    "skills": [{"category": "Backend", "items": ["Java", "Spring Boot", "PostgreSQL"]}],
                    "rawText": "Priya Nair Java Spring Boot PostgreSQL 25%"
                  },
                  "evaluation": {
                    "id": "eval-100",
                    "jd": {
                      "url": "https://linkedin.com/jobs/view/100",
                      "platform": "linkedin",
                      "title": "Java Engineer",
                      "company": "Trois",
                      "location": "Remote",
                      "rawText": "Java Spring Boot PostgreSQL",
                      "sanitizedText": "Java Spring Boot PostgreSQL",
                      "isLikelyClosed": false,
                      "injectionWarnings": [],
                      "extractedAt": "2026-12-08T00:00:00Z"
                    },
                    "globalScore": 8.4,
                    "decision": "Apply Now",
                    "dimensions": {"cvMatch": 8.4, "roleAlignment": 8.5, "compensationFit": 8.0, "cultureSignals": 8.0, "redFlagDeductions": 0.0},
                    "weightedRequirements": [],
                    "missingSkills": [],
                    "redFlags": [],
                    "summary": "Strong match",
                    "evaluatedAt": "2026-12-08T00:00:00Z",
                    "providerUsed": "java-deterministic (no AI)"
                  },
                  "profile": {"targetRoles": ["Java Engineer"], "dealbreakers": []}
                }
                """;

        String responseBody = mockMvc.perform(post("/api/v1/cv/tailor")
                        .header("X-User-Id", "tailor-test-user")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(tailorPayload))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.factCheck.passed").value(true))
                .andExpect(jsonPath("$.tailoredCv.targetCompany").value("Trois"))
                .andExpect(jsonPath("$.skillGap.existing[0]").value("Java"))
                .andExpect(jsonPath("$.keywordCoverage.coveragePercent").value(100))
                .andExpect(jsonPath("$.quota.remaining").value(5))
                .andReturn()
                .getResponse()
                .getContentAsString();

        String tailoredJson = new com.fasterxml.jackson.databind.ObjectMapper()
                .readTree(responseBody)
                .get("tailoredCv")
                .toString();

        String exportPayload = "{\"tailoredCv\":" + tailoredJson + "}";
        mockMvc.perform(post("/api/v1/cv/export/html")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(exportPayload))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.filename").value("cv-priya-nair-trois.html"));

        mockMvc.perform(post("/api/v1/cv/export/latex")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(exportPayload))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.filename").value("cv-priya-nair-trois.tex"));
    }

    @Test
    void outreachGenerateAndCoverLetterPrintEndpointsWorkWithoutAiQuota() throws Exception {
        String payload = """
                {
                  "useAi": false,
                  "contactType": "recruiter",
                  "emailVariant": "hr_application",
                  "tone": "direct",
                  "linkedinCharLimit": 200,
                  "whyCompany": "Your payments APIs align with my Spring Boot work.",
                  "cv": {
                    "fullName": "Priya Nair",
                    "email": "priya@example.com",
                    "phone": "+91 9999999999",
                    "links": {"linkedin": "linkedin.com/in/priya", "github": "github.com/priya"},
                    "experience": [{
                      "id": "exp-1",
                      "company": "FinCorp",
                      "role": "Backend Engineer",
                      "dates": "2023 - Present",
                      "bullets": ["Built Spring Boot APIs with PostgreSQL improving throughput by 25%"]
                    }],
                    "skills": [{"category": "Backend", "items": ["Java", "Spring Boot", "PostgreSQL"]}]
                  },
                  "evaluation": {
                    "id": "eval-200",
                    "jd": {
                      "url": "https://linkedin.com/jobs/view/200",
                      "platform": "linkedin",
                      "title": "Java Engineer",
                      "company": "Trois",
                      "rawText": "Requirements:\\n- Java, Spring Boot, PostgreSQL",
                      "sanitizedText": "Requirements:\\n- Java, Spring Boot, PostgreSQL"
                    },
                    "globalScore": 8.4,
                    "decision": "Apply Now"
                  },
                  "profile": {"noticePeriodDays": 30, "workAuthorization": "Citizen"}
                }
                """;

        String body = mockMvc.perform(post("/api/v1/outreach/generate")
                        .header("X-User-Id", "outreach-test-user")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(payload))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.outreach.linkedinCharLimit").value(200))
                .andExpect(jsonPath("$.outreach.targetCompany").value("Trois"))
                .andExpect(jsonPath("$.quota.remaining").value(5))
                .andReturn()
                .getResponse()
                .getContentAsString();

        String outreachJson = new com.fasterxml.jackson.databind.ObjectMapper()
                .readTree(body)
                .get("outreach")
                .toString();

        mockMvc.perform(post("/api/v1/outreach/cover-letter/html")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"outreach\":" + outreachJson + ",\"cv\":{\"fullName\":\"Priya Nair\",\"email\":\"priya@example.com\"}}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.filename").value("cover-letter-priya-nair-trois.html"));

        mockMvc.perform(post("/api/v1/outreach/cover-letter/pdf")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"outreach\":" + outreachJson + ",\"cv\":{\"fullName\":\"Priya Nair\",\"email\":\"priya@example.com\"},\"pageFormat\":\"a4\",\"maxPages\":1}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.filename").value("cover-letter-priya-nair-trois.pdf"))
                .andExpect(jsonPath("$.pageCount").value(1))
                .andExpect(jsonPath("$.pageFormat").value("a4"))
                .andExpect(jsonPath("$.base64Pdf").isNotEmpty());
    }

    @Test
    void exportCvPdfEndpointReturnsBase64PdfAndPageFillMetrics() throws Exception {
        String pdfPayload = """
                {
                  "pageFormat": "letter",
                  "maxPages": 1,
                  "tailoredCv": {
                    "evaluationId": "eval-pdf-1",
                    "targetCompany": "Trois",
                    "targetRole": "Java Engineer",
                    "fullName": "Priya Nair",
                    "email": "priya@example.com",
                    "phone": "+91 9999999999",
                    "location": "Kochi",
                    "links": {"linkedin": "linkedin.com/in/priya", "github": "", "portfolio": ""},
                    "summary": "Backend Java 21 developer.",
                    "experience": [{
                      "id": "exp-1",
                      "company": "FinCorp",
                      "role": "Backend Engineer",
                      "location": "Kochi",
                      "dates": "2023 - Present",
                      "bullets": ["Built Spring Boot APIs with PostgreSQL"]
                    }],
                    "projects": [],
                    "education": [{"id": "ed-1", "institution": "CUSAT", "degree": "B.Tech", "location": "Kochi", "dates": "2019 - 2023", "coursework": ""}],
                    "skills": [{"category": "Backend", "items": ["Java", "Spring Boot", "PostgreSQL"]}]
                  }
                }
                """;
        mockMvc.perform(post("/api/v1/cv/export/pdf")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(pdfPayload))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.filename").value("cv-priya-nair-trois.pdf"))
                .andExpect(jsonPath("$.pageCount").value(1))
                .andExpect(jsonPath("$.overflows").value(false))
                .andExpect(jsonPath("$.base64Pdf").isNotEmpty());
    }

    @Test
    void trackerEndpointsSummarizeCheckDuplicatesAndExport() throws Exception {
        String entriesJson = """
                [
                  {
                    "id": "trk-1",
                    "evaluationId": "eval-1",
                    "date": "2026-12-01",
                    "company": "Trois",
                    "role": "Java Engineer",
                    "url": "https://linkedin.com/jobs/view/1",
                    "score": 8.2,
                    "status": "Ready",
                    "pdfReady": true,
                    "notes": "Strong match"
                  }
                ]
                """;

        mockMvc.perform(post("/api/v1/tracker/summary")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"entries\":" + entriesJson + "}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.total").value(1))
                .andExpect(jsonPath("$.readyToApplyCount").value(1))
                .andExpect(jsonPath("$.pdfReadyCount").value(1));

        mockMvc.perform(post("/api/v1/tracker/duplicate-check")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"candidate\":{\"id\":\"trk-2\",\"company\":\"Trois\",\"role\":\"Java Engineer\",\"url\":\"https://linkedin.com/jobs/view/1?ref=search\"},\"entries\":" + entriesJson + "}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.duplicate").value(true));

        mockMvc.perform(post("/api/v1/tracker/export/markdown")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"entries\":" + entriesJson + "}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.content").value(org.hamcrest.Matchers.containsString("Trois")));
    }

    @Test
    void analyticsGapsAndProjectsEndpointsReturnAggregatedGapsAndBlueprints() throws Exception {
        String payload = """
                {
                  "evaluations": [
                    {
                      "id": "e1",
                      "jd": {"title": "Java Dev", "company": "Acme", "platform": "linkedin"},
                      "globalScore": 4.0,
                      "missingSkills": ["Docker", "Kubernetes"],
                      "weightedRequirements": []
                    },
                    {
                      "id": "e2",
                      "jd": {"title": "Platform Dev", "company": "Beta", "platform": "linkedin"},
                      "globalScore": 6.0,
                      "missingSkills": ["Docker"],
                      "weightedRequirements": []
                    }
                  ],
                  "entries": [
                    {"id": "t1", "company": "Acme", "role": "Java Dev", "platform": "linkedin", "score": 4.0, "status": "Applied"},
                    {"id": "t2", "company": "Beta", "role": "Platform Dev", "platform": "linkedin", "score": 6.0, "status": "Interview"}
                  ],
                  "cv": {
                    "fullName": "Priya Nair",
                    "skills": [{"category": "Backend", "items": ["Java", "Spring Boot"]}]
                  }
                }
                """;

        mockMvc.perform(post("/api/v1/analytics/gaps")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(payload))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.totalEvaluationsAnalyzed").value(2))
                .andExpect(jsonPath("$.recurringGaps[0].skill").value("Docker"))
                .andExpect(jsonPath("$.recurringGaps[0].occurrences").value(2))
                .andExpect(jsonPath("$.funnel.interviewCount").value(1))
                .andExpect(jsonPath("$.recommendedProjects").isNotEmpty());
    }

    @Test
    void autopilotPrepareAndAnswersEndpointsWorkEndToEndWithoutAiQuota() throws Exception {
        String qualifiedPayload = """
                {
                  "useAi": false,
                  "minScoreThreshold": 3.5,
                  "pageFormat": "letter",
                  "maxPages": 1,
                  "hiddenBlockCount": 0,
                  "jd": {
                    "url": "https://boards.greenhouse.io/trois/jobs/1",
                    "platform": "greenhouse",
                    "title": "Senior Java Developer",
                    "company": "Trois",
                    "location": "Remote",
                    "rawText": "Looking for Java, Spring Boot, PostgreSQL, Docker.",
                    "sanitizedText": "",
                    "isLikelyClosed": false,
                    "injectionWarnings": []
                  },
                  "cv": {
                    "fullName": "Priya Nair",
                    "email": "priya@example.com",
                    "phone": "+91 9999999999",
                    "location": "Kochi, India",
                    "links": {"linkedin": "https://linkedin.com/in/priya", "github": "https://github.com/priya", "portfolio": ""},
                    "summary": "Backend Java 21 and Spring Boot engineer.",
                    "experience": [{
                      "id": "exp-1",
                      "company": "FinCorp",
                      "role": "Backend Engineer",
                      "location": "Kochi",
                      "dates": "2023 - Present",
                      "bullets": ["Built Spring Boot APIs with PostgreSQL and Docker improving throughput by 25%"]
                    }],
                    "projects": [],
                    "education": [{"id": "ed-1", "institution": "CUSAT", "degree": "B.Tech", "location": "Kochi", "dates": "2019 - 2023", "coursework": ""}],
                    "skills": [{"category": "Backend", "items": ["Java", "Spring Boot", "PostgreSQL", "Docker"]}]
                  },
                  "profile": {
                    "targetRoles": ["Java Developer"],
                    "workAuthorization": "Authorized (Citizen)",
                    "noticePeriodDays": 30,
                    "dealbreakers": []
                  }
                }
                """;

        String prepareBody = mockMvc.perform(post("/api/v1/autopilot/prepare")
                        .header("X-User-Id", "autopilot-test-user")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(qualifiedPayload))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.packet.qualified").value(true))
                .andExpect(jsonPath("$.packet.tailoredCv.targetCompany").value("Trois"))
                .andExpect(jsonPath("$.packet.cvPdf.base64Pdf").isNotEmpty())
                .andExpect(jsonPath("$.packet.cvPdf.filename").value("cv-priya-nair-trois.pdf"))
                .andExpect(jsonPath("$.packet.outreach.targetCompany").value("Trois"))
                .andExpect(jsonPath("$.packet.autofillPayload.firstName").value("Priya"))
                .andExpect(jsonPath("$.packet.autofillPayload.lastName").value("Nair"))
                .andExpect(jsonPath("$.packet.autofillPayload.email").value("priya@example.com"))
                .andExpect(jsonPath("$.packet.autofillPayload.workAuthorization").value("Authorized (Citizen)"))
                .andExpect(jsonPath("$.packet.autofillPayload.noticePeriodDays").value(30))
                .andExpect(jsonPath("$.packet.autofillPayload.cvPdfBase64").isNotEmpty())
                .andExpect(jsonPath("$.packet.autofillPayload.coverPdfBase64").isNotEmpty())
                .andExpect(jsonPath("$.quota.remaining").value(5))
                .andReturn()
                .getResponse()
                .getContentAsString();

        var root = new com.fasterxml.jackson.databind.ObjectMapper().readTree(prepareBody);
        String tailoredJson = root.path("packet").path("tailoredCv").toString();
        String outreachJson = root.path("packet").path("outreach").toString();

        String answersPayload = """
                {
                  "cv": {
                    "fullName": "Priya Nair",
                    "email": "priya@example.com",
                    "phone": "+91 9999999999",
                    "location": "Kochi, India",
                    "links": {"linkedin": "https://linkedin.com/in/priya", "github": "https://github.com/priya", "portfolio": ""}
                  },
                  "profile": {"workAuthorization": "Authorized (Citizen)", "noticePeriodDays": 30},
                  "tailoredCv": %s,
                  "outreach": %s,
                  "pageFormat": "letter",
                  "maxPages": 1
                }
                """.formatted(tailoredJson, outreachJson);

        mockMvc.perform(post("/api/v1/autopilot/answers")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(answersPayload))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.fullName").value("Priya Nair"))
                .andExpect(jsonPath("$.cvPdfFilename").value("cv-priya-nair-trois.pdf"))
                .andExpect(jsonPath("$.coverPdfFilename").value("cover-letter-priya-nair-trois.pdf"))
                .andExpect(jsonPath("$.cvPdfBase64").isNotEmpty());

        String belowThresholdPayload = qualifiedPayload.replace("\"minScoreThreshold\": 3.5", "\"minScoreThreshold\": 4.9")
                .replace("Java, Spring Boot, PostgreSQL, Docker.", "Rust, Go, Kubernetes, Terraform, Kafka.");
        mockMvc.perform(post("/api/v1/autopilot/prepare")
                        .header("X-User-Id", "autopilot-test-user")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(belowThresholdPayload))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.packet.qualified").value(false))
                .andExpect(jsonPath("$.packet.tailoredCv").doesNotExist())
                .andExpect(jsonPath("$.packet.cvPdf").doesNotExist())
                .andExpect(jsonPath("$.packet.autofillPayload.email").value("priya@example.com"));
    }
}
