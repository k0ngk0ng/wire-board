import { useLayoutEffect, useRef, useState, type PointerEvent, type RefObject } from "react";

type Point = { left: number; top: number };
type Position = { right: number; top: number };
type Drag = { id: number; start: Point; origin: Position; moved: boolean; element: HTMLButtonElement };

export function useFullscreenDrag(root: HTMLElement | null, toolbar: RefObject<HTMLDivElement | null>, active: boolean, scope: string) {
  const point = useRef<Position | undefined>(undefined);
  const pointer = useRef<Drag | undefined>(undefined);
  const suppressClick = useRef(false);
  const [dragging, setDragging] = useState(false);
  const finish = () => {
    const drag = pointer.current;
    if (!drag) return;
    pointer.current = undefined;
    suppressClick.current = drag.moved || suppressClick.current;
    setDragging(false);
    if (drag.element.hasPointerCapture(drag.id)) drag.element.releasePointerCapture(drag.id);
  };
  useLayoutEffect(() => {
    point.current = undefined;
    suppressClick.current = false;
    const cancel = () => { if (pointer.current) suppressClick.current = true; finish(); };
    const hidden = () => { if (document.hidden) cancel(); };
    window.addEventListener("blur", cancel);
    document.addEventListener("visibilitychange", hidden);
    return () => {
      window.removeEventListener("blur", cancel);
      document.removeEventListener("visibilitychange", hidden);
      finish();
    };
  }, [root, active, scope]);
  const coordinate = (event: PointerEvent<HTMLButtonElement>): Point => ({ left: Math.round(event.clientX * 1000), top: Math.round(event.clientY * 1000) });
  const onPointerDown = (event: PointerEvent<HTMLButtonElement>) => {
    if (!active || !toolbar.current || event.pointerType === "mouse" && event.button !== 0) return;
    if (pointer.current) {
      suppressClick.current = true;
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    suppressClick.current = false;
    const rectangle = toolbar.current.getBoundingClientRect();
    pointer.current = { id: event.pointerId, start: coordinate(event), origin: { right: Math.round(rectangle.right * 1000), top: Math.round(rectangle.top * 1000) }, moved: false, element: event.currentTarget };
    event.currentTarget.setPointerCapture(event.pointerId);
    event.stopPropagation();
  };
  const onPointerMove = (event: PointerEvent<HTMLButtonElement>) => {
    const drag = pointer.current;
    if (!drag || drag.id !== event.pointerId || !active) return;
    const next = coordinate(event);
    const dx = next.left - drag.start.left;
    const dy = next.top - drag.start.top;
    if (!drag.moved && dx * dx + dy * dy < 36000000) return;
    drag.moved = true;
    point.current = { right: drag.origin.right + dx, top: drag.origin.top + dy };
    setDragging(true);
    root?.dispatchEvent(new Event("fullscreencontrolmove"));
    event.preventDefault();
    event.stopPropagation();
  };
  const end = (event: PointerEvent<HTMLButtonElement>) => {
    if (pointer.current?.id !== event.pointerId) return;
    if (event.type !== "pointerup") suppressClick.current = true;
    if (pointer.current.moved) event.preventDefault();
    event.stopPropagation();
    finish();
  };
  return {
    point,
    dragging,
    draggable: active,
    handlers: { onPointerDown, onPointerMove, onPointerUp: end, onPointerCancel: end, onLostPointerCapture: end },
    consumeClick: (detail: number) => {
      const consume = detail !== 0 && suppressClick.current;
      suppressClick.current = false;
      return consume;
    },
  };
}
