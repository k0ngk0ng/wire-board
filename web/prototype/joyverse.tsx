import { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { ArrowLeft, BookOpen, Flag, LogOut, Users } from "lucide-react";
import { gameModule, gameName } from "../src/game-api/registry";
import { gameDefaultPlayers } from "../src/game-api/default-players";
import { ModuleCover, ModuleWaiting } from "../src/game-api/host";
import { ProfileContext } from "../src/profiles";
import { ProfilePage, Leaderboard } from "../src/ui/profile-details";
import { Auth } from "../src/ui/auth";
import { Modal } from "../src/ui/board-host";
import { Brand, setBrandIcon } from "../src/ui/brand";
import { Launcher, type LoginAction } from "../src/ui/launcher";
import { useCatalog } from "../src/ui/launcher-catalog";
import { Lobby } from "../src/ui/game-lobby";
import FriendsPanel from "../src/ui/friends-panel";
import {
  type Friend,
  type FriendTab,
  useFriends,
} from "../src/ui/friends";
import { RoomToolButton } from "../src/ui/room-tool-button";
import { SoundControls } from "../src/ui/sound-controls";
import type { Room, User } from "../src/types";
import { ControllerSettings } from "../src/controllers/Settings";
import { WishDialog } from "../src/wishes";
import "../src/style.css";
import "../src/admin.css";
import "../src/ui/lobby-theme.css";
import "../src/ui/room-waiting.css";
import "../src/ui/platform.css";
import "./joyverse.css";

declare const demoGames: string[];
declare const demoBoards: string[];
const me = { id: "demo", name: "乐境玩家" };
const players = [
  "海盐",
  "南风",
  "松间月",
  "阿澈",
  "卡布奇诺",
  "小满",
  "小宇",
  "林夕",
  "小北",
].map((name, index) => ({ name, id: "player" + index }));
let relations: Friend[] = players.slice(0, 7).map((user, index) => ({
  ...user,
  relationship: index === 5 ? "incoming" : index === 6 ? "outgoing" : "friends",
  online: index < 4,
}));
const ranking = [...players.slice(0, 2), me, ...players.slice(2, 5)].map(
  (user, i) => ({
    ...user,
    rank: i + 1,
    points: 1280 - i * 56,
    played: 42 - i,
    wins: 26 - i,
  }),
);
const seat = (user: User, ready = true, bot = false) => ({
  ...user,
  ready,
  bot,
  left: false,
});
function demoRoom(kind: string, playing = false): Room {
  const meta = gameModule(kind)!;
  const capacity = gameDefaultPlayers(meta);
  const occupants = playing
    ? players.slice(0, capacity)
    : players.slice(2, Math.min(5, capacity + 1));
  return {
    kind,
    name: playing ? "晚间对决" : "一起玩吧",
    id: playing ? "c3906b2f" : "90c478a2",
    capacity,
    status: playing ? "playing" : "waiting",
    seats: occupants.map((person) => seat(person)),
    updated: playing ? 1 : 2,
    host: occupants[0].id,
    locked: false,
    version: 1,
    you: -1,
    spectatorCount: playing ? 2 : 0,
  };
}
const demoHistory = ["gomoku", "splendor", "racing", "basketball"].map(
  (kind, index) => ({
    kind,
    id: "history" + index,
    room: gameName(kind) + "友谊赛",
    status: "finished",
    rated: true,
    ended: Math.floor(Date.now() / 1000) - 86400 * (index + 1),
    players: [
      { ...me, won: index !== 2, ratingDelta: index === 2 ? -5 : 20 },
      {
        ...players[index],
        won: index === 2,
        ratingDelta: index === 2 ? 20 : -5,
      },
    ],
  }),
);
const keys = {
  up: "ArrowUp",
  down: "ArrowDown",
  left: "ArrowLeft",
  right: "ArrowRight",
  confirm: "Enter",
  cancel: "Escape",
};
const buttons = Object.keys(keys).map((id, index) => ({
  id,
  label: ["向上选择", "向下选择", "向左选择", "向右选择", "确认", "取消"][
    index
  ],
}));
const models = demoGames.map((gameId) => ({
  id: "game:" + gameId,
  gameId,
  name: gameName(gameId),
  buttons,
  defaults: { revision: 1, keyboard: keys, turboHz: 5 },
}));
const profiles = Object.fromEntries(
  models.map((model) => [model.id, model.defaults]),
);
const wishes: {
  id: string;
  text: string;
  createdAt: number;
  status: string;
  userName: string;
  questionCount: number;
}[] = [];
function sample(url: URL, payload?: BodyInit | null) {
  const body = typeof payload === "string" ? payload : "{}";
  if (url.pathname === "/api/controllers") return { models, profiles };
  if (url.pathname.startsWith("/api/controllers/")) {
    const key = decodeURIComponent(url.pathname.split("/")[3]);
    profiles[key] = JSON.parse(body);
    return profiles[key];
  }
  if (url.pathname === "/api/wishes") {
    if (payload instanceof FormData)
      wishes.unshift({
        id: String(wishes.length + 1),
        text: String(payload.get("text") ?? ""),
        createdAt: Math.floor(Date.now() / 1000),
        status: "pending",
        userName: me.name,
        questionCount: 0,
      });
    return { wishes };
  }
  const id = url.pathname.split("/")[3];
  if (url.pathname === "/api/friends") return { friends: relations };
  if (url.pathname === "/api/leaderboard")
    return { players: ranking, self: ranking[2], hasMore: false };
  if (url.pathname === "/api/players")
    return {
      players: players.filter((item) =>
        item.name.includes(url.searchParams.get("q") ?? ""),
      ),
    };
  const user = players.find((person) => person.id === id) ?? me;
  if (url.pathname.endsWith("/friend")) {
    const command = JSON.parse(body ?? "{}").action;
    relations = relations.filter((item) => item.id !== id);
    if (command !== "remove")
      relations.push({
        ...user,
        relationship: command === "accept" ? "friends" : "outgoing",
        online: command === "accept",
      });
    return { ok: true };
  }
  if (url.pathname.startsWith("/api/players/"))
    return {
      user,
      rating: ranking.find((person) => person.id === id) ?? ranking[2],
      history: demoHistory.map((item) => ({
        ...item,
        players: item.players.map((player) =>
          player.id === me.id
            ? { ...player, ...user }
            : player.id === user.id
              ? { ...player, ...me }
              : player,
        ),
      })),
      stats: {
        gomoku: { wins: 9, played: 15 },
        splendor: { wins: 7, played: 10 },
        racing: { wins: 3, played: 7 },
        basketball: { wins: 5, played: 8 },
      },
      total: 4,
      hasMore: false,
      relationship:
        id === me.id
          ? "self"
          : (relations.find((row) => row.id === id)?.relationship ?? "none"),
    };
  return {};
}
window.fetch = async (input, options) =>
  new Response(
    JSON.stringify(
      sample(
        new URL(String(input), "https://demo.invalid"),
        String(options?.body ?? "{}"),
      ),
    ),
    { headers: { "Content-Type": "application/json" } },
  );

function Prototype() {
  const [signedIn, setSignedIn] = useState(false);
  const [intent, setIntent] = useState<LoginAction>();
  const resume = useRef<LoginAction | undefined>(undefined);
  const [profile, showProfile] = useState("");
  const [tab, setTab] = useState<FriendTab>();
  const [room, setRoom] = useState<Room>();
  const [overlay, setOverlay] = useState("");
  const [sound, setSound] = useState(true);
  const [volume, setVolume] = useState(0.5);
  const [result, setResult] = useState(false);
  const catalog = useCatalog();
  const contacts = useFriends(signedIn ? me.id : undefined, !!tab, !!room);
  const [friendRoom] = useState(() => demoRoom("chess", true));
  const openFriends = (next: FriendTab = "list") =>
    signedIn ? setTab(next) : setIntent({ type: "friends" });
  const account = (id: string) =>
    signedIn ? showProfile(id) : setIntent({ type: "profile" });
  const gated = (type: "controls" | "wishes" | "leaderboard") =>
    signedIn ? setOverlay(type) : setIntent({ type });
  useEffect(() => {
    const links = (event: MouseEvent) => {
      if (
        event.target instanceof Element &&
        event.target.closest("a[href^='/releases']")
      ) {
        event.preventDefault();
        setIntent(undefined);
        setOverlay("releases");
      }
    };
    document.addEventListener("click", links);
    return () => document.removeEventListener("click", links);
  }, [intent]);
  const enter = (selected: Room) => {
    window.scrollTo(0, 0);
    setRoom(selected);
  };
  const showLobby = (kind: string) => {
    const waiting = demoRoom(kind);
    const match = demoRoom(kind, true);
    return (
      <Lobby
        kind={kind}
        state={{
          availableGames: demoGames,
          rooms: waiting.capacity > 1 ? [waiting, match] : [match],
        }}
        busy={false}
        onCreate={() =>
          enter({
            ...waiting,
            name: me.name + "的房间",
            host: me.id,
            you: 0,
            seats: [seat(me, waiting.capacity === 1)],
          })
        }
        onJoin={(target) =>
          enter({
            ...target,
            you: target.seats.length,
            seats: [...target.seats, seat(me, false)],
          })
        }
        onWatch={enter}
        onResumeSave={() => {}}
      />
    );
  };
  const start = () => {
    if (room) {
      enter({ ...room, status: "playing" });
      setResult(false);
    }
  };
  const command = (name: string, values: Record<string, unknown> = {}) => {
    if (!room) return;
    if (name === "start") start();
    if (name === "add_bot") {
      const index = Array.from(
        { length: room.capacity },
        (value, i) => i + 1,
      ).find((i) => !room.seats.some((item) => item.id === "bot" + i))!;
      setRoom({
        ...room,
        seats: [
          ...room.seats,
          seat({ id: "bot" + index, name: "电脑 " + index }, true, true),
        ],
      });
    }
    if (name === "remove_bot")
      setRoom({
        ...room,
        seats: room.seats.filter((item) => item.id !== values.target),
      });
    if (name === "ready") {
      if (
        room.host !== me.id &&
        room.seats.length >= gameModule(room.kind)!.minPlayers
      )
        start();
      else
        setRoom({
          ...room,
          seats: room.seats.map((item) =>
            item.id === me.id ? { ...item, ready: !item.ready } : item,
          ),
        });
    }
    if (name === "room_settings")
      setRoom({
        ...room,
        locked: !!values.roomPassword,
        capacity: Number(values.capacity ?? room.capacity),
      });
  };
  const logout = () => {
    showProfile("");
    setSignedIn(false);
    setRoom(undefined);
    setTab(undefined);
    catalog.reset();
    history.replaceState(null, "", "#store");
  };
  return (
    <ProfileContext.Provider value={account}>
      {room ? (
        <div>
          <header className="topbar demo-top">
            <a
              href="#store"
              className="logo"
              aria-label="乐境首页"
              onClick={() => setRoom(undefined)}
            >
              <Brand />
            </a>
            <div className="demo-actions">
              <button aria-label="好友" onClick={() => openFriends()}>
                <Users />
              </button>
              <button className="jv-profile" onClick={() => account(me.id)}>
                {me.name}
              </button>
            </div>
          </header>
          <main
            className={
              "room-page" + (room.status === "playing" ? " playing" : "")
            }
          >
            <div className="room-heading">
              <div>
                <span className="eyebrow">
                  {gameName(room.kind)} / 房间 {room.id.toUpperCase()}
                </span>
                <h1>{room.name}</h1>
              </div>
              <div className="room-tools">
                <RoomToolButton
                  label="玩法速查"
                  onClick={() => setOverlay("rules")}
                >
                  <BookOpen />
                </RoomToolButton>
                <RoomToolButton
                  label="离开房间"
                  onClick={() => {
                    setResult(false);
                    setRoom(undefined);
                  }}
                >
                  <ArrowLeft />
                </RoomToolButton>
              </div>
            </div>
            {room.status === "waiting" ? (
              <ModuleWaiting
                room={room}
                host={room.host === me.id}
                command={command}
                busy={false}
              />
            ) : (
              <section data-demo-match>
                <div className="demo-match-actions">
                  <span>离线演示 · 对局预览</span>
                  <button className="primary" onClick={() => setResult(true)}>
                    <Flag size={18} />
                    查看结算
                  </button>
                </div>
                {room.kind === "gomoku" ? (
                  <picture>
                    <source media="(max-width:540px)" srcSet={demoBoards[1]} />
                    <img
                      className="demo-board"
                      src={demoBoards[0]}
                      alt="五子棋对局画面"
                    />
                  </picture>
                ) : (
                  <ModuleCover kind={room.kind} />
                )}
              </section>
            )}
            {result && (
              <Modal
                title="本局结果"
                className="match-result-modal"
                dismissible={false}
                onClose={() => {}}
              >
                <div className="results">
                  <h2>{room.seats[0].name} 获胜</h2>
                  <p>离线演示 · 不计积分</p>
                </div>
                <div className="result-actions">
                  <button className="outline" onClick={() => setResult(false)}>
                    查看最终画面
                  </button>
                  <button
                    className="primary"
                    onClick={() => {
                      setResult(false);
                      setRoom({
                        ...room,
                        status: "waiting",
                        seats: room.seats.map((player) => ({
                          ...player,
                          ready: !!player.bot || room.capacity === 1,
                        })),
                      });
                    }}
                  >
                    返回房间
                  </button>
                </div>
              </Modal>
            )}
          </main>
        </div>
      ) : (
        <Launcher
          key={signedIn ? "demo" : "guest"}
          catalogControls={catalog}
          state={{
            availableGames: demoGames,
            rooms: [friendRoom],
            user: signedIn ? me : undefined,
            version: "demo",
          }}
          login={(value) => setIntent(value ?? { type: "login" })}
          resume={() => {
            const value = resume.current;
            resume.current = undefined;
            return value;
          }}
          friends={contacts.records}
          openFriends={openFriends}
          profile={account}
          controls={() => gated("controls")}
          leaderboard={() => gated("leaderboard")}
          wishes={() => gated("wishes")}
          network={<small>离线演示</small>}
          lobby={showLobby}
          audio={
            <SoundControls
              enabled={sound}
              volume={volume}
              onMute={() => setSound(!sound)}
              onVolume={setVolume}
              onPreview={async () => "离线演示"}
            />
          }
        />
      )}
      {intent && (
        <Auth
          demo
          busy={false}
          invited={false}
          error=""
          onClose={() => setIntent(undefined)}
          submit={() => {
            resume.current = { ...intent, scroll: window.scrollY };
            setIntent(undefined);
            setSignedIn(true);
          }}
        />
      )}
      {tab && (
        <FriendsPanel
          data={contacts}
          self={me}
          rooms={[friendRoom]}
          initial={tab}
          hide={!!profile}
          onClose={() => setTab(undefined)}
          onProfile={account}
        />
      )}
      {profile && (
        <Modal
          title={profile === me.id ? "个人资料与战绩" : "玩家资料"}
          className="player-profile-modal"
          onClose={() => showProfile("")}
        >
          {profile === me.id && (
            <div className="profile-account-actions">
              <button className="outline" onClick={logout}>
                <LogOut size={17} />
                退出登录
              </button>
            </div>
          )}
          <ProfilePage
            key={profile}
            id={profile}
            self={me.id}
            onFriendAdded={contacts.refresh}
          />
        </Modal>
      )}
      {overlay === "controls" && (
        <ControllerSettings
          userId={me.id}
          availableGames={demoGames}
          onClose={() => setOverlay("")}
        />
      )}
      {overlay === "wishes" && (
        <WishDialog onClose={() => setOverlay("")} onChanged={async () => {}} />
      )}
      {overlay &&
        overlay !== "controls" &&
        overlay !== "wishes" &&
        !profile && (
          <Modal
            title={
              (
                {
                  leaderboard: "积分排行榜",
                  rules: "玩法速查",
                  releases: "更新日志",
                } as Record<string, string>
              )[overlay]
            }
            onClose={() => setOverlay("")}
          >
            {overlay === "leaderboard" ? (
              <Leaderboard />
            ) : overlay === "rules" && room ? (
              <p>{gameModule(room.kind)?.description}</p>
            ) : overlay === "releases" ? (
              <p>Joyverse 乐境 · 网页版离线原型</p>
            ) : (
              <p>Coming Soon</p>
            )}
          </Modal>
        )}
    </ProfileContext.Provider>
  );
}
setBrandIcon();
createRoot(document.getElementById("root")!).render(<Prototype />);
