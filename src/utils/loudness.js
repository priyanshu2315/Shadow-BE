// The speech models miss quiet voices, so quiet sound is made louder.

const TARGET_PEAK = 0.5;
const NOISE_PEAK = 0.002;
const MAX_GAIN = 40;

export const loudest = (samples) => samples.reduce((peak, sample) => Math.max(peak, Math.abs(sample)), 0);

export function makeLouder(samples, level = loudest(samples)) {
  const gain = Math.min(MAX_GAIN, Math.max(1, TARGET_PEAK / level));
  return gain === 1 ? samples : samples.map((sample) => sample * gain);
}

// For sound that arrives in blocks: follows a louder voice at once and a quieter one slowly.
export function createLeveler() {
  let level = 0.05;
  return (samples) => {
    const peak = loudest(samples);
    if (peak > NOISE_PEAK) level = Math.max(peak, level * 0.9);
    return makeLouder(samples, level);
  };
}
