import { GuestStore } from "./ui/guest-store";
import { DesktopUpdate, useDesktopSession } from "./ui/desktop-session";
import {useDesktopGameDisplay} from "./ui/desktop-session";
import {configureLibrary,useLibraryLaunch} from "./game-api/library-session";
import { useCatalog } from "./ui/launcher-catalog";
import { useFriends, type FriendTab } from "./ui/friends";
import { RoomCommandQueue } from "./ui/room-command-queue";
import { CompactRoomPanel } from "./ui/compact-room-panel";
import { PasswordForm } from "./account/PasswordForm";
import { NetworkSignal } from "./ui/network-signal";
import type { NetworkInfo } from "./network-quality";
import { isTransientSyncError, quietSyncError } from "./game-api/sync-error";
import { blocksAutoplayAction } from "./game-api/autoplay-action";
import { ActionScopes, type ActionScopeToken } from "./game-api/action-scope";
import {
  GameFullscreen,
  type GameFullscreenHandle,
} from "./ui/room-fullscreen";
import { GameFeedback } from "./ui/game-overlay-root";
import { SoundControls } from "./ui/sound-controls";
import { readAudioPreferences } from "./audio-preferences";
import { Results } from "./ui/results";
import { RatingChanges } from "./ui/rating-changes";
import {
  closeTableDescription,
  cooperativeOutcomeLabel,
} from "./ui/cooperative-rating";
import { GameLoading } from "./game-api/loading";
import { Runtime } from "./game-api/runtime";
import { VersionUpdateNotice } from "./VersionUpdateNotice";
import { ReleaseVersionLink } from "./releases/link";
import { installControlContextMenuGuard } from "./control-context-menu";
import { revealGameOnEntry } from "./game-entry-scroll";
import { Brand, setBrandIcon } from "./ui/brand";
import { refreshQueue } from "./refresh-queue";
import {
  RestoringSavedGame,
  SaveGameControl,
} from "./ui/saved-games";
import {
  mergeStreamState,
  mergeStreamGame,
  decodeStreamGamePacket,
  prepareStreamState,
  mergeNetworkState,
  StreamInputs,
  type GamePacket,
  type StreamDataBaseline,
} from "./realtime-stream";
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Bot,
  Copy,
  Eye,
  Flag,
  Gamepad2,
  Hand,
  Lock,
  Maximize,
  LogOut,
  ScrollText,
  Trophy,
  ShieldCheck,
  Sparkles,
  Users,
  X,
} from "lucide-react";
import React, { useEffect, useMemo, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  caravanPlacementStep,
  caravanResponder,
} from "../../games/catan/web/catan-caravans-state";
import { fishResponder } from "../../games/catan/web/catan-fishing-state";
import { catanSeatColor } from "../../games/catan/web/catan-player-colors";
import { twoResponder } from "../../games/catan/web/catan-two-state";
import { RailMapsContext } from "../../games/rail/web/context";
import { Lobby } from "./ui/game-lobby";
import { GameAudio } from "./audio";
import "./autoplay.css";
import { Chat } from "./chat";
import {
  GameBoard,
  ModulePlayers,
  ModuleRules,
  ModuleTurn,
  ModuleWaiting,
} from "./game-api/host";
import {
  gameModule,
  gameName,
  isIndependentGame,
  useGameRegistry,
  registerPublications,
} from "./game-api/registry";
import {
  LegacyPlayers,
  LegacyRules,
  LegacyTurn,
  LegacyWaiting,
} from "./legacy/lazy-room-ui";
import { LogLine } from "./log-line";
import { ProfileContext } from "./profiles";
import "./room-option-cards.css";
import "./style.css";
import "./ui/lobby-theme.css";
import "./ui/room-waiting.css";
import { useRoomPresentation } from "./game-api/presentation";
import { ResultOverlay } from "./ui/result-overlay";
import { canQuickRematch, quickRematch } from "./ui/solo-rematch";
import { LeaveRoomConfirmation } from "./ui/leave-room-control";
import { RoomToolButton } from "./ui/room-tool-button";
import { RoomHeading } from "./ui/room-heading";
import { ClosedRoomDescription } from "./ui/closed-room";
import { roomDefaults } from "./ui/create-room";
import { useTurnTitle } from "./turn-title";
import type { Act, Room, State } from "./types";
import { AssetsContext, Modal, api } from "./ui/board-host";
import { Launcher, type LoginAction } from "./ui/launcher";
import "./ui/platform.css";

const LibraryRecovery=React.lazy(()=>import("./ui/desktop-download"));
const FriendsPanel = React.lazy(()=>import("./ui/friends-panel"));
const ReleaseHistory = React.lazy(() => import("./releases"));
const AdminDashboard = React.lazy(() =>
  import("./admin").then(({ AdminDashboard }) => ({ default: AdminDashboard })),
);
const WishDialog = React.lazy(() =>
  import("./wishes").then(({ WishDialog }) => ({ default: WishDialog })),
);
const ProfilePage = React.lazy(() =>
  import("./ui/profile-details").then(({ ProfilePage }) => ({ default: ProfilePage })),
);
const Leaderboard = React.lazy(() =>
  import("./ui/profile-details").then(({ Leaderboard }) => ({ default: Leaderboard })),
);
const ControllerSettings = React.lazy(() =>
  import("./controllers/Settings").then(({ ControllerSettings }) => ({
    default: ControllerSettings,
  })),
);

function Logo() {
  return (
    <a className="logo" href="/" aria-label="乐境首页">
      <Brand />
    </a>
  );
}

import { mediaAssetsBase } from "./media-assets";

