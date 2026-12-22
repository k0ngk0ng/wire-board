import cover from "../assets/cover-manifest.json";
import { resourceURL } from "./resource-url";

function coverURL(id: string) {
  const entry = cover.entries.find(resource => resource.id === id);
  if (!entry) throw new Error(`缺少初代封面资源 ${id}`);
  return resourceURL(entry, import.meta.env.VITE_CDN_ORIGIN, import.meta.env.PROD, import.meta.env.RUNEMASTER_LOCAL_VERIFICATION === true);
}

export function Cover() {
  return <div style={{ position: "relative", width: "100%", height: "100%", overflow: "hidden", background: "#2e1b0e" }}>
    <img src={coverURL("in_game_ui_bg")} alt="" draggable={false} style={{ position: "absolute", width: "100%", height: "100%", objectFit: "cover", objectPosition: "center 40%" }} />
    <img src={coverURL("img_main_logo")} alt="RuneMaster Puzzle" draggable={false} style={{ position: "absolute", width: "70%", height: "85%", left: "15%", top: "7%", objectFit: "contain", filter: "drop-shadow(0 4px 6px #000)" }} />
  </div>;
}
