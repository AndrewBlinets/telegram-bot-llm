import { LlmError } from "../llm/openaiCompatible.js";

const TELEGRAM_TEXT_LIMIT = 4096;

const USER_ERROR_GENERIC = "Не удалось получить ответ.";
const USER_ERROR_TIMEOUT = "Превышено время ожидания ответа модели.";
const USER_ERROR_EMPTY = "Модель вернула пустой ответ.";

/**
 * Limits parallel LLM calls without blocking the Telegram poller.
 * @param {number} max
 */
export function createLimiter(max) {
  let active = 0;
  const waiting = [];

  async function acquire() {
    if (active < max) {
      active += 1;
      return;
    }
    await new Promise((resolve) => waiting.push(resolve));
  }

  function release() {
    const next = waiting.shift();
    if (next) {
      next();
    } else {
      active -= 1;
    }
  }

  return async function run(task) {
    await acquire();
    try {
      return await task();
    } finally {
      release();
    }
  };
}

export function splitTelegramText(text) {
  if (text.length <= TELEGRAM_TEXT_LIMIT) {
    return [text];
  }

  const chunks = [];
  let remaining = text;

  while (remaining.length > TELEGRAM_TEXT_LIMIT) {
    const window = remaining.slice(0, TELEGRAM_TEXT_LIMIT);
    const breakAt = Math.max(
      window.lastIndexOf("\n"),
      window.lastIndexOf(" "),
    );
    const cut = breakAt > TELEGRAM_TEXT_LIMIT / 2 ? breakAt : TELEGRAM_TEXT_LIMIT;
    chunks.push(remaining.slice(0, cut).trimEnd());
    remaining = remaining.slice(cut).trimStart();
  }

  if (remaining) {
    chunks.push(remaining);
  }

  return chunks;
}

function userFacingLlmError(error) {
  if (error instanceof LlmError && error.timeout) {
    return USER_ERROR_TIMEOUT;
  }
  return USER_ERROR_GENERIC;
}

/**
 * Independent LLM pipeline: does not block getUpdates.
 * @param {{
 *   chatId: number,
 *   text: string,
 *   telegram: { sendMessage: Function, sendChatAction: Function },
 *   llm: { complete: Function },
 *   limiter: Function,
 *   log: { error: Function, debug: Function }
 * }} params
 */
export async function handleText({
  chatId,
  text,
  telegram,
  llm,
  limiter,
  log,
}) {
  try {
    await telegram.sendChatAction(chatId, "typing");
  } catch (error) {
    log.debug("sendChatAction failed", error.message);
  }

  try {
    const reply = await limiter(() => llm.complete(text));
    if (!reply) {
      await telegram.sendMessage(chatId, USER_ERROR_EMPTY);
      return;
    }

    for (const chunk of splitTelegramText(reply)) {
      await telegram.sendMessage(chatId, chunk);
    }
  } catch (error) {
    log.error("LLM pipeline failed", error.message);
    try {
      await telegram.sendMessage(chatId, userFacingLlmError(error));
    } catch (sendError) {
      log.error("Failed to send LLM error message", sendError.message);
    }
  }
}
