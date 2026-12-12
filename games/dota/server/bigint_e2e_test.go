package dota

import (
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"math/big"
	"os"
	"path/filepath"
	"testing"

	"github.com/dop251/goja"
)

func bigintOutput(t *testing.T) string {
	t.Helper()
	value, err := filepath.Abs(filepath.Join("..", "..", "..", ".local", "dota", "validation", "bigint", "self-contained"))
	if err != nil {
		t.Fatal(err)
	}
	if err = os.MkdirAll(value, 0o755); err != nil {
		t.Fatal(err)
	}
	return value
}

func bigintReceipt(t *testing.T, name string, value map[string]any) {
	t.Helper()
	value["passed"] = !t.Failed()
	raw, err := json.MarshalIndent(value, "", "  ")
	if err != nil {
		t.Error(err)
		return
	}
	if err = os.WriteFile(filepath.Join(bigintOutput(t), name), append(raw, '\n'), 0o644); err != nil {
		t.Error(err)
	}
}

func TestGojaNativeBigIntLiteralExponentAndExactDivision(t *testing.T) {
	report := map[string]any{"scope": "Installed Goja native BigInt literal, exponent and exact integer division beyond Number precision", "numberStub": false}
	defer bigintReceipt(t, "go-native.json", report)
	engine := goja.New()
	result, err := engine.RunString(`JSON.stringify({kind:typeof(9007199254740993123456789n**3n),power:String(9007199254740993123456789n**3n),division:String((9007199254740993123456789n**3n)/123456789n),zero:String(10000n**0n),rounded:String((12000n*9000n**2n+10000n**2n/2n)/10000n**2n)})`)
	if err != nil {
		t.Fatal(err)
	}
	var observed map[string]string
	if err = json.Unmarshal([]byte(result.String()), &observed); err != nil {
		t.Fatal(err)
	}
	base, ok := new(big.Int).SetString("9007199254740993123456789", 10)
	if !ok {
		t.Fatal("Invalid independent integer oracle")
	}
	power := new(big.Int).Exp(base, big.NewInt(3), nil)
	division := new(big.Int).Quo(new(big.Int).Set(power), big.NewInt(123456789))
	if observed["kind"] != "bigint" || observed["power"] != power.String() || observed["division"] != division.String() || observed["zero"] != "1" || observed["rounded"] != "9720" {
		t.Fatalf("Native integer result mismatch: %#v", observed)
	}
	report["values"] = observed
}

