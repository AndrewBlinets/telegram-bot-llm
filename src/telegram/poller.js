import { handleText } from "../pipeline/handleText.js";

const GET_UPDATES_LIMIT = 100;
const ALLOWED_UPDATES = ["message"];
const HTTP_TIMEOUT_MARGIN_MS = 10_000;
const START_BACKOFF_MS = 1_000;
const MAX_BACKOFF_MS = 30_000;
const SHUTDOWN_WAIT_MS = 10_000;

const START_TEXT =
  "Привет. Напишите сообщение — я передам его модели и пришлю ответ. История диалога не сохраняется.";
const HELP_TEXT =
  "Отправьте текстовое сообщение, и бот вернёт ответ модели.\n\n/start — приветствие\n/help — эта справка";

function sleep(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(Object.assign(new Error("Aborted"), { name: "AbortError" }));
      return;
    }

    const timer = setTimeout(resolve, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(Object.assign(new Error("Aborted"), { name: "AbortError" }));
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

function parseCommand(text) {
  const match = text.match(/^\/([a-zA-Z0-9_]+)(?:@\S+)?(?:\s|$)/);
  return match ? match[1].toLowerCase() : null;
}

/**
 * Long-polling loop. LLM work is spawned and not awaited.
 */
export async function runPoller({
  telegram,
  llm,
  limiter,
  pollTimeoutSec,
  log,
  shutdownSignal,
}) {
  await telegram.deleteWebhook(false);
  log.info("Webhook removed, starting long polling");

  let offset = 0;
  let backoffMs = START_BACKOFF_MS;
  const inflight = new Set();
  const httpTimeoutMs = pollTimeoutSec * 1000 + HTTP_TIMEOUT_MARGIN_MS;

  function spawn(task) {
    const promise = Promise.resolve()
      .then(task)
      .catch((error) => {
        log.error("Background task failed", error.message);
      })
      .finally(() => {
        inflight.delete(promise);
      });
    inflight.add(promise);
  }

  function dispatch(update) {
    const message = update.message;
    const text = message?.text?.trim();
    if (!text) {
      return;
    }

    const chatId = message.chat.id;
    const command = parseCommand(text);

    if (command === "start") {
      spawn(() => telegram.sendMessage(chatId, START_TEXT));
      return;
    }
    if (command === "help") {
      spawn(() => telegram.sendMessage(chatId, HELP_TEXT));
      return;
    }

    spawn(() =>
      handleText({
        chatId,
        text,
        telegram,
        llm,
        limiter,
        log,
      }),
    );
  }

  while (!shutdownSignal.aborted) {
    try {
      const updates = await telegram.getUpdates({
        offset,
        timeout: pollTimeoutSec,
        limit: GET_UPDATES_LIMIT,
        allowedUpdates: ALLOWED_UPDATES,
        signal: shutdownSignal,
        timeoutMs: httpTimeoutMs,
      });

      backoffMs = START_BACKOFF_MS;

      for (const update of updates) {
        offset = update.update_id + 1;
        dispatch(update);
      }
    } catch (error) {
      if (shutdownSignal.aborted) {
        break;
      }

      if (error.name === "AbortError") {
        log.warn("getUpdates timed out, retrying");
        continue;
      }

      const waitMs = error.retryAfter
        ? error.retryAfter * 1000
        : backoffMs;
      log.warn(`getUpdates failed, retry in ${waitMs}ms`, error.message);
      try {
        await sleep(waitMs, shutdownSignal);
      } catch {
        break;
      }
      backoffMs = Math.min(backoffMs * 2, MAX_BACKOFF_MS);
    }
  }

  log.info("Polling stopped, waiting for in-flight LLM requests");
  await Promise.race([
    Promise.allSettled([...inflight]),
    sleep(SHUTDOWN_WAIT_MS),
  ]);
}
