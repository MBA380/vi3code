import { describe, expect, it, vi } from "vitest";
import {
  DEFAULT_SPEECH_TRANSCRIPTION_OPTIONS,
  PcmVoiceRecorder,
  concatFloat32Chunks,
  decodeDataUrlBytes,
  encodeSpeechPcmRequest,
  encodeWav,
  parseWavPcm,
  startBrowserSpeech,
  waveform,
  resampleTo16kHz,
} from "./voice";

describe("voice PCM wire encoding", () => {
  it("encodes 4-byte LE metadata length + JSON options + Float32 PCM bytes", () => {
    const pcm = new Float32Array([0.25, -0.5, 0.75, 0]);
    const body = encodeSpeechPcmRequest(
      pcm,
      DEFAULT_SPEECH_TRANSCRIPTION_OPTIONS,
    );
    const view = new DataView(body.buffer, body.byteOffset, body.byteLength);
    const metaLen = view.getUint32(0, true);
    const metaJson = new TextDecoder().decode(body.subarray(4, 4 + metaLen));
    expect(JSON.parse(metaJson)).toEqual(DEFAULT_SPEECH_TRANSCRIPTION_OPTIONS);

    const audioSlice = body.slice(4 + metaLen);
    expect(audioSlice.byteLength).toBe(pcm.byteLength);
    const decoded = new Float32Array(audioSlice.buffer);
    expect(Array.from(decoded)).toEqual([0.25, -0.5, 0.75, 0]);
  });

  it("resamples 48 kHz mono audio down to 16 kHz cleanly", () => {
    const src = new Float32Array(480);
    for (let i = 0; i < src.length; i++) src[i] = i / 480;
    const resampled = resampleTo16kHz(src, 48_000);
    expect(resampled.length).toBe(160);
    expect(resampled[0]).toBeCloseTo(0, 4);
    expect(resampled[159]).toBeCloseTo(src[477]!, 3);
  });

  it("concatenates Float32 chunks in order", () => {
    const merged = concatFloat32Chunks([
      new Float32Array([1, 2]),
      new Float32Array([3]),
    ]);
    expect(Array.from(merged)).toEqual([1, 2, 3]);
  });
});

it("records mono 16 kHz PCM16 WAV with clipped samples", () => {
  const wav = encodeWav(new Float32Array([-2, 0, 0.5, 2]));
  const view = new DataView(wav.buffer);
  expect(wav.length).toBe(52);
  expect(new TextDecoder().decode(wav.slice(0, 4))).toBe("RIFF");
  expect(view.getUint32(24, true)).toBe(16000);
  expect(view.getUint32(40, true)).toBe(8);
  expect([44, 46, 48, 50].map((offset) => view.getInt16(offset, true))).toEqual(
    [-32768, 0, 16384, 32767],
  );
  expect(waveform(new Float32Array([0, 0, 1, 0]), 2)).toEqual([0, 1]);
  expect(waveform(new Float32Array(2), 2)).toEqual([0, 0]);
});

it("decodes data URL WAV bytes and parses PCM samples and duration without OfflineAudioContext", () => {
  const samples = new Float32Array(16_000);
  for (let i = 0; i < samples.length; i++) samples[i] = Math.sin((2 * Math.PI * 440 * i) / 16_000) * 0.5;
  const wav = encodeWav(samples);
  const b64 = Buffer.from(wav).toString("base64");
  const decoded = decodeDataUrlBytes(`data:audio/wav;base64,${b64}`);
  expect(decoded?.mimeType).toBe("audio/wav");
  expect(decoded?.bytes.byteLength).toBe(wav.byteLength);
  const parsed = parseWavPcm(decoded!.bytes);
  expect(parsed).not.toBeNull();
  expect(parsed!.duration).toBeCloseTo(1.0, 3);
  expect(parsed!.samples.length).toBe(16_000);
  expect(Math.max(...waveform(parsed!.samples, 40))).toBeGreaterThan(0.5);
});

it("rejects mismatched WAV audioFormat and bitsPerSample pairs", () => {
  const wav = encodeWav(new Float32Array([0, 0.5]));
  const view = new DataView(wav.buffer);
  // PCM format 1 with 32-bit sample width is invalid for parseWavPcm.
  view.setUint16(34, 32, true);
  expect(parseWavPcm(wav)).toBeNull();
  // Float format 3 with 16-bit sample width is invalid.
  view.setUint16(20, 3, true);
  view.setUint16(34, 16, true);
  expect(parseWavPcm(wav)).toBeNull();
});

