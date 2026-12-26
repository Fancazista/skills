import { Hills, LogoTile, type SceneProps, Tile } from "../components/primitives";
import { At, CX, CY, Fill, HALF, middle, text, type } from "../components/ui";
import { brand, color, fit, tile } from "../lib/brand";

export const List = ({ f, len }: SceneProps) => {
  const own = { title: brand.name, text: brand.domain, icon: "" };
  const x = CX + Math.max(HALF, 68) + 50;
  return (
    <Fill bg={color.panel}>
      <div
        style={{
          position: "absolute",
          left: CX - Math.max(HALF, 68) - 42,
          top: CY - 116,
          width: 1080,
          height: 232,
          borderRadius: 38,
          background: "#ffffff12",
        }}
      />
      {[...brand.rows.slice(0, 2), own, ...brand.rows.slice(2)].map((row, i) => {
        const y = CY + (i - 2) * 222 + (i === 2 ? 0 : 8 - (8 * f) / len);
        return (
          <div key={i}>
            {row.icon && (
              <At y={y}>
                <Tile icon={row.icon} size={row.icon.includes(".") ? 176 : 136} {...tile(i > 2 ? i - 1 : i)} />
              </At>
            )}
            <div style={{ ...middle, left: x, top: y, display: "grid", gap: 20 }}>
              <span style={text(50, "#fff", 600)}>{row.title}</span>
              <span style={text(fit(row.text, 36, 1880 - x, brand.fonts.body, 500), "#98989f")}>{row.text}</span>
            </div>
          </div>
        );
      })}
    </Fill>
  );
};

export const Dock = () => (
  <Fill bg={color.deep}>
    <Hills zoom={1.25} blur={26} />
    <div
      style={{
        position: "absolute",
        left: 66,
        right: 66,
        top: CY - 168,
        height: 372,
        borderRadius: 92,
        background: "#ffffff45",
        boxShadow: "inset 0 0 0 3px #ffffff8c, 0 30px 80px #0006",
      }}
    />
    {[...brand.icons.slice(0, 3), "", ...brand.icons.slice(3, 6)].map((icon, i) => (
      <At key={i} x={CX + (i - 3) * 246}>
        {icon ? (
          <Tile
            icon={icon}
            size={icon.includes(".") ? 226 : 200}
            {...(i % 2 ? { bg: "#fff", ink: color.dark } : tile(i / 2))}
            style={{ boxShadow: "0 12px 28px #0004" }}
          />
        ) : (
          <LogoTile />
        )}
      </At>
    ))}
    <div
      style={{
        position: "absolute",
        left: CX - 7,
        top: CY + 162,
        width: 14,
        height: 14,
        borderRadius: 7,
        background: color.darkest,
      }}
    />
    <At
      y={CY - 268}
      style={{
        ...type(fit(brand.name, 62, 900), color.ink),
        padding: "36px 56px",
        borderRadius: 40,
        background: "#fff",
      }}
    >
      {brand.name}
    </At>
    <div
      style={{
        position: "absolute",
        left: CX - 20,
        top: CY - 202,
        borderLeft: "20px solid #0000",
        borderRight: "20px solid #0000",
        borderTop: "22px solid #fff",
      }}
    />
  </Fill>
);
