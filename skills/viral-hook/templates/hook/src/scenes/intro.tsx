import { icons as lucide } from "lucide-react";
import { Chip, dawn, Lockup, LogoTile } from "../components/primitives";
import { At, CX, CY, Fill, HALF, LEFT, middle, text, type } from "../components/ui";
import { brand, color, fit } from "../lib/brand";

export const Build = () => (
  <Fill bg={color.canvas}>
    {[-124, 124].map((d) => (
      <div
        key={d}
        style={{ position: "absolute", left: CX + d, top: 170, width: 2, height: 740, background: color.line }}
      />
    ))}
    {[-124, 124].map((d) => (
      <div
        key={d}
        style={{ position: "absolute", top: CY + d, left: 320, width: 1280, height: 2, background: color.line }}
      />
    ))}
    <At>
      <LogoTile />
    </At>
    <div style={{ ...type(fit(brand.name, 66, 440), color.ink), ...middle, right: 1920 - CX + 180, top: CY }}>
      {brand.name}
    </div>
    <div style={{ ...middle, left: CX + 184, top: CY, display: "grid", gap: 13 }}>
      {brand.intro.map((w, i) => (
        <span key={w} style={text(31, i ? color.faint : color.ink, i ? 500 : 600)}>
          {w}
        </span>
      ))}
    </div>
  </Fill>
);

export const Field = () => (
  <Fill bg={color.canvas}>
    <div
      style={{
        position: "absolute",
        left: LEFT - 74,
        top: CY - 118,
        width: 1000,
        height: 236,
        borderRadius: 118,
        background: "#fff",
        boxShadow: "0 0 0 2px #0000000f, 0 14px 40px #0000000d",
      }}
    />
    <div
      style={{
        ...text(fit(brand.prompt, 54, 620 - HALF * 2 + 20, brand.fonts.body, 500), color.muted),
        ...middle,
        left: CX + HALF + 40,
        top: CY,
      }}
    >
      {brand.prompt}
    </div>
    <div
      style={{
        position: "absolute",
        left: LEFT + 718,
        top: CY - 90,
        width: 180,
        height: 180,
        borderRadius: 90,
        background: color.accent,
        display: "grid",
        placeItems: "center",
      }}
    >
      <lucide.ArrowUp size={86} color={color.on} strokeWidth={2.2} />
    </div>
  </Fill>
);

export const Chips = () => (
  <Fill bg={color.canvas}>
    <div style={{ ...middle, right: 1920 - LEFT + 50, top: CY, display: "flex", gap: 24 }}>
      <Chip>{brand.chips[0]}</Chip>
      <Chip on>{brand.chips[1]}</Chip>
    </div>
    <div style={{ ...middle, left: CX + HALF + 26, top: CY, display: "flex", alignItems: "center", gap: 36 }}>
      <span style={type(fit(brand.name, 84, 460), color.ink)}>{brand.name}</span>
      <Chip>{brand.chips[2]}</Chip>
    </div>
  </Fill>
);

export const Keys = () => {
  const own = Math.max(196, HALF * 2 + 30);
  return (
    <Fill bg={dawn()}>
      <div
        style={{
          ...middle,
          right: 1920 - CX - own / 2 - 20,
          top: CY,
          height: 248,
          padding: 20,
          boxSizing: "border-box",
          borderRadius: 50,
          display: "flex",
          gap: 16,
          background: "#141416",
          boxShadow: "0 0 0 2px #ffffff1f, 0 24px 60px #0000006b",
        }}
      >
        {brand.keys.map((k, i) => (
          <div
            key={i}
            style={{
              ...type(86),
              width: 190,
              borderRadius: 34,
              background: "linear-gradient(#38383c, #2a2a2d)",
              boxShadow: "inset 0 2px 0 #ffffff24, 0 6px 0 #0a0a0b",
              display: "grid",
              placeItems: "center",
            }}
          >
            {k}
          </div>
        ))}
        <div
          style={{
            width: own,
            borderRadius: 34,
            background: color.accent,
            boxShadow: `inset 0 2px 0 #ffffff4d, 0 6px 0 ${color.dark}`,
          }}
        />
      </div>
    </Fill>
  );
};

export const Dawn = () => <Fill bg={dawn()} />;

export const words = brand.words.map((w, i) => () => (
  <Lockup
    bg={[color.accent, color.night, color.canvas, color.accent][i]}
    ink={[color.on, "#fff", color.ink, color.on][i]}
  >
    {w}
  </Lockup>
));
