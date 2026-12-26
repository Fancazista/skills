import type { Ground } from "../components/ui";

export type Polarity = "paper" | "ink" | "accent";
export type ShotPhase = "burst" | "hero" | "resolve";
export type DeviceFrame = "phone" | "laptop" | "closeup" | "full";
export type FlowBackend = "gemini-api" | "chrome-devtools-mcp";
export type TemplateMode = "hook" | "dynamic";

export type ShotFocus = {
  x: number;
  y: number;
  zoom: number;
};

export type StepItem = {
  label: string;
  detail?: string;
};

type ShotMeta = {
  id: string;
  subject: string;
  polarity?: Polarity;
  pinLogo?: boolean;
  phase?: ShotPhase;
  durationWeight?: number;
};

export type ShotInput =
  | (ShotMeta & { kind: "pinned-logo-flash" })
  | (ShotMeta & { kind: "type-card"; text: string; subtext?: string })
  | (ShotMeta & {
      kind: "screenshot";
      assetPath: string;
      frame?: DeviceFrame;
      caption?: string;
      focus?: ShotFocus;
    })
  | (ShotMeta & {
      kind: "stat-counter";
      value: number;
      label: string;
      prefix?: string;
      suffix?: string;
      decimals?: number;
      subtext?: string;
    })
  | (ShotMeta & { kind: "logo-strip"; title?: string; assetPaths: string[]; caption?: string })
  | (ShotMeta & { kind: "media-showcase"; assetPath: string; title?: string; caption?: string })
  | (ShotMeta & { kind: "steps-timeline"; title?: string; steps: StepItem[] })
  | (ShotMeta & {
      kind: "stitch-screen";
      prompt: string;
      stitchProjectId?: string;
      frame?: DeviceFrame;
      assetPath?: string;
    })
  | (ShotMeta & { kind: "nano-banana"; prompt: string; assetPath?: string })
  | (ShotMeta & { kind: "flow-clip"; prompt: string; backend: FlowBackend; assetPath?: string })
  | (ShotMeta & { kind: "cta"; text: string; subtext?: string });

export type TimelineShot = ShotInput & {
  index: number;
  startSec: number;
  endSec: number;
  startFrame: number;
  endFrame: number;
  durationFrames: number;
};

export type CompiledTimeline = {
  template: TemplateMode;
  totalFrames: number;
  durationSeconds: number;
  fps: 30 | 60;
  width: number;
  height: number;
  shots: TimelineShot[];
  warnings: string[];
};

export type Tone = {
  bg: string;
  fg: string;
  sub: string;
  ground: Ground;
  card: string;
  border: string;
  accentFg: string;
};
