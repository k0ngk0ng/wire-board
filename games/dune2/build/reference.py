import argparse
import hashlib
import json
import os
import pathlib
import shutil
import subprocess
import sys
import tempfile

from technology import GAME, HASH, LOCAL, ROOT, read

CORE_HASH = "1d08b724cf975de17af146f9ba4292946a609b26d03da3d0d9414c90983095da"
INDICATORS = (7996, 8006, 8014, 8022, 7964, 7972, 7978, 7988)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--core", type=pathlib.Path, required=True)
    args = parser.parse_args()
    if hashlib.sha256(args.core.read_bytes()).hexdigest() != CORE_HASH:
        raise ValueError("对照内核不匹配")
    tmp = LOCAL / "tmp"
    evidence = LOCAL / "md-verification" / "records"
    tmp.mkdir(parents=True, exist_ok=True)
    evidence.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=tmp) as directory:
        root = pathlib.Path(directory)
        source = root / "original.bin"
        source.write_bytes(read())
        replay = ROOT / "docs" / "research" / "md-yuyuhakusho" / "probe.py"
        command = [
            sys.executable,
            "-B",
            str(replay),
            "--core",
            str(args.core.resolve()),
            "--rom",
            str(source),
            "--inputs",
            str(GAME / "tests" / "reference-inputs.json"),
            "--out",
            str(root),
            "--frames",
            "8200",
            "--checkpoint",
            "5400",
            "--shots",
            ",".join(
                map(
                    str,
                    sorted(
                        [
                            1060,
                            1220,
                            4410,
                            4970,
                            5300,
                            5480,
                            5690,
                            5820,
                            6380,
                            7740,
                            8000,
                            *INDICATORS,
                        ]
                    ),
                )
            ),
        ]
        subprocess.run(
            command,
            check=True,
            env={**os.environ, "TMPDIR": directory, "HOME": directory},
        )
        report = json.loads((root / "report.json").read_bytes())
        if report["rom_sha256"] != HASH or not report["pass"]:
            raise ValueError("对照回放不一致")
        for frame in (4410, 4970, 5300, 5480, 5690, 8000, 6380, *INDICATORS):
            name = f"frame-{frame:05d}.png"
            dest = evidence / name
            if dest.exists() and dest.read_bytes() != (root / name).read_bytes():
                raise ValueError("回放与已有画面不一致 " + name)
            shutil.copyfile(root / name, dest)
        for src, dst in (
            ("frame-01060.png", "title.png"),
            ("frame-01220.png", "houses.png"),
            ("report.json", "source-replay.json"),
        ):
            shutil.copyfile(root / src, evidence / dst)


if __name__ == "__main__":
    main()
