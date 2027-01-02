import { createPhotoPlayer } from "./photo-player.js";

const $ = (id) => document.getElementById(id);
let token;
let camera;
let cameraVersion = 0;
let photos = [];
let player;
let previewVersion = 0;
let callId;
let requestId = crypto.randomUUID();
const message = (text, error = false) => { $("message").textContent = text; $("message").classList.toggle("error", error); };
async function api(path, method = "GET", body) {
  const response = await fetch(`/api${path}`, {
    method, headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(body ? { "Content-Type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (response.status === 204) return null;
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || "The request failed. Please try again.");
  return result.data;
}
function on(id, event, action) {
  $(id).addEventListener(event, async (e) => {
    e.preventDefault();
    const button = e.submitter || (e.currentTarget.tagName === "BUTTON" ? e.currentTarget : null);
    if (button) button.disabled = true;
    try { await action(e); } catch (error) { message(error.message, true); }
    finally { if (button) button.disabled = false; }
  });
}
function stopCamera() {
  cameraVersion++;
  camera?.getTracks().forEach((track) => track.stop());
  camera = null;
  $("camera").srcObject = null;
  $("camera").hidden = true;
  $("capture").disabled = true;
  $("stop-camera").disabled = true;
}
function stopPreview() { previewVersion++; player?.stop(); player = null; }
function clearPreview() {
  stopPreview();
  const canvas = $("preview");
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#102c37";
  ctx.fillRect(0, 0, 640, 360);
  ctx.fillStyle = "#ffffff";
  ctx.font = "22px sans-serif";
  ctx.textAlign = "center";
  ctx.fillText("Your photo avatar preview", 320, 185);
}
async function preview() {
  if (!photos.length) throw new Error("Add photos to preview your sequence.");
  stopPreview();
  const version = previewVersion;
  const next = await createPhotoPlayer($("preview"), { photos: [...photos], frameDurationMs: Number($("speed").value) });
  if (version !== previewVersion) next.stop();
  else player = next;
}
function actionButton(label, action) {
  const button = document.createElement("button");
  button.type = "button";
  button.textContent = label;
  button.onclick = async () => {
    button.disabled = true;
    try { await action(); } catch (error) { message(error.message, true); }
    finally { button.disabled = false; }
  };
  return button;
}
function renderFrames() {
  clearPreview();
  $("photo-count").textContent = `${photos.length} of 7 photos · save at least 5`;
  $("frames").replaceChildren();
  photos.forEach((source, index) => {
    const card = document.createElement("div");
    card.className = "frame";
    const image = document.createElement("img");
    image.src = source;
    image.alt = `Photo ${index + 1}`;
    const controls = document.createElement("div");
    controls.className = "actions";
    const swap = (other) => { [photos[index], photos[other]] = [photos[other], photos[index]]; renderFrames(); };
    const left = actionButton("←", () => swap(index - 1));
    left.disabled = index === 0;
    left.setAttribute("aria-label", `Move photo ${index + 1} earlier`);
    const right = actionButton("→", () => swap(index + 1));
    right.disabled = index === photos.length - 1;
    right.setAttribute("aria-label", `Move photo ${index + 1} later`);
    controls.append(left, right, actionButton("Remove", () => { photos.splice(index, 1); renderFrames(); }));
    card.append(image, controls);
    $("frames").append(card);
  });
}
function captureImage(source, width, height) {
  const canvas = document.createElement("canvas");
  canvas.width = 640;
  canvas.height = 360;
  const scale = Math.max(640 / width, 360 / height);
  canvas.getContext("2d").drawImage(source, (640 - width * scale) / 2, (360 - height * scale) / 2, width * scale, height * scale);
  return canvas.toDataURL("image/jpeg", 0.85);
}
async function refreshGalleries(selected = $("schedule-gallery").value) {
  const galleries = await api("/photo-galleries");
  $("galleries").replaceChildren();
  $("schedule-gallery").replaceChildren(new Option("Camera off", ""));
  if (!galleries.length) $("galleries").textContent = "Your saved galleries will appear here.";
  for (const gallery of galleries) {
    $("schedule-gallery").add(new Option(gallery.name, gallery.id));
    const article = document.createElement("article");
    const name = document.createElement("strong");
    name.textContent = gallery.name;
    const detail = document.createElement("span");
    detail.className = "small";
    detail.textContent = `${gallery.frameCount} photos · ${gallery.frameDurationMs} ms per photo`;
    const actions = document.createElement("div");
    actions.className = "actions";
    actions.append(actionButton("Load & preview", async () => {
      const saved = await api(`/photo-galleries/${gallery.id}`);
      photos = saved.photos;
      $("gallery-name").value = saved.name;
      $("speed").value = saved.frameDurationMs;
      $("speed-value").textContent = `${saved.frameDurationMs} ms`;
      renderFrames();
      await preview();
    }), actionButton("Use for meeting", () => { $("schedule-gallery").value = gallery.id; message(`${gallery.name} selected for the next schedule.`); }), actionButton("Delete", async () => {
      await api(`/photo-galleries/${gallery.id}`, "DELETE");
      await refreshGalleries();
      message("Gallery deleted.");
    }));
    article.append(name, detail, actions);
    $("galleries").append(article);
  }
  $("schedule-gallery").value = galleries.some((gallery) => gallery.id === selected) ? selected : "";
}
async function refreshConnection() {
  const connection = await api("/bridge/connection");
  $("connection-status").textContent = `Bridge: ${connection.status.replaceAll("_", " ")}${connection.maskedIdentifier ? ` · ${connection.maskedIdentifier}` : ""}`;
}
on("login-form", "submit", async () => {
  const session = await api("/auth/login", "POST", { email: $("email").value, password: $("password").value });
  token = session.token;
  $("password").value = "";
  $("signin").hidden = true;
  $("studio").hidden = false;
  $("logout").hidden = false;
  $("account").textContent = `Signed in as ${session.user.name}`;
  $("timezone").value = session.user.timezone;
  const config = await api("/bridge/config");
  $("mode").textContent = config.isSimulation ? "SIMULATION · NO MEETING VIDEO SENT" : "LIVE BRIDGE";
  $("meeting-url").placeholder = config.meetingLinkExamples[0];
  if (config.isSimulation) $("agent-token").value = config.testAgentToken;
  await Promise.all([refreshGalleries(), refreshConnection()]);
  message("Ready. Capture 5–7 photos or upload a sequence.");
});
on("logout", "click", async () => {
  await api("/auth/logout", "POST");
  stopCamera();
  photos = [];
  renderFrames();
  token = null;
  callId = null;
  $("gallery-form").reset();
  $("schedule-form").reset();
  $("agent-token").value = "";
  $("galleries").replaceChildren();
  $("schedule-gallery").replaceChildren(new Option("Camera off", ""));
  $("schedule-result").hidden = true;
  $("studio").hidden = true;
  $("signin").hidden = false;
  $("logout").hidden = true;
  message("Signed out.");
});
on("start-camera", "click", async () => {
  stopCamera();
  const version = cameraVersion;
  if (!navigator.mediaDevices) throw new Error("Camera capture needs HTTPS or localhost.");
  const stream = await navigator.mediaDevices.getUserMedia({ video: { width: 640, height: 360, facingMode: "user" }, audio: false });
  if (version !== cameraVersion) { stream.getTracks().forEach((track) => track.stop()); return; }
  camera = stream;
  $("camera").srcObject = camera;
  $("camera").hidden = false;
  await $("camera").play();
  $("capture").disabled = false;
  $("stop-camera").disabled = false;
});
on("stop-camera", "click", stopCamera);
on("capture", "click", () => {
  if (photos.length >= 7) throw new Error("You have 7 photos. Remove one to take another.");
  const video = $("camera");
  if (!camera || !video.videoWidth) throw new Error("Wait for the camera preview.");
  photos.push(captureImage(video, video.videoWidth, video.videoHeight));
  renderFrames();
});
on("upload", "change", async () => {
  const files = [...$("upload").files];
  $("upload").value = "";
  if (photos.length + files.length > 7) throw new Error("Choose up to 7 photos in total.");
  const added = [];
  for (const file of files) {
    if (!["image/jpeg", "image/png", "image/webp"].includes(file.type) || file.size > 10_000_000) throw new Error("Choose JPEG, PNG or WebP files under 10 MB each.");
    const bitmap = await createImageBitmap(file);
    try { added.push(captureImage(bitmap, bitmap.width, bitmap.height)); }
    finally { bitmap.close(); }
  }
  if (photos.length + added.length > 7) throw new Error("The sequence already has enough photos. Try again.");
  photos.push(...added);
  renderFrames();
});
on("clear", "click", () => { photos = []; renderFrames(); $("gallery-name").value = ""; });
on("play", "click", preview);
on("stop-preview", "click", stopPreview);
on("speed", "input", () => { $("speed-value").textContent = `${$("speed").value} ms`; stopPreview(); });
on("gallery-form", "submit", async () => {
  if (photos.length < 5) throw new Error("Add at least 5 photos before saving.");
  const saved = await api("/photo-galleries", "POST", { name: $("gallery-name").value, photos, frameDurationMs: Number($("speed").value) });
  await refreshGalleries(saved.id);
  message(`${saved.name} saved and selected for your meeting.`);
});
on("connect-form", "submit", async () => {
  await api("/bridge/connection", "PUT", { agentToken: $("agent-token").value.trim() });
  $("agent-token").value = "";
  await refreshConnection();
  message("Bridge connected.");
});
on("repeat", "change", () => { $("recurrence").hidden = $("repeat").value !== "RECURRING"; });
async function refreshCall() {
  if (!callId) return;
  const call = await api(`/calls/${callId}`);
  $("call-status").textContent = `Call: ${call.status.replaceAll("_", " ")}${call.reasonLabel ? ` · ${call.reasonLabel}` : ""}`;
  $("leave-call").hidden = !call.allowedActions?.includes("LEAVE");
}
on("schedule-form", "submit", async () => {
  const type = $("repeat").value;
  const schedule = await api("/schedules", "POST", {
    requestId, meetingName: $("meeting-name").value, meetingUrl: $("meeting-url").value,
    type, startDate: $("start-date").value, startTime: $("start-time").value, endTime: $("end-time").value,
    timezone: $("timezone").value, photoGalleryId: $("schedule-gallery").value || null,
    ...(type === "RECURRING" ? { weekdays: [...$("recurrence").querySelectorAll("input[type=checkbox]:checked")].map((input) => Number(input.value)), untilDate: $("until-date").value || null } : {}),
  });
  requestId = crypto.randomUUID();
  callId = schedule.nextCall?.id;
  $("schedule-result").hidden = false;
  $("schedule-details").textContent = `${schedule.meetingName} · ${schedule.description}`;
  message("Schedule saved. The worker will join at the scheduled time.");
  await refreshCall();
});
on("refresh-call", "click", refreshCall);
on("leave-call", "click", async () => { await api(`/calls/${callId}/leave`, "POST"); await refreshCall(); });
globalThis.addEventListener("pagehide", () => { stopCamera(); stopPreview(); });
clearPreview();
