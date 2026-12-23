import ast
import io
import json
from pathlib import Path
import re
import sys
import tokenize

POLICY = json.loads((Path(__file__).parent / 'lint-policy.json').read_text())
SOURCE = sys.stdin.read()
ERRORS = []
try:
    TREE = ast.parse(SOURCE)
    for token in tokenize.generate_tokens(io.StringIO(SOURCE).readline):
        if token.type == tokenize.COMMENT:
            ERRORS.append('Python comment')
    for node in ast.walk(TREE):
        if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)) and node.name != '__init__' and not re.fullmatch(POLICY['pythonIdentifier'], node.name):
            ERRORS.append('Python function name')
        if isinstance(node, ast.Name) and isinstance(node.ctx, ast.Store) and not re.fullmatch(POLICY['pythonIdentifier'], node.id):
            ERRORS.append('Python identifier ' + node.id)
        if isinstance(node, ast.ClassDef) and not re.fullmatch('[A-Z][A-Za-z0-9]*', node.name):
            ERRORS.append('Python class name')
        if isinstance(node, ast.Constant) and isinstance(node.value, str) and len(node.value) > 7 and node.value.startswith('.local/') and not (node.value == '.local/starcraft' or node.value.startswith(POLICY['outputRoot'])):
            ERRORS.append('Python output outside game')
except SyntaxError:
    ERRORS.append('Python syntax')
if ERRORS:
    print(sys.argv[1] + ': ' + ', '.join(ERRORS))
    sys.exit(1)
