import ts from "/kit/web/node_modules/typescript/lib/typescript.js";
import { readFileSync, readdirSync } from "node:fs";
import { basename } from "node:path";

const blocked = new Set([
  "postMessage",
  "WebSocket",
  "EventSource",
  "XMLHttpRequest",
  "indexedDB",
  "localStorage",
  "sessionStorage",
  "sendBeacon",
  "fetch",
  "eval",
  "Function",
  "SharedWorker",
  "Worker",
  "WebTransport",
  "RTCPeerConnection",
  "serviceWorker",
  "importScripts",
  "dangerouslySetInnerHTML",
]);
export function lintProject(folder) {
  for (const file of readdirSync(folder + "/web", { recursive: true })) {
    if (!/\.(?:tsx?|jsx?|mjs|css)$/.test(file)) continue;
    const text = readFileSync(folder + "/web/" + file, "utf8");
    const fail = (name, line = 0) => {
      throw Error(
        "project.lint web/" + file + ":" + String(line + 1) + " 不支持 " + name,
      );
    };
    if (!/^[A-Za-z][A-Za-z0-9-]*\.(?:tsx?|css)$/.test(basename(file)))
      fail("文件命名或类型");
    if (file.endsWith(".css")) {
      if (/@import|url\(\s*["']?(?:https?:|\/\/)/i.test(text))
        fail("外部样式资源");
      continue;
    }
    const tree = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
    const visit = (node) => {
      const line = tree.getLineAndCharacterOfPosition(node.getStart()).line;
      if (
        ts.isIdentifier(node) &&
        blocked.has(node.text) &&
        !(
          file === "Cover.tsx" &&
          node.text === "dangerouslySetInnerHTML" &&
          node.parent.getText() ===
            "dangerouslySetInnerHTML={{ __html: coverSVG }}"
        )
      )
        fail(node.text, line);
      if (
        ts.isPropertyAccessExpression(node) &&
        /^(window|globalThis|document|self)\.(top|parent|open|cookie|location|opener|write|domain|defaultView)$/.test(
          node.getText(),
        )
      )
        fail(node.getText(), line);
      if (
        ts.isElementAccessExpression(node) &&
        /^(?:window|document|globalThis|self)$/.test(node.expression.getText())
      )
        fail("全局动态访问", line);
      if (
        ts.isCallExpression(node) &&
        node.expression.kind === ts.SyntaxKind.ImportKeyword
      )
        fail("动态加载", line);
      if (
        (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) &&
        node.moduleSpecifier
      ) {
        const name = node.moduleSpecifier.text;
        if (!/^(?:\.\.?\/|react$|react-dom$|three$|lucide-react$)/.test(name))
          fail(name, line);
      }
      ts.forEachChild(node, visit);
    };
    visit(tree);
  }
}
