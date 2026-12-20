interface ReaderHudBackdropProps {
  edge: 'top' | 'bottom';
  visible: boolean;
  fadingOut: boolean;
}

const LAYER_CLASSES = {
  top: {
    base: 'reader-hud-blur-layer reader-hud-blur-top-base',
    core: 'reader-hud-blur-layer reader-hud-blur-top-core',
  },
  bottom: {
    base: 'reader-hud-blur-layer reader-hud-blur-bottom-base',
    core: 'reader-hud-blur-layer reader-hud-blur-bottom-core',
  },
} as const;

export function ReaderHudBackdrop({ edge, visible, fadingOut }: ReaderHudBackdropProps) {
  const classes = LAYER_CLASSES[edge];
  const stateClass = fadingOut
    ? 'opacity-0 transition-opacity duration-300 ease-out'
    : visible
      ? 'opacity-100 transition-opacity duration-200 ease-out'
      : 'opacity-0 transition-opacity duration-200 ease-out';

  return (
    <>
      <div aria-hidden="true" className={`${classes.base} ${stateClass}`} />
      <div aria-hidden="true" className={`${classes.core} ${stateClass}`} />
    </>
  );
}
