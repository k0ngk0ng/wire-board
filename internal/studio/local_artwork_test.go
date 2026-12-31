package studio

import (
	"bytes"
	"encoding/json"
	"image"
	"image/png"
	"strings"
	"testing"
)

func TestLocalArtworkScope(t *testing.T) {
	base, err := ReadProject(fixture(t, nil))
	if err != nil {
		t.Fatal(err)
	}
	var data bytes.Buffer
	if err := png.Encode(&data, image.NewRGBA(image.Rect(0, 0, 4, 4))); err != nil {
		t.Fatal(err)
	}
	name := "games/demo/assets/public/demo/studio/sample.png"
	for _, license := range []string{"LicenseRef-Local-Only", "MITNC-1.0", "", "unknown"} {
		m := base.Meta
		m.Artwork = map[string]Artwork{name: {License: license, Bytes: data.Len(), Digest: Digest(data.Bytes())}}
		meta, err := json.Marshal(m)
		if err != nil {
			t.Fatal(err)
		}
		payload := fixture(t, map[string]string{name: data.String(), "studio.json": string(meta)})
		work, err := ReadWorkspace(payload)
		if err != nil {
			t.Fatal(err)
		}
		shareable := license == "MITNC-1.0"
		onlyHere := license == "LicenseRef-Local-Only"
		if (CheckWorkspace(base, work) == nil) != (shareable || onlyHere) || (CheckProject(base, work) == nil) != shareable {
			t.Fatalf("incorrect scope for %q", license)
		}
		if onlyHere {
			if _, err := ReadProject(payload); err == nil || !strings.Contains(err.Error(), "bundle.license") {
				t.Fatalf("platform accepted local artwork: %v", err)
			}
			work.Meta.Cover = name
			if CheckCover(work) == nil {
				t.Fatal("local cover accepted for publication")
			}
			work.Files[name] = append(work.Files[name], 1)
			if CheckWorkspace(base, work) == nil {
				t.Fatal("local artwork did not require a verified digest")
			}
		}
	}
}
