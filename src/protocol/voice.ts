/**
 * Native T3 Code voice dictation recorder & wire encoder.
 *
 * Matches upstream `@t3tools/shared/speech` (`encodeSpeechPcmRequest`) and
 * `POST /api/voice/transcribe` / `POST /api/voice/cloud/:provider/transcribe`
 * byte-for-byte, with automatic Web Speech API fallback when no server speech
 * model is configured.
 */

export const SPEECH_SAMPLE_RATE = 16_000;

export interface SpeechTranscriptionOptions {
  readonly speechLanguage: string;
  readonly speechTranslateToEnglish: boolean;
  readonly speechCustomWords: ReadonlyArray<{
    readonly term: string;
    readonly aliases: ReadonlyArray<string>;
  }>;
  readonly speechRemoveFillerWords: boolean;
  readonly speechSilenceFiltering: boolean;
}

export const DEFAULT_SPEECH_TRANSCRIPTION_OPTIONS: SpeechTranscriptionOptions =
  {
    speechLanguage: "auto",
    speechTranslateToEnglish: false,
    speechCustomWords: [],
    speechRemoveFillerWords: true,
    speechSilenceFiltering: true,
  };

/** Linearly resamples mono Float32 PCM from `sourceRate` to 16 kHz. */
export function resampleTo16kHz(
  input: Float32Array,
  sourceRate: number,
): Float32Array {
  if (input.length === 0 || sourceRate <= 0) return new Float32Array(0);
  if (sourceRate === SPEECH_SAMPLE_RATE) return input;
  const ratio = sourceRate / SPEECH_SAMPLE_RATE;
  const outLength = Math.max(1, Math.round(input.length / ratio));
  const out = new Float32Array(outLength);
  for (let i = 0; i < outLength; i++) {
    const pos = i * ratio;
    const idx = Math.floor(pos);
    const frac = pos - idx;
    const s0 = input[idx] ?? 0;
    const s1 = input[Math.min(idx + 1, input.length - 1)] ?? s0;
    out[i] = s0 + (s1 - s0) * frac;
  }
  return out;
}

/**
 * Encodes 16 kHz mono Float32 PCM + transcription options into T3 Code's
 * binary upload frame:
 *   [uint32 LE optionsByteLength][UTF-8 JSON options][Float32 LE PCM bytes]
 */
export function encodeSpeechPcmRequest(
  pcm16k: Float32Array,
  options: SpeechTranscriptionOptions = DEFAULT_SPEECH_TRANSCRIPTION_OPTIONS,
): Uint8Array<ArrayBuffer> {
  const metadata = new TextEncoder().encode(JSON.stringify(options));
  const audioBytes = new Uint8Array(
    pcm16k.buffer,
    pcm16k.byteOffset,
    pcm16k.byteLength,
  );
  const body = new Uint8Array(4 + metadata.byteLength + audioBytes.byteLength);
  new DataView(body.buffer).setUint32(0, metadata.byteLength, true);
  body.set(metadata, 4);
  body.set(audioBytes, 4 + metadata.byteLength);
  return body;
}

export function concatFloat32Chunks(
  chunks: ReadonlyArray<Float32Array>,
): Float32Array {
  let total = 0;
  for (const c of chunks) total += c.length;
  const out = new Float32Array(total);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.length;
  }
  return out;
}

export interface BrowserSpeechHandle {
  stop: () => Promise<string>;
  cancel: () => void;
}

