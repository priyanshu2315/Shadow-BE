import { setTimeout as delay } from "node:timers/promises";

const MINUTE = 60_000;

// Keeps to a limit of tokens per minute. `take` waits until `tokens` fit into the last minute and
// returns the entry, so its size can be corrected when the real number is known.
export function createTokenBudget(limit, { now = Date.now, wait = delay } = {}) {
  let used = [];
  return {
    async take(tokens) {
      const wanted = Math.min(tokens, limit);
      for (;;) {
        used = used.filter(({ at }) => now() - at < MINUTE);
        let free = limit - used.reduce((sum, entry) => sum + entry.tokens, 0);
        if (free >= wanted) break;
        // The oldest entries leave first. Wait for the one that makes enough room.
        const last = used.find((entry) => (free += entry.tokens) >= wanted);
        await wait(Math.max(50, last.at + MINUTE - now()));
      }
      const entry = { at: now(), tokens: wanted };
      used.push(entry);
      return entry;
    },
  };
}
