import * as THREE from 'three';
import { isBlackSquare, isTransient, sq } from '../../engine/board';
import type { Cell, GameState, Side, Sq } from '../../engine/types';
import type { BoardOptions } from '../board-view';
import { offBoardArrow } from '../arrow';
import type { OffBoardTarget, Pos } from '../input';
import { pointAlong } from '../slide';
import { boardLabels, cellAt, cellCenter, modelKey, stackLevels, upsideDown } from './geometry';
import { PieceModels, buildDisc } from './models';

export interface Board3d {
  render(s: GameState, o: BoardOptions): void;
  onPick(cb: (p: Pos) => void): void;
  dispose(): void;
}

/** Tilted about 50 degrees, from the viewer's side (+z); the orientation flips the board, not the camera. */
export const CAMERA = { fov: 40, position: [0, 15.6, 13.2] as const, target: [0, -0.6, 0.6] as const };
const MARK_Y = 0.012;
const HOP = 0.35;

const COLOURS = {
  red: 0xb3261e,
  black: 0x2b2b2b,
  ringLight: 0xebebeb,
  ringDark: 0x474747,
  frame: 0x1a1a1a,
  gold: 0xf5c542,
  sky: 0x5ec8f2,
  threat: 0xff7eb6,
};

function standard(color: number, roughness: number, metalness = 0): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({ color, roughness, metalness });
}

function flat(color: number, opacity = 1): THREE.MeshBasicMaterial {
  return new THREE.MeshBasicMaterial({ color, transparent: opacity < 1, opacity, depthWrite: opacity >= 1 });
}

/** Releases what a subtree allocated: geometry always; materials and their textures unless shared. */
function release(root: THREE.Object3D, shared: Set<THREE.Material>): void {
  root.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) {
      return;
    }
    o.geometry.dispose();
    const list: THREE.Material[] = [];
    if (Array.isArray(o.material)) {
      list.push(...o.material);
    } else {
      list.push(o.material);
    }
    for (const m of list) {
      if (shared.has(m)) {
        continue;
      }
      const textured = m as THREE.MeshBasicMaterial;
      if (textured.map) {
        textured.map.dispose();
      }
      m.dispose();
    }
  });
}

function labelTexture(text: string): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 64;
  const g = canvas.getContext('2d') as CanvasRenderingContext2D;
  g.font = '700 44px Poppins, system-ui, sans-serif';
  g.fillStyle = '#ffffff';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText(text, 32, 34);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

/** A square outline lying on the board: four thin bars. */
function outline(x: number, z: number, color: number, width: number): THREE.Group {
  const group = new THREE.Group();
  const material = flat(color);
  const half = 0.5 - width / 2;
  const bars: [number, number, number, number][] = [[0, -half, 1, width], [0, half, 1, width], [-half, 0, width, 1], [half, 0, width, 1]];
  for (const [dx, dz, w, d] of bars) {
    const bar = new THREE.Mesh(new THREE.PlaneGeometry(w, d), material);
    bar.rotation.x = -Math.PI / 2;
    bar.position.set(x + dx, MARK_Y * 2, z + dz);
    group.add(bar);
  }
  return group;
}

