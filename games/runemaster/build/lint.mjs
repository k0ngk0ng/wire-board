import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../..", import.meta.url));
const require = createRequire(new URL("../../../web/package.json", import.meta.url));
let ts = null;
try {
  ts = require("typescript");
} catch {
  ts = null;
}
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

export function inspectSourcePath(file) {
  const issues = [];
  const parts = file.split("/");
  if (parts[0] !== "games" || parts[1] !== "runemaster" || !["server", "web", "tests", "build", "assets"].includes(parts[2])) issues.push("source-directory");
  if (rules.metadataFiles.includes(file)) return issues;
  const language = languageFor(file);
  if (!language || !new RegExp(language.spec.filename).test(path.posix.basename(file))) issues.push("source-filename");
  return issues;
}

function inspectLiterals(file, literals, issues) {
  for (const value of literals) {
    for (const match of value.matchAll(/\.local\/([a-z][a-z0-9_-]*)(?:\/|$|\s)/g)) {
      if (match[1] !== "runemaster") issues.push("local-output-directory");
    }
    if (/^(?:\/tmp\/.+|\/private\/tmp\/.+|~\/.+)/.test(value)) issues.push("workspace-output-directory");
    if (/data:(?:image|audio|video|application\/wasm)[^,]*;base64,[A-Za-z0-9+/=]{16,}/i.test(value)) issues.push("no-embedded-media");
  }
}

function checkImportSpec(file, spec, issues) {
  if (!spec.startsWith(".")) return;
  const resolved = path.resolve(root, path.posix.dirname(file), spec);
  const rel = path.relative(root, resolved).split(path.sep).join("/");
  if (rel.startsWith("games/") && !rel.startsWith("games/runemaster/")) issues.push("no-cross-game-import");
  if (rel.startsWith("web/src/legacy/")) issues.push("no-legacy-import");
}

