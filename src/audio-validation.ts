/**
 * Minimum byte length of a standard RIFF/WAVE header (44 bytes).
 */
export const MIN_WAV_HEADER_BYTES = 44;

/**
 * Validates that the HTTP `Content-Type` header is compatible with binary audio payloads.
 * Missing headers are allowed so callers still enforce magic-byte verification.
 *
 * @param contentType - Raw `Content-Type` header value, or `null` if absent.
 * @throws Error if the media type is explicitly non-audio (for example `text/html`).
 */
export function validateAudioContentType(contentType: string | null): void {
  if (contentType === null) {
    return;
  }
  const mediaType = contentType.split(";", 1)[0]?.trim().toLowerCase() ?? "";
  if (mediaType === "") {
    return;
  }
  if (mediaType.startsWith("audio/") || mediaType === "application/octet-stream") {
    return;
  }
  throw new Error(`Unexpected audio response Content-Type: "${mediaType}"`);
}

/**
 * Verifies that a buffer contains a RIFF/WAVE header and falls within size bounds.
 *
 * @param buffer - Candidate audio payload bytes.
 * @param maxBytes - Maximum permitted payload size in bytes.
 * @throws Error if the buffer is too small, exceeds `maxBytes`, or lacks RIFF/WAVE magic bytes.
 */
export function validateWavBuffer(buffer: Buffer, maxBytes: number): void {
  if (buffer.byteLength < MIN_WAV_HEADER_BYTES) {
    throw new Error(
      `Invalid WAV audio: payload too small (${buffer.byteLength} bytes, minimum ${MIN_WAV_HEADER_BYTES})`,
    );
  }
  if (buffer.byteLength > maxBytes) {
    throw new Error(
      `Invalid WAV audio: payload size ${buffer.byteLength} bytes exceeds maximum ${maxBytes}`,
    );
  }

  const riff = buffer.subarray(0, 4).toString("ascii");
  const wave = buffer.subarray(8, 12).toString("ascii");
  if (riff !== "RIFF" || wave !== "WAVE") {
    throw new Error("Invalid WAV audio: missing RIFF/WAVE header signature");
  }
}
