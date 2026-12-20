import assert from "node:assert/strict";

export async function recordPalette(page, report, screen) {
  const result = await page.evaluate(() => {
    const actual = {};
    const failures = new Set();
    const colors = new Set();
    const foreground = "rgb(255, 255, 255)";
    const accent = "rgb(0, 160, 208)";
    const gray = (level) => "rgb(" + [level, level, level].join(", ") + ")";
    const component = (node) =>
      [
        node.tagName,
        node.getAttribute("class"),
        node.parentElement?.getAttribute("class"),
      ]
        .filter(Boolean)
        .join(".");
    const ideal = (selector, prop, expected, pseudo = null) => {
      const node = document.querySelector(selector);
      if (!node || !node.getClientRects().length) return;
      const value = getComputedStyle(node, pseudo)[prop];
      const name = selector + (pseudo ?? "") + " " + prop;
      actual[name] = value;
      if (value !== expected)
        failures.add(name + " " + value + " expected " + expected);
    };
    ideal(".joyverse", "backgroundColor", gray(18));
    ideal(".jv-side", "backgroundColor", gray(0));
    ideal(".jv-bar", "backgroundColor", gray(0));
    ideal(".jv-search input", "backgroundColor", gray(28));
    ideal(
      ".jv-filters button[aria-pressed=false]:not(:hover)",
      "backgroundColor",
      gray(28),
    );
    ideal(
      ".jv-filters button[aria-pressed=true]",
      "backgroundColor",
      foreground,
    );
    if (innerWidth > 990)
      ideal(".jv-side nav [aria-current=page]", "backgroundColor", gray(28));
    ideal(
      ".jv-rail [aria-pressed=false]:not(:hover)",
      "backgroundColor",
      gray(24),
    );
    ideal(".jv-rail [aria-pressed=true]", "backgroundColor", gray(38));
    ideal(".jv-rail [aria-pressed=true]", "backgroundColor", accent, "::after");
    ideal(".jv-rail small", "color", gray(163));
    ideal(".jv-avatar", "backgroundColor", gray(42));
    ideal(".jv-tools b", "backgroundColor", accent);
    ideal(".jv-transfer progress", "backgroundColor", gray(42));
    ideal(".jv-auth .joyverse-brand", "color", accent);
    ideal(".jv-auth .login-submit:not(:disabled)", "backgroundColor", accent);
    ideal(
      ".waiting-actions .primary.gold:not(:disabled)",
      "backgroundColor",
      accent,
    );
    ideal(
      ".friend-row[data-playing] .friend-avatar",
      "backgroundColor",
      accent,
      "::after",
    );
    ideal(
      ".friend-row[data-friend-online=true]:not([data-playing]) .friend-avatar",
      "backgroundColor",
      foreground,
      "::after",
    );
    ideal(
      ".friend-row[data-friend-online=false]:not([data-friend-request]) .friend-avatar",
      "backgroundColor",
      gray(102),
      "::after",
    );
    ideal(
      ".jv-social button[data-playing] .jv-avatar",
      "backgroundColor",
      accent,
      "::after",
    );
    ideal(
      ".jv-social button:not([data-playing]) .jv-avatar",
      "backgroundColor",
      foreground,
      "::after",
    );
    const properties = [
      "color",
      "backgroundColor",
      "boxShadow",
      "textShadow",
      "backgroundImage",
    ];
    function inspect(node, style, pseudo = "") {
      const keys = [...properties];
      for (const side of ["Top", "Right", "Bottom", "Left"])
        if (
          style["border" + side + "Style"] !== "none" &&
          parseInt(style["border" + side + "Width"], 10) > 0
        )
          keys.push("border" + side + "Color");
      if (style.outlineStyle !== "none") keys.push("outlineColor");
      if (node instanceof SVGElement) keys.push("fill", "stroke");
      for (const prop of keys) {
        const raw = style[prop];
        if (!raw || (!raw.includes("rgb(") && !raw.includes("rgba("))) continue;
        for (const match of raw.matchAll(
          /rgba?\((\d+), (\d+), (\d+)(?:, ([\d.]+))?\)/g,
        )) {
          const [literal, r, g, b, alpha] = match;
          if (alpha === "0") continue;
          colors.add(literal);
          if ((r === g && g === b) || (r === "0" && g === "160" && b === "208"))
            continue;
          failures.add(
            component(node) +
              pseudo +
              " " +
              prop.replace(/(Top|Left|Bottom|Right)/, "") +
              " " +
              literal,
          );
        }
      }
    }
    const roots =
      ".joyverse,.jv-auth,.friends-panel,.modal,.topbar,.admin-page,.admin-entry-denied,.release-page,.table-chat,.toast,.waiting-cover,.waiting-actions,.room-heading,.closed-panel,.turn-card,.turn-clock,.game-loading,.sound-control-panel,.saved-games,.game-fullscreen-toolbar,.autoplay-notice,.spectator-notice,.version-update-notice,.version-update-chip,.demo-match-actions,.network-signal,.bot-badge";
    const targets = document.querySelectorAll(
      ":is(" +
        roots +
        "),:is(" +
        roots +
        ") *,.waiting-seat,.waiting-seat-status,.waiting-seat h3,.waiting-seat h3 .player-name,.waiting-seat .bot-remove,.waiting-seats>h2,.player-panel,.player-info>strong,.player-info>small,.player-panel>.avatar,.waiting-seat>.avatar",
    );
    let count = 0;
    for (const node of targets) {
      if (
        !node.getClientRects().length ||
        node.closest(
          ".cover,.jv-art,.controller-diagram img,.log-color,.game-fullscreen-board,.player-extras,[data-game-color]",
        )
      )
        continue;
      const style = getComputedStyle(node);
      if (style.visibility === "hidden" || style.opacity === "0") continue;
      count++;
      inspect(node, style);
      if (node instanceof HTMLInputElement && node.placeholder)
        inspect(node, getComputedStyle(node, "::placeholder"), "::placeholder");
      for (const pseudo of ["::before", "::after"]) {
        const extra = getComputedStyle(node, pseudo);
        if (extra.content !== "none" && extra.content !== "normal")
          inspect(node, extra, pseudo);
      }
      if (
        style.backgroundColor === accent &&
        node.textContent.trim() &&
        node.matches("button,b,.admin-badge")
      ) {
        if (![gray(0), gray(18)].includes(style.color))
          failures.add(
            component(node) + " missing dark text on blue " + style.color,
          );
      }
    }
    return { count, actual, colors: [...colors], failures: [...failures] };
  });
  (report.palette ??= {})[screen] = result;
}
export function verifyPalette(report) {
  const samples = Object.entries(report.palette);
  assert.ok(
    samples.length > 0 && samples.every(([, value]) => value.count > 0),
  );
  const errors = new Map();
  for (const [name, record] of samples)
    for (const issue of record.failures)
      if (!errors.has(issue)) errors.set(issue, name);
  assert.equal(errors.size, 0, JSON.stringify([...errors].slice(0, 24)));
}
