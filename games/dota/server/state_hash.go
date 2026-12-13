package dota

import (
	"errors"
	"slices"

	"github.com/dop251/goja"
)

type fieldHash uint32

func (hash fieldHash) include(value int64) fieldHash {
	return (hash ^ fieldHash(value)) * 16777619
}

func (hash fieldHash) literal(text string) fieldHash {
	hash = hash.include(int64(len(text)))
	for i := 0; i < len(text); i++ {
		hash = hash.include(int64(text[i]))
	}
	return hash
}

func (hash fieldHash) text(text goja.String) fieldHash {
	size := text.Length()
	hash = hash.include(int64(size))
	for i := 0; i < size; i++ {
		c := text.CharAt(i)
		hash = hash.include(int64(c))
		if c >= 0xd800 && c <= 0xdbff && i+1 < size {
			next := text.CharAt(i + 1)
			if next >= 0xdc00 && next <= 0xdfff {
				i++
			}
		}
	}
	return hash
}

type stateHasher struct {
	vm        *goja.Runtime
	stringify goja.Callable
}

func (encoder stateHasher) value(hash fieldHash, v goja.Value) fieldHash {
	if v == nil || goja.IsUndefined(v) {
		return hash.literal("undefined")
	}
	if goja.IsNull(v) {
		return hash.literal("null")
	}
	if obj, ok := v.(*goja.Object); ok {
		if obj.ClassName() == "Array" {
			n := obj.Get("length").ToInteger()
			hash = hash.include(91).include(n)
			for i := int64(0); i < n; i++ {
				hash = encoder.value(hash, obj.GetIdx(i))
			}
			return hash.include(93)
		}
		keys := obj.Keys()
		slices.SortFunc(keys, func(a, b string) int {
			return encoder.vm.ToValue(a).(goja.String).CompareTo(encoder.vm.ToValue(b).(goja.String))
		})
		hash = hash.include(123)
		for _, key := range keys {
			hash = encoder.value(hash, encoder.vm.ToValue(key))
			hash = encoder.value(hash, obj.Get(key))
		}
		return hash.include(125)
	}
	text, err := encoder.stringify(goja.Undefined(), v)
	if err != nil {
		var exception *goja.Exception
		if errors.As(err, &exception) {
			panic(exception.Value())
		}
		panic(err)
	}
	if goja.IsUndefined(text) {
		return hash.literal("undefined")
	}
	return hash.text(text.(goja.String))
}

func installStateHash(vm *goja.Runtime) error {
	stringify, ok := goja.AssertFunction(vm.Get("JSON").ToObject(vm).Get("stringify"))
	if !ok {
		return errors.New("DotA checksum serialization unavailable")
	}
	encoder := stateHasher{vm: vm, stringify: stringify}
	return vm.Set("dotaHashState", func(call goja.FunctionCall) goja.Value {
		hash := fieldHash(call.Argument(0).ToInteger())
		if call.Argument(2).ToBoolean() {
			values := call.Argument(1).ToObject(vm)
			n := values.Get("length").ToInteger()
			for i := int64(0); i < n; i++ {
				v := values.GetIdx(i)
				if v == nil {
					hash = hash.include(0)
					continue
				}
				value := v.ToInteger()
				if value < -9007199254740991 || value > 9007199254740991 {
					return goja.Undefined()
				}
				hash = hash.include(value)
			}
		} else {
			hash = encoder.value(hash, call.Argument(1))
		}
		return vm.ToValue(int32(hash))
	})
}
