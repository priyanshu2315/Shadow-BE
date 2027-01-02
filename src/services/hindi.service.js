import { existsSync } from "node:fs";
import { join } from "node:path";

// Tells Hindi from English and writes Hindi, also when it is mixed with English words. Runs on this
// computer with the models of TinyASR (Telegram). They are never downloaded while the app runs.

const directory = join(import.meta.dirname, "..", "..", "models", "hindi");
const file = (name) => join(directory, name);
const FILES = { model: file("hindi.tzf"), detector: file("language.bin"), vad: file("vad.onnx") };

// The model is optional: npm run models:install -- hindi
export const isAvailable = () => Object.values(FILES).every((path) => existsSync(path));

// How sure the detector must be of English, by the length of the sentence in seconds.
const sureEnough = (seconds) => (seconds < 2 ? 0.85 : seconds < 5 ? 0.75 : 0.6);

// `found`: { language, probability } or null without speech. `previous`: what this person spoke before.
// Measured with 64 recordings: the detector is unsure of Hindi mixed with English. The Hindi model
// also writes English, but the English model writes nonsense for Hindi. So Hindi needs no certainty.
export function chooseLanguage(found, seconds, previous) {
  if (!found) return previous;
  if (found.language === "hi") return "hi";
  return found.probability >= sureEnough(seconds) ? "en" : previous;
}

let loading;

// Needs about 120 MB of memory, so it happens once, at the first call.
export function load() {
  loading ??= (async () => {
    const { detectLanguage, loadModel } = await import("tinyasr-node");
    // One core stays free for the browser and the name alerts.
    const threads = 1;
    const model = await loadModel({ model: FILES.model, vad: FILES.vad }, { threads });
    return {
      detect: (samples) =>
        detectLanguage(samples, { candidates: ["en", "hi"], files: { detector: FILES.detector, vad: FILES.vad }, threads }),
      write: async (samples) => (await model.transcribe(samples, { language: "hi" })).text.trim(),
    };
  })();
  loading.catch(() => { loading = undefined; });
  return loading;
}
