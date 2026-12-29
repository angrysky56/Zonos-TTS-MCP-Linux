import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { describe, expect, it, vi } from "vitest";
import type { AudioPlayer } from "../src/audio-player.js";
import { createLogger } from "../src/logger.js";
import { createTTSMcpServer } from "../src/mcp-server.js";
import type { TTSClient } from "../src/zonos-client.js";
import { createTestWavBuffer } from "./helpers/wav.js";

async function setupPair(options?: { ttsClient?: TTSClient; audioPlayer?: AudioPlayer }) {
  const wav = createTestWavBuffer(24);
  const synthesizeSpeech = vi.fn<TTSClient["synthesizeSpeech"]>().mockResolvedValue(wav);
  const playWav = vi.fn<AudioPlayer["playWav"]>().mockResolvedValue(undefined);

  const server = createTTSMcpServer({
    ttsClient: options?.ttsClient ?? { synthesizeSpeech },
    audioPlayer: options?.audioPlayer ?? { playWav },
    logger: createLogger({ level: "silent" }),
  });

  const client = new Client({ name: "test-client", version: "1.0.0" });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);

  return {
    client,
    server,
    synthesizeSpeech,
    playWav,
    wav,
    close: async () => {
      await Promise.all([client.close(), server.close()]);
    },
  };
}

describe("createTTSMcpServer", () => {
  it("lists the speak_response tool", async () => {
    const ctx = await setupPair();
    try {
      const { tools } = await ctx.client.listTools();
      expect(tools.map((tool) => tool.name)).toContain("speak_response");
    } finally {
      await ctx.close();
    }
  });

  it("synthesizes and plays speech using default language, emotion, and speed", async () => {
    const ctx = await setupPair();
    try {
      const result = await ctx.client.callTool({
        name: "speak_response",
        arguments: { text: "Hello world" },
      });

      expect(result.isError).toBeFalsy();
      expect(ctx.synthesizeSpeech).toHaveBeenCalledWith({
        text: "Hello world",
        language: "en-us",
        emotion: "neutral",
        speed: 1.0,
      });
      expect(ctx.playWav).toHaveBeenCalledWith(ctx.wav);
    } finally {
      await ctx.close();
    }
  });

  it("forwards custom language, emotion, and speed values", async () => {
    const ctx = await setupPair();
    try {
      const result = await ctx.client.callTool({
        name: "speak_response",
        arguments: { text: "こんにちは", language: "ja", emotion: "happy", speed: 1.25 },
      });

      expect(result.isError).toBeFalsy();
      expect(ctx.synthesizeSpeech).toHaveBeenCalledWith({
        text: "こんにちは",
        language: "ja",
        emotion: "happy",
        speed: 1.25,
      });
    } finally {
      await ctx.close();
    }
  });

  it.each([
    ["empty text", { text: "   " }],
    ["oversized text", { text: "a".repeat(5_001) }],
    ["invalid language tag", { text: "hi", language: "../etc/passwd" }],
    ["invalid emotion", { text: "hi", emotion: "furious" }],
    ["speed too low", { text: "hi", speed: 0.2 }],
    ["speed too high", { text: "hi", speed: 3.0 }],
  ])("rejects invalid arguments: %s", async (_label, args) => {
    const ctx = await setupPair();
    try {
      const result = await ctx.client.callTool({
        name: "speak_response",
        arguments: args,
      });
      expect(result.isError).toBe(true);
      expect(ctx.synthesizeSpeech).not.toHaveBeenCalled();
    } finally {
      await ctx.close();
    }
  });

  it("returns isError when synthesis fails", async () => {
    const ctx = await setupPair({
      ttsClient: {
        synthesizeSpeech: vi.fn().mockRejectedValue(new Error("API offline")),
      },
    });
    try {
      const result = await ctx.client.callTool({
        name: "speak_response",
        arguments: { text: "Hello" },
      });
      expect(result.isError).toBe(true);
      expect(JSON.stringify(result.content)).toContain("TTS failed: API offline");
    } finally {
      await ctx.close();
    }
  });

  it("returns isError when playback fails", async () => {
    const ctx = await setupPair({
      audioPlayer: {
        playWav: vi.fn().mockRejectedValue(new Error("no audio sink")),
      },
    });
    try {
      const result = await ctx.client.callTool({
        name: "speak_response",
        arguments: { text: "Hello" },
      });
      expect(result.isError).toBe(true);
      expect(JSON.stringify(result.content)).toContain("TTS failed: no audio sink");
    } finally {
      await ctx.close();
    }
  });
});
