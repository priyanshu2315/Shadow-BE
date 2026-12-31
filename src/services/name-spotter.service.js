import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createLeveler } from "../utils/loudness.js";
import { plain, soundsLike } from "../utils/name-sounds.js";
import { readPieces, splitIntoPieces } from "../utils/word-pieces.js";

// Listens for names in the sound of a meeting, on this computer. It compares the sound only with
// the given names. The sound is never saved, logged or sent anywhere.

export const SAMPLE_RATE = 16_000;

const directory = join(import.meta.dirname, "..", "..", "models", "name-spotter");
const file = (name) => join(directory, name);

// The model is optional: npm run models:install
export const isAvailable = () => existsSync(file("encoder.onnx"));

// Measured together with synthetic speech. A higher score or more paths hear more names, but also
// more similar words. With few paths the many spellings of one name push each other out.
const KEYWORD_SCORE = 1.5;
const KEYWORD_THRESHOLD = 0.1;
const ACTIVE_PATHS = 32;

let engine;
let pieces;

// All spellings to listen for, each with the name it belongs to: { name, heardAs, keyword }.
// Names can share a spelling. It belongs to the name that is written this way, otherwise to the first.
export function toKeywords(names) {
  pieces ??= readPieces(readFileSync(file("bpe.model")));
  const owners = new Map();
  const add = (spelling, name) => spelling && !owners.has(spelling) && owners.set(spelling, name);
  for (const name of names) add(plain(name), name);
  for (const name of names) for (const spelling of soundsLike(name)) add(spelling, name);
  return [...owners]
    .map(([heardAs, name]) => ({ name, heardAs, keyword: splitIntoPieces(heardAs, pieces)?.join(" ") }))
    .filter(({ keyword }) => keyword);
}

// Returns null when there is nothing to listen for. `hear` takes samples from -1 to 1.
// `onMention` receives { name, heardAs }: the name of the user and the spelling that matched.
export async function createSpotter(names, onMention) {
  const keywords = toKeywords(names);
  if (!keywords.length) return null;
  engine ??= (await import("sherpa-onnx-node")).default;

  // The engine reads the names only from a file, and only once.
  const temporary = mkdtempSync(join(tmpdir(), "shadow-names-"));
  let spotter;
  try {
    const keywordsFile = join(temporary, "keywords.txt");
    // The engine answers with the text behind @, here the position in the list.
    writeFileSync(keywordsFile, keywords.map(({ keyword }, i) => `${keyword} @${i}\n`).join(""), { mode: 0o600 });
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
  const level = createLeveler();

  return {
    hear(samples) {
      stream.acceptWaveform({ sampleRate: SAMPLE_RATE, samples: level(samples) });
      while (spotter.isReady(stream)) {
        spotter.decode(stream);
        const { keyword } = spotter.getResult(stream);
        if (!keyword) continue;
        spotter.reset(stream);
        const { name, heardAs } = keywords[Number(keyword)];
        onMention({ name, heardAs });
      }
    },
  };
}
