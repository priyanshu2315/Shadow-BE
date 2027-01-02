import { existsSync } from "node:fs";
import { join } from "node:path";
import { logger } from "../config/logger.js";
import { createSplitter } from "../utils/speech-splitter.js";
import { makeLouder } from "../utils/loudness.js";
import * as hindi from "./hindi.service.js";

// Writes down what is said in a meeting, on this computer. The sound is never saved and never
// leaves it. The text is private, so it is never logged.

const SAMPLE_RATE = 16_000;
const directory = join(import.meta.dirname, "..", "..", "models", "transcriber");
const file = (name) => join(directory, name);

// The model is optional: npm run models:install
export const isAvailable = () => existsSync(file("encoder.onnx"));

// If this computer is too slow, sentences wait. More than this would fill its memory.
const MAX_WAITING_SECONDS = 300;

let recognizer;

// Needs several seconds and about 1 GB of memory, so it happens once, at the first call.
function load() {
  recognizer ??= (async () => {
    const { default: engine } = await import("sherpa-onnx-node");
    return engine.OfflineRecognizer.createAsync({
      featConfig: { sampleRate: SAMPLE_RATE, featureDim: 80 },
      modelConfig: {
        transducer: { encoder: file("encoder.onnx"), decoder: file("decoder.onnx"), joiner: file("joiner.onnx") },
        tokens: file("tokens.txt"),
        modelType: "nemo_transducer",
        // One core stays free for the browser and the name alerts.
        numThreads: 1,
        provider: "cpu",
        debug: 0,
      },
    });
  })();
  recognizer.catch(() => { recognizer = undefined; });
  return recognizer;
}

async function readEnglish(samples) {
  const model = await load();
  const stream = model.createStream();
  stream.acceptWaveform({ sampleRate: SAMPLE_RATE, samples });
  const { text } = await model.decodeAsync(stream);
  return text.trim();
}

// `speaker.language` is what this person spoke last. It decides when a sentence is too short to tell.
async function read(samples, speaker, warn) {
  const sound = makeLouder(samples);
  if (!hindi.isAvailable()) return readEnglish(sound);
  try {
    const engine = await hindi.load();
    speaker.language = hindi.chooseLanguage(await engine.detect(sound), samples.length / SAMPLE_RATE, speaker.language);
    // Each model sometimes writes nothing for a short sentence that the other one understands.
    if (speaker.language === "hi") return (await engine.write(sound)) || (await readEnglish(sound));
    return (await readEnglish(sound)) || (await engine.write(sound));
  } catch (error) {
    // Text in the wrong language is better than none.
    warn(error);
  }
  return readEnglish(sound);
}

// All calls share one queue, so two calls never use both cores.
let queue = Promise.resolve();

// The page sends about one second of silence after a sentence. Without sound for longer, a
// participant was cut off, for example because they left.
const CUT_OFF_MS = 3000;

// `save` receives { startedAt, endedAt, speaker, text } for every sentence or so. Every participant
// is written separately, so sentences said at the same time may arrive in another order.
export function createTranscriber(callId, save) {
  const speakers = new Map();
  const loudness = { level: 0 };
  let waitingSeconds = 0;
  let lostSeconds = 0;
  const warn = (error) => logger.warn("A part of the text was not saved", { callId, errorName: error.name, errorCode: error.code });

  const warnHindi = (error) => logger.warn("Hindi could not be written", { callId, errorName: error.name, errorCode: error.code });

  const write = (speaker, { samples, startedAt, endedAt }) => {
    const length = samples.length / SAMPLE_RATE;
    if (waitingSeconds + length > MAX_WAITING_SECONDS) {
      lostSeconds += length;
      return;
    }
    waitingSeconds += length;
    queue = queue
      .then(async () => {
        const text = await read(samples, speaker, warnHindi);
        if (text) await save({ startedAt: new Date(startedAt), endedAt: new Date(endedAt), speaker: speaker.name, text });
      })
      .catch(warn)
      .finally(() => { waitingSeconds -= length; });
  };
  const addSpeaker = (id) => {
    const speaker = { name: null, heardAt: 0, language: "hi" };
    speaker.splitter = createSplitter(SAMPLE_RATE, (part) => write(speaker, part), loudness);
    speakers.set(id, speaker);
    return speaker;
  };
  load().catch((error) => logger.warn("The text of a call cannot be written", { callId, errorName: error.name }));
  if (hindi.isAvailable()) hindi.load().catch(warnHindi);

  return {
    // `id`: one sound track. `name` can be null, also only at the beginning.
    hear(samples, { id, name }) {
      const now = Date.now();
      const speaker = speakers.get(id) ?? addSpeaker(id);
      speaker.name = name ?? speaker.name;
      speaker.heardAt = now;
      speaker.splitter.hear(samples, now);
      for (const other of speakers.values()) if (now - other.heardAt > CUT_OFF_MS) other.splitter.flush();
    },
    // Resolves when everything heard so far is saved.
    async finish() {
      for (const { splitter } of speakers.values()) splitter.flush();
      await queue;
      if (lostSeconds > 0) logger.warn("This computer was too slow to write everything", { callId, lostSeconds: Math.round(lostSeconds) });
    },
  };
}