function tokenizeScript(source) {
  const tokens = [];
  const literals = [];
  let hasComment = false;
  const regexPrevKeywords = new Set(["return", "case", "throw", "typeof", "in", "of", "void", "delete", "else", "do", "new", "yield", "await"]);
  const regexPrevPunct = new Set(["(", "[", "{", ",", ";", ":", "=", "!", "?", "&", "|", "^", "~", "+", "-", "*", "%", "<", ">"]);
  const canStartRegex = () => {
    const prev = tokens[tokens.length - 1];
    if (!prev) return true;
    if (prev.kind === "punct") return regexPrevPunct.has(prev.text);
    if (prev.kind === "ident") return regexPrevKeywords.has(prev.text);
    return false;
  };
  let i = 0;
  const n = source.length;
  const templateBraceStack = [];
  const scanTemplateChunk = () => {
    let text = "";
    while (i < n) {
      const ch = source[i];
      if (ch === "\\") {
        text += source.slice(i, i + 2);
        i += 2;
        continue;
      }
      if (ch === "`") {
        i += 1;
        literals.push(text);
        tokens.push({ kind: "string", text });
        return;
      }
      if (ch === "$" && source[i + 1] === "{") {
        literals.push(text);
        tokens.push({ kind: "string", text });
        i += 2;
        templateBraceStack.push(1);
        tokens.push({ kind: "punct", text: "{" });
        return;
      }
      text += ch;
      i += 1;
    }
    literals.push(text);
  };

  while (i < n) {
    const ch = source[i];
    if (ch === " " || ch === "\t" || ch === "\r" || ch === "\n") {
      i += 1;
      continue;
    }
    if (ch === "/" && source[i + 1] === "/") {
      hasComment = true;
      i += 2;
      while (i < n && source[i] !== "\n") i += 1;
      continue;
    }
    if (ch === "/" && source[i + 1] === "*") {
      hasComment = true;
      i += 2;
      while (i < n && !(source[i] === "*" && source[i + 1] === "/")) i += 1;
      i += 2;
      continue;
    }
    if (ch === "/" && canStartRegex()) {
      i += 1;
      let inClass = false;
      while (i < n) {
        const rc = source[i];
        if (rc === "\\") {
          i += 2;
          continue;
        }
        if (rc === "[") inClass = true;
        else if (rc === "]") inClass = false;
        else if (rc === "/" && !inClass) {
          i += 1;
          while (i < n && /[a-z]/i.test(source[i])) i += 1;
          break;
        } else if (rc === "\n") {
          break;
        }
        i += 1;
      }
      tokens.push({ kind: "regex", text: "" });
      continue;
    }
    if (ch === "'" || ch === '"') {
      const quote = ch;
      i += 1;
      let text = "";
      while (i < n && source[i] !== quote) {
        if (source[i] === "\\") {
          text += source.slice(i, i + 2);
          i += 2;
          continue;
        }
        text += source[i];
        i += 1;
      }
      i += 1;
      literals.push(text);
      tokens.push({ kind: "string", text });
      continue;
    }
    if (ch === "`") {
      i += 1;
      scanTemplateChunk();
      continue;
    }
    if (ch === "{" && templateBraceStack.length > 0) {
      templateBraceStack[templateBraceStack.length - 1] += 1;
      tokens.push({ kind: "punct", text: "{" });
      i += 1;
      continue;
    }
    if (ch === "}" && templateBraceStack.length > 0) {
      templateBraceStack[templateBraceStack.length - 1] -= 1;
      tokens.push({ kind: "punct", text: "}" });
      i += 1;
      if (templateBraceStack[templateBraceStack.length - 1] === 0) {
        templateBraceStack.pop();
        scanTemplateChunk();
      }
      continue;
    }
    if (/[0-9]/.test(ch) || (ch === "." && i + 1 < n && /[0-9]/.test(source[i + 1]))) {
      const start = i;
      if (ch === "0" && (source[i + 1] === "x" || source[i + 1] === "X")) {
        i += 2;
        while (i < n && /[0-9a-fA-F_]/.test(source[i])) i += 1;
      } else {
        while (i < n && /[0-9_]/.test(source[i])) i += 1;
        if (source[i] === "." && source[i + 1] !== ".") {
          i += 1;
          while (i < n && /[0-9_]/.test(source[i])) i += 1;
        }
        if (source[i] === "e" || source[i] === "E") {
          i += 1;
          if (source[i] === "+" || source[i] === "-") i += 1;
          while (i < n && /[0-9_]/.test(source[i])) i += 1;
        }
      }
      tokens.push({ kind: "number", text: source.slice(start, i) });
      continue;
    }
    if (/[A-Za-z_$]/.test(ch)) {
      const start = i;
      i += 1;
      while (i < n && /[A-Za-z0-9_$]/.test(source[i])) i += 1;
      tokens.push({ kind: "ident", text: source.slice(start, i) });
      continue;
    }
    tokens.push({ kind: "punct", text: ch });
    i += 1;
  }
  return { tokens, literals, hasComment };
}

export function inspectScriptLexical(file, source) {
  const issues = [];
  const isBusiness = rules.businessTypeScript.includes(path.posix.basename(file)) && file.startsWith("games/runemaster/web/");
  const { tokens, literals, hasComment } = tokenizeScript(source);
  if (hasComment) issues.push("no-comments");
  const declKeywords = new Set(["const", "let", "var", "function", "class", "type", "interface"]);
  for (let idx = 0; idx < tokens.length; idx += 1) {
    const tok = tokens[idx];
    const prev = idx > 0 ? tokens[idx - 1] : null;
    const next = idx + 1 < tokens.length ? tokens[idx + 1] : null;
    const next2 = idx + 2 < tokens.length ? tokens[idx + 2] : null;
    if (tok.kind === "ident") {
      if (declKeywords.has(tok.text) && next && next.kind === "ident") {
        if (next.text.includes("_") && next.text !== "_" && !/^[A-Z][A-Z0-9_]*$/.test(next.text)) {
          issues.push("camel-case-binding");
        }
      }
      if (tok.text === "any" && prev && ((prev.kind === "punct" && (prev.text === ":" || prev.text === "<" || prev.text === "|")) || (prev.kind === "ident" && prev.text === "as"))) {
        issues.push("no-any");
      }
      if ((tok.text === "eval" || tok.text === "Function") && (!prev || prev.text !== ".")) {
        issues.push("no-dynamic-evaluation");
      }
      if (tok.text === "new" && next && next.kind === "ident") {
        let ctor = next.text;
        if (next2 && next2.text === "." && idx + 3 < tokens.length && tokens[idx + 3].kind === "ident") {
          ctor = tokens[idx + 3].text;
        }
        if (ctor === "Function") issues.push("no-dynamic-evaluation");
        if (["Audio", "AudioContext", "webkitAudioContext"].includes(ctor)) issues.push("platform-audio-only");
      }
      if (isBusiness && tok.text === "Number" && next?.text === "." && next2?.text === "EPSILON") {
        issues.push("integer-business-number");
      }
      if (isBusiness && tok.text === "Math" && next?.text === "." && next2?.text === "random") {
        issues.push("integer-business-number");
      }
      if (tok.text === "from" && next && next.kind === "string") {
        checkImportSpec(file, next.text, issues);
      }
      if (["import", "require"].includes(tok.text)) {
        if (next?.kind === "string") checkImportSpec(file, next.text, issues);
        else if (next?.text === "(" && next2?.kind === "string") checkImportSpec(file, next2.text, issues);
      }
    } else if (tok.kind === "number" && isBusiness) {
      if (tok.text.includes(".") || /[eE]/.test(tok.text)) issues.push("integer-business-number");
    }
  }
  inspectLiterals(file, literals, issues);
  return [...new Set(issues)];
}

