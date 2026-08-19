import { createOpenAiCompatibleClient } from "./openaiCompatible.js";

/**
 * Builds an LLM client once at process start from env-backed config.
 * Changing provider or model requires a restart.
 * @param {{ llmType: string, llmUrl: string, llmToken: string, llmModel: string, llmTimeoutMs: number, log: object }} config
 */
export function createLlmClient(config) {
  switch (config.llmType) {
    case "openai":
      return createOpenAiCompatibleClient({
        url: config.llmUrl,
        token: config.llmToken,
        model: config.llmModel,
        timeoutMs: config.llmTimeoutMs,
        log: config.log,
      });
    default:
      throw new Error(`Unsupported LLM_TYPE "${config.llmType}". Supported: openai`);
  }
}
