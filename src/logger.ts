import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { LogLevel } from "./config.js";

/**
 * Structured logger interface that never writes to `stdout`.
 */
export interface Logger {
  debug(message: string): void;
  info(message: string): void;
  warn(message: string): void;
  error(message: string): void;
  close(): void;
}

/**
 * Options for creating a {@link Logger}.
 */
export interface LoggerOptions {
  readonly level: LogLevel;
  readonly logToFile?: boolean | undefined;
  readonly logDir?: string | undefined;
  readonly xdgStateHome?: string | undefined;
  readonly stderr?: Pick<NodeJS.WriteStream, "write"> | undefined;
}

const LEVEL_PRIORITY: Readonly<Record<LogLevel, number>> = {
  debug: 10,
  info: 20,
  warn: 30,
  error: 40,
  silent: 50,
};

const LOG_FILENAME = "zonos-tts-mcp.log";

function resolveLogDirectory(options: LoggerOptions): string {
  if (options.logDir !== undefined && options.logDir.length > 0) {
    return path.resolve(options.logDir);
  }
  const stateBase =
    options.xdgStateHome !== undefined && options.xdgStateHome.length > 0
      ? options.xdgStateHome
      : path.join(os.homedir(), ".local", "state");
  return path.join(stateBase, "zonos-tts-mcp");
}

function openSecureLogFile(logDir: string): number {
  const resolvedDir = path.resolve(logDir);
  const resolvedTmp = path.resolve(os.tmpdir());
  if (resolvedDir === resolvedTmp || resolvedDir === "/tmp") {
    throw new Error(
      `Refusing to write log files directly inside shared temp directory "${resolvedDir}"`,
    );
  }

  fs.mkdirSync(resolvedDir, { recursive: true, mode: 0o700 });
  const dirStats = fs.lstatSync(resolvedDir);
  if (dirStats.isSymbolicLink() || !dirStats.isDirectory()) {
    throw new Error(`Log directory "${resolvedDir}" must be a real directory, not a symlink`);
  }

  const realDir = fs.realpathSync(resolvedDir);
  const logPath = path.join(realDir, LOG_FILENAME);
  if (path.dirname(logPath) !== realDir) {
    throw new Error(`Resolved log path "${logPath}" escapes log directory "${realDir}"`);
  }

  // O_NOFOLLOW prevents following a pre-planted symlink at the log file path (CWE-377).
  const openFlags =
    fs.constants.O_WRONLY |
    fs.constants.O_CREAT |
    fs.constants.O_APPEND |
    (fs.constants.O_NOFOLLOW || 0);

  return fs.openSync(logPath, openFlags, 0o600);
}

/**
 * Creates a logger that writes to `stderr` by default (keeping MCP `stdout` JSON-RPC clean)
 * and optionally appends to a private `0o600` log file without following symlinks.
 *
 * @param options - Logger configuration options.
 * @returns Configured {@link Logger} instance.
 */
export function createLogger(options: LoggerOptions): Logger {
  const threshold = LEVEL_PRIORITY[options.level];
  const stderr = options.stderr ?? process.stderr;
  let fileDescriptor: number | undefined;

  if (options.logToFile === true) {
    const dir = resolveLogDirectory(options);
    fileDescriptor = openSecureLogFile(dir);
  }

  const write = (level: Exclude<LogLevel, "silent">, message: string): void => {
    if (LEVEL_PRIORITY[level] < threshold) {
      return;
    }
    const timestamp = new Date().toISOString();
    const line = `[${timestamp}] [${level.toUpperCase()}] ${message}\n`;

    if (fileDescriptor !== undefined) {
      try {
        fs.writeSync(fileDescriptor, line, null, "utf8");
        return;
      } catch {
        // Fall through to stderr if writing to the file fails.
      }
    }
    stderr.write(line);
  };

  return {
    debug: (message) => {
      write("debug", message);
    },
    info: (message) => {
      write("info", message);
    },
    warn: (message) => {
      write("warn", message);
    },
    error: (message) => {
      write("error", message);
    },
    close: () => {
      if (fileDescriptor !== undefined) {
        const fd = fileDescriptor;
        fileDescriptor = undefined;
        fs.closeSync(fd);
      }
    },
  };
}
