/**
 * Devnet only: stand-in art so the rehearsal can run before Andrew supplies the real cats. Writes 100 plain
 * pixel cats and a logo to club/placeholder/ (gitignored). club/art/ is for the real cats only.
 *
 *   npm run placeholder-art
 *   npm run upload-metadata -- --art-dir club/placeholder --host site --site-dir ../aloof
 */
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { crc32, deflateSync } from "node:zlib";
import { loadConfig } from "../src/config.js";
import { itemNumber } from "../src/club.js";

const CAT = [
  "................",
  "..X..........X..",
  "..XX........XX..",
  "..XXX......XXX..",
  "..XXXXXXXXXXXX..",
  "..XXXXXXXXXXXX..",
  "..XXXXXXXXXXXX..",
  "..XX..XXXX..XX..",
  "..XX..XXXX..XX..",
  "..XXXXXXXXXXXX..",
  "..XXXXX..XXXXX..",
  "..XXXXXXXXXXXX..",
  "...XXXXXXXXXX...",
  "....XXXXXXXX....",
  "................",
  "................",
];

type Rgb = [number, number, number];

function chunk(type: string, data: Buffer): Buffer {
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const out = Buffer.alloc(body.length + 8);
  out.writeUInt32BE(data.length, 0);
  body.copy(out, 4);
  out.writeUInt32BE(crc32(body) >>> 0, out.length - 4);
  return out;
}

function png(background: Rgb, cat: Rgb, scale = 32): Buffer {
  const size = CAT.length * scale;
  const raw = Buffer.alloc((size * 3 + 1) * size);
  for (let y = 0; y < size; y++) {
    const row = y * (size * 3 + 1);
    for (let x = 0; x < size; x++) {
      const [r, g, b] = CAT[Math.floor(y / scale)][Math.floor(x / scale)] === "X" ? cat : background;
      raw.set([r, g, b], row + 1 + x * 3);
    }
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  header.set([8, 2, 0, 0, 0], 8); // 8-bit RGB
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(raw, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

function hsl(h: number, s: number, l: number): Rgb {
  const a = s * Math.min(l, 1 - l);
  const f = (n: number) => {
    const k = (n + h / 30) % 12;
    return Math.round(255 * (l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1))));
  };
  return [f(0), f(8), f(4)];
}

const size = loadConfig("devnet").club.size as number;
mkdirSync("club/placeholder", { recursive: true });
let written = 0;
for (let i = 0; i < size; i++) {
  const file = `club/placeholder/${itemNumber(i, size)}.png`;
  if (existsSync(file)) continue;
  // every cat its own background; nothing here is a trait or a rank
  writeFileSync(file, png(hsl((i * 360) / size, 0.28, 0.2), [245, 245, 242]));
  written++;
}
if (!existsSync("club/placeholder/aloof.png")) {
  writeFileSync("club/placeholder/aloof.png", png([10, 10, 10], [245, 245, 242]));
  written++;
}
console.log(`  wrote ${written} placeholder files (existing files were left alone). The real cats go in club/art/; mainnet never reads club/placeholder/.`);
