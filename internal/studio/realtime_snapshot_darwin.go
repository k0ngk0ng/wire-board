package studio

type platformSnapshot struct{}

func newPlatformSnapshot(uint64) *platformSnapshot { return nil }

func (*platformSnapshot) reallocate(uint64) []byte { return nil }

func (*platformSnapshot) capture() error { return nil }

func (*platformSnapshot) reset() error { return nil }

func (*platformSnapshot) grew() bool { return false }

func (*platformSnapshot) snapSize() uint64 { return 0 }

func (*platformSnapshot) memoryBytes() []byte { return nil }

func (*platformSnapshot) activeSpans() []activeSpan { return nil }

func (*platformSnapshot) close() {}