export function createBoard3d(host: HTMLElement, models: PieceModels = new PieceModels()): Board3d {
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.domElement.classList.add('board3d-canvas');
  host.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(CAMERA.fov, 1, 0.1, 100);
  camera.position.set(...CAMERA.position);
  camera.lookAt(...CAMERA.target);

  scene.add(new THREE.HemisphereLight(0xffffff, 0x3a3a3a, 1.4));
  const sun = new THREE.DirectionalLight(0xffffff, 2.2);
  sun.position.set(-5, 12, 7);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.camera.left = -8;
  sun.shadow.camera.right = 8;
  sun.shadow.camera.top = 8;
  sun.shadow.camera.bottom = -8;
  sun.shadow.radius = 4;
  sun.shadow.bias = -0.0005;
  sun.shadow.normalBias = 0.02;
  scene.add(sun);

  const materials = {
    chessWhite: standard(0xf3f1ea, 0.45),
    chessBlack: standard(0x1d1d1d, 0.35),
    discRed: standard(0xe53935, 0.5),
    discBlack: standard(0x151515, 0.45),
    rimRed: standard(0x9f1b18, 0.5),
    rimBlack: standard(0x5a5a5a, 0.45),
    gold: standard(COLOURS.gold, 0.3, 0.6),
    frame: standard(COLOURS.frame, 0.6),
    shadowCatcher: new THREE.ShadowMaterial({ opacity: 0.28 }),
  };
  const squareMaterials = {
    red: standard(COLOURS.red, 0.7),
    black: standard(COLOURS.black, 0.7),
    ringLight: standard(COLOURS.ringLight, 0.8),
    ringDark: standard(COLOURS.ringDark, 0.8),
  };

  const shared = new Set<THREE.Material>([...Object.values(materials), ...Object.values(squareMaterials)]);
  const releaseGeometry = (root: THREE.Object3D) => release(root, shared);

  const boardGroup = new THREE.Group();
  const pieceGroup = new THREE.Group();
  const markGroup = new THREE.Group();
  scene.add(boardGroup, markGroup, pieceGroup);
  /** Heads of the off-board arrows: clickable, each standing for the square its move returns to. */
  const arrowHeads: THREE.Object3D[] = [];

  // An invisible table under everything takes the pieces' and frame's shadows off the board's edge.
  const table = new THREE.Mesh(new THREE.PlaneGeometry(40, 40), materials.shadowCatcher);
  table.rotation.x = -Math.PI / 2;
  table.position.y = -0.31;
  table.receiveShadow = true;
  scene.add(table);

  const frame = new THREE.Mesh(new THREE.BoxGeometry(10.5, 0.3, 10.5), materials.frame);
  // The frame's top sits just under the squares: level with them, the two surfaces would flicker.
  frame.position.y = -0.152;
  frame.castShadow = true;
  frame.receiveShadow = true;
  scene.add(frame);

  let builtFor: Side | null = null;
  let current: { s: GameState; o: BoardOptions } | null = null;
  let pick: ((p: Pos) => void) | null = null;

  const buildBoard = (orientation: Side) => {
    for (const child of [...boardGroup.children]) {
      boardGroup.remove(child);
      releaseGeometry(child);
    }
    for (let f = 0; f <= 9; f++) {
      for (let r = 0; r <= 9; r++) {
        let material = squareMaterials.red;
        if (isTransient(f, r)) {
          material = squareMaterials.ringLight;
          if ((f + r) % 2 === 0) {
            material = squareMaterials.ringDark;
          }
        } else if (isBlackSquare(sq(f, r))) {
          material = squareMaterials.black;
        }
        const tile = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), material);
        tile.rotation.x = -Math.PI / 2;
        const { x, z } = cellCenter({ f, r }, orientation);
        tile.position.set(x, 0, z);
        tile.receiveShadow = true;
        boardGroup.add(tile);
      }
    }
    for (const label of boardLabels(orientation)) {
      const mesh = new THREE.Mesh(new THREE.PlaneGeometry(0.55, 0.55), new THREE.MeshBasicMaterial({ map: labelTexture(label.text), transparent: true }));
      mesh.rotation.x = -Math.PI / 2;
      mesh.position.set(label.x, -0.3, label.z);
      boardGroup.add(mesh);
    }
    builtFor = orientation;
  };

  const pieceObject = (cell: Exclude<Cell, null>, chessColour: string, orientation: Side): THREE.Object3D => {
    if (cell.side === 'chess') {
      let material = materials.chessWhite;
      if (chessColour === 'black') {
        material = materials.chessBlack;
      }
      const key = modelKey(cell);
      if (key === 'checker') {
        return new THREE.Group();
      }
      const piece = models.chess(key, material);
      const holder = new THREE.Group();
      holder.add(piece);
      if (orientation === 'checkers') {
        // Chess sits on the far side in this view; turn its pieces to face the viewer.
        piece.rotation.y = Math.PI;
      }
      if (upsideDown(cell)) {
        const height = new THREE.Box3().setFromObject(piece).getSize(new THREE.Vector3()).y;
        piece.rotation.x = Math.PI;
        piece.position.y = height;
      }
      return holder;
    }
    const stack = new THREE.Group();
    for (const level of stackLevels(cell.stack)) {
      let face = materials.discRed;
      let rim = materials.rimRed;
      if (level.colour === 'black') {
        face = materials.discBlack;
        rim = materials.rimBlack;
      }
      const disc = buildDisc(face, rim, level.king, materials.gold);
      disc.position.y = level.y;
      stack.add(disc);
    }
    return stack;
  };

  /** A move that leaves the board: an arrow from the piece past the board's edge in the direction of travel. */
  const arrow = (a: OffBoardTarget, orientation: Side) => {
    const { start, tip } = offBoardArrow(a.from, a.to);
    const s0 = cellCenter(start, orientation);
    const t0 = cellCenter(tip, orientation);
    const len = Math.hypot(t0.x - s0.x, t0.z - s0.z);
    const headLength = 0.34;
    // Drawn along +x in a flat plane, then laid on the board and turned to point from the piece to the tip.
    const shaft = new THREE.Mesh(new THREE.PlaneGeometry(len - headLength, 0.12), flat(COLOURS.gold));
    shaft.position.x = (len - headLength) / 2;
    const headShape = new THREE.Shape();
    headShape.moveTo(len - headLength, -0.2);
    headShape.lineTo(len, 0);
    headShape.lineTo(len - headLength, 0.2);
    headShape.closePath();
    const head = new THREE.Mesh(new THREE.ShapeGeometry(headShape), flat(COLOURS.gold));
    head.userData.pos = { f: a.returnTo % 10, r: Math.floor(a.returnTo / 10) };
    arrowHeads.push(head);
    const flatGroup = new THREE.Group();
    flatGroup.add(shaft, head);
    flatGroup.rotation.x = -Math.PI / 2;
    const holder = new THREE.Group();
    holder.add(flatGroup);
    holder.position.set(s0.x, MARK_Y * 4, s0.z);
    holder.rotation.y = Math.atan2(-(t0.z - s0.z), t0.x - s0.x);
    markGroup.add(holder);
  };

  const mark = (p: Pos, kind: 'move' | 'capture' | 'ortho', orientation: Side) => {
    const { x, z } = cellCenter(p, orientation);
    let mesh: THREE.Mesh;
    if (kind === 'move') {
      mesh = new THREE.Mesh(new THREE.CircleGeometry(0.14, 32), flat(COLOURS.gold));
    } else if (kind === 'capture') {
      mesh = new THREE.Mesh(new THREE.RingGeometry(0.34, 0.44, 40), flat(COLOURS.gold));
    } else {
      mesh = new THREE.Mesh(new THREE.RingGeometry(0.34, 0.44, 8), flat(COLOURS.sky));
    }
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.set(x, MARK_Y * 3, z);
    markGroup.add(mesh);
  };

  const draw = () => {
    renderer.render(scene, camera);
  };

  const rebuild = () => {
    if (current === null) {
      return;
    }
    const { s, o } = current;
    if (builtFor !== o.orientation) {
      buildBoard(o.orientation);
    }
    for (const group of [pieceGroup, markGroup]) {
      for (const child of [...group.children]) {
        group.remove(child);
        releaseGeometry(child);
      }
    }
    arrowHeads.length = 0;
    let hidden: Sq | null = null;
    if (o.slide) {
      hidden = o.slide.slide.lands;
    }
    for (let i = 0; i < 100; i++) {
      const cell = s.board[i];
      if (cell === null || i === hidden) {
        continue;
      }
      const p = { f: i % 10, r: Math.floor(i / 10) };
      const object = pieceObject(cell, s.options.chessColour, o.orientation);
      const { x, z } = cellCenter(p, o.orientation);
      object.position.set(x, 0, z);
      object.userData.pos = p;
      pieceGroup.add(object);
    }
    if (o.slide && o.slide.slide.piece !== null) {
      const at = pointAlong(o.slide.slide.points, o.slide.progress);
      const hops = Math.max(1, o.slide.slide.points.length - 1);
      const within = (o.slide.progress * hops) % 1;
      const object = pieceObject(o.slide.slide.piece, s.options.chessColour, o.orientation);
      const { x, z } = cellCenter(at, o.orientation);
      object.position.set(x, Math.sin(Math.PI * within) * HOP, z);
      pieceGroup.add(object);
    }
    const posOf = (t: Sq): Pos => ({ f: t % 10, r: Math.floor(t / 10) });
    if (o.lastMove) {
      const squares = [o.lastMove.from];
      if ('to' in o.lastMove) {
        squares.push(o.lastMove.to);
      }
      for (const t of squares) {
        const { x, z } = cellCenter(posOf(t), o.orientation);
        markGroup.add(outline(x, z, 0xffffff, 0.05));
      }
    }
    if (o.selected !== null) {
      const { x, z } = cellCenter(posOf(o.selected), o.orientation);
      markGroup.add(outline(x, z, COLOURS.gold, 0.09));
    }
    if (o.showHints) {
      for (const t of o.threatened) {
        const { x, z } = cellCenter(posOf(t), o.orientation);
        markGroup.add(outline(x, z, COLOURS.threat, 0.07));
      }
      if (o.targets) {
        o.targets.moveTo.forEach((t) => mark(posOf(t), 'move', o.orientation));
        o.targets.captureTo.forEach((t) => mark(posOf(t), 'capture', o.orientation));
        o.targets.orthoTo.forEach((t) => mark(posOf(t), 'ortho', o.orientation));
        o.targets.offBoard.forEach((a) => arrow(a, o.orientation));
      }
    }
    draw();
  };

  const resize = () => {
    const width = host.clientWidth;
    const height = host.clientHeight;
    if (width === 0 || height === 0) {
      return;
    }
    renderer.setSize(width, height, false);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    draw();
  };
  const observer = new ResizeObserver(resize);
  observer.observe(host);

  const raycaster = new THREE.Raycaster();
  const boardPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  const onClick = (e: MouseEvent) => {
    if (pick === null || current === null) {
      return;
    }
    const rect = renderer.domElement.getBoundingClientRect();
    const ndc = new THREE.Vector2(((e.clientX - rect.left) / rect.width) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1);
    raycaster.setFromCamera(ndc, camera);
    // A click on a tall piece belongs to that piece's square, not to the square behind it on the board.
    for (const hit of raycaster.intersectObjects([...pieceGroup.children, ...arrowHeads], true)) {
      let node: THREE.Object3D | null = hit.object;
      while (node !== null && node.userData.pos === undefined) {
        node = node.parent;
      }
      if (node !== null) {
        pick(node.userData.pos as Pos);
        return;
      }
    }
    const point = new THREE.Vector3();
    if (raycaster.ray.intersectPlane(boardPlane, point) === null) {
      return;
    }
    const p = cellAt(point.x, point.z, current.o.orientation);
    if (p !== null) {
      pick(p);
    }
  };
  renderer.domElement.addEventListener('click', onClick);

  return {
    render(s, o) {
      current = { s, o };
      resize();
      rebuild();
    },
    onPick(cb) {
      pick = cb;
    },
    dispose() {
      observer.disconnect();
      renderer.domElement.removeEventListener('click', onClick);
      for (const group of [boardGroup, pieceGroup, markGroup]) {
        releaseGeometry(group);
      }
      releaseGeometry(frame);
      releaseGeometry(table);
      for (const m of [...Object.values(materials), ...Object.values(squareMaterials)]) {
        m.dispose();
      }
      renderer.dispose();
      renderer.domElement.remove();
    },
  };
}
