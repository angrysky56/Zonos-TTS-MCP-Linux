import crypto from "node:crypto";
import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { validateWavBuffer } from "./audio-validation.js";

/**
 * Writes validated WAV bytes to a file inside a private `0o700` temporary directory,
 * enforces exclusive creation (`O_EXCL | O_NOFOLLOW`, mode `0o600`) and `realpath`
 * containment, invokes `fn` with the canonical file path, and always removes the
 * directory afterward.
 *
 * @param audioBuffer - Validated RIFF/WAVE audio bytes.
 * @param maxBytes - Maximum permitted payload size in bytes.
 * @param fn - Async callback that consumes the temporary WAV file path.
 * @param baseTmpDir - Optional parent directory (defaults to `os.tmpdir()`).
 * @returns The value resolved by `fn`.
 */
export async function withSecureTempWav<T>(
  audioBuffer: Buffer,
  maxBytes: number,
  fn: (filePath: string) => Promise<T>,
  baseTmpDir?: string,
): Promise<T> {
  validateWavBuffer(audioBuffer, maxBytes);

  const parentDir = baseTmpDir ?? os.tmpdir();
  const tempDir = await fsp.mkdtemp(path.join(parentDir, "zonos-tts-"));

  try {
    await fsp.chmod(tempDir, 0o700);
    const realTempDir = await fsp.realpath(tempDir);

    const filename = `tts_${crypto.randomUUID()}.wav`;
    const targetPath = path.join(realTempDir, filename);

    if (
      path.dirname(targetPath) !== realTempDir ||
      !targetPath.startsWith(`${realTempDir}${path.sep}`)
    ) {
      throw new Error("Refusing to write temporary audio file outside its private directory");
    }

    const openFlags =
      fs.constants.O_WRONLY |
      fs.constants.O_CREAT |
      fs.constants.O_EXCL |
      (fs.constants.O_NOFOLLOW || 0);

    const handle = await fsp.open(targetPath, openFlags, 0o600);
    try {
      await handle.writeFile(audioBuffer);
    } finally {
      await handle.close();
    }

    const realTargetPath = await fsp.realpath(targetPath);
    if (!realTargetPath.startsWith(`${realTempDir}${path.sep}`)) {
      throw new Error("Temporary audio file failed realpath containment verification");
    }

    return await fn(realTargetPath);
  } finally {
    await fsp.rm(tempDir, { recursive: true, force: true });
  }
}
