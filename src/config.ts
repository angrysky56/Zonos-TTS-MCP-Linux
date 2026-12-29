/**
 * Supported log verbosity levels.
 */
export const LOG_LEVELS = ["debug", "info", "warn", "error", "silent"] as const;

/**
 * Log verbosity level union type.
 */
export type LogLevel = (typeof LOG_LEVELS)[number];

/**
 * Supported Linux audio playback backend preferences.
 */
export const AUDIO_PLAYER_PREFERENCES = ["auto", "pw-play", "paplay", "aplay"] as const;

/**
 * Linux audio playback backend preference union type.
 */
export type AudioPlayerPreference = (typeof AUDIO_PLAYER_PREFERENCES)[number];

/**
 * Validated runtime configuration for the Zonos TTS MCP server.
 */
export interface ServerConfig {
  readonly apiBaseUrl: string;
  readonly model: string;
  readonly timeoutMs: number;
  readonly maxAudioBytes: number;
  readonly topP: number;
  readonly minP: number;
  readonly audioPlayer: AudioPlayerPreference;
  readonly logLevel: LogLevel;
  readonly logToFile: boolean;
  readonly logDir: string | undefined;
}

const DEFAULT_API_BASE_URL = "http://localhost:8000";
const DEFAULT_MODEL = "Zyphra/Zonos-v0.1-transformer";
const DEFAULT_TIMEOUT_MS = 30_000;
const DEFAULT_MAX_AUDIO_BYTES = 50 * 1024 * 1024;
const DEFAULT_TOP_P = 0.85;
const DEFAULT_MIN_P = 0.25;
const DEFAULT_AUDIO_PLAYER: AudioPlayerPreference = "auto";
const DEFAULT_LOG_LEVEL: LogLevel = "info";

function parseApiBaseUrl(rawValue: string | undefined): string {
  const candidate = rawValue?.trim() || DEFAULT_API_BASE_URL;
  let parsed: URL;
  try {
    parsed = new URL(candidate);
  } catch {
    throw new Error(`Invalid ZONOS_API_URL/API_BASE_URL: "${candidate}" is not a valid URL`);
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error(
      `Invalid ZONOS_API_URL/API_BASE_URL: protocol "${parsed.protocol}" is not allowed (use http: or https:)`,
    );
  }

  if (parsed.username !== "" || parsed.password !== "") {
    throw new Error(
      "Invalid ZONOS_API_URL/API_BASE_URL: embedded credentials in the URL are not allowed",
    );
  }

  // Strip trailing slashes while preserving path prefixes for reverse-proxied deployments.
  return parsed.toString().replace(/\/+$/, "");
}

function parseNonEmptyString(rawValue: string | undefined, fallback: string, name: string): string {
  if (rawValue === undefined) {
    return fallback;
  }
  const trimmed = rawValue.trim();
  if (trimmed.length === 0) {
    throw new Error(`Invalid ${name}: value must not be empty`);
  }
  return trimmed;
}

function parseBoundedInteger(
  rawValue: string | undefined,
  fallback: number,
  name: string,
  min: number,
  max: number,
): number {
  if (rawValue === undefined || rawValue.trim() === "") {
    return fallback;
  }
  const trimmed = rawValue.trim();
  if (!/^-?\d+$/.test(trimmed)) {
    throw new Error(`Invalid ${name}: "${rawValue}" must be an integer between ${min} and ${max}`);
  }
  const parsed = Number.parseInt(trimmed, 10);
  if (!Number.isSafeInteger(parsed) || parsed < min || parsed > max) {
    throw new Error(`Invalid ${name}: ${parsed} must be between ${min} and ${max}`);
  }
  return parsed;
}

function parseBoundedFloat(
  rawValue: string | undefined,
  fallback: number,
  name: string,
  min: number,
  max: number,
  exclusiveMin: boolean,
): number {
  if (rawValue === undefined || rawValue.trim() === "") {
    return fallback;
  }
  const parsed = Number(rawValue.trim());
  const belowMin = exclusiveMin ? parsed <= min : parsed < min;
  if (!Number.isFinite(parsed) || belowMin || parsed > max) {
    const lowerOp = exclusiveMin ? ">" : ">=";
    throw new Error(
      `Invalid ${name}: "${rawValue}" must be a number ${lowerOp} ${min} and <= ${max}`,
    );
  }
  return parsed;
}

function parseEnum<T extends string>(
  rawValue: string | undefined,
  allowed: readonly T[],
  fallback: T,
  name: string,
): T {
  if (rawValue === undefined || rawValue.trim() === "") {
    return fallback;
  }
  const normalized = rawValue.trim().toLowerCase();
  const match = allowed.find((item) => item === normalized);
  if (match === undefined) {
    throw new Error(`Invalid ${name}: "${rawValue}" must be one of ${allowed.join(", ")}`);
  }
  return match;
}

function parseBoolean(rawValue: string | undefined, fallback: boolean): boolean {
  if (rawValue === undefined || rawValue.trim() === "") {
    return fallback;
  }
  const normalized = rawValue.trim().toLowerCase();
  return normalized === "true" || normalized === "1";
}

/**
 * Loads and validates server configuration from environment variables.
 *
 * @param env - Environment variable map (defaults to `process.env`).
 * @returns Validated immutable {@link ServerConfig}.
 */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): ServerConfig {
  const rawApiUrl = env["ZONOS_API_URL"] ?? env["API_BASE_URL"];
  const rawLogDir = env["LOG_DIR"]?.trim();

  return {
    apiBaseUrl: parseApiBaseUrl(rawApiUrl),
    model: parseNonEmptyString(env["ZONOS_MODEL"], DEFAULT_MODEL, "ZONOS_MODEL"),
    timeoutMs: parseBoundedInteger(
      env["ZONOS_TIMEOUT_MS"],
      DEFAULT_TIMEOUT_MS,
      "ZONOS_TIMEOUT_MS",
      1_000,
      300_000,
    ),
    maxAudioBytes: parseBoundedInteger(
      env["ZONOS_MAX_AUDIO_BYTES"],
      DEFAULT_MAX_AUDIO_BYTES,
      "ZONOS_MAX_AUDIO_BYTES",
      1_024,
      200 * 1024 * 1024,
    ),
    topP: parseBoundedFloat(env["ZONOS_TOP_P"], DEFAULT_TOP_P, "ZONOS_TOP_P", 0, 1, true),
    minP: parseBoundedFloat(env["ZONOS_MIN_P"], DEFAULT_MIN_P, "ZONOS_MIN_P", 0, 1, false),
    audioPlayer: parseEnum(
      env["ZONOS_AUDIO_PLAYER"],
      AUDIO_PLAYER_PREFERENCES,
      DEFAULT_AUDIO_PLAYER,
      "ZONOS_AUDIO_PLAYER",
    ),
    logLevel: parseEnum(env["LOG_LEVEL"], LOG_LEVELS, DEFAULT_LOG_LEVEL, "LOG_LEVEL"),
    logToFile: parseBoolean(env["LOG_TO_FILE"], false),
    logDir: rawLogDir && rawLogDir.length > 0 ? rawLogDir : undefined,
  };
}
