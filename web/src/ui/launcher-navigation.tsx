import type { ReactNode } from "react";
import type { LucideIcon } from "lucide-react";
import { Brand } from "./brand";
import "./launcher.css";

type NavigationItem = readonly [string, string, LucideIcon, string?];

export function LauncherNavigation({
  label,
  items,
  active,
  onSelect,
  onHome,
  className,
  children,
}: {
  label: string;
  items: readonly NavigationItem[];
  active: string;
  onSelect: (id: string) => void;
  onHome?: () => void;
  className?: string;
  children?: ReactNode;
}) {
  return (
    <aside className="jv-side">
      <a
        href={onHome ? "#store" : "/"}
        aria-label="乐境首页"
        onClick={(event) => {
          if (!onHome) return;
          event.preventDefault();
          onHome();
        }}
      >
        <Brand />
      </a>
      <nav className={className} aria-label={label}>
        {items.map(([id, name, Icon, shortName]) => (
          <button
            key={id}
            data-nav={id}
            data-sdk-link={id === "sdk" ? "" : undefined}
            data-short-name={shortName}
            aria-label={name}
            aria-current={active === id ? "page" : undefined}
            onClick={() => onSelect(id)}
          >
            <Icon />
            <span>{name}</span>
          </button>
        ))}
      </nav>
      {children}
    </aside>
  );
}
