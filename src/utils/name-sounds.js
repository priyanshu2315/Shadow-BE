// The speech model knows English. It hears "Priyanshu" as "prian chew" or "preyon show", so every
// name is also listened for in the spellings that an English ear would choose.

const RULES = [
  [/IYA/g, ["IA", "EYA", "EYO"]],
  [/SHU$/, ["SHOO", "SHOE", "SHOW", "CHU", " SHOE", " SHOW", " CHEW"]],
  [/EE/g, ["I"]],
  [/([^AEIOU])U([LRNM])/g, ["$1OO$2"]],
  [/A$/, ["AH"]],
  [/^VI/, ["VEE", "WI"]],
  [/([^AEIOUC])K/g, ["$1C"]],
  [/([IA])K/g, ["$1CK", "$1C"]],
  [/([^AEIOU])AN([^AEIOU]|$)/g, ["$1ON$2"]],
  [/AM$/, ["OM", "UM"]],
];
const MAX_SPELLINGS = 48;

// Accents are removed; the model has only the letters A to Z.
export const plain = (name) =>
  name.normalize("NFD").replace(/\p{M}/gu, "").toUpperCase().replace(/[^A-Z']+/g, " ").trim();

export function soundsLike(name) {
  const spellings = new Set([plain(name)]);
  for (const [pattern, replacements] of RULES) {
    for (const spelling of [...spellings]) {
      for (const replacement of replacements) spellings.add(spelling.replace(pattern, replacement));
    }
  }
  return [...spellings].filter(Boolean).slice(0, MAX_SPELLINGS);
}
