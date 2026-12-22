package thumb

import (
	"image"
	"image/color"

	"golang.org/x/image/draw"
)

// downscaleImage scales src into dst with zero intermediate heap allocation.
// When downscaling by 2x or more it uses an integer area-average (box) filter
// to avoid moire on manga screentones without allocating draw.BiLinear's large
// [dstW*srcH][4]float64 intermediate buffer. For mild downscales (<2x) it uses
// draw.ApproxBiLinear, which also allocates zero intermediate buffers.
func downscaleImage(dst *image.NRGBA, src image.Image) {
	sb := src.Bounds()
	db := dst.Bounds()
	srcW, srcH := sb.Dx(), sb.Dy()
	dstW, dstH := db.Dx(), db.Dy()
	if srcW <= 0 || srcH <= 0 || dstW <= 0 || dstH <= 0 {
		return
	}

	if srcW < dstW*2 && srcH < dstH*2 {
		draw.ApproxBiLinear.Scale(dst, db, src, sb, draw.Over, nil)
		return
	}

	switch img := src.(type) {
	case *image.YCbCr:
		if img.SubsampleRatio == image.YCbCrSubsampleRatio420 && sb.In(img.Rect) && sb.Min.X >= 0 && sb.Min.Y >= 0 && img.Rect.Min.X >= 0 && img.Rect.Min.Y >= 0 {
			downscaleYCbCr420(dst, img, sb, dstW, dstH)
			return
		}
		downscaleYCbCrGeneric(dst, img, sb, dstW, dstH)
	case *image.NRGBA:
		downscaleNRGBA(dst, img, sb, dstW, dstH)
	case *image.RGBA:
		downscaleRGBA(dst, img, sb, dstW, dstH)
	case *image.Gray:
		downscaleGray(dst, img, sb, dstW, dstH)
	default:
		draw.ApproxBiLinear.Scale(dst, db, src, sb, draw.Over, nil)
	}
}

func downscaleYCbCr420(dst *image.NRGBA, img *image.YCbCr, sb image.Rectangle, dstW, dstH int) {
	srcW, srcH := sb.Dx(), sb.Dy()
	minX, minY := img.Rect.Min.X, img.Rect.Min.Y
	minXHalf, minYHalf := minX>>1, minY>>1
	yPix, cbPix, crPix := img.Y, img.Cb, img.Cr
	yStride, cStride := img.YStride, img.CStride
	dstPix, dstStride := dst.Pix, dst.Stride

	for dy := 0; dy < dstH; dy++ {
		y0 := sb.Min.Y + (dy*srcH)/dstH
		y1 := sb.Min.Y + ((dy+1)*srcH)/dstH
		if y1 <= y0 {
			y1 = y0 + 1
		}
		cy0 := y0 >> 1
		cy1 := (y1 + 1) >> 1
		if cy1 <= cy0 {
			cy1 = cy0 + 1
		}
		dstRow := dstPix[dy*dstStride : dy*dstStride+dstW*4]
		for dx := 0; dx < dstW; dx++ {
			x0 := sb.Min.X + (dx*srcW)/dstW
			x1 := sb.Min.X + ((dx+1)*srcW)/dstW
			if x1 <= x0 {
				x1 = x0 + 1
			}
			var sumY uint32
			for sy := y0; sy < y1; sy++ {
				rowOff := (sy - minY) * yStride
				row := yPix[rowOff+(x0-minX) : rowOff+(x1-minX)]
				for _, v := range row {
					sumY += uint32(v)
				}
			}
			cx0 := x0 >> 1
			cx1 := (x1 + 1) >> 1
			if cx1 <= cx0 {
				cx1 = cx0 + 1
			}
			var sumCb, sumCr uint32
			for cy := cy0; cy < cy1; cy++ {
				cOff := (cy - minYHalf) * cStride
				cbRow := cbPix[cOff+(cx0-minXHalf) : cOff+(cx1-minXHalf)]
				crRow := crPix[cOff+(cx0-minXHalf) : cOff+(cx1-minXHalf)]
				_ = crRow[len(cbRow)-1]
				for i, cb := range cbRow {
					sumCb += uint32(cb)
					sumCr += uint32(crRow[i])
				}
			}
			cntY := uint32((y1 - y0) * (x1 - x0))
			cntC := uint32((cy1 - cy0) * (cx1 - cx0))
			r, g, b := color.YCbCrToRGB(uint8(sumY/cntY), uint8(sumCb/cntC), uint8(sumCr/cntC))
			off := dx * 4
			dstRow[off+0] = r
			dstRow[off+1] = g
			dstRow[off+2] = b
			dstRow[off+3] = 255
		}
	}
}

