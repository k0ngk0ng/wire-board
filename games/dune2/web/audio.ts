import type { GameAudioPort } from "../../../web/src/game-api/module";
import { contains, type View } from "./state";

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
  "music",
  "battle",
] as const;
type Clip = (typeof clips)[number];
const source = (name: Clip) => "/dune2/audio/" + name + ".flac";
export const sounds = clips.map(source);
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
  gas: "gas",
  worm: "worm",
  destroy: "destroy",
  explosion: "explosion",
  build: "placement",
  trained: "building",
  fremen: "placement",
  frigate: "placement",
};
export class Soundscape {
  port?: GameAudioPort;
  last?: View;
  battleUntil = 0;
  noticeUntil = 0;
  serial = 0;
  song = "";
  active = false;
  constructor(public epoch: string) {}
  cue(name: Clip, voice = false) {
    if (!this.active || !this.port || document.hidden) return;
    const playbackID = this.epoch + "-" + ++this.serial;
    if (voice)
      void this.port
        .effect("dune-voice", [source(name)], { playbackID, reuseLoaded: true })
        .catch(() => false);
    else
      void this.port
        .transient("dune-" + name, [source(name)], { playbackID, volume: 0.55 })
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
    if (first && data.tick > first.tick && data.tick - first.tick <= 3) {
      const played = new Set<Clip>();
      let alert: Clip | undefined;
      for (const e of data.effects) {
        const clip = noises[e.kind];
        if (clip && !played.has(clip) && played.size < 4) {
          this.cue(clip);
          played.add(clip);
        }
        if (weapons[e.kind] || e.kind === "missile")
          this.battleUntil = data.tick + 320;
        if (e.kind === "missile") alert = "death-hand";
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
    const song = data.tick < this.battleUntil ? "battle" : "music";
    if (song !== this.song) {
      this.song = song;
      void port
        .music([source(song)], {
          playbackID: this.epoch + "-" + song + "-" + ++this.serial,
          volume: 0.48,
          loop: true,
        })
        .catch(() => false);
    }
  }
}
