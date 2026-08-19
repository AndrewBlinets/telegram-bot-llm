import dotenv from "dotenv";

dotenv.config();

const REQUIRED_VARS = [
  "TELEGRAM_BOT_TOKEN",
  "LLM_TOKEN",
  "LLM_URL",
  "LLM_TYPE",
  "LLM_MODEL",
];

const LOG_LEVELS = new Set(["error", "warn", "info", "debug"]);

function required(name) {
  const value = process.env[name]?.trim();
  if (!value) {
    throw new Error(`Missing required environment variable: ${name}`);
  }
  return value;
}

function optionalPositiveInt(name, defaultValue) {
  const raw = process.env[name]?.trim();
  if (!raw) {
    return defaultValue;
  }

  const parsed = Number(raw);
  if (!Number.isInteger(parsed) || parsed <= 0) {
    throw new Error(`${name} must be a positive integer`);
  }
  return parsed;
}

function optionalLogLevel(name, defaultValue) {
  const raw = process.env[name]?.trim().toLowerCase();
  if (!raw) {
    return defaultValue;
  }
  if (!LOG_LEVELS.has(raw)) {
    throw new Error(`${name} must be one of: ${[...LOG_LEVELS].join(", ")}`);
  }
  return raw;
}

function normalizeUrl(url) {
  return url.replace(/\/+$/, "");
}

export function loadConfig() {
  for (const name of REQUIRED_VARS) {
    required(name);
  }

  const llmType = required("LLM_TYPE").toLowerCase();
  if (llmType !== "openai") {
    throw new Error(`Unsupported LLM_TYPE "${llmType}". Supported: openai`);
  }

  return {
    telegramBotToken: required("TELEGRAM_BOT_TOKEN"),
    llmToken: required("LLM_TOKEN"),
    llmUrl: normalizeUrl(required("LLM_URL")),
    llmType,
    llmModel: required("LLM_MODEL"),
    llmTimeoutMs: optionalPositiveInt("LLM_TIMEOUT_MS", 60_000),
    llmMaxConcurrency: optionalPositiveInt("LLM_MAX_CONCURRENCY", 5),
    telegramPollTimeout: optionalPositiveInt("TELEGRAM_POLL_TIMEOUT", 30),
    logLevel: optionalLogLevel("LOG_LEVEL", "info"),
  };
}

const LEVEL_PRIORITY = {
  error: 0,
  warn: 1,
  info: 2,
  debug: 3,
};

export function createLogger(levelName) {
  const minLevel = LEVEL_PRIORITY[levelName] ?? LEVEL_PRIORITY.info;

  const write = (level, stream) => (...args) => {
    if (LEVEL_PRIORITY[level] <= minLevel) {
      stream(`[${level}]`, ...args);
    }
  };

  return {
    error: write("error", console.error),
    warn: write("warn", console.warn),
    info: write("info", console.info),
    debug: write("debug", console.debug),
  };
}
