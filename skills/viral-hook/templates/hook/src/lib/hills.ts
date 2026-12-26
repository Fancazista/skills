import { random } from "remotion";
import { black, color, mix } from "./brand";

const [W, H] = [960, 540];
const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];

const sky = () => [color.darkest, color.deep, color.dark, color.accent, color.bright, color.soft, color.pale];
const slopes = () => [
  [mix(color.accent, black, 0.2), color.bright],
  [color.dark, mix(color.accent, black, 0.12)],
  [color.deep, mix(color.accent, black, 0.3)],
  [color.darkest, color.deep, color.dark],
];

const ridge = [
  (x: number) => 292 + 34 * Math.sin(x / 88) + 22 * Math.sin(x / 41 + 2) + 5 * Math.sin(x / 9),
  (x: number) => 344 + 42 * Math.sin(x / 130 + 1.4) + 12 * Math.sin(x / 37) + 4 * Math.sin(x / 8),
  (x: number) => 402 + 36 * Math.sin(x / 160 + 3.4) + 9 * Math.sin(x / 48),
  (x: number) => 462 + 24 * Math.sin(x / 190 + 0.6) - 16 * random(`tree${Math.floor(x / 3)}`),
];

function pick(ramp: string[], value: number, x: number, y: number): string {
  const t = Math.min(0.999, Math.max(0, value)) * (ramp.length - 1);
  const threshold = (BAYER[(y % 4) * 4 + (x % 4)] + 0.5) / 16;
  return ramp[Math.floor(t) + (t % 1 > threshold ? 1 : 0)];
}

const urls = new Map<string, string>();

export function hills(): string {
  const made = urls.get(color.accent);
  if (made) return made;

  const [SKY, HILLS] = [sky(), slopes()];
  const canvas = Object.assign(document.createElement("canvas"), { width: W, height: H });
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Could not acquire 2D canvas context for hills backdrop");

  const px = (x: number, y: number, fill: string) => {
    ctx.fillStyle = fill;
    ctx.fillRect(x, y, 1, 1);
  };

  const sun = { x: 680, y: 210, r: 46 };
  for (let x = 0; x < W; x++) {
    for (let y = 0; y < H; y++) {
      const hill = ridge.reduce((top, fn, idx) => (y >= fn(x) ? idx : top), -1);
      const far = Math.hypot(x - sun.x, y - sun.y);
      if (hill >= 0) {
        const shade = 1 - (y - ridge[hill](x)) / (hill === 3 ? 110 : 80);
        px(x, y, pick(HILLS[hill], shade, x, y));
      } else if (far < sun.r) {
        px(x, y, "#ffffff");
      } else {
        px(x, y, pick(SKY, y / 500 + 0.3 * Math.max(0, 1 - far / 160), x, y));
      }
    }
  }

  for (let i = 0; i < 110; i++) {
    px(Math.round(random(`sx${i}`) * W), Math.round(random(`sy${i}`) * 180), color.pale);
  }

  const url = canvas.toDataURL();
  urls.set(color.accent, url);
  return url;
}
