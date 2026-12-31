import { existsSync } from "node:fs";
import { join } from "node:path";
import { logger } from "../config/logger.js";
import { createSplitter } from "../utils/speech-splitter.js";
import { makeLouder } from "../utils/loudness.js";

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

async function read(samples) {
  const model = await load();
  const stream = model.createStream();
  stream.acceptWaveform({ sampleRate: SAMPLE_RATE, samples: makeLouder(samples) });
  const { text } = await model.decodeAsync(stream);
  return text.trim();
}

// All calls share one queue, so two calls never use both cores.
let queue = Promise.resolve();

// `save` receives { startedAt, endedAt, text } for every sentence or so, in order.
export function createTranscriber(callId, save) {
  let waitingSeconds = 0;
  let lostSeconds = 0;
  const warn = (error) => logger.warn("A part of the text was not saved", { callId, errorName: error.name, errorCode: error.code });

  const splitter = createSplitter(SAMPLE_RATE, ({ samples, startedAt, endedAt }) => {
    const length = samples.length / SAMPLE_RATE;
    if (waitingSeconds + length > MAX_WAITING_SECONDS) {
      lostSeconds += length;
      return;
    }
    waitingSeconds += length;
    queue = queue
      .then(async () => {
        const text = await read(samples);
        if (text) await save({ startedAt: new Date(startedAt), endedAt: new Date(endedAt), text });
      })
      .catch(warn)
      .finally(() => { waitingSeconds -= length; });
  });
  load().catch((error) => logger.warn("The text of a call cannot be written", { callId, errorName: error.name }));

  return {
    hear: (samples) => splitter.hear(samples, Date.now()),
    // Resolves when everything heard so far is saved.
    async finish() {
      splitter.flush();
      await queue;
      if (lostSeconds > 0) logger.warn("This computer was too slow to write everything", { callId, lostSeconds: Math.round(lostSeconds) });
    },
  };
}
