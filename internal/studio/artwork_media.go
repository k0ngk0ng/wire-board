package studio

import (
	"bytes"
	"encoding/binary"
	"net/http"
	"path/filepath"
	"strings"
)

func artworkMIME(name string, data []byte) string {
	switch strings.ToLower(filepath.Ext(name)) {
	case ".png", ".webp", ".jpg", ".jpeg":
		want := map[string]string{".png": "image/png", ".webp": "image/webp", ".jpg": "image/jpeg", ".jpeg": "image/jpeg"}[strings.ToLower(filepath.Ext(name))]
		if http.DetectContentType(data) == want {
			return want
		}
	case ".wav":
		if validWAV(data) {
			return "audio/wav"
		}
	case ".flac":
		if validFLAC(data) {
			return "audio/flac"
		}
	}
	return ""
}

func validWAV(data []byte) bool {
	if len(data) < 44 || !bytes.Equal(data[:4], []byte("RIFF")) || !bytes.Equal(data[8:12], []byte("WAVE")) || uint64(binary.LittleEndian.Uint32(data[4:8]))+8 != uint64(len(data)) {
		return false
	}
	var rate uint32
	var channels, bits, align uint16
	var samples int
	format := false
	for at := 12; at < len(data); {
		if len(data)-at < 8 {
			return false
		}
		size := uint64(binary.LittleEndian.Uint32(data[at+4 : at+8]))
		if size > uint64(len(data)-at-8) {
			return false
		}
		part := data[at+8 : at+8+int(size)]
		switch string(data[at : at+4]) {
		case "fmt ":
			if format || len(part) < 16 || binary.LittleEndian.Uint16(part[:2]) != 1 {
				return false
			}
			format = true
			channels = binary.LittleEndian.Uint16(part[2:4])
			rate = binary.LittleEndian.Uint32(part[4:8])
			align = binary.LittleEndian.Uint16(part[12:14])
			bits = binary.LittleEndian.Uint16(part[14:16])
			if channels < 1 || channels > 8 || rate < 8000 || rate > 192000 || (bits != 8 && bits != 16 && bits != 24 && bits != 32) || align != channels*(bits/8) || binary.LittleEndian.Uint32(part[8:12]) != rate*uint32(align) {
				return false
			}
		case "data":
			if samples != 0 || len(part) == 0 {
				return false
			}
			samples = len(part)
		}
		at += 8 + int(size) + int(size&1)
		if at > len(data) {
			return false
		}
	}
	return format && align > 0 && samples > 0 && samples%int(align) == 0
}

func validFLAC(data []byte) bool {
	if len(data) < 44 || !bytes.Equal(data[:4], []byte("fLaC")) || data[4]&127 != 0 || data[5] != 0 || data[6] != 0 || data[7] != 34 {
		return false
	}
	info := data[8:42]
	blockMin, blockMax := binary.BigEndian.Uint16(info[:2]), binary.BigEndian.Uint16(info[2:4])
	format := binary.BigEndian.Uint64(info[10:18])
	rate := format >> 44
	bits := ((format >> 36) & 31) + 1
	samples := format & ((1 << 36) - 1)
	if blockMin < 16 || blockMax < blockMin || rate < 8000 || rate > 192000 || bits < 8 || bits > 32 || samples == 0 {
		return false
	}
	for at, blocks := 4, 0; at < len(data) && blocks < 128; blocks++ {
		if len(data)-at < 4 || data[at]&127 == 127 {
			return false
		}
		size := int(data[at+1])<<16 | int(data[at+2])<<8 | int(data[at+3])
		if size > len(data)-at-4 {
			return false
		}
		last := data[at]&128 != 0
		at += 4 + size
		if last {
			return len(data)-at >= 2 && data[at] == 255 && data[at+1]&254 == 248
		}
	}
	return false
}
