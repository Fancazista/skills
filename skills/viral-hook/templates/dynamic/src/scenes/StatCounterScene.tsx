import { spring, useCurrentFrame, useVideoConfig } from "remotion";
import { At, text, type } from "../components/ui";
import { color, fit } from "../lib/brand";
import { progress } from "../lib/motion";
import type { TimelineShot, Tone } from "../lib/types";

export const StatCounterScene = ({
  shot,
  tone,
}: {
  shot: Extract<TimelineShot, { kind: "stat-counter" }>;
  tone: Tone;
}) => {
  const f = useCurrentFrame();
  const { width, height, fps } = useVideoConfig();
  const len = shot.durationFrames;
  const portrait = height > width;
  const pop = spring({ frame: f, fps, config: { damping: 16, stiffness: 240, mass: 0.7 } });
  const countT = progress(f, 0, Math.max(10, Math.floor(len * 0.58)));
  const decimals = shot.decimals ?? (Number.isInteger(shot.value) ? 0 : 1);
  const current = shot.value * countT;
  const formatted = current.toLocaleString("en-US", {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
  const finalStr = `${shot.prefix ?? ""}${shot.value.toLocaleString("en-US", {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  })}${shot.suffix ?? ""}`;
  const valueStr = `${shot.prefix ?? ""}${formatted}${shot.suffix ?? ""}`;
  const maxWidth = width * 0.84;
  const numSize = fit(finalStr, portrait ? 180 : 210, maxWidth);
  const labelReveal = spring({ frame: Math.max(0, f - 4), fps, config: { damping: 18, stiffness: 220, mass: 0.7 } });
  const subReveal = spring({ frame: Math.max(0, f - 10), fps, config: { damping: 20, stiffness: 200, mass: 0.7 } });

  return (
    <At
      x={width / 2}
      y={height / 2}
      style={{
        width: maxWidth,
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        textAlign: "center",
        gap: portrait ? 28 : 26,
        transform: `translate(-50%, -50%) scale(${0.92 + 0.08 * pop})`,
      }}
    >
      <div
        style={{
          ...type(numSize, tone.fg),
          fontVariantNumeric: "tabular-nums",
          letterSpacing: "-0.04em",
          lineHeight: 0.95,
        }}
      >
        {valueStr}
      </div>
      <div
        style={{
          width: Math.min(280, width * 0.24),
          height: 6,
          borderRadius: 99,
          background: tone.border,
          overflow: "hidden",
        }}
      >
        <div
          style={{
            width: "100%",
            height: "100%",
            background: shot.polarity === "accent" ? tone.fg : color.accent,
            transformOrigin: "left center",
            transform: `scaleX(${countT})`,
          }}
        />
      </div>
      <div
        style={{
          ...type(fit(shot.label, portrait ? 54 : 58, maxWidth * 0.9), tone.accentFg),
          whiteSpace: "normal",
          lineHeight: 1.15,
          transform: `translateY(${(1 - labelReveal) * 20}px)`,
          opacity: Math.min(1, labelReveal * 1.4),
        }}
      >
        {shot.label}
      </div>
      {shot.subtext && (
        <div
          style={{
            ...text(portrait ? 30 : 28, tone.sub, 500),
            maxWidth: maxWidth * 0.78,
            whiteSpace: "normal",
            lineHeight: 1.35,
            transform: `translateY(${(1 - subReveal) * 16}px)`,
            opacity: Math.min(1, subReveal * 1.4),
          }}
        >
          {shot.subtext}
        </div>
      )}
    </At>
  );
};
