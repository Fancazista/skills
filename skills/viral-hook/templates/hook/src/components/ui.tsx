import type { CSSProperties, ReactNode } from "react";
import { AbsoluteFill, Img } from "remotion";
import { brand, color, file, stack } from "../lib/brand";

export const [CX, CY] = [960, 540];
const { ratio } = brand.logo;
export const MARK_H = ratio >= 1 ? 160 / Math.min(ratio, 2) : 184;
export const HALF = (MARK_H * ratio) / 2;
export const LEFT = CX - HALF;

export type Ground = "light" | "dark" | "accent";

export const Mark = ({ size = MARK_H, on = "light", style }: { size?: number; on?: Ground; style?: CSSProperties }) => {
  const white = on === "dark" || (on === "accent" && color.onIsWhite);
  const e = Math.max(2, size / 46);
  const edge = [
    [e, 0],
    [-e, 0],
    [0, e],
    [0, -e],
  ]
    .map(([x, y]) => `drop-shadow(${x}px ${y}px 0 #fff)`)
    .join(" ");
  const flat = white ? "brightness(0) invert(1)" : on === "accent" || brand.logo.light ? "brightness(0)" : undefined;
  const filter =
    brand.logo.kind === "flat"
      ? flat
      : brand.logo.kind === "detailed"
        ? on === "light"
          ? brand.logo.light
            ? "brightness(0)"
            : undefined
          : on === "dark" && brand.logo.light
            ? undefined
            : edge
        : undefined;
  return (
    <Img
      src={file("logo.png")}
      style={{
        height: size,
        width: size * ratio,
        maxWidth: "none",
        display: "block",
        borderRadius: brand.logo.kind === "badge" ? size * 0.23 : undefined,
        filter,
        ...style,
      }}
    />
  );
};

export const At = ({
  x = CX,
  y = CY,
  children,
  style,
}: {
  x?: number;
  y?: number;
  children?: ReactNode;
  style?: CSSProperties;
}) => (
  <div style={{ position: "absolute", left: x, top: y, transform: "translate(-50%, -50%)", ...style }}>{children}</div>
);

export const Fill = ({ bg, children }: { bg: string; children?: ReactNode }) => (
  <AbsoluteFill style={{ background: bg, overflow: "hidden" }}>{children}</AbsoluteFill>
);

export const type = (size: number, ink = color.white): CSSProperties => ({
  fontFamily: stack(brand.fonts.display),
  fontWeight: brand.fonts.weight,
  fontSize: size,
  lineHeight: 1,
  letterSpacing: "-0.03em",
  whiteSpace: "nowrap",
  color: ink,
});

export const text = (size: number, ink: string, weight = 500): CSSProperties => ({
  fontFamily: stack(brand.fonts.body),
  fontWeight: weight,
  fontSize: size,
  lineHeight: 1,
  letterSpacing: "-0.015em",
  whiteSpace: "nowrap",
  color: ink,
});

export const middle: CSSProperties = { position: "absolute", transform: "translateY(-50%)" };
