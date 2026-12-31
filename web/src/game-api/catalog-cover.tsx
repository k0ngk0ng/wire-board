import { hasPublishedImage, publishedImageURL } from "../ui/published-image";

export function CoverImage({
  src,
  alt,
  fit,
}: {
  src: string;
  alt: string;
  fit: "cover" | "contain";
}) {
  return (
    <img
      src={src}
      alt={alt}
      width={480}
      height={285}
      style={{
        display: "block",
        width: "100%",
        height: "100%",
        objectFit: fit,
        objectPosition: "center",
      }}
    />
  );
}

export function catalogCover(kind: string) {
  const path = `/game-covers/${kind}.png`;
  if (!hasPublishedImage(path)) return undefined;
  return function Cover() {
    return <CoverImage src={publishedImageURL(path)} alt="" fit="cover" />;
  };
}
