package thumb

import (
	"bytes"
	"image"
	"time"
)

type workerBuf struct {
	src   []byte
	thumb *image.NRGBA
	out   bytes.Buffer
}

func (m *Manager) putWorkerBuf(wb *workerBuf) {
	if cap(wb.src) > maxPooledSrcBytes {
		wb.src = nil
	} else {
		wb.src = wb.src[:0]
	}
	if wb.thumb != nil && cap(wb.thumb.Pix) > maxPooledThumbPix {
		wb.thumb = nil
	}
	if wb.out.Cap() > maxPooledOutBytes {
		wb.out = bytes.Buffer{}
	} else {
		wb.out.Reset()
	}
	m.bufPool.Put(wb)
}

// ReleaseMemory immediately returns idle Go heap pages accumulated by thumbnail
// decoding back to the OS (e.g. after batch regeneration or manual cache clear).
func (m *Manager) ReleaseMemory() {
	m.memMu.Lock()
	if m.freeTimer != nil {
		m.freeTimer.Stop()
		m.freeTimer = nil
	}
	m.dirtyBytes = 0
	fn := m.freeOSMemFn
	m.memMu.Unlock()
	if fn != nil {
		fn()
	}
}

// Close stops any pending idle memory-release timer and drains background cache pruning.
func (m *Manager) Close() {
	m.memMu.Lock()
	m.closed = true
	if m.freeTimer != nil {
		m.freeTimer.Stop()
		m.freeTimer = nil
	}
	m.memMu.Unlock()
	if m.bgCancel != nil {
		m.bgCancel()
	}
	m.bgWG.Wait()
}

func (m *Manager) beginGen() {
	m.memMu.Lock()
	m.activeJobs++
	if m.freeTimer != nil {
		m.freeTimer.Stop()
		m.freeTimer = nil
	}
	m.memMu.Unlock()
}

func (m *Manager) endGen(decodedEst int64) {
	m.memMu.Lock()
	m.activeJobs--
	m.dirtyBytes += decodedEst
	if !m.closed && m.activeJobs == 0 && m.dirtyBytes >= idleFreeThreshold {
		delay := m.idleFreeDelay
		if delay <= 0 {
			delay = idleFreeDelay
		}
		if m.freeTimer != nil {
			m.freeTimer.Stop()
		}
		m.freeTimer = time.AfterFunc(delay, m.onIdleFreeTimer)
	}
	m.memMu.Unlock()
}

func (m *Manager) onIdleFreeTimer() {
	m.memMu.Lock()
	if m.closed || m.activeJobs > 0 || m.dirtyBytes == 0 {
		m.memMu.Unlock()
		return
	}
	m.dirtyBytes = 0
	m.freeTimer = nil
	fn := m.freeOSMemFn
	m.memMu.Unlock()
	if fn != nil {
		fn()
	}
}
