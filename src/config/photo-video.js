import { createPhotoPlayer } from "../../public/photo-studio/photo-player.js";

const photoPages = new WeakSet();
export const expectsPhotoVideo = (page) => photoPages.has(page);
export const markPhotoVideo = (page) => photoPages.add(page);

// Runs in the worker browser only. It never opens a physical input device.
function installPhotoVideo({ origin, photos, frameDurationMs }, createPlayer) {
  if (globalThis.location.origin !== origin || globalThis.top !== globalThis || !globalThis.MediaDevices) return;
  const tracks = new Set();
  let pending;
  let player;
  let source;
  let audio;
  let closed = false;
  const video = async () => {
    pending ??= (async () => {
      const canvas = globalThis.document.createElement("canvas");
      player = await createPlayer(canvas, { photos, frameDurationMs });
      source = canvas.captureStream(15);
    })();
    await pending;
    if (closed) throw new DOMException("Page closed", "AbortError");
    const track = source.getVideoTracks()[0].clone();
    tracks.add(track);
    return track;
  };
  globalThis.MediaDevices.prototype.getUserMedia = async (constraints) => {
    if (!constraints?.audio && !constraints?.video) throw new DOMException("No media requested", "NotAllowedError");
    const stream = new globalThis.MediaStream();
    if (constraints.video) stream.addTrack(await video());
    if (constraints.audio) {
      audio ??= new globalThis.AudioContext();
      const track = audio.createMediaStreamDestination().stream.getAudioTracks()[0];
      tracks.add(track);
      stream.addTrack(track);
    }
    return stream;
  };
  globalThis.MediaDevices.prototype.enumerateDevices = async () => [
    { deviceId: "shadow-photo-avatar", groupId: "shadow", kind: "videoinput", label: "Agent photo avatar", toJSON() { return { ...this }; } },
    { deviceId: "shadow-silent", groupId: "shadow", kind: "audioinput", label: "Silent microphone", toJSON() { return { ...this }; } },
  ];
  globalThis.shadowPhotoVideoStatus = () => {
    for (const track of tracks) if (track.readyState === "ended") tracks.delete(track);
    return { ready: !closed && !!player?.isRunning() && [...tracks].some((track) => track.kind === "video" && track.enabled && track.readyState === "live") };
  };
  globalThis.addEventListener("pagehide", () => {
    closed = true;
    player?.stop();
    for (const track of tracks) track.stop();
    source?.getTracks().forEach((track) => track.stop());
    audio?.close().catch(() => {});
  });
}

export const providePhotoVideo = (context, origin, gallery) => context.addInitScript({
  content: `(${installPhotoVideo.toString()})(${JSON.stringify({ origin, photos: gallery.photos, frameDurationMs: gallery.frameDurationMs })}, ${createPhotoPlayer.toString()});`,
});
