// Run from the repo root with Playwright and Chromium installed locally:
// node ops/generate-pwa-icons.cjs
const { readFileSync, writeFileSync } = require("node:fs");
const { join } = require("node:path");
const { chromium } = require("playwright");

const assets = join(__dirname, "../backend/src/public");
const svg = readFileSync(join(assets, "favicon.svg"), "utf8");
const manifest = JSON.parse(readFileSync(join(assets, "site.webmanifest"), "utf8"));

// ICO directory followed by one PNG per size.
function makeIco(images) {
  const header = Buffer.alloc(6 + 16 * images.length);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(images.length, 4);
  let offset = header.length;
  images.forEach((png, i) => {
    const entry = 6 + i * 16;
    header[entry] = png.readUInt32BE(16);
    header[entry + 1] = png.readUInt32BE(20);
    header.writeUInt16LE(1, entry + 4);
    header.writeUInt16LE(32, entry + 6);
    header.writeUInt32LE(png.length, entry + 8);
    header.writeUInt32LE(offset, entry + 12);
    offset += png.length;
  });
  return Buffer.concat([header, ...images]);
}

async function generate() {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    async function render(size, scale = 1) {
      const data = await page.evaluate(async ({ svg, size, scale, background }) => {
        const image = new Image();
        image.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg);
        await image.decode();
        const canvas = document.createElement("canvas");
        canvas.width = canvas.height = size;
        const ctx = canvas.getContext("2d");
        ctx.fillStyle = background;
        ctx.fillRect(0, 0, size, size);
        // Align the background edges to whole pixels to avoid a faint seam.
        const inset = Math.round(size * (1 - scale) / 2);
        const side = size - 2 * inset;
        ctx.drawImage(image, inset, inset, side, side);
        return canvas.toDataURL().split(",")[1];
      }, { svg, size, scale, background: manifest.background_color });
      return Buffer.from(data, "base64");
    }

    for (const icon of manifest.icons) {
      const filename = icon.src.slice(1).split("?")[0];
      const scale = icon.purpose === "maskable" ? 0.8 : 0.9;
      writeFileSync(join(assets, filename), await render(parseInt(icon.sizes, 10), scale));
    }
    writeFileSync(join(assets, "apple-touch-icon.png"), await render(180, 0.9));
    const ico = [];
    for (const size of [16, 32, 48, 64]) {
      const png = await render(size);
      if (size >= 32) writeFileSync(join(assets, `favicon-${size}x${size}.png`), png);
      if (size <= 48) ico.push(png);
    }
    writeFileSync(join(assets, "favicon.ico"), makeIco(ico));
  } finally {
    await browser.close();
  }
}

generate().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
