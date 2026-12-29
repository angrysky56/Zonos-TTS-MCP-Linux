import { validateAudioContentType, validateWavBuffer } from "./audio-validation.js";
import type { ServerConfig } from "./config.js";
import { EMOTION_PRESETS, type Emotion } from "./emotions.js";
import type { Logger } from "./logger.js";

/**
 * Input parameters for synthesizing speech via the Zonos API.
 */
export interface SynthesizeSpeechInput {
  readonly text: string;
  readonly language: string;
  readonly emotion: Emotion;
  readonly speed: number;
}

/**
 * Client abstraction for generating WAV audio buffers from text.
 */
export interface TTSClient {
  synthesizeSpeech(input: SynthesizeSpeechInput): Promise<Buffer>;
}

/**
 * Dependencies for creating a {@link TTSClient} backed by the Zonos HTTP API.
 */
export interface ZonosClientOptions {
  readonly config: Pick<
    ServerConfig,
    "apiBaseUrl" | "model" | "timeoutMs" | "maxAudioBytes" | "topP" | "minP"
  >;
  readonly logger: Logger;
  readonly fetchImpl?: typeof fetch | undefined;
}

const MAX_ERROR_BODY_BYTES = 512;

async function readTruncatedText(response: Response): Promise<string> {
  if (response.body === null) {
    try {
      const text = await response.text();
      return text.slice(0, MAX_ERROR_BODY_BYTES);
    } catch {
      return "";
    }
  }

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;

  try {
    while (totalBytes < MAX_ERROR_BODY_BYTES) {
      const { done, value } = await reader.read();
      if (done) {
        break;
      }
      const remaining = MAX_ERROR_BODY_BYTES - totalBytes;
      const slice = value.byteLength > remaining ? value.subarray(0, remaining) : value;
      chunks.push(slice);
      totalBytes += slice.byteLength;
    }
  } catch {
    // Ignore body read errors while formatting the HTTP error message.
  } finally {
    await reader.cancel().catch(() => undefined);
  }

  return Buffer.concat(chunks).toString("utf8").trim();
}

async function readBoundedBuffer(response: Response, maxBytes: number): Promise<Buffer> {
  const contentLengthHeader = response.headers.get("content-length");
  if (contentLengthHeader !== null && /^\d+$/.test(contentLengthHeader.trim())) {
    const declaredLength = Number.parseInt(contentLengthHeader.trim(), 10);
    if (declaredLength > maxBytes) {
      await response.body?.cancel().catch(() => undefined);
      throw new Error(
        `Audio response Content-Length (${declaredLength} bytes) exceeds maximum ${maxBytes} bytes`,
      );
    }
  }

  if (response.body === null) {
    const arrayBuffer = await response.arrayBuffer();
    if (arrayBuffer.byteLength > maxBytes) {
      throw new Error(
        `Audio response size (${arrayBuffer.byteLength} bytes) exceeds maximum ${maxBytes} bytes`,
      );
    }
    return Buffer.from(arrayBuffer);
  }

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;

  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) {
        break;
      }
      totalBytes += value.byteLength;
      if (totalBytes > maxBytes) {
        await reader.cancel().catch(() => undefined);
        throw new Error(`Audio response exceeded maximum size of ${maxBytes} bytes`);
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  return Buffer.concat(chunks, totalBytes);
}

/**
 * Creates a Zonos TTS API client using Node's native `fetch` with timeouts,
 * bounded streaming reads, Content-Type checks, and WAV magic-byte validation.
 *
 * @param options - Client configuration, logger, and optional injectable `fetch`.
 * @returns Configured {@link TTSClient}.
 */
export function createZonosClient(options: ZonosClientOptions): TTSClient {
  const { config, logger } = options;
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const endpoint = `${config.apiBaseUrl}/v1/audio/speech`;

  return {
    async synthesizeSpeech(input: SynthesizeSpeechInput): Promise<Buffer> {
      logger.debug(
        `Requesting speech synthesis (${input.text.length} chars, lang=${input.language}, emotion=${input.emotion}, speed=${input.speed})`,
      );

      const response = await fetchImpl(endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "audio/wav",
        },
        body: JSON.stringify({
          model: config.model,
          input: input.text,
          language: input.language,
          emotion: EMOTION_PRESETS[input.emotion],
          speed: input.speed,
          response_format: "wav",
          top_p: config.topP,
          min_p: config.minP,
        }),
        signal: AbortSignal.timeout(config.timeoutMs),
      });

      if (!response.ok) {
        const snippet = await readTruncatedText(response);
        const detail = snippet.length > 0 ? `: ${snippet}` : "";
        throw new Error(
          `Zonos API returned HTTP ${response.status} ${response.statusText}${detail}`,
        );
      }

      validateAudioContentType(response.headers.get("content-type"));
      const audioBuffer = await readBoundedBuffer(response, config.maxAudioBytes);
      validateWavBuffer(audioBuffer, config.maxAudioBytes);
      return audioBuffer;
    },
  };
}