export function inspectScriptSource(file, source, language) {
  if (!ts) return inspectScriptLexical(file, source);
  const issues = [];
  const kind = language === "javascript" ? ts.ScriptKind.JS : file.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  const parsed = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, kind);
  for (const diagnostic of parsed.parseDiagnostics) issues.push("syntax:" + ts.flattenDiagnosticMessageText(diagnostic.messageText, " "));
  const commentSet = new Set();
  const collectComments = ranges => { for (const range of ranges ?? []) commentSet.add(range.pos); };
  const isBusiness = rules.businessTypeScript.includes(path.posix.basename(file)) && file.startsWith("games/runemaster/web/");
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
    if ((ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) && ts.isIdentifier(node.tagName) && node.tagName.text === "audio") issues.push("platform-audio-only");
    if (ts.isCallExpression(node)) {
      if (ts.isPropertyAccessExpression(node.expression) && node.expression.name.text === "createElement" && node.arguments.length > 0 && ts.isStringLiteral(node.arguments[0]) && node.arguments[0].text === "audio") issues.push("platform-audio-only");
      if ((node.expression.kind === ts.SyntaxKind.ImportKeyword || ts.isIdentifier(node.expression) && node.expression.text === "require") && node.arguments.length > 0 && ts.isStringLiteral(node.arguments[0])) checkImportSpec(file, node.arguments[0].text, issues);
    }
    if (ts.isPropertyAccessExpression(node) && isBusiness) {
      const owner = ts.isIdentifier(node.expression) ? node.expression.text : "";
      if (owner === "Number" && node.name.text === "EPSILON") issues.push("integer-business-number");
      if (owner === "Math" && node.name.text === "random") issues.push("integer-business-number");
    }
    if (ts.isNumericLiteral(node) && isBusiness && (node.text.includes(".") || /[eE]/.test(node.text))) issues.push("integer-business-number");
    if (isBusiness && ts.isBinaryExpression(node) && [ts.SyntaxKind.LessThanToken, ts.SyntaxKind.LessThanEqualsToken, ts.SyntaxKind.GreaterThanToken, ts.SyntaxKind.GreaterThanEqualsToken, ts.SyntaxKind.EqualsEqualsToken, ts.SyntaxKind.EqualsEqualsEqualsToken, ts.SyntaxKind.ExclamationEqualsToken, ts.SyntaxKind.ExclamationEqualsEqualsToken].includes(node.operatorToken.kind)) {
      const rawInput = expression => {
        if (ts.isCallExpression(expression) && ts.isPropertyAccessExpression(expression.expression) && ts.isIdentifier(expression.expression.expression) && expression.expression.expression.text === "Math" && ["round", "floor", "ceil", "trunc"].includes(expression.expression.name.text)) return false;
        if (ts.isPropertyAccessExpression(expression) && ["clientX", "clientY", "pageX", "pageY", "screenX", "screenY", "offsetX", "offsetY", "movementX", "movementY"].includes(expression.name.text)) return true;
        let found = false;
        ts.forEachChild(expression, child => { if (rawInput(child)) found = true; });
        return found;
      };
      if (rawInput(node.left) || rawInput(node.right)) issues.push("quantized-input-comparison");
    }
    if (ts.isStringLiteralLike(node)) literals.push(node.text);
    if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) {
      checkImportSpec(file, node.moduleSpecifier.text, issues);
    }
    ts.forEachChild(node, walk);
  };
  walk(parsed);
  if (commentSet.size > 0) issues.push("no-comments");
  inspectLiterals(file, literals, issues);
  return [...new Set(issues)];
}

