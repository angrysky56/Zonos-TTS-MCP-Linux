/**
 * Supported high-level emotion presets exposed by the MCP tool.
 */
export const EMOTIONS = ["neutral", "happy", "sad", "angry"] as const;

/**
 * Union type of supported emotion preset names.
 */
export type Emotion = (typeof EMOTIONS)[number];

/**
 * Numeric emotion vector expected by the Zonos `/v1/audio/speech` API.
 */
export interface EmotionParameters {
  readonly happiness: number;
  readonly sadness: number;
  readonly disgust: number;
  readonly fear: number;
  readonly surprise: number;
  readonly anger: number;
  readonly other: number;
  readonly neutral: number;
}

/**
 * Tuned emotion parameter vectors mapped from high-level emotion preset names.
 */
export const EMOTION_PRESETS: Readonly<Record<Emotion, EmotionParameters>> = {
  neutral: {
    happiness: 0.2,
    sadness: 0.2,
    anger: 0.2,
    disgust: 0.05,
    fear: 0.05,
    surprise: 0.1,
    other: 0.1,
    neutral: 0.8,
  },
  happy: {
    happiness: 1,
    sadness: 0.05,
    anger: 0.05,
    disgust: 0.05,
    fear: 0.05,
    surprise: 0.2,
    other: 0.1,
    neutral: 0.2,
  },
  sad: {
    happiness: 0.05,
    sadness: 1,
    anger: 0.05,
    disgust: 0.2,
    fear: 0.2,
    surprise: 0.05,
    other: 0.1,
    neutral: 0.2,
  },
  angry: {
    happiness: 0.05,
    sadness: 0.2,
    anger: 1,
    disgust: 0.4,
    fear: 0.2,
    surprise: 0.2,
    other: 0.1,
    neutral: 0.1,
  },
};
