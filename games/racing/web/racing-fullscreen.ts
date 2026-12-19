export function watchRacingFullscreen(board: HTMLElement, changed: (active: boolean) => void) {
  const surface = board.closest<HTMLElement>("[data-game-fullscreen-surface]");
  if (!surface) return;
  const viewport = window.visualViewport;
  const clear = () => {
    for (const edge of ["left", "top", "width", "height"])
      surface.style.removeProperty("--racing-viewport-" + edge);
  };
  let frame = 0;
  const measure = () => {
    frame = 0;
    if (surface.dataset.roomFullscreen !== "page") return;
    const x = viewport?.offsetLeft ?? 0;
    const y = viewport?.offsetTop ?? 0;
    const left = Math.floor(x);
    const top = Math.floor(y);
    const width = Math.ceil(x + (viewport?.width ?? window.innerWidth)) - left;
    const height = Math.ceil(y + (viewport?.height ?? window.innerHeight)) - top;
    if (width < 1 || height < 1) return;
    for (const [edge, value] of Object.entries({ left, top, width, height }))
      surface.style.setProperty("--racing-viewport-" + edge, value + "px");
  };
  const schedule = () => {
    if (!frame && surface.dataset.roomFullscreen === "page")
      frame = requestAnimationFrame(measure);
  };
  const sync = () => {
    cancelAnimationFrame(frame);
    frame = 0;
    changed(surface.hasAttribute("data-room-fullscreen"));
    if (surface.dataset.roomFullscreen === "page") measure();
    else clear();
  };
  const observer = new MutationObserver(sync);
  observer.observe(surface, { attributes: true, attributeFilter: ["data-room-fullscreen"] });
  window.addEventListener("resize", schedule);
  window.addEventListener("pageshow", schedule);
  viewport?.addEventListener("resize", schedule);
  viewport?.addEventListener("scroll", schedule);
  sync();
  return () => {
    observer.disconnect();
    cancelAnimationFrame(frame);
    window.removeEventListener("resize", schedule);
    window.removeEventListener("pageshow", schedule);
    viewport?.removeEventListener("resize", schedule);
    viewport?.removeEventListener("scroll", schedule);
    clear();
  };
}
