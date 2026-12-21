import { describe, expect, it } from "vitest";
import {
  DEFAULT_SPEECH_TRANSCRIPTION_OPTIONS,
  concatFloat32Chunks,
  decodeDataUrlBytes,
  encodeSpeechPcmRequest,
  encodeWav,
  parseWavPcm,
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
