import { describe, expect, it, vi } from "vitest";
import { EMOTION_PRESETS } from "../src/emotions.js";
import { createLogger } from "../src/logger.js";
import { createZonosClient } from "../src/zonos-client.js";
import { createTestWavBuffer } from "./helpers/wav.js";

function silentLogger() {
  return createLogger({ level: "silent" });
}

describe("createZonosClient", () => {
  const baseConfig = {
    apiBaseUrl: "http://localhost:8000",
    model: "Zyphra/Zonos-v0.1-transformer",
    timeoutMs: 5_000,
    maxAudioBytes: 1_024,
    topP: 0.85,
    minP: 0.25,
  };

  it("posts the expected synthesis payload and returns validated WAV audio", async () => {
    const wav = createTestWavBuffer(32);
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(new Uint8Array(wav), {
        status: 200,
        headers: { "Content-Type": "audio/wav" },
      }),
    );

    const client = createZonosClient({ config: baseConfig, logger: silentLogger(), fetchImpl });
    const result = await client.synthesizeSpeech({
      text: "Hello world",
      language: "en-us",
      emotion: "happy",
      speed: 1.2,
    });

    expect(result.equals(wav)).toBe(true);
    expect(fetchImpl).toHaveBeenCalledTimes(1);

    const [url, init] = fetchImpl.mock.calls[0] ?? [];
    expect(url).toBe("http://localhost:8000/v1/audio/speech");
    expect(init?.method).toBe("POST");
    expect(typeof init?.body).toBe("string");
    expect(JSON.parse(init?.body as string)).toEqual({
      model: "Zyphra/Zonos-v0.1-transformer",
      input: "Hello world",
      language: "en-us",
      emotion: EMOTION_PRESETS.happy,
      speed: 1.2,
      response_format: "wav",
      top_p: 0.85,
      min_p: 0.25,
    });
  });

  it("throws a truncated error message on non-2xx API responses", async () => {
    const hugeError = "E".repeat(2_000);
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(hugeError, {
        status: 500,
        statusText: "Internal Server Error",
      }),
    );

    const client = createZonosClient({ config: baseConfig, logger: silentLogger(), fetchImpl });
    await expect(
      client.synthesizeSpeech({ text: "Hi", language: "en-us", emotion: "neutral", speed: 1.0 }),
    ).rejects.toThrow(/HTTP 500 Internal Server Error/);

    try {
      await client.synthesizeSpeech({
        text: "Hi",
        language: "en-us",
        emotion: "neutral",
        speed: 1.0,
      });
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : "";
      expect(message.length).toBeLessThan(600);
    }
  });

  it("rejects non-audio Content-Type responses", async () => {
    const wav = createTestWavBuffer(16);
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(new Uint8Array(wav), {
        status: 200,
        headers: { "Content-Type": "text/html" },
      }),
    );

    const client = createZonosClient({ config: baseConfig, logger: silentLogger(), fetchImpl });
    await expect(
      client.synthesizeSpeech({ text: "Hi", language: "en-us", emotion: "neutral", speed: 1.0 }),
    ).rejects.toThrow(/Unexpected audio response Content-Type/);
  });

  it("rejects oversized responses declared by Content-Length", async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(new Uint8Array(10), {
        status: 200,
        headers: {
          "Content-Type": "audio/wav",
          "Content-Length": "99999",
        },
      }),
    );

    const client = createZonosClient({ config: baseConfig, logger: silentLogger(), fetchImpl });
    await expect(
      client.synthesizeSpeech({ text: "Hi", language: "en-us", emotion: "neutral", speed: 1.0 }),
    ).rejects.toThrow(/Content-Length.*exceeds maximum/);
  });

  it("rejects oversized streamed bodies when Content-Length is absent", async () => {
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array(600));
        controller.enqueue(new Uint8Array(600));
        controller.close();
      },
    });
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(stream, {
        status: 200,
        headers: { "Content-Type": "audio/wav" },
      }),
    );

    const client = createZonosClient({ config: baseConfig, logger: silentLogger(), fetchImpl });
    await expect(
      client.synthesizeSpeech({ text: "Hi", language: "en-us", emotion: "neutral", speed: 1.0 }),
    ).rejects.toThrow(/exceeded maximum size/);
  });

  it("rejects invalid WAV magic bytes even with audio/wav Content-Type", async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(Buffer.from("x".repeat(64)), {
        status: 200,
        headers: { "Content-Type": "audio/wav" },
      }),
    );

    const client = createZonosClient({ config: baseConfig, logger: silentLogger(), fetchImpl });
    await expect(
      client.synthesizeSpeech({ text: "Hi", language: "en-us", emotion: "neutral", speed: 1.0 }),
    ).rejects.toThrow(/missing RIFF\/WAVE header signature/);
  });
});
