const TELEGRAM_API_BASE = "https://api.telegram.org";
const DEFAULT_TIMEOUT_MS = 30_000;

export class TelegramApiError extends Error {
  /**
   * @param {string} method
   * @param {number} errorCode
   * @param {string} description
   * @param {number} [retryAfter]
   */
  constructor(method, errorCode, description, retryAfter) {
    super(`Telegram ${method} failed (${errorCode})`);
    this.name = "TelegramApiError";
    this.method = method;
    this.errorCode = errorCode;
    this.description = description;
    this.retryAfter = retryAfter;
  }
}

/**
 * Thin Bot API client. Token is never written to logs.
 * @param {{ token: string, log: { error: Function, debug: Function } }} options
 */
export function createTelegramApi({ token, log }) {
  const botUrl = `${TELEGRAM_API_BASE}/bot${token}`;

  /**
   * @param {string} method
   * @param {Record<string, unknown>} payload
   * @param {{ timeoutMs?: number, signal?: AbortSignal }} [options]
   */
  async function call(method, payload = {}, options = {}) {
    const { timeoutMs = DEFAULT_TIMEOUT_MS, signal } = options;
    const controller = new AbortController();
    const timer = timeoutMs
      ? setTimeout(() => controller.abort(), timeoutMs)
      : undefined;

    const onAbort = () => controller.abort();
    if (signal) {
      if (signal.aborted) {
        controller.abort();
      } else {
        signal.addEventListener("abort", onAbort, { once: true });
      }
    }

    try {
      const response = await fetch(`${botUrl}/${method}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
        signal: controller.signal,
      });

      let data;
      try {
        data = await response.json();
      } catch {
        throw new TelegramApiError(
          method,
          response.status,
          "Invalid JSON response",
        );
      }

      if (!data?.ok) {
        const errorCode = data?.error_code ?? response.status;
        const description = data?.description ?? response.statusText;
        log.error(`Telegram ${method} failed`, errorCode, description);
        throw new TelegramApiError(
          method,
          errorCode,
          description,
          data?.parameters?.retry_after,
        );
      }

      return data.result;
    } catch (error) {
      if (error instanceof TelegramApiError || error.name === "AbortError") {
        throw error;
      }
      log.error(`Telegram ${method} failed`, error.message);
      throw error;
    } finally {
      if (timer) {
        clearTimeout(timer);
      }
      signal?.removeEventListener("abort", onAbort);
    }
  }

  return {
    deleteWebhook(dropPendingUpdates = false) {
      return call("deleteWebhook", {
        drop_pending_updates: dropPendingUpdates,
      });
    },

    getUpdates({
      offset,
      timeout,
      limit,
      allowedUpdates,
      signal,
      timeoutMs,
    }) {
      return call(
        "getUpdates",
        {
          offset,
          timeout,
          limit,
          allowed_updates: allowedUpdates,
        },
        { signal, timeoutMs },
      );
    },

    sendMessage(chatId, text) {
      return call("sendMessage", { chat_id: chatId, text });
    },

    sendChatAction(chatId, action) {
      return call("sendChatAction", { chat_id: chatId, action });
    },
  };
}
