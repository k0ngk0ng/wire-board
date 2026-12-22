import ast
import io
import json
from pathlib import Path
import re
import sys
import tokenize

WORKSPACE_ROOT = Path(__file__).resolve().parents[3]


def inspect_source(item):
    issues = []
    source = item['source']
    try:
        tree = ast.parse(source, filename=item['file'])
        if any(token.type == tokenize.COMMENT for token in tokenize.generate_tokens(io.StringIO(source).readline)):
            issues.append('no-comments')
    except (SyntaxError, IndentationError, tokenize.TokenError):
        return ['syntax']
    named_paths = {}
    framework_methods = {'setUp', 'tearDown', 'setUpClass', 'tearDownClass'}
    snake_case = re.compile(r'_*[a-z][a-z0-9]*(?:_[a-z0-9]+)*_*')
    upper_case = re.compile(r'[A-Z][A-Z0-9_]*')

    def check_binding(name):
        if name != '_' and not snake_case.fullmatch(name) and not upper_case.fullmatch(name):
            issues.append('snake-case-binding')

    def static_path(node):
        if isinstance(node, ast.Constant) and isinstance(node.value, str):
            return node.value
        if isinstance(node, ast.Name):
            return named_paths.get(node.id)
        if isinstance(node, ast.Call) and isinstance(node.func, ast.Name) and node.func.id == 'Path' and node.args:
            return static_path(node.args[0])
        if isinstance(node, ast.BinOp) and isinstance(node.op, (ast.Div, ast.Add)):
            left = static_path(node.left)
            right = static_path(node.right)
            if left is not None and right is not None:
                return str(Path(left) / right) if isinstance(node.op, ast.Div) else left + right
        return None

    def check_output(node):
        target = static_path(node)
        if target is None:
            return
        if not Path(target).expanduser().resolve().is_relative_to(WORKSPACE_ROOT):
            issues.append('workspace-output-directory')

    for node in ast.walk(tree):
        if isinstance(node, ast.Assign):
            target = static_path(node.value)
            if target is not None:
                for name in node.targets:
                    if isinstance(name, ast.Name):
                        named_paths[name.id] = target
        if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)):
            if node.name not in framework_methods:
                check_binding(node.name)
        if isinstance(node, ast.ClassDef) and not re.fullmatch(r'[A-Z][A-Za-z0-9]*', node.name):
            issues.append('pascal-case-class')
        if isinstance(node, ast.Name) and isinstance(node.ctx, ast.Store):
            check_binding(node.id)
        if isinstance(node, ast.arg):
            check_binding(node.arg)
        if isinstance(node, (ast.Import, ast.ImportFrom)):
            modules = [alias.name for alias in node.names] if isinstance(node, ast.Import) else [node.module or '']
            if any(module.split('.')[0] in {'pickle', 'dill', 'shelve'} for module in modules):
                issues.append('no-pickle')
            if any(module.split('.')[0] in {'random', 'secrets'} for module in modules):
                issues.append('no-business-random')
        if isinstance(node, ast.Constant) and isinstance(node.value, str):
            for match in re.finditer(r'\.local/([a-z][a-z0-9_-]*)(?:/|$|\s)', node.value):
                if match[1] != 'runemaster':
                    issues.append('local-output-directory')
            if re.search(r'data:(?:image|audio|video|application/wasm)[^,]*;base64,[A-Za-z0-9+/=]{16,}', node.value):
                issues.append('no-embedded-media')
        if isinstance(node, ast.Call):
            name = node.func.id if isinstance(node.func, ast.Name) else node.func.attr if isinstance(node.func, ast.Attribute) else ''
            if isinstance(node.func, ast.Name) and name in {'eval', 'exec', 'compile', '__import__'}:
                issues.append('no-dynamic-evaluation')
            if name in {'TemporaryDirectory', 'NamedTemporaryFile', 'mkdtemp', 'mkstemp'}:
                directory = next((keyword.value for keyword in node.keywords if keyword.arg == 'dir'), None)
                target = static_path(directory) if directory is not None else None
                if target is None or not Path(target).resolve().is_relative_to(WORKSPACE_ROOT / '.local/runemaster'):
                    issues.append('workspace-output-directory')
            if isinstance(node.func, ast.Attribute) and name in {'write_text', 'write_bytes', 'mkdir', 'unlink', 'rmdir', 'touch'}:
                check_output(node.func.value)
            if name in {'save', 'makedirs', 'mkdir', 'remove', 'unlink', 'rmdir'} and node.args:
                check_output(node.args[0])
            if name in {'rename', 'replace', 'move'}:
                for target in node.args[:2]:
                    check_output(target)
                if isinstance(node.func, ast.Attribute):
                    check_output(node.func.value)
            if name in {'copy', 'copyfile', 'copy2'} and len(node.args) > 1:
                check_output(node.args[1])
            if name == 'open':
                is_method = isinstance(node.func, ast.Attribute)
                mode_index = 0 if is_method else 1
                mode = node.args[mode_index] if len(node.args) > mode_index else next((keyword.value for keyword in node.keywords if keyword.arg == 'mode'), None)
                if isinstance(mode, ast.Constant) and isinstance(mode.value, str) and any(flag in mode.value for flag in 'wax+'):
                    check_output(node.func.value if is_method else node.args[0] if node.args else ast.Constant(value=''))
    return sorted(set(issues))


json.dump([inspect_source(item) for item in json.load(sys.stdin)], sys.stdout)
