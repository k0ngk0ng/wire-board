export function workspaceFileEditable(name: string, source: string) {
  const root = "games/" + source + "/";
  if (
    ["AGENTS.md", "CLAUDE.md", "SKILL.md", "LICENSE"].includes(name) ||
    name.startsWith("internal/") ||
    name.startsWith("web/") ||
    name.startsWith("docs/") ||
    name === root + "server/module_test.go" ||
    name.endsWith("/web/Cover.tsx") ||
    name.endsWith("/assets/art.ts") ||
    name.endsWith("/assets/studio-assets.json") ||
    name.includes("/assets/public/") ||
    name.includes("/shared/poker/") ||
    name.includes("/licenses/") ||
    name.includes("/tests/") ||
    /\.(?:png|webp|jpeg|jpg|wav|flac|ogg|mp3|svg|gz)$/i.test(name)
  )
    return false;
  return (
    name.startsWith(root) ||
    name === "studio.json" ||
    name === "rules/" + source + ".md"
  );
}
