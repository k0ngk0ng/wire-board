import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const require = createRequire(resolve(import.meta.dirname, '../../../web/package.json'));
const ts = require('typescript');
const input = JSON.parse(readFileSync(0, 'utf8'));
const kind = input.file.endsWith('.tsx') ? ts.ScriptKind.TSX : input.file.endsWith('.ts') ? ts.ScriptKind.TS : ts.ScriptKind.JS;
const file = ts.createSourceFile(input.file, input.source, ts.ScriptTarget.Latest, true, kind);
const issues = [];
if (!input.file.endsWith('.css') && file.parseDiagnostics.length > 0) issues.push('syntax');
const binding = /^[A-Za-z][A-Za-z0-9]*$|^[A-Z][A-Z0-9_]*$/;
const visit = (node) => {
  if ((ts.getLeadingCommentRanges(input.source, node.pos) ?? []).length > 0 || (ts.getTrailingCommentRanges(input.source, node.end) ?? []).length > 0) issues.push('no-comments');
  if ((ts.isVariableDeclaration(node) || ts.isParameter(node) || ts.isFunctionDeclaration(node) || ts.isClassDeclaration(node) || ts.isBindingElement(node) || ts.isImportSpecifier(node)) && node.name && ts.isIdentifier(node.name) && !binding.test(node.name.text)) issues.push('camel-case-binding');
  if ((ts.isCallExpression(node) || ts.isNewExpression(node)) && ts.isIdentifier(node.expression) && ['eval', 'Function'].includes(node.expression.text)) issues.push('no-dynamic-evaluation');
  if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier) && /games\/(?!redalert\/)/.test(node.moduleSpecifier.text)) issues.push('no-cross-game-import');
  if (ts.isBinaryExpression(node) && [ts.SyntaxKind.LessThanToken, ts.SyntaxKind.LessThanEqualsToken, ts.SyntaxKind.GreaterThanToken, ts.SyntaxKind.GreaterThanEqualsToken, ts.SyntaxKind.EqualsEqualsToken, ts.SyntaxKind.EqualsEqualsEqualsToken].includes(node.operatorToken.kind) && [node.left, node.right].some(value => ts.isNumericLiteral(value) && /[.eE]/.test(value.text))) issues.push('integer-business-comparison');
  ts.forEachChild(node, visit);
};
if (input.file.endsWith('.css')) {
  try {
    const postcss = require('postcss');
    const root = postcss.parse(input.source);
    root.walkComments(() => issues.push('no-comments'));
    root.walkRules(node => {
      if (node.parent.type === 'atrule' && node.parent.name === 'keyframes') return;
      if (!node.selector.split(',').every(selector => /^\.ra-[a-z0-9-]+(?:[\s:.>#\[]|$)/.test(selector.trim()))) issues.push('scoped-game-selector');
    });
    root.walkAtRules(node => { if (node.name === 'keyframes' && !/^ra-[a-z0-9-]+$/.test(node.params)) issues.push('keyframe-name'); });
  } catch { issues.push('css-syntax'); }
} else visit(file);
process.stdout.write(JSON.stringify({ passed: issues.length === 0, issues: [...new Set(issues)] }));
