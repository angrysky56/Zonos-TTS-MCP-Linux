import type { ChildProcess } from "node:child_process";
import { EventEmitter } from "node:events";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import { describe, expect, it, vi } from "vitest";
import {
  buildLinuxAudioEnv,
  createAudioPlayer,
  type ExecFileFn,
  type SpawnFn,
} from "../src/audio-player.js";
import { createLogger } from "../src/logger.js";
import { createTestWavBuffer } from "./helpers/wav.js";

function silentLogger() {
  return createLogger({ level: "silent" });
}

function createFakeChild() {
  const emitter = new EventEmitter();
  const stdin = new PassThrough();
  const stderr = new PassThrough();
  const written: Buffer[] = [];
  stdin.on("data", (chunk: Buffer) => {
    written.push(chunk);
  });

  const child = Object.assign(emitter, {
    stdin,
    stderr,
  }) as unknown as ChildProcess;

  return { child, stderr, written, emitter };
}

describe("buildLinuxAudioEnv", () => {
  it("uses getuid for fallback PULSE_SERVER without clobbering existing values", () => {
    const fallback = buildLinuxAudioEnv({ HOME: "/home/alice" }, () => 1234);
    expect(fallback["PULSE_SERVER"]).toBe("unix:/run/user/1234/pulse/native");
    expect(fallback["PULSE_COOKIE"]).toBe("/home/alice/.config/pulse/cookie");

    const preserved = buildLinuxAudioEnv(
      {
        HOME: "/home/alice",
        XDG_RUNTIME_DIR: "/custom/run",
        PULSE_SERVER: "tcp:127.0.0.1:4713",
        PULSE_COOKIE: "/custom/cookie",
      },
      () => 1234,
    );
    expect(preserved["PULSE_SERVER"]).toBe("tcp:127.0.0.1:4713");
    expect(preserved["PULSE_COOKIE"]).toBe("/custom/cookie");
  });
});

