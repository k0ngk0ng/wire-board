import type { GameAudioPort } from "../../../web/src/game-api/module";
import { assetPath, contains, type View, type MapId } from "./state";

const clips = [
  "target",
  "menu",
  "select",
  "invalid",
  "building",
  "placement",
  "rifle",
  "machinegun",
  "cannon",
  "rocket",
  "sonic",
  "missile",
  "gas",
  "worm",
  "explosion",
  "destroy",
  "complete",
  "approach",
  "under-attack",
  "death-hand",
  "yes-sir",
  "acknowledged",
  "moving-out",
  "reporting",
  "countdown",
  "spending",
  "earning",
  "drop",
  "heavy",
  "multi",
  "dud",
  "scream",
  "music",
  "turbulence",
  "command",
  "trenching",
  "lego",
] as const;
type Clip = (typeof clips)[number];
const source = (name: Clip) => "/dune2/audio/" + name + ".flac";
const rotation: Record<number, Clip> = {
  1: "music",
  2: "trenching",
  3: "command",
  4: "lego",
  10: "turbulence",
};
export const sounds = (_map?: MapId) => clips.map(source);
const weapons: Record<string, Clip> = {
  tank: "cannon",
  siege: "cannon",
  devastator: "cannon",
  turret: "cannon",
  rocket: "rocket",
  launcher: "rocket",
  deviator: "rocket",
  sonic: "sonic",
  thopter: "missile",
  infantry: "rifle",
  soldier: "rifle",
  troopers: "machinegun",
  trooper: "machinegun",
  quad: "machinegun",
  trike: "machinegun",
  raider: "machinegun",
};
const noises: Record<string, Clip> = {
  ...weapons,
  missile: "missile",
  worm: "worm",
  destroy: "destroy",
  explosion: "heavy",
  miss: "dud",
  dispatch: "drop",
  lift: "drop",
  build: "placement",
  trained: "building",
  impact: "explosion",
  gas: "gas",
  fremen: "placement",
  frigate: "placement",
};
export class Soundscape {
  port?: GameAudioPort;
  last?: View;
  noticeUntil = 0;
  serial = 0;
  song = "";
  active = false;
  constructor(
    public epoch: string,
    private assets = "",
  ) {}
  private files(name: Clip) {
    return [assetPath(this.assets, source(name))];
  }
  cue(name: Clip, voice = false) {
    if (!this.active || !this.port || document.hidden) return;
    const playbackID = this.epoch + "-" + ++this.serial;
    if (voice)
      void this.port
        .effect("dune-voice", this.files(name), {
          playbackID,
          reuseLoaded: true,
        })
        .catch(() => false);
    else
      void this.port
        .transient("dune-" + name, this.files(name), {
          playbackID,
          volume: 0.55,
        })
        .catch(() => false);
  }
  stop() {
    this.active = false;
    this.port?.stop();
    this.song = "";
    this.last = undefined;
  }
  update(port: GameAudioPort, enabled: boolean, seat: number, data: View) {
    if (!enabled || document.hidden) {
      if (this.active) this.stop();
      return;
    }
    this.port = port;
    this.active = true;
    const first = this.last;
    this.last = data;
    if (first === data) return;
    if (first && data.tick >= first.tick && data.tick - first.tick <= 3) {
      const previous = first.players[seat];
      const player = data.players[seat];
      if (player && previous) {
        if (player.credits > previous.credits) this.cue("earning");
        else if (player.credits < previous.credits) this.cue("spending");
        if (
          data.units.some(
            (u) =>
              u.owner === seat &&
              u.time === 1 &&
              first.units.some((b) => b.id === u.id && (b.time ?? 0) > 1),
          )
        )
          this.cue("countdown");
      }
      const played = new Set<Clip>();
      let alert: Clip | undefined;
      for (const e of data.effects) {
        if (e.id <= (first.eventID ?? 0) || data.tick - e.tick > 3) continue;
        let clip = e.missile
          ? "missile"
          : e.kind === "rocket" && e.ammo === 23
            ? noises.turret
            : noises[e.kind];
        if (e.kind === "destroy") {
          const lost = first.units.find(
            (u) => u.owner === e.owner && contains(u, e.to),
          );
          if (
            lost &&
            ["soldier", "trooper", "infantry", "troopers", "saboteur"].includes(
              lost.kind,
            )
          )
            clip = "scream";
          else if (
            lost &&
            [
              "yard",
              "refinery",
              "palace",
              "heavy",
              "light",
              "starport",
            ].includes(lost.kind)
          )
            clip = "multi";
        }
        if (clip && !played.has(clip) && played.size < 4) {
          this.cue(clip);
          played.add(clip);
        }
        if (e.kind === "missile" || e.kind === "warning") alert = "death-hand";
        else if (
          e.owner === seat &&
          (e.kind === "build" || e.kind === "trained")
        )
          alert ??= "complete";
        else if (
          e.owner !== seat &&
          e.flight &&
          data.units.some((u) => u.owner === seat && contains(u, e.to))
        )
          alert ??= "under-attack";
      }
      if (
        !alert &&
        seat >= 0 &&
        !first.units.some((u) => u.owner !== seat) &&
        data.units.some((u) => u.owner !== seat)
      )
        alert = "approach";
      if (
        alert &&
        (data.tick >= this.noticeUntil ||
          alert === "death-hand" ||
          alert === "complete")
      ) {
        this.cue(alert, true);
        this.noticeUntil = data.tick + 50;
      }
    }
    const since = data.music?.since ?? 0;
    const song =
      rotation[data.music?.driver ?? 0] ??
      (data.map === "arrakis17" ? "command" : "trenching");
    const offset = Math.max(0, data.tick - since) * 160;
    const current = song + "-" + since;
    if (current !== this.song) {
      this.song = current;
      void port
        .music(this.files(song), {
          playbackID: this.epoch + "-" + song + "-" + ++this.serial,
          volume: 0.48,
          loop: false,
          startOffset: offset / 1000,
        })
        .catch(() => false);
    }
  }
}
