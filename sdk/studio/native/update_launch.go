package main

import (
	"crypto/rand"
	"encoding/hex"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"time"

	"github.com/k0ngk0ng/wire-board/internal/studio"
)

func (f releaseFeed) launch(path string, m releaseInfo) error {
	if runtime.GOOS == "darwin" {
		bundle := filepath.Dir(filepath.Dir(filepath.Dir(path)))
		if exec.Command("/usr/bin/codesign", "--verify", "--deep", "--strict", bundle).Run() != nil {
			return badUpdate
		}
	}
	nonce := make([]byte, 32)
	if _, err := rand.Read(nonce); err != nil {
		return badUpdate
	}
	id := hex.EncodeToString(nonce)
	marker := filepath.Join(f.cache, id+".started")
	defer os.Remove(marker)
	child := exec.Command(path)
	detachStudio(child)
	child.Dir = filepath.Dir(path)
	child.Env = append(os.Environ(), "JOYVERSE_STUDIO_HANDOFF="+id+"@"+m.Version)
	if err := child.Start(); err != nil {
		return badUpdate
	}
	deadline := time.NewTimer(25 * time.Second)
	defer deadline.Stop()
	exited := make(chan struct{})
	go func() { child.Wait(); close(exited) }()
	tick := time.NewTicker(100 * time.Millisecond)
	defer tick.Stop()
	for {
		select {
		case <-exited:
			return badUpdate
		case <-deadline.C:
			child.Process.Kill()
			return badUpdate
		case <-tick.C:
			if receipt, err := regular(marker, 100); err == nil && string(receipt) == m.Version {
				return nil
			}
		}
	}
}
func (f releaseFeed) start() (response, error) {
	handoff := os.Getenv("JOYVERSE_STUDIO_HANDOFF")
	if handoff != "" {
		id, version, ok := strings.Cut(handoff, "@")
		if !ok || !studio.ValidDigest(id) || version != f.version {
			return nil, badUpdate
		}
		if updateTrial == "yes" && os.Getenv("STUDIO_UPDATE_TRIAL") == "failboot" {
			return nil, badUpdate
		}
		if err := f.write(id+".started", []byte(version)); err != nil {
			return nil, err
		}
		return response{"launched": false}, nil
	}
	return response{"launched": f.activate(f.launch)}, nil
}
