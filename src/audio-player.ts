import { execFile, spawn, type ChildProcess } from "node:child_process";
import type { AudioPlayerPreference } from "./config.js";
import type { Logger } from "./logger.js";
import { withSecureTempWav } from "./temp-file.js";

/**
 * Abstraction for playing validated WAV audio buffers on the host system.
 */
export interface AudioPlayer {
  playWav(audioBuffer: Buffer): Promise<void>;
}

/**
 * Signature compatible with `child_process.spawn` for injectable testing.
 */
export type SpawnFn = (
  command: string,
  args: readonly string[],
  options: {
    env: NodeJS.ProcessEnv;
    stdio: ["pipe", "ignore", "pipe"];
    shell: false;
  },
) => ChildProcess;

/**
 * Signature for async `execFile` playback used on macOS and Windows.
 */
export type ExecFileFn = (
  file: string,
  args: readonly string[],
  options: { env: NodeJS.ProcessEnv; shell: false },
) => Promise<void>;

/**
 * Options for creating an {@link AudioPlayer}.
 */
export interface AudioPlayerOptions {
  readonly maxAudioBytes: number;
  readonly playerPreference: AudioPlayerPreference;
  readonly logger: Logger;
  readonly platform?: NodeJS.Platform | undefined;
  readonly env?: NodeJS.ProcessEnv | undefined;
  readonly getuid?: (() => number) | undefined;
  readonly spawnImpl?: SpawnFn | undefined;
  readonly execFileImpl?: ExecFileFn | undefined;
  readonly baseTmpDir?: string | undefined;
}

interface LinuxPlayerCandidate {
  readonly cmd: Exclude<AudioPlayerPreference, "auto">;
  readonly args: readonly string[];
}

const LINUX_CANDIDATES: readonly LinuxPlayerCandidate[] = [
  { cmd: "pw-play", args: ["-"] },
  { cmd: "paplay", args: [] },
  { cmd: "aplay", args: ["-q", "-"] },
];

const MAX_STDERR_BYTES = 4_096;

/**
 * Builds the environment passed to Linux audio players without overriding
 * already-configured `XDG_RUNTIME_DIR`, `PULSE_SERVER`, or `PULSE_COOKIE`.
 *
 * @param env - Base environment variables.
 * @param getuid - Optional function returning the current process UID.
 * @returns Copy of `env` with safe fallback audio socket variables.
 */
export function buildLinuxAudioEnv(
  env: NodeJS.ProcessEnv = process.env,
  getuid: (() => number) | undefined = process.getuid,
): NodeJS.ProcessEnv {
  const result: NodeJS.ProcessEnv = { ...env };
  const uid = getuid ? getuid() : undefined;
  const xdgRuntimeDir =
    result["XDG_RUNTIME_DIR"] ?? (uid !== undefined ? `/run/user/${uid}` : undefined);

  if (result["PULSE_SERVER"] === undefined && xdgRuntimeDir !== undefined) {
    result["PULSE_SERVER"] = `unix:${xdgRuntimeDir}/pulse/native`;
  }

  const home = result["HOME"];
  if (result["PULSE_COOKIE"] === undefined && home !== undefined) {
    result["PULSE_COOKIE"] = `${home}/.config/pulse/cookie`;
  }

  return result;
}

function defaultExecFile(
  file: string,
  args: readonly string[],
  options: { env: NodeJS.ProcessEnv; shell: false },
): Promise<void> {
  return new Promise((resolve, reject) => {
    execFile(file, [...args], { env: options.env, shell: false }, (error) => {
      if (error !== null) {
        reject(new Error(error.message, { cause: error }));
        return;
      }
      resolve();
    });
  });
}

function getLinuxCandidates(preference: AudioPlayerPreference): readonly LinuxPlayerCandidate[] {
  if (preference === "auto") {
    return LINUX_CANDIDATES;
  }
  const match = LINUX_CANDIDATES.find((candidate) => candidate.cmd === preference);
  return match ? [match] : LINUX_CANDIDATES;
}

function isErrnoWithCode(error: unknown, code: string): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error as NodeJS.ErrnoException).code === code
  );
}

