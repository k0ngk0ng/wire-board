import json
import os
from pathlib import Path
import subprocess
import sys
import unittest

ROOT = Path(__file__).resolve().parents[3]
LINTER = ROOT / 'games/redalert/build/lint.py'
OUTPUT = ROOT / '.local/redalert/verification/lint'


class LintE2E(unittest.TestCase):
    def test_language_rules_reject_registered_failures(self):
        cases = [
            ('internal/server/redalert_network_e2e_test.go', 'package server\nfunc frame(value any) int { return int(value.(float64)) }\n', True),
            ('internal/server/redalert_network_e2e_test.go', 'package server\nfunc frame(value any) bool { return value.(float64) == 1 }\n', False),
            ('internal/server/redalert_network_e2e_test.go', 'package server\n// text\nvar bad_name = 1\n', False),
            ('internal/production/redalert.go', 'package production\nconst Frame = 1\n', True),
            ('games/redalert/build/example.py', 'value = 1\n', True),
            ('games/redalert/build/example.py', '# text\nvalue = 1\n', False),
            ('games/redalert/build/example.py', 'badName = 1\n', False),
            ('games/redalert/build/example.py', 'value = 1.1\n', False),
            ('games/redalert/build/example.py', 'value = "/tmp/ra"\n', False),
            ('games/redalert/build/example.py', 'eval("1")\n', False),
            ('games/redalert/native/bridge.cpp', 'extern "C" int raVersion() { return 1; }\n', True),
            ('games/redalert/native/bridge.cpp', 'int raVersion() { return 1; } // text\n', False),
            ('games/redalert/native/bridge.cpp', 'int bad_name() { return 1; }\n', False),
            ('games/redalert/native/bridge.cpp', 'float value = 1;\n', False),
            ('games/redalert/native/bridge.cpp', 'extern "C" int version() { return 1; }\n', False),
            ('games/redalert/engine/example.go', 'package engine\nconst Value = 1\n', True),
            ('games/redalert/engine/example.go', 'package engine\n// text\nconst Value = 1\n', False),
            ('games/redalert/engine/example.go', 'package engine\nvar bad_name = 1\n', False),
            ('games/redalert/engine/example.go', 'package engine\nvar value float64\n', False),
            ('games/redalert/engine/example.go', 'package engine\nimport "github.com/k0ngk0ng/wire-board/games/pal/engine"\n', False),
            ('games/redalert/native/identity.json', '{"maxPlayers":8}\n', True),
            ('games/redalert/native/identity.json', '{"__proto__":{}}\n', False),
            ('games/redalert/native/identity.json', '{"max_players":8}\n', False),
            ('games/redalert/native/world-host.cpp', 'extern "C" void CNC_Handle_Input();\n', True),
            ('games/redalert/native/world-compat.h', 'extern "C" int raVersion();\n', True),
            ('games/redalert/native/world-compat.h', 'int bad_name();\n', False),
            ('games/redalert/server/wire.go', 'package redalert\nconst WireVersion = 1\n', True),
            ('games/redalert/server/wire.go', 'package engine\nconst WireVersion = 1\n', False),
            ('games/redalert/cmd/assets/main.go', 'package main\nfunc main() {}\n', True),
            ('games/redalert/cmd/assets/other.go', 'package main\nfunc main() {}\n', False),
            ('games/redalert/tests/example.mjs', 'const frameCount = 15;\n', True),
            ('games/redalert/tests/example.mjs', 'const bad_name = 15;\n', False),
            ('games/redalert/tests/example.mjs', 'const frame = 15; // text\n', False),
            ('games/redalert/tests/example.mjs', 'eval("1");\n', False),
            ('games/redalert/build/lint_js.mjs', 'const frameCount = 15;\n', True),
            ('games/redalert/web/runtime.ts', 'export type Frame = { frame: number };\n', True),
            ('games/redalert/web/runtime.ts', 'const bad_name = 1;\n', False),
            ('games/redalert/web/Board.tsx', 'export const Board = () => <canvas />;\n', True),
            ('games/redalert/web/runtime.ts', 'const scale = 1.5;\n', True),
            ('games/redalert/web/runtime.ts', 'const passed = frame < 1.5;\n', False),
            ('games/redalert/web/style.css', '.ra-board { color: white; background: black; }\n', True),
            ('games/redalert/web/style.css', 'body { margin: 0; }\n', False),
            ('games/redalert/web/style.css', '.ra-board { color: white; /* text */ }\n', False),
            ('games/redalert/other.py', 'value = 1\n', False),
        ]
        records = []
        for name, source, expected in cases:
            result = subprocess.run([sys.executable, '-B', str(LINTER), '--stdin', name], input=source, text=True, cwd=ROOT, capture_output=True, env=os.environ, timeout=120)
            actual = result.returncode == 0
            records.append({'file': name, 'expected': expected, 'actual': actual, 'output': result.stdout, 'error': result.stderr})
            self.assertEqual(actual, expected, records[-1])
        OUTPUT.mkdir(parents=True, exist_ok=True)
        (OUTPUT / 'fixtures.json').write_text(json.dumps(records, indent=2) + '\n')


if __name__ == '__main__':
    unittest.main(verbosity=2)
