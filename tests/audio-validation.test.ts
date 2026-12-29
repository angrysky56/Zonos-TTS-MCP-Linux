import { describe, expect, it } from "vitest";
import {
  MIN_WAV_HEADER_BYTES,
  validateAudioContentType,
  validateWavBuffer,
} from "../src/audio-validation.js";
import { createTestWavBuffer } from "./helpers/wav.js";

describe("validateAudioContentType", () => {
  it.each([null, "", "audio/wav", "audio/x-wav; charset=binary", "APPLICATION/OCTET-STREAM"])(
    "accepts compatible Content-Type %s",
    (contentType) => {
      expect(() => {
        validateAudioContentType(contentType);
      }).not.toThrow();
    },
  );

  it.each(["text/html", "text/html; charset=utf-8", "application/json", "image/png"])(
    "rejects non-audio Content-Type %s",
    (contentType) => {
      expect(() => {
        validateAudioContentType(contentType);
      }).toThrow(/Unexpected audio response Content-Type/);
    },
  );
});

describe("validateWavBuffer", () => {
  it("accepts a valid WAV buffer within bounds", () => {
    const wav = createTestWavBuffer(32);
    expect(() => {
      validateWavBuffer(wav, 1024);
    }).not.toThrow();
  });

  it("rejects buffers smaller than the minimum WAV header", () => {
    const tiny = Buffer.alloc(MIN_WAV_HEADER_BYTES - 1);
    expect(() => {
      validateWavBuffer(tiny, 1024);
    }).toThrow(/payload too small/);
  });

  it("rejects buffers exceeding maxBytes", () => {
    const wav = createTestWavBuffer(64);
    expect(() => {
      validateWavBuffer(wav, wav.byteLength - 1);
    }).toThrow(/exceeds maximum/);
  });

  it("rejects payloads missing RIFF/WAVE magic bytes", () => {
    const fakeHtml = Buffer.from(
      "<html><body>not audio at all, definitely over 44 bytes!</body></html>",
    );
    expect(() => {
      validateWavBuffer(fakeHtml, 1024);
    }).toThrow(/missing RIFF\/WAVE header signature/);
  });
});
