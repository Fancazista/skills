import { Img, OffthreadVideo, spring, useCurrentFrame, useVideoConfig } from "remotion";
import { CaptionPill } from "../components/FramedMedia";
import { At, type } from "../components/ui";
import { color, fit } from "../lib/brand";
import { progress } from "../lib/motion";
import { isVideoAsset, resolveAsset } from "../lib/theme";
import type { TimelineShot, Tone } from "../lib/types";

export const MediaShowcaseScene = ({
  shot,
  tone,
}: {
  shot: Extract<TimelineShot, { kind: "media-showcase" }>;
  tone: Tone;
}) => {
  const f = useCurrentFrame();
  const { width, height, fps } = useVideoConfig();
  const len = shot.durationFrames;
  const portrait = height > width;
  const drift = f / Math.max(1, len);
  const pop = spring({ frame: f, fps, config: { damping: 18, stiffness: 210, mass: 0.72 } });
  const wipe = progress(f, 0, Math.min(20, Math.max(8, Math.floor(len * 0.42))));
  const stageW = width * (portrait ? 0.86 : 0.72);
  const stageH = height * (portrait ? 0.56 : 0.62) - (shot.title ? 40 : 0) - (shot.caption ? 34 : 0);
  const stageBg = tone.ground === "dark" ? "#111113" : "rgba(255,255,255,0.96)";
  const stageBorder = tone.ground === "dark" ? "rgba(255,255,255,0.14)" : color.line;
  const video = isVideoAsset(shot.assetPath);

  return (
    <>
      <At
        x={width / 2}
        y={height / 2 + (shot.caption ? -22 : 0)}
        style={{
          width: stageW,
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          gap: portrait ? 32 : 28,
        }}
      >
        {shot.title && (
          <div
            style={{
              ...type(fit(shot.title, portrait ? 56 : 56, stageW), tone.fg),
              whiteSpace: "normal",
              textAlign: "center",
              lineHeight: 1.1,
              transform: `translateY(${(1 - pop) * 20}px)`,
              opacity: Math.min(1, pop * 1.4),
            }}
          >
            {shot.title}
          </div>
        )}
        <div
          style={{
            width: stageW,
            height: stageH,
            borderRadius: 34,
            padding: portrait ? 28 : 34,
            boxSizing: "border-box",
            background: stageBg,
            border: `1.5px solid ${stageBorder}`,
            boxShadow: "0 34px 90px rgba(0,0,0,0.28)",
            overflow: "hidden",
            clipPath: `inset(${(1 - wipe) * 10}% 0 0 0 round 34px)`,
            transform: `scale(${0.95 + 0.05 * pop})`,
          }}
        >
          {video ? (
            <OffthreadVideo
              src={resolveAsset(shot.assetPath)}
              muted
              style={{ width: "100%", height: "100%", objectFit: "contain" }}
            />
          ) : (
            <Img
              src={resolveAsset(shot.assetPath)}
              style={{
                width: "100%",
                height: "100%",
                objectFit: "contain",
                transform: `scale(${0.98 + 0.05 * drift})`,
              }}
            />
          )}
        </div>
      </At>
      {shot.caption && <CaptionPill caption={shot.caption} tone={tone} />}
    </>
  );
};
