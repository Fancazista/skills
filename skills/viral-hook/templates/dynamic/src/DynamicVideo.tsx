import { useEffect, useState } from "react";
import {
  AbsoluteFill,
  Audio,
  type CalculateMetadataFunction,
  continueRender,
  delayRender,
  Sequence,
  useVideoConfig,
} from "remotion";
import { FramedMedia } from "./components/FramedMedia";
import { SceneBackdrop } from "./components/SceneBackdrop";
import { Fill, MARK_H, Mark } from "./components/ui";
import { brand, color, file, fontsReady } from "./lib/brand";
import { paletteFor } from "./lib/theme";
import type { CompiledTimeline, TimelineShot, Tone } from "./lib/types";
import { CtaScene, GeneratedMediaScene, PinnedLogoFlashScene } from "./scenes/BrandScenes";
import { LogoStripScene } from "./scenes/LogoStripScene";
import { MediaShowcaseScene } from "./scenes/MediaShowcaseScene";
import { StatCounterScene } from "./scenes/StatCounterScene";
import { StepsTimelineScene } from "./scenes/StepsTimelineScene";
import { TypeCardScene } from "./scenes/TypeCardScene";
import timelineJson from "./timeline.json";

export type DynamicVideoProps = {
  timeline?: CompiledTimeline;
};

export const defaultTimeline = timelineJson as unknown as CompiledTimeline;

export const calculateDynamicMetadata: CalculateMetadataFunction<DynamicVideoProps> = ({ props }) => {
  const active = props.timeline ?? defaultTimeline;
  return {
    fps: active.fps,
    durationInFrames: active.totalFrames,
    width: active.width,
    height: active.height,
  };
};

const ShotBody = ({ shot, tone }: { shot: TimelineShot; tone: Tone }) => {
  switch (shot.kind) {
    case "pinned-logo-flash":
      return <PinnedLogoFlashScene tone={tone} />;
    case "type-card":
      return <TypeCardScene shot={shot} tone={tone} />;
    case "screenshot":
      return (
        <FramedMedia
          path={shot.assetPath}
          kind={shot.frame ?? "laptop"}
          len={shot.durationFrames}
          focus={shot.focus}
          caption={shot.caption}
          tone={tone}
        />
      );
    case "stat-counter":
      return <StatCounterScene shot={shot} tone={tone} />;
    case "logo-strip":
      return <LogoStripScene shot={shot} tone={tone} />;
    case "media-showcase":
      return <MediaShowcaseScene shot={shot} tone={tone} />;
    case "steps-timeline":
      return <StepsTimelineScene shot={shot} tone={tone} />;
    case "stitch-screen":
    case "nano-banana":
    case "flow-clip":
      return <GeneratedMediaScene shot={shot} tone={tone} />;
    case "cta":
      return <CtaScene shot={shot} tone={tone} />;
    default: {
      const exhaustive: never = shot;
      throw new Error(`Unsupported shot kind: ${String(exhaustive)}`);
    }
  }
};

export function DynamicVideo({ timeline }: DynamicVideoProps) {
  const active = timeline ?? defaultTimeline;
  const { width, height } = useVideoConfig();
  const portrait = height > width;
  const [handle] = useState(() => delayRender("Loading dynamic video fonts"));
  const [ready, setReady] = useState(false);

  useEffect(() => {
    fontsReady.then(() => setReady(true));
  }, []);

  useEffect(() => {
    if (ready) continueRender(handle);
  }, [ready, handle]);

  if (!ready) return null;

  const pinSize = Math.min(54, MARK_H * 0.42, Math.min(width, height) * 0.06);

  return (
    <AbsoluteFill style={{ background: color.night }}>
      {active.shots.map((shot) => {
        const tone = paletteFor(shot.polarity);
        const showPin = Boolean(shot.pinLogo) && shot.kind !== "cta" && shot.kind !== "pinned-logo-flash";
        return (
          <Sequence key={shot.id} from={shot.startFrame} durationInFrames={shot.durationFrames}>
            <Fill bg={tone.bg}>
              <SceneBackdrop tone={tone} burst={shot.phase === "burst" || shot.kind === "pinned-logo-flash"} />
              <ShotBody shot={shot} tone={tone} />
              {showPin && (
                <div style={{ position: "absolute", top: portrait ? 52 : 44, left: portrait ? 48 : 56 }}>
                  <Mark size={pinSize} on={tone.ground} />
                </div>
              )}
            </Fill>
          </Sequence>
        );
      })}
      {brand.sound && <Audio src={file(brand.sound)} volume={(k) => Math.min(1, (active.totalFrames - k) / 12)} />}
    </AbsoluteFill>
  );
}
