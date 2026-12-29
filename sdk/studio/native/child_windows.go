package main

import (
	"os/exec"
	"syscall"
)

func hidden(c *exec.Cmd) {
	c.SysProcAttr = &syscall.SysProcAttr{HideWindow: true}
}

func detachStudio(c *exec.Cmd) {}
