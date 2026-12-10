const [endpoint, pageUrl, first, second] = process.argv.slice(2);
const socket = new WebSocket(endpoint);
let sequence = 0;
const requests = new Map();
socket.addEventListener("message", (event) => {
  const result = JSON.parse(event.data);
  const handler = requests.get(result.id);
  if (!handler) return;
  requests.delete(result.id);
  if (result.error) handler.reject(Error(result.error.message));
  else handler.resolve(result.result);
});
const send = (method, params, sessionId) =>
  new Promise((resolve, reject) => {
    const id = ++sequence;
    requests.set(id, { resolve, reject });
    socket.send(JSON.stringify({ id, method, params, sessionId }));
  });
await new Promise((resolve, reject) => {
  socket.addEventListener("open", resolve, { once: true });
  socket.addEventListener("error", reject, { once: true });
});
try {
  const targets = await send("Target.getTargets", {});
  const target = targets.targetInfos.find(
    (item) => item.url === new URL(pageUrl).href,
  );
  if (!target) throw Error("DotA browser target missing");
  const { sessionId } = await send("Target.attachToTarget", {
    targetId: target.targetId,
    flatten: true,
  });
  await send(
    "Emulation.setTouchEmulationEnabled",
    { enabled: true, maxTouchPoints: 5 },
    sessionId,
  );
  const events =
    first === "gesture"
      ? JSON.parse(second)
      : [
          {
            type: "touchStart",
            points: [{ x: Number(first), y: Number(second), id: 1 }],
          },
          { type: "touchEnd", points: [] },
        ];
  for (const event of events) {
    const touchPoints = event.points.map((point) => ({
      ...point,
      radiusX: 6,
      radiusY: 6,
    }));
    await send(
      "Input.dispatchTouchEvent",
      { type: event.type, touchPoints },
      sessionId,
    );
  }
  await send("Target.detachFromTarget", { sessionId });
} finally {
  socket.close();
}
