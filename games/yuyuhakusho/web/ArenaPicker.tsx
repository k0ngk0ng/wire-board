import previews from "../assets/arena-previews.png";
import { arenas, randomArena } from "./labels";
import { ImagePicker } from "./CharacterPicker";
import "./network.css";

function ArenaImage({ value, sheet }: { value: number; sheet?: string }) {
  if (value === randomArena)
    return (
      <span className="yuyu-arena-image yuyu-random" aria-hidden="true">
        ?
      </span>
    );
  return (
    <span className="yuyu-arena-image" aria-hidden="true">
      <img
        src={sheet ?? previews}
        alt=""
        draggable={false}
        style={{
          left: `${-(value / 2) * 100}%`,
          imageRendering: sheet ? "auto" : undefined,
        }}
      />
    </span>
  );
}

export function ArenaPicker({
  sheet,
  value,
  disabled,
  onChange,
}: {
  sheet?: string;
  value: number;
  disabled: boolean;
  onChange: (value: number) => void;
}) {
  return (
    <div className="yuyu-arena-field" data-arena-field>
      <span>场地</span>
      <ImagePicker
        value={value}
        label="场地"
        kind="arena"
        disabled={disabled}
        onChange={onChange}
        choices={[
          { value: randomArena, name: "随机" },
          ...arenas.map((arena) => ({ value: arena.id, name: arena.name })),
        ]}
        renderImage={(arena) => <ArenaImage value={arena} sheet={sheet} />}
      />
    </div>
  );
}