func TestCompiledWindrunnerPowershotBigIntParity(t *testing.T) {
	report := map[string]any{"scope": "Production embedded Goja rules build four seats and execute real Windrunner Powershot with an independent Go integer oracle and checkpoint peers", "numberStub": false, "privateArtifactInputs": false}
	defer bigintReceipt(t, "go-embedded.json", report)
	combat, err := inflateSource(initialRuleData)
	if err != nil {
		t.Fatal(err)
	}
	grid, err := inflateSource(initialPathing)
	if err != nil {
		t.Fatal(err)
	}
	report["embeddedIdentity"] = rulesIdentity
	report["embeddedProgramSha256"] = bigintHash([]byte(rulesProgram))
	report["combatSha256"], report["pathingSha256"] = bigintHash(combat), bigintHash(grid)
	var definitions struct {
		Heroes map[string]struct {
			Abilities []string `json:"abilities"`
		} `json:"heroes"`
		Abilities map[string]struct {
			ChargeMs                 int `json:"chargeMs"`
			UnitRetentionBasisPoints int `json:"unitRetentionBasisPoints"`
			Levels                   []struct {
				DamageHundredths int `json:"damageHundredths"`
			} `json:"levels"`
		} `json:"abilities"`
	}
	if err = json.Unmarshal(combat, &definitions); err != nil {
		t.Fatal(err)
	}
	if len(definitions.Heroes["windrunner"].Abilities) < 2 {
		t.Fatal("Production embedded roster has no Windrunner Powershot")
	}
	definition := definitions.Abilities[definitions.Heroes["windrunner"].Abilities[1]]
	if len(definition.Levels) == 0 || definition.Levels[0].DamageHundredths != 12000 || definition.UnitRetentionBasisPoints != 9000 || definition.ChargeMs <= 0 {
		t.Fatal("Original rank-one Powershot definition changed")
	}
	runtime, err := newRuntime()
	if err != nil {
		t.Fatal(err)
	}
	indices := make(map[string]int)
	wanted := []string{"sven", "windrunner", "sniper", "lion"}
	ready := bigintCall(t, runtime, "start", nil, map[string]any{"playerTeams": []int{0, 0, 1, 1}})
	ready = bigintCall(t, runtime, "advance", ready.State, map[string]any{"count": tavernUnlockFrame})
	if ready.Frame != tavernUnlockFrame || ready.Phase != "picking" {
		t.Fatal("embedded hero probe must begin when taverns open", ready.Frame, ready.Phase)
	}
	for index := 0; index < len(definitions.Heroes); index++ {
		probe := bigintCall(t, runtime, "input", ready.State, map[string]any{"command": "pick", "actor": 0, "sequence": 1, "arg": index})
		probe = bigintCall(t, runtime, "advance", probe.State, map[string]any{"count": 2})
		if len(probe.Players) != 4 {
			t.Fatal("Original four-seat hero probe did not preserve all seats")
		}
		var player struct {
			Key string `json:"key"`
		}
		if err = json.Unmarshal(probe.Players[0], &player); err != nil || player.Key == "" {
			t.Fatal("Original hero protocol index did not produce a hero", index, err)
		}
		for _, key := range wanted {
			if player.Key == key {
				indices[key] = index
			}
		}
		if len(indices) == len(wanted) {
			break
		}
	}
	if len(indices) != len(wanted) {
		t.Fatal("Embedded hero protocol did not expose all Powershot fixture seats", indices)
	}
	report["heroProtocolIndices"], report["heroProbeLimit"] = indices, len(definitions.Heroes)
	result := ready
	for actor, key := range wanted {
		result = bigintCall(t, runtime, "input", result.State, map[string]any{"command": "pick", "actor": actor, "sequence": result.Sequences[actor] + 1, "arg": indices[key]})
		result = bigintCall(t, runtime, "advance", result.State, map[string]any{"count": 2})
	}
	if result.Phase != "playing" || len(result.Players) != 4 {
		t.Fatal("Original four-seat picks did not start the match", result.Phase)
	}
	fixture, ids := bigintWindrunnerFixture(t, result.State, wanted)
	peerRuntime, err := newRuntime()
	if err != nil {
		t.Fatal(err)
	}
	result = bigintCall(t, runtime, "advance", fixture, map[string]any{"count": 0})
	peer := bigintCall(t, peerRuntime, "advance", fixture, map[string]any{"count": 0})
	bigintPeers(t, result, peer)
	input := map[string]any{"command": "groundCast", "actor": 1, "sequence": result.Sequences[1] + 1, "arg": 1, "x": 1640, "y": 832}
	report["initialState"], report["input"] = fixture, input
	result = bigintCall(t, runtime, "input", result.State, input)
	peer = bigintCall(t, peerRuntime, "input", peer.State, input)
	bigintPeers(t, result, peer)
	expectedRaw := []int{bigintRetention(12000, definition.UnitRetentionBasisPoints, 0), bigintRetention(12000, definition.UnitRetentionBasisPoints, 1)}
	expectedDamage := make([]int, len(expectedRaw))
	for index, raw := range expectedRaw {
		expectedDamage[index] = int(new(big.Int).Quo(new(big.Int).Mul(big.NewInt(int64(raw)), big.NewInt(3)), big.NewInt(4)).Int64())
	}
	if expectedRaw[0] != 12000 || expectedRaw[1] != 10800 || expectedDamage[0] != 9000 || expectedDamage[1] != 8100 {
		t.Fatal("Independent Go Powershot integer oracle changed", expectedRaw, expectedDamage)
	}
	hits := make([]bigintPowerHit, 0, 2)
	frames := make([]map[string]any, 0, 90)
	releases := 0
	for step := 0; step < 90; step++ {
		expectedFrame := result.Frame + 1
		report["frame"] = expectedFrame
		result = bigintCall(t, runtime, "advance", result.State, map[string]any{"count": 1})
		peer = bigintCall(t, peerRuntime, "advance", peer.State, map[string]any{"count": 1})
		if result.Frame != expectedFrame {
			t.Fatal("Actual embedded Powershot frame did not advance", result.Frame, expectedFrame)
		}
		bigintPeers(t, result, peer)
		for _, event := range result.Events {
			var observed bigintPowerHit
			if err = json.Unmarshal(event, &observed); err != nil {
				t.Fatal(err)
			}
			if observed.Kind == "windrunnerPowerRelease" {
				if observed.ChargeUs != definition.ChargeMs*1000 || observed.RawHundredths != expectedRaw[0] || observed.Source != ids[1] {
					t.Fatal("Real Powershot did not finish a full original charge", observed)
				}
				releases++
				report["fullChargeUs"] = observed.ChargeUs
			}
			if observed.Kind == "windrunnerPowerHit" {
				index := len(hits)
				if index >= 2 || observed.Target != ids[index+2] || observed.RawHundredths != expectedRaw[index] || observed.Amount != expectedDamage[index] || observed.ProxyOwnerActor != 1 || observed.CreditHero != ids[1] || observed.UnitCount != index+1 || observed.TreeCount != 0 || observed.Source <= ids[3] || observed.Skill != 1 || observed.Rank != 1 {
					t.Fatal("Actual embedded Powershot hit differs from the Go integer oracle", observed)
				}
				hits = append(hits, observed)
			}
		}
		frames = append(frames, map[string]any{"frame": result.Frame, "checksum": result.Checksum, "peerChecksum": peer.Checksum, "checkpointSha256": bigintHash(result.State)})
		if step == 44 {
			report["midpointCheckpoint"] = json.RawMessage(append([]byte(nil), result.State...))
			peerRuntime, err = newRuntime()
			if err != nil {
				t.Fatal(err)
			}
			result = bigintCall(t, runtime, "advance", result.State, map[string]any{"count": 0})
			peer = bigintCall(t, peerRuntime, "advance", result.State, map[string]any{"count": 0})
			bigintPeers(t, result, peer)
		}
	}
	if len(hits) != 2 || releases != 1 || hits[0].Source != hits[1].Source {
		t.Fatal("Actual embedded Powershot did not release once and hit two enemies", releases, hits)
	}
	report["fixtureFields"] = []string{"x", "y", "facing", "level", "skills", "hp", "maxHp"}
	report["oracle"] = map[string]any{"engine": "Go math/big", "rawHundredths": expectedRaw, "settledHundredths": expectedDamage}
	report["frames"], report["hits"], report["checksum"] = frames, hits, result.Checksum
	report["corePassed"] = true
	artifacts := os.Getenv("DOTA_BIGINT_ARTIFACTS")
	mode := os.Getenv("DOTA_BIGINT_COMPILED")
	report["explicitSourceParityRequested"] = artifacts != "" || mode == "1"
	if mode != "" && mode != "0" && mode != "1" {
		t.Fatal("DOTA_BIGINT_COMPILED must be 0 or 1")
	}
	if artifacts != "" || mode == "1" {
		if artifacts == "" {
			artifacts = filepath.Dir(bigintOutput(t))
		}
		t.Run("explicitNodeSourceParity", func(t *testing.T) { bigintSourceParity(t, artifacts) })
	}
}

