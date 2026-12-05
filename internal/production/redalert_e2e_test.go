package production

import (
	"context"
	"github.com/k0ngk0ng/wire-board/internal/gameapi"
	"os"
	"testing"
	"testing/fstest"
)

func TestRedalertProductionRegistryLifecycleE2E(t *testing.T) {
	ctx := context.Background()
	for _, valid := range []bool{false, true} {
		closed := 0
		base := &Registry{Modules: []gameapi.Module{{ID: "existing"}}, close: func(context.Context) error { closed++; return nil }}
		var files = os.DirFS(os.Getenv("REDALERT_PRODUCTION_DIR"))
		if !valid {
			registry, err := attachRedalert(ctx, base, fstest.MapFS{})
			if err == nil || registry != nil || closed != 1 {
				t.Fatal("missing original rules left partial production composition", err, closed)
			}
			continue
		}
		registry, err := attachRedalert(ctx, base, files)
		if err != nil {
			t.Fatal(err)
		}
		if len(registry.Modules) != 2 || registry.Modules[1].ID != "redalert" {
			t.Fatal("incomplete production registration")
		}
		if err := registry.Close(ctx); err != nil {
			t.Fatal(err)
		}
		if err := registry.Close(ctx); err != nil || closed != 1 {
			t.Fatal("production lifecycle repeated or omitted existing close", err, closed)
		}
	}
}
