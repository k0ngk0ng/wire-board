package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"

	"github.com/k0ngk0ng/wire-board/internal/server"
)

func runStudioFluencyHost(ctx context.Context, output io.Writer) error {
	input := os.Getenv("STUDIO_FLUENCY_INPUT")
	if input == "" {
		input = "/input"
	}
	web := os.Getenv("STUDIO_FLUENCY_WEB")
	if web == "" {
		web = "/kit/fluency-web"
	}
	runner := os.Getenv("STUDIO_FLUENCY_RUNNER")
	if runner == "" {
		runner = "/kit/tool/fluency.mjs"
	}
	work := os.Getenv("STUDIO_FLUENCY_WORK")
	if work == "" {
		return fmt.Errorf("fluency.host 缺少显式隔离运行目录")
	}
	report, err := server.RunStudioFluencyHost(ctx, server.StudioFluencyHostConfig{Input: input, Work: work, Files: os.DirFS(web), Runner: runner})
	if report != nil {
		return errors.Join(err, json.NewEncoder(output).Encode(report))
	}
	return err
}
