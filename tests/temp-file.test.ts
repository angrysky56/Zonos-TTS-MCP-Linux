import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { withSecureTempWav } from "../src/temp-file.js";
import { createTestWavBuffer } from "./helpers/wav.js";

describe("withSecureTempWav", () => {
  let sandboxDir: string;

  beforeEach(async () => {
    sandboxDir = await fsp.mkdtemp(path.join(os.tmpdir(), "zonos-temp-test-"));
  });

  afterEach(async () => {
    await fsp.rm(sandboxDir, { recursive: true, force: true });
  });

  it("writes WAV bytes into a 0700 dir with a 0600 UUID file and removes it afterward", async () => {
    const wav = createTestWavBuffer(24);
    let capturedDir = "";
    let capturedPath = "";

    const result = await withSecureTempWav(
      wav,
      1024,
      async (filePath) => {
        capturedPath = filePath;
        capturedDir = path.dirname(filePath);

        const realSandbox = await fsp.realpath(sandboxDir);
        expect(capturedDir.startsWith(`${realSandbox}${path.sep}`)).toBe(true);
        expect(path.basename(filePath)).toMatch(
          /^tts_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.wav$/i,
        );

        const dirStats = await fsp.stat(capturedDir);
        const fileStats = await fsp.stat(filePath);
        expect(dirStats.mode & 0o777).toBe(0o700);
        expect(fileStats.mode & 0o777).toBe(0o600);

        const written = await fsp.readFile(filePath);
        expect(written.equals(wav)).toBe(true);
        return "ok";
      },
      sandboxDir,
    );

    expect(result).toBe("ok");
    await expect(fsp.access(capturedPath)).rejects.toThrow();
    await expect(fsp.access(capturedDir)).rejects.toThrow();
  });

  it("cleans up the temp directory even when the callback throws", async () => {
    const wav = createTestWavBuffer(16);
    let capturedDir = "";

    await expect(
      withSecureTempWav(
        wav,
        1024,
        (filePath) => {
          capturedDir = path.dirname(filePath);
          return Promise.reject(new Error("playback exploded"));
        },
        sandboxDir,
      ),
    ).rejects.toThrow("playback exploded");

    await expect(fsp.access(capturedDir)).rejects.toThrow();
  });

  it("rejects non-WAV buffers without creating any temp files", async () => {
    const invalid = Buffer.from("not-a-wav-file".repeat(6));
    await expect(
      withSecureTempWav(invalid, 1024, () => Promise.resolve("never"), sandboxDir),
    ).rejects.toThrow(/missing RIFF\/WAVE header signature/);

    const entries = await fsp.readdir(sandboxDir);
    expect(entries).toEqual([]);
  });
});
