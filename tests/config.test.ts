import { describe, expect, it } from "vitest";
import { loadConfig } from "../src/config.js";

describe("loadConfig", () => {
  it("returns safe defaults when environment is empty", () => {
    const config = loadConfig({});
    expect(config).toEqual({
      apiBaseUrl: "http://localhost:8000",
      model: "Zyphra/Zonos-v0.1-transformer",
      timeoutMs: 30_000,
      maxAudioBytes: 50 * 1024 * 1024,
      topP: 0.85,
      minP: 0.25,
      audioPlayer: "auto",
      logLevel: "info",
      logToFile: false,
      logDir: undefined,
    });
  });

  it("prefers ZONOS_API_URL over API_BASE_URL and strips trailing slashes", () => {
    const config = loadConfig({
      ZONOS_API_URL: "https://tts.example.com/api///",
      API_BASE_URL: "http://fallback:8000",
    });
    expect(config.apiBaseUrl).toBe("https://tts.example.com/api");
  });

  it("supports legacy API_BASE_URL for backward compatibility", () => {
    const config = loadConfig({ API_BASE_URL: "http://zonos-api:8000/" });
    expect(config.apiBaseUrl).toBe("http://zonos-api:8000");
  });

  it.each([
    "file:///etc/passwd",
    "javascript:alert(1)",
    "not-a-url",
    "http://user:pass@localhost:8000",
    "https://token@localhost:8000",
  ])("rejects unsafe API URL %s", (badUrl) => {
    expect(() => loadConfig({ ZONOS_API_URL: badUrl })).toThrow(/Invalid ZONOS_API_URL/);
  });

  it("parses valid numeric, enum, boolean, and logDir overrides", () => {
    const config = loadConfig({
      ZONOS_MODEL: "custom/model",
      ZONOS_TIMEOUT_MS: "15000",
      ZONOS_MAX_AUDIO_BYTES: "2048",
      ZONOS_TOP_P: "0.9",
      ZONOS_MIN_P: "0",
      ZONOS_AUDIO_PLAYER: "PAPLAY",
      LOG_LEVEL: "DEBUG",
      LOG_TO_FILE: "true",
      LOG_DIR: "  /var/log/zonos  ",
    });
    expect(config).toMatchObject({
      model: "custom/model",
      timeoutMs: 15_000,
      maxAudioBytes: 2_048,
      topP: 0.9,
      minP: 0,
      audioPlayer: "paplay",
      logLevel: "debug",
      logToFile: true,
      logDir: "/var/log/zonos",
    });
  });

  it("validates bounds and enum values", () => {
    expect(() => loadConfig({ ZONOS_MODEL: "   " })).toThrow(/ZONOS_MODEL/);
    expect(() => loadConfig({ ZONOS_TIMEOUT_MS: "500" })).toThrow(/ZONOS_TIMEOUT_MS/);
    expect(() => loadConfig({ ZONOS_TIMEOUT_MS: "12.5" })).toThrow(/ZONOS_TIMEOUT_MS/);
    expect(() => loadConfig({ ZONOS_MAX_AUDIO_BYTES: "100" })).toThrow(/ZONOS_MAX_AUDIO_BYTES/);
    expect(() => loadConfig({ ZONOS_TOP_P: "0" })).toThrow(/ZONOS_TOP_P/);
    expect(() => loadConfig({ ZONOS_TOP_P: "1.1" })).toThrow(/ZONOS_TOP_P/);
    expect(() => loadConfig({ ZONOS_MIN_P: "-0.1" })).toThrow(/ZONOS_MIN_P/);
    expect(() => loadConfig({ ZONOS_AUDIO_PLAYER: "mpg123" })).toThrow(/ZONOS_AUDIO_PLAYER/);
    expect(() => loadConfig({ LOG_LEVEL: "verbose" })).toThrow(/LOG_LEVEL/);
  });

  it("treats LOG_TO_FILE as true only for true or 1", () => {
    expect(loadConfig({ LOG_TO_FILE: "1" }).logToFile).toBe(true);
    expect(loadConfig({ LOG_TO_FILE: "TRUE" }).logToFile).toBe(true);
    expect(loadConfig({ LOG_TO_FILE: "false" }).logToFile).toBe(false);
    expect(loadConfig({ LOG_TO_FILE: "0" }).logToFile).toBe(false);
  });
});