interface SpeechRecognitionLike {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult:
    | ((ev: {
        results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }>;
      }) => void)
    | null;
  onerror: ((ev: { error?: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

export function isBrowserSpeechAvailable(): boolean {
  if (typeof window === "undefined") return false;
  const w = window as unknown as Record<string, unknown>;
  return (
    typeof w.SpeechRecognition === "function" ||
    typeof w.webkitSpeechRecognition === "function"
  );
}

export function startBrowserSpeech(
  onInterim?: (text: string) => void,
): BrowserSpeechHandle | null {
  if (!isBrowserSpeechAvailable()) return null;
  const w = window as unknown as Record<
    string,
    new () => SpeechRecognitionLike
  >;
  const Ctor = w.SpeechRecognition ?? w.webkitSpeechRecognition;
  if (!Ctor) return null;

  const rec = new Ctor();
  rec.continuous = true;
  rec.interimResults = true;
  rec.lang =
    typeof navigator !== "undefined" ? navigator.language || "en-US" : "en-US";

  let finalText = "";
  let interimText = "";
  let resolveStop: ((text: string) => void) | null = null;
  let ended = false;

  rec.onresult = (ev) => {
    let finals = "";
    let interims = "";
    for (let i = 0; i < ev.results.length; i++) {
      const r = ev.results[i];
      if (!r?.[0]) continue;
      if (r.isFinal) finals += r[0].transcript;
      else interims += r[0].transcript;
    }
    finalText = finals;
    interimText = interims;
    onInterim?.((finals + " " + interims).trim());
  };
  rec.onerror = () => {
    ended = true;
    resolveStop?.((finalText + " " + interimText).trim());
  };
  rec.onend = () => {
    ended = true;
    resolveStop?.((finalText + " " + interimText).trim());
  };

  try {
    rec.start();
  } catch {
    return null;
  }
  return {
    stop: () =>
      new Promise<string>((resolve) => {
        if (ended) {
          resolve((finalText + " " + interimText).trim());
          return;
        }
        resolveStop = resolve;
        try {
          rec.stop();
        } catch {
          resolve((finalText + " " + interimText).trim());
        }
      }),
    cancel: () => {
      ended = true;
      resolveStop = null;
      try {
        rec.abort();
      } catch {}
    },
  };
}

export class PcmVoiceRecorder {
  private stream: MediaStream | null = null;
  private ctx: AudioContext | null = null;
  private source: MediaStreamAudioSourceNode | null = null;
  private processor: ScriptProcessorNode | null = null;
  private chunks: Float32Array[] = [];
  private sampleRate = SPEECH_SAMPLE_RATE;
  private cancelled = false;

  async start(
    onLevel?: (levels: number[]) => void,
    deviceId?: string,
  ): Promise<void> {
    if (
      typeof navigator === "undefined" ||
      !navigator.mediaDevices?.getUserMedia
    ) {
      throw new Error("Microphone capture is unavailable in this browser.");
    }
    this.cancelled = false;
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        ...(deviceId ? { deviceId: { ideal: deviceId } } : {}),
        channelCount: 1,
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      },
    });
    if (this.cancelled) {
      for (const track of stream.getTracks()) {
        try {
          track.stop();
        } catch {}
      }
      return;
    }
    this.stream = stream;
    try {
      const AudioCtx =
        window.AudioContext ??
        (window as unknown as { webkitAudioContext: typeof AudioContext })
          .webkitAudioContext;
      let ctx: AudioContext;
      try {
        ctx = new AudioCtx({ sampleRate: SPEECH_SAMPLE_RATE });
      } catch {
        ctx = new AudioCtx();
      }
      this.ctx = ctx;
      this.sampleRate = ctx.sampleRate || SPEECH_SAMPLE_RATE;
      this.chunks = [];

      const source = ctx.createMediaStreamSource(stream);
      const processor = ctx.createScriptProcessor(1024, 1, 1);
      processor.onaudioprocess = (event) => {
        const channel = event.inputBuffer.getChannelData(0);
        if (onLevel) {
          const values = Array.from({ length: 4 }, (_, i) => {
            let sum = 0;
            for (const v of channel.subarray(i * 256, (i + 1) * 256))
              sum += v * v;
            return Math.min(1, Math.sqrt(sum / 256) * 7);
          });
          onLevel(values);
        }
        this.chunks.push(new Float32Array(channel));
      };
      source.connect(processor);
      processor.connect(ctx.destination);
      this.source = source;
      this.processor = processor;
    } catch (err) {
      await this.cleanup();
      throw err;
    }
  }

  async stop(): Promise<Float32Array> {
    const raw = concatFloat32Chunks(this.chunks);
    const rate = this.sampleRate;
    await this.cleanup();
    return resampleTo16kHz(raw, rate);
  }

  async cancel(): Promise<void> {
    this.cancelled = true;
    await this.cleanup();
  }

  private async cleanup(): Promise<void> {
    this.chunks = [];
    try {
      if (this.processor) this.processor.onaudioprocess = null;
      this.processor?.disconnect();
    } catch {}
    try {
      this.source?.disconnect();
    } catch {}
    for (const track of this.stream?.getTracks() ?? []) {
      try {
        track.stop();
      } catch {}
    }
    try {
      await this.ctx?.close();
    } catch {}
    this.processor = null;
    this.source = null;
    this.stream = null;
    this.ctx = null;
  }
}