function App() {
  useGameRegistry();
  useEffect(() => installControlContextMenuGuard(document), []);
  const [adminOpen, setAdminOpen] = useState(
    () => new URLSearchParams(location.search).get("admin") === "1",
  );
  const openAdmin = (value: boolean) => {
    setAdminOpen(value);
    const url = new URL(location.href);
    if (value) url.searchParams.set("admin", "1");
    else url.searchParams.delete("admin");
    history.replaceState(null, "", url);
    window.scrollTo(0, 0);
  };
  const [state, setState] = useState<State>();
  const libraryLaunch=useLibraryLaunch();
  const [actionScopes] = useState(() => new ActionScopes());
  const actionState = useRef<State | undefined>(undefined);
  const waitingCommands = useMemo(
    () =>
      new RoomCommandQueue<{
        id: string;
        status: string;
        version: number;
        room: Room;
      }>(() => {
        const latest = actionState.current;
        if (!latest?.user || !latest.room) return undefined;
        return {
          id: `${latest.user.id}:${latest.room.id}`,
          status: latest.room.status,
          version: latest.room.version,
          room: latest.room,
        };
      }),
    [],
  );
  const mediaBase = mediaAssetsBase(
    state?.assetsBaseURL || "",
    location.origin,
  );
  const [streamInputs] = useState(() => new StreamInputs());
  const serverInstance = useRef<string | undefined>(undefined);
  const snapshotGeneration = useRef(0);
  const acceptState = useRef<
    (data: State, source?: "socket" | "initial") => State
  >((data) => data);
  const [presentationEpoch, setPresentationEpoch] = useState(0);
  const resyncRequired = useRef(true);
  const presented = useRoomPresentation(
    state?.room,
    state?.serverNow ?? 0,
    state?.receivedAt ?? 0,
    presentationEpoch,
  );
  useTurnTitle(presented.room);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState("");
  const clearScopedError = (message: string | undefined) => {
    if (message !== undefined)
      setError((current) => (current === message ? "" : current));
  };
  const syncActionScope = (next: State | undefined) => {
    actionState.current = next;
    clearScopedError(actionScopes.update(next));
  };
  useEffect(
    () => () => {
      actionScopes.pause();
      actionState.current = undefined;
    },
    [actionScopes],
  );
  const networkFailure = useRef(false);
  const networkMessage = "网络连接中断，正在重新连接。";
  const reportError = (error: unknown, scope?: ActionScopeToken) => {
    if (scope && !actionScopes.isCurrent(scope)) return;
    if (
      state?.room &&
      gameModule(state.room.kind)?.realtime &&
      isTransientSyncError(error)
    ) {
      networkFailure.current = true;
      return;
    }
    const message =
      error instanceof TypeError
        ? networkMessage
        : error instanceof Error
          ? error.message
          : "操作失败，请重试。";
    if (scope) {
      if (!actionScopes.report(scope, message)) return;
    } else actionScopes.forgetError();
    if (error instanceof TypeError) {
      networkFailure.current = true;
    }
    setError(message);
  };
  const [busy, setBusy] = useState(false);
  const commandBusy = useRef(false);
  const [passwordSaving, setPasswordSaving] = useState(false);
  const [online, setOnline] = useState(false);
  const [connectionNetwork, setConnectionNetwork] = useState<NetworkInfo>();
  const [join, setJoin] = useState<Room>();
  const [joinMode, setJoinMode] = useState<"join" | "watch">("join");
  const [invitedRoom, setInvitedRoom] = useState(
    () =>
      new URLSearchParams(location.search).get("room")?.trim().toLowerCase() ||
      "",
  );
  const invitationAttempt = useRef("");
  const [rules, setRules] = useState(false);
  const [journalRoom, setJournalRoom] = useState("");
  const [closeTableRoom, setCloseTableRoom] = useState("");
  const [leaveRoom, setLeaveRoom] = useState("");
  useEffect(() => setLeaveRoom(""), [state?.room?.id]);
  const [profileID, setProfileID] = useState("");
  const [friendsTab, setFriendsTab] = useState<FriendTab>();
  const friendData = useFriends(state?.user.id, !!friendsTab, !!state?.room);
  const catalogControls = useCatalog();
  const loginAction = useRef<LoginAction | undefined>(undefined);
  const openFriends = (tab: FriendTab = "list") => setFriendsTab(tab);
  const [passwordEditing, setPasswordEditing] = useState(false);
  useEffect(() => setPasswordEditing(false), [profileID, state?.user.id]);
  const [showLeaderboard, setShowLeaderboard] = useState(false);
  const [wishOpen, setWishOpen] = useState(false);
  const [controllerSettingsOpen, setControllerSettingsOpen] = useState(false);
  const gameFullscreen = useRef<GameFullscreenHandle>(null);
  const [gameFullscreenReady, setGameFullscreenReady] = useState(false);
  const [chatFullscreenTarget, setChatFullscreenTarget] =
    useState<HTMLElement | null>(null);
  useEffect(() => {
    if (!state) {
      setFriendsTab(undefined);
      setProfileID("");
      setWishOpen(false);
      setShowLeaderboard(false);
      setControllerSettingsOpen(false);
    }
    if (state?.room) loginAction.current = undefined;
  }, [state?.user.id, state?.room?.id]);
  const [sound, setSound] = useState(() => readAudioPreferences().enabled);
  const [volume, setVolume] = useState(() => readAudioPreferences().volume);
  const lastVolume = useRef(volume || 0.5);
  const [notice, setNotice] = useState("");
  const refreshWork = useRef<() => Promise<void>>(async () => {});
  const refresh = useMemo(() => refreshQueue(() => refreshWork.current()), []);
  const previousTurn = useRef("");
  const previousRoom = useRef<Room | undefined>(undefined);
  const [audio] = useState(() => new GameAudio());
  const previewRequest = useRef(0);
  const gameAudio = useMemo(
    () => audio.channel(`room:${state?.room?.id || "lobby"}`),
    [audio, state?.room?.id],
  );
  useEffect(() => {
    audio.setEnabled(sound);
    audio.setVolume(volume);
    audio.mount();
    const visibility = () => {
      resyncRequired.current = true;
      setPresentationEpoch((v) => v + 1);
      if (document.hidden) audio.stop();
      else void refresh();
    };
    const storage = (event: StorageEvent) => {
      if (
        event.key !== "wb_sound" &&
        event.key !== "wb_volume" &&
        event.key !== null
      )
        return;
      const { enabled, volume: nextVolume } = readAudioPreferences();
      previewRequest.current++;
      audio.setEnabled(enabled);
      audio.setVolume(nextVolume);
      setSound(enabled);
      setVolume(nextVolume);
      if (nextVolume > 0) lastVolume.current = nextVolume;
    };
    document.addEventListener("visibilitychange", visibility);
    window.addEventListener("storage", storage);
    return () => {
      document.removeEventListener("visibilitychange", visibility);
      window.removeEventListener("storage", storage);
      audio.dispose();
    };
  }, [audio]);
  useEffect(() => {
    audio.setEnabled(sound);
  }, [audio, sound]);
  useEffect(() => {
    audio.setAssetsBase(mediaBase);
  }, [audio, mediaBase]);
  useEffect(() => {
    previewRequest.current++;
    audio.stop();
  }, [audio, state?.room?.id, state?.user.id]);
  useEffect(() => {
    setCloseTableRoom("");
    if (state?.room?.status === "playing") {
      const surface = document.querySelector<HTMLElement>(".game-main");
      if (surface) return revealGameOnEntry(surface);
    }
  }, [state?.room?.id, state?.room?.status]);
  acceptState.current = (incoming: State, source) => {
    configureLibrary(incoming.library?incoming.user.id:undefined);
    registerPublications(incoming.studioGames);
    const data =
      source !== "initial" && streamInputs.connected
        ? prepareStreamState(
            actionState.current,
            incoming,
            source ?? "http",
            gameModule,
          )
        : incoming;
    if (serverInstance.current !== data.serverInstance) {
      snapshotGeneration.current++;
      serverInstance.current = data.serverInstance;
      resyncRequired.current = true;
    }
    const receivedAt = performance.now();
    syncActionScope(mergeStreamState(actionState.current, data, receivedAt));
    if (networkFailure.current) {
      networkFailure.current = false;
      actionScopes.forgetError(networkMessage);
      setError((message) => (message === networkMessage ? "" : message));
    }
    if (
      previousRoom.current?.status === "playing" &&
      !previousRoom.current.spectating &&
      !data.room
    ) {
      setNotice(
        data.saves?.some((save) => save.id === previousRoom.current?.id)
          ? ""
          : "你已离开这个房间，可以创建或加入其他房间。",
      );
    }
    if (data.room && data.room.id !== previousRoom.current?.id) setNotice("");
    previousRoom.current = data.room;
    if (resyncRequired.current || document.hidden) {
      setPresentationEpoch((v) => v + 1);
      resyncRequired.current = false;
    }
    setState((previous) => mergeStreamState(previous, data, receivedAt));
    setLoaded(true);
    return data;
  };
  refreshWork.current = async () => {
    try {
      const generation = snapshotGeneration.current;
      const data = await api("/state");
      if (generation === snapshotGeneration.current) acceptState.current(data);
    } catch (e) {
      if ((e as { status: number }).status === 401) {
        syncActionScope(undefined);
        previousRoom.current = undefined;
        configureLibrary();
        setState(undefined);
      } else reportError(e);
    } finally {
      setLoaded(true);
    }
  };
  useEffect(() => {
    void refresh();
  }, []);
  useEffect(() => {
    if (!state?.user.id) return;
    let stopped = false;
    let socket: WebSocket;
    let timer: ReturnType<typeof setTimeout>;
    let retryDelay = 250;
    let opened = false;
    const connect = () => {
      const connection = new WebSocket(
        `${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/api/ws?stream=1`,
      );
      let streamBaseline: StreamDataBaseline | undefined;
      socket = connection;
      socket.onopen = () => {
        if (stopped || socket !== connection) return;
        retryDelay = 250;
        setOnline(true);
        setConnectionNetwork(undefined);
        if (opened) resyncRequired.current = true;
        opened = true;
      };
      socket.onmessage = (event) => {
        if (stopped || socket !== connection) return;
        try {
          const packet = JSON.parse(event.data);
          if (packet.type === "state") {
            if (!streamInputs.connected) streamInputs.attach(socket);
            const incoming = acceptState.current(
              packet.state,
              streamBaseline ? "socket" : "initial",
            );
            const room = incoming.room;
            streamBaseline =
              room?.game && typeof room.setupVersion === "number"
                ? {
                    serverInstance: packet.state.serverInstance,
                    roomId: room.id,
                    setupVersion: room.setupVersion,
                    data: room.game.data,
                  }
                : undefined;
          } else if (packet.type === "network") {
            if (
              packet.serverInstance === serverInstance.current &&
              packet.userId === state.user.id
            )
              setConnectionNetwork(packet.self);
            setState((previous) => mergeNetworkState(previous, packet));
          } else if (packet.type === "game") {
            const receivedAt = performance.now();
            const baseline = streamBaseline ?? {
              serverInstance: packet.serverInstance,
              roomId: packet.roomId,
              setupVersion: packet.setupVersion,
              data: undefined,
            };
            const decoded = decodeStreamGamePacket(
              actionState.current,
              packet as GamePacket,
              receivedAt,
              (kind) => gameModule(kind)?.mergeStreamData,
              baseline,
            );
            if (!decoded) return;
            streamBaseline = {
              serverInstance: decoded.serverInstance,
              roomId: decoded.roomId,
              setupVersion: decoded.setupVersion,
              data: decoded.game.data,
            };
            syncActionScope(
              mergeStreamGame(actionState.current, decoded, receivedAt),
            );
            setState((previous) =>
              mergeStreamGame(previous, decoded, receivedAt),
            );
          } else if (packet.type === "ack") {
            streamInputs.ack(packet);
          } else {
            void refresh();
          }
        } catch {
          connection.close();
        }
      };
      socket.onclose = () => {
        if (stopped || socket !== connection) return;
        streamInputs.close();
        setOnline(false);
        setConnectionNetwork(undefined);
        resyncRequired.current = true;
        setPresentationEpoch((v) => v + 1);
        audio.stop();
        if (!stopped) {
          timer = setTimeout(connect, retryDelay + Math.random() * 150);
          retryDelay = Math.min(retryDelay * 2, 2000);
        }
      };
      socket.onerror = () => connection.close();
    };
    connect();
    const poll = setInterval(() => {
      if (!streamInputs.connected) void refresh();
    }, 15000);
    const focus = () => void refresh();
    window.addEventListener("focus", focus);
    return () => {
      stopped = true;
      clearTimeout(timer);
      clearInterval(poll);
      streamInputs.close();
      socket?.close();
      window.removeEventListener("focus", focus);
    };
  }, [state?.user.id]);
  useEffect(() => {
    if (!state?.room?.game) {
      previousTurn.current = "";
      return;
    }
    const r = state.room;
    if (gameModule(r.kind)?.ownsSounds) {
      previousTurn.current = "";
      return;
    }
    const sg = r.game!.sanguosha;
    const fleetActor =
      twoResponder(r) ??
      caravanResponder(r) ??
      fishResponder(r) ??
      r.game!.catan?.cardEvent?.players[0] ??
      r.game!.catan?.citiesKnights?.pending?.players[0] ??
      r.game!.catan?.seafarers?.pirateIslands?.raid?.rewards[0];
    const key = `${r.id}:${r.game!.round}:${r.game!.turn}:${r.status}:${sg?.pending?.id || 0}:${sg?.pending?.canRespond || false}:${fleetActor ?? -1}:${r.game!.catan?.two?.sequence ?? 0}:${r.game!.catan?.two?.pending ? "two_build" : r.game!.catan?.two?.trade ? "two_trade" : ""}:${r.game!.catan?.caravans?.pending?.kind ?? ""}:${r.game!.catan?.caravans?.sequence ?? 0}:${caravanPlacementStep(r.game!.catan) ?? 0}:${r.game!.catan?.citiesKnights?.pending?.kind ?? ""}:${r.game!.catan?.cardEvent?.kind ?? ""}:${r.game!.catan?.cardEvent ? r.game!.catan.rollId : 0}`;
    if (previousTurn.current && key !== previousTurn.current && sound) {
      if ((r.game!.finished || r.status === "closed") && previousTurn.current) {
        void audio.play("finish");
      } else if (
        r.status === "playing" &&
        !r.seats[r.you]?.autoPlay &&
        (sg?.pending
          ? sg.pending.canRespond
          : (fleetActor ?? r.game!.turn) === r.you)
      ) {
        void audio.play("turn");
      }
    }
    previousTurn.current = key;
  }, [state?.room?.version, sound]);
  const run = async (fn: () => Promise<unknown>) => {
    if (commandBusy.current) return;
    commandBusy.current = true;
    setBusy(true);
    actionScopes.forgetError();
    setError("");
    try {
      await fn();
      await refresh();
    } catch (e) {
      reportError(e);
      await refresh();
    } finally {
      commandBusy.current = false;
      setBusy(false);
    }
  };
  const transitionActionScope = async <T,>(
    operation: () => Promise<T>,
  ): Promise<T> => {
    const intent = actionScopes.pause();
    clearScopedError(intent.cleared);
    try {
      return await operation();
    } catch (error) {
      actionScopes.resume(intent.token, actionState.current);
      throw error;
    }
  };
  const command = async (
    room: Room,
    type: string,
    extra: Record<string, unknown> = {},
  ) => {
    const module = gameModule(room.kind);
    const body = {
      type,
      ...(type === "start" &&
      room.seats.length !== room.capacity &&
      module?.resizeOptions
        ? {
            options: module.resizeOptions(
              room.options ?? module.defaultOptions ?? {},
              room.seats.length,
            ),
          }
        : {}),
      version: room.version,
      nonce: Array.from(crypto.getRandomValues(new Uint8Array(16)), (x) =>
        x.toString(16).padStart(2, "0"),
      ).join(""),
      ...extra,
    };
    const send = async () => {
      try {
        return await api(`/rooms/${room.id}`, body);
      } catch (e) {
        if (e instanceof TypeError) return api(`/rooms/${room.id}`, body);
        throw e;
      }
    };
    return ["leave", "close", "rematch"].includes(type)
      ? transitionActionScope(send)
      : send();
  };
  const act: Act = async (action) => {
    if (!state?.room || presented.blocked) return;
    if (
      blocksAutoplayAction(
        state.room.seats[state.room.you]?.autoPlay,
        gameModule(state.room.kind),
        action,
      )
    ) {
      return;
    }
    const module = gameModule(state.room.kind);
    if (module?.realtime) {
      if (
        (busy && !module.isHostControl?.(action)) ||
        state.room.status !== "playing" ||
        state.room.spectating ||
        state.room.you < 0 ||
        state.room.seats[state.room.you]?.left
      )
        return;
      const actionRoom = state.room;
      const requestScope = actionScopes.capture(state, action.epoch);
      try {
        await actionScopes.run(
          requestScope,
          async () => {
            if (streamInputs.connected) {
              await streamInputs.send({
                serverInstance: state.serverInstance,
                roomId: actionRoom.id,
                version: actionRoom.version,
                nonce: crypto.randomUUID(),
                action,
              });
            } else if (module.streamInputOnly) {
              throw new Error("实时连接尚未就绪");
            } else {
              await command(actionRoom, "action", {
                action,
                serverInstance: state.serverInstance,
              });
              void refresh();
            }
          },
          (error, scope) => {
            const failure = quietSyncError(error);
            if (!isTransientSyncError(failure)) {
              if ((failure as { status?: number })?.status === 401)
                reportError(failure);
              else reportError(failure, scope);
            }
          },
        );
      } catch (e) {
        const failure = quietSyncError(e);
        void refresh();
        throw failure;
      }
      return;
    }
    await run(async () => {
      await command(state.room!, "action", { action });
      if (sound && !gameModule(state.room!.kind)?.ownsSounds)
        void audio.play(
          action.type === "take"
            ? "take"
            : action.type === "buy"
              ? "buy"
              : action.type === "reserve"
                ? "reserve"
                : "move",
        );
    });
  };
  const clearInvitation = () => {
    const url = new URL(location.href);
    url.searchParams.delete("room");
    history.replaceState(null, "", url);
    setInvitedRoom("");
    invitationAttempt.current = "";
  };
  useEffect(() => {
    if (!state || !invitedRoom || busy || join) return;
    if (state.room?.id === invitedRoom) {
      clearInvitation();
      return;
    }
    if (state.room) {
      const blocked = `occupied:${state.room.id}`;
      if (invitationAttempt.current !== blocked) {
        invitationAttempt.current = blocked;
        setNotice("你正在另一个房间，请先离开当前房间，再进入邀请的房间。");
      }
      return;
    }
    if (invitationAttempt.current === invitedRoom || (invitationAttempt.current==="pending:"+invitedRoom&&!libraryLaunch)) return;
    invitationAttempt.current = invitedRoom;
    const target = state.rooms.find((r) => r.id === invitedRoom);
    if (!target || !["waiting", "playing"].includes(target.status)) {
      setNotice("邀请的房间已结束或不存在，可以在大厅加入其他房间。");
      clearInvitation();
      return;
    }
    if (target.status === "waiting" && target.seats.length >= target.capacity) {
      setNotice("邀请的房间已满，暂时无法入座；开局后可以观战。");
      clearInvitation();
      return;
    }
    if(state.library&& (libraryLaunch?.kind!==target.kind||libraryLaunch.user!==state.user.id)){
      const destination=state.library.includes(target.kind)?"library/":"game/";
      const pending="pending:"+target.id;
      invitationAttempt.current=pending;
      if(location.hash!==("#"+destination+target.kind))location.hash=destination+target.kind;
      setNotice("收到房间邀请，启动游戏后将继续进入房间。");
      return;
    }
    const mode = target.status === "playing" ? "watch" : "join";
    setNotice("");
    if (target.locked) {
      setJoinMode(mode);
      setJoin(target);
      clearInvitation();
      return;
    }
    void run(async () => {
      if (mode === "watch") {
        await api(`/rooms/${target.id}/watch`, {});
        setNotice("这局已经开始，已为你进入观战。");
      } else {
        try {
          await command(target, "join");
        } catch (e) {
          if ((e as { status?: number }).status !== 409) throw e;
          const latest: State = await api("/state");
          if (latest.room?.id !== target.id) {
            const updated = latest.rooms.find((r) => r.id === target.id);
            if (!updated) throw e;
            if (updated.status === "playing") {
              await api(`/rooms/${target.id}/watch`, {});
              setNotice("这局已经开始，已为你进入观战。");
            } else await command(updated, "join");
          }
        }
      }
      clearInvitation();
    });
  }, [state, invitedRoom, busy, join,libraryLaunch]);
  const roomCommand = (type: string, extra: Record<string, unknown> = {}) => {
    const visible = state?.room;
    const user = state?.user;
    if (!visible || !user) return Promise.resolve(false);
    const execute = (room: Room) => {
      let succeeded = false;
      return run(async () => {
        await command(room, type, extra);
        succeeded = true;
      }).then(() => succeeded);
    };
    if (visible.status !== "waiting") return execute(visible);
    const passwordOnly =
      type === "room_settings" &&
      typeof extra.roomPassword === "string" &&
      extra.options === undefined &&
      (extra.capacity === undefined ||
        (typeof extra.capacity === "number" &&
          Number.isSafeInteger(extra.capacity) &&
          Number.isSafeInteger(visible.capacity) &&
          extra.capacity === visible.capacity));
    if (!passwordOnly) setPasswordSaving(false);
    return waitingCommands.enqueue(
      {
        id: `${user.id}:${visible.id}`,
        status: visible.status,
        version: visible.version,
      },
      async (current) => {
        setPasswordSaving(passwordOnly);
        try {
          return await execute(current.room);
        } finally {
          setPasswordSaving(false);
        }
      },
      passwordOnly,
    );
  };
  const enableAudio = () => {
    void audio.unlock();
  };
  const toggleSound = () => {
    const enabled = !audio.enabled;
    if (enabled && volume === 0) changeVolume(lastVolume.current);
    previewRequest.current++;
    audio.setEnabled(enabled);
    setSound(enabled);
    try {
      localStorage.setItem("wb_sound", enabled ? "on" : "off");
    } catch {
      /* Still works for this tab when storage is unavailable. */
    }
    if (enabled) void audio.unlock();
  };
  const changeVolume = (value: number) => {
    if (!Number.isFinite(value)) return;
    const next = Math.max(0, Math.min(1, value));
    audio.setVolume(next);
    setVolume(next);
    if (next > 0) {
      lastVolume.current = next;
      audio.setEnabled(true);
      setSound(true);
      void audio.unlock();
    }
    try {
      localStorage.setItem("wb_volume", String(next));
      if (next > 0) localStorage.setItem("wb_sound", "on");
    } catch {
      /* The current tab still follows the slider when storage is blocked. */
    }
  };
  const previewAudio = async () => {
    if (!audio.enabled) return "";
    const request = ++previewRequest.current;
    const played = await audio.play("preview");
    if (request !== previewRequest.current || !audio.enabled) return "";
    return played ? "已播放" : "无法播放，请检查站点声音权限";
  };
  useDesktopGameDisplay(!!state?.room&&state.room.status==="playing"&&!state.room.spectating&&!!state.gameConfigs?.[state.room.kind]?.autoFullscreen);
  useDesktopSession(
    !loaded || networkFailure.current || (state && !online) || (!state && error)
      ? "unknown"
      : state?.room || busy || passwordSaving || invitedRoom || join
        ? "busy"
        : "idle",
  );
  if (!loaded)
    return (
      <div className="loading">
        <Logo />
        <p>正在进入乐境…</p>
      </div>
    );
  const soundControls = (
    <SoundControls
      enabled={sound && volume > 0}
      volume={volume}
      onVolume={changeVolume}
      onMute={toggleSound}
      onPreview={previewAudio}
    />
  );
  if (!state)
    return (
      <GuestStore
        invited={!!invitedRoom}
        catalogControls={catalogControls}
        audio={soundControls}
        authenticated={async (action) => {
          loginAction.current = action;
          await refresh();
          if (!actionState.current?.user) {
            loginAction.current = undefined;
            throw Error("无法读取账号，请重试");
          }
        }}
      />
    );
  const room = presented.room;
  const compactPoker =
    !adminOpen &&
    !!room?.game &&
    (room.status === "playing" || room.status === "finished") &&
    gameModule(room.kind)?.tableLayout === "poker";
  const canAdmin =
    state.user.role === "admin" || state.user.role === "superadmin";
  const autoPlay = !!room?.seats[room.you]?.autoPlay;
  const canAutoPlay =
    room?.status === "playing" &&
    state.room?.status === "playing" &&
    !room.spectating &&
    room.you >= 0 &&
    !room.seats[room.you]?.left &&
    !room.game?.sanguosha?.players[room.you]?.dead &&
    !room.game?.eliminated?.includes(room.you) &&
    (!isIndependentGame(room.kind) || !!gameModule(room.kind)?.supportsBots);
  const boardBusy = busy || autoPlay || presented.blocked;
  const platformTools = (room || adminOpen) && (
    <div className="header-right">
      <div className="header-tools">
        {canAdmin && !adminOpen && (
          <button
            className="subtle admin-nav-button"
            aria-label="管理后台"
            title="管理后台"
            onClick={() => openAdmin(true)}
          >
            <ShieldCheck size={16} />
            <span className="header-action-label">
              管理后台
            </span>
          </button>
        )}
        <button
          className="subtle wish-nav-button"
          aria-label="打开游戏许愿池"
          onClick={() => setWishOpen(true)}
        >
          <Sparkles size={16} />
          <span className="header-action-label">许愿池</span>
        </button>
        <button
          className="subtle"
          aria-label="积分榜"
          title="积分榜"
          onClick={() => setShowLeaderboard(true)}
        >
          <Trophy size={16} />
          <span className="header-action-label">积分榜</span>
        </button>
        <SoundControls
          enabled={sound && volume > 0}
          volume={volume}
          onVolume={changeVolume}
          onMute={toggleSound}
          onPreview={previewAudio}
        />
        <button
          className="icon-button"
          aria-label="控制器设置"
          title="控制器设置"
          onClick={() => setControllerSettingsOpen(true)}
        >
          <Gamepad2 size={19} />
        </button>
        <button
          className="icon-button"
          aria-label="好友"
          title="好友列表"
          onClick={() => openFriends()}
        >
          <Users size={19} />
        </button>
      </div>
      <NetworkSignal
        info={connectionNetwork}
        connected={online}
      />
      <button
        className="profile-nav"
        aria-label="我的玩家页面"
        title="个人资料与战绩"
        onClick={() => setProfileID(state.user.id)}
      >
        <span className="avatar" aria-hidden="true">
          {state.user.name[0]}
        </span>
        <span className="profile-nav-text">
          <span className="username">{state.user.name}</span>
        </span>
      </button>
    </div>
  );
  if(room&&state.library&&(libraryLaunch?.user!==state.user.id||libraryLaunch.kind!==room.kind)){
   const available=state.library.includes(room.kind)||(canAdmin&&room.spectating);
   return <div className="joyverse"><main className="jv-main jv-recovery">
    <h1>{gameName(room.kind)}</h1>
    {available?<React.Suspense fallback={<p role="status">正在核对本机文件…</p>}>
     <LibraryRecovery kind={room.kind} key={room.kind} user={state.user.id} auto onLaunch={()=>{}}/>
    </React.Suspense>:<p>请先离开房间，在商店免费购买这款游戏。</p>}
    {error&&<p role="alert">{error}</p>}
    <button className="jv-secondary" disabled={busy} onClick={()=>void run(async()=>{
     if(room.spectating)await api("/rooms/"+room.id+"/watch",{leave:true});
     else await command(room,"leave");
     location.hash=available?"library/"+room.kind:"game/"+room.kind
    })}>{room.spectating?"退出观战":"离开房间"}</button>
   </main></div>
  }
  return (
    <ProfileContext.Provider value={setProfileID}>
      <AssetsContext.Provider value={mediaBase}>
        <RailMapsContext.Provider value={state.railMaps || []}>
          <div
            data-table-layout={compactPoker ? "poker" : undefined}
            className={state.assetsBaseURL ? "with-artwork" : ""}
            style={
              state.assetsBaseURL
                ? ({
                    "--splendor-cards": `url("${mediaBase}/splendor/cards.webp")`,
                    "--splendor-nobles": `url("${mediaBase}/splendor/nobles.webp")`,
                    "--splendor-tokens": `url("${mediaBase}/splendor/tokens.webp")`,
                    "--rail-cards": `url("${mediaBase}/rail/train-cards.webp")`,
                  } as React.CSSProperties)
                : undefined
            }
            onPointerDown={() => {
              if (sound) enableAudio();
            }}
            onTouchStart={() => {
              if (sound) enableAudio();
            }}
            onKeyDown={() => {
              if (sound) enableAudio();
            }}
          >
            {room && !adminOpen && (
              <CompactRoomPanel
                enabled={compactPoker}
                label="平台"
                name="platform"
              >
                <header className="topbar">
                  <Logo />
                  <nav>
                    <span className="nav-active">
                      游戏房间
                    </span>
                    <span className="nav-caption">
                      <ReleaseVersionLink
                        className="app-version"
                        version={state.version}
                      />
                    </span>
                  </nav>
                  {platformTools}
                </header>
              </CompactRoomPanel>
            )}
            {controllerSettingsOpen && (
              <React.Suspense
                fallback={
                  <Modal
                    title="控制器设置"
                    onClose={() => setControllerSettingsOpen(false)}
                  >
                    <p role="status">正在读取控制器设置…</p>
                  </Modal>
                }
              >
                <ControllerSettings
                  key={state.user.id}
                  userId={state.user.id}
                  gameId={room?.kind}
                  availableGames={state.availableGames}
                  onClose={() => setControllerSettingsOpen(false)}
                />
              </React.Suspense>
            )}
            {error && !state.room && (
              <GameFeedback>
                <div className="toast error" role="alert">
                  {error}
                  <button
                    aria-label="关闭错误"
                    onClick={() => {
                      actionScopes.forgetError();
                      setError("");
                    }}
                  >
                    <X size={16} />
                  </button>
                </div>
              </GameFeedback>
            )}
            {notice && (
              <GameFeedback>
                <div className="toast" role="status">
                  {notice}
                  <button aria-label="关闭提示" onClick={() => setNotice("")}>
                    <X size={16} />
                  </button>
                </div>
              </GameFeedback>
            )}
            {adminOpen ? (
              canAdmin ? (
                <React.Suspense fallback={<main className="loading" role="status">正在加载管理后台…</main>}>
                  <AdminDashboard
                    user={state.user}
                    tools={platformTools}
                    version={state.version}
                    onBack={() => openAdmin(false)}
                    onChange={refresh}
                  />
                </React.Suspense>
              ) : (
                <main className="admin-entry-denied">
                  <ShieldCheck size={32} />
                  <h2>此页面仅向管理员开放</h2>
                  <button className="outline" onClick={() => openAdmin(false)}>
                    返回大厅
                  </button>
                </main>
              )
            ) : !room ? (
              <Launcher
                key={state.user.id}
                state={state}
                friends={friendData.records}
                openFriends={openFriends}
                catalogControls={catalogControls}
                resume={() => {
                  const action = loginAction.current;
                  loginAction.current = undefined;
                  return action;
                }}
                profile={setProfileID}
                admin={canAdmin ? () => openAdmin(true) : undefined}
                controls={() => setControllerSettingsOpen(true)}
                leaderboard={() => setShowLeaderboard(true)}
                wishes={() => setWishOpen(true)}
                network={
                  <NetworkSignal info={connectionNetwork} connected={online} />
                }
                audio={soundControls}
                lobby={(kind) => (
                  <Lobby
                    key={kind}
                    kind={kind}
                    state={state}
                    onCreate={async (options) => {
                      if (!state.availableGames.includes(kind)) return false;
                      let created = false;
                      await run(async () => {
                        await api("/rooms", { ...roomDefaults(kind), ...(options === undefined ? {} : { options }) });
                        created = true;
                      });
                      return created;
                    }}
                    onJoin={(r) => {
                      setJoinMode("join");
                      if (r.locked) setJoin(r);
                      else void run(() => command(r, "join"));
                    }}
                    onWatch={(r) => {
                      setJoinMode("watch");
                      if (r.locked) setJoin(r);
                      else void run(() => api(`/rooms/${r.id}/watch`, {}));
                    }}
                    busy={busy}
                    onResumeSave={(id) =>
                      void run(() => api(`/saves/${id}/resume`, {}))
                    }
                  />
                )}
              />
            ) : (
              <main
                data-table-layout={compactPoker ? "poker" : undefined}
                className={`room-page ${room.game ? "playing" : ""} game-${room.kind}`}
              >
                <RoomHeading
                  roomId={room.id}
                  finished={!!state.room?.game?.finished}
                >
                  <div>
                    <span className="eyebrow">
                      {gameName(room.kind)} <span> / </span> 房间{" "}
                      {room.id.toUpperCase()}
                    </span>
                    <h1>{room.name}</h1>
                  </div>
                  <CompactRoomPanel
                    enabled={compactPoker}
                    label="房间"
                    title={`房间 · ${room.name}`}
                    name="tools"
                  >
                    <div className="room-tools">
                      {!Object.hasOwn(globalThis,"joyverseDesktop") && room.game &&
                        (room.status === "playing" ||
                          room.status === "finished") && (
                          <RoomToolButton
                            label="全屏"
                            data-fullscreen-enter
                            data-fullscreen-toggle
                            disabled={!gameFullscreenReady}
                            onClick={() => gameFullscreen.current?.enter()}
                          >
                            <Maximize size={16} />
                          </RoomToolButton>
                        )}
                      {canAutoPlay && (
                        <RoomToolButton
                          label={autoPlay ? "取消托管" : "开启托管"}
                          className={`autoplay-control ${autoPlay ? "active" : ""}`}
                          aria-pressed={autoPlay}
                          disabled={busy}
                          onClick={() =>
                            roomCommand("autoplay", { enabled: !autoPlay })
                          }
                        >
                          {autoPlay ? <Hand size={16} /> : <Bot size={16} />}
                        </RoomToolButton>
                      )}
                      <SaveGameControl
                        iconOnly
                        room={room}
                        userID={state.user.id}
                        busy={busy}
                        command={roomCommand}
                      />
                      {room.game && (
                        <RoomToolButton
                          label="对局日志"
                          aria-haspopup="dialog"
                          onClick={() => setJournalRoom(room.id)}
                        >
                          <ScrollText size={16} />
                        </RoomToolButton>
                      )}
                      <RoomToolButton
                        label="玩法速查"
                        onClick={() => setRules(true)}
                      >
                        <BookOpen size={16} />
                      </RoomToolButton>
                      <RoomToolButton
                        label="邀请朋友"
                        onClick={async () => {
                          try {
                            await navigator.clipboard.writeText(
                              `${location.origin}/?room=${room.id}`,
                            );
                            setNotice("房间链接已复制，发给朋友即可");
                          } catch {
                            setNotice(`房间编号：${room.id}`);
                          }
                        }}
                      >
                        <Copy size={16} />
                      </RoomToolButton>
                      {room.status === "playing" &&
                        !room.spectating &&
                        room.host === state.user.id && (
                          <RoomToolButton
                            label="结束牌桌"
                            className="danger"
                            disabled={busy}
                            aria-haspopup="dialog"
                            onClick={() => setCloseTableRoom(room.id)}
                          >
                            <Flag size={16} />
                          </RoomToolButton>
                        )}
                      {room.spectating && (
                        <RoomToolButton
                          label="离开观战"
                          disabled={busy}
                          onClick={() =>
                            void run(() =>
                              transitionActionScope(() =>
                                api(`/rooms/${room.id}/watch`, { leave: true }),
                              ),
                            )
                          }
                        >
                          <ArrowLeft size={16} />
                        </RoomToolButton>
                      )}
                      {!room.spectating &&
                        (room.status !== "playing" ||
                          room.game?.eliminated?.includes(room.you)) && (
                          <RoomToolButton
                            label="离开房间"
                            disabled={busy}
                            data-leave-room
                            aria-haspopup="dialog"
                            onClick={() => setLeaveRoom(room.id)}
                          >
                            <ArrowLeft size={16} />
                          </RoomToolButton>
                        )}
                    </div>
                  </CompactRoomPanel>
                </RoomHeading>
                {room.spectating && (
                  <div className="spectator-notice">
                    <Eye size={16} />
                    观战中 · 仅展示公开牌面与玩家信息
                  </div>
                )}
                {autoPlay &&
                  canAutoPlay &&
                  !(
                    isIndependentGame(room.kind) &&
                    gameModule(room.kind)?.viewportFit &&
                    gameModule(room.kind)?.playerLayout?.density === "compact"
                  ) && (
                    <div className="autoplay-notice" role="status">
                      <Bot size={21} aria-hidden="true" />
                      <div>
                        <strong>电脑正在为你托管</strong>
                        <span>离开或关闭网页也会继续，回来后可随时接手。</span>
                      </div>
                      <button
                        className="outline"
                        disabled={busy}
                        onClick={() =>
                          roomCommand("autoplay", { enabled: false })
                        }
                      >
                        恢复手动操作
                      </button>
                    </div>
                  )}
                {room.status === "restoring" ? (
                  <RestoringSavedGame room={room} />
                ) : room.status === "waiting" ? (
                  <Waiting
                    room={room}
                    busy={busy && !passwordSaving}
                    host={!room.spectating && room.host === state.user.id}
                    command={roomCommand}
                  />
                ) : room.status === "closed" ? (
                  <div className="closed-panel">
                    <Flag size={40} />
                    <h2>
                      {room.result?.ratingPolicy === "coop_campaign_v1"
                        ? cooperativeOutcomeLabel(room.result)
                        : room.closeReason === "unpublished"
                          ? "这款游戏已下架"
                          : room.closeReason === "admin"
                            ? "管理员已结束牌桌"
                            : room.closeReason === "waiting_timeout"
                              ? "房间未开始已自动关闭"
                              : room.closeReason === "inactive"
                                ? "牌桌已因闲置关闭"
                                : "这个房间已结束"}
                    </h2>
                    <ClosedRoomDescription room={room} />
                    {room.result?.rated && (
                      <RatingChanges result={room.result} />
                    )}
                    {!room.spectating &&
                      room.host === state.user.id &&
                      state.availableGames.includes(room.kind) && (
                        <button
                          className="primary"
                          disabled={busy}
                          onClick={() => roomCommand("rematch")}
                        >
                          <ArrowLeft size={18} />
                          返回房间
                        </button>
                      )}
                  </div>
                ) : (
                  <>
                    <GameLoading
                      mountBeforeReady
                      key={`${room.id}:${room.supportsCheckpoint ? "checkpoint" : (room.matchId ?? room.setupVersion)}:${room.you}`}
                      room={room}
                      assets={mediaBase}
                    >
                      {(loadEvents, loading, prepared) => (
                        <>
                          {!room.game?.sanguosha && (
                            <CompactRoomPanel
                              enabled={compactPoker}
                              label="玩家"
                              name="players"
                            >
                              <Players room={room} />
                            </CompactRoomPanel>
                          )}
                          <div className="game-layout">
                            <div className="game-main" tabIndex={-1}>
                              <GameFullscreen
                                ref={gameFullscreen}
                                onReadyChange={setGameFullscreenReady}
                                onChatTargetChange={setChatFullscreenTarget}
                                scope={`${room.id}:${room.supportsCheckpoint ? "checkpoint" : (room.matchId ?? room.setupVersion)}`}
                                enabled={!loading && !!room.game}
                                autoEnter={
                                  room.status === "playing" &&
                                  !room.spectating &&
                                  !!state.gameConfigs?.[room.kind]
                                    ?.autoFullscreen
                                }
                                preserveWhileLoading={!!room.supportsCheckpoint}
                                toolbarOverlay={
                                  gameModule(room.kind)
                                    ?.fullscreenToolbarOverlay
                                }
                                toolbarActions={
                                  autoPlay &&
                                  canAutoPlay &&
                                  isIndependentGame(room.kind) &&
                                  gameModule(room.kind)?.viewportFit ? (
                                    <>
                                      <span role="status">托管中</span>
                                      <RoomToolButton
                                        label="取消托管"
                                        data-viewport-resume
                                        disabled={busy}
                                        onClick={() =>
                                          roomCommand("autoplay", {
                                            enabled: false,
                                          })
                                        }
                                      >
                                        <Hand size={16} />
                                      </RoomToolButton>
                                    </>
                                  ) : undefined
                                }
                                status={
                                  room.turnDeadline ? (
                                    <Turn
                                      room={room}
                                      serverNow={state.serverNow}
                                      receivedAt={state.receivedAt}
                                    />
                                  ) : undefined
                                }
                                result={
                                  room.game?.finished && (
                                    <ResultOverlay
                                      key={`${room.id}:${room.matchId || room.result?.id || "finished"}`}
                                      busy={busy}
                                      onRestart={
                                        canQuickRematch(room, state.user.id) &&
                                        state.availableGames.includes(room.kind)
                                          ? () =>
                                              void run(async () => {
                                                await quickRematch(
                                                  room.id,
                                                  state.user.id,
                                                  async () => {
                                                    const latest =
                                                      await api("/state");
                                                    acceptState.current(latest);
                                                    return latest.room;
                                                  },
                                                  command,
                                                );
                                              })
                                          : undefined
                                      }
                                      onReturn={
                                        !room.spectating &&
                                        room.host === state.user.id &&
                                        state.availableGames.includes(room.kind)
                                          ? () => roomCommand("rematch")
                                          : undefined
                                      }
                                      waitingForHost={
                                        !room.spectating &&
                                        room.host !== state.user.id
                                      }
                                    >
                                      <Results room={room} />
                                    </ResultOverlay>
                                  )
                                }
                              >
                                {prepared && (
                                  <GameBoard
                                    key={`${room.id}:${state.serverInstance ?? ""}`}
                                    room={room}
                                    loadEvents={loadEvents}
                                    act={act}
                                    busy={boardBusy || loading}
                                    assets={mediaBase}
                                    sound={sound && volume > 0 && !loading}
                                    audioEnabled={sound && volume > 0}
                                    audio={gameAudio}
                                    inputWindow={
                                      streamInputs.connected
                                        ? 8
                                        : gameModule(room.kind)?.streamInputOnly
                                          ? 0
                                          : 1
                                    }
                                    clock={presented.clock}
                                    command={(type, extra) =>
                                      run(() => command(room, type, extra))
                                    }
                                  />
                                )}
                              </GameFullscreen>
                            </div>
                            <aside className="game-sidebar">
                              <Turn
                                room={room}
                                serverNow={state.serverNow}
                                receivedAt={state.receivedAt}
                              />
                            </aside>
                          </div>
                        </>
                      )}
                    </GameLoading>
                  </>
                )}
              </main>
            )}
            {join && (
              <Modal
                title={`${joinMode === "watch" ? "观战" : "加入"}「${join.name}」`}
                onClose={() => setJoin(undefined)}
              >
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    const f = new FormData(e.currentTarget);
                    void run(async () => {
                      if (joinMode === "watch")
                        await api(`/rooms/${join.id}/watch`, {
                          password: f.get("password"),
                        });
                      else
                        await command(
                          state.rooms.find((r) => r.id === join.id) || join,
                          "join",
                          {
                            password: f.get("password"),
                          },
                        );
                      setJoin(undefined);
                    });
                  }}
                >
                  <label>
                    房间密码
                    <input
                      name="password"
                      type="password"
                      required
                      autoComplete="off"
                    />
                  </label>
                  <button className="primary wide" disabled={busy}>
                    {joinMode === "watch" ? "开始观战" : "加入牌桌"}
                    <ArrowRight size={18} />
                  </button>
                </form>
              </Modal>
            )}
            {room && !room.spectating && leaveRoom === room.id && (
              <LeaveRoomConfirmation
                room={room}
                busy={busy}
                onCancel={() => setLeaveRoom("")}
                onConfirm={() => {
                  setLeaveRoom("");
                  roomCommand("leave");
                }}
              />
            )}
            {room?.status === "playing" &&
              !room.spectating &&
              room.host === state.user.id &&
              closeTableRoom === room.id && (
                <Modal
                  title="结束当前牌桌？"
                  onClose={() => setCloseTableRoom("")}
                >
                  <div className="close-table-summary">
                    <span className="close-table-icon" aria-hidden="true">
                      <Flag size={24} />
                    </span>
                    <div>
                      <strong>{room.name}</strong>
                      <span>{gameName(room.kind)} · 对局进行中</span>
                    </div>
                  </div>
                  <p>{closeTableDescription(room)}</p>
                  <div className="modal-actions">
                    <button
                      className="outline"
                      onClick={() => setCloseTableRoom("")}
                    >
                      继续游戏
                    </button>
                    <button
                      className="primary confirm-danger"
                      disabled={busy}
                      onClick={() => {
                        setCloseTableRoom("");
                        roomCommand("close");
                      }}
                    >
                      确认结束
                    </button>
                  </div>
                </Modal>
              )}
            {showLeaderboard && (
              <Modal
                title="乐境 · 积分排行榜"
                onClose={() => setShowLeaderboard(false)}
              >
                <React.Suspense fallback={<p role="status">正在加载积分榜…</p>}>
                  <Leaderboard />
                </React.Suspense>
              </Modal>
            )}
            {wishOpen && (
              <React.Suspense fallback={
                <Modal title="游戏许愿池" onClose={() => setWishOpen(false)}>
                  <p role="status">正在加载许愿池…</p>
                </Modal>
              }>
                <WishDialog
                  onClose={() => setWishOpen(false)}
                  onChanged={refresh}
                />
              </React.Suspense>
            )}
            {friendsTab && (
              <GameFeedback>
                <React.Suspense fallback={<p role="status">正在打开好友列表…</p>}>
                <FriendsPanel
                  key={state.user.id}
                  initial={friendsTab}
                  data={friendData}
                  self={state.user}
                  rooms={state.rooms}
                  hide={!!profileID}
                  onClose={() => setFriendsTab(undefined)}
                  onProfile={setProfileID}
                />
                </React.Suspense>
              </GameFeedback>
            )}
            {profileID && (
              <GameFeedback>
                <Modal
                  title={
                    passwordEditing
                      ? "修改密码"
                      : profileID === state.user.id
                        ? "个人资料与战绩"
                        : "玩家资料"
                  }
                  className="player-profile-modal"
                  onClose={() => setProfileID("")}
                >
                  {passwordEditing && profileID === state.user.id ? (
                    <PasswordForm
                      onCancel={() => setPasswordEditing(false)}
                      onChanged={async () => {
                        setPasswordEditing(false);
                        setNotice("密码已修改，其他设备需要重新登录。");
                        await refresh();
                      }}
                    />
                  ) : (
                    <>
                      {profileID === state.user.id && (
                        <div className="profile-account-actions">
                          {state.user.passwordChangeAllowed !== false ? (
                            <button
                              className="outline"
                              data-password-open
                              onClick={() => setPasswordEditing(true)}
                            >
                              <Lock size={17} />
                              修改密码
                            </button>
                          ) : (
                            <small>密码由服务器配置管理</small>
                          )}
                          <button
                            className="outline"
                            aria-label="退出登录"
                            disabled={busy}
                            onClick={() =>
                              void run(async () => {
                                await transitionActionScope(() =>
                                  api("/logout", {}),
                                );
                                history.replaceState(
                                  null,
                                  "",
                                  location.pathname,
                                );
                                catalogControls.reset();
                                setProfileID("");
                              })
                            }
                          >
                            <LogOut size={17} />
                            退出登录
                          </button>
                        </div>
                      )}
                      <React.Suspense fallback={<p role="status">正在加载玩家资料…</p>}>
                        <ProfilePage
                          key={profileID}
                          id={profileID}
                          self={state.user.id}
                          onFriendAdded={friendData.refresh}
                        />
                      </React.Suspense>
                    </>
                  )}
                </Modal>
              </GameFeedback>
            )}
            {room?.game && journalRoom === room.id && (
              <Modal title="对局日志" onClose={() => setJournalRoom("")}>
                <p>最近的行动在最上方，最多保留 80 条记录。</p>
                <div className="journal journal-dialog">
                  <ol tabIndex={0} aria-label="对局行动记录">
                    {room.game.log
                      .slice(-80)
                      .reverse()
                      .map((line, i) => (
                        <li key={`${room.version}-${i}`}>
                          <LogLine
                            line={line}
                            seats={room.seats}
                            seatColors={
                              room.game?.catan
                                ? room.seats.map((_, seat) =>
                                    catanSeatColor(room.game!.catan!, seat),
                                  )
                                : undefined
                            }
                          />
                        </li>
                      ))}
                    {!room.game.log.length && <li>牌已洗好，祝你好运。</li>}
                  </ol>
                </div>
              </Modal>
            )}
            {room && (
              <Chat
                key={`${state.user.id}:${room.id}`}
                room={room}
                userId={state.user.id}
                fullscreenTarget={chatFullscreenTarget}
                send={async (text, nonce) => {
                  await api(`/rooms/${room.id}/chat`, { text, nonce });
                  await refresh();
                }}
              />
            )}
            {rules && room && (
              <Modal
                title={`${gameName(room!.kind)} · 玩法速查`}
                className="rules-modal"
                onClose={() => setRules(false)}
              >
                <Rules
                  kind={room!.kind}
                  room={room}
                  sgOptions={
                    room.game?.sanguosha?.options || room.sanguoshaOptions
                  }
                  railMap={
                    room!.game?.rail?.mapInfo ||
                    state.railMaps?.find(
                      (m) => m.id === (room!.railMap || "usa"),
                    )
                  }
                />
              </Modal>
            )}
          </div>
        </RailMapsContext.Provider>
      </AssetsContext.Provider>
    </ProfileContext.Provider>
  );
}
setBrandIcon();
createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    {/^\/releases(?:\/|$)/.test(location.pathname) ? (
      <React.Suspense
        fallback={<main className="loading">正在加载更新日志…</main>}
      >
        <ReleaseHistory />
      </React.Suspense>
    ) : (
      <>
        <App />
        <DesktopUpdate />
        <VersionUpdateNotice />
      </>
    )}
  </React.StrictMode>,
);

function Waiting(props: Parameters<typeof LegacyWaiting>[0]) {
  return isIndependentGame(props.room.kind) ? (
    <Runtime kind={props.room.kind}>
      <ModuleWaiting {...props} />
    </Runtime>
  ) : (
    <LegacyWaiting {...props} />
  );
}

function Players(props: Parameters<typeof LegacyPlayers>[0]) {
  return isIndependentGame(props.room.kind) ? (
    <ModulePlayers {...props} />
  ) : (
    <LegacyPlayers {...props} />
  );
}

function Turn(props: Parameters<typeof LegacyTurn>[0]) {
  return isIndependentGame(props.room.kind) ? (
    <ModuleTurn {...props} />
  ) : (
    <LegacyTurn {...props} />
  );
}

function Rules(props: Parameters<typeof LegacyRules>[0]) {
  return isIndependentGame(props.kind) ? (
    <ModuleRules {...props} />
  ) : (
    <LegacyRules {...props} />
  );
}
