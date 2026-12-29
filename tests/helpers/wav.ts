/**
 * Builds a structurally valid minimal RIFF/WAVE PCM buffer for unit tests.
 *
 * @param payloadBytes - Number of zeroed PCM sample bytes to append after the 44-byte header.
 * @returns Valid WAV `Buffer`.
 */
export function createTestWavBuffer(payloadBytes = 16): Buffer {
  const headerSize = 44;
  const totalSize = headerSize + payloadBytes;
  const buffer = Buffer.alloc(totalSize);

  buffer.write("RIFF", 0, "ascii");
  buffer.writeUInt32LE(totalSize - 8, 4);
  buffer.write("WAVE", 8, "ascii");
  buffer.write("fmt ", 12, "ascii");
  buffer.writeUInt32LE(16, 16); // PCM fmt chunk size
  buffer.writeUInt16LE(1, 20); // PCM format
  buffer.writeUInt16LE(1, 22); // Mono
  buffer.writeUInt32LE(24_000, 24); // Sample rate
  buffer.writeUInt32LE(48_000, 28); // Byte rate
  buffer.writeUInt16LE(2, 32); // Block align
  buffer.writeUInt16LE(16, 34); // Bits per sample
  buffer.write("data", 36, "ascii");
  buffer.writeUInt32LE(payloadBytes, 40);

  return buffer;
}
