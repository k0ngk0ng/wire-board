(() => {
  if (window.top !== window || location.origin !== __SITE__) return;
  Object.defineProperty(window, "joyverseDesktop", {
    value: Object.freeze({ version: "__VERSION__", platform: "__PLATFORM__" }),
  });
  const send = (value) => window.ipc.postMessage("__TOKEN__" + value);
  const sync = () => {
    const state = document.documentElement?.dataset.joyverseSession;
    if (state) send(state);
    else if (document.querySelector("#root > *")) send("unknown");
  };
  const start = () => {
    document.documentElement.dataset.joyverseDesktop = "";
    const frame = document.createElement("style");
    frame.textContent = __FRAME__;
    document.documentElement.appendChild(frame);
    new MutationObserver(sync).observe(document.documentElement, {
      attributeFilter: ["data-joyverse-session"],
    });
    window.setTimeout(sync, 1200);
    sync();
  };
  if (document.documentElement) start();
  else document.addEventListener("DOMContentLoaded", start, { once: true });
  window.addEventListener("joyverse-sync", sync);
  window.addEventListener("pagehide", () => send("unknown"));
  window.addEventListener("joyverse-restart", () => {
    if (
      navigator.userActivation?.isActive &&
      document.documentElement.dataset.joyverseSession === "idle"
    )
      send("restart");
  });
})();
