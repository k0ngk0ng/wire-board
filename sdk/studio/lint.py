import ast
import io
import re
import sys
import tokenize

def check_source(source):
    for symbol in tokenize.generate_tokens(io.StringIO(source).readline):
        if symbol.type == tokenize.COMMENT:
            raise ValueError("comments")
    for item in ast.walk(ast.parse(source)):
        if isinstance(item, (ast.AsyncFunctionDef, ast.FunctionDef)):
            if not re.fullmatch("[a-z][a-z0-9_]*", item.name):
                raise ValueError("function-name")
        if isinstance(item, ast.Name) and isinstance(item.ctx, ast.Store):
            if not re.fullmatch("[a-z][a-z0-9_]*|[A-Z][A-Z0-9_]*|_", item.id):
                raise ValueError("variable-name")
        if isinstance(item, ast.Call):
            if ast.unparse(item.func) in {"eval", "exec", "os.system", "os.popen"}:
                raise ValueError("dynamic-execution")
            for keyword in item.keywords:
                if keyword.arg == "shell" and ast.unparse(keyword.value) != "False":
                    raise ValueError("shell")

if __name__ == "__main__":
    check_source(sys.stdin.read())
