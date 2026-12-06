import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Board } from '../web/Board';
import type { GameEvent, Player, View } from '../web/types';
import type { TargetHit } from '../web/target-id';
import type { FeedbackKind } from '../web/feedback';

declare global {
  interface Window {
    cs16HudAudit: {
      setWeapon: (weapon: string, nextAttack?: number) => void;
      fireShot: (weapon: string) => void;
      setAlive: (alive: boolean) => void;
      setTarget: (hit: TargetHit | undefined) => void;
      setBlinded: (blinded: boolean) => void;
      killSeat: (seat: number) => void;
      feedbacks: { kind: FeedbackKind; at: number }[];
      inputs: Record<string, unknown>[];
      setCrosshairTarget?: (hit: TargetHit | undefined) => void;
    };
  }
}

function makePlayer(seat: number, team: string, alive: boolean, weapon: string, health?: number): Player {
  return {
    seat,
    team,
    character: team === 'ct' ? 'urban' : 'terror',
    x: seat * 200 * 256,
    y: 0,
    z: 36 * 256,
    vx: 0,
    vy: 0,
    vz: 0,
    yaw: 0,
    pitch: 0,
    alive,
    life: 1,
    visible: true,
    health: health ?? 100,
    armor: 100,
    helmet: true,
    money: 16000,
    weapon,
    ammo: 30,
    reserve: 90,
    inventory: [
      { id: 'ak47', ammo: 30, reserve: 90 },
      { id: 'mp5navy', ammo: 30, reserve: 120 },
      { id: 'm3', ammo: 8, reserve: 32 },
      { id: 'hegrenade', ammo: 1, reserve: 0 },
      { id: 'knife', ammo: 0, reserve: 0 },
    ],
    kills: 0,
    deaths: 0,
    crouch: false,
    grounded: true,
    receivedSeq: 0,
    appliedSeq: 0,
    nextAttack: 0,
  };
}

function makeView(): View {
  return {
    schema: 1,
    epoch: 'hud-grenade-audit',
    serverAt: 1000,
    startAt: 0,
    frame: 200,
    mapId: 'de_dust2',
    rulesSHA256: 'a'.repeat(64),
    options: { map: 'de_dust2', roundSeconds: 120, maxRounds: 10, friendlyFire: false, teams: ['ct', 'ct', 'ct', 't'], characters: ['urban', 'gsg9', 'sas', 'terror'] },
    players: [
      makePlayer(0, 'ct', true, 'ak47', 100),
      makePlayer(1, 'ct', true, 'm4a1', 78),
      makePlayer(2, 'ct', true, 'mp5navy', 95),
      { ...makePlayer(3, 't', true, 'ak47'), health: undefined as unknown as number },
    ],
    events: [],
    eventId: 0,
    round: 1,
    phase: 'live',
    phaseEndsAt: 12200,
    teamScores: [0, 0],
    bomb: { x: 0, y: 0, z: 0, carrier: -1, planted: false, dropped: false, explodesAt: 0, defuser: -1, defuseAt: 0 },
    hostages: [{ id: 1, x: 300 * 256, y: 0, z: 0, health: 88, following: -1, rescued: false }],
    grenades: [],
    drops: [],
    brushes: [],
    finished: false,
    you: 0,
    canAct: true,
  };
}

const room = {
  id: 'hud-audit-room',
  name: 'HUD Audit',
  game: 'cs16',
  status: 'playing',
  you: 0,
  spectating: false,
  seats: [
    { id: 'u0', name: '玩家甲', bot: false, ready: true, connected: true, autoPlay: false, left: false },
    { id: 'u1', name: '反恐队员一', bot: false, ready: true, connected: true, autoPlay: false, left: false },
    { id: 'u2', name: '反恐队员二', bot: false, ready: true, connected: true, autoPlay: false, left: false },
    { id: 'u3', name: '匪徒头目', bot: false, ready: true, connected: true, autoPlay: false, left: false },
  ],
};

function App() {
  const [view, setView] = useState<View>(() => makeView());
  window.cs16HudAudit.setWeapon = (weapon, nextAttack = 0) => {
    setView(previous => ({
      ...previous,
      frame: previous.frame + 1,
      players: previous.players.map(player => player.seat === 0 ? { ...player, weapon, ammo: weapon === 'hegrenade' ? 1 : 30, nextAttack } : player),
    }));
  };
  window.cs16HudAudit.fireShot = weapon => {
    setView(previous => {
      const id = previous.eventId + 1;
      const frame = previous.frame + 1;
      const event: GameEvent = { id, frame, type: 'shot', seat: 0, weapon, life: 1, x: 0, y: 0, z: 36 * 256 };
      return {
        ...previous,
        frame,
        eventId: id,
        events: [...previous.events.slice(-8), event],
      };
    });
  };
  window.cs16HudAudit.setAlive = alive => {
    setView(previous => ({
      ...previous,
      frame: previous.frame + 1,
      canAct: alive,
      players: previous.players.map(player => player.seat === 0 ? { ...player, alive, deathAt: alive ? 0 : previous.frame - 300 } : player),
    }));
  };
  window.cs16HudAudit.setTarget = hit => {
    window.cs16HudAudit.setCrosshairTarget?.(hit);
  };
  window.cs16HudAudit.setBlinded = blinded => {
    setView(previous => ({
      ...previous,
      frame: previous.frame + 1,
      players: previous.players.map(player => player.seat === 0 ? { ...player, flashUntil: blinded ? previous.frame + 500 : 0, flashStrength: blinded ? 1000 : 0 } : player),
    }));
  };
  window.cs16HudAudit.killSeat = seat => {
    setView(previous => ({
      ...previous,
      frame: previous.frame + 1,
      players: previous.players.map(player => player.seat === seat ? { ...player, alive: false } : player),
    }));
  };
  const noopAudio = {
    playWithFallback: async () => {},
    prepare: async () => {},
    effect: async () => {},
    stopEffect: () => {},
    spatial: async () => {},
    spatialListener: () => {},
    stopSpatial: () => {},
  };
  return <Board
    room={room as never}
    data={view}
    assets="/cs16"
    sound={false}
    audioEnabled={false}
    busy={false}
    inputWindow={8}
    clock={{ paused: false, remainingMs: 120000 }}
    audio={noopAudio as never}
    act={async action => { window.cs16HudAudit.inputs.push(action as Record<string, unknown>); }}
  />;
}

window.cs16HudAudit = {
  setWeapon: () => {},
  fireShot: () => {},
  setAlive: () => {},
  setTarget: () => {},
  setBlinded: () => {},
  killSeat: () => {},
  feedbacks: [],
  inputs: [],
};

createRoot(document.getElementById('root')!).render(<App />);
