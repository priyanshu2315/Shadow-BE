import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { soundsLike } from "../utils/name-sounds.js";
import { readPieces, splitIntoPieces } from "../utils/word-pieces.js";

// Listens for names in the sound of a meeting, on this computer. It compares the sound only with
// the given names. Sound and text are never saved, logged or sent anywhere.

export const SAMPLE_RATE = 16_000;

const directory = join(import.meta.dirname, "..", "..", "models", "name-spotter");
const file = (name) => join(directory, name);

// The model is optional: npm run mentions:install
export const isAvailable = () => existsSync(file("encoder.onnx"));

// Measured together with synthetic speech. A higher score or more paths hear more names, but also
// more similar words. With few paths the many spellings of one name push each other out.
const KEYWORD_SCORE = 1.5;
const KEYWORD_THRESHOLD = 0.1;
const ACTIVE_PATHS = 32;

// The model misses quiet voices, so they are made louder. Below the noise level nothing is said.
const TARGET_PEAK = 0.5;
const NOISE_PEAK = 0.002;
const MAX_GAIN = 40;

export const loudest = (samples) => samples.reduce((peak, sample) => Math.max(peak, Math.abs(sample)), 0);

// Follows a louder voice at once and a quieter one slowly.
export function createLeveler() {
  let level = 0.05;
  return (samples) => {
    const peak = loudest(samples);
    if (peak > NOISE_PEAK) level = Math.max(peak, level * 0.9);
    const gain = Math.min(MAX_GAIN, Math.max(1, TARGET_PEAK / level));
    return gain === 1 ? samples : samples.map((sample) => sample * gain);
  };
}

let engine;
let pieces;

function toKeywords(names) {
  pieces ??= readPieces(readFileSync(file("bpe.model")));
  const spellings = new Set(names.flatMap(soundsLike));
  return [...spellings].map((spelling) => splitIntoPieces(spelling, pieces)?.join(" ")).filter(Boolean);
}

// Returns null when there is nothing to listen for. `hear` takes samples from -1 to 1.
export async function createSpotter(names, onMention) {
  const keywords = toKeywords(names);
  if (!keywords.length) return null;
  engine ??= (await import("sherpa-onnx-node")).default;

  // The engine reads the names only from a file, and only once.
  const temporary = mkdtempSync(join(tmpdir(), "shadow-names-"));
  let spotter;
  try {
    const keywordsFile = join(temporary, "keywords.txt");
    writeFileSync(keywordsFile, `${keywords.join("\n")}\n`, { mode: 0o600 });
    spotter = new engine.KeywordSpotter({
      featConfig: { sampleRate: SAMPLE_RATE, featureDim: 80 },
      modelConfig: {
        transducer: { encoder: file("encoder.onnx"), decoder: file("decoder.onnx"), joiner: file("joiner.onnx") },
        tokens: file("tokens.txt"),
        numThreads: 1,
        provider: "cpu",
        debug: 0,
      },
      maxActivePaths: ACTIVE_PATHS,
      numTrailingBlanks: 1,
      keywordsScore: KEYWORD_SCORE,
      keywordsThreshold: KEYWORD_THRESHOLD,
      keywordsFile,
    });
  } finally {
    rmSync(temporary, { recursive: true, force: true });
  }
  const stream = spotter.createStream();
  const makeLouder = createLeveler();

  return {
    hear(samples) {
      stream.acceptWaveform({ sampleRate: SAMPLE_RATE, samples: makeLouder(samples) });
      while (spotter.isReady(stream)) {
        spotter.decode(stream);
        if (!spotter.getResult(stream).keyword) continue;
        spotter.reset(stream);
        onMention();
      }
    },
  };
}
