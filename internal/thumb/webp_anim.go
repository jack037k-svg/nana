package thumb

import (
	"encoding/binary"
	"image"
	"image/color"

	"golang.org/x/image/draw"
)

const webpAnimMaxCanvasPixels = 64_000_000

type webpFirstFrame struct {
	staticWebP []byte
	canvasW    int
	canvasH    int
	frameX     int
	frameY     int
	frameW     int
	frameH     int
	hasBG      bool
	bg         color.NRGBA
	doNotBlend bool
}

func isAnimatedWebPHeader(raw []byte) bool {
	return len(raw) >= 21 && isWebPHeader(raw) && string(raw[12:16]) == "VP8X" && (raw[20]&0x02) != 0
}

func readU24LE(b []byte) int {
	return int(b[0]) | int(b[1])<<8 | int(b[2])<<16
}

func writeU24LE(dst []byte, v int) {
	dst[0] = byte(v)
	dst[1] = byte(v >> 8)
	dst[2] = byte(v >> 16)
}

func nextRIFFChunk(buf []byte) (fourCC string, payload []byte, rawChunk []byte, rest []byte, ok bool) {
	if len(buf) < 8 {
		return "", nil, nil, nil, false
	}
	size := uint64(binary.LittleEndian.Uint32(buf[4:8]))
	end := 8 + size
	if end > uint64(len(buf)) {
		return "", nil, nil, nil, false
	}
	next := end + (size & 1)
	if next > uint64(len(buf)) {
		next = end
	}
	return string(buf[0:4]), buf[8:end], buf[:end], buf[next:], true
}

func extractWebPFirstFrame(raw []byte) (webpFirstFrame, bool) {
	if !isWebPHeader(raw) || len(raw) <= 12 {
		return webpFirstFrame{}, false
	}

	var (
		canvasW, canvasH int
		hasBG            bool
		bg               color.NRGBA
		topAlph          []byte
		topImg           []byte
	)

	cur := raw[12:]
	for len(cur) > 0 {
		fourCC, payload, rawChunk, rest, ok := nextRIFFChunk(cur)
		if !ok {
			break
		}
		cur = rest

		switch fourCC {
		case "VP8X":
			if len(payload) >= 10 {
				canvasW = readU24LE(payload[4:7]) + 1
				canvasH = readU24LE(payload[7:10]) + 1
			}
		case "ANIM":
			if len(payload) >= 6 {
				// ANIM background color is stored in BGRA byte order.
				bg = color.NRGBA{
					R: payload[2],
					G: payload[1],
					B: payload[0],
					A: payload[3],
				}
				hasBG = true
			}
		case "ANMF":
			if len(payload) <= 16 {
				continue
			}
			frameX := readU24LE(payload[0:3]) * 2
			frameY := readU24LE(payload[3:6]) * 2
			frameW := readU24LE(payload[6:9]) + 1
			frameH := readU24LE(payload[9:12]) + 1
			doNotBlend := (payload[15] & 0x02) != 0

			var alphChunk, imgChunk []byte
			sub := payload[16:]
			for len(sub) > 0 {
				subCC, _, subRaw, subRest, subOK := nextRIFFChunk(sub)
				if !subOK {
					break
				}
				sub = subRest
				switch subCC {
				case "ALPH":
					if alphChunk == nil {
						alphChunk = subRaw
					}
				case "VP8 ", "VP8L":
					if imgChunk == nil {
						imgChunk = subRaw
					}
				}
				if imgChunk != nil {
					break
				}
			}

			if staticWebP := buildStaticWebP(alphChunk, imgChunk, frameW, frameH); staticWebP != nil {
				return webpFirstFrame{
					staticWebP: staticWebP,
					canvasW:    canvasW,
					canvasH:    canvasH,
					frameX:     frameX,
					frameY:     frameY,
					frameW:     frameW,
					frameH:     frameH,
					hasBG:      hasBG,
					bg:         bg,
					doNotBlend: doNotBlend,
				}, true
			}
		case "ALPH":
			if topAlph == nil {
				topAlph = rawChunk
			}
		case "VP8 ", "VP8L":
			if topImg == nil {
				topImg = rawChunk
			}
		}
	}

	if topImg != nil {
		if staticWebP := buildStaticWebP(topAlph, topImg, canvasW, canvasH); staticWebP != nil {
			return webpFirstFrame{
				staticWebP: staticWebP,
				canvasW:    canvasW,
				canvasH:    canvasH,
				frameW:     canvasW,
				frameH:     canvasH,
				hasBG:      hasBG,
				bg:         bg,
			}, true
		}
	}

	return webpFirstFrame{}, false
}

func buildStaticWebP(alphChunk, imgChunk []byte, frameW, frameH int) []byte {
	if len(imgChunk) < 8 {
		return nil
	}
	imgPad := len(imgChunk) & 1

	if len(alphChunk) == 0 {
		riffSize := uint64(4) + uint64(len(imgChunk)) + uint64(imgPad)
		if riffSize > 0xffffffff {
			return nil
		}
		out := make([]byte, 12+len(imgChunk)+imgPad)
		copy(out[0:4], "RIFF")
		binary.LittleEndian.PutUint32(out[4:8], uint32(riffSize))
		copy(out[8:12], "WEBP")
		copy(out[12:], imgChunk)
		return out
	}

	if frameW < 1 || frameH < 1 || frameW > (1<<24) || frameH > (1<<24) {
		return nil
	}
	alphPad := len(alphChunk) & 1
	const vp8xChunkLen = 18
	riffSize := uint64(4) + vp8xChunkLen + uint64(len(alphChunk)) + uint64(alphPad) + uint64(len(imgChunk)) + uint64(imgPad)
	if riffSize > 0xffffffff {
		return nil
	}

	out := make([]byte, 12+vp8xChunkLen+len(alphChunk)+alphPad+len(imgChunk)+imgPad)
	copy(out[0:4], "RIFF")
	binary.LittleEndian.PutUint32(out[4:8], uint32(riffSize))
	copy(out[8:12], "WEBP")

	// VP8X chunk (18 bytes) with ALPHA_FLAG (0x10).
	copy(out[12:16], "VP8X")
	binary.LittleEndian.PutUint32(out[16:20], 10)
	out[20] = 0x10
	writeU24LE(out[24:27], frameW-1)
	writeU24LE(out[27:30], frameH-1)

	pos := 30
	copy(out[pos:], alphChunk)
	pos += len(alphChunk) + alphPad
	copy(out[pos:], imgChunk)
	return out
}

func compositeFrameOnCanvas(frame image.Image, canvasW, canvasH, frameX, frameY int, bg color.NRGBA, hasBG bool, doNotBlend bool) *image.NRGBA {
	canvas := image.NewNRGBA(image.Rect(0, 0, canvasW, canvasH))
	if hasBG && bg.A > 0 {
		draw.Draw(canvas, canvas.Bounds(), image.NewUniform(bg), image.Point{}, draw.Src)
	}
	fb := frame.Bounds()
	dstRect := image.Rect(frameX, frameY, frameX+fb.Dx(), frameY+fb.Dy())
	op := draw.Over
	if doNotBlend {
		op = draw.Src
	}
	draw.Draw(canvas, dstRect, frame, fb.Min, op)
	return canvas
}
