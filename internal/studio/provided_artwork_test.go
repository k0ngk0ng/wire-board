package studio

import (
	"bytes"
	"encoding/json"
	"image"
	"image/png"
	"strings"
	"testing"
)

func TestProvidedArtworkPublishing(t *testing.T) {
	base, err := ReadProject(fixture(t, nil))
	if err != nil {
		t.Fatal(err)
	}
	var picture bytes.Buffer
	if err := png.Encode(&picture, image.NewRGBA(image.Rect(0, 0, 32, 20))); err != nil {
		t.Fatal(err)
	}
	name := "games/demo/assets/public/demo/studio/cover.png"
	meta, err := json.Marshal(base.Meta)
	if err != nil {
		t.Fatal(err)
	}
	var fields map[string]any
	if err := json.Unmarshal(meta, &fields); err != nil {
		t.Fatal(err)
	}
	source := "user-provided:sha256:" + strings.Repeat("a", 64)
	notice := "原始图像权利归其原权利人，未纳入项目代码许可证。"
	for _, test := range []struct {
		name, license, source, notice string
		valid                         bool
	}{
		{"provided", "LicenseRef-User-Provided", source, notice, true},
		{"withoutSource", "LicenseRef-User-Provided", "", notice, false},
		{"withoutNotice", "LicenseRef-User-Provided", source, "", false},
		{"blankSource", "LicenseRef-User-Provided", "  ", notice, false},
		{"longSource", "LicenseRef-User-Provided", strings.Repeat("s", 513), notice, false},
		{"longNotice", "LicenseRef-User-Provided", source, strings.Repeat("声", 1501), false},
		{"unknown", "unrecognized", source, notice, false},
	} {
		t.Run(test.name, func(t *testing.T) {
			fields["cover"] = name
			fields["artwork"] = map[string]any{name: map[string]any{"license": test.license, "source": test.source, "notice": test.notice, "bytes": picture.Len(), "sha256": Digest(picture.Bytes())}}
			body, err := json.Marshal(fields)
			if err != nil {
				t.Fatal(err)
			}
			payload := fixture(t, map[string]string{"studio.json": string(body), name: picture.String()})
			work, err := ReadWorkspace(payload)
			if test.valid {
				if err != nil {
					t.Fatal(err)
				}
				if err = CheckProject(base, work); err != nil {
					t.Fatal(err)
				}
				if err = CheckCover(work); err != nil {
					t.Fatal(err)
				}
				approved, err := ReadProject(payload)
				if err != nil {
					t.Fatal(err)
				}
				encoded, err := json.Marshal(approved.Meta.Artwork[name])
				if err != nil || !bytes.Contains(encoded, []byte(test.source)) || !bytes.Contains(encoded, []byte(test.notice)) {
					t.Fatalf("lost original source and notice: %s %v", encoded, err)
				}
				approved.Files[name] = []byte("changed")
				if CheckProject(base, approved) == nil {
					t.Fatal("modified artwork accepted")
				}
			} else if err == nil && CheckProject(base, work) == nil {
				t.Fatal("incomplete provenance accepted")
			}
		})
	}
}
