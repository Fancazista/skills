import { spring, useCurrentFrame, useVideoConfig } from "remotion";
import { At, text, type } from "../components/ui";
import { color, fit } from "../lib/brand";
import { progress } from "../lib/motion";
import type { TimelineShot, Tone } from "../lib/types";

export const StepsTimelineScene = ({
  shot,
  tone,
}: {
  shot: Extract<TimelineShot, { kind: "steps-timeline" }>;
  tone: Tone;
}) => {
  const f = useCurrentFrame();
  const { width, height, fps } = useVideoConfig();
  const len = shot.durationFrames;
  const horizontal = width >= height;
  const heading = shot.title ?? shot.subject;
  const count = shot.steps.length;
  const spans = Math.max(1, count - 1);
  const lineProgress = progress(f, 2, Math.max(12, Math.floor(len * 0.72)));
  const titleReveal = spring({ frame: f, fps, config: { damping: 18, stiffness: 220, mass: 0.7 } });
  const containerW = width * (horizontal ? 0.84 : 0.82);
  const activeColor = shot.polarity === "accent" ? tone.fg : color.accent;
  const activeInk = shot.polarity === "accent" ? color.accent : color.on;
  const nodeSize = horizontal ? 62 : 64;

  return (
    <At
      x={width / 2}
      y={height / 2}
      style={{
        width: containerW,
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        gap: horizontal ? 76 : 56,
      }}
    >
      <div
        style={{
          ...type(fit(heading, horizontal ? 66 : 62, containerW), tone.fg),
          whiteSpace: "normal",
          textAlign: "center",
          lineHeight: 1.1,
          transform: `translateY(${(1 - titleReveal) * 24}px)`,
          opacity: Math.min(1, titleReveal * 1.4),
        }}
      >
        {heading}
      </div>

      {count > 0 &&
        (horizontal ? (
          <div style={{ position: "relative", width: "100%", display: "flex", justifyContent: "space-between" }}>
            <div
              style={{
                position: "absolute",
                top: nodeSize / 2 - 4,
                left: `${50 / count}%`,
                right: `${50 / count}%`,
                height: 8,
                borderRadius: 99,
                background: tone.border,
                overflow: "hidden",
              }}
            >
              <div
                style={{
                  width: "100%",
                  height: "100%",
                  background: activeColor,
                  transformOrigin: "left center",
                  transform: `scaleX(${count <= 1 ? 1 : lineProgress})`,
                }}
              />
            </div>
            {shot.steps.map((step, i) => {
              const threshold = count <= 1 ? 0 : i / spans;
              const hitFrame = 2 + Math.floor(threshold * Math.max(12, Math.floor(len * 0.72)));
              const active = f >= hitFrame;
              const pop = spring({
                frame: Math.max(0, f - hitFrame),
                fps,
                config: { damping: 14, stiffness: 280, mass: 0.6 },
              });
              return (
                <div
                  key={`${step.label}-${i}`}
                  style={{
                    position: "relative",
                    width: `${100 / count}%`,
                    display: "flex",
                    flexDirection: "column",
                    alignItems: "center",
                    gap: 24,
                    padding: "0 12px",
                    boxSizing: "border-box",
                    textAlign: "center",
                  }}
                >
                  <div
                    style={{
                      width: nodeSize,
                      height: nodeSize,
                      borderRadius: 999,
                      background: active ? activeColor : tone.card,
                      border: `3px solid ${active ? activeColor : tone.border}`,
                      boxShadow: active ? `0 0 0 ${10 * (1 - pop * 0.4)}px ${activeColor}33` : "none",
                      display: "grid",
                      placeItems: "center",
                      transform: `scale(${active ? 0.94 + 0.14 * Math.min(1.15, pop) : 0.92})`,
                      ...text(24, active ? activeInk : tone.sub, 700),
                    }}
                  >
                    {i + 1}
                  </div>
                  <div
                    style={{
                      ...type(fit(step.label, 52, Math.max(180, containerW / count - 28)), active ? tone.fg : tone.sub),
                      opacity: active ? 1 : 0.45,
                      transform: `translateY(${active ? (1 - Math.min(1, pop)) * 14 : 6}px)`,
                    }}
                  >
                    {step.label}
                  </div>
                  {step.detail && (
                    <div
                      style={{
                        ...text(24, tone.sub, 500),
                        whiteSpace: "normal",
                        lineHeight: 1.3,
                        opacity: active ? Math.min(1, pop * 1.4) : 0.25,
                      }}
                    >
                      {step.detail}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        ) : (
          <div style={{ position: "relative", width: "100%", display: "flex", flexDirection: "column", gap: 48 }}>
            <div
              style={{
                position: "absolute",
                left: nodeSize / 2 - 4,
                top: nodeSize / 2,
                bottom: nodeSize / 2,
                width: 8,
                borderRadius: 99,
                background: tone.border,
                overflow: "hidden",
              }}
            >
              <div
                style={{
                  width: "100%",
                  height: "100%",
                  background: activeColor,
                  transformOrigin: "top center",
                  transform: `scaleY(${count <= 1 ? 1 : lineProgress})`,
                }}
              />
            </div>
            {shot.steps.map((step, i) => {
              const threshold = count <= 1 ? 0 : i / spans;
              const hitFrame = 2 + Math.floor(threshold * Math.max(12, Math.floor(len * 0.72)));
              const active = f >= hitFrame;
              const pop = spring({
                frame: Math.max(0, f - hitFrame),
                fps,
                config: { damping: 14, stiffness: 280, mass: 0.6 },
              });
              return (
                <div
                  key={`${step.label}-${i}`}
                  style={{ position: "relative", display: "flex", alignItems: "center", gap: 36 }}
                >
                  <div
                    style={{
                      width: nodeSize,
                      height: nodeSize,
                      flexShrink: 0,
                      borderRadius: 999,
                      background: active ? activeColor : tone.card,
                      border: `3px solid ${active ? activeColor : tone.border}`,
                      boxShadow: active ? `0 0 0 ${10 * (1 - pop * 0.4)}px ${activeColor}33` : "none",
                      display: "grid",
                      placeItems: "center",
                      transform: `scale(${active ? 0.94 + 0.14 * Math.min(1.15, pop) : 0.92})`,
                      ...text(24, active ? activeInk : tone.sub, 700),
                    }}
                  >
                    {i + 1}
                  </div>
                  <div
                    style={{
                      display: "flex",
                      flexDirection: "column",
                      gap: 10,
                      transform: `translateX(${active ? (1 - Math.min(1, pop)) * 18 : 8}px)`,
                      opacity: active ? 1 : 0.4,
                    }}
                  >
                    <div style={type(54, active ? tone.fg : tone.sub)}>{step.label}</div>
                    {step.detail && (
                      <div style={{ ...text(28, tone.sub, 500), whiteSpace: "normal", lineHeight: 1.3 }}>
                        {step.detail}
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        ))}
    </At>
  );
};
