import { AbsoluteFill, Img, OffthreadVideo, spring, useCurrentFrame, useVideoConfig } from "remotion";
import { brand } from "../lib/brand";
import { progress } from "../lib/motion";
import { clamp, isVideoAsset, resolveAsset } from "../lib/theme";
import type { DeviceFrame, ShotFocus, Tone } from "../lib/types";
import { At, text } from "./ui";

export const CaptionPill = ({ caption, tone }: { caption: string; tone: Tone }) => {
  const f = useCurrentFrame();
  const { width, height, fps } = useVideoConfig();
  const portrait = height > width;
  const enter = spring({ frame: Math.max(0, f - 5), fps, config: { damping: 20, stiffness: 240, mass: 0.65 } });
  const bg = tone.ground === "light" ? "rgba(15,15,18,0.88)" : "rgba(255,255,255,0.92)";
  const fg = tone.ground === "light" ? "#ffffff" : "#0a0a0b";

  return (
    <div
      style={{
        position: "absolute",
        left: "50%",
        bottom: portrait ? 84 : 44,
        maxWidth: width * 0.84,
        padding: portrait ? "16px 28px" : "14px 28px",
        borderRadius: 999,
        background: bg,
        boxShadow: "0 18px 44px rgba(0,0,0,0.28)",
        transform: `translate(-50%, ${(1 - enter) * 20}px)`,
        opacity: Math.min(1, enter * 1.5),
      }}
    >
      <div
        style={{
          ...text(portrait ? 26 : 24, fg, 600),
          whiteSpace: "normal",
          textAlign: "center",
          lineHeight: 1.25,
        }}
      >
        {caption}
      </div>
    </div>
  );
};

const MediaFrameContent = ({
  src,
  kind,
  focus,
  f,
  len,
}: {
  src: string;
  kind: DeviceFrame;
  focus?: ShotFocus;
  f: number;
  len: number;
}) => {
  const drift = f / Math.max(1, len);
  const focusEase = progress(f, Math.min(6, Math.floor(len * 0.08)), Math.max(12, Math.floor(len * 0.68)));
  const hasFocus = focus !== undefined;
  const fx = hasFocus ? clamp(focus.x, 0, 1) : 0.5;
  const fy = hasFocus ? clamp(focus.y, 0, 1) : kind === "laptop" ? 0 : 0.5;
  const targetZoom = hasFocus ? clamp(focus.zoom, 1, 4) : 1.04;
  const zoomScale = hasFocus ? 1 + (targetZoom - 1) * focusEase : 1 + 0.04 * drift;

  const baseY = kind === "laptop" ? 0 : kind === "phone" ? drift * 14 : 50;
  const posX = hasFocus ? 50 + (fx * 100 - 50) * focusEase : 50;
  const posY = hasFocus ? baseY + (fy * 100 - baseY) * focusEase : baseY;

  return (
    <Img
      src={src}
      style={{
        width: "100%",
        height: "100%",
        objectFit: "cover",
        objectPosition: `${posX}% ${posY}%`,
        transformOrigin: `${fx * 100}% ${fy * 100}%`,
        transform: `scale(${zoomScale})`,
      }}
    />
  );
};

