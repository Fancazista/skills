import { interpolate, spring, useCurrentFrame, useVideoConfig } from "remotion";
import { color, fit, mono } from "../lib/brand";
import type { Tone } from "../lib/types";
import { At, text, type } from "./ui";

export const StageCard = ({
  badge,
  title,
  detail,
  tone,
  len,
  pulse,
}: {
  badge: string;
  title: string;
  detail: string;
  tone: Tone;
  len: number;
  pulse?: boolean;
}) => {
  const f = useCurrentFrame();
  const { width, height, fps } = useVideoConfig();
  const portrait = height > width;
  const pop = spring({ frame: f, fps, config: { damping: 18, stiffness: 210, mass: 0.7 } });
  const sweep = interpolate(f, [0, Math.max(1, len)], [-100, 125], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });
  const w = Math.min(width * (portrait ? 0.86 : 0.74), 1220);

  return (
    <At
      x={width / 2}
      y={height / 2}
      style={{
        width: w,
        padding: portrait ? "56px 48px" : "64px 72px",
        borderRadius: 36,
        background: tone.card,
        border: `1.5px solid ${tone.border}`,
        boxShadow: "0 36px 96px rgba(0,0,0,0.28)",
        overflow: "hidden",
        transform: `translate(-50%, -50%) scale(${0.92 + 0.08 * pop})`,
      }}
    >
      {pulse && (
        <div
          style={{
            position: "absolute",
            inset: 0,
            background: `linear-gradient(110deg, transparent ${sweep - 25}%, rgba(255,255,255,0.16) ${sweep}%, transparent ${sweep + 25}%)`,
          }}
        />
      )}
      <div
        style={{
          fontFamily: mono,
          fontSize: 18,
          letterSpacing: "0.08em",
          color: tone.sub,
          marginBottom: 24,
        }}
      >
        {badge.toUpperCase()}
      </div>
      <div
        style={{
          ...type(fit(title, portrait ? 68 : 82, w - 120), tone.fg),
          whiteSpace: "normal",
          lineHeight: 1.06,
          marginBottom: 24,
        }}
      >
        {title}
      </div>
      <div style={{ ...text(portrait ? 28 : 30, tone.sub), whiteSpace: "normal", lineHeight: 1.38 }}>{detail}</div>
      <div style={{ marginTop: 40, display: "flex", gap: 14 }}>
        {[0.48, 0.28, 0.16].map((frac, i) => (
          <div
            key={i}
            style={{
              height: 10,
              flex: frac,
              borderRadius: 99,
              background: i === 0 ? color.accent : tone.border,
              transformOrigin: "left center",
              transform: `scaleX(${Math.min(1, pop * (1 + i * 0.1))})`,
            }}
          />
        ))}
      </div>
    </At>
  );
};
