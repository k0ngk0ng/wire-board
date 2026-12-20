import { useState, type ReactNode } from "react";
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Heart,
  LayoutGrid,
  List,
} from "lucide-react";
import { gameModule, gameName } from "../game-api/registry";
import { formatPlayerCounts } from "../game-api/default-players";
import { ModuleCover } from "../game-api/host";
import type { State } from "../types";
import { categories, matchesCategory } from "./game-category";
import type { useDownloads } from "./downloads";

export const categoryName = (kind: string) =>
  categories.find(
    ([id]) => id === (gameModule(kind)?.category ?? "board"),
  )?.[1];
export function Art({ kind }: { kind: string }) {
  return (
    <span className="jv-art">
      <ModuleCover kind={kind} mini />
    </span>
  );
}
export function Details({ kind }: { kind: string }) {
  return (
    <span className="jv-details">
      {categoryName(kind)}
      <span>{formatPlayerCounts(gameModule(kind)!)} 人</span>
    </span>
  );
}
export function useCatalog() {
  const [category, setCategory] = useState("all");
  const [query, setQuery] = useState("");
  const [slide, setSlide] = useState(0);
  const [layout, setLayout] = useState("grid");
  const [sort, setSort] = useState("default");
  const [filter, setFilter] = useState("all");
  const [feature, setFeature] = useState("all");
  function reset() {
    setQuery("");
    setCategory("all");
    setSort("default");
    setFilter("all");
    setFeature("all");
  }
  return {
    category,
    setCategory,
    query,
    setQuery,
    slide,
    setSlide,
    layout,
    setLayout,
    sort,
    setSort,
    filter,
    setFilter,
    feature,
    setFeature,
    reset,
  };
}

type CatalogProps = {
  page: string;
  state: Pick<State, "saves">;
  available: string[];
  recent: string[];
  wishlist: string[];
  controls: ReturnType<typeof useCatalog>;
  downloads: ReturnType<typeof useDownloads>;
  go: (next: string) => void;
  wishlistButton: (kind: string) => ReactNode;
  empty: (title: string, reset?: boolean) => ReactNode;
};

