(() => {
  if (window.top !== window || location.origin !== __SITE__) return;
  const send = (value) => window.ipc.postMessage("__TOKEN__" + value);
  let windowState = Object.freeze({ active: false });
  window.addEventListener("joyverse-window-state", ({ detail }) => {
    if (typeof detail?.active !== "boolean") return;
    windowState = Object.freeze({ ...detail });
    document.documentElement?.toggleAttribute(
      "data-desktop-fullscreen",
      detail.active,
    );
    window.dispatchEvent(new Event("joyverse-display"));
  });
  window.addEventListener(
    "keydown",
    (event) => {
      if (
        event.key !== "F11" &&
        !(event.altKey && event.key === "Enter") &&
        !(event.ctrlKey && event.metaKey && event.code === "KeyF")
      )
        return;
      event.preventDefault();
      event.stopImmediatePropagation();
      if (!event.repeat) send("toggle-fullscreen");
    },
    true,
  );
  let update = Object.freeze({ phase: "idle", percent: 0 });
  window.addEventListener("joyverse-update-state", ({ detail }) => {
    if (detail?.phase)
      update = Object.freeze({ phase: detail.phase, percent: detail.percent });
  });
  Object.defineProperty(window, "joyverseDesktop", {
    value: Object.freeze({
      version: "__VERSION__",
      platform: "__PLATFORM__",
      get windowState() {
        return windowState;
      },
      get update() {
        return update;
      },
      openStudio() {
        if (
          navigator.userActivation?.isActive &&
          document.documentElement.dataset.joyverseSession === "idle"
        )
          send("open-studio");
      },
      checkForUpdates() {
        if (document.documentElement.dataset.joyverseSession === "idle")
          send("check");
      },
    }),
  });
  const sync = () => {
    const state = document.documentElement?.dataset.joyverseSession;
    if (state) {
      send(state);
      send(
        document.documentElement.hasAttribute("data-auto-desktop-fullscreen")
          ? "game-fullscreen"
          : "game-window",
      );
    } else if (document.querySelector("#root > *")) send("unknown");
  };
  const start = () => {
    document.documentElement.dataset.joyverseDesktop = "";
    const frame = document.createElement("style");
    frame.textContent = __FRAME__;
    document.documentElement.appendChild(frame);
    new MutationObserver(sync).observe(document.documentElement, {
      attributeFilter: [
        "data-joyverse-session",
        "data-auto-desktop-fullscreen",
      ],
    });
    window.setTimeout(sync, 1200);
    sync();
  };
  if (document.documentElement) start();
  else document.addEventListener("DOMContentLoaded", start, { once: true });
  window.addEventListener("joyverse-sync", sync);
  window.addEventListener("pagehide", () => {
    send("unknown");
    send("game-window");
  });
  window.addEventListener("joyverse-restart", () => {
    if (
      navigator.userActivation?.isActive &&
      document.documentElement.dataset.joyverseSession === "idle"
    )
      send("restart");
  });
})();
