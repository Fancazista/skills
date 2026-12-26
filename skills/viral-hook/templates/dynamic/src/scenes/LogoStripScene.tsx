import { Img, spring, useCurrentFrame, useVideoConfig } from "remotion";
import { CaptionPill } from "../components/FramedMedia";
import { At, type } from "../components/ui";
import { color, fit } from "../lib/brand";
import { resolveAsset } from "../lib/theme";
import type { TimelineShot, Tone } from "../lib/types";

export const LogoStripScene = ({ shot, tone }: { shot: Extract<TimelineShot, { kind: "logo-strip" }>; tone: Tone }) => {
  const f = useCurrentFrame();
  const { width, height, fps } = useVideoConfig();
  const portrait = height > width;
  const heading = shot.title ?? shot.subject;
  const count = shot.assetPaths.length;
  const cols = portrait
    ? count <= 2
      ? Math.max(1, count)
      : count <= 6
        ? 2
        : 3
    : count <= 5
      ? Math.max(1, count)
      : Math.ceil(count / 2);
  const gap = portrait ? 24 : 28;
  const maxGridW = width * (portrait ? 0.86 : 0.82);
  const cardW = Math.min(portrait ? 380 : 300, Math.floor((maxGridW - gap * (cols - 1)) / cols));
  const cardH = Math.max(112, Math.min(168, Math.round(cardW * 0.56)));
  const titleReveal = spring({ frame: f, fps, config: { damping: 18, stiffness: 220, mass: 0.7 } });
  const cardBg = tone.ground === "light" ? color.white : "rgba(255,255,255,0.95)";
  const cardBorder = tone.ground === "light" ? color.line : "rgba(255,255,255,0.32)";

  return (
    <>
      <At
        x={width / 2}
        y={height / 2 + (shot.caption ? -24 : 0)}
        style={{
          width: maxGridW,
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          gap: portrait ? 44 : 52,
        }}
      >
        <div
          style={{
            ...type(fit(heading, portrait ? 62 : 66, maxGridW), tone.fg),
            whiteSpace: "normal",
            textAlign: "center",
            lineHeight: 1.1,
            transform: `translateY(${(1 - titleReveal) * 24}px)`,
            opacity: Math.min(1, titleReveal * 1.4),
          }}
        >
          {heading}
        </div>
        {count > 0 && (
          <div
            style={{
              display: "grid",
              gridTemplateColumns: `repeat(${cols}, ${cardW}px)`,
              gap,
              justifyContent: "center",
            }}
          >
            {shot.assetPaths.map((assetPath, i) => {
              const enter = spring({
                frame: Math.max(0, f - 4 - i * 3),
                fps,
                config: { damping: 16, stiffness: 240, mass: 0.65 },
              });
              return (
                <div
                  key={`${assetPath}-${i}`}
                  style={{
                    width: cardW,
                    height: cardH,
                    borderRadius: 28,
                    padding: "22px 28px",
                    overflow: "hidden",
                    boxSizing: "border-box",
                    background: cardBg,
                    border: `1.5px solid ${cardBorder}`,
                    boxShadow: "0 18px 42px rgba(0,0,0,0.16)",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    transform: `translateY(${(1 - enter) * 26}px) scale(${0.92 + 0.08 * enter})`,
                    opacity: Math.min(1, enter * 1.5),
                  }}
                >
                  <Img
                    src={resolveAsset(assetPath)}
                    style={{
                      width: cardW - 84,
                      height: cardH - 56,
                      maxWidth: "100%",
                      maxHeight: "100%",
                      objectFit: "contain",
                    }}
                  />
                </div>
              );
            })}
          </div>
        )}
      </At>
      {shot.caption && <CaptionPill caption={shot.caption} tone={tone} />}
    </>
  );
};
