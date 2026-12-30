// Downloads the speech model of the name alerts into models/name-spotter (about 5 MB on disk).
// Usage: npm run mentions:install
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const NAME = "sherpa-onnx-kws-zipformer-gigaspeech-3.3M-2024-01-01";
const URL = `https://github.com/k2-fsa/sherpa-onnx/releases/download/kws-models/${NAME}.tar.bz2`;
const SHA256 = "f170013b4716e41b62b9bfd809687c207cef798ef9bc6534d524e17af9b6561a";
const part = (name) => `${name}-epoch-12-avg-2-chunk-16-left-64.int8.onnx`;
const FILES = {
  [part("encoder")]: "encoder.onnx",
  [part("decoder")]: "decoder.onnx",
  [part("joiner")]: "joiner.onnx",
  "tokens.txt": "tokens.txt",
  "bpe.model": "bpe.model",
};
const target = join(import.meta.dirname, "..", "models", "name-spotter");

const directory = mkdtempSync(join(tmpdir(), "shadow-model-"));
try {
  const response = await fetch(URL);
  if (!response.ok) throw new Error(`The download failed with status ${response.status}.`);
  const archive = Buffer.from(await response.arrayBuffer());
  if (createHash("sha256").update(archive).digest("hex") !== SHA256) throw new Error("The downloaded file is not the expected one.");
  writeFileSync(join(directory, "model.tar.bz2"), archive);
  const names = Object.keys(FILES).map((name) => `${NAME}/${name}`);
  // Windows has its own tar. The one of Git Bash reads "C:" as the name of another computer.
  const tar = process.platform === "win32" ? "C:\\Windows\\System32\\tar.exe" : "tar";
  const { status } = spawnSync(tar, ["-xjf", "model.tar.bz2", ...names], { cwd: directory, stdio: "inherit" });
  if (status !== 0) throw new Error("The file could not be unpacked. On Linux, install bzip2.");
  const ready = `${target}.new`;
  rmSync(ready, { recursive: true, force: true });
  mkdirSync(ready, { recursive: true });
  for (const [from, to] of Object.entries(FILES)) copyFileSync(join(directory, NAME, from), join(ready, to));
  rmSync(target, { recursive: true, force: true });
  renameSync(ready, target);
  console.log("The speech model of the name alerts is installed.");
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
} finally {
  rmSync(directory, { recursive: true, force: true });
}