func downscaleYCbCrGeneric(dst *image.NRGBA, img *image.YCbCr, sb image.Rectangle, dstW, dstH int) {
	srcW, srcH := sb.Dx(), sb.Dy()
	yPix, cbPix, crPix := img.Y, img.Cb, img.Cr
	dstPix, dstStride := dst.Pix, dst.Stride

	for dy := 0; dy < dstH; dy++ {
		y0 := sb.Min.Y + (dy*srcH)/dstH
		y1 := sb.Min.Y + ((dy+1)*srcH)/dstH
		if y1 <= y0 {
			y1 = y0 + 1
		}
		dstRow := dstPix[dy*dstStride : dy*dstStride+dstW*4]
		for dx := 0; dx < dstW; dx++ {
			x0 := sb.Min.X + (dx*srcW)/dstW
			x1 := sb.Min.X + ((dx+1)*srcW)/dstW
			if x1 <= x0 {
				x1 = x0 + 1
			}
			var sumY, sumCb, sumCr uint32
			cnt := uint32((y1 - y0) * (x1 - x0))
			for sy := y0; sy < y1; sy++ {
				for sx := x0; sx < x1; sx++ {
					yi := img.YOffset(sx, sy)
					ci := img.COffset(sx, sy)
					sumY += uint32(yPix[yi])
					sumCb += uint32(cbPix[ci])
					sumCr += uint32(crPix[ci])
				}
			}
			r, g, b := color.YCbCrToRGB(uint8(sumY/cnt), uint8(sumCb/cnt), uint8(sumCr/cnt))
			off := dx * 4
			dstRow[off+0] = r
			dstRow[off+1] = g
			dstRow[off+2] = b
			dstRow[off+3] = 255
		}
	}
}

func downscaleNRGBA(dst *image.NRGBA, img *image.NRGBA, sb image.Rectangle, dstW, dstH int) {
	srcW, srcH := sb.Dx(), sb.Dy()
	minX, minY := img.Rect.Min.X, img.Rect.Min.Y
	sPix, sStride := img.Pix, img.Stride
	dstPix, dstStride := dst.Pix, dst.Stride

	for dy := 0; dy < dstH; dy++ {
		y0 := sb.Min.Y + (dy*srcH)/dstH
		y1 := sb.Min.Y + ((dy+1)*srcH)/dstH
		if y1 <= y0 {
			y1 = y0 + 1
		}
		dstRow := dstPix[dy*dstStride : dy*dstStride+dstW*4]
		for dx := 0; dx < dstW; dx++ {
			x0 := sb.Min.X + (dx*srcW)/dstW
			x1 := sb.Min.X + ((dx+1)*srcW)/dstW
			if x1 <= x0 {
				x1 = x0 + 1
			}
			var sumR, sumG, sumB, sumA uint64
			cnt := uint64((y1 - y0) * (x1 - x0))
			for sy := y0; sy < y1; sy++ {
				sRow := (sy - minY) * sStride
				row := sPix[sRow+(x0-minX)*4 : sRow+(x1-minX)*4]
				for i := 0; i < len(row); i += 4 {
					a := uint64(row[i+3])
					sumR += uint64(row[i+0]) * a
					sumG += uint64(row[i+1]) * a
					sumB += uint64(row[i+2]) * a
					sumA += a
				}
			}
			off := dx * 4
			avgA := sumA / cnt
			if avgA == 0 || sumA == 0 {
				dstRow[off+0] = 0
				dstRow[off+1] = 0
				dstRow[off+2] = 0
				dstRow[off+3] = 0
			} else {
				dstRow[off+0] = uint8(min(255, sumR/sumA))
				dstRow[off+1] = uint8(min(255, sumG/sumA))
				dstRow[off+2] = uint8(min(255, sumB/sumA))
				dstRow[off+3] = uint8(min(255, avgA))
			}
		}
	}
}

