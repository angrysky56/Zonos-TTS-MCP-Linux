import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createLogger } from "../src/logger.js";

describe("createLogger", () => {
  let sandboxDir: string;

  beforeEach(async () => {
    sandboxDir = await fsp.mkdtemp(path.join(os.tmpdir(), "zonos-logger-test-"));
  });

  afterEach(async () => {
    await fsp.rm(sandboxDir, { recursive: true, force: true });
  });

  it("writes formatted entries to stderr and filters by log level", () => {
    const lines: string[] = [];
    const stderr = {
      write(chunk: string | Uint8Array): boolean {
        lines.push(String(chunk));
        return true;
      },
    };

    const logger = createLogger({ level: "warn", stderr });
    logger.debug("hidden debug");
    logger.info("hidden info");
    logger.warn("visible warn");
    logger.error("visible error");
    logger.close();

    expect(lines).toHaveLength(2);
    expect(lines[0]).toMatch(/^\[.+\] \[WARN\] visible warn\n$/);
    expect(lines[1]).toMatch(/^\[.+\] \[ERROR\] visible error\n$/);
  });

  it("suppresses all messages when level is silent", () => {
    const lines: string[] = [];
    const stderr = {
      write(chunk: string | Uint8Array): boolean {
        lines.push(String(chunk));
        return true;
      },
    };

    const logger = createLogger({ level: "silent", stderr });
    logger.error("should not appear");
    logger.close();

    expect(lines).toEqual([]);
  });

  it("creates a 0700 directory and 0600 log file when logToFile is enabled", async () => {
    const logDir = path.join(sandboxDir, "logs");
    const logger = createLogger({ level: "info", logToFile: true, logDir });
    logger.info("file log entry");
    logger.close();

    const dirStats = await fsp.stat(logDir);
    const logPath = path.join(logDir, "zonos-tts-mcp.log");
    const fileStats = await fsp.stat(logPath);
    const content = await fsp.readFile(logPath, "utf8");

    expect(dirStats.mode & 0o777).toBe(0o700);
    expect(fileStats.mode & 0o777).toBe(0o600);
    expect(content).toContain("[INFO] file log entry");
  });

  it("refuses to follow a pre-existing symlink at the log file path", async () => {
    const logDir = path.join(sandboxDir, "logs");
    const victimPath = path.join(sandboxDir, "victim.txt");
    await fsp.mkdir(logDir, { mode: 0o700 });
    await fsp.writeFile(victimPath, "untouched");
    await fsp.symlink(victimPath, path.join(logDir, "zonos-tts-mcp.log"));

    expect(() => createLogger({ level: "info", logToFile: true, logDir })).toThrow();
    expect(await fsp.readFile(victimPath, "utf8")).toBe("untouched");
  });

  it("refuses to write logs directly inside the shared temp directory", () => {
    expect(() => createLogger({ level: "info", logToFile: true, logDir: os.tmpdir() })).toThrow(
      /Refusing to write log files directly inside shared temp directory/,
    );
  });
});
