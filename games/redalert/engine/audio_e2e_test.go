package engine_test

import (
	"context"
	"os"
	"testing"

	"github.com/k0ngk0ng/wire-board/games/redalert/engine"
)

func TestOriginalAudioEventsAreBoundedAndSeatFilteredE2E(t *testing.T) {
	ctx := context.Background()
	program, err := os.ReadFile(os.Getenv("REDALERT_WORLD_WASM"))
	if err != nil {
		t.Fatal(err)
	}
	world, err := engine.NewWorld(ctx, program, os.DirFS(os.Getenv("REDALERT_RULES_ASSETS")))
	if err != nil {
		t.Fatal(err)
	}
	defer world.Close(ctx)
	if err := world.Start(ctx, 8, 95); err != nil {
		t.Fatal(err)
	}
	bots := make([]engine.BotState, 8)
	count := 0
	for frame := 0; frame < 6000; frame++ {
		if frame%4 == 0 {
			for seat := 0; seat < 8; seat++ {
				view, err := world.ControlView(ctx, seat)
				if err != nil {
					t.Fatal(err)
				}
				if action, ok := engine.BotDecision(view, seat, &bots[seat]); ok {
					if err := world.Action(ctx, seat, action); err != nil {
						t.Fatal(err)
					}
				}
			}
		}
		if err := world.Advance(ctx); err != nil {
			t.Fatal(err)
		}
		if frame%150 == 0 {
			before, err := world.CRC(ctx)
			if err != nil {
				t.Fatal(err)
			}
			feed, err := world.Audio(ctx, 0, 0)
			if err != nil {
				t.Fatal(err)
			}
			if len(feed.Events) > 256 {
				t.Fatal("audio event ring grows without bound")
			}
			view, err := world.ControlView(ctx, 0)
			if err != nil {
				t.Fatal(err)
			}
			for _, event := range feed.Events {
				if event.Name == "" {
					t.Fatal("native sound has no identity")
				}
				if event.X < 0 || event.Y < 0 {
					if event.Player != 0 && event.Player != 1 {
						t.Fatal("another seat's private voice leaked")
					}
				} else {
					index := (event.Y/24-view.Map.Y)*view.Map.Width + event.X/24 - view.Map.X
					if index < 0 || index >= len(view.Fog) || view.Fog[index] != '2' {
						t.Fatal("unseen battlefield sound leaked")
					}
				}
			}
			count += len(feed.Events)
			empty, err := world.Audio(ctx, 0, feed.Cursor)
			if err != nil || len(empty.Events) != 0 {
				t.Fatal("audio cursor replays old events", err)
			}
			after, err := world.CRC(ctx)
			if err != nil || before != after {
				t.Fatal("audio projection changes rules", err)
			}
		}
	}
	if count == 0 {
		t.Fatal("original rules produced no sound or speech events")
	}
}
