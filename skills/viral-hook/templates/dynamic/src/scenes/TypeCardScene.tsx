import { spring, useCurrentFrame, useVideoConfig } from "remotion";
import { color, fit } from "../lib/brand";
import { progress } from "../lib/motion";
import type { TimelineShot, Tone } from "../lib/types";
import { At, text, type } from "../components/ui";

export const TypeCardScene = ({ shot, tone }: { shot: Extract<TimelineShot, { kind: "type-card" }>; tone: Tone }) => {
  const f = useCurrentFrame();
  const { width, height, fps } = useVideoConfig();
  const len = shot.durationFrames;
  const portrait = height > width;
  const room = width * (portrait ? 0.86 : 0.82);

  if (shot.phase === "burst") {
    const punch = spring({ frame: f, fps, config: { damping: 16, stiffness: 420, mass: 0.55 } });
    const scale = 1.12 - 0.12 * punch;
    const baseSize = portrait ? 132 : 168;
    const fontSize = fit(shot.text, baseSize, room);
    return (
      <At
        x={width / 2}
        y={height / 2}
        style={{
          opacity: 1,
          width: room,
          textAlign: "center",
          transform: `translate(-50%, -50%) scale(${scale})`,
        }}
      >
        <div
          style={{
            ...type(fontSize, tone.fg),
            whiteSpace: shot.text.length > 22 ? "normal" : "nowrap",
            lineHeight: 0.98,
          }}
        >
          {shot.text}
        </div>
        <div
          style={{
            margin: "28px auto 0",
            height: 8,
            width: Math.min(220, width * 0.2),
            borderRadius: 99,
            background: shot.polarity === "accent" ? tone.fg : color.accent,
          }}
        />
      </At>
    );
  }

  const words = shot.text.trim().split(/\s+/).filter(Boolean);
  const stagger = Math.max(2, Math.min(5, Math.floor((len * 0.36) / Math.max(1, words.length))));
  const maxBase = portrait ? 96 : 124;
  const isLong = words.length > 5 || shot.text.length > 26;
  const fontSize = isLong
    ? Math.min(maxBase * 0.72, fit(shot.text, maxBase, room * 1.45))
    : fit(shot.text, maxBase, room);
  const subStart = Math.min(Math.floor(len * 0.42), words.length * stagger + 4);
  const subReveal = spring({
    frame: Math.max(0, f - subStart),
    fps,
    config: { damping: 20, stiffness: 210, mass: 0.7 },
  });
  const barProgress = progress(f, 0, Math.max(1, len));

  return (
    <At
      x={width / 2}
      y={height / 2}
      style={{
        width: room,
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        textAlign: "center",
        gap: portrait ? 28 : 30,
      }}
    >
      <div
        style={{
          display: "flex",
          flexWrap: "wrap",
          justifyContent: "center",
          columnGap: fontSize * 0.24,
          rowGap: fontSize * 0.08,
        }}
      >
        {words.map((word, i) => {
          const wp = spring({
            frame: Math.max(0, f - i * stagger),
            fps,
            config: { damping: 18, stiffness: 260, mass: 0.65 },
          });
          return (
            <span key={`${word}-${i}`} style={{ overflow: "hidden", display: "inline-block", paddingBottom: 6 }}>
              <span
                style={{
                  ...type(fontSize, tone.fg),
                  display: "inline-block",
                  lineHeight: 1.06,
                  transform: `translateY(${(1 - wp) * 38}px)`,
                  opacity: Math.min(1, wp * 1.6),
                }}
              >
                {word}
              </span>
            </span>
          );
        })}
      </div>
      {shot.subtext && (
        <div
          style={{
            ...text(portrait ? 34 : 32, tone.sub, 500),
            maxWidth: room * 0.85,
            whiteSpace: "normal",
            lineHeight: 1.35,
            transform: `translateY(${(1 - subReveal) * 20}px)`,
            opacity: Math.min(1, subReveal * 1.3),
          }}
        >
          {shot.subtext}
        </div>
      )}
      <div
        style={{
          marginTop: 8,
          width: Math.min(320, width * 0.28),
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
            borderRadius: 99,
            background: shot.polarity === "accent" ? tone.fg : color.accent,
            transformOrigin: "left center",
            transform: `scaleX(${barProgress})`,
          }}
        />
      </div>
    </At>
  );
};
