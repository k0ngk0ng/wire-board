import { useEffect, useRef, useSyncExternalStore } from "react";
import { Download, Ellipsis, History } from "lucide-react";

function subscribe(listener: () => void) {
  const media = window.matchMedia("(max-width: 990px)");
  media.addEventListener("change", listener);
  return () => media.removeEventListener("change", listener);
}

export function WebLinks({
  compact = false,
  desktop = false,
}: {
  compact?: boolean;
  desktop?: boolean;
}) {
  const small = useSyncExternalStore(
    subscribe,
    () => window.matchMedia("(max-width: 990px)").matches,
    () => false,
  );
  const popup = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    const menu = popup.current;
    if (!menu) return;
    const close = () => {
      menu.open = false;
    };
    const outside = (event: PointerEvent) => {
      if (!menu.contains(event.target as Node)) close();
    };
    const keyboard = (event: KeyboardEvent) => {
      if (event.key === "Escape" && menu.open) {
        close();
        menu.querySelector("summary")?.focus();
      }
    };
    window.addEventListener("pointerdown", outside);
    window.addEventListener("keydown", keyboard);
    window.addEventListener("hashchange", close);
    return () => {
      window.removeEventListener("pointerdown", outside);
      window.removeEventListener("keydown", keyboard);
      window.removeEventListener("hashchange", close);
    };
  }, [small]);
  if (small !== compact) return null;
  const links = (
    <section aria-label="应用与版本" className="jv-utility-links">
      {desktop ? (
        <a href="#updates" data-update-link>
          <Download />
          客户端更新
        </a>
      ) : (
        <a href="#client" data-client-link>
          <Download />
          下载客户端
        </a>
      )}
      <a href="/releases" data-history-link>
        <History />
        更新日志
      </a>
    </section>
  );
  return small ? (
    <details className="jv-utility" ref={popup}>
      <summary data-utility-toggle aria-label="更多操作">
        <Ellipsis />
      </summary>
      {links}
    </details>
  ) : (
    links
  );
}
