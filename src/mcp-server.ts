import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { AudioPlayer } from "./audio-player.js";
import { EMOTIONS } from "./emotions.js";
import type { Logger } from "./logger.js";
import type { TTSClient } from "./zonos-client.js";

/**
 * Zod raw input schema for the `speak_response` MCP tool.
 */
export const SPEAK_RESPONSE_SCHEMA = {
  text: z
    .string()
    .trim()
    .min(1, "Text must not be empty")
    .max(5_000, "Text must be 5000 characters or fewer")
    .describe("Text to convert to speech"),
  language: z
    .string()
    .regex(/^[a-z]{2,3}(?:-[a-z0-9]{2,8})*$/i, "Must be a valid BCP-47 language tag (e.g. en-us)")
    .default("en-us")
    .describe("BCP-47 language code"),
  emotion: z.enum(EMOTIONS).default("neutral").describe("Emotional tone for speech synthesis"),
  speed: z
    .number()
    .min(0.5)
    .max(2.0)
    .default(1.0)
    .describe("Speech playback speed multiplier (0.5 to 2.0)"),
};

/**
 * Dependencies required to construct the Zonos TTS MCP server.
 */
export interface CreateTTSMcpServerDeps {
  readonly ttsClient: TTSClient;
  readonly audioPlayer: AudioPlayer;
  readonly logger: Logger;
  readonly version?: string | undefined;
}

/**
 * Creates and configures the MCP server registering the `speak_response` tool.
 *
 * @param deps - Synthesize client, audio player, logger, and optional version override.
 * @returns Configured {@link McpServer} ready to connect to a transport.
 */
export function createTTSMcpServer(deps: CreateTTSMcpServerDeps): McpServer {
  const { ttsClient, audioPlayer, logger } = deps;
  const mcp = new McpServer({
    name: "zonos-tts-mcp",
    version: deps.version ?? "2.0.0",
  });

  mcp.registerTool(
    "speak_response",
    {
      title: "Speak Response",
      description: "Synthesize text to speech using the Zonos TTS API and play it locally.",
      inputSchema: SPEAK_RESPONSE_SCHEMA,
    },
    async ({ text, language, emotion, speed }) => {
      try {
        logger.info(`Speaking text (${text.length} chars) with ${emotion} emotion`);
        const audioBuffer = await ttsClient.synthesizeSpeech({
          text,
          language,
          emotion,
          speed,
        });
        await audioPlayer.playWav(audioBuffer);

        return {
          content: [
            {
              type: "text",
              text: `Successfully spoke text (${text.length} chars) with ${emotion} emotion`,
            },
          ],
        };
      } catch (error: unknown) {
        const errorMessage = error instanceof Error ? error.message : String(error);
        logger.error(`TTS failed: ${errorMessage}`);
        return {
          content: [
            {
              type: "text",
              text: `TTS failed: ${errorMessage}`,
            },
          ],
          isError: true,
        };
      }
    },
  );

  return mcp;
}
