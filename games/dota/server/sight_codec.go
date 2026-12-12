package dota

import (
	"bytes"

	"github.com/dop251/goja"
)

func installSightCodec(vm *goja.Runtime) error {
	if err := vm.Set("dotaVisionRanges", func(call goja.FunctionCall) goja.Value {
		values := call.Argument(0).Export().([]byte)
		records := make([]any, 0, len(values)/64)
		for offset := 0; offset < len(values); {
			next := bytes.IndexByte(values[offset:], 1)
			if next < 0 {
				break
			}
			start := offset + next
			count := bytes.IndexByte(values[start:], 0)
			if count < 0 {
				count = len(values) - start
			}
			records = append(records, start, count)
			offset = start + count
		}
		return vm.NewArray(records...)
	}); err != nil {
		return err
	}
	return vm.Set("dotaVisionInstall", func(call goja.FunctionCall) goja.Value {
		values := call.Argument(0).Export().([]byte)
		encoded := call.Argument(1).ToObject(vm)
		clear(values)
		previous := 0
		for index := int64(0); index < encoded.Get("length").ToInteger(); index += 2 {
			start := sightOffset(vm, encoded.GetIdx(index), len(values))
			count := sightOffset(vm, encoded.GetIdx(index+1), len(values))
			if start < previous || count < 1 || count > len(values)-start {
				return vm.ToValue(false)
			}
			previous = start + count
			cells := values[start:previous]
			for i := range cells {
				cells[i] = 1
			}
		}
		return vm.ToValue(true)
	})
}

func sightOffset(vm *goja.Runtime, value goja.Value, limit int) int {
	if goja.IsNumber(value) {
		number := value.ToInteger()
		if number >= 0 && number <= int64(limit) && value.StrictEquals(vm.ToValue(number)) {
			return int(number)
		}
	}
	return -1
}
