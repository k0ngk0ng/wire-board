package main

import (
	"github.com/k0ngk0ng/wire-board/internal/studio"
	"log"
	"net/http"
	"os"
	"time"
)

func main() {
	addr := os.Getenv("STUDIO_BUILD_ADDR")
	if addr == "" {
		addr = "127.0.0.1:8809"
	}
	docker := studio.Docker{Image: os.Getenv("STUDIO_IMAGE"), Work: os.Getenv("STUDIO_WORK")}
	if !studio.PinnedImage(docker.Image) || docker.Work == "" {
		log.Fatal("工作室未配置隔离镜像或输出目录")
	}
	worker := studio.Worker(docker, os.Getenv("STUDIO_CATALOG"), os.Getenv("STUDIO_TOKEN"))
	s := http.Server{Addr: addr, Handler: worker, ReadTimeout: 60 * time.Second, ReadHeaderTimeout: 5 * time.Second, WriteTimeout: 300 * time.Second, MaxHeaderBytes: 16384}
	log.Fatal(s.ListenAndServe())
}
