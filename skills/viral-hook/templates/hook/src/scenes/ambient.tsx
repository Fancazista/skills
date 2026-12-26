import { AbsoluteFill } from "remotion";
import { type SceneProps, Tile } from "../components/primitives";
import { At, CX, CY, Fill, LEFT, MARK_H, middle, type } from "../components/ui";
import { brand, color, fit, mono, tile } from "../lib/brand";
import { travel } from "../lib/motion";

export const Wave = ({ g, bright }: SceneProps & { bright?: boolean }) => {
  const step = 12;
  const d = ["", "", "", ""];
  for (let x = 0; x < 1920; x += step) {
    const u = (x - CX) / 960;
    const y0 = 290 + 560 * u * u * (1.1 - 0.35 * u * u) + 30 * Math.sin(x / 34 + g / 6) * Math.cos(x / 131);
    for (let y = 0; y < 1080; y += step) {
      const v = Math.exp(-(((y - y0) / (y < y0 ? 80 : 150)) ** 2)) * (0.8 + 0.2 * Math.sin(x / 9));
      const q = Math.min(3, Math.floor(v * 4.4));
      const s = 3 + q * 2.4;
      d[q] += `M${x} ${y}h${s}v${s}h-${s}z`;
    }
  }
  const tones = bright
    ? [color.dark + "66", color.bright, color.soft, color.pale]
    : [color.deep, color.dark, color.accent, color.bright];
  return (
    <Fill bg={bright ? color.accent : color.darkest}>
      <svg width="1920" height="1080">
        {d.map((p, i) => (
          <path key={i} d={p} fill={tones[i]} />
        ))}
      </svg>
    </Fill>
  );
};

export const Marquee = ({ g }: SceneProps) => (
  <Fill bg={color.accent}>
    {[-1, 1].map((side) => (
      <div
        key={side}
        style={{
          ...type(330, color.deep),
          position: "absolute",
          whiteSpace: "pre",
          top: side < 0 ? -170 : 890,
          left: side < 0 ? -520 - g * 4 : -1400 + g * 4,
        }}
      >
        {`${brand.domain}  `.repeat(5)}
      </div>
    ))}
  </Fill>
);

export const Lines = ({ g }: SceneProps) => (
  <Fill bg={color.night}>
    <svg width="1920" height="1080" fill="none" stroke="#fff" strokeWidth="2" opacity="0.24">
      {Array.from({ length: 46 }, (_, i) => (
        <path
          key={i}
          d={Array.from(
            { length: 81 },
            (__, k) =>
              `${k ? "L" : "M"}${k * 24} ${(i * 25 - 20 + 27 * Math.sin((k * 24) / 108 + i / 7 - g / 10)).toFixed(1)}`,
          ).join("")}
        />
      ))}
    </svg>
  </Fill>
);

export const Words = () => (
  <Fill bg={color.accent}>
    {brand.topics.map((w, i) => {
      const row = i < 4 ? i - 4 : i - 3;
      return (
        <div
          key={i}
          style={{
            ...type(fit(w, 78, 1880 - LEFT), color.on),
            ...middle,
            left: LEFT,
            top: CY + row * 114 + Math.sign(row) * Math.max(0, MARK_H / 2 - 62),
            opacity: [1, 1, 0.6, 0.35][Math.abs(row) - 1],
          }}
        >
          {w}
        </div>
      );
    })}
  </Fill>
);

export const Orbit = ({ f }: SceneProps) => (
  <Fill bg={color.night}>
    {brand.icons.map((icon, i) => {
      const a = (i / brand.icons.length) * Math.PI * 2 + f / 50 - 0.3;
      return (
        <At key={i} x={CX + 565 * Math.cos(a)} y={CY + 385 * Math.sin(a)}>
          <Tile
            icon={icon}
            size={icon.includes(".") ? 210 : 168}
            {...tile(i)}
            style={{ transform: `rotate(${[-12, 8, -5, 11, -8, 6, -10, 7, 12][i]}deg)` }}
          />
        </At>
      );
    })}
  </Fill>
);

export const Terminal = ({ f, len }: SceneProps) => {
  const rest = brand.command.length * 0.65;
  const size = Math.min(62, 1500 / (0.6 * Math.max(...brand.command.split("\n").map((l) => l.length))));
  return (
    <Fill bg={color.night}>
      <div
        style={{
          position: "absolute",
          left: 120,
          top: 250,
          transform: "rotate(-7deg)",
          transformOrigin: "0 0",
          whiteSpace: "pre",
          fontFamily: mono,
          fontStyle: "italic",
          fontWeight: 600,
          fontSize: size,
          lineHeight: 1.5,
          color: color.bright,
        }}
      >
        {brand.command.slice(0, Math.ceil(rest + (brand.command.length - rest) * (f / (len - 1))))}
        <span style={{ background: color.soft }}> </span>
      </div>
      <AbsoluteFill style={{ background: "repeating-linear-gradient(#0000 0 4px, #0000003d 4px 7px)" }} />
    </Fill>
  );
};

export const Ascii = ({ f, len, ascii }: SceneProps & { ascii: string[] }) => {
  const fill = Math.min(1, 1300 / (ascii.length * 17));
  return (
    <Fill bg={color.accent}>
      <pre
        style={{
          position: "absolute",
          left: CX,
          top: CY,
          margin: 0,
          transform: `translate(-50%, -50%) scale(${fill * (0.85 + travel(f, 0, len * 1.5))})`,
          fontFamily: mono,
          fontWeight: 700,
          fontSize: 17,
          lineHeight: "17px",
          color: color.onIsWhite ? color.soft : color.dark,
          maskImage: "radial-gradient(34% 30% at 50% 50%, #0000 55%, #000)",
        }}
      >
        {ascii.join("\n")}
      </pre>
      <At y={CY + 185}>
        <div
          style={{ width: 1240, height: 220, background: `radial-gradient(closest-side, ${color.accent} 62%, #0000)` }}
        />
      </At>
      <At y={CY + 185} style={type(fit(brand.shout, 104, 1700), color.on)}>
        {brand.shout}
      </At>
    </Fill>
  );
};
