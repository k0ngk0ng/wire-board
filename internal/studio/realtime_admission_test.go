package studio

import (
	"archive/zip"
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func realtimeAdmissionArchive(t *testing.T, spec Spec) []byte {
	t.Helper()
	meta, err := json.Marshal(spec)
	if err != nil {
		t.Fatal(err)
	}
	var raw bytes.Buffer
	archive := zip.NewWriter(&raw)
	for name, data := range map[string][]byte{
		"studio.json": meta,
		"LICENSE":     []byte("license"),
		"games/" + spec.Source + "/server/module.go": []byte("package " + spec.Source),
		"games/" + spec.Source + "/web/catalog.tsx":  []byte("export default {}"),
		"games/" + spec.Source + "/web/module.tsx":   []byte("export default {}"),
	} {
		entry, e := archive.Create(name)
		if e != nil {
			t.Fatal(e)
		}
		if _, e = entry.Write(data); e != nil {
			t.Fatal(e)
		}
	}
	if err = archive.Close(); err != nil {
		t.Fatal(err)
	}
	return raw.Bytes()
}

func TestStudioRealtimeAdmissionProject(t *testing.T) {
	for _, tc := range []struct {
		name       string
		source     string
		prediction bool
		sourceOnly bool
		accepted   bool
	}{
		{"legacy-realtime", "realtime", false, false, false},
		{"shared-realtime", "realtime", true, false, true},
		{"turnbased", "turnbased", false, false, true},
		{"source-only", "realtime", false, true, true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			spec := predictionSpec()
			spec.Source, spec.Prediction, spec.SourceOnly = tc.source, tc.prediction, tc.sourceOnly
			original := &Project{Meta: spec, Files: map[string][]byte{}}
			project := &Project{Meta: spec, Files: map[string][]byte{}}
			if err := CheckWorkspace(original, project); err != nil {
				t.Fatal("editing compatibility changed", err)
			}
			err := CheckProject(original, project)
			if (err == nil) != tc.accepted {
				t.Fatalf("new distribution accepted=%t want=%t: %v", err == nil, tc.accepted, err)
			}
			if err != nil && !strings.Contains(err.Error(), "project.prediction") {
				t.Fatal("unrelated rejection", err)
			}
		})
	}
}

func TestStudioRealtimeAdmissionBeforeCompile(t *testing.T) {
	spec := predictionSpec()
	spec.Prediction = false
	raw := realtimeAdmissionArchive(t, spec)
	p, err := ReadProject(raw)
	if err != nil {
		t.Fatal("published archive read compatibility changed", err)
	}
	if _, err = (Docker{}).Verify(context.Background(), p, raw); err == nil || !strings.Contains(err.Error(), "project.prediction") {
		t.Fatal("new realtime verification reached compilation without shared rules", err)
	}
}

func TestStudioRealtimeAdmissionRemote(t *testing.T) {
	for _, tc := range []struct {
		name       string
		prediction bool
		browser    []byte
		accepted   bool
		hideReport bool
		diagnostic string
	}{
		{"partial-prediction", false, nil, false, false, "project.prediction"},
		{"missing-browser", true, nil, false, false, "project.prediction"},
		{"invalid-browser", true, []byte("invalid"), false, false, "project.prediction"},
		{"shared-rules", true, []byte{0, 97, 115, 109, 1, 0, 0, 0}, true, false, ""},
		{"hidden-realtime-report", true, []byte{0, 97, 115, 109, 1, 0, 0, 0}, false, true, "fluency.missing"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			fixture, out, report := fluencyFixture()
			spec := predictionSpec()
			spec.Prediction, spec.Fluency = tc.prediction, fixture.Meta.Fluency
			raw := realtimeAdmissionArchive(t, spec)
			out.Digest, out.Browser = Digest(raw), tc.browser
			report.Source, report.Identity = out.Digest, out.Identity()
			result := Build{Output: out, Probe: ProbeResult{Realtime: true, Moves: 3}, Fluency: report}
			if tc.hideReport {
				result.Probe.Realtime, result.Fluency = false, nil
			}
			remote := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				if r.URL.Path != "/build" || r.Method != http.MethodPost {
					t.Error("unexpected build request", r.Method, r.URL.Path)
				}
				_ = json.NewEncoder(w).Encode(result)
			}))
			defer remote.Close()
			_, err := (Remote{URL: remote.URL, Token: strings.Repeat("c", 32)}).Verify(context.Background(), raw)
			if (err == nil) != tc.accepted {
				t.Fatalf("remote admission accepted=%t want=%t: %v", err == nil, tc.accepted, err)
			}
			if err != nil && !strings.Contains(err.Error(), tc.diagnostic) {
				t.Fatal("unrelated rejection", err)
			}
		})
	}
}
