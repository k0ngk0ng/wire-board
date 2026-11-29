import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../..", import.meta.url));
const require = createRequire(new URL("../../../web/package.json", import.meta.url));
const ts = require("typescript");
const rules = JSON.parse(readFileSync(new URL("./lint-rules.json", import.meta.url), "utf8"));

function within(base, target) {
  const relative = path.relative(base, target);
  return relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
}

function collectFiles(directory, output = []) {
  if (!existsSync(directory)) return output;
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const full = path.join(directory, entry.name);
    const relative = path.relative(root, full).split(path.sep).join("/");
    if (relative === rules.externalResourceDirectory || relative.startsWith(rules.externalResourceDirectory + "/")) continue;
    if (lstatSync(full).isSymbolicLink()) {
      output.push({ file: relative, symlink: true });
      continue;
    }
    if (entry.isDirectory()) collectFiles(full, output);
    else if (entry.isFile()) output.push({ file: relative, full, symlink: false });
  }
  return output;
}

function languageFor(file) {
  const extension = path.extname(file);
  for (const [name, spec] of Object.entries(rules.languages)) {
    if (spec.extensions.includes(extension)) return { name, spec };
  }
  return undefined;
}

export function inspectScriptSource(file, source, language) {
  const issues = [];
  const kind = language === "javascript" ? ts.ScriptKind.JS : file.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  const parsed = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, kind);
  for (const diagnostic of parsed.parseDiagnostics) issues.push("syntax:" + ts.flattenDiagnosticMessageText(diagnostic.messageText, " "));
  const commentSet = new Set();
  const collectComments = ranges => { for (const range of ranges ?? []) commentSet.add(range.pos); };
  const isBusiness = rules.businessTypeScript.includes(path.posix.basename(file)) && file.startsWith("games/football/web/");
  const literals = [];
  const checkBinding = node => {
    if (ts.isIdentifier(node)) {
      if (node.text.includes("_") && node.text !== "_" && !/^[A-Z][A-Z0-9_]*$/.test(node.text)) issues.push("camel-case-binding");
    } else if (ts.isObjectBindingPattern(node) || ts.isArrayBindingPattern(node)) {
      for (const element of node.elements) if (ts.isBindingElement(element)) checkBinding(element.name);
    }
  };
  const walk = node => {
    collectComments(ts.getLeadingCommentRanges(source, node.getFullStart()));
    collectComments(ts.getTrailingCommentRanges(source, node.end));
    if ((ts.isVariableDeclaration(node) || ts.isFunctionDeclaration(node) || ts.isParameter(node) || ts.isClassDeclaration(node) || ts.isMethodDeclaration(node) || ts.isTypeAliasDeclaration(node) || ts.isInterfaceDeclaration(node)) && node.name) checkBinding(node.name);
    if (node.kind === ts.SyntaxKind.AnyKeyword) issues.push("no-any");
    if (ts.isIdentifier(node) && ["eval", "Function"].includes(node.text)) issues.push("no-dynamic-evaluation");
    if (ts.isNewExpression(node)) {
      const target = ts.isIdentifier(node.expression) ? node.expression.text : ts.isPropertyAccessExpression(node.expression) ? node.expression.name.text : "";
      if (target === "Function") issues.push("no-dynamic-evaluation");
      if (["Audio", "AudioContext", "webkitAudioContext"].includes(target)) issues.push("platform-audio-only");
    }
    if (ts.isPropertyAccessExpression(node) && isBusiness) {
      const owner = ts.isIdentifier(node.expression) ? node.expression.text : "";
      if (owner === "Number" && node.name.text === "EPSILON") issues.push("integer-business-number");
      if (owner === "Math" && node.name.text === "random") issues.push("integer-business-number");
    }
    if (ts.isNumericLiteral(node) && isBusiness && (node.text.includes(".") || /[eE]/.test(node.text))) issues.push("integer-business-number");
    if (ts.isStringLiteralLike(node)) literals.push(node.text);
    if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) {
      const spec = node.moduleSpecifier.text;
      if (spec.startsWith(".")) {
        const resolved = path.resolve(root, path.posix.dirname(file), spec);
        const rel = path.relative(root, resolved).split(path.sep).join("/");
        if (rel.startsWith("games/") && !rel.startsWith("games/football/")) issues.push("no-cross-game-import");
        if (rel.startsWith("web/src/legacy/")) issues.push("no-legacy-import");
      }
    }
    ts.forEachChild(node, walk);
  };
  walk(parsed);
  if (commentSet.size > 0) issues.push("no-comments");
  for (const value of literals) {
    if (!file.includes("/tests/") && !file.endsWith(".test.mjs")) {
      for (const match of value.matchAll(/\.local\/([a-z][a-z0-9_-]*)(?:\/|$|\s)/g)) {
        if (match[1] !== "football") issues.push("local-output-directory");
      }
      if (/^(?:\/tmp\/.+|\/private\/tmp\/.+|~\/.+)/.test(value)) issues.push("workspace-output-directory");
    }
    if (/data:(?:image|audio|video|application\/wasm)[^,]*;base64,/i.test(value)) issues.push("no-embedded-media");
  }
  return [...new Set(issues)];
}