it("stops tracks if PcmVoiceRecorder is cancelled while awaiting getUserMedia or AudioContext fails", async () => {
  const stop = vi.fn();
  let resolveStream: ((s: unknown) => void) | undefined;
  const origNav = globalThis.navigator;
  const origWin = globalThis.window;
  vi.stubGlobal("navigator", {
    mediaDevices: {
      getUserMedia: () => new Promise((resolve) => { resolveStream = resolve; }),
    },
  });
  vi.stubGlobal("window", {
    AudioContext: class {
      constructor() {
        throw new Error("ctx boom");
      }
    },
  });
  try {
    const rec = new PcmVoiceRecorder();
    const startPromise = rec.start();
    await rec.cancel();
    resolveStream?.({ getTracks: () => [{ stop }] });
    await startPromise;
    expect(stop).toHaveBeenCalledTimes(1);

    stop.mockClear();
    const rec2 = new PcmVoiceRecorder();
    const start2 = rec2.start();
    resolveStream?.({ getTracks: () => [{ stop }] });
    await expect(start2).rejects.toThrow("ctx boom");
    expect(stop).toHaveBeenCalledTimes(1);
  } finally {
    vi.stubGlobal("navigator", origNav);
    vi.stubGlobal("window", origWin);
  }
});

it("BUG-P26: startBrowserSpeech returns null when rec.start() throws synchronously", () => {
  const origWin = globalThis.window;
  vi.stubGlobal("window", {
    SpeechRecognition: class {
      start() {
        throw new Error("already started");
      }
      stop() {}
      abort() {}
    },
  });
  try {
    expect(startBrowserSpeech()).toBeNull();
  } finally {
    vi.stubGlobal("window", origWin);
  }
});

it("BUG-P27: PcmVoiceRecorder falls back to default AudioContext when forced 16 kHz throws", async () => {
  const calls: Array<unknown> = [];
  const trackStop = vi.fn();
  const origNav = globalThis.navigator;
  const origWin = globalThis.window;
  vi.stubGlobal("navigator", {
    mediaDevices: {
      getUserMedia: async () => ({ getTracks: () => [{ stop: trackStop }] }),
    },
  });
  vi.stubGlobal("window", {
    AudioContext: class {
      sampleRate = 48_000;
      destination = {};
      constructor(opts?: unknown) {
        calls.push(opts);
        if (opts) throw new DOMException("unsupported rate", "NotSupportedError");
      }
      createMediaStreamSource() {
        return { connect() {}, disconnect() {} };
      }
      createScriptProcessor() {
        return { onaudioprocess: null, connect() {}, disconnect() {} };
      }
      async close() {}
    },
  });
  try {
    const rec = new PcmVoiceRecorder();
    await rec.start();
    expect(calls).toEqual([{ sampleRate: 16_000 }, undefined]);
    await rec.cancel();
    expect(trackStop).toHaveBeenCalledTimes(1);
  } finally {
    vi.stubGlobal("navigator", origNav);
    vi.stubGlobal("window", origWin);
  }
});

it("BUG-P28: decodeDataUrlBytes strips base64 whitespace, handles invalid input, and decodes multi-byte UTF-8", () => {
  const ws = decodeDataUrlBytes("data:text/plain;base64,aGVs\n bG8=");
  expect(ws).not.toBeNull();
  expect(new TextDecoder().decode(ws!.bytes)).toBe("hello");

  const utf8 = decodeDataUrlBytes("data:text/plain,caf%C3%A9%20%F0%9F%9A%80");
  expect(utf8).not.toBeNull();
  expect(new TextDecoder().decode(utf8!.bytes)).toBe("café 🚀");

  expect(decodeDataUrlBytes("data:text/plain;base64,!!!invalid!!!")).toBeNull();
  expect(decodeDataUrlBytes("data:text/plain,%E0%A4%A")).toBeNull();
});

it("BUG-P29: parseWavPcm averages all channels for stereo WAVs", () => {
  const frameCount = 2;
  const channels = 2;
  const bytes = new Uint8Array(44 + frameCount * channels * 2);
  const view = new DataView(bytes.buffer);
  const tag = (off: number, s: string) => bytes.set(new TextEncoder().encode(s), off);
  tag(0, "RIFF");
  view.setUint32(4, bytes.length - 8, true);
  tag(8, "WAVEfmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, channels, true);
  view.setUint32(24, 16_000, true);
  view.setUint32(28, 16_000 * channels * 2, true);
  view.setUint16(32, channels * 2, true);
  view.setUint16(34, 16, true);
  tag(36, "data");
  view.setUint32(40, frameCount * channels * 2, true);
  // Frame 0: L = 0.0, R = 1.0 (approx 32767/32768) => avg ~ 0.5
  view.setInt16(44, 0, true);
  view.setInt16(46, 32767, true);
  // Frame 1: L = -0.5, R = 0.5 => avg ~ 0.0
  view.setInt16(48, -16384, true);
  view.setInt16(50, 16384, true);

  const parsed = parseWavPcm(bytes);
  expect(parsed).not.toBeNull();
  expect(parsed!.samples[0]).toBeCloseTo(0.5, 3);
  expect(parsed!.samples[1]).toBeCloseTo(0.0, 3);
});
