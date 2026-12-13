import portraits from "../assets/character-portraits.png";
import { characters } from "./labels";
import type { NetworkView } from "./types";
import type { RuntimeView } from "./wasm";

const accents = ["#58e3e7", "#ff9875", "#b6a0ff", "#ffd76d"];
const clamp = (value: number) => Math.min(223, Math.max(0, value));
export class FightHUD {
  readonly canvas = document.createElement("canvas");
  private context: CanvasRenderingContext2D;
  private portraits = document.createElement("canvas");
  private stamp = "";
  constructor() {
    this.canvas.width = 1280;
    this.canvas.height = 192;
    const context = this.canvas.getContext("2d");
    if (!context) throw Error("画面初始化失败");
    this.context = context;
  }
  async ready(enhance: (packed: HTMLCanvasElement) => HTMLCanvasElement) {
    const source = new Image();
    source.crossOrigin = "anonymous";
    source.src = portraits;
    await source.decode();
    const packed = document.createElement("canvas");
    packed.width = 320;
    packed.height = 224;
    const sheet = packed.getContext("2d");
    const atlas = this.portraits.getContext("2d");
    if (!sheet || !atlas) throw Error("头像初始化失败");
    this.portraits.width = characters.length * 128;
    this.portraits.height = 128;
    const clips = characters.map((_, i) => [
      4 + (i % 8) * 40,
      4 + Math.floor(i / 8) * 40,
    ]);
    clips.forEach(([x, y], i) =>
      sheet.drawImage(source, i * 32, 0, 32, 32, x, y, 32, 32),
    );
    const image = enhance(packed);
    clips.forEach(([x, y], i) =>
      atlas.drawImage(image, x * 4, y * 4, 128, 128, i * 128, 0, 128, 128),
    );
  }
  resize(scale: number) {
    this.canvas.width = 320 * scale;
    this.canvas.height = 48 * scale;
    this.context.setTransform(scale / 4, 0, 0, scale / 4, 0, 0);
    this.stamp = "";
  }
  draw(current: RuntimeView, authority: NetworkView) {
    const { characters: ids, teamBattle, oneVsThree } = authority.options;
    const players = current.players;
    const count = ids.length;
    const signature = players
      .map((player, i) =>
        [
          player.active,
          player.health,
          player.energy,
          authority.inputs[i].automated,
        ].join("/"),
      )
      .join("|");
    if (signature === this.stamp) return false;
    this.stamp = signature;
    const ctx = this.context;
    const shade = ctx.createLinearGradient(0, 0, 0, 192);
    shade.addColorStop(0, "#080f1b");
    shade.addColorStop(1, "#15253a");
    ctx.fillStyle = shade;
    ctx.fillRect(0, 0, 1280, 192);
    ctx.textBaseline = "middle";
    const slotWidth = 1280 / count;
    players.forEach((p, i) => {
      const accent =
        accents[teamBattle ? (i < (oneVsThree ? 1 : 2) ? 0 : 1) : i];
      const compact = count >= 3;
      const mirrored = count === 2 && i === 1;
      const left = Math.round(i * slotWidth);
      const width = Math.floor(slotWidth);
      const hp = clamp(p.health),
        sp = clamp(p.energy);
      ctx.save();
      ctx.translate(left, 0);
      if (i > 0) {
        ctx.fillStyle = "#324358";
        ctx.fillRect(0, 18, 2, 152);
      }
      const portraitSize = compact ? 80 : 126;
      const px = mirrored ? width - portraitSize - 24 : compact ? 15 : 24;
      const py = compact ? 15 : 32;
      ctx.fillStyle = accent;
      ctx.fillRect(px - 3, py - 3, portraitSize + 6, portraitSize + 6);
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(
        this.portraits,
        ids[i] * 128,
        0,
        128,
        128,
        px,
        py,
        portraitSize,
        portraitSize,
      );
      const barX = compact ? 14 : mirrored ? 24 : 172;
      const barWidth = compact ? width - 28 : width - 196;
      const nameX = compact ? 112 : barX;
      const tag = authority.inputs[i].automated
        ? "CPU " + (i + 1)
        : "P" + (i + 1);
      ctx.fillStyle = accent;
      ctx.font = "bold 28px system-ui";
      ctx.fillText(tag, nameX, compact ? 33 : 50);
      ctx.fillStyle = "#fff9e8";
      ctx.font = "900 36px system-ui";
      ctx.fillText(
        characters[ids[i]],
        compact ? nameX : nameX + 108,
        compact ? 77 : 50,
        compact ? width - nameX - 10 : 220,
      );
      ctx.textAlign = "right";
      ctx.fillStyle = "#f4f8ff";
      ctx.font = "bold 34px system-ui";
      ctx.fillText(String(hp), barX + barWidth, compact ? 33 : 50);
      const bar = (
        value: number,
        y: number,
        height: number,
        colors: string[],
      ) => {
        const length = Math.round((value * barWidth) / 223);
        ctx.fillStyle = "#040910";
        ctx.fillRect(barX - 2, y - 2, barWidth + 4, height + 4);
        ctx.fillStyle = "#3b3440";
        ctx.fillRect(barX, y, barWidth, height);
        const gradient = ctx.createLinearGradient(0, y, 0, y + height);
        gradient.addColorStop(0, colors[0]);
        gradient.addColorStop(1, colors[1]);
        ctx.fillStyle = gradient;
        ctx.fillRect(
          barX + (mirrored ? barWidth - length : 0),
          y,
          length,
          height,
        );
        ctx.fillStyle = "#ffffff75";
        ctx.fillRect(barX + (mirrored ? barWidth - length : 0), y, length, 3);
      };
      bar(
        hp,
        compact ? 114 : 88,
        compact ? 28 : 34,
        hp <= 48 ? ["#ff987a", "#e3384d"] : ["#fff18e", "#e99a32"],
      );
      bar(
        sp,
        compact ? 151 : 132,
        compact ? 17 : 22,
        sp >= 200 ? ["#98ffef", "#26dfcd"] : ["#8ae8ff", "#3a9adc"],
      );
      if (!p.active || !hp) {
        ctx.fillStyle = "#09121c99";
        ctx.fillRect(1, 0, width - 2, 192);
      }
      ctx.fillStyle = accent;
      ctx.fillRect(4, 186, width - 8, 5);
      ctx.restore();
    });
    return true;
  }
}
