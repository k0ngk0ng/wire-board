import assert from "node:assert/strict";
import test from "node:test";
import { workspaceFileEditable } from "../src/studio/file-policy.ts";
import { addSource } from "../src/studio/project.ts";

test("author tests and game rules are editable while trusted contracts stay fixed", () => {
  for (const source of ["blank", "turnbased", "realtime", "pal"]) {
    for (const name of [
      `games/${source}/server/prediction_test.go`,
      `games/${source}/server/game_test.go`,
      `games/${source}/web/scene.test.ts`,
      `rules/${source}.md`,
    ])
      assert.equal(workspaceFileEditable(name, source), true, name);
    for (const name of [
      `games/${source}/server/module_test.go`,
      `games/${source}/tests/fixture.json`,
      `games/${source}/assets/public/original.png`,
      "internal/gameapi/module.go",
      "web/src/game-api/module.ts",
      "AGENTS.md",
      "CLAUDE.md",
      "SKILL.md",
      "LICENSE",
    ])
      assert.equal(workspaceFileEditable(name, source), false, name);
  }
});

test("web test filenames can be created without replacing the fixed harness", () => {
  const project = {
    spec: { source: "realtime" },
    files: {
      "games/realtime/server/module.go": new TextEncoder().encode("package server\n"),
      "games/realtime/server/module_test.go": new TextEncoder().encode("trusted"),
    },
  };
  for (const name of ["scene.test.ts", "Board.spec.tsx", "game_test.go"]) {
    const next = addSource(project, name);
    assert.ok(next.selected.endsWith("/" + name));
    assert.ok(next.changed.includes(next.selected));
  }
  for (const name of ["../scene.test.ts", "scene.other.ts", "scene.test.css", "module_test.go"])
    assert.throws(() => addSource(project, name));
});
