module github.com/k0ngk0ng/wire-board/sdk/studio/native

go 1.26.0

require (
	github.com/evanw/esbuild v0.25.12
	github.com/k0ngk0ng/wire-board v0.0.0
	github.com/tetratelabs/wazero v1.11.0
	golang.org/x/sys v0.41.0
)

replace github.com/k0ngk0ng/wire-board => ../../..
