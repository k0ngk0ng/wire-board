package redalert

import (
	"archive/zip"
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"

	"github.com/k0ngk0ng/wire-board/games/redalert/engine"
	"github.com/k0ngk0ng/wire-board/internal/gameapi"
)

const productionCoreSHA256 = "bf175a96b2a3ee69280ec12d27c4ded8568b509917912ba429242f49f133e6f8"
const productionRulesSHA256 = "83d7092c4fc7803c1c08bf79ca6890e872e2c477dd4c0b7f22613dba09034dc9"
const productionResourceID = "fb16bd1b7df9ed9fba6f216a31b9543f7d8a4ccc67c5b5b1cbd0e241dc23c7b4"
const productionSourceCommit = "9103a8e5aa9189ac222b74b5e439d0ae2c4fc39a"

type productionFile struct {
	Bytes  int    `json:"bytes"`
	SHA256 string `json:"sha256"`
	MIME   string `json:"mime"`
}

type productionIdentity struct {
	Schema       int            `json:"schema"`
	SourceCommit string         `json:"sourceCommit"`
	ResourceID   string         `json:"resourceID"`
	Core         productionFile `json:"core"`
	Rules        productionFile `json:"rules"`
}

type ProductionBundle struct {
	Module  gameapi.Module
	factory *engine.WorldFactory
}

func productionRead(files fs.FS, name string, limit int) ([]byte, error) {
	file, err := files.Open(name)
	if err != nil {
		return nil, err
	}
	defer file.Close()
	info, err := file.Stat()
	if err != nil {
		return nil, err
	}
	if !info.Mode().IsRegular() || info.Size() <= 0 || info.Size() > int64(limit) {
		return nil, errors.New("invalid redalert production file bounds")
	}
	body, err := io.ReadAll(io.LimitReader(file, int64(limit)+1))
	if err != nil || len(body) != int(info.Size()) {
		return nil, errors.New("invalid redalert production file body")
	}
	return body, nil
}

func OpenProductionBundle(ctx context.Context, files fs.FS) (*ProductionBundle, error) {
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	if files == nil {
		return nil, errors.New("missing redalert rules filesystem")
	}
	entries, err := fs.ReadDir(files, ".")
	if err != nil {
		return nil, err
	}
	if len(entries) != 3 {
		return nil, errors.New("unexpected redalert production files")
	}
	for _, entry := range entries {
		if entry.Type()&fs.ModeSymlink != 0 || entry.IsDir() || entry.Name() != "identity.json" && entry.Name() != "core.wasm" && entry.Name() != "rules.zip" {
			return nil, errors.New("invalid redalert production entry")
		}
	}
	metadata, err := productionRead(files, "identity.json", 4096)
	if err != nil {
		return nil, err
	}
	var identity productionIdentity
	decoder := json.NewDecoder(bytes.NewReader(metadata))
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(&identity); err != nil {
		return nil, err
	}
	var extra any
	if decoder.Decode(&extra) != io.EOF || identity.Schema != 1 || identity.SourceCommit != productionSourceCommit || identity.ResourceID != productionResourceID || identity.Core.SHA256 != productionCoreSHA256 || identity.Rules.SHA256 != productionRulesSHA256 || identity.Core.MIME != "application/wasm" || identity.Rules.MIME != "application/zip" {
		return nil, errors.New("redalert production identity differs from verified build")
	}
	payloads := map[string][]byte{}
	for name, pin := range map[string]productionFile{"core.wasm": identity.Core, "rules.zip": identity.Rules} {
		body, err := productionRead(files, name, 16777216)
		if err != nil {
			return nil, err
		}
		sum := sha256.Sum256(body)
		if len(body) != pin.Bytes || hex.EncodeToString(sum[:]) != pin.SHA256 {
			return nil, fmt.Errorf("redalert production identity mismatch: %s", name)
		}
		payloads[name] = body
	}
	rules, err := zip.NewReader(bytes.NewReader(payloads["rules.zip"]), int64(len(payloads["rules.zip"])))
	if err != nil {
		return nil, err
	}
	if len(rules.File) != 2 || rules.File[0].Name == rules.File[1].Name {
		return nil, errors.New("invalid redalert rules archive entries")
	}
	for _, file := range rules.File {
		if file.Name != "LOCAL.MIX" && file.Name != "EIGHT.MPR" || file.UncompressedSize64 > 33554432 {
			return nil, errors.New("invalid redalert rules archive bounds")
		}
	}
	factory, err := engine.NewWorldFactory(ctx, payloads["core.wasm"], rules)
	if err != nil {
		return nil, err
	}
	module, err := NewModule(factory)
	if err != nil {
		factory.Close(context.Background())
		return nil, err
	}
	return &ProductionBundle{Module: module, factory: factory}, nil
}

func (bundle *ProductionBundle) Close(ctx context.Context) error {
	if bundle == nil || bundle.factory == nil {
		return nil
	}
	return bundle.factory.Close(ctx)
}
