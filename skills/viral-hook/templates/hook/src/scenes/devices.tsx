import { AbsoluteFill, Img } from "remotion";
import { Hills, type SceneProps, Split } from "../components/primitives";
import { At, CX, CY, Fill, text } from "../components/ui";
import { brand, color, file } from "../lib/brand";
import { progress } from "../lib/motion";

const PT = 2.4;
const BAR = 58;
const lights = ["#ff5f57", "#febc2e", "#28c840"];

export const Phone = ({ f }: SceneProps) => {
  const [w, bezel] = [402 * PT, 24];
  const logo = brand.phoneLogo ?? { x: 201, y: 40 };
  const ink = brand.dark ? "#fff" : color.ink;
  return (
    <Fill bg={color.accent}>
      <div
        style={{
          position: "absolute",
          left: CX - logo.x * PT - bezel,
          top: CY - (BAR + logo.y) * PT - bezel + 14 * (1 - progress(f, 0, 14)),
          width: w + bezel * 2,
          height: 2300,
          borderRadius: 178,
          background: "#0b0b0d",
          boxShadow: "inset 0 0 0 5px #55555a, inset 0 0 0 9px #1c1c1f, 0 40px 90px #0007",
        }}
      >
        {[
          [-10, 330, 84],
          [-10, 480, 150],
          [-10, 660, 150],
          [w + bezel * 2, 520, 240],
        ].map(([x, y, h]) => (
          <div
            key={y}
            style={{
              position: "absolute",
              left: x,
              top: y,
              width: 10,
              height: h,
              background: "#3a3a3e",
              borderRadius: 4,
            }}
          />
        ))}
        <div
          style={{
            position: "absolute",
            inset: bezel,
            borderRadius: 154,
            overflow: "hidden",
            background: brand.dark ? color.night : "#fff",
          }}
        >
          <Img
            src={file("phone.png")}
            style={{ position: "absolute", left: 0, top: BAR * PT, width: w, maxWidth: "none" }}
          />
          <div style={{ ...text(17 * PT, ink, 600), position: "absolute", left: 52 * PT, top: 22 * PT }}>9:41</div>
          <div
            style={{
              position: "absolute",
              left: w / 2 - 62 * PT,
              top: 12 * PT,
              width: 124 * PT,
              height: 36 * PT,
              borderRadius: 60,
              background: "#000",
            }}
          />
          <svg
            width={72 * PT}
            height={13 * PT}
            viewBox="0 0 72 13"
            style={{ position: "absolute", right: 34 * PT, top: 23 * PT }}
            fill={ink}
          >
            {[0, 1, 2, 3].map((i) => (
              <rect key={i} x={i * 4.8} y={9 - i * 3} width="3.2" height={4 + i * 3} rx="1" />
            ))}
            <path d="M24.5 4.4a10.5 10.5 0 0 1 14.5 0l-1.5 1.6a8.3 8.3 0 0 0-11.5 0zM27.3 7.4a6.4 6.4 0 0 1 8.9 0l-4.4 4.8z" />
            <rect x="44.5" y=".5" width="23" height="12" rx="3.8" fill="none" stroke={ink} strokeOpacity=".4" />
            <rect x="46" y="2" width="20" height="9" rx="2.4" />
            <path d="M69 4.5v4c1-.3 1.6-1.1 1.6-2s-.6-1.7-1.6-2z" opacity=".45" />
          </svg>
        </div>
      </div>
    </Fill>
  );
};

export const Closeup = ({ f, len }: SceneProps) => (
  <Fill bg={color.accent}>
    <AbsoluteFill style={{ perspective: 1600 }}>
      <Img
        src={file(brand.closeup)}
        style={{
          position: "absolute",
          left: -260,
          top: -240,
          width: 2440,
          maxWidth: "none",
          transform: `rotateX(24deg) rotateZ(-9deg) scale(${1.12 + (0.05 * f) / len})`,
          filter: `grayscale(1) ${brand.dark ? "invert(1) " : ""}contrast(1.15)`,
        }}
      />
    </AbsoluteFill>
    <AbsoluteFill style={{ background: color.accent, mixBlendMode: "multiply" }} />
    <At>
      <div style={{ width: 300, height: 300, borderRadius: 68, background: color.accent }} />
    </At>
  </Fill>
);

export const Laptop = () => {
  const [w, h, x0, y0] = [1330, 850, CX - 665, 92];
  const inner = w - 300;
  return (
    <Fill bg={color.night}>
      <div
        style={{
          position: "absolute",
          left: x0 - 22,
          top: y0 - 22,
          width: w + 44,
          height: h + 36,
          borderRadius: "46px 46px 0 0",
          background: "#030304",
          boxShadow: "inset 0 0 0 3px #6e6e74, 0 0 0 1px #000",
        }}
      />
      <div
        style={{
          position: "absolute",
          left: x0,
          top: y0,
          width: w,
          height: h,
          borderRadius: "26px 26px 0 0",
          overflow: "hidden",
        }}
      >
        <Hills />
        <div
          style={{
            ...text(19, "#fff"),
            position: "absolute",
            inset: "0 0 auto",
            height: 38,
            padding: "0 26px",
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            background: "#ffffff29",
          }}
        >
          <span style={{ display: "flex", gap: 24 }}>
            <b>{brand.name}</b>
            <span>File</span>
            <span>Edit</span>
            <span>View</span>
          </span>
          <span>9:41</span>
        </div>
        <div
          style={{
            position: "absolute",
            left: w / 2 - 90,
            top: 0,
            width: 180,
            height: 36,
            borderRadius: "0 0 16px 16px",
            background: "#030304",
          }}
        />
        <div
          style={{
            position: "absolute",
            left: 150,
            top: 72,
            width: inner,
            height: 740,
            borderRadius: 24,
            overflow: "hidden",
            background: "#fff",
            boxShadow: "0 0 0 1px #0003, 0 34px 70px #0000008c",
          }}
        >
          <div
            style={{
              height: 56,
              display: "flex",
              alignItems: "center",
              gap: 11,
              padding: "0 22px",
              background: "#f0f0f2",
            }}
          >
            {lights.map((k) => (
              <span key={k} style={{ width: 16, height: 16, borderRadius: 8, background: k }} />
            ))}
            <span
              style={{
                ...text(20, color.muted),
                margin: "0 auto",
                padding: "9px 90px",
                borderRadius: 10,
                background: "#fff",
                transform: "translateX(-35px)",
              }}
            >
              {brand.domain}
            </span>
          </div>
          <Split
            size={70}
            room={inner - 120}
            ink={color.ink}
            style={{ position: "absolute", top: 106, width: "100%", textAlign: "center", lineHeight: 1.12 }}
            second={color.onIsWhite ? color.accent : color.dark}
          />
          <Img
            src={file(brand.screen)}
            style={{
              position: "absolute",
              left: 90,
              top: 470,
              width: inner - 180,
              maxWidth: "none",
              borderRadius: 14,
              boxShadow: "0 0 0 1px #e5e5e5",
            }}
          />
        </div>
      </div>
      <div
        style={{
          position: "absolute",
          left: 145,
          top: y0 + h,
          width: 1630,
          height: 46,
          borderRadius: "4px 4px 40px 40px",
          background: "linear-gradient(#d9d9dd, #8e8e94 45%, #4a4a4f)",
          boxShadow: "inset 0 2px 0 #fff",
        }}
      >
        <div
          style={{ margin: "0 auto", width: 250, height: 20, borderRadius: "0 0 16px 16px", background: "#77777d" }}
        />
      </div>
    </Fill>
  );
};
