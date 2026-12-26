import { AbsoluteFill, useCurrentFrame } from "remotion";
import { color } from "../lib/brand";
import type { Tone } from "../lib/types";

export const SceneBackdrop = ({ tone, burst }: { tone: Tone; burst?: boolean }) => {
  const f = useCurrentFrame();
  const drift = Math.sin(f / 42) * 4;
  if (burst) return null;

  if (tone.ground === "accent") {
    return (
      <AbsoluteFill
        style={{
          background: `radial-gradient(circle at ${22 + drift}% 18%, ${color.bright}55, transparent 58%), radial-gradient(circle at ${82 - drift}% 88%, ${color.dark}66, transparent 54%)`,
        }}
      />
    );
  }

  if (tone.ground === "light") {
    return (
      <>
        <AbsoluteFill
          style={{
            background: `radial-gradient(circle at ${78 - drift}% 16%, ${color.accent}12, transparent 50%), radial-gradient(circle at ${18 + drift}% 86%, ${color.accent}0a, transparent 48%)`,
          }}
        />
        <AbsoluteFill
          style={{
            backgroundImage: "radial-gradient(rgba(0,0,0,0.06) 1px, transparent 1px)",
            backgroundSize: "36px 36px",
            opacity: 0.45,
          }}
        />
      </>
    );
  }

  return (
    <>
      <AbsoluteFill
        style={{
          background: `radial-gradient(circle at ${24 + drift}% 20%, ${color.accent}28, transparent 52%), radial-gradient(circle at ${80 - drift}% 84%, ${color.bright}18, transparent 48%)`,
        }}
      />
      <AbsoluteFill
        style={{
          backgroundImage: "radial-gradient(rgba(255,255,255,0.08) 1px, transparent 1px)",
          backgroundSize: "36px 36px",
          opacity: 0.4,
        }}
      />
    </>
  );
};
