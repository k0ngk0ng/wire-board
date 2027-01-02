import { useEffect, useMemo, useRef, useState } from "react";
import { gamepadKey, readGamepads } from "../controllers/gamepad";
import type { ControllerProfile } from "../controllers/input";
import {
  attachStudioFrame,
  type StudioFrameController,
  type StudioFrameState,
} from "../studio/frame-host";
import type {
  BoardProps,
  GameClock,
  GameRoom,
  PreparationProps,
} from "./module";

export type PublishedGame = {
  original?: boolean;
  realtime?: boolean;
  prediction?: boolean;
  preparation?: boolean;
  frameHash?: string;
  frameSize?: number;
  coverDigest?: string;
  kind: string;
  digest: string;
  meta: {
    id: string;
    source: string;
    title: string;
    description: string;
    cover?: string;
    version: string;
    players: number[];
    guide: string;
    options: Record<string, unknown>;
  };
};

type FrameProps = {
  frameHash?: string;
  frameSize?: number;
  digest: string;
  room: GameRoom;
  busy: boolean;
  sound: boolean;
  clock: GameClock;
  act?: BoardProps["act"];
  preparation?: Pick<PreparationProps, "host" | "options" | "prepare">;
  realtime?: boolean;
  prediction?: boolean;
  inputWindow?: number;
  controllerBindings?: BoardProps["controllerBindings"];
  onReady?: BoardProps["onReady"];
  onLoadError?: BoardProps["onLoadError"];
};

type StudioBindings = NonNullable<BoardProps["controllerBindings"]> &
  Partial<Pick<ControllerProfile, "turboHz" | "gamepadDevice" | "gamepads">>;

function visibleBindings(
  profile: StudioBindings | undefined,
  realtime: boolean,
) {
  if (!profile) return undefined;
  const { keyboard, keyboardAlt, gamepads, gamepadDevice, turboHz } = profile;
  const bindings: StudioBindings = { keyboard, keyboardAlt };
  if (!realtime) return bindings;
  if (turboHz !== undefined) bindings.turboHz = turboHz;
  if (!gamepads && !gamepadDevice) return bindings;
  if (gamepadDevice) bindings.gamepadDevice = "none";
  if (gamepadDevice === "none") return bindings;
  for (const pad of readGamepads().pads) {
    const key = gamepadKey(pad);
    if (gamepadDevice && key !== gamepadDevice) continue;
    if (gamepadDevice) bindings.gamepadDevice = key;
    if (gamepads?.[key]) (bindings.gamepads ??= {})[key] = gamepads[key];
  }
  return bindings;
}

export function StudioFrame(props: FrameProps) {
  const node = useRef<HTMLIFrameElement>(null);
  const host = useRef<StudioFrameController | undefined>(undefined);
  const [deviceChange, updateDevices] = useState(0);
  const physical =
    !!props.realtime && !props.preparation && !!props.controllerBindings;
  useEffect(() => {
    if (!physical) return;
    const changed = () => updateDevices((n) => n + 1);
    window.addEventListener("gamepadconnected", changed);
    window.addEventListener("gamepaddisconnected", changed);
    return () => {
      window.removeEventListener("gamepadconnected", changed);
      window.removeEventListener("gamepaddisconnected", changed);
    };
  }, [physical]);
  const profile = useMemo(
    () => visibleBindings(props.controllerBindings, physical),
    [props.controllerBindings, physical, deviceChange],
  );
  const [error, show] = useState("");
  const [height, setHeight] = useState(320);
  const buildState = (): StudioFrameState => ({
    ...props,
    controllerBindings: profile,
    onHeight: setHeight,
    onLoadError: (reason) => {
      show(reason);
      props.onLoadError?.(reason);
    },
  });
  const latest = useRef<StudioFrameState>(buildState());
  latest.current = buildState();

  useEffect(() => {
    const frame = node.current;
    if (!frame || !/^[a-f0-9]{64}$/.test(props.digest)) return;
    const controller = attachStudioFrame(frame, latest.current);
    host.current = controller;
    return () => {
      controller.destroy();
      if (host.current === controller) host.current = undefined;
    };
  }, [props.digest, props.frameHash, props.frameSize]);

  useEffect(() => {
    host.current?.update(latest.current);
  }, [
    props.room,
    props.busy,
    props.sound,
    props.clock,
    props.inputWindow,
    profile,
    props.preparation,
  ]);

  return (
    <>
      {error && <p role="alert">{error}</p>}
      <iframe
        ref={node}
        data-studio-frame
        data-game-focus={(props.realtime && !props.preparation) || undefined}
        data-studio-realtime={
          (props.realtime && !props.preparation) || undefined
        }
        title={props.preparation ? "游戏准备选项" : "游戏运行窗口"}
        allow={props.realtime && !props.preparation ? "gamepad *" : undefined}
        sandbox="allow-scripts"
        referrerPolicy="no-referrer"
        style={{
          width: "100%",
          height: props.preparation
            ? height
            : props.realtime
              ? "var(--game-viewport-height, 82dvh)"
              : "min(82dvh,940px)",
          minHeight: props.preparation
            ? 0
            : props.realtime
              ? "var(--studio-play-minimum, 0px)"
              : "320px",
          border: 0,
          display: "block",
        }}
      />
    </>
  );
}

export function studioPreparation(publication: PublishedGame) {
  return function StudioPreparation(props: PreparationProps) {
    return (
      <StudioFrame
        digest={publication.digest}
        frameHash={publication.frameHash}
        frameSize={publication.frameSize}
        room={props.room}
        preparation={props}
        busy={props.busy}
        sound={false}
        clock={{ serverNow: Date.now(), receivedAt: performance.now() }}
      />
    );
  };
}

export function StudioRealtimeBoard(props: BoardProps) {
  return <StudioBoard {...props} realtime />;
}

export function StudioBoard(props: BoardProps & { realtime?: boolean }) {
  const data = props.room.game?.data as
    | {
        digest: string;
        view: unknown;
        frameHash: string;
        frameSize: number;
        prediction?: boolean;
      }
    | undefined;
  if (!data) return null;
  const room = {
    ...props.room,
    game: { ...props.room.game!, data: data.view },
  };
  return (
    <StudioFrame
      key={data.digest}
      {...props}
      digest={data.digest}
      frameSize={data.frameSize}
      frameHash={data.frameHash}
      prediction={data.prediction}
      room={room}
    />
  );
}
