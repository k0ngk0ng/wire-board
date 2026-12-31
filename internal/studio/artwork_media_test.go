package studio

import (
	"encoding/binary"
	"encoding/json"
	"testing"
)

func TestProvidedLosslessAudio(t *testing.T) {
	base, err := ReadProject(fixture(t, nil))
	if err != nil {
		t.Fatal(err)
	}
	wav := make([]byte, 48)
	copy(wav, "RIFF")
	binary.LittleEndian.PutUint32(wav[4:], 40)
	copy(wav[8:], "WAVEfmt ")
	binary.LittleEndian.PutUint32(wav[16:], 16)
	binary.LittleEndian.PutUint16(wav[20:], 1)
	binary.LittleEndian.PutUint16(wav[22:], 1)
	binary.LittleEndian.PutUint32(wav[24:], 44100)
	binary.LittleEndian.PutUint32(wav[28:], 88200)
	binary.LittleEndian.PutUint16(wav[32:], 2)
	binary.LittleEndian.PutUint16(wav[34:], 16)
	copy(wav[36:], "data")
	binary.LittleEndian.PutUint32(wav[40:], 4)
	flac := make([]byte, 44)
	copy(flac, "fLaC")
	flac[4], flac[7] = 128, 34
	binary.BigEndian.PutUint16(flac[8:], 4096)
	binary.BigEndian.PutUint16(flac[10:], 4096)
	binary.BigEndian.PutUint64(flac[18:], uint64(44100)<<44|uint64(15)<<36|44100)
	flac[42], flac[43] = 255, 248
	for _, tc := range []struct {
		name string
		data []byte
		mime string
	}{
		{"music.wav", wav, "audio/wav"}, {"music.flac", flac, "audio/flac"},
		{"broken.flac", wav, ""}, {"broken.wav", flac, ""}, {"empty.flac", flac[:9], ""},
	} {
		t.Run(tc.name, func(t *testing.T) {
			path := "games/demo/assets/public/demo/studio/" + tc.name
			cfg := base.Meta
			meta, _ := json.Marshal(cfg)
			p, err := ReadWorkspace(fixture(t, map[string]string{"studio.json": string(meta), path: string(tc.data)}))
			if tc.mime == "" {
				if err == nil {
					p.Meta.Artwork = map[string]Artwork{path: {License: ProvidedArtworkLicense, Source: "user-provided:sample", Notice: "原始声音权利保留", Bytes: len(tc.data), Digest: Digest(tc.data)}}
					if CheckProject(base, p) == nil {
						t.Fatal("malformed lossless media accepted")
					}
				}
				return
			}
			if err != nil {
				t.Fatal(err)
			}
			p.Meta.Artwork = map[string]Artwork{path: {License: ProvidedArtworkLicense, Source: "user-provided:sample", Notice: "原始声音权利保留", Bytes: len(tc.data), Digest: Digest(tc.data)}}
			if err := CheckProject(base, p); err != nil {
				t.Fatal(err)
			}
			payload, err := Payload(p, Output{Digest: p.Digest, Board: []byte("ok")})
			if err != nil {
				t.Fatal(err)
			}
			var body struct{ Assets map[string]string }
			if json.Unmarshal(payload, &body) != nil || body.Assets["/demo/studio/"+tc.name][:len("data:"+tc.mime)] != "data:"+tc.mime {
				t.Fatal("wrong local media MIME")
			}
		})
	}
}
