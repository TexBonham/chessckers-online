import * as THREE from 'three';
import { DISC_HEIGHT, type ModelKey } from './geometry';

type ChessKey = Exclude<ModelKey, 'checker'>;

/** Turned-body profiles, [radius, height] from the base up, in square units (a square is 1 across). */
const PROFILES: Record<ChessKey, [number, number][]> = {
  P: [[0, 0], [0.27, 0], [0.27, 0.05], [0.2, 0.1], [0.11, 0.3], [0.09, 0.4], [0.15, 0.44], [0.15, 0.47], [0.12, 0.5],
    [0.14, 0.56], [0.12, 0.64], [0.06, 0.68], [0, 0.69]],
  R: [[0, 0], [0.3, 0], [0.3, 0.06], [0.23, 0.12], [0.18, 0.5], [0.24, 0.55], [0.24, 0.74], [0.18, 0.74], [0.18, 0.69],
    [0, 0.69]],
  B: [[0, 0], [0.29, 0], [0.29, 0.06], [0.21, 0.12], [0.11, 0.42], [0.18, 0.47], [0.18, 0.5], [0.12, 0.53], [0.16, 0.64],
    [0.13, 0.75], [0.06, 0.82], [0.05, 0.86], [0, 0.88]],
  Q: [[0, 0], [0.31, 0], [0.31, 0.06], [0.23, 0.13], [0.12, 0.5], [0.2, 0.55], [0.2, 0.58], [0.13, 0.62], [0.17, 0.84],
    [0.21, 0.92], [0.12, 0.95], [0.06, 1.0], [0, 1.01]],
  K: [[0, 0], [0.31, 0], [0.31, 0.06], [0.23, 0.13], [0.13, 0.52], [0.21, 0.57], [0.21, 0.6], [0.14, 0.64], [0.18, 0.86],
    [0.2, 0.92], [0.1, 0.96], [0, 0.97]],
  N: [[0, 0], [0.29, 0], [0.29, 0.06], [0.21, 0.12], [0.16, 0.32], [0.2, 0.36], [0, 0.36]],
};

const SEGMENTS = 40;

function lathe(points: [number, number][], material: THREE.Material): THREE.Mesh {
  const geometry = new THREE.LatheGeometry(points.map(([r, y]) => new THREE.Vector2(r, y)), SEGMENTS);
  const mesh = new THREE.Mesh(geometry, material);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

function block(w: number, h: number, d: number, x: number, y: number, z: number, material: THREE.Material): THREE.Mesh {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), material);
  mesh.position.set(x, y, z);
  mesh.castShadow = true;
  return mesh;
}

/** A placeholder chess piece standing on y = 0, facing -z (toward the far side for the viewer's own pieces). */
export function buildChessPiece(kind: ChessKey, material: THREE.Material): THREE.Group {
  const group = new THREE.Group();
  group.add(lathe(PROFILES[kind], material));
  if (kind === 'N') {
    // The knight's head: a block leaning forward with a muzzle, on the short turned base.
    const neck = block(0.18, 0.34, 0.26, 0, 0.52, 0.02, material);
    neck.rotation.x = -0.25;
    group.add(neck);
    group.add(block(0.16, 0.13, 0.3, 0, 0.66, -0.12, material));
  }
  if (kind === 'K') {
    group.add(block(0.06, 0.2, 0.06, 0, 1.06, 0, material));
    group.add(block(0.18, 0.06, 0.06, 0, 1.08, 0, material));
  }
  return group;
}

/** One checker: a disc with a rim on its top face, and a gold band round a king. Base on y = 0. */
export function buildDisc(face: THREE.Material, rim: THREE.Material, king: boolean, gold: THREE.Material): THREE.Group {
  const group = new THREE.Group();
  const height = DISC_HEIGHT * 0.9;
  const disc = new THREE.Mesh(new THREE.CylinderGeometry(0.36, 0.36, height, SEGMENTS), face);
  disc.position.y = height / 2;
  disc.castShadow = true;
  disc.receiveShadow = true;
  group.add(disc);
  const tube = 0.018;
  const ring = new THREE.Mesh(new THREE.TorusGeometry(0.27, tube, 8, SEGMENTS), rim);
  ring.rotation.x = Math.PI / 2;
  // A raised ridge whose top sits exactly one disc height up, so stacked discs touch without overlapping.
  ring.position.y = DISC_HEIGHT - tube;
  group.add(ring);
  if (king) {
    const band = new THREE.Mesh(new THREE.TorusGeometry(0.36, 0.022, 8, SEGMENTS), gold);
    band.rotation.x = Math.PI / 2;
    band.position.y = height / 2;
    group.add(band);
  }
  return group;
}

/** Where pieces come from: placeholders now, a loaded model per kind later (Tex's CAD files). */
export class PieceModels {
  private readonly custom = new Map<ChessKey, THREE.Object3D>();

  /** Replace a placeholder with a model scaled to square units, base on y = 0. */
  set(key: ChessKey, model: THREE.Object3D): void {
    this.custom.set(key, model);
  }

  chess(key: ChessKey, material: THREE.Material): THREE.Object3D {
    const model = this.custom.get(key);
    if (model === undefined) {
      return buildChessPiece(key, material);
    }
    const copy = model.clone(true);
    copy.traverse((o) => {
      if (o instanceof THREE.Mesh) {
        o.material = material;
        o.castShadow = true;
      }
    });
    return copy;
  }
}