describe("createAudioPlayer", () => {
  it("streams WAV bytes to pw-play stdin on Linux with shell: false", async () => {
    const wav = createTestWavBuffer(24);
    const fake = createFakeChild();
    const spawnImpl = vi.fn<SpawnFn>(() => {
      queueMicrotask(() => {
        fake.emitter.emit("close", 0);
      });
      return fake.child;
    });

    const player = createAudioPlayer({
      platform: "linux",
      env: { HOME: "/home/ty" },
      getuid: () => 1000,
      maxAudioBytes: 1_024,
      playerPreference: "auto",
      logger: silentLogger(),
      spawnImpl,
    });

    await player.playWav(wav);

    expect(spawnImpl).toHaveBeenCalledTimes(1);
    expect(spawnImpl).toHaveBeenCalledWith("pw-play", ["-"], {
      env: expect.objectContaining({
        PULSE_SERVER: "unix:/run/user/1000/pulse/native",
      }) as NodeJS.ProcessEnv,
      stdio: ["pipe", "ignore", "pipe"],
      shell: false,
    });
    expect(Buffer.concat(fake.written).equals(wav)).toBe(true);
  });

  it("falls back from pw-play to paplay to aplay on ENOENT", async () => {
    const wav = createTestWavBuffer(16);
    const called: string[] = [];

    const spawnImpl = vi.fn<SpawnFn>((cmd) => {
      called.push(cmd);
      const fake = createFakeChild();
      queueMicrotask(() => {
        if (cmd === "pw-play" || cmd === "paplay") {
          const err = Object.assign(new Error(`spawn ${cmd} ENOENT`), { code: "ENOENT" });
          fake.emitter.emit("error", err);
        } else {
          fake.emitter.emit("close", 0);
        }
      });
      return fake.child;
    });

    const player = createAudioPlayer({
      platform: "linux",
      env: {},
      getuid: () => 1000,
      maxAudioBytes: 1_024,
      playerPreference: "auto",
      logger: silentLogger(),
      spawnImpl,
    });

    await player.playWav(wav);
    expect(called).toEqual(["pw-play", "paplay", "aplay"]);
  });

  it("respects an explicit Linux player preference", async () => {
    const wav = createTestWavBuffer(16);
    const fake = createFakeChild();
    const spawnImpl = vi.fn<SpawnFn>(() => {
      queueMicrotask(() => {
        fake.emitter.emit("close", 0);
      });
      return fake.child;
    });

    const player = createAudioPlayer({
      platform: "linux",
      env: {},
      getuid: () => 1000,
      maxAudioBytes: 1_024,
      playerPreference: "paplay",
      logger: silentLogger(),
      spawnImpl,
    });

    await player.playWav(wav);
    expect(spawnImpl).toHaveBeenCalledTimes(1);
    expect(spawnImpl.mock.calls[0]?.[0]).toBe("paplay");
    expect(spawnImpl.mock.calls[0]?.[1]).toEqual([]);
  });

  it("surfaces stderr context when a Linux player exits non-zero", async () => {
    const wav = createTestWavBuffer(16);
    const fake = createFakeChild();
    const spawnImpl = vi.fn<SpawnFn>(() => {
      queueMicrotask(() => {
        fake.stderr.write("connection refused");
        fake.stderr.end();
        fake.emitter.emit("close", 1);
      });
      return fake.child;
    });

    const player = createAudioPlayer({
      platform: "linux",
      env: {},
      getuid: () => 1000,
      maxAudioBytes: 1_024,
      playerPreference: "paplay",
      logger: silentLogger(),
      spawnImpl,
    });

    await expect(player.playWav(wav)).rejects.toThrow(
      /paplay exited with code 1: connection refused/,
    );
  });

  it("plays via afplay with a secure temp file on darwin and cleans it up", async () => {
    const sandboxDir = await fsp.mkdtemp(path.join(os.tmpdir(), "zonos-darwin-test-"));
    try {
      const wav = createTestWavBuffer(16);
      let tempPath = "";
      const execFileImpl = vi.fn<ExecFileFn>(async (file, args, options) => {
        expect(file).toBe("afplay");
        expect(options.shell).toBe(false);
        tempPath = args[0] ?? "";
        const contents = await fsp.readFile(tempPath);
        expect(contents.equals(wav)).toBe(true);
      });

      const player = createAudioPlayer({
        platform: "darwin",
        env: {},
        maxAudioBytes: 1_024,
        playerPreference: "auto",
        logger: silentLogger(),
        execFileImpl,
        baseTmpDir: sandboxDir,
      });

      await player.playWav(wav);
      expect(execFileImpl).toHaveBeenCalledTimes(1);
      await expect(fsp.access(tempPath)).rejects.toThrow();
    } finally {
      await fsp.rm(sandboxDir, { recursive: true, force: true });
    }
  });

  it("plays via PowerShell using an env var on win32 without path interpolation", async () => {
    const sandboxDir = await fsp.mkdtemp(path.join(os.tmpdir(), "zonos-win32-test-"));
    try {
      const wav = createTestWavBuffer(16);
      let tempPath = "";
      const execFileImpl = vi.fn<ExecFileFn>(async (file, args, options) => {
        expect(file).toBe("powershell");
        expect(options.shell).toBe(false);
        expect(args[3]).toBe("(New-Object Media.SoundPlayer $env:ZONOS_AUDIO_PATH).PlaySync()");
        tempPath = options.env["ZONOS_AUDIO_PATH"] ?? "";
        const contents = await fsp.readFile(tempPath);
        expect(contents.equals(wav)).toBe(true);
      });

      const player = createAudioPlayer({
        platform: "win32",
        env: {},
        maxAudioBytes: 1_024,
        playerPreference: "auto",
        logger: silentLogger(),
        execFileImpl,
        baseTmpDir: sandboxDir,
      });

      await player.playWav(wav);
      expect(execFileImpl).toHaveBeenCalledTimes(1);
      await expect(fsp.access(tempPath)).rejects.toThrow();
    } finally {
      await fsp.rm(sandboxDir, { recursive: true, force: true });
    }
  });

  it("rejects unsupported platforms", async () => {
    const player = createAudioPlayer({
      platform: "freebsd",
      env: {},
      maxAudioBytes: 1_024,
      playerPreference: "auto",
      logger: silentLogger(),
    });
    await expect(player.playWav(createTestWavBuffer(16))).rejects.toThrow(
      /Unsupported platform: freebsd/,
    );
  });
});
