import type { SwapAction } from "./types";

export type InputSnapshot = {
  session: string;
  revision: number;
  columns: number;
  rows: number;
  playable: boolean;
  frozen?: readonly number[];
};

export type BoardBounds = { x: number; y: number; width: number; height: number };

type Gesture = { id: number; index: number; x: number; y: number };

export class RuneInput {
  selected: number | null = null;
  focus = 0;
  private snapshot: InputSnapshot | null = null;
  private gesture: Gesture | null = null;

  sync(next: InputSnapshot) {
    if (
      this.snapshot?.session !== next.session ||
      this.snapshot.revision !== next.revision ||
      this.snapshot.playable !== next.playable
    ) this.cancel();
    this.snapshot = { ...next };
    this.focus = Math.min(Math.max(0, this.focus), next.columns * next.rows - 1);
  }

  private valid(index: number) {
    return !!this.snapshot && Number.isInteger(index) && index >= 0 && index < this.snapshot.columns * this.snapshot.rows && !this.snapshot.frozen?.includes(index);
  }

  private action(a: number, b: number): SwapAction | null {
    const current = this.snapshot;
    if (!current?.playable || !this.valid(a) || !this.valid(b) || a === b) return null;
    const dx = Math.abs(a % current.columns - b % current.columns);
    const dy = Math.abs(Math.floor(a / current.columns) - Math.floor(b / current.columns));
    if (dx > 1 || dy > 1) return null;
    this.selected = null;
    this.gesture = null;
    return { type: "swap", session: current.session, revision: current.revision, a, b };
  }

  select(index: number): SwapAction | null {
    if (!this.snapshot?.playable || !this.valid(index)) return null;
    this.focus = index;
    if (this.selected === index) {
      this.selected = null;
      return null;
    }
    if (this.selected !== null) {
      const result = this.action(this.selected, index);
      if (result) return result;
    }
    this.selected = index;
    return null;
  }

  begin(id: number, index: number, x: number, y: number) {
    if (this.gesture || !this.snapshot?.playable || !this.valid(index)) return false;
    this.gesture = { id, index, x: Math.round(x), y: Math.round(y) };
    this.focus = index;
    return true;
  }

  move(id: number, x: number, y: number, bounds: BoardBounds): SwapAction | null {
    const gesture = this.gesture;
    const current = this.snapshot;
    if (!gesture || gesture.id !== id || !current?.playable) return null;
    const width = Math.round(bounds.width * 1000);
    const height = Math.round(bounds.height * 1000);
    const pointerX = Math.round(x * 1000);
    const pointerY = Math.round(y * 1000);
    const originX = Math.round(bounds.x * 1000);
    const originY = Math.round(bounds.y * 1000);
    if (![width, height, pointerX, pointerY, originX, originY].every(Number.isSafeInteger) || width <= 0 || height <= 0) return null;
    const logicalX = Math.round((pointerX - originX) * current.columns * 52000 / width);
    const logicalY = Math.round((pointerY - originY) * current.rows * 53000 / height);
    if (!Number.isSafeInteger(logicalX) || !Number.isSafeInteger(logicalY) || logicalX < 0 || logicalY < 0 || logicalX >= current.columns * 52000 || logicalY >= current.rows * 53000) return null;
    const column = Math.floor(logicalX / 52000);
    const row = Math.floor(logicalY / 53000);
    const dx = logicalX - (column * 52000 + 26000);
    const dy = logicalY - (row * 53000 + 26500);
    if (dx * dx + dy * dy >= 24000 * 24000) return null;
    return this.action(gesture.index, row * current.columns + column);
  }

  end(id: number, x: number, y: number, bounds: BoardBounds): SwapAction | null {
    const gesture = this.gesture;
    const current = this.snapshot;
    if (!gesture || gesture.id !== id || !current?.playable) return null;
    this.gesture = null;
    const dx = Math.round(x) - gesture.x;
    const dy = Math.round(y) - gesture.y;
    const cellWidth = Math.max(1, Math.floor(Math.round(bounds.width) / current.columns));
    const cellHeight = Math.max(1, Math.floor(Math.round(bounds.height) / current.rows));
    const threshold = Math.max(8, Math.floor(Math.min(cellWidth, cellHeight) / 4));
    if (Math.max(Math.abs(dx), Math.abs(dy)) < threshold) return this.select(gesture.index);
    const column = gesture.index % current.columns;
    const row = Math.floor(gesture.index / current.columns);
    const stepX = Math.abs(dx) * 2 >= Math.abs(dy) ? Math.sign(dx) : 0;
    const stepY = Math.abs(dy) * 2 >= Math.abs(dx) ? Math.sign(dy) : 0;
    const nextColumn = column + stepX;
    const nextRow = row + stepY;
    this.selected = null;
    if (nextColumn < 0 || nextColumn >= current.columns || nextRow < 0 || nextRow >= current.rows) return null;
    return this.action(gesture.index, nextRow * current.columns + nextColumn);
  }

  key(key: string): SwapAction | null {
    const current = this.snapshot;
    if (!current?.playable) return null;
    if (key === "Escape") {
      this.cancel();
      return null;
    }
    if (key === "Enter" || key === " ") return this.select(this.focus);
    const directions: Record<string, readonly number[]> = {
      ArrowLeft: [-1, 0],
      ArrowRight: [1, 0],
      ArrowUp: [0, -1],
      ArrowDown: [0, 1],
      Home: [-1, -1],
      PageUp: [1, -1],
      End: [-1, 1],
      PageDown: [1, 1],
    };
    const direction = directions[key];
    if (!direction) return null;
    const column = Math.max(0, Math.min(current.columns - 1, this.focus % current.columns + direction[0]));
    const row = Math.max(0, Math.min(current.rows - 1, Math.floor(this.focus / current.columns) + direction[1]));
    this.focus = row * current.columns + column;
    return null;
  }

  cancel() {
    this.selected = null;
    this.gesture = null;
  }

  cancelPointer(id: number) {
    if (!this.gesture || this.gesture.id !== id) return false;
    this.cancel();
    return true;
  }
}
