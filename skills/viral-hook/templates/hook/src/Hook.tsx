import { type ReactNode, useEffect, useState } from "react";
import { AbsoluteFill, Audio, continueRender, delayRender, useCurrentFrame } from "remotion";
import { Hills, type HookSceneProps, Lockup } from "./components/primitives";
import { At, CX, Fill, type Ground, MARK_H, Mark } from "./components/ui";
import { brand, color, file, fontsReady, setAccent } from "./lib/brand";
import { Ascii, Lines, Marquee, Orbit, Terminal, Wave, Words } from "./scenes/ambient";
import { Closeup, Laptop, Phone } from "./scenes/devices";
import { Build, Chips, Dawn, Field, Keys, words } from "./scenes/intro";
import { Cards, Name, slide, Strips, Tagline } from "./scenes/outro";
import { Dock, List } from "./scenes/ui-scenes";
import { CARDS_DARK, cuts, type SceneId, total } from "./timeline";

type SceneEntry = {
  render: (p: HookSceneProps) => ReactNode;
  on: Ground | null;
  turn?: number;
};

const SCENES: Record<SceneId, SceneEntry> = {
  build: { render: Build, on: null },
  dawn: { render: Dawn, on: "accent" },
  field: { render: Field, on: "light" },
  chips: { render: Chips, on: "light" },
  night: { render: () => <Lockup bg={color.night}>{brand.name}</Lockup>, on: "dark" },
  keys: { render: Keys, on: "accent" },
  wave: { render: Wave, on: "dark" },
  marquee: { render: Marquee, on: "accent" },
  lines: { render: Lines, on: "dark" },
  word1: { render: words[0], on: "accent" },
  word2: { render: words[1], on: "dark" },
  word3: { render: words[2], on: "light" },
  word4: { render: words[3], on: "accent", turn: 1 },
  waveBright: { render: (p) => <Wave {...p} bright />, on: "accent", turn: 2 },
  hills: {
    render: ({ f, len }) => (
      <Fill bg={color.deep}>
        <Hills zoom={1.01 + (0.02 * f) / len} />
      </Fill>
    ),
    on: "accent",
    turn: 3,
  },
  words: { render: Words, on: "accent" },
  orbit: { render: Orbit, on: "dark" },
  terminal: { render: Terminal, on: "dark", turn: 1 },
  list: { render: List, on: "dark" },
  ends: {
    render: () => (
      <Lockup bg={color.accent} ink={color.on}>
        {brand.ends}
      </Lockup>
    ),
    on: "accent",
  },
  dock: { render: Dock, on: null, turn: 3 },
  phone: { render: Phone, on: null, turn: 2 },
  dawnAgain: { render: Dawn, on: "accent", turn: 1 },
  closeup: { render: Closeup, on: "accent", turn: 1 },
  laptop: { render: Laptop, on: "light" },
  tagline: { render: Tagline, on: "dark" },
  ascii: { render: Ascii, on: "accent", turn: 2 },
  cards: { render: Cards, on: "dark" },
  strips: { render: Strips, on: "accent" },
  name: { render: Name, on: "dark" },
};

export function Hook() {
  const g = useCurrentFrame();
  const [handle] = useState(() => delayRender("Loading the brand"));
  const [ascii, setAscii] = useState<string[] | null>(null);

  useEffect(() => {
    Promise.all([fetch(file("ascii.json")).then((r) => r.json()), fontsReady]).then(([rows]) => setAscii(rows));
  }, []);

  useEffect(() => {
    if (ascii) continueRender(handle);
  }, [ascii, handle]);

  if (!ascii) return null;

  const { id, at, end } = cuts.find((k) => g < k.end) ?? cuts[cuts.length - 1];
  const p = { f: g - at, g, len: end - at };
  const entry = SCENES[id];
  setAccent(entry.turn ?? 0);
  const cardsLit = id === "cards" && p.f < CARDS_DARK;

  return (
    <AbsoluteFill style={{ background: "#000" }}>
      {entry.render({ ...p, ascii })}
      {entry.on && (
        <At x={id === "name" ? CX - slide(p.f) : CX}>
          <Mark size={id === "laptop" ? MARK_H * 0.72 : MARK_H} on={cardsLit ? "accent" : entry.on} />
        </At>
      )}
      {brand.sound && <Audio src={file(brand.sound)} volume={(k) => Math.min(1, (total - k) / 12)} />}
    </AbsoluteFill>
  );
}
