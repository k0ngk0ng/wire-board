import atexit
import json
from pathlib import Path
import subprocess

reference = None


def stop():
    if reference:
        reference.stdin.close()
        reference.wait(timeout=15)


atexit.register(stop)


def replay(evaluate, room, query):
    global reference
    if not reference:
        path = Path(__file__).resolve().with_name('browser_host_replay.mjs')
        reference = subprocess.Popen(['node', str(path), '--inspect'], cwd=path.parents[3], stdin=subprocess.PIPE,
                                     stdout=subprocess.PIPE, text=True)
    view = evaluate('fetch(' + json.dumps('/api/rooms/' + room + '/sync') + ').then(r=>r.json()).then(r=>r.data)')
    assert view['hosted'] and 'state' not in view
    reference.stdin.write(json.dumps(dict(view, query=query)) + '\n')
    reference.stdin.flush()
    return json.loads(reference.stdout.readline())