type bigintPowerHit struct {
	Kind            string `json:"kind"`
	Source          int    `json:"source"`
	Target          int    `json:"target"`
	CreditHero      int    `json:"creditHero"`
	ProxyOwnerActor int    `json:"proxyOwnerActor"`
	Skill           int    `json:"skill"`
	Rank            int    `json:"rank"`
	RawHundredths   int    `json:"rawHundredths"`
	Amount          int    `json:"amount"`
	UnitCount       int    `json:"unitCount"`
	TreeCount       int    `json:"treeCount"`
	ChargeUs        int    `json:"chargeUs"`
}

func bigintHash(raw []byte) string {
	value := sha256.Sum256(raw)
	return hex.EncodeToString(value[:])
}

func bigintCall(t *testing.T, runtime *ruleRuntime, kind string, state json.RawMessage, args any) ruleResult {
	t.Helper()
	argument, err := json.Marshal(args)
	if err != nil {
		t.Fatal(err)
	}
	value, err := runtime.run(goja.Undefined(), runtime.vm.ToValue(kind), runtime.vm.ToValue(string(state)), runtime.vm.ToValue(string(argument)))
	if err != nil {
		t.Fatal(kind, err)
	}
	var result ruleResult
	if err = json.Unmarshal([]byte(value.String()), &result); err != nil {
		t.Fatal(err)
	}
	return result
}

func bigintPeers(t *testing.T, result, peer ruleResult) {
	t.Helper()
	if result.Frame != peer.Frame || result.Checksum != peer.Checksum || !bytes.Equal(result.State, peer.State) {
		t.Fatalf("Embedded checkpoint peer differs at frame %d: %s/%s", result.Frame, result.Checksum, peer.Checksum)
	}
	left, err := json.Marshal(result.Events)
	if err != nil {
		t.Fatal(err)
	}
	right, err := json.Marshal(peer.Events)
	if err != nil {
		t.Fatal(err)
	}
	if !bytes.Equal(left, right) {
		t.Fatal("Embedded checkpoint peer events differ", result.Frame)
	}
}