/** Standard mono PCM16 WAV, playable both as a draft and as a T3 file. */
export function encodeWav(samples: Float32Array) {
  const bytes = new Uint8Array(44 + samples.length * 2);
  const view = new DataView(bytes.buffer);
  const tag = (offset: number, value: string) =>
    bytes.set(new TextEncoder().encode(value), offset);
  tag(0, "RIFF");
  view.setUint32(4, bytes.length - 8, true);
  tag(8, "WAVEfmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, SPEECH_SAMPLE_RATE, true);
  view.setUint32(28, SPEECH_SAMPLE_RATE * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  tag(36, "data");
  view.setUint32(40, samples.length * 2, true);
  samples.forEach((value, index) =>
    view.setInt16(
      44 + index * 2,
      Math.max(-32768, Math.min(32767, Math.round(value * 32768))),
      true,
    ),
  );
  return bytes;
}

export function waveform(data: Float32Array, count = 40) {
  if (data.length === 0) return Array(count).fill(0);
  const size = Math.max(1, Math.ceil(data.length / count));
  const peaks = Array.from({ length: count }, (_, i) => {
    let max = 0;
    for (let n = i * size; n < Math.min(data.length, (i + 1) * size); n++)
      max = Math.max(max, Math.abs(data[n]));
    return max;
  });
  const top = Math.max(0.01, ...peaks);
  return peaks.map((p) => Math.sqrt(p / top));
}

/** Decodes a `data:` URI directly into bytes without `fetch()` (safe under strict CSP). */
export function decodeDataUrlBytes(dataUrl: string): { bytes: Uint8Array<ArrayBuffer>; mimeType: string } | null {
  const comma = dataUrl.indexOf(",");
  if (!dataUrl.startsWith("data:") || comma < 0) return null;
  const header = dataUrl.slice(5, comma);
  const isBase64 = /;base64$/i.test(header);
  const mimeType = (isBase64 ? header.slice(0, -7) : header.split(";")[0]) || "application/octet-stream";
  const body = dataUrl.slice(comma + 1);
  if (isBase64) {
    try {
      const binary = atob(body.replace(/\s+/g, ""));
      const bytes = new Uint8Array(new ArrayBuffer(binary.length));
      for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
      return { bytes, mimeType };
    } catch {
      return null;
    }
  }
  try {
    const decoded = decodeURIComponent(body);
    const encoded = new TextEncoder().encode(decoded);
    const bytes = new Uint8Array(new ArrayBuffer(encoded.byteLength));
    bytes.set(encoded);
    return { bytes, mimeType };
  } catch {
    return null;
  }
}

/** Parses standard RIFF/WAVE PCM16 or Float32 audio directly without requiring OfflineAudioContext. */
export function parseWavPcm(bytes: Uint8Array): { samples: Float32Array; duration: number } | null {
  if (bytes.byteLength < 44) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const ascii = (off: number) =>
    String.fromCharCode(bytes[off]!, bytes[off + 1]!, bytes[off + 2]!, bytes[off + 3]!);
  if (ascii(0) !== "RIFF" || ascii(8) !== "WAVE") return null;

  let audioFormat = 1;
  let channels = 1;
  let sampleRate = SPEECH_SAMPLE_RATE;
  let bitsPerSample = 16;
  let dataOffset = -1;
  let dataSize = 0;

  let offset = 12;
  while (offset + 8 <= bytes.byteLength) {
    const id = ascii(offset);
    const size = view.getUint32(offset + 4, true);
    const chunkStart = offset + 8;
    if (id === "fmt " && chunkStart + 16 <= bytes.byteLength) {
      audioFormat = view.getUint16(chunkStart, true);
      channels = Math.max(1, view.getUint16(chunkStart + 2, true));
      sampleRate = Math.max(1, view.getUint32(chunkStart + 4, true));
      bitsPerSample = view.getUint16(chunkStart + 14, true);
    } else if (id === "data") {
      dataOffset = chunkStart;
      dataSize = Math.min(size, bytes.byteLength - chunkStart);
      break;
    }
    offset = chunkStart + size + (size % 2);
  }

  if (dataOffset < 0 || dataSize <= 0) return null;
  const isPcm16 = audioFormat === 1 && bitsPerSample === 16;
  const isFloat32 = audioFormat === 3 && bitsPerSample === 32;
  if (!isPcm16 && !isFloat32) {
    return null;
  }
  const bytesPerSample = bitsPerSample / 8;
  const frameBytes = bytesPerSample * channels;
  const frameCount = Math.floor(dataSize / frameBytes);
  if (frameCount <= 0) return null;

  const samples = new Float32Array(frameCount);
  for (let i = 0; i < frameCount; i++) {
    const pos = dataOffset + i * frameBytes;
    let sum = 0;
    for (let ch = 0; ch < channels; ch++) {
      const samplePos = pos + ch * bytesPerSample;
      sum += isFloat32
        ? view.getFloat32(samplePos, true)
        : view.getInt16(samplePos, true) / 32768;
    }
    samples[i] = sum / channels;
  }
  return { samples, duration: frameCount / sampleRate };
}

export async function recordingAttachment(pcm: Float32Array) {
  if (!pcm.length) throw Error("No audio captured. Try recording for longer.");
  const bytes = encodeWav(pcm);
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(new Blob([bytes], { type: "audio/wav" }));
  });
  return {
    id: crypto.randomUUID(),
    name: "recording-" + Date.now() + ".wav",
    mimeType: "audio/wav",
    sizeBytes: bytes.length,
    dataUrl,
  };
}
