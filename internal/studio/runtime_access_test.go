package studio

import "testing"

func TestStudioRuntimeTargetAccess(t *testing.T) {
	for _, source := range []string{
		"package demo\nimport \"runtime\"\nfunc target() string { return runtime.GOOS }",
		"package demo\nimport target \"runtime\"\nfunc platform() string { return target.GOOS }",
	} {
		if _, err := ReadProject(fixture(t, map[string]string{"games/demo/server/module.go": source})); err != nil {
			t.Fatal("target constant rejected", err)
		}
	}
	for _, source := range []string{
		"package demo\nimport \"runtime\"\nfunc target() { runtime.GC() }",
		"package demo\nimport target \"runtime\"\nfunc platform() int { return target.NumGoroutine() }",
		"package demo\nimport . \"runtime\"\nfunc target() { GC() }",
		"package demo\nimport _ \"runtime\"",
		"package demo\nimport \"runtime/metrics\"\nfunc target() { metrics.All() }",
	} {
		if _, err := ReadProject(fixture(t, map[string]string{"games/demo/server/module.go": source})); err == nil {
			t.Fatal("runtime execution capability admitted", source)
		}
	}
}
