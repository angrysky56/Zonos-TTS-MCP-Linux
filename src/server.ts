#!/usr/bin/env node
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createAudioPlayer } from "./audio-player.js";
import { loadConfig } from "./config.js";
import { createLogger } from "./logger.js";
import { createTTSMcpServer } from "./mcp-server.js";
import { createZonosClient } from "./zonos-client.js";

async function main(): Promise<void> {
  const config = loadConfig();
  const logger = createLogger({
    level: config.logLevel,
    logToFile: config.logToFile,
    logDir: config.logDir,
    xdgStateHome: process.env["XDG_STATE_HOME"],
  });

  logger.info(`Starting Zonos TTS MCP Server (api=${config.apiBaseUrl}, model=${config.model})`);

  const ttsClient = createZonosClient({ config, logger });
  const audioPlayer = createAudioPlayer({
    maxAudioBytes: config.maxAudioBytes,
    playerPreference: config.audioPlayer,
    logger,
  });

  const mcp = createTTSMcpServer({ ttsClient, audioPlayer, logger });
  const transport = new StdioServerTransport();

  let shuttingDown = false;
  const shutdown = (signal: string): void => {
    if (shuttingDown) {
      return;
    }
    shuttingDown = true;
    logger.info(`Received ${signal}, shutting down`);
    void mcp.close().finally(() => {
      logger.close();
      process.exit(0);
    });
  };

  process.once("SIGINT", () => {
    shutdown("SIGINT");
  });
  process.once("SIGTERM", () => {
    shutdown("SIGTERM");
  });

  await mcp.connect(transport);
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  process.stderr.write(`Fatal error starting Zonos TTS MCP Server: ${message}\n`);
  process.exit(1);
});
