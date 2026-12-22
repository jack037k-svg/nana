import { describe, expect, it } from 'vitest';
import {
  computePinchAnchor,
  resolveDragTransition,
  resolveSlideReleaseByVelocity,
} from './gestureMachine';

describe('gestureMachine', () => {
  it('delegates vertical drag to native scroll in fitMode width', () => {
    expect(resolveDragTransition('width', 1, 2, 24, null)).toBe('native');
    expect(resolveDragTransition('contain', 1, 2, 24, null)).toBe('pending');
  });

  it('delegates horizontal drag to native scroll in fitMode height until edge', () => {
    const middle = {
      scrollLeft: 100,
      scrollWidth: 1000,
      clientWidth: 400,
      scrollTop: 0,
      scrollHeight: 600,
      clientHeight: 600,
    };
    expect(resolveDragTransition('height', 1, -24, 2, middle)).toBe('native');
    expect(resolveDragTransition('height', 1, 24, 2, middle)).toBe('native');

    const atRightEdge = { ...middle, scrollLeft: 600 };
    expect(resolveDragTransition('height', 1, -24, 2, atRightEdge)).toBe('sliding');
    expect(resolveDragTransition('height', 1, 24, 2, atRightEdge)).toBe('native');

    const atLeftEdge = { ...middle, scrollLeft: 0 };
    expect(resolveDragTransition('height', 1, 24, 2, atLeftEdge)).toBe('sliding');
  });

  it('prefers panning when zoomed in', () => {
    expect(resolveDragTransition('contain', 2, 24, 0, null)).toBe('panning');
  });

  it('computes pinch anchors accurately for 3-to-2 transitions', () => {
    const anchor = computePinchAnchor({ x: 10, y: 20 }, { x: 40, y: 60 });
    expect(anchor.dist).toBe(50);
    expect(anchor.midX).toBe(25);
    expect(anchor.midY).toBe(40);
  });

  it('uses instantaneous velocity and guards zero viewport width', () => {
    const flick = resolveSlideReleaseByVelocity(-20, -0.6, 0, false, true, true);
    expect(flick).toEqual({ action: 'commit', targetX: -1, turnDir: 'next' });

    const snap = resolveSlideReleaseByVelocity(-20, -0.1, 400, false, true, true);
    expect(snap).toEqual({ action: 'snapback', targetX: 0 });
  });
});
