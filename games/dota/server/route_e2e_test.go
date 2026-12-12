package dota

import (
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"sync"
	"testing"
	"time"

	"github.com/dop251/goja"
)

type routeExample struct {
	Name   string
	Group  string
	Grid   string
	Reset  bool
	Edits  [][2]int
	StartX int
	StartY int
	X      int
	Y      int
	Route  [][2]int
}

type routeReference struct {
	Summary struct {
		RuleVersion    string
		CombatSha256   string
		WaveAt         int
		GridFile       string
		GridSha256     string
		MovementSha256 string
		RoutesSha256   string
		Cases          int
		Points         int
		WaveUs         int64
	}
	Cases []routeExample
}

func routeDigest(raw []byte) string {
	sum := sha256.Sum256(raw)
	return hex.EncodeToString(sum[:])
}

func readRouteFile(t *testing.T, name string) []byte {
	t.Helper()
	raw, err := os.ReadFile(name)
	if err != nil {
		t.Fatal(err)
	}
	return raw
}

func routeFixture(t *testing.T) (routeReference, []byte, string) {
	t.Helper()
	game := filepath.Join("..", "..", "..", ".local", "dota")
	out := filepath.Join(game, "validation", "native-route")
	if err := os.MkdirAll(out, 0755); err != nil {
		t.Fatal(err)
	}
	filename := filepath.Join(out, "reference.json")
	if os.Getenv("DOTA_ROUTE_REFERENCE") != "fresh" {
		command := exec.Command("node", filepath.Join("..", "tests", "native_route_e2e.mjs"), "--reference-only")
		if output, err := command.CombinedOutput(); err != nil {
			t.Fatalf("JS routes %v %s", err, output)
		}
	}
	var reference routeReference
	if err := json.Unmarshal(readRouteFile(t, filename), &reference); err != nil {
		t.Fatal(err)
	}
	if reference.Summary.WaveAt <= 0 || reference.Summary.Cases < 200 || len(reference.Cases) != reference.Summary.Cases || reference.Summary.Points < 1000 {
		t.Fatal("incomplete JS route set")
	}
	if routeDigest(readRouteFile(t, filepath.Join("..", "shared", "movement.mjs"))) != reference.Summary.MovementSha256 {
		t.Fatal("regenerate reference paths for current movement.mjs")
	}
	grid := readRouteFile(t, filepath.Join(game, "assets", reference.Summary.GridFile))
	if len(grid) != 262160 || routeDigest(grid) != reference.Summary.GridSha256 {
		t.Fatal("pathing digest")
	}
	return reference, grid, out
}

