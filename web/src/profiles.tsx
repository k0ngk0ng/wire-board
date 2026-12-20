import { createContext, useContext } from "react";
import type { User } from "./types";
import { NetworkSignal } from "./ui/network-signal";

export const ProfileContext = createContext<(id: string) => void>(() => {});
export function PlayerName({
  user,
  children,
}: {
  user: User & { bot?: boolean };
  children?: React.ReactNode;
}) {
  const open = useContext(ProfileContext);
  return user.bot ? (
    <span className="player-name" title={user.name}>
      {children || user.name}
    </span>
  ) : (
    <>
      <button
        type="button"
        className="player-link player-name"
        title={`查看 ${user.name} 的玩家页面`}
        onClick={() => open(user.id)}
      >
        {children || user.name}
      </button>
      {!children && user.network && (
        <NetworkSignal info={user.network} name={user.name} />
      )}
    </>
  );
}