export function inspectCSSSource(source) {
  const issues = [];
  if (/\/\*|\/\//.test(source)) issues.push("no-comments");
  if (/data:(?:image|audio|video)[^,]*;base64,/i.test(source)) issues.push("no-embedded-media");
  for (const match of source.matchAll(/--([A-Za-z0-9_-]+)\s*:/g)) {
    if (!/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/.test(match[1])) issues.push("kebab-case-css");
  }
  for (const match of source.matchAll(/(?:^|[\s,>+~(])\.([A-Za-z_][A-Za-z0-9_-]*)/g)) {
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
  const local = path.join(root, ".local/runemaster/lint-runtime");
  const cache = path.join(local, "go-build");
  const modules = path.join(local, "go-mod");
  const temporary = path.join(local, "tmp");
  for (const directory of [local, cache, modules, temporary]) mkdirSync(directory, { recursive: true });
  const result = spawnSync("go", ["run", path.join(root, "games/runemaster/build/lint_go.go")], {
    cwd: root,
    input: JSON.stringify(items),
    encoding: "utf8",
    env: { ...process.env, GOCACHE: cache, GOMODCACHE: modules, GOTMPDIR: temporary, TMPDIR: temporary, GOTOOLCHAIN: "local", GOFLAGS: "-mod=readonly", GOENV: "off", GOTELEMETRY: "off" },
  });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(result.stderr || result.stdout || "go lint failed");
  return JSON.parse(result.stdout);
}

export function inspectPythonBatch(items) {
  if (!items.length) return [];
  const temporary = path.join(root, ".local/runemaster/lint-runtime/python-tmp");
  mkdirSync(temporary, { recursive: true });
  const result = spawnSync("python3", ["-B", path.join(root, "games/runemaster/build/lint_python.py")], {
    cwd: root,
    input: JSON.stringify(items),
    encoding: "utf8",
    env: { ...process.env, TMPDIR: temporary, PYTHONDONTWRITEBYTECODE: "1" },
  });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(result.stderr || result.stdout || "python lint failed");
  return JSON.parse(result.stdout);
}

export function runLint(options = {}) {
  const entries = [];
  for (const directory of rules.directories) collectFiles(path.join(root, directory), entries);
  const findings = [];
  const goBatch = [];
  const pythonBatch = [];
  let checked = 0;
  for (const entry of entries) {
    if (entry.symlink) {
      findings.push({ file: entry.file, issues: ["source-symlink"] });
      continue;
    }
    if (entry.file.endsWith(".md") || rules.metadataFiles.includes(entry.file)) continue;
    const lang = languageFor(entry.file);
    if (!lang) {
      findings.push({ file: entry.file, issues: ["unsupported-file"] });
      continue;
    }
    if (!within(root, realpathSync(entry.full))) {
      findings.push({ file: entry.file, issues: ["workspace-escape"] });
      continue;
    }
    const pathIssues = inspectSourcePath(entry.file);
    if (pathIssues.length) findings.push({ file: entry.file, issues: pathIssues });
    checked++;
    const source = readFileSync(entry.full, "utf8");
    if (lang.name === "go") {
      goBatch.push({ file: entry.file, source });
    } else if (lang.name === "python") {
      pythonBatch.push({ file: entry.file, source });
    } else if (lang.name === "typescript" || lang.name === "javascript") {
      const issues = options.lexicalOnly ? inspectScriptLexical(entry.file, source) : inspectScriptSource(entry.file, source, lang.name);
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
  const pythonResults = inspectPythonBatch(pythonBatch);
  pythonResults.forEach((issues, index) => {
    if (issues.length) findings.push({ file: pythonBatch[index].file, issues });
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
