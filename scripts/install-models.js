// Downloads the speech models into models/. They run on this computer.
//   name-spotter: hears the names of the name alerts, about 5 MB
//   transcriber:  writes the text of a call, English only, about 650 MB (482 MB to download)
//   hindi:        tells Hindi from English and writes Hindi, about 50 MB (38 MB to download)
// Usage: npm run models:install [-- name-spotter|transcriber|hindi]
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, createReadStream, createWriteStream, mkdirSync, mkdtempSync, renameSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { createGunzip } from "node:zlib";

const RELEASES = "https://github.com/k2-fsa/sherpa-onnx/releases/download";
const spotterPart = (name) => `${name}-epoch-12-avg-2-chunk-16-left-64.int8.onnx`;
// A fixed version, so a later change there cannot reach this app unnoticed.
const TINYASR = "https://huggingface.co/TelegramMessenger/TinyASR/resolve/0b8ad96c026b90e3d47e20fa2b3d7b0c87a68239/models";
const MODELS = {
  "name-spotter": {
    release: "kws-models",
    archive: "sherpa-onnx-kws-zipformer-gigaspeech-3.3M-2024-01-01",
    sha256: "f170013b4716e41b62b9bfd809687c207cef798ef9bc6534d524e17af9b6561a",
    files: {
      [spotterPart("encoder")]: "encoder.onnx",
      [spotterPart("decoder")]: "decoder.onnx",
      [spotterPart("joiner")]: "joiner.onnx",
      "tokens.txt": "tokens.txt",
      "bpe.model": "bpe.model",
    },
  },
  transcriber: {
    release: "asr-models",
    archive: "sherpa-onnx-nemo-parakeet-tdt-0.6b-v2-int8",
    sha256: "32138e576b4f074155bb3c51f3a7c242c741948b5fce2c6e670cfbf43ccd4775",
    files: {
      "encoder.int8.onnx": "encoder.onnx",
      // The encoder looks for its weights under this name.
      "encoder.int8.weights": "encoder.int8.weights",
      "decoder.int8.onnx": "decoder.onnx",
      "joiner.int8.onnx": "joiner.onnx",
      "tokens.txt": "tokens.txt",
    },
  },
  hindi: {
    packedFiles: {
      "hindi.tzf": { url: `${TINYASR}/hi-mr-ur.tzf.gz`, sha256: "e3e961db0dfb0fc7508b70015280a1e7aae97d5a458840ca08b7d475e59a94ed" },
      "language.bin": { url: `${TINYASR}/tinylid.bin.gz`, sha256: "40237963d6012b31ac8a62a3efe887f0a1a1a07ed6dd99bf0b3e48b739029876" },
      "vad.onnx": { url: `${TINYASR}/silero_vad.onnx.gz`, sha256: "4f4fd094f7d05a852d037c5c190c91fd2c0b87047f4f788da63ad7322e7fbc13" },
    },
  },
};
const models = join(import.meta.dirname, "..", "models");

async function sha256Of(path) {
  const hash = createHash("sha256");
  await pipeline(createReadStream(path), hash);
  return hash.digest("hex");
}

async function download(url, path, sha256) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`The download failed with status ${response.status}.`);
  await pipeline(Readable.fromWeb(response.body), createWriteStream(path));
  if ((await sha256Of(path)) !== sha256) throw new Error("The downloaded file is not the expected one.");
}

async function unpackArchive({ release, archive, sha256, files }, directory, ready) {
  const packed = join(directory, "model.tar.bz2");
  await download(`${RELEASES}/${release}/${archive}.tar.bz2`, packed, sha256);
  // Windows has its own tar. The one of Git Bash reads "C:" as the name of another computer.
  const tar = process.platform === "win32" ? "C:\\Windows\\System32\\tar.exe" : "tar";
  const wanted = Object.keys(files).map((file) => `${archive}/${file}`);
  const { status } = spawnSync(tar, ["-xjf", packed, "-C", ready, "--strip-components=1", ...wanted], { stdio: "inherit" });
  if (status !== 0) throw new Error("The file could not be unpacked. On Linux, install bzip2.");
  for (const [from, to] of Object.entries(files)) {
    // Some files in the archive are readable only for their owner. The server runs as another user.
    chmodSync(join(ready, from), 0o644);
    renameSync(join(ready, from), join(ready, to));
  }
}

async function unpackFiles({ packedFiles }, directory, ready) {
  for (const [name, { url, sha256 }] of Object.entries(packedFiles)) {
    const packed = join(directory, `${name}.gz`);
    await download(url, packed, sha256);
    await pipeline(createReadStream(packed), createGunzip(), createWriteStream(join(ready, name)));
  }
}

async function install(name, model) {
  mkdirSync(models, { recursive: true });
  // Next to the target, because a file cannot be renamed to another disk.
  const ready = join(models, `${name}.new`);
  const target = join(models, name);
  const directory = mkdtempSync(join(tmpdir(), "shadow-model-"));
  try {
    rmSync(ready, { recursive: true, force: true });
    mkdirSync(ready);
    await (model.packedFiles ? unpackFiles : unpackArchive)(model, directory, ready);
    rmSync(target, { recursive: true, force: true });
    renameSync(ready, target);
    console.log(`Installed: models/${name}`);
  } finally {
    rmSync(directory, { recursive: true, force: true });
    rmSync(ready, { recursive: true, force: true });
  }
}

const wanted = process.argv[2] ? [process.argv[2]] : Object.keys(MODELS);
try {
  for (const name of wanted) {
    if (!Object.hasOwn(MODELS, name)) throw new Error(`Unknown model "${name}". Choose: ${Object.keys(MODELS).join(", ")}`);
    await install(name, MODELS[name]);
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
