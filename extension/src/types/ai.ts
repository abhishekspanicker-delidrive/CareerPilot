export type ByokVendor = 'gemini' | 'openrouter' | 'groq' | 'openai' | 'ollama';

export interface BackendSettings {
  backendUrl: string;
  useByok: boolean;
  byokVendor: ByokVendor;
  byokApiKey: string;
  byokModel: string;
}

export interface BackendHealth {
  status: string;
  service: string;
  javaVersion: string;
  aiConfigured: boolean;
}

export interface QuotaStatus {
  limit: number;
  used: number;
  remaining: number;
  resetDate: string;
}
