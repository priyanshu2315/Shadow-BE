import { chromium } from "playwright";

// Generated solid colours, never personal photos or external image requests.
export async function makePhotos() {
  const browser = await chromium.launch({ channel: "chromium", headless: true });
  try {
    const page = await browser.newPage();
    return await page.evaluate(() => {
      const canvas = globalThis.document.createElement("canvas");
      canvas.width = 640;
      canvas.height = 360;
      const ctx = canvas.getContext("2d");
      return ["#ff0000", "#00ff00", "#0000ff", "#ffff00", "#ff00ff"].map((color) => {
        ctx.fillStyle = color;
        ctx.fillRect(0, 0, 640, 360);
        return canvas.toDataURL("image/jpeg", 0.85);
      });
    });
  } finally { await browser.close(); }
}