export const FramedMedia = ({
  path,
  kind,
  len,
  focus,
  caption,
  tone,
}: {
  path: string;
  kind: DeviceFrame;
  len: number;
  focus?: ShotFocus;
  caption?: string;
  tone: Tone;
}) => {
  const f = useCurrentFrame();
  const { width, height, fps } = useVideoConfig();
  const portrait = height > width;
  const safeLen = Math.max(1, len);
  const pop = spring({ frame: f, fps, config: { damping: 18, stiffness: 210, mass: 0.72 } });
  const drift = f / safeLen;
  const src = resolveAsset(path);
  const video = isVideoAsset(path);

  const renderInner = () =>
    video ? (
      <OffthreadVideo src={src} muted style={{ width: "100%", height: "100%", objectFit: "cover" }} />
    ) : (
      <MediaFrameContent src={src} kind={kind} focus={focus} f={f} len={safeLen} />
    );

  const offsetY = caption ? (portrait ? -34 : -26) : 0;

  let content;
  switch (kind) {
    case "phone": {
      const h = portrait ? Math.min(height * 0.68, 1280) : Math.min(height * 0.78, 840);
      const w = h * 0.48;
      content = (
        <At
          x={width / 2}
          y={height / 2 + offsetY + 42 * (1 - pop)}
          style={{
            width: w,
            height: h,
            padding: portrait ? 18 : 14,
            borderRadius: portrait ? 68 : 56,
            background: "#0b0b0d",
            boxShadow: "inset 0 0 0 3px #55555a, 0 38px 92px rgba(0,0,0,0.44)",
            transform: `translate(-50%, -50%) scale(${0.92 + 0.08 * pop})`,
          }}
        >
          <div
            style={{
              width: "100%",
              height: "100%",
              borderRadius: portrait ? 52 : 42,
              overflow: "hidden",
              position: "relative",
            }}
          >
            {renderInner()}
            <div
              style={{
                position: "absolute",
                top: 12,
                left: "50%",
                transform: "translateX(-50%)",
                width: w * 0.3,
                height: 20,
                borderRadius: 99,
                background: "#000",
              }}
            />
          </div>
        </At>
      );
      break;
    }
    case "laptop": {
      const w = portrait ? width * 0.88 : Math.min(width * 0.78, 1360);
      const h = portrait ? w * 0.72 : Math.min(height * 0.74, w * 0.62);
      content = (
        <At
          x={width / 2}
          y={height / 2 + offsetY + 34 * (1 - pop)}
          style={{
            width: w,
            height: h,
            borderRadius: 24,
            overflow: "hidden",
            background: "#121214",
            boxShadow: "0 0 0 2px rgba(255,255,255,0.16), 0 42px 104px rgba(0,0,0,0.45)",
            transform: `translate(-50%, -50%) scale(${0.93 + 0.07 * pop})`,
            display: "flex",
            flexDirection: "column",
          }}
        >
          <div
            style={{
              height: portrait ? 40 : 38,
              background: "#1d1d20",
              padding: "0 18px",
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
            }}
          >
            <div style={{ display: "flex", gap: 9 }}>
              {["#ff5f57", "#febc2e", "#28c840"].map((dot) => (
                <span key={dot} style={{ width: 12, height: 12, borderRadius: 99, background: dot }} />
              ))}
            </div>
            <div
              style={{
                ...text(15, "rgba(255,255,255,0.58)", 500),
                padding: "4px 16px",
                borderRadius: 999,
                background: "rgba(255,255,255,0.08)",
              }}
            >
              {brand.domain}
            </div>
            <div style={{ width: 54 }} />
          </div>
          <div style={{ flex: 1, overflow: "hidden", position: "relative" }}>{renderInner()}</div>
        </At>
      );
      break;
    }
    case "closeup":
      content = (
        <AbsoluteFill style={{ perspective: 1600, overflow: "hidden" }}>
          <div
            style={{
              position: "absolute",
              inset: -120,
              transform: `rotateX(14deg) rotateZ(-5deg) scale(${1.08 + 0.06 * drift})`,
            }}
          >
            {renderInner()}
          </div>
        </AbsoluteFill>
      );
      break;
    case "full":
      content = <AbsoluteFill style={{ overflow: "hidden" }}>{renderInner()}</AbsoluteFill>;
      break;
    default: {
      const exhaustive: never = kind;
      throw new Error(`Unsupported device frame: ${String(exhaustive)}`);
    }
  }

  return (
    <>
      {content}
      {caption && <CaptionPill caption={caption} tone={tone} />}
    </>
  );
};