function streamToLinuxPlayer(
  candidate: LinuxPlayerCandidate,
  audioBuffer: Buffer,
  env: NodeJS.ProcessEnv,
  spawnImpl: SpawnFn,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawnImpl(candidate.cmd, candidate.args, {
      env,
      stdio: ["pipe", "ignore", "pipe"],
      shell: false,
    });

    const stderrChunks: Buffer[] = [];
    let stderrBytes = 0;
    let settled = false;

    const finish = (err?: Error): void => {
      if (settled) {
        return;
      }
      settled = true;
      if (err !== undefined) {
        reject(err);
      } else {
        resolve();
      }
    };

    child.stderr?.on("data", (chunk: Buffer) => {
      if (stderrBytes >= MAX_STDERR_BYTES) {
        return;
      }
      const remaining = MAX_STDERR_BYTES - stderrBytes;
      const slice = chunk.byteLength > remaining ? chunk.subarray(0, remaining) : chunk;
      stderrChunks.push(slice);
      stderrBytes += slice.byteLength;
    });

    child.on("error", (err: Error) => {
      finish(err);
    });

    child.on("close", (code: number | null) => {
      if (code === 0) {
        finish();
        return;
      }
      const stderrText = Buffer.concat(stderrChunks).toString("utf8").trim();
      const detail = stderrText.length > 0 ? `: ${stderrText}` : "";
      finish(new Error(`${candidate.cmd} exited with code ${code ?? "null"}${detail}`));
    });

    const stdin = child.stdin;
    if (stdin === null) {
      finish(new Error(`${candidate.cmd} did not expose a writable stdin pipe`));
      return;
    }

    // Swallow EPIPE so exit status / spawn error events report the true cause.
    stdin.on("error", (err: Error) => {
      if (!isErrnoWithCode(err, "EPIPE")) {
        finish(err);
      }
    });

    stdin.end(audioBuffer);
  });
}

/**
 * Creates a cross-platform {@link AudioPlayer} that never invokes a shell.
 * On Linux it streams WAV audio directly over `stdin` (zero temporary files) via
 * `pw-play`, `paplay`, or `aplay`. On macOS and Windows it falls back to a hardened
 * `0o700` temporary WAV directory with guaranteed cleanup and `execFile`.
 *
 * @param options - Audio player configuration and optional test doubles.
 * @returns Configured {@link AudioPlayer}.
 */
export function createAudioPlayer(options: AudioPlayerOptions): AudioPlayer {
  const platform = options.platform ?? process.platform;
  const env = options.env ?? process.env;
  const getuid = options.getuid ?? process.getuid;
  const spawnImpl: SpawnFn =
    options.spawnImpl ?? ((command, args, spawnOpts) => spawn(command, [...args], spawnOpts));
  const execFileImpl = options.execFileImpl ?? defaultExecFile;
  const { maxAudioBytes, playerPreference, logger, baseTmpDir } = options;

  return {
    async playWav(audioBuffer: Buffer): Promise<void> {
      switch (platform) {
        case "linux": {
          const linuxEnv = buildLinuxAudioEnv(env, getuid);
          const candidates = getLinuxCandidates(playerPreference);
          let lastError: Error | undefined;

          for (const candidate of candidates) {
            try {
              logger.debug(`Playing audio via ${candidate.cmd} (stdin streaming)`);
              await streamToLinuxPlayer(candidate, audioBuffer, linuxEnv, spawnImpl);
              return;
            } catch (error: unknown) {
              const err = error instanceof Error ? error : new Error(String(error));
              lastError = err;
              if (isErrnoWithCode(error, "ENOENT") && candidates.length > 1) {
                logger.debug(`${candidate.cmd} not found, trying next audio player`);
                continue;
              }
              throw err;
            }
          }

          throw lastError ?? new Error("No supported Linux audio player found");
        }
        case "darwin": {
          await withSecureTempWav(
            audioBuffer,
            maxAudioBytes,
            async (filePath) => {
              logger.debug("Playing audio via afplay");
              await execFileImpl("afplay", [filePath], { env, shell: false });
            },
            baseTmpDir,
          );
          return;
        }
        case "win32": {
          await withSecureTempWav(
            audioBuffer,
            maxAudioBytes,
            async (filePath) => {
              logger.debug("Playing audio via PowerShell SoundPlayer");
              await execFileImpl(
                "powershell",
                [
                  "-NoProfile",
                  "-NonInteractive",
                  "-Command",
                  "(New-Object Media.SoundPlayer $env:ZONOS_AUDIO_PATH).PlaySync()",
                ],
                { env: { ...env, ZONOS_AUDIO_PATH: filePath }, shell: false },
              );
            },
            baseTmpDir,
          );
          return;
        }
        default:
          throw new Error(`Unsupported platform: ${platform}`);
      }
    },
  };
}
