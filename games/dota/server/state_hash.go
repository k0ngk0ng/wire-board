package dota

import (
	"errors"
	"slices"
	"strconv"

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

func (hash fieldHash) quoted(text string) (fieldHash, bool) {
	next := hash.include(int64(len(text) + 2)).include('"')
	for i := 0; i < len(text); i++ {
		c := text[i]
		if c < 32 || c >= 128 || c == '"' || c == '\\' {
			return hash, false
		}
		next = next.include(int64(c))
	}
	return next.include('"'), true
}

type stateHasher struct {
	vm            *goja.Runtime
	stringify     goja.Callable
	complexFields goja.Callable
}

func hashCall(fn goja.Callable, args ...goja.Value) goja.Value {
	result, err := fn(goja.Undefined(), args...)
	if err != nil {
		var exception *goja.Exception
		if errors.As(err, &exception) {
			panic(exception.Value())
		}
		panic(err)
	}
	return result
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
		for _, key := range keys {
			for i := 0; i < len(key); i++ {
				if key[i] >= 128 {
					result := hashCall(encoder.complexFields, encoder.vm.ToValue(int32(hash.include(123))), obj)
					return fieldHash(result.ToInteger()).include(125)
				}
			}
		}
		slices.Sort(keys)
		hash = hash.include(123)
		for _, key := range keys {
			if next, ok := hash.quoted(key); ok {
				hash = next
			} else {
				hash = encoder.value(hash, encoder.vm.ToValue(key))
			}
			hash = encoder.value(hash, obj.Get(key))
		}
		return hash.include(125)
	}
	switch primitive := v.Export().(type) {
	case int64:
		if primitive >= -9007199254740991 && primitive <= 9007199254740991 {
			var buf [20]byte
			return hash.literal(string(strconv.AppendInt(buf[:0], primitive, 10)))
		}
	case bool:
		if primitive {
			return hash.literal("true")
		}
		return hash.literal("false")
	case string:
		if _, ok := v.(goja.String); ok {
			if next, plain := hash.quoted(primitive); plain {
				return next
			}
		}
	}
	text := hashCall(encoder.stringify, v)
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
	encoded, err := vm.RunString(`(hash,object)=>{
 for(const key of Object.keys(object).sort()){
  hash=dotaHashState(hash,key);
  hash=dotaHashState(hash,object[key]);
 }
 return hash;
 }`)
	if err != nil {
		return err
	}
	complexFields, ok := goja.AssertFunction(encoded)
	if !ok {
		return errors.New("DotA object checksum unavailable")
	}
	encoder := stateHasher{vm: vm, stringify: stringify, complexFields: complexFields}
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
