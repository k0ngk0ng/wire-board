import { lazy, Suspense } from "react";
import { catalogCover } from "../game-api/catalog-cover";

const LegacyCoverFallback = lazy(() =>
  import("./cover-fallback").then(({ LegacyCoverFallback }) => ({
    default: LegacyCoverFallback,
  })),
);

export function LegacyCover({
  kind,
  mini = false,
}: {
  kind: string;
  mini?: boolean;
}) {
  const Cover = catalogCover(kind);
  return (
    <div className={`cover ${kind} ${mini ? "mini" : ""}`} aria-hidden="true">
      {Cover ? (
        <Cover />
      ) : (
        <Suspense fallback={null}>
          <LegacyCoverFallback kind={kind} />
        </Suspense>
      )}
    </div>
  );
}
