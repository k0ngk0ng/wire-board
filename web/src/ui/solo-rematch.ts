import type { Room } from "../types";

const activeHost = (room: Room, user: string) =>
  !room.spectating &&
  room.host === user &&
  room.seats.some((seat) => seat.id === user && !seat.bot && !seat.left);

export function canQuickRematch(room: Room, user: string) {
  return activeHost(room, user) && ["finished", "closed"].includes(room.status);
}

export async function quickRematch(
  id: string,
  user: string,
  read: () => Promise<Room | undefined>,
  send: (room: Room, type: string) => Promise<unknown>,
) {
  let room = await read();
  if (!room || room.id !== id || !canQuickRematch(room, user))
    throw Error("当前牌桌不能直接重开");
  const roster = room.seats
    .filter((seat) => !seat.left)
    .map((seat) => seat.id)
    .join(":");
  for (const type of ["rematch", "ready", "start"]) {
    if (room.id !== id) throw Error("牌桌已变化，请返回当前房间");
    if (
      !activeHost(room, user) ||
      room.seats
        .filter((seat) => !seat.left)
        .map((seat) => seat.id)
        .join(":") !== roster
    )
      throw Error("玩家已变化，请在房间中确认准备");
    if (type !== "rematch" && room.status !== "waiting")
      throw Error("牌桌状态已变化，请重试");
    if (type === "ready" && room.seats.find((seat) => seat.id === user)?.ready)
      continue;
    if (type === "start" && room.seats.some((seat) => !seat.bot && !seat.ready))
      return room;
    await send(room, type);
    const next = await read();
    if (!next) throw Error("牌桌已关闭");
    room = next;
  }
  return room;
}
