package studio

import (
	"bytes"
	"errors"
	"image/jpeg"
	"image/png"
	"net/http"
)

func CheckCover(p *Project) error {
	if p.Meta.Cover == "" {
		return errors.New("project.cover 请先选择已获授权的封面")
	}
	file := p.Files[p.Meta.Cover]
	art, ok := p.Meta.Artwork[p.Meta.Cover]
	if !ok || art.License != "MITNC-1.0" || art.Bytes != len(file) || art.Digest != Digest(file) {
		return errors.New("project.cover 封面登记、摘要或授权不匹配")
	}
	switch http.DetectContentType(file) {
	case "image/png":
		if _, err := png.DecodeConfig(bytes.NewReader(file)); err == nil {
			return nil
		}
	case "image/jpeg":
		if _, err := jpeg.DecodeConfig(bytes.NewReader(file)); err == nil {
			return nil
		}
	case "image/webp":
		if len(file) >= 30 && (string(file[12:16]) == "VP8 " || string(file[12:16]) == "VP8L" || string(file[12:16]) == "VP8X") {
			return nil
		}
	}
	return errors.New("project.cover 请使用可读取的 PNG、JPEG 或 WebP 封面")
}
