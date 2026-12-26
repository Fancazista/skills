import { staticFile } from "remotion";
import { color } from "./brand";
import type { Polarity, Tone } from "./types";

export const paletteFor = (polarity: Polarity = "ink"): Tone => {
  switch (polarity) {
    case "paper":
      return {
        bg: color.canvas,
        fg: color.ink,
        sub: color.muted,
        ground: "light",
        card: color.white,
        border: color.line,
        accentFg: color.onIsWhite ? color.accent : color.dark,
      };
    case "accent":
      return {
        bg: color.accent,
        fg: color.on,
        sub: color.onIsWhite ? "rgba(255,255,255,0.8)" : "rgba(10,10,11,0.74)",
        ground: "accent",
        card: color.onIsWhite ? "rgba(255,255,255,0.14)" : "rgba(0,0,0,0.08)",
        border: color.onIsWhite ? "rgba(255,255,255,0.28)" : "rgba(0,0,0,0.18)",
        accentFg: color.on,
      };
    case "ink":
      return {
        bg: color.night,
        fg: color.white,
        sub: "rgba(255,255,255,0.68)",
        ground: "dark",
        card: color.panel,
        border: "rgba(255,255,255,0.14)",
        accentFg: color.bright,
      };
    default: {
      const exhaustive: never = polarity;
      throw new Error(`Unsupported polarity: ${String(exhaustive)}`);
    }
  }
};

export const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

export const resolveAsset = (p: string) =>
  staticFile(
    p
      .replace(/\\/g, "/")
      .replace(/^\.?\//, "")
      .replace(/^public\//, ""),
  );

export const isVideoAsset = (p: string) => /\.(mp4|webm|mov|m4v)(\?|$)/i.test(p);
