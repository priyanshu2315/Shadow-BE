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

// Measured with synthetic speech. A higher score hears more names, but also similar words.
const KEYWORD_SCORE = 2;
const KEYWORD_THRESHOLD = 0.1;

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
      maxActivePaths: 8,
      numTrailingBlanks: 1,
      keywordsScore: KEYWORD_SCORE,
      keywordsThreshold: KEYWORD_THRESHOLD,
      keywordsFile,
    });
  } finally {
    rmSync(temporary, { recursive: true, force: true });
  }
  const stream = spotter.createStream();

  return {
    hear(samples) {
      stream.acceptWaveform({ sampleRate: SAMPLE_RATE, samples });
      while (spotter.isReady(stream)) {
        spotter.decode(stream);
        if (!spotter.getResult(stream).keyword) continue;
        spotter.reset(stream);
        onMention();
      }
    },
  };
}
