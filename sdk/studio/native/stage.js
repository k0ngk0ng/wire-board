(() => {
  const send = (value) => {
    const text = JSON.stringify(value);
    if (window.chrome?.webview) window.chrome.webview.postMessage(text);
    else window.webkit.messageHandlers.studio.postMessage(text);
  };
  const view = document.createElement("iframe");
  view.sandbox = "allow-scripts";
  view.style.cssText = "position:fixed;inset:0;width:100%;height:100%;border:0";
  document.body.append(view);
  let room,
    source,
    ready = false;
  const draw = () => {
    if (ready && room)
      view.contentWindow.postMessage(
        { type: "room", room, clock: { serverNow: Date.now() } },
        "*",
      );
  };
  window.render = (next) => {
    room = next.room;
    if (next.frame) {
      ready = false;
      source = next.source;
      view.srcdoc = next.frame;
    } else draw();
  };
  window.chrome?.webview?.addEventListener("message", (e) =>
    window.render(e.data),
  );
  window.addEventListener("message", (e) => {
    if (e.source !== view.contentWindow || !room || !e.data) return;
    const data = e.data;
    if (data.type === "ready") {
      const m = data.module;
      if (!m?.hasBoard || m.id !== source || m.catalog !== source) {
        send({ type: "error", message: "游戏入口和工程声明不一致" });
        return;
      }
      ready = true;
      draw();
    }
    if (data.type === "drawn" && ready)
      send({ type: "drawn", version: room.version });
    if (data.type === "action" && ready && data.version === room.version) {
      const raw = JSON.stringify(data.action);
      if (raw && raw.length <= 65536)
        send({ type: "action", version: room.version, action: data.action });
    }
    if (data.type === "error")
      send({ type: "error", message: String(data.message).slice(0, 320) });
  });
  send({ type: "ready" });
})();
