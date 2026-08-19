import { createLogger, loadConfig } from "./config.js";
import { createLlmClient } from "./llm/createClient.js";
import { createLimiter } from "./pipeline/handleText.js";
import { createTelegramApi } from "./telegram/api.js";
import { runPoller } from "./telegram/poller.js";

function installShutdown(log) {
  const controller = new AbortController();

  const stop = (signalName) => {
    if (controller.signal.aborted) {
      return;
    }
    log.info(`Received ${signalName}, shutting down`);
    controller.abort();
  };

  process.once("SIGINT", () => stop("SIGINT"));
  process.once("SIGTERM", () => stop("SIGTERM"));

  return controller.signal;
}

async function main() {
  let config;
  try {
    config = loadConfig();
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }

  const log = createLogger(config.logLevel);
  const telegram = createTelegramApi({
    token: config.telegramBotToken,
    log,
  });
  const llm = createLlmClient({ ...config, log });
  const limiter = createLimiter(config.llmMaxConcurrency);
  const shutdownSignal = installShutdown(log);

  log.info(
    `Starting bot. LLM_TYPE=${config.llmType} LLM_MODEL=${config.llmModel}`,
  );

  try {
    await runPoller({
      telegram,
      llm,
      limiter,
      pollTimeoutSec: config.telegramPollTimeout,
      log,
      shutdownSignal,
    });
  } catch (error) {
    log.error("Fatal error", error.message);
    process.exit(1);
  }
}

main();
