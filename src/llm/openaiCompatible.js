export class LlmError extends Error {
  /**
   * @param {string} message
   * @param {{ status?: number, timeout?: boolean }} [meta]
   */
  constructor(message, meta = {}) {
    super(message);
    this.name = "LlmError";
    this.status = meta.status;
    this.timeout = Boolean(meta.timeout);
  }
}

/**
 * OpenAI-compatible Chat Completions client.
 * History is not sent: a single user message only.
 * @param {{ url: string, token: string, model: string, timeoutMs: number, log: { error: Function, debug: Function } }} options
 */
export function createOpenAiCompatibleClient({
  url,
  token,
  model,
  timeoutMs,
  log,
}) {
  const endpoint = `${url}/chat/completions`;

  return {
    /**
     * @param {string} prompt
     * @returns {Promise<string>}
     */
    async complete(prompt) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);

      try {
        const response = await fetch(endpoint, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            model,
            messages: [{ role: "user", content: prompt }],
          }),
          signal: controller.signal,
        });

        let data;
        try {
          data = await response.json();
        } catch {
          throw new LlmError("Invalid JSON response from LLM", {
            status: response.status,
          });
        }

        if (!response.ok) {
          const description = data?.error?.message ?? response.statusText;
          if (response.status === 401 || response.status === 403) {
            log.error(
              "LLM authentication failed. Check LLM_TOKEN and LLM_URL.",
              response.status,
            );
          } else {
            log.error("LLM request failed", response.status, description);
          }
          throw new LlmError("LLM request failed", { status: response.status });
        }

        const message = data?.choices?.[0]?.message;
        const content = message?.content;
        if (typeof message?.reasoning_content === "string" && message.reasoning_content) {
          log.debug("LLM reasoning_content", message.reasoning_content);
        }
        if (typeof data?.model === "string") {
          log.debug("LLM resolved model", data.model);
        }
        return typeof content === "string" ? content.trim() : "";
      } catch (error) {
        if (error.name === "AbortError") {
          throw new LlmError("LLM request timed out", { timeout: true });
        }
        if (error instanceof LlmError) {
          throw error;
        }
        log.error("LLM request failed", error.message);
        throw new LlmError("LLM request failed");
      } finally {
        clearTimeout(timer);
      }
    },
  };
}