export function GameCatalog({
  page,
  state,
  available,
  recent,
  wishlist,
  controls,
  downloads,
  go,
  wishlistButton,
  empty,
}: CatalogProps) {
  const {
    category,
    setCategory,
    query,
    slide,
    setSlide,
    layout,
    setLayout,
    sort,
    setSort,
    filter,
    feature,
    setFeature,
  } = controls;
  const installed = downloads.installed;
  const isLibrary = page === "library";
  const lists: Record<string, string[]> = {
    all: available,
    downloaded: installed,
    missing: available.filter((id) => !installed.includes(id)),
    saved: available.filter((id) =>
      state.saves?.some((save) => save.kind === id),
    ),
    recent: recent.filter((id) => available.includes(id)),
    favorites: available.filter((id) => wishlist.includes(id)),
  };
  const selected =
    page === "wishlist"
      ? lists.favorites
      : isLibrary
        ? lists[filter]
        : available;
  const term = query.trim().toLowerCase();
  const visible = selected.filter((id) => {
    const meta = gameModule(id)!;
    const matches =
      feature === "all" ||
      (feature === "bots" && meta.supportsBots) ||
      (feature === "one" && meta.minPlayers === 1) ||
      (feature === "many" && meta.maxPlayers > 2) ||
      (feature === "live" && meta.realtime);
    return (
      matches &&
      matchesCategory(id, category) &&
      (gameName(id) + " " + id).toLowerCase().includes(term)
    );
  });
  if (sort === "name")
    visible.sort((a, b) => gameName(a).localeCompare(gameName(b), "zh-CN"));
  if (sort === "recent")
    visible.sort(
      (a, b) =>
        (downloads.history.find((item) => item.kind === b)?.time ?? 0) -
        (downloads.history.find((item) => item.kind === a)?.time ?? 0),
    );
  const featured = Array.from(
    new Set(["racing", "pal", "basketball", "splendor", "rail", ...available]),
  )
    .filter((id) => available.includes(id))
    .slice(0, 5);
  const hero = featured.length ? featured[slide % featured.length] : undefined;
  const cards = (
    <div
      className={"jv-grid" + (isLibrary && layout === "list" ? " jv-list" : "")}
    >
      {visible.map((id) => (
        <button
          className="jv-card"
          data-game-card={id}
          key={id}
          onClick={() => go("game/" + id)}
        >
          <Art kind={id} />
          <span className="jv-card-info">
            <strong>{gameName(id)}</strong>
            <Details kind={id} />
          </span>
          <span className="jv-price">
            {installed.includes(id) ? (
              <>
                <Check />
                已下载
              </>
            ) : (
              "免费"
            )}
          </span>
          {wishlist.includes(id) && (
            <Heart
              aria-label="已收藏"
              className="jv-favorite"
              fill="currentColor"
            />
          )}
        </button>
      ))}
    </div>
  );
  return (
    <>
      <div className="jv-filters" role="group" aria-label="游戏分类">
        {categories.map(([id, name]) => (
          <button
            data-category-tab={id}
            key={id}
            aria-pressed={category === id}
            onClick={() => {
              setCategory(id);
              setSlide(0);
            }}
          >
            {id === "all" ? "全部" : name}
          </button>
        ))}
      </div>
      {page === "browse" && (
        <div className="jv-feature-filters">
          {[
            ["all", "不限玩法"],
            ["one", "单人可玩"],
            ["many", "多人游戏"],
            ["bots", "支持电脑"],
            ["live", "即时对战"],
          ].map(([id, label]) => (
            <button
              key={id}
              aria-pressed={feature === id}
              onClick={() => setFeature(id)}
            >
              {feature === id && <Check />}
              {label}
            </button>
          ))}
        </div>
      )}
      {hero && page === "store" && category === "all" && !term && (
        <section className="jv-featured" aria-label="精选游戏">
          <div className="jv-hero">
            <Art kind={hero} />
            <button
              className="jv-hero-link"
              aria-label={"查看" + gameName(hero)}
              onClick={() => go("game/" + hero)}
            />
            <div className="jv-hero-content">
              <Details kind={hero} />
              <h1>{gameName(hero)}</h1>
              <p>{gameModule(hero)?.description}</p>
              <div className="jv-row">
                <button
                  className="jv-primary"
                  onClick={() => go("game/" + hero)}
                >
                  查看游戏 <ChevronRight />
                </button>
                {wishlistButton(hero)}
              </div>
            </div>
            {featured.length > 1 && (
              <div className="jv-slides">
                <button
                  aria-label="上一款"
                  onClick={() =>
                    setSlide(
                      (index) =>
                        (index + featured.length - 1) % featured.length,
                    )
                  }
                >
                  <ChevronLeft />
                </button>
                <button
                  aria-label="下一款"
                  onClick={() =>
                    setSlide((index) => (index + 1) % featured.length)
                  }
                >
                  <ChevronRight />
                </button>
              </div>
            )}
          </div>
          <div
            className="jv-rail"
            style={{
              gridTemplateRows: "repeat(" + featured.length + ",1fr)",
            }}
          >
            {featured.map((id, index) => (
              <button
                key={id}
                aria-pressed={hero === id}
                onClick={() =>
                  hero === id ? go("game/" + id) : setSlide(index)
                }
              >
                <Art kind={id} />
                <span>
                  <strong>{gameName(id)}</strong>
                  <small>{categoryName(id)} · 免费</small>
                </span>
              </button>
            ))}
          </div>
        </section>
      )}
      <div className="jv-spread jv-section-title">
        <h2>
          {term
            ? "搜索结果"
            : isLibrary
              ? "我的游戏库"
              : page === "wishlist"
                ? "愿望单"
                : page === "free"
                  ? "免费游戏"
                  : category === "all"
                    ? "全部游戏"
                    : categories.find(([id]) => category === id)?.[1]}{" "}
          <small>{visible.length}</small>
        </h2>
        <div className="jv-row">
          {isLibrary && (
            <>
              {(["grid", "list"] as const).map((id) => (
                <button
                  className="jv-icon"
                  aria-label={id === "grid" ? "网格" : "列表"}
                  key={id}
                  aria-pressed={id === layout}
                  onClick={() => setLayout(id)}
                >
                  {id === "grid" ? <LayoutGrid /> : <List />}
                </button>
              ))}
            </>
          )}
          <select
            aria-label="排序"
            value={sort}
            onChange={(e) => setSort(e.target.value)}
          >
            <option value="default">默认排序</option>
            <option value="name">名称排序</option>
            <option value="recent">最近下载</option>
          </select>
        </div>
      </div>
      {visible.length
        ? cards
        : empty(
            term || category !== "all"
              ? "没有匹配的游戏"
              : page === "wishlist"
                ? "愿望单还是空的"
                : "暂无游戏",
            !!term ||
              category !== "all" ||
              filter !== "all" ||
              feature !== "all",
          )}
    </>
  );
}
