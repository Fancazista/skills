import { Img, random } from "remotion";
import { Frame, Hills, ripple, type SceneProps, Split, TILE, Tile } from "../components/primitives";
import { At, CX, CY, Fill, HALF, LEFT, Mark, middle, text, type } from "../components/ui";
import { brand, color, file, fit, tile, widthOf } from "../lib/brand";
import { progress, travel } from "../lib/motion";
import { CARDS_DARK } from "../timeline";

const { ratio } = brand.logo;
const CARD = { w: 252, h: 336, gap: 14 };
const NAME_GAP = 36;

const skins = (i: number) => [{ bg: color.pale, ink: color.deep }, tile(i), { bg: color.dark, ink: color.soft }];
const nameSize = () => fit(brand.name, 132, 1300);

export const slide = (f: number) => travel(f, 2, 26) * ((widthOf(brand.name, nameSize()) * 0.97 + NAME_GAP) / 2);

export const Tagline = ({ f, g }: SceneProps) => (
  <Fill bg="#0b0b0d">
    <svg width="1920" height="1080" fill="#fff">
      {Array.from({ length: 48 * 27 }, (_, i) => {
        const [x, y] = [(i % 48) * 40 + 12, Math.floor(i / 48) * 40 + 12];
        return (
          <rect
            key={i}
            x={x}
            y={y}
            width="16"
            height="16"
            rx="3"
            opacity={0.022 + 0.05 * Math.max(0, Math.sin(x / 260 + y / 190 - g / 14))}
          />
        );
      })}
    </svg>
    <div style={{ ...type(fit(brand.name, 122, 1860 - CX - HALF - 42)), ...middle, left: CX + HALF + 42, top: CY }}>
      {brand.name}
    </div>
    <Split
      size={66}
      room={1880 - LEFT}
      ink="#fff"
      style={{ position: "absolute", left: LEFT, top: 706, lineHeight: 1.5, opacity: progress(f, -6, 14) }}
    />
  </Fill>
);

export const Cards = ({ f }: SceneProps) => {
  const dark = f >= CARDS_DARK;
  return (
    <Fill bg={dark ? color.night : color.deep}>
      {[-1, 0, 1].map((r) =>
        Array.from({ length: 13 }, (_, i) => {
          const k = i - 6;
          const centre = r === 0 && k === 0;
          const x = CX + (k + (r ? 0.5 : 0)) * (CARD.w + CARD.gap) + (centre ? 0 : f * 3 - 20);
          const y = CY + r * (CARD.h + CARD.gap);
          const roll = random(`${r}${i}${Math.floor(f / 4)}`);
          const skin = centre
            ? { bg: dark ? "#151517" : color.accent, ink: dark ? "#55555a" : color.dark }
            : skins(i)[Math.floor(roll * 3)];
          if (r === 0 && !centre && Math.abs(x - CX) < CARD.w * 0.9) return null;
          if (dark && !centre && roll > 0.42) {
            return roll > 0.78 ? null : (
              <At key={`${r}${i}`} x={x} y={y}>
                {roll > 0.6 ? (
                  ripple(roll > 0.7 ? color.bright : "#77777d", 200)
                ) : (
                  <span
                    style={{
                      ...text(fit(brand.words[i % 4], 42, 190), color.night, 600),
                      padding: "12px 24px",
                      background: roll > 0.5 ? color.bright : "#8e8e93",
                    }}
                  >
                    {brand.words[i % 4]}
                  </span>
                )}
              </At>
            );
          }
          return (
            <At
              key={`${r}${i}`}
              x={x}
              y={y}
              style={{
                width: CARD.w,
                height: CARD.h,
                borderRadius: 18,
                background: skin.bg,
                boxShadow: `inset 0 0 0 8px ${skin.bg}, inset 0 0 0 11px ${skin.ink}66`,
              }}
            >
              <div
                style={{
                  ...text(22, skin.ink, 600),
                  display: "flex",
                  justifyContent: "space-between",
                  padding: "26px 28px 0",
                }}
              >
                <span>{brand.name}</span>
                <span>{String(((i * 3 + r + 1) % 11) + 1).padStart(2, "0")}</span>
              </div>
              {!centre && (
                <Tile
                  icon={brand.icons[(i * 2 + r + 1) % brand.icons.length]}
                  size={184}
                  bg="none"
                  ink={skin.ink}
                  style={{ margin: "14px auto 0", boxShadow: "none" }}
                />
              )}
              <div style={{ position: "absolute", left: 28, bottom: 24 }}>{ripple(skin.ink, CARD.w - 56)}</div>
            </At>
          );
        }),
      )}
    </Fill>
  );
};

export const Strips = ({ f }: SceneProps) => {
  const run = 620 * (1 - progress(f, 0, 34));
  const smear = Math.min(14, run / 24);
  const shots = brand.shots.map((s) => (
    <Frame key={s} bg="#fff">
      <Img src={file(s)} style={{ width: "100%", maxWidth: "none" }} />
    </Frame>
  ));
  const poster = (
    <Frame key="logo" bg={color.deep}>
      <Hills />
      <At x={300} y={195}>
        <Mark size={Math.min(200, 300 / ratio)} on="accent" />
      </At>
    </Frame>
  );
  const reel = [...shots.slice(0, 2), poster, ...shots.slice(2)];
  const long = Array.from({ length: 10 }, (_, i) => i);
  return (
    <Fill bg={color.accent}>
      <svg width="0" height="0">
        <filter id="smear" x="-5%" width="110%">
          <feGaussianBlur stdDeviation={`${smear.toFixed(1)} 0`} />
        </filter>
      </svg>
      {[-1, 1].map((side) => (
        <div
          key={side}
          style={{
            position: "absolute",
            top: side < 0 ? -34 : 774,
            left: side < 0 ? -420 - run - f : -760 + run + f,
            display: "flex",
            gap: TILE.gap,
            filter: smear > 0.4 ? "url(#smear)" : undefined,
          }}
        >
          {long.map((i) => (
            <div key={i} style={{ display: "contents" }}>
              {reel[(i + (side < 0 ? 0 : 2)) % reel.length]}
            </div>
          ))}
        </div>
      ))}
      <At y={CY + 150} style={type(fit(brand.headline, 84, 1780), color.on)}>
        {brand.headline}
      </At>
    </Fill>
  );
};

export const Name = ({ f }: SceneProps) => (
  <Fill bg={color.night}>
    <div
      style={{
        ...type(nameSize()),
        ...middle,
        lineHeight: 1.4,
        paddingRight: 12,
        left: CX + HALF + NAME_GAP - slide(f),
        top: CY,
        clipPath: `inset(0 ${(1 - travel(f, 2, 26)) * 100}% 0 0)`,
      }}
    >
      {brand.name}
    </div>
    <At
      y={CY + 166}
      style={{
        ...text(fit(brand.footer, 48, 1500, brand.fonts.body, 500), color.bright),
        opacity: progress(f, 26, 20),
      }}
    >
      {brand.footer}
    </At>
  </Fill>
);
