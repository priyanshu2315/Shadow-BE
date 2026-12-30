// Splits a text into the word pieces of a SentencePiece unigram model, as its own tools do.

const NORMAL = 1;
const LONGEST_PIECE = 24;

// Reads only the pieces and their scores from the file (a protocol buffer).
export function readPieces(file) {
  let at = 0;
  const varint = () => {
    let value = 0;
    for (let factor = 1; ; factor *= 128) {
      const byte = file[at++];
      value += (byte & 127) * factor;
      if (byte < 128) return value;
    }
  };
  const skip = (wireType) => {
    if (wireType === 0) varint();
    else if (wireType === 1) at += 8;
    else if (wireType === 2) {
      const length = varint();
      at += length;
    }
    else if (wireType === 5) at += 4;
    else throw new Error("Unknown model file");
  };
  const readPiece = (end) => {
    const piece = { text: "", score: 0, type: NORMAL };
    while (at < end) {
      const tag = varint();
      if (tag === 0x0a) {
        const length = varint();
        piece.text = file.toString("utf8", at, at + length);
        at += length;
      } else if (tag === 0x15) {
        piece.score = file.readFloatLE(at);
        at += 4;
      } else if (tag === 0x18) piece.type = varint();
      else skip(tag & 7);
    }
    return piece;
  };
  const scores = new Map();
  while (at < file.length) {
    const tag = varint();
    if (tag !== 0x0a) {
      skip(tag & 7);
      continue;
    }
    const length = varint();
    const { text, score, type } = readPiece(at + length);
    if (type === NORMAL) scores.set(text, score);
  }
  return scores;
}

// The split with the best total score, or null when a letter is unknown.
export function splitIntoPieces(text, scores) {
  const marked = `▁${text.trim().replace(/\s+/g, "▁")}`;
  const best = [{ score: 0, pieces: [] }];
  for (let end = 1; end <= marked.length; end += 1) {
    for (let start = Math.max(0, end - LONGEST_PIECE); start < end; start += 1) {
      const piece = marked.slice(start, end);
      if (!best[start] || !scores.has(piece)) continue;
      const score = best[start].score + scores.get(piece);
      if (!best[end] || score > best[end].score) best[end] = { score, pieces: [...best[start].pieces, piece] };
    }
  }
  return best[marked.length]?.pieces ?? null;
}
