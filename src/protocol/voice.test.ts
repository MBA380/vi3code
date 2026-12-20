import { describe, expect, it } from "vitest";
import {
  DEFAULT_SPEECH_TRANSCRIPTION_OPTIONS,
  concatFloat32Chunks,
  encodeSpeechPcmRequest,
  resampleTo16kHz,
} from "./voice";

describe("voice PCM wire encoding", () => {
  it("encodes 4-byte LE metadata length + JSON options + Float32 PCM bytes", () => {
    const pcm = new Float32Array([0.25, -0.5, 0.75, 0]);
    const body = encodeSpeechPcmRequest(pcm, DEFAULT_SPEECH_TRANSCRIPTION_OPTIONS);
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
    const merged = concatFloat32Chunks([new Float32Array([1, 2]), new Float32Array([3])]);
    expect(Array.from(merged)).toEqual([1, 2, 3]);
  });
});
