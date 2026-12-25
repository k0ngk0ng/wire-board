import gzip
import hashlib
import importlib.util
import json
from pathlib import Path
import unittest


ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / ".local/cs16/verification/new-maps"
OUT.mkdir(parents=True, exist_ok=True)
SPEC = importlib.util.spec_from_file_location("expanded_builder", Path(__file__).with_name("build_assets.py"))
BUILDER = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(BUILDER)
NEW = {"de_dust": "bomb", "cs_italy": "hostage", "de_nuke": "bomb", "fy_pool_day": "bomb", "awp_india": "elimination", "cs_mansion": "hostage"}


class ExpandedMapConversionE2ETest(unittest.TestCase):
    def test_original_pool_faces_keep_collision_without_a_miptex(self):
        source = ROOT / ".local/cs16/research/original"
        bsp = BUILDER.Bsp((source / "cstrike/maps/fy_pool_day.bsp").read_bytes())
        rule = BUILDER.rules_for_map(bsp, "fy_pool_day", source)
        absent = [face for face in bsp.faces if bsp.textures[bsp.texinfo[face[4]][8]] is None]
        self.assertEqual(len(absent), 4)
        unnamed = [surface for surface in rule["surfaces"] if not surface["texture"]]
        self.assertEqual(len(unnamed), 4)
        self.assertTrue(all(surface["material"] == "C" and len(surface["vertices"]) >= 3 for surface in unnamed))

    def test_twelve_converted_maps_and_old_resources(self):
        baseline = json.loads((OUT / "baseline.json").read_text())
        root = ROOT / ".local/cs16/expanded-assets"
        manifest = json.loads((root / "manifest.json").read_text())
        rules = json.loads((ROOT / "games/cs16/data/maps.go").read_text().split("`", 2)[1])
        self.assertEqual(set(manifest["maps"]), set(baseline["maps"]) | set(NEW))
        self.assertEqual({row["id"] for row in rules}, set(manifest["maps"]))
        for key, value in baseline["maps"].items():
            self.assertEqual(manifest["maps"][key], value)
        self.assertEqual(manifest["sounds"], baseline["sounds"])
        for key, value in baseline["models"].items():
            self.assertEqual(manifest["models"][key], value)
        for rule in rules:
            if rule["id"] in baseline["rules"]:
                self.assertEqual(BUILDER.digest(BUILDER.json_bytes(rule)), baseline["rules"][rule["id"]])
        records = []
        for name, mode in NEW.items():
            entry = manifest["maps"][name]
            public = json.loads(gzip.decompress((root / entry["rules"]["file"]).read_bytes()))
            render = json.loads(gzip.decompress((root / entry["render"]["file"]).read_bytes()))
            self.assertEqual(public, next(row for row in rules if row["id"] == name))
            self.assertEqual(entry["mode"], mode)
            self.assertEqual(entry["name"], name)
            self.assertEqual(public["sourceSHA256"], entry["sourceSHA256"])
            self.assertGreater(len(public["nav"]), 100)
            self.assertEqual(len(entry["sky"]), 6)
            self.assertGreater(len(render["meshes"]), 1)
            for decoration in render.get("decorations", []):
                self.assertIn(decoration["model"], manifest["models"])
            records.append({"map": name, "mode": mode, "sourceSHA256": entry["sourceSHA256"], "renderSHA256": entry["render"]["sha256"], "rulesSHA256": entry["rules"]["decodedSHA256"], "nav": len(public["nav"])})
        BUILDER.resource_records(manifest, root)
        (OUT / "conversion.json").write_text(json.dumps({"passed": True, "oldMapsUnchanged": list(baseline["maps"]), "newMaps": records}, indent=2) + "\n")


if __name__ == "__main__":
    unittest.main()
