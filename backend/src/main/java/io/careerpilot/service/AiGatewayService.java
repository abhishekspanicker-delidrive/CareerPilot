package io.careerpilot.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import io.careerpilot.config.AppConfig.AiProperties;
import org.springframework.http.MediaType;
import org.springframework.stereotype.Service;
import org.springframework.web.client.RestClient;

import java.util.List;
import java.util.Map;

@Service
public class AiGatewayService {

    public record AiResult(String text, String provider, String model) {}

    private final AiProperties aiProperties;
    private final ObjectMapper objectMapper;
    private final RestClient restClient;

    public AiGatewayService(AiProperties aiProperties, ObjectMapper objectMapper) {
        this.aiProperties = aiProperties;
        this.objectMapper = objectMapper;
        this.restClient = RestClient.create();
    }

    public boolean isConfigured() {
        String provider = aiProperties.getProvider().toLowerCase();
        if ("ollama".equals(provider)) {
            return aiProperties.getOllamaUrl() != null && !aiProperties.getOllamaUrl().isBlank();
        }
        return aiProperties.getApiKey() != null && !aiProperties.getApiKey().isBlank();
    }

    public AiResult generateJson(String systemPrompt, String userPrompt, double temperature) {
        return generateJson(systemPrompt, userPrompt, temperature, null, null, null);
    }

    public AiResult generateJson(
            String systemPrompt,
            String userPrompt,
            double temperature,
            String overrideProvider,
            String overrideKey,
            String overrideModel
    ) {
        String provider = (overrideProvider != null && !overrideProvider.isBlank())
                ? overrideProvider.trim().toLowerCase()
                : aiProperties.getProvider().toLowerCase();
        String apiKey = (overrideKey != null && !overrideKey.isBlank())
                ? overrideKey.trim()
                : aiProperties.getApiKey();
        String model = (overrideModel != null && !overrideModel.isBlank())
                ? overrideModel.trim()
                : aiProperties.getModel();

        if ("ollama".equals(provider)) {
            return callOllama(systemPrompt, userPrompt, temperature, model);
        }
        if ("gemini".equals(provider)) {
            return callGemini(systemPrompt, userPrompt, temperature, apiKey, model);
        }
        return callOpenAiCompatible(provider, systemPrompt, userPrompt, temperature, apiKey, model);
    }

    static String resolveGeminiUrl(String key, String model) {
        if (key != null && key.trim().startsWith("AQ.")) {
            return "https://aiplatform.googleapis.com/v1/publishers/google/models/" + model + ":generateContent";
        }
        return "https://generativelanguage.googleapis.com/v1beta/models/" + model + ":generateContent?key=" + key.trim();
    }

    private AiResult callGemini(String systemPrompt, String userPrompt, double temperature, String key, String model) {
        if (key == null || key.isBlank()) {
            throw new IllegalStateException("Backend CAREERPILOT_AI_KEY is not configured.");
        }
        String trimmedKey = key.trim();
        boolean isVertexExpress = trimmedKey.startsWith("AQ.");
        String url = resolveGeminiUrl(trimmedKey, model);

        Map<String, Object> body = Map.of(
                "systemInstruction", Map.of("parts", List.of(Map.of("text", systemPrompt))),
                "contents", List.of(Map.of("role", "user", "parts", List.of(Map.of("text", userPrompt)))),
                "generationConfig", Map.of(
                        "temperature", temperature,
                        "responseMimeType", "application/json"
                )
        );

        RestClient.RequestBodySpec req = restClient.post()
                .uri(url)
                .contentType(MediaType.APPLICATION_JSON);
        if (isVertexExpress) {
            req = req.header("x-goog-api-key", trimmedKey);
        }

        String response = req
                .body(body)
                .retrieve()
                .body(String.class);

        try {
            JsonNode root = objectMapper.readTree(response);
            String text = root.path("candidates").path(0).path("content").path("parts").path(0).path("text").asText("");
            if (text.isBlank()) throw new IllegalStateException("Gemini returned empty response.");
            return new AiResult(text, isVertexExpress ? "managed:vertex-express" : "managed:gemini", model);
        } catch (Exception e) {
            throw new IllegalStateException("Failed to parse Gemini response: " + e.getMessage(), e);
        }
    }

    private AiResult callOllama(String systemPrompt, String userPrompt, double temperature, String model) {
        String baseUrl = aiProperties.getOllamaUrl().replaceAll("/+$", "");
        Map<String, Object> body = Map.of(
                "model", model,
                "stream", false,
                "format", "json",
                "options", Map.of("temperature", temperature),
                "messages", List.of(
                        Map.of("role", "system", "content", systemPrompt),
                        Map.of("role", "user", "content", userPrompt)
                )
        );

        String response = restClient.post()
                .uri(baseUrl + "/api/chat")
                .contentType(MediaType.APPLICATION_JSON)
                .body(body)
                .retrieve()
                .body(String.class);

        try {
            JsonNode root = objectMapper.readTree(response);
            String text = root.path("message").path("content").asText("");
            if (text.isBlank()) throw new IllegalStateException("Ollama returned empty response.");
            return new AiResult(text, "managed:ollama", model);
        } catch (Exception e) {
            throw new IllegalStateException("Failed to parse Ollama response: " + e.getMessage(), e);
        }
    }

    private AiResult callOpenAiCompatible(String provider, String systemPrompt, String userPrompt, double temperature, String key, String model) {
        if (key == null || key.isBlank()) {
            throw new IllegalStateException("Backend CAREERPILOT_AI_KEY is not configured.");
        }
        String url = (aiProperties.getBaseUrl() != null && !aiProperties.getBaseUrl().isBlank())
                ? aiProperties.getBaseUrl()
                : switch (provider) {
                    case "openrouter" -> "https://openrouter.ai/api/v1/chat/completions";
                    case "groq" -> "https://api.groq.com/openai/v1/chat/completions";
                    default -> "https://api.openai.com/v1/chat/completions";
                };
        Map<String, Object> body = new java.util.HashMap<>();
        body.put("model", model);
        body.put("temperature", temperature);
        if (!"openrouter".equals(provider)) {
            body.put("response_format", Map.of("type", "json_object"));
        }
        body.put("messages", List.of(
                Map.of("role", "system", "content", systemPrompt),
                Map.of("role", "user", "content", userPrompt)
        ));

        RestClient.RequestBodySpec req = restClient.post()
                .uri(url)
                .contentType(MediaType.APPLICATION_JSON)
                .header("Authorization", "Bearer " + key.trim());
        if ("openrouter".equals(provider)) {
            req = req.header("X-Title", "CareerPilot");
        }

        String response = req
                .body(body)
                .retrieve()
                .body(String.class);

        try {
            JsonNode root = objectMapper.readTree(response);
            String text = root.path("choices").path(0).path("message").path("content").asText("");
            if (text.isBlank()) throw new IllegalStateException(provider + " returned empty response.");
            return new AiResult(text, "managed:" + provider, model);
        } catch (Exception e) {
            throw new IllegalStateException("Failed to parse " + provider + " response: " + e.getMessage(), e);
        }
    }
}
