// Cuts the sound of a meeting into parts at the pauses between sentences.

const FRAME = 512;
const seconds = (count, sampleRate) => Math.round((count * sampleRate) / FRAME);

// Below this nobody speaks. Noise is also measured against the loudest voice of the last seconds.
const NOISE_PEAK = 0.004;
const NOISE_SHARE = 0.05;

// `onPart` receives { samples, startedAt, endedAt }. The times are in milliseconds.
// `loudness` can be shared by the participants of a call, so the noise of a quiet microphone does
// not count as speech while somebody else speaks.
export function createSplitter(sampleRate, onPart, loudness = { level: 0 }) {
  const pause = seconds(0.7, sampleRate);
  const lead = seconds(0.3, sampleRate);
  const shortest = seconds(0.2, sampleRate);
  const longest = seconds(25, sampleRate);
  const cutWithin = seconds(5, sampleRate);
  const frameMs = (FRAME / sampleRate) * 1000;

  let frames = [];
  let isSpeaking = false;
  let quiet = 0;

  function emit(part) {
    if (part.filter(({ isLoud }) => isLoud).length < shortest) return;
    const samples = new Float32Array(part.length * FRAME);
    part.forEach((frame, i) => samples.set(frame.samples, i * FRAME));
    onPart({ samples, startedAt: part[0].at, endedAt: part.at(-1).at + frameMs });
  }

  function flush() {
    if (isSpeaking) emit(frames);
    frames = [];
    isSpeaking = false;
    quiet = 0;
  }

  // Somebody speaks without a pause: cut where it is quietest.
  function cut() {
    const from = frames.length - cutWithin;
    let quietest = from;
    for (let i = from; i < frames.length; i += 1) if (frames[i].peak < frames[quietest].peak) quietest = i;
    emit(frames.slice(0, quietest));
    frames = frames.slice(quietest);
  }

  function add(samples, at) {
    const peak = samples.reduce((highest, sample) => Math.max(highest, Math.abs(sample)), 0);
    loudness.level = Math.max(peak, loudness.level * 0.999);
    const isLoud = peak > Math.max(NOISE_PEAK, loudness.level * NOISE_SHARE);
    frames.push({ samples, at, peak, isLoud });
    if (isLoud) {
      isSpeaking = true;
      quiet = 0;
    } else if (!isSpeaking) {
      // The start of a word can be very quiet, so a little is kept.
      if (frames.length > lead) frames.shift();
    } else if ((quiet += 1) >= pause) flush();
    if (frames.length >= longest) cut();
  }

  return {
    // `endsAt`: when the last of these samples was heard.
    hear(samples, endsAt) {
      for (let i = 0; i < samples.length; i += FRAME) {
        const frame = samples.slice(i, i + FRAME);
        add(frame, endsAt - ((samples.length - i) / sampleRate) * 1000);
      }
    },
    flush,
  };
}
