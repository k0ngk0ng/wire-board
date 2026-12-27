import React from "react";
import { createRoot } from "react-dom/client";
import game from "./games/SOURCE_ID/web/module";
import catalog from "./games/SOURCE_ID/web/catalog";
import "./web/src/ui/theme.css";

const root = createRoot(document.getElementById("board")!);
const files = JSON.parse(document.getElementById("files")!.textContent!);
const local = (src: string) => files[src] ?? src;
const attr = Element.prototype.setAttribute;
Element.prototype.setAttribute = function (name, value) {
  attr.call(
    this,
    name,
    name === "src" || name === "poster" || name === "href"
      ? local(value)
      : value,
  );
};
const attrNS = Element.prototype.setAttributeNS;
Element.prototype.setAttributeNS = function (ns, name, value) {
  attrNS.call(
    this,
    ns,
    name,
    name === "xlink:href" || name === "href" ? local(value) : value,
  );
};
const image = Object.getOwnPropertyDescriptor(
  HTMLImageElement.prototype,
  "src",
)!;
Object.defineProperty(HTMLImageElement.prototype, "src", {
  ...image,
  set(value) {
    image.set!.call(this, local(value));
  },
});
const assetStyle = Object.getOwnPropertyDescriptor(
  CSSStyleDeclaration.prototype,
  "backgroundImage",
);
if (assetStyle?.set)
  Object.defineProperty(CSSStyleDeclaration.prototype, "backgroundImage", {
    ...assetStyle,
    set(value) {
      assetStyle.set!.call(
        this,
        String(value).replace(
          /url\(["']?([^"')]+)["']?\)/g,
          (_, name) => "url(" + local(name) + ")",
        ),
      );
    },
  });
const pass = (message: object) => parent.postMessage(message, "*");
const notify = (reason: unknown) =>
  pass({ type: "error", message: String(reason).slice(0, 200) });
window.addEventListener("error", (event) => notify(event.message));
window.addEventListener("unhandledrejection", (event) => notify(event.reason));
const tracks = new Map<string, HTMLAudioElement>();
let muted = true;
const play = async (sources: string[], key?: string) => {
  if (muted) return false;
  const path = sources.find((p) => files[p]);
  if (!path) return false;
  const item = new Audio(files[path]);
  if (key) {
    tracks.get(key)?.pause();
    tracks.set(key, item);
  }
  try {
    await item.play();
    return true;
  } catch {
    return false;
  }
};
const audio = new Proxy(
  {
    play,
    playWithFallback: play,
    prepare: async (s: string[]) => s.some((p) => !!files[p]),
    track: (k: string, s: string[]) => play(s, k),
    stop: () => {
      for (const track of tracks.values()) track.pause();
      tracks.clear();
    },
  },
  {
    get(target, key) {
      return Reflect.get(target, key) ?? (() => false);
    },
  },
);
let reported = -1;
function Mounted() {
  React.useLayoutEffect(() => {
    const board = document.getElementById("board");
    if (reported === current || !board?.firstElementChild) return;
    const version = current;
    reported = version;
    void Promise.all(
      Array.from(board.querySelectorAll("img"))
        .filter((img) => img.src)
        .map((img) => img.decode()),
    ).then(
      () => {
        if (current === version) pass({ type: "drawn" });
      },
      (reason) => {
        if (current === version) notify(reason);
      },
    );
  });
  return null;
}
const Board = game.Board;
const Rules = game.Rules;
let current = 0;
const act = async (action: unknown) => {
  pass({ type: "action", version: current, action });
};
if (window !== parent) {
  window.addEventListener("message", ({ source, data }) => {
    if (source !== parent || data?.type !== "room" || !data.room) return;
    current = data.room.version;
    muted = !data.sound;
    if (muted) audio.stop();
    const props = {
      room: data.room,
      data: data.room.game?.data,
      act,
      busy: !!data.busy,
      command: async () => {
        throw Error("不支持此操作");
      },
      assets: "",
      sound: !muted,
      audioEnabled: !muted,
      audio,
      clock: { ...data.clock, receivedAt: performance.now() },
      onReady: () => pass({ type: "drawn" }),
      onLoadError: notify,
    };
    root.render(
      <>
        {data.rules && Rules ? <Rules {...props} /> : <Board {...props} />}
        <Mounted />
      </>,
    );
  });
  pass({
    type: "ready",
    module: {
      id: game.id,
      name: game.name,
      min: game.minPlayers,
      max: game.maxPlayers,
      catalog: catalog.id,
      hasBoard: !!Board,
      hasRules: !!Rules,
      bots: !!game.supportsBots,
    },
  });
}
