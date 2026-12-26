import { useCallback, useEffect, useRef, useState } from "react";
import { gameName } from "../game-api/registry";
import type { Room, User } from "../types";
import { api } from "./board-host";

export type Friend = Pick<User, "id" | "name"> & {
  relationship: "incoming" | "outgoing" | "friends";
  online?: boolean;
};
export type FriendTab = "list" | "requests" | "add";

export function playingFriends(rooms: Room[]) {
  const playing = new Map<string, string>();
  for (const room of rooms) {
    if (room.status === "playing")
      for (const seat of room.seats)
        if (!seat.bot && !seat.left) playing.set(seat.id, gameName(room.kind));
  }
  return playing;
}

export function useFriends(
  account: string | undefined,
  open: boolean,
  inRoom: boolean,
) {
  const [records, setRecords] = useState<Friend[]>([]);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const revision = useRef(0);
  const refresh = useCallback(async () => {
    if (!account) return;
    const current = ++revision.current;
    setLoading(true);
    try {
      const result = await api("/friends");
      if (current === revision.current) {
        setRecords(result.friends ?? []);
        setError("");
      }
    } catch (reason) {
      if (current === revision.current)
        setError(reason instanceof Error ? reason.message : "无法读取好友列表");
    } finally {
      if (current === revision.current) setLoading(false);
    }
  }, [account]);
  useEffect(() => {
    setRecords([]);
    setError("");
    return () => {
      revision.current++;
    };
  }, [account]);
  useEffect(() => {
    if (!account || (inRoom && !open)) return;
    const reload = () => {
      if (!document.hidden) void refresh();
    };
    reload();
    const timer = window.setInterval(reload, open ? 12000 : 60000);
    window.addEventListener("focus", reload);
    return () => {
      revision.current++;
      clearInterval(timer);
      window.removeEventListener("focus", reload);
    };
  }, [account, inRoom, open, refresh]);
  return { records, loading, refresh, error };
}