func downscaleRGBA(dst *image.NRGBA, img *image.RGBA, sb image.Rectangle, dstW, dstH int) {
	srcW, srcH := sb.Dx(), sb.Dy()
	minX, minY := img.Rect.Min.X, img.Rect.Min.Y
	sPix, sStride := img.Pix, img.Stride
	dstPix, dstStride := dst.Pix, dst.Stride

	for dy := 0; dy < dstH; dy++ {
		y0 := sb.Min.Y + (dy*srcH)/dstH
		y1 := sb.Min.Y + ((dy+1)*srcH)/dstH
		if y1 <= y0 {
			y1 = y0 + 1
		}
		dstRow := dstPix[dy*dstStride : dy*dstStride+dstW*4]
		for dx := 0; dx < dstW; dx++ {
			x0 := sb.Min.X + (dx*srcW)/dstW
			x1 := sb.Min.X + ((dx+1)*srcW)/dstW
			if x1 <= x0 {
				x1 = x0 + 1
			}
			var sumR, sumG, sumB, sumA uint32
			cnt := uint32((y1 - y0) * (x1 - x0))
			for sy := y0; sy < y1; sy++ {
				sRow := (sy - minY) * sStride
				row := sPix[sRow+(x0-minX)*4 : sRow+(x1-minX)*4]
				for i := 0; i < len(row); i += 4 {
					sumR += uint32(row[i+0])
					sumG += uint32(row[i+1])
					sumB += uint32(row[i+2])
					sumA += uint32(row[i+3])
				}
			}
			off := dx * 4
			avgA := sumA / cnt
			switch {
			case avgA == 255:
				dstRow[off+0] = uint8(sumR / cnt)
				dstRow[off+1] = uint8(sumG / cnt)
				dstRow[off+2] = uint8(sumB / cnt)
				dstRow[off+3] = 255
			case avgA == 0:
				dstRow[off+0] = 0
				dstRow[off+1] = 0
				dstRow[off+2] = 0
				dstRow[off+3] = 0
			default:
				// Un-premultiply averaged premultiplied RGB into NRGBA using 64-bit math.
				r := (uint64(sumR) * 255) / uint64(sumA)
				g := (uint64(sumG) * 255) / uint64(sumA)
				b := (uint64(sumB) * 255) / uint64(sumA)
				if r > 255 {
					r = 255
				}
				if g > 255 {
					g = 255
				}
				if b > 255 {
					b = 255
				}
				dstRow[off+0] = uint8(r)
				dstRow[off+1] = uint8(g)
				dstRow[off+2] = uint8(b)
				dstRow[off+3] = uint8(avgA)
			}
		}
	}
}

func downscaleGray(dst *image.NRGBA, img *image.Gray, sb image.Rectangle, dstW, dstH int) {
	srcW, srcH := sb.Dx(), sb.Dy()
	minX, minY := img.Rect.Min.X, img.Rect.Min.Y
	sPix, sStride := img.Pix, img.Stride
	dstPix, dstStride := dst.Pix, dst.Stride

	for dy := 0; dy < dstH; dy++ {
		y0 := sb.Min.Y + (dy*srcH)/dstH
		y1 := sb.Min.Y + ((dy+1)*srcH)/dstH
		if y1 <= y0 {
			y1 = y0 + 1
		}
		dstRow := dstPix[dy*dstStride : dy*dstStride+dstW*4]
		for dx := 0; dx < dstW; dx++ {
			x0 := sb.Min.X + (dx*srcW)/dstW
			x1 := sb.Min.X + ((dx+1)*srcW)/dstW
			if x1 <= x0 {
				x1 = x0 + 1
			}
			var sum uint32
			cnt := uint32((y1 - y0) * (x1 - x0))
			for sy := y0; sy < y1; sy++ {
				sRow := (sy - minY) * sStride
				row := sPix[sRow+(x0-minX) : sRow+(x1-minX)]
				for _, v := range row {
					sum += uint32(v)
				}
			}
			v := uint8(sum / cnt)
			off := dx * 4
			dstRow[off+0] = v
			dstRow[off+1] = v
			dstRow[off+2] = v
			dstRow[off+3] = 255
		}
	}
}