func bigintRetention(value, basisPoints, count int) int {
	denominator := new(big.Int).Exp(big.NewInt(10000), big.NewInt(int64(count)), nil)
	numerator := new(big.Int).Mul(big.NewInt(int64(value)), new(big.Int).Exp(big.NewInt(int64(basisPoints)), big.NewInt(int64(count)), nil))
	numerator.Add(numerator, new(big.Int).Quo(new(big.Int).Set(denominator), big.NewInt(2)))
	return int(numerator.Quo(numerator, denominator).Int64())
}

func bigintWindrunnerFixture(t *testing.T, original json.RawMessage, wanted []string) (json.RawMessage, []int) {
	t.Helper()
	var state map[string]json.RawMessage
	if err := json.Unmarshal(original, &state); err != nil {
		t.Fatal(err)
	}
	var units []map[string]json.RawMessage
	if err := json.Unmarshal(state["units"], &units); err != nil {
		t.Fatal(err)
	}
	ids := make([]int, len(wanted))
	positions := [][2]int{{-6000, -6000}, {-960, 832}, {-660, 832}, {-310, 832}}
	for _, unit := range units {
		var header struct {
			Kind  string `json:"kind"`
			Key   string `json:"key"`
			ID    int    `json:"id"`
			Actor int    `json:"actor"`
		}
		raw, err := json.Marshal(unit)
		if err != nil {
			t.Fatal(err)
		}
		if err = json.Unmarshal(raw, &header); err != nil {
			t.Fatal(err)
		}
		if header.Kind != "hero" {
			unit["hp"] = json.RawMessage("0")
			continue
		}
		if header.Actor < 0 || header.Actor >= len(wanted) || header.Key != wanted[header.Actor] {
			t.Fatal("Original fixture hero seat mismatch", header)
		}
		actor := header.Actor
		ids[actor] = header.ID
		values := map[string]any{"x": positions[actor][0] * 256, "y": positions[actor][1] * 256, "facing": 0, "level": 16, "skills": []int{0, 0, 0, 0}, "hp": 1000000, "maxHp": 1000000}
		if actor == 1 {
			values["skills"] = []int{0, 1, 0, 0}
		}
		for key, value := range values {
			unit[key], err = json.Marshal(value)
			if err != nil {
				t.Fatal(err)
			}
		}
	}
	for _, id := range ids {
		if id == 0 {
			t.Fatal("Original fixture lost a hero seat")
		}
	}
	raw, err := json.Marshal(units)
	if err != nil {
		t.Fatal(err)
	}
	state["units"] = raw
	raw, err = json.Marshal(state)
	if err != nil {
		t.Fatal(err)
	}
	return raw, ids
}