export function inspectCSSSource(source) {
  const issues = [];
  if (/\/\*|\/\//.test(source)) issues.push("no-comments");
  if (/data:(?:image|audio|video)[^,]*;base64,/i.test(source)) issues.push("no-embedded-media");
  for (const match of source.matchAll(/--([A-Za-z0-9_-]+)\s*:/g)) {
    if (!/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/.test(match[1])) issues.push("kebab-case-css");
  }
  return [...new Set(issues)];
}

export function inspectJSONSource(source) {
  const issues = [];
  let parsed;
  try {
    parsed = JSON.parse(source);
  } catch {
    return ["syntax"];
  }
  const visit = value => {
    if (!value || typeof value !== "object") return;
    for (const [key, child] of Object.entries(value)) {
      if (["__proto__", "constructor", "prototype"].includes(key)) issues.push("prototype-key");
      visit(child);
    }
  };
  visit(parsed);
  return [...new Set(issues)];
}

export function inspectGoBatch(items) {
  if (!items.length) return [];
  const result = spawnSync("go", ["run", path.join(root, "games/football/build/lint_go.go")], {
    cwd: root,
    input: JSON.stringify(items),
    encoding: "utf8",
  });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(result.stderr || result.stdout || "go lint failed");
  return JSON.parse(result.stdout);
}

export function runLint() {
  const entries = [];
  for (const directory of rules.directories) collectFiles(path.join(root, directory), entries);
  const findings = [];
  const goBatch = [];
  let checked = 0;
  for (const entry of entries) {
    if (entry.symlink) {
      findings.push({ file: entry.file, issues: ["source-symlink"] });
      continue;
    }
    if (entry.file.endsWith(".md")) continue;
    const lang = languageFor(entry.file);
    if (!lang) {
      findings.push({ file: entry.file, issues: ["unsupported-file"] });
      continue;
    }
    if (!within(root, realpathSync(entry.full))) {
      findings.push({ file: entry.file, issues: ["workspace-escape"] });
      continue;
    }
    if (!new RegExp(lang.spec.filename).test(path.posix.basename(entry.file))) {
      findings.push({ file: entry.file, issues: ["source-filename"] });
    }
    checked++;
    const source = readFileSync(entry.full, "utf8");
    if (lang.name === "go") {
      goBatch.push({ file: entry.file, source });
    } else if (lang.name === "typescript" || lang.name === "javascript") {
      const issues = inspectScriptSource(entry.file, source, lang.name);
      if (issues.length) findings.push({ file: entry.file, issues });
    } else if (lang.name === "css") {
      const issues = inspectCSSSource(source);
      if (issues.length) findings.push({ file: entry.file, issues });
    } else if (lang.name === "json") {
      const issues = inspectJSONSource(source);
      if (issues.length) findings.push({ file: entry.file, issues });
    }
  }
  const goResults = inspectGoBatch(goBatch);
  goResults.forEach((issues, index) => {
    if (issues.length) findings.push({ file: goBatch[index].file, issues });
  });
  const report = {
    passed: findings.length === 0,
    scope: rules.scope,
    checked,
    findings,
  };
  const outputDirectory = path.join(root, rules.output);
  mkdirSync(outputDirectory, { recursive: true });
  writeFileSync(path.join(outputDirectory, "result.json"), JSON.stringify(report, null, 2) + "\n");
  return report;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const report = runLint();
  console.log(JSON.stringify(report, null, 2));
  if (!report.passed) process.exit(1);
}
