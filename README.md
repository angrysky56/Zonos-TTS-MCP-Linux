# Zonos TTS MCP for Linux

A hardened Model Context Protocol (MCP) server for [Zonos TTS](https://www.zyphra.com/), allowing MCP clients such as Claude Desktop to generate and play speech locally on Linux.

## Features

- **`speak_response` MCP tool** with validated text, BCP-47 language tag, emotion preset (`neutral`, `happy`, `sad`, `angry`), and optional playback speed (`0.5`–`2.0`).
- **Zero-temp-file Linux audio playback** via `stdin` streaming (`pw-play` -> `paplay` -> `aplay` fallback) using `child_process.spawn` with `shell: false`.
- **Hardened fallback temp files** on macOS/Windows inside a private `0o700` directory with `O_CREAT | O_EXCL | O_NOFOLLOW` (`0o600`), canonical `realpath` containment, `execFile`, and guaranteed `finally` cleanup.
- **Native `fetch` API client** with timeouts (`AbortSignal.timeout`), `Content-Type` validation, bounded streaming reads, and RIFF/WAVE header verification.
- **Safe logging** to `stderr` by default (never polluting MCP `stdout` JSON-RPC), with optional symlink-safe file logging under `$XDG_STATE_HOME/zonos-tts-mcp`.

## Requirements

- Node.js `>=22.12.0`
- PipeWire (`pw-play`), PulseAudio (`paplay`), or ALSA (`aplay`) on Linux
- A running Zonos API instance ([PhialsBasement/Zonos-API](https://github.com/PhialsBasement/Zonos-API))
- A working audio output device

## Installation

```bash
git clone https://github.com/angrysky56/Zonos-TTS-MCP-Linux.git
cd Zonos-TTS-MCP-Linux
npm ci
npm run build
```

## MCP Client Configuration

Add the server to your MCP client configuration (for example Claude Desktop):

```json
{
  "mcpServers": {
    "zonos-tts-mcp": {
      "command": "node",
      "args": ["/path/to/Zonos-TTS-MCP-Linux/dist/server.js"],
      "env": {
        "ZONOS_API_URL": "http://localhost:8000",
        "LOG_LEVEL": "info"
      }
    }
  }
}
```

## Environment Variables

| Variable                | Default                          | Description                                                                  |
| ----------------------- | -------------------------------- | ---------------------------------------------------------------------------- |
| `ZONOS_API_URL`         | `http://localhost:8000`          | Base URL of the Zonos API (`http:`/`https:` only, no credentials).           |
| `API_BASE_URL`          | _(fallback for `ZONOS_API_URL`)_ | Legacy alias kept for backward compatibility.                                |
| `ZONOS_MODEL`           | `Zyphra/Zonos-v0.1-transformer`  | Model identifier sent to `/v1/audio/speech`.                                 |
| `ZONOS_TIMEOUT_MS`      | `30000`                          | Request timeout in milliseconds (`1000`–`300000`).                           |
| `ZONOS_MAX_AUDIO_BYTES` | `52428800`                       | Maximum accepted WAV response size in bytes (`1024`–`209715200`).            |
| `ZONOS_TOP_P`           | `0.85`                           | Sampling `top_p` value (`>0` and `<=1`).                                     |
| `ZONOS_MIN_P`           | `0.25`                           | Sampling `min_p` value (`0`–`1`).                                            |
| `ZONOS_AUDIO_PLAYER`    | `auto`                           | Linux player preference: `auto`, `pw-play`, `paplay`, or `aplay`.            |
| `LOG_LEVEL`             | `info`                           | Log threshold: `debug`, `info`, `warn`, `error`, or `silent`.                |
| `LOG_TO_FILE`           | `false`                          | Set to `true` or `1` to append logs to a `0o600` file instead of `stderr`.   |
| `LOG_DIR`               | `$XDG_STATE_HOME/zonos-tts-mcp`  | Override directory when `LOG_TO_FILE` is enabled (shared temp dir rejected). |

## Tool Reference: `speak_response`

| Parameter  | Type                                       | Default     | Constraints                                   |
| ---------- | ------------------------------------------ | ----------- | --------------------------------------------- |
| `text`     | `string`                                   | required    | Trimmed, 1–5000 characters                    |
| `language` | `string`                                   | `"en-us"`   | Valid BCP-47 tag (e.g. `en-us`, `ja`, `fr`)   |
| `emotion`  | `"neutral" \| "happy" \| "sad" \| "angry"` | `"neutral"` | Emotion preset mapped to Zonos emotion vector |
| `speed`    | `number`                                   | `1.0`       | `0.5`–`2.0`                                   |

## Security Hardening

This v2 overhaul addresses the CWE-73/CWE-377 static analysis report and hardens the full audio pipeline:

- **Eliminated predictable `/tmp` writes:** Linux streams audio over `stdin` with zero temp files; macOS/Windows use `fs.mkdtemp` (`0o700`), `O_CREAT | O_EXCL | O_NOFOLLOW` (`0o600`), `realpath` containment verification, and `finally` cleanup.
- **No shell execution:** Audio players are launched with `spawn`/`execFile` and `shell: false`; Windows passes the file path through an environment variable instead of string interpolation.
- **Validated audio responses:** Enforces `Content-Type`, bounded streaming size, and RIFF/WAVE header magic bytes before audio leaves memory.
- **Symlink-safe logging:** Writes to `stderr` by default and refuses `/tmp` or symlinked targets when file logging is enabled.

## Development

```bash
npm run check         # typecheck + lint + format:check + test + build
npm run test:watch    # run Vitest in watch mode
npm run format        # format files with Prettier
```

## License

See [LICENSE](LICENSE). Originally forked from [PhialsBasement/zonos-tts-mcp](https://github.com/PhialsBasement/Zonos-TTS-MCP).
