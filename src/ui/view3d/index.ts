// The 3D view's front door: nothing here imports three.js, so the flat board's bundle does not grow.

export function canUseWebGL(): boolean {
  try {
    const canvas = document.createElement('canvas');
    return canvas.getContext('webgl2') !== null || canvas.getContext('webgl') !== null;
  } catch {
    return false;
  }
}

/** Loads the 3D scene (three.js and all) the first time 3D is switched on. */
export function loadBoard3d(): Promise<typeof import('./scene')> {
  return import('./scene');
}
