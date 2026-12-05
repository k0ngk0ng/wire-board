package production

import (
	"context"
	"errors"
	"fmt"
	"io/fs"

	redalert "github.com/k0ngk0ng/wire-board/games/redalert/server"
)

func OpenAll(ctx context.Context, palFiles, redalertFiles fs.FS) (*Registry, error) {
	registry, err := Open(ctx, palFiles)
	if err != nil {
		return nil, err
	}
	return attachRedalert(ctx, registry, redalertFiles)
}

func attachRedalert(ctx context.Context, base *Registry, files fs.FS) (*Registry, error) {
	bundle, err := redalert.OpenProductionBundle(ctx, files)
	if err != nil {
		base.Close(context.Background())
		return nil, fmt.Errorf("initialize redalert: %w", err)
	}
	return &Registry{Modules: append(base.Modules, bundle.Module), close: func(ctx context.Context) error { return errors.Join(bundle.Close(ctx), base.Close(ctx)) }}, nil
}
