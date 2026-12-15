package io.careerpilot.config;

import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.web.servlet.config.annotation.CorsRegistry;
import org.springframework.web.servlet.config.annotation.WebMvcConfigurer;

@Configuration
public class AppConfig {

    @Bean
    @ConfigurationProperties(prefix = "careerpilot.quotas")
    public QuotaProperties quotaProperties() {
        return new QuotaProperties();
    }

    @Bean
    @ConfigurationProperties(prefix = "careerpilot.ai")
    public AiProperties aiProperties() {
        return new AiProperties();
    }

    @Bean
    public WebMvcConfigurer corsConfigurer() {
        return new WebMvcConfigurer() {
            @Override
            public void addCorsMappings(CorsRegistry registry) {
                registry.addMapping("/api/**")
                        .allowedOriginPatterns("chrome-extension://*", "http://localhost:*")
                        .allowedMethods("GET", "POST", "OPTIONS")
                        .allowedHeaders("*");
            }
        };
    }

    public static class QuotaProperties {
        private int dailyAiLimit = 5;

        public int getDailyAiLimit() {
            return dailyAiLimit;
        }

        public void setDailyAiLimit(int dailyAiLimit) {
            this.dailyAiLimit = dailyAiLimit;
        }
    }

    public static class AiProperties {
        private String provider = "gemini";
        private String apiKey = "";
        private String model = "gemini-2.5-flash";
        private String ollamaUrl = "http://localhost:11434";
        private String baseUrl = "";

        public String getProvider() {
            return provider;
        }

        public void setProvider(String provider) {
            this.provider = provider;
        }

        public String getApiKey() {
            return apiKey;
        }

        public void setApiKey(String apiKey) {
            this.apiKey = apiKey;
        }

        public String getModel() {
            return model;
        }

        public void setModel(String model) {
            this.model = model;
        }

        public String getOllamaUrl() {
            return ollamaUrl;
        }

        public void setOllamaUrl(String ollamaUrl) {
            this.ollamaUrl = ollamaUrl;
        }

        public String getBaseUrl() {
            return baseUrl;
        }

        public void setBaseUrl(String baseUrl) {
            this.baseUrl = baseUrl;
        }
    }
}
