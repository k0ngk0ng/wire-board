import { publishedImageURL } from "../../../web/src/ui/published-image";

export function Cover() {
  return (
    <img
      src={publishedImageURL("/game-covers/football.png")}
      alt="绿茵足球赛场封面"
      width={480}
      height={285}
      style={{
        width: "100%",
        height: "100%",
        objectFit: "cover",
        display: "block",
      }}
    />
  );
}
