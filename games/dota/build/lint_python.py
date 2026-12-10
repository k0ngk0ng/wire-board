import ast
import io
import json
from pathlib import Path
import re
import sys
import tokenize

policy = json.loads(Path(__file__).with_name('source-lint.json').read_bytes())
source = sys.stdin.read()
issues = []
filename = sys.argv[1]
try:
    for token in tokenize.generate_tokens(io.StringIO(source).readline):
        if token.type == tokenize.COMMENT:
            issues.append(filename + ': Python comment')
    tree = ast.parse(source, filename)
    for node in ast.walk(tree):
        name = node.id if isinstance(node, ast.Name) and isinstance(node.ctx, ast.Store) else node.arg if isinstance(node, ast.arg) else node.name if isinstance(node, (ast.ClassDef, ast.FunctionDef, ast.AsyncFunctionDef)) else None
        if name:
            pattern = policy['pythonClass'] if isinstance(node, ast.ClassDef) else policy['pythonVariable']
            if not re.fullmatch(pattern, name):
                issues.append(filename + ': invalid identifier ' + name)
except (SyntaxError, tokenize.TokenError) as error:
    issues.append(str(error))
print('\n'.join(issues))
raise SystemExit(1 if issues else 0)
