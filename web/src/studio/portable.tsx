import { createRoot } from "react-dom/client";
import type { Portable } from "./project";
import "../ui/launcher.css";
import Studio from "./workspace";
import "./portable.css";

const library: Portable = JSON.parse(
  document.getElementById("library")!.textContent!,
);
function Cover({ kind }: { kind: string }) {
  const data = library.covers[kind];
  return (
    <span className="jv-art">
      {data && <img alt="" src={"data:image/png;base64," + data} />}
    </span>
  );
}
createRoot(document.getElementById("app")!).render(
  <Studio art={Cover} portable={library} login={() => {}} />,
);