func TestNativeRouteE2E(t *testing.T) {
	fixture, original, out := routeFixture(t)
	backing := bytes.Clone(original)
	cells := backing[16:]
	vm := goja.New()
	if err := installRoutes(vm); err != nil {
		t.Fatal(err)
	}
	if err := vm.Set("sourceGrid", vm.NewArrayBuffer(backing)); err != nil {
		t.Fatal(err)
	}
	script, err := vm.RunString(`(function(){
 const cells=new Uint8Array(sourceGrid,16,262144);
 return function(startX,startY,x,y){
  const route=dotaFindRoute(cells,startX,startY,x,y);
  if(!Array.isArray(route))throw Error("Path is not an array");
  for(const pair of route)if(!Array.isArray(pair)||pair.length!==2||!Number.isInteger(pair[0])||!Number.isInteger(pair[1]))throw Error("Invalid point");
  return JSON.stringify(route);
 };
})()`)
	if err != nil {
		t.Fatal(err)
	}
	invoke, ok := goja.AssertFunction(script)
	if !ok {
		t.Fatal("goja route adapter")
	}
	all := make([][][2]int, 0, len(fixture.Cases))
	cases := map[string]int{}
	points := 0
	var native, bridge, wave time.Duration
	for _, row := range fixture.Cases {
		if row.Reset {
			switch row.Grid {
			case "map":
				copy(cells, original[16:])
			case "clear":
				clear(cells)
			case "solid":
				for index := range cells {
					cells[index] = 2
				}
			default:
				t.Fatalf("unknown map %q", row.Grid)
			}
		}
		for _, edit := range row.Edits {
			cells[edit[0]] = byte(edit[1])
		}
		before := routeDigest(backing)
		began := time.Now()
		path := findRouteNative(cells, row.StartX, row.StartY, row.X, row.Y)
		elapsed := time.Since(began)
		native += elapsed
		if row.Group == "wave" {
			wave += elapsed
		}
		if path == nil || !slices.Equal(path, row.Route) {
			first := 0
			for first < len(path) && first < len(row.Route) && path[first] == row.Route[first] {
				first++
			}
			t.Fatalf("%s first different point %d, native %d points %v, JS %d points %v", row.Name, first, len(path), path[first:min(first+2, len(path))], len(row.Route), row.Route[first:min(first+2, len(row.Route))])
		}
		began = time.Now()
		got, err := invoke(goja.Undefined(), vm.ToValue(row.StartX), vm.ToValue(row.StartY), vm.ToValue(row.X), vm.ToValue(row.Y))
		bridge += time.Since(began)
		if err != nil {
			t.Fatalf("%s JS call %v", row.Name, err)
		}
		encoded, err := json.Marshal(row.Route)
		if err != nil || got.String() != string(encoded) {
			t.Fatalf("%s goja route differs %v", row.Name, err)
		}
		if routeDigest(backing) != before {
			t.Fatalf("%s mutated input grid", row.Name)
		}
		all = append(all, path)
		points += len(path)
		cases[row.Group]++
	}
	if !bytes.Equal(backing, original) {
		t.Fatal("original grid restoration")
	}
	encoded, err := json.Marshal(all)
	if err != nil || routeDigest(encoded) != fixture.Summary.RoutesSha256 || points != fixture.Summary.Points || cases["wave"] != 24 || cases["turn"] != 6 {
		t.Fatal("reference path digest or count changed")
	}
	if got := findRouteNative(cells[:len(cells)-1], 0, 0, 0, 0); len(got) != 0 {
		t.Fatal("bad cell view")
	}
	if _, err = vm.RunString(`dotaFindRoute(new Uint8Array(10),0,0,0,0)`); err == nil {
		t.Fatal("goja accepted malformed cell view")
	}
	if _, err = vm.RunString(`dotaFindRoute(new Uint8Array(sourceGrid,16),0,0,0.25,0)`); err == nil {
		t.Fatal("goja accepted non-integer coordinate")
	}
	report := map[string]any{"passed": true, "cases": len(all), "groups": cases, "points": points, "routesSha256": routeDigest(encoded), "movementSha256": fixture.Summary.MovementSha256, "gridSha256": fixture.Summary.GridSha256, "nativeUs": native.Microseconds(), "gojaIncludingIterationAndJSONUs": bridge.Microseconds(), "nativeWaveUs": wave.Microseconds(), "nodeWaveUs": fixture.Summary.WaveUs, "gridUnchanged": true}
	if os.Getenv("DOTA_ROUTE_PROFILE") == "1" {
		report["waveProfile"] = profileWaveRoutes(t, vm, fixture, cells)
	}
	report["ruleVersion"] = fixture.Summary.RuleVersion
	report["combatSha256"] = fixture.Summary.CombatSha256
	report["waveFrame"] = fixture.Summary.WaveAt
	raw, err := json.MarshalIndent(report, "", "  ")
	if err != nil {
		t.Fatal(err)
	}
	name := "comparison.json"
	if os.Getenv("DOTA_ROUTE_RACE") == "1" {
		name = "comparison-race.json"
	}
	if err = os.WriteFile(filepath.Join(out, name), append(raw, '\n'), 0644); err != nil {
		t.Fatal(err)
	}
	t.Logf("%d exact routes, %d points, 24 native wave searches %v, goja including iteration and JSON for all paths %v", len(all), points, wave, bridge)
}

