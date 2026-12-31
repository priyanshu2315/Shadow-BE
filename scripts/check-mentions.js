// Tells whether the name alerts would hear a name in a recording. Nothing is saved or sent.
// Usage: npm run mentions:check -- recording.wav "Priyanshu"
import sherpa from "sherpa-onnx-node";
import { createSpotter, isAvailable, SAMPLE_RATE } from "../src/services/name-spotter.service.js";

const [path, ...names] = process.argv.slice(2);
if (!path || !names.length) {
  console.error('Usage: npm run mentions:check -- recording.wav "Priyanshu" ["Another spelling"]');
  process.exitCode = 1;
} else if (!isAvailable()) {
  console.error("The speech model is missing. Run: npm run models:install");
  process.exitCode = 1;
} else {
  const wave = sherpa.readWave(path, false);
  if (wave.sampleRate !== SAMPLE_RATE) {
    console.error(`Save the recording as WAV, mono, 16 bit, ${SAMPLE_RATE} Hz. This one has ${wave.sampleRate} Hz.`);
    process.exitCode = 1;
  } else {
    let count = 0;
    const spotter = await createSpotter(names, ({ name, heardAs }) => {
      count += 1;
      console.log(`Matched "${name}", heard as "${heardAs.toLowerCase()}".`);
    });
    spotter?.hear(wave.samples);
    // The engine decides a moment after the word.
    spotter?.hear(new Float32Array(SAMPLE_RATE));
    console.log(count ? `Heard ${count} time(s).` : "Not heard. Try another spelling, written the way the name sounds in English.");
  }
}
