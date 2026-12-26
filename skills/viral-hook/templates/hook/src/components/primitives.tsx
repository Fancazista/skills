import { icons as lucide } from "lucide-react";
import type { CSSProperties, ReactNode } from "react";
import { Img } from "remotion";
import { brand, color, file, fit } from "../lib/brand";
import { hills } from "../lib/hills";
import { CX, CY, Fill, HALF, Mark, middle, text, type } from "./ui";

export type SceneProps = { f: number; g: number; len: number };
export type HookSceneProps = SceneProps & { ascii: string[] };

const { ratio } = brand.logo;
const TILE_LOGO = 242;
export const TILE = { w: 600, h: 390, gap: 22 };

export const dawn = () =>
  `linear-gradient(${color.darkest}, ${color.dark} 30%, ${color.accent} 54%, ${color.bright} 70%, ${color.soft} 86%, ${color.pale})`;

export const Lockup = ({ bg, children, ink = color.white }: { bg: string; children: string; ink?: string }) => (
  <Fill bg={bg}>
    <div style={{ ...type(fit(children, 96, 1900 - CX - HALF - 60), ink), ...middle, left: CX + HALF + 30, top: CY }}>
      {children}
    </div>
  </Fill>
);

export const Tile = ({
  icon,
  size,
  bg = color.accent,
  ink = color.on,
  style,
}: {
  icon: string;
  size: number;
  bg?: string;
  ink?: string;
  style?: CSSProperties;
}) => {
  if (icon.includes("."))
    return (
      <Img
        src={file(icon)}
        style={{
          width: size,
          height: size,
          objectFit: "contain",
          display: "block",
          filter: "drop-shadow(0 8px 14px #0003)",
          ...style,
          background: undefined,
          boxShadow: undefined,
        }}
      />
    );
  const Icon = lucide[icon as keyof typeof lucide];
  if (!Icon) throw new Error(`brand.json: no lucide icon is called "${icon}" (see lucide.dev/icons)`);
  return (
    <div
      style={{
        width: size,
        height: size,
        borderRadius: size * 0.23,
        background: bg,
        display: "grid",
        placeItems: "center",
        boxShadow: `inset 0 ${size / 90}px 0 #ffffff40`,
        ...style,
      }}
    >
      <Icon size={size * 0.56} color={ink} strokeWidth={2.1} />
    </div>
  );
};

export const LogoTile = () =>
  brand.logo.kind === "badge" && ratio <= 1.2 ? (
    <Mark size={TILE_LOGO} />
  ) : (
    <div
      style={{
        width: TILE_LOGO,
        height: TILE_LOGO,
        borderRadius: 56,
        background: brand.logo.kind === "badge" ? color.night : `linear-gradient(#fff, ${color.pale})`,
        display: "grid",
        placeItems: "center",
        boxShadow: "0 0 0 2px #0000000f, 0 14px 34px #0003",
      }}
    >
      <Mark size={Math.min(TILE_LOGO * 0.78, (TILE_LOGO * 0.78) / ratio)} />
    </div>
  );

export const Chip = ({ children, on }: { children: string; on?: boolean }) => (
  <div
    style={{
      ...text(42, on ? color.on : color.ink, 600),
      height: 112,
      padding: "0 40px",
      borderRadius: 28,
      background: on ? color.accent : "#eaeaec",
      lineHeight: "112px",
    }}
  >
    {children}
  </div>
);

export const Hills = ({ zoom = 1, blur = 0 }: { zoom?: number; blur?: number }) => (
  <Img
    src={hills()}
    style={{
      position: "absolute",
      inset: 0,
      width: "100%",
      height: "100%",
      imageRendering: blur ? undefined : "pixelated",
      transform: `scale(${zoom})`,
      filter: blur ? `blur(${blur}px)` : undefined,
    }}
  />
);

export const Split = ({
  size,
  room,
  ink,
  second = ink,
  style,
}: {
  size: number;
  room: number;
  ink: string;
  second?: string;
  style?: CSSProperties;
}) => {
  const words = brand.headline.split(" ");
  const cut =
    words
      .map((_, i) => i + 1)
      .slice(0, -1)
      .toSorted(
        (a, b) =>
          Math.abs(words.slice(0, a).join(" ").length * 2 - brand.headline.length) -
          Math.abs(words.slice(0, b).join(" ").length * 2 - brand.headline.length),
      )[0] ?? words.length;
  const lines = [words.slice(0, cut).join(" "), words.slice(cut).join(" ")];
  return (
    <div style={{ ...type(Math.min(...lines.filter(Boolean).map((l) => fit(l, size, room))), ink), ...style }}>
      {lines[0]}
      <br />
      <span style={{ color: second }}>{lines[1]}</span>
    </div>
  );
};

export const Frame = ({ bg, children }: { bg: string; children: ReactNode }) => (
  <div
    style={{
      width: TILE.w,
      height: TILE.h,
      borderRadius: 20,
      overflow: "hidden",
      position: "relative",
      flexShrink: 0,
      background: bg,
    }}
  >
    {children}
  </div>
);

export const ripple = (ink: string, w: number) => (
  <svg width={w} height="34" fill="none" stroke={ink} strokeWidth="3">
    {[6, 17, 28].map((y) => (
      <path key={y} d={`M0 ${y}${`q${w / 48} -9 ${w / 24} 0t${w / 24} 0`.repeat(12)}`} />
    ))}
  </svg>
);
