package main

import (
	"context"
	"github.com/k0ngk0ng/wire-board/internal/server"
	"github.com/k0ngk0ng/wire-board/internal/studio"
	"log"
	"net/http"
	"os"
	"strings"
	"time"
)

func main() {
	if len(os.Args) == 2 && os.Args[1] == "--fluency-host" {
		if err := runStudioFluencyHost(context.Background(), os.Stdout); err != nil {
			log.Fatal(err)
		}
		return
	}
	addr := os.Getenv("STUDIO_BUILD_ADDR")
	if addr == "" {
		addr = "127.0.0.1:8809"
	}
	docker := studio.Docker{Image: os.Getenv("STUDIO_IMAGE"), Work: os.Getenv("STUDIO_WORK")}
	if !studio.PinnedImage(docker.Image) || docker.Work == "" {
		log.Fatal("工作室未配置隔离镜像或输出目录")
	}
	docker.Fluency = server.StudioFluencyVerifier(docker)
	if len(os.Args) == 2 && os.Args[1] == "--queue" {
		token := os.Getenv("STUDIO_ACTIONS_TOKEN")
		os.Unsetenv("STUDIO_ACTIONS_TOKEN")
		ctx, cancel := context.WithTimeout(context.Background(), 22*time.Minute)
		defer cancel()
		for i := 0; i < 4; i++ {
			if deadline, _ := ctx.Deadline(); time.Until(deadline) < 11*time.Minute {
				break
			}
			ran, err := server.RunStudioJob(ctx, strings.TrimSuffix(os.Getenv("PUBLIC_ORIGIN"), "/"), token, docker)
			if err != nil {
				os.Exit(1)
			}
			if !ran {
				return
			}
		}
		return
	}
	worker := studio.Worker(docker, os.Getenv("STUDIO_CATALOG"), os.Getenv("STUDIO_TOKEN"))
	s := http.Server{Addr: addr, Handler: worker, ReadTimeout: 60 * time.Second, ReadHeaderTimeout: 5 * time.Second, WriteTimeout: 300 * time.Second, MaxHeaderBytes: 16384}
	log.Fatal(s.ListenAndServe())
}
