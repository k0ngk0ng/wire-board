package main

import (
	"os/exec"
	"syscall"
)

func hidden(c *exec.Cmd) {}

func detachStudio(c *exec.Cmd) { c.SysProcAttr = &syscall.SysProcAttr{Setsid: true} }
