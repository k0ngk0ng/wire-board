import { categories } from "./game-category";

export function LobbyCategories({
  value,
  onChange,
}: {
  value: string;
  onChange: (category: string) => void;
}) {
  return (
    <nav
      className="lobby-categories"
      role="tablist"
      aria-label="游戏分类"
      aria-orientation="vertical"
    >
      {categories.map(([key, name], index) => (
        <button
          type="button"
          role="tab"
          id={`lobby-category-${key}`}
          key={key}
          data-category-tab={key}
          aria-selected={value === key}
          aria-controls="lobby-room-panel"
          tabIndex={value === key ? 0 : -1}
          onClick={() => onChange(key)}
          onKeyDown={(event) => {
            const next =
              event.key === "ArrowDown"
                ? (index + 1) % categories.length
                : event.key === "ArrowUp"
                  ? (index + categories.length - 1) % categories.length
                  : event.key === "Home"
                    ? 0
                    : event.key === "End"
                      ? categories.length - 1
                      : -1;
            if (next < 0) return;
            event.preventDefault();
            const selected = categories[next][0];
            onChange(selected);
            document.getElementById(`lobby-category-${selected}`)?.focus();
          }}
        >
          {key === "all" ? "全部" : name}
        </button>
      ))}
    </nav>
  );
}
