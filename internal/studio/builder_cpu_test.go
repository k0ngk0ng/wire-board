package studio

import (
	"slices"
	"strings"
	"testing"
)

func TestSandboxCPUArgumentsKeepOneCombinedTwoCoreBudget(t *testing.T) {
	for _, command := range []string{"build", "check", "fluency-host"} {
		args := sandboxArguments("owned", "/workspace/input", "sha256:"+strings.Repeat("a", 64), command)
		for _, required := range []string{"--cpus=2", "--memory=2048m", "--memory-swap=2048m", "--pids-limit=192", "--network=none", "--read-only", "--user", "10001:10001", "--cap-drop=ALL", "--security-opt=no-new-privileges"} {
			if !slices.Contains(args, required) {
				t.Fatal(command, required, args)
			}
		}
		quota, affinity := 0, 0
		for index, arg := range args {
			if strings.HasPrefix(arg, "--cpus=") {
				quota++
				if arg != "--cpus=2" {
					t.Fatal(arg)
				}
			}
			if strings.HasPrefix(arg, "--cpuset-cpus=") {
				affinity++
				if arg != "--cpuset-cpus=0-1" || index >= len(args)-2 {
					t.Fatal(arg, index)
				}
			}
		}
		wantAffinity := 0
		if command == "fluency-host" {
			wantAffinity = 1
		}
		if quota != 1 || affinity != wantAffinity {
			t.Fatal(command, quota, affinity)
		}
		if args[len(args)-1] != "/kit/tool/"+command+".mjs" {
			t.Fatal("sandbox command changed", args)
		}
	}
}