func bigintSourceParity(t *testing.T, out string) {
	t.Helper()
	report := map[string]any{"scope": "Explicit Node unbundled source versus actual compiler product and production embedded program across 90 frames", "numberStub": false, "artifactPath": out}
	defer bigintReceipt(t, "go-source-parity.json", report)
	read := func(name string) []byte {
		t.Helper()
		raw, err := os.ReadFile(filepath.Join(out, name))
		if err != nil {
			t.Fatal(err)
		}
		return raw
	}
	var fixture struct {
		CombatSha256  string          `json:"combatSha256"`
		PathingSha256 string          `json:"pathingSha256"`
		InitialState  json.RawMessage `json:"initialState"`
		Input         json.RawMessage `json:"input"`
		Expected      []struct {
			Frame    int    `json:"frame"`
			Checksum string `json:"checksum"`
		} `json:"expected"`
		Hits []json.RawMessage `json:"hits"`
	}
	if err := json.Unmarshal(read("wind-fixture.json"), &fixture); err != nil {
		t.Fatal(err)
	}
	if len(fixture.Expected) != 90 || len(fixture.Hits) != 2 {
		t.Fatal("Explicit Node parity fixture must retain all 90 source frames and both hits")
	}
	combat, grid, program := read("combat.json"), read("pathing.bin"), read("rules.es2015.js")
	combatDigest, pathingDigest, programDigest := sha256.Sum256(combat), sha256.Sum256(grid), sha256.Sum256(program)
	if hex.EncodeToString(combatDigest[:]) != fixture.CombatSha256 || hex.EncodeToString(pathingDigest[:]) != fixture.PathingSha256 {
		t.Fatal("Original fixture inputs changed")
	}
	report["programSha256"] = hex.EncodeToString(programDigest[:])
	engine := goja.New()
	if _, err := engine.RunString(`globalThis.structuredClone=function(value){return JSON.parse(JSON.stringify(value));};Object.hasOwn=Object.hasOwn||function(obj,key){return Object.prototype.hasOwnProperty.call(obj,key);};if(!Array.prototype.at)Array.prototype.at=function(index){return this[index<0?this.length+index:index];};`); err != nil {
		t.Fatal(err)
	}
	if _, err := engine.RunString(string(program)); err != nil {
		t.Fatal(err)
	}
	object := engine.Get("DotaRules").ToObject(engine)
	initialize, ok := goja.AssertFunction(object.Get("initialize"))
	if !ok {
		t.Fatal("Actual compiled initialization missing")
	}
	run, ok := goja.AssertFunction(object.Get("run"))
	if !ok {
		t.Fatal("Actual compiled rule entry missing")
	}
	values := make([]int, len(grid))
	for index, value := range grid {
		values[index] = int(value)
	}
	if _, err := initialize(goja.Undefined(), engine.ToValue(string(combat)), engine.ToValue(values)); err != nil {
		t.Fatal(err)
	}
	call := func(kind string, snapshot json.RawMessage, argument json.RawMessage) ruleResult {
		t.Helper()
		value, err := run(goja.Undefined(), engine.ToValue(kind), engine.ToValue(string(snapshot)), engine.ToValue(string(argument)))
		if err != nil {
			t.Fatal(err)
		}
		var decoded ruleResult
		if err = json.Unmarshal([]byte(value.String()), &decoded); err != nil {
			t.Fatal(err)
		}
		return decoded
	}
	verify := func(label string) map[string]any {
		t.Helper()
		result := call("input", fixture.InitialState, fixture.Input)
		hits := make([]json.RawMessage, 0)
		for _, expected := range fixture.Expected {
			report[label+"Frame"] = expected.Frame
			result = call("advance", result.State, json.RawMessage(`{"count":1}`))
			if result.Frame != expected.Frame || result.Checksum != expected.Checksum {
				t.Fatalf("%s Goja frame parity: got %d/%s want %d/%s", label, result.Frame, result.Checksum, expected.Frame, expected.Checksum)
			}
			for _, event := range result.Events {
				var header struct {
					Kind string `json:"kind"`
				}
				if err := json.Unmarshal(event, &header); err != nil {
					t.Fatal(err)
				}
				if header.Kind == "windrunnerPowerHit" {
					hits = append(hits, event)
				}
			}
		}
		if len(hits) != len(fixture.Hits) || len(hits) != 2 {
			t.Fatal("Actual compiled Powershot hit count mismatch")
		}
		for index, hit := range hits {
			var observed, expected map[string]any
			if err := json.Unmarshal(hit, &observed); err != nil {
				t.Fatal(err)
			}
			if err := json.Unmarshal(fixture.Hits[index], &expected); err != nil {
				t.Fatal(err)
			}
			for _, key := range []string{"rawHundredths", "amount", "proxyOwnerActor", "creditHero", "target", "unitCount", "treeCount"} {
				if observed[key] != expected[key] {
					t.Fatalf("Original compiled hit %d/%s differs: %v versus %v", index, key, observed[key], expected[key])
				}
			}
		}
		return map[string]any{"frames": len(fixture.Expected), "hits": hits, "checksum": result.Checksum}
	}

	report["compiled"] = verify("compiled")
	embeddedData, err := inflateSource(initialRuleData)
	if err != nil {
		t.Fatal(err)
	}
	embeddedGrid, err := inflateSource(initialPathing)
	if err != nil {
		t.Fatal(err)
	}
	embeddedDataDigest, embeddedGridDigest := sha256.Sum256(embeddedData), sha256.Sum256(embeddedGrid)
	if hex.EncodeToString(embeddedDataDigest[:]) != fixture.CombatSha256 || hex.EncodeToString(embeddedGridDigest[:]) != fixture.PathingSha256 {
		t.Fatal("Production Go embedded inputs differ from the current original fixture; regenerate rules_data.go")
	}
	embeddedProgramDigest := sha256.Sum256([]byte(rulesProgram))
	if embeddedProgramDigest != programDigest {
		t.Fatal("Production Go embedded program differs from the actual current compiler product; regenerate rules_data.go")
	}
	embedded, err := newRuntime()
	if err != nil {
		t.Fatal(err)
	}
	engine, run = embedded.vm, embedded.run
	report["embeddedIdentity"] = rulesIdentity
	report["embeddedProgramSha256"] = hex.EncodeToString(embeddedProgramDigest[:])
	report["embedded"] = verify("embedded")
}
