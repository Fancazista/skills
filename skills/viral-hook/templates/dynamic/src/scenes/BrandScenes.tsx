import { interpolate, spring, useCurrentFrame, useVideoConfig } from "remotion";
import { FramedMedia } from "../components/FramedMedia";
import { StageCard } from "../components/StageCard";
import { At, MARK_H, Mark, text, type } from "../components/ui";
import { brand, color, fit } from "../lib/brand";
import { progress } from "../lib/motion";
import type { DeviceFrame, TimelineShot, Tone } from "../lib/types";

export const PinnedLogoFlashScene = ({ tone }: { tone: Tone }) => {
  const f = useCurrentFrame();
  const { width, height, fps } = useVideoConfig();
  const punch = spring({ frame: f, fps, config: { damping: 11, stiffness: 420, mass: 0.55 } });
  const scale = 0.9 + 0.1 * punch;
  const markSize = Math.min(MARK_H * 1.18, Math.min(width, height) * 0.24);
  const ringOpacity = interpolate(f, [0, 12], [0.32, 0], { extrapolateRight: "clamp" });

  return (
    <>
      <At
        x={width / 2}
        y={height / 2}
        style={{
          width: markSize * (1.5 + punch * 1.4),
          height: markSize * (1.5 + punch * 1.4),
          borderRadius: 999,
          border: `3px solid ${tone.ground === "accent" ? tone.fg : color.accent}`,
          opacity: ringOpacity,
        }}
      />
      <At x={width / 2} y={height / 2} style={{ opacity: 1, transform: `translate(-50%, -50%) scale(${scale})` }}>
        <Mark size={markSize} on={tone.ground} />
      </At>
    </>
  );
};

export const GeneratedMediaScene = ({
  shot,
  tone,
}: {
  shot: Extract<TimelineShot, { kind: "stitch-screen" | "nano-banana" | "flow-clip" }>;
  tone: Tone;
}) => {
  if (shot.assetPath) {
    const frameKind: DeviceFrame = shot.kind === "stitch-screen" ? (shot.frame ?? "laptop") : "full";
    return <FramedMedia path={shot.assetPath} kind={frameKind} len={shot.durationFrames} tone={tone} />;
  }

  switch (shot.kind) {
    case "stitch-screen":
      return (
        <StageCard
          badge={`stitch · ${shot.frame ?? "laptop"}`}
          title={shot.subject}
          detail={shot.prompt}
          tone={tone}
          len={shot.durationFrames}
        />
      );
    case "nano-banana":
      return (
        <StageCard
          badge="nano banana"
          title={shot.subject}
          detail={shot.prompt}
          tone={tone}
          len={shot.durationFrames}
        />
      );
    case "flow-clip":
      return (
        <StageCard
          badge={`flow clip · ${shot.backend}`}
          title={shot.subject}
          detail={shot.prompt}
          tone={tone}
          len={shot.durationFrames}
          pulse
        />
      );
    default: {
      const exhaustive: never = shot;
      throw new Error(`Unsupported generated media kind: ${String(exhaustive)}`);
    }
  }
};

export const CtaScene = ({ shot, tone }: { shot: Extract<TimelineShot, { kind: "cta" }>; tone: Tone }) => {
  const f = useCurrentFrame();
  const { width, height, fps } = useVideoConfig();
  const len = shot.durationFrames;
  const portrait = height > width;
  const pop = spring({ frame: f, fps, config: { damping: 16, stiffness: 250, mass: 0.65 } });
  const drift = f / Math.max(1, len);
  const breathe = 1 + Math.sin(drift * Math.PI * 2) * 0.022;
  const footer = brand.footer || brand.domain;
  const maxW = width * 0.84;
  const markSize = Math.min(MARK_H * 0.86, Math.min(width, height) * 0.14);

  return (
    <At
      x={width / 2}
      y={height / 2}
      style={{
        width: maxW,
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        textAlign: "center",
        gap: portrait ? 34 : 30,
        transform: `translate(-50%, -50%) scale(${(0.92 + 0.08 * pop) * breathe})`,
      }}
    >
      <Mark size={markSize} on={tone.ground} />
      <div
        style={{
          ...type(fit(shot.text, portrait ? 104 : 118, maxW), tone.fg),
          whiteSpace: shot.text.length > 24 ? "normal" : "nowrap",
          lineHeight: 1.04,
        }}
      >
        {shot.text}
      </div>
      {shot.subtext && (
        <div
          style={{
            ...text(portrait ? 34 : 32, tone.sub, 500),
            maxWidth: maxW * 0.78,
            whiteSpace: "normal",
            lineHeight: 1.35,
            opacity: progress(f, Math.min(6, Math.floor(len * 0.18)), Math.max(8, Math.floor(len * 0.3))),
          }}
        >
          {shot.subtext}
        </div>
      )}
      <div
        style={{
          marginTop: 6,
          padding: "12px 30px",
          borderRadius: 999,
          background: tone.card,
          border: `1.5px solid ${tone.border}`,
          ...text(fit(footer, portrait ? 34 : 34, maxW * 0.65, brand.fonts.body, 600), tone.accentFg, 600),
          opacity: progress(f, Math.min(8, Math.floor(len * 0.22)), Math.max(8, Math.floor(len * 0.32))),
        }}
      >
        {footer}
      </div>
    </At>
  );
};