func profileWaveRoutes(t *testing.T, vm *goja.Runtime, fixture routeReference, cells []byte) []map[string]int64 {
	t.Helper()
	body := readRouteFile(t, filepath.Join("..", "shared", "movement.mjs"))
	source := string(bytes.ReplaceAll(body, []byte("export "), nil))
	driver, err := vm.RunScript("movement.mjs", source+`
	(function(){
	 const nav=new DotaMovement(new Uint8Array(sourceGrid));
	 return function(native,sx,sy,x,y){
	  DotaMovement.nativeRoute=native?dotaFindRoute:null;
	  nav.x=sx;
	  nav.y=sy;
	  return nav.findRoute(x,y);
	 };
	})()
	`)
	if err != nil {
		t.Fatal(err)
	}
	search, ok := goja.AssertFunction(driver)
	if !ok {
		t.Fatal("missing benchmark adapter")
	}
	encode, ok := goja.AssertFunction(vm.Get("JSON").ToObject(vm).Get("stringify"))
	if !ok {
		t.Fatal("missing JSON encoder")
	}
	var samples []map[string]int64
	for iteration := range 3 {
		var direct, legacy, accelerated time.Duration
		for _, row := range fixture.Cases {
			if row.Group != "wave" {
				continue
			}
			start := time.Now()
			got := findRouteNative(cells, row.StartX, row.StartY, row.X, row.Y)
			direct += time.Since(start)
			if !slices.Equal(got, row.Route) {
				t.Fatalf("profile mismatch %s", row.Name)
			}
			expected, err := json.Marshal(row.Route)
			if err != nil {
				t.Fatal(err)
			}
			for _, native := range []bool{false, true} {
				begin := time.Now()
				result, err := search(goja.Undefined(), vm.ToValue(native), vm.ToValue(row.StartX), vm.ToValue(row.StartY), vm.ToValue(row.X), vm.ToValue(row.Y))
				elapsed := time.Since(begin)
				if err != nil {
					t.Fatal(err)
				}
				if native {
					accelerated += elapsed
				} else {
					legacy += elapsed
				}
				raw, err := encode(goja.Undefined(), result)
				if err != nil || raw.String() != string(expected) {
					t.Fatalf("profile runtime mismatch %s native %v", row.Name, native)
				}
			}
		}
		samples = append(samples, map[string]int64{"directUs": direct.Microseconds(), "gojaOriginalUs": legacy.Microseconds(), "gojaNativeUs": accelerated.Microseconds()})
		t.Logf("24 JS and native paths iteration %d: direct %v, goja original %v, goja native %v", iteration+1, direct, legacy, accelerated)
	}
	return samples
}

func TestNativeRouteRooms(t *testing.T) {
	fixture, grid, _ := routeFixture(t)
	failures := make(chan string, 4)
	var wait sync.WaitGroup
	for actor := range 4 {
		wait.Add(1)
		go func() {
			defer wait.Done()
			cells := bytes.Clone(grid[16:])
			sample := fixture.Cases[actor*6]
			for n := 0; n < 4; n++ {
				got := findRouteNative(cells, sample.StartX, sample.StartY, sample.X, sample.Y)
				if !slices.Equal(got, sample.Route) {
					failures <- fmt.Sprintf("room %d round %d", actor, n)
					return
				}
				if len(got) > 0 {
					got[0][0]++
				}
				idx := (256+actor)*512 + 257
				saved := cells[idx]
				cells[idx] ^= 2
				findRouteNative(cells, -16800, 0, 12, 10)
				cells[idx] = saved
			}
		}()
	}
	wait.Wait()
	close(failures)
	for failure := range failures {
		t.Error(failure)
	}
}
