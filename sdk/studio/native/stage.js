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
  const queue = [];
  const rendered = new Map();
  const context = (state) =>
    JSON.stringify([
      state.id,
      state.matchId,
      state.status,
      state.you,
      state.seats[state.you]?.id,
      state.game?.data?.epoch,
    ]);
  let room,
    source,
    scheduled,
    deadline,
    pending,
    lastTimer = false,
    preparing = false,
    realtime = false,
    sound = false,
    ready = false;
  const draw = () => {
    if (!ready || !room) return;
    if (realtime && room.status === "playing") {
      rendered.set(room.version, Math.round(performance.now()));
      if (rendered.size > 8) rendered.delete(rendered.keys().next().value);
    }
    view.contentWindow.postMessage(
      {
        type: "room",
        room,
        host: true,
        preparation: room.status === "waiting",
        feedback: realtime,
        sound,
        clock: { serverNow: Date.now() },
      },
      "*",
    );
  };
  const acknowledge = (item, ok) => {
    if (item?.type === "action" && Number.isSafeInteger(item.request))
      view.contentWindow.postMessage(
        { type: "ack", request: item.request, ok },
        "*",
      );
  };
  const pump = () => {
    clearTimeout(scheduled);
    if (!ready || !realtime || pending || room.status === "finished") return;
    if (
      deadline != null &&
      performance.now() >= deadline &&
      (!lastTimer || !queue.length)
    ) {
      pending = { type: "timer" };
      deadline = null;
    } else if (queue.length) {
      pending = queue.shift();
    } else if (deadline != null) {
      scheduled = setTimeout(
        pump,
        Math.max(1, Math.ceil(deadline - performance.now())),
      );
    }
    if (pending) {
      lastTimer = pending.type === "timer";
      send({ ...pending, version: room.version });
    }
  };
  window.previewFailed = () => {
    const stopped = pending?.type === "timer";
    acknowledge(pending, false);
    pending = null;
    if (!stopped) pump();
  };
  window.beginMatch = () => {
    if (
      !ready ||
      room.status !== "waiting" ||
      pending?.type === "begin" ||
      queue.some((item) => item.type === "begin")
    )
      return;
    queue.push({ type: "begin" });
    pump();
  };
  window.previewSound = (enabled) => {
    sound = !!enabled;
    draw();
  };
  window.render = (next) => {
    const reset = next.frame || !room || context(next.room) !== context(room);
    room = next.room;
    if (!next.frame) acknowledge(pending, true);
    pending = null;
    if (reset) {
      lastTimer = false;
      rendered.clear();
      for (const item of queue) acknowledge(item, false);
      queue.length = 0;
    }
    realtime = next.realtime === true;
    deadline = Number.isSafeInteger(next.timerMs)
      ? performance.now() + Math.max(0, next.timerMs)
      : null;
    if (next.frame) {
      ready = false;
      clearTimeout(scheduled);
      queue.length = 0;
      source = next.source;
      preparing = next.preparation === true;
      if (realtime) view.allow = "gamepad *";
      else view.removeAttribute("allow");
      view.srcdoc = next.frame;
    } else {
      draw();
      pump();
    }
  };
  window.chrome?.webview?.addEventListener("message", (e) =>
    window.render(e.data),
  );
  window.addEventListener("message", (e) => {
    if (e.source !== view.contentWindow || !room || !e.data) return;
    const data = e.data;
    if (data.type === "ready" && !ready) {
      const m = data.module;
      if (
        !m?.hasBoard ||
        m.id !== source ||
        m.catalog !== source ||
        !!m.realtime !== realtime ||
        !!m.preparation !== preparing
      ) {
        send({ type: "error", message: "游戏入口和工程声明不一致" });
        return;
      }
      ready = true;
      draw();
      pump();
    }
    if (data.type === "drawn" && ready)
      send({ type: "drawn", version: room.version });
    const type = room.status === "waiting" ? "prepare" : "action";
    if (data.type === type && ready) {
      const at = rendered.get(data.version);
      const recent =
        realtime &&
        type === "action" &&
        at !== undefined &&
        Math.round(performance.now()) - at < 200;
      if (
        (data.version !== room.version && !recent) ||
        room.status === "finished" ||
        queue.length >= 32
      ) {
        acknowledge(data, false);
        return;
      }
      let raw;
      try {
        raw = JSON.stringify(data.action);
      } catch {
        acknowledge(data, false);
        return;
      }
      if (!raw || raw.length > 65536) {
        acknowledge(data, false);
        return;
      }
      if (!realtime) {
        send({ type, version: room.version, action: data.action });
      } else {
        queue.push({
          type,
          action: data.action,
          request: Number.isSafeInteger(data.request)
            ? data.request
            : undefined,
        });
        pump();
      }
    }
    if (data.type === "error")
      send({ type: "error", message: String(data.message).slice(0, 320) });
  });
  send({ type: "ready" });
})();
