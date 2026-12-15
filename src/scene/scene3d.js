// three.js による 3D 表示：畳の部屋・厚みのある碁盤・碁石・演出
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import * as TX from './textures.js';

const easeOutCubic = (t) => 1 - Math.pow(1 - t, 3);
const easeInQuad = (t) => t * t;
const easeInOutSine = (t) => -(Math.cos(Math.PI * t) - 1) / 2;

export class Scene3D {
  constructor(canvas) {
    this.canvas = canvas;
    const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 0.92;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer = renderer;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color('#2a2620');
    this.scene = scene;
    const pmrem = new THREE.PMREMGenerator(renderer);
    scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    scene.environmentIntensity = 0.32;

    this.camera = new THREE.PerspectiveCamera(30, 1, 1, 2000);
    this.tweens = [];
    this.stones = new Map(); // point -> {group, mesh, blob, color}
    this.markers = new THREE.Group();
    this.overlay = new THREE.Group();
    this.reserve = { top: 0, bottom: 0, left: 0, right: 0 };
    this.mode = 'title';
    this.orbitT = 0;
    this.onImpact = null;

    this._lights();
    this._room();
    this.shared = {
      blobTex: TX.blobShadowTexture(),
      clamTex: TX.clamTexture(),
    };
    this.matBlack = new THREE.MeshPhysicalMaterial({
      color: 0x111113,
      roughness: 0.34,
      metalness: 0.0,
      clearcoat: 0.55,
      clearcoatRoughness: 0.22,
      envMapIntensity: 0.55,
    });
    this.matWhite = new THREE.MeshPhysicalMaterial({
      color: 0xeeebe2,
      map: this.shared.clamTex,
      roughness: 0.38,
      clearcoat: 0.35,
      clearcoatRoughness: 0.3,
      envMapIntensity: 0.6,
    });
    this.raycaster = new THREE.Raycaster();
    this._clock = performance.now();
    this.resize();
    window.addEventListener('resize', () => this.resize());
    renderer.setAnimationLoop(() => this._frame());
  }

  // ---------------- 照明と部屋 ----------------
  _lights() {
    const s = this.scene;
    s.add(new THREE.HemisphereLight(0xfff1dc, 0x6b5a38, 0.5));
    const sun = new THREE.DirectionalLight(0xffe9c8, 2.1);
    sun.position.set(-38, 110, -46);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    const sc = sun.shadow.camera;
    sc.left = -60;
    sc.right = 60;
    sc.top = 60;
    sc.bottom = -60;
    sc.near = 20;
    sc.far = 260;
    sun.shadow.bias = -0.0004;
    sun.shadow.normalBias = 0.02;
    sun.shadow.radius = 4;
    s.add(sun);
    this.sun = sun;
    const fill = new THREE.DirectionalLight(0xdfe8ff, 0.35);
    fill.position.set(50, 60, 80);
    s.add(fill);
  }

  _room() {
    const s = this.scene;
    const room = new THREE.Group();
    // 畳（1枚 91x182cm）
    const tatamiTex = [TX.tatamiTexture(1), TX.tatamiTexture(2), TX.tatamiTexture(3)];
    const mats = [
      [0, 0, false],
      [-91, 0, false],
      [91, 0, false],
      [-45.5, -136.5, true],
      [136.5, -136.5, true],
      [-227.5, -136.5, true],
      [45.5, 136.5, true],
      [-136.5, 136.5, true],
      [227.5, 136.5, true],
      [-182, 0, false],
      [182, 0, false],
    ];
    mats.forEach(([x, z, rot], i) => {
      const geo = new THREE.BoxGeometry(90.6, 1.2, 181.6);
      const top = new THREE.MeshStandardMaterial({ map: tatamiTex[i % 3], roughness: 0.92 });
      const side = new THREE.MeshStandardMaterial({ color: 0x8a8150, roughness: 1 });
      const m = new THREE.Mesh(geo, [side, side, top, side, side, side]);
      m.position.set(x, -0.6, z);
      if (rot) m.rotation.y = Math.PI / 2;
      m.receiveShadow = true;
      room.add(m);
    });
    // 下地（隙間から見えないように）
    const under = new THREE.Mesh(new THREE.PlaneGeometry(1200, 1200), new THREE.MeshStandardMaterial({ color: 0x3a3424 }));
    under.rotation.x = -Math.PI / 2;
    under.position.y = -1.3;
    room.add(under);

    // 座布団（盤の奥＝相手側）
    const zab = new THREE.Mesh(
      new RoundedBoxGeometry(56, 7, 60, 4, 3),
      new THREE.MeshStandardMaterial({ map: TX.clothTexture('#2b3142'), roughness: 0.95 })
    );
    zab.position.set(0, 3.2, -64);
    zab.scale.y = 0.85;
    zab.castShadow = zab.receiveShadow = true;
    room.add(zab);
    this.zabuton = zab;
    // 自分側の座布団（手前、ほぼ画面外）
    const zab2 = zab.clone();
    zab2.position.set(0, 3.2, 70);
    room.add(zab2);

    // 碁笥（ごけ）
    const gokeMat = new THREE.MeshStandardMaterial({ map: TX.darkWoodTexture(31), roughness: 0.45, color: 0xd9a46a, side: THREE.DoubleSide });
    const makeGoke = () => {
      const g = new THREE.Group();
      const pts = [];
      for (let i = 0; i <= 16; i++) {
        const t = i / 16;
        const y = t * 8;
        const r = 6.2 + Math.sin(t * Math.PI) * 1.2 - (t < 0.08 ? (0.08 - t) * 14 : 0);
        pts.push(new THREE.Vector2(r, y));
      }
      pts.unshift(new THREE.Vector2(0, 0));
      const body = new THREE.Mesh(new THREE.LatheGeometry(pts, 40), gokeMat);
      body.castShadow = body.receiveShadow = true;
      g.add(body);
      const lidPts = [new THREE.Vector2(0, 3.2)];
      for (let i = 0; i <= 12; i++) {
        const a = (i / 12) * Math.PI * 0.5;
        lidPts.push(new THREE.Vector2(Math.sin(a) * 6.6, Math.cos(a) * 2.6 + 0.6));
      }
      lidPts.push(new THREE.Vector2(6.3, 0));
      const lid = new THREE.Mesh(new THREE.LatheGeometry(lidPts, 40), gokeMat);
      lid.position.y = 8;
      lid.castShadow = true;
      g.add(lid);
      return g;
    };
    const goke1 = makeGoke();
    goke1.position.set(-33, 0, -40);
    room.add(goke1);
    const goke2 = makeGoke();
    goke2.position.set(37, 0, 32);
    room.add(goke2);
    this.gokes = [goke1, goke2];

    // 脇の小さな卓と湯のみ
    const woodDark = new THREE.MeshStandardMaterial({ map: TX.darkWoodTexture(8), roughness: 0.55 });
    const table = new THREE.Group();
    const tTop = new THREE.Mesh(new RoundedBoxGeometry(40, 2.4, 30, 2, 0.8), woodDark);
    tTop.position.y = 22;
    tTop.castShadow = tTop.receiveShadow = true;
    table.add(tTop);
    for (const [lx, lz] of [[-17, -12], [17, -12], [-17, 12], [17, 12]]) {
      const leg = new THREE.Mesh(new THREE.BoxGeometry(2.4, 21, 2.4), woodDark);
      leg.position.set(lx, 10.5, lz);
      leg.castShadow = true;
      table.add(leg);
    }
    // 湯のみ
    const cupPts = [];
    for (let i = 0; i <= 10; i++) cupPts.push(new THREE.Vector2(3 + i * 0.12 + (i === 10 ? -0.3 : 0), i * 0.85));
    cupPts.unshift(new THREE.Vector2(0, 0));
    const cup = new THREE.Mesh(
      new THREE.LatheGeometry(cupPts, 32),
      new THREE.MeshPhysicalMaterial({ color: 0x5d7a68, roughness: 0.35, clearcoat: 0.8, side: THREE.DoubleSide })
    );
    cup.position.set(6, 23.2, 2);
    cup.castShadow = true;
    table.add(cup);
    const tea = new THREE.Mesh(new THREE.CircleGeometry(3.9, 32), new THREE.MeshStandardMaterial({ color: 0x8a9a3a, roughness: 0.2 }));
    tea.rotation.x = -Math.PI / 2;
    tea.position.set(6, 23.2 + 7.6, 2);
    table.add(tea);
    table.position.set(82, 0, -58);
    table.rotation.y = -0.3;
    room.add(table);

    // 行灯（あんどん）
    const andon = new THREE.Group();
    const paperMat = new THREE.MeshStandardMaterial({
      map: TX.paperTexture(),
      emissive: 0xffb860,
      emissiveIntensity: 0.9,
      roughness: 0.9,
      transparent: true,
      opacity: 0.96,
    });
    const shade = new THREE.Mesh(new THREE.BoxGeometry(18, 30, 18), paperMat);
    shade.position.y = 26;
    andon.add(shade);
    const frameMat = new THREE.MeshStandardMaterial({ color: 0x2a1a10, roughness: 0.6 });
    for (const [fx, fz] of [[-9.3, -9.3], [9.3, -9.3], [-9.3, 9.3], [9.3, 9.3]]) {
      const post = new THREE.Mesh(new THREE.BoxGeometry(1.2, 44, 1.2), frameMat);
      post.position.set(fx, 22, fz);
      post.castShadow = true;
      andon.add(post);
    }
    for (const y of [10.5, 41.5, 44]) {
      const ring = new THREE.Mesh(new THREE.BoxGeometry(20, 1, 20), frameMat);
      ring.position.y = y;
      andon.add(ring);
    }
    const lamp = new THREE.PointLight(0xffa850, 900, 240, 1.6);
    lamp.position.y = 26;
    andon.add(lamp);
    andon.position.set(-92, 0, -70);
    room.add(andon);

    // 奥の障子と壁（遠景）
    const wallMat = new THREE.MeshStandardMaterial({ color: 0xc9b48c, roughness: 1 });
    const wall = new THREE.Mesh(new THREE.PlaneGeometry(700, 220), wallMat);
    wall.position.set(0, 110, -230);
    room.add(wall);
    const shojiMat = new THREE.MeshStandardMaterial({ map: TX.paperTexture(), emissive: 0xfff2d8, emissiveIntensity: 0.35 });
    for (let i = -2; i <= 2; i++) {
      const sh = new THREE.Mesh(new THREE.PlaneGeometry(88, 180), shojiMat);
      sh.position.set(i * 92, 92, -229);
      room.add(sh);
      for (let k = 1; k < 4; k++) {
        const bar = new THREE.Mesh(new THREE.BoxGeometry(1.4, 180, 1.4), frameMat);
        bar.position.set(i * 92 - 44 + k * 22, 92, -228.5);
        room.add(bar);
      }
      for (let k = 1; k < 6; k++) {
        const bar = new THREE.Mesh(new THREE.BoxGeometry(88, 1.4, 1.4), frameMat);
        bar.position.set(i * 92, 2 + k * 30, -228.5);
        room.add(bar);
      }
    }
    s.add(room);
    this.room = room;
  }

  // ---------------- 盤 ----------------
  buildBoard(size) {
    if (this.board) {
      this.scene.remove(this.board);
      this.board.traverse((o) => {
        if (o.geometry) o.geometry.dispose();
      });
    }
    this.clearStones(false);
    this.size = size;
    const f = { 19: 1, 15: 1.14, 13: 1.22, 9: 1.4 }[size] || 19 / size;
    const sx = 2.22 * f, sz = sx * 1.075;
    const margin = sx * 0.95 + 0.4, marginZ = sz * 0.95 + 0.4;
    const W = sx * (size - 1) + margin * 2;
    const D = sz * (size - 1) + marginZ * 2;
    const H = 10 + W * 0.09;
    const legH = 4.5;
    const top = legH + H;
    this.geom = { W, D, H, top, sx, sz, margin, marginZ, legH };
    const g = new THREE.Group();
    const topTex = TX.boardTopTexture(size, this.geom);
    const sideA = TX.boardSideTexture(5, false);
    const sideB = TX.boardSideTexture(9, false);
    const matTop = new THREE.MeshStandardMaterial({ map: topTex, color: 0xffe2b0, roughness: 0.5, metalness: 0, envMapIntensity: 0.5 });
    const matFront = new THREE.MeshStandardMaterial({ map: sideA, roughness: 0.55, color: 0xf2dcc0 });
    const matSide = new THREE.MeshStandardMaterial({ map: sideB, roughness: 0.6, color: 0xe0c8a8 });
    const body = new THREE.Mesh(new RoundedBoxGeometry(W, H, D, 3, 0.35), [matSide, matSide, matTop, matSide, matFront, matFront]);
    // RoundedBox の UV を盤面用に直す（上面は 0..1 全体を使う）
    body.position.y = legH + H / 2;
    body.castShadow = true;
    body.receiveShadow = true;
    g.add(body);
    // 上面だけは別の板で正確に（RoundedBox の上面 UV は角丸で少しずれるため）
    const topPlane = new THREE.Mesh(new THREE.PlaneGeometry(W - 0.5, D - 0.5), matTop);
    topPlane.rotation.x = -Math.PI / 2;
    topPlane.position.y = top + 0.012;
    topPlane.receiveShadow = true;
    g.add(topPlane);
    // 盤上面のテクスチャを板に合わせる
    topTex.repeat.set((W - 0.5) / W, (D - 0.5) / D);
    topTex.offset.set(0.25 / W, 0.25 / D);
    this.topPlane = topPlane;

    // 脚（くちなし型を簡略化）
    const legMat = new THREE.MeshStandardMaterial({ color: 0xc89a55, roughness: 0.6 });
    const legPts = [];
    for (let i = 0; i <= 10; i++) {
      const t = i / 10;
      legPts.push(new THREE.Vector2(2.2 + Math.sin(t * Math.PI) * 1.2 - t * 0.6, t * legH));
    }
    legPts.unshift(new THREE.Vector2(0, 0));
    const legGeo = new THREE.LatheGeometry(legPts, 20);
    const lx = W / 2 - 5, lz = D / 2 - 5;
    for (const [x, z] of [[-lx, -lz], [lx, -lz], [-lx, lz], [lx, lz]]) {
      const leg = new THREE.Mesh(legGeo, legMat);
      leg.position.set(x, 0, z);
      leg.castShadow = true;
      g.add(leg);
    }

    // 座標ラベル：手前の側面に 19..1、右側に 一..十九
    const { cols, rows } = TX.coordLabels(size);
    this.labels = new THREE.Group();
    const lsz = Math.min(3.2, sx * 1.15);
    cols.forEach((t, x) => {
      const m = new THREE.Mesh(
        new THREE.PlaneGeometry(lsz, lsz),
        new THREE.MeshBasicMaterial({ map: TX.labelTexture(t), transparent: true, depthWrite: false, toneMapped: false })
      );
      m.position.set(this.px(x), top - lsz * 0.62, D / 2 + 0.06);
      this.labels.add(m);
    });
    rows.forEach((t, y) => {
      const m = new THREE.Mesh(
        new THREE.PlaneGeometry(lsz * 1.05, lsz * 1.05),
        new THREE.MeshBasicMaterial({ map: TX.labelTexture(t, { vertical: true }), transparent: true, depthWrite: false, toneMapped: false })
      );
      m.rotation.x = -Math.PI / 2;
      m.position.set(W / 2 + lsz * 0.75, top + 0.05, this.pz(y));
      this.labels.add(m);
    });
    g.add(this.labels);

    g.add(this.markers);
    g.add(this.overlay);
    this.scene.add(g);
    this.board = g;

    // 碁石の形（少し平たい、丸みを帯びたレンズ形）
    const R = sx * 0.475, h = R * 0.4;
    this.stoneR = R;
    this.stoneH = h;
    const sg = new THREE.SphereGeometry(1, 40, 20);
    const pos = sg.attributes.position;
    const uv = sg.attributes.uv;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
      // 縁を少しだけ尖らせる（レンズ形）
      const ay = Math.abs(y);
      const k = 1 - Math.pow(ay, 1.6) * 0.06;
      pos.setXYZ(i, x * R * k, y * h * (0.92 + 0.08 * (1 - ay)), z * R * k);
      uv.setXY(i, x * 0.5 + 0.5, z * 0.5 + 0.5);
    }
    sg.computeVertexNormals();
    this.stoneGeo = sg;
    this.blobGeo = new THREE.PlaneGeometry(R * 2.9, R * 2.9);
    this.blobGeo.rotateX(-Math.PI / 2);

    // ゴースト石
    if (this.ghost) this.board.remove(this.ghost);
    this.ghostMats = {
      1: new THREE.MeshPhysicalMaterial({ color: 0x0b0b0c, roughness: 0.3, transparent: true, opacity: 0.55, depthWrite: false }),
      2: new THREE.MeshPhysicalMaterial({ color: 0xf4f1e8, roughness: 0.35, transparent: true, opacity: 0.55, depthWrite: false }),
    };
    this.ghost = new THREE.Mesh(sg, this.ghostMats[1]);
    this.ghost.visible = false;
    this.ghost.renderOrder = 5;
    this.board.add(this.ghost);

    // 最後の着手の印（赤い点）
    this.lastMark = new THREE.Mesh(
      new THREE.CircleGeometry(R * 0.3, 24),
      new THREE.MeshBasicMaterial({ color: 0xe02020, toneMapped: false })
    );
    this.lastMark.rotation.x = -Math.PI / 2;
    this.lastMark.visible = false;
    const ring = new THREE.Mesh(
      new THREE.RingGeometry(R * 0.3, R * 0.42, 24),
      new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false, transparent: true, opacity: 0.85 })
    );
    this.lastMark.add(ring);
    this.board.add(this.lastMark);
    this.lastPoint = -1;

    // ヒントの印
    this.hintMark = new THREE.Mesh(
      new THREE.RingGeometry(R * 0.55, R * 0.85, 32),
      new THREE.MeshBasicMaterial({ color: 0x40c8ff, toneMapped: false, transparent: true, opacity: 0.9, depthWrite: false, side: THREE.DoubleSide })
    );
    this.hintMark.rotation.x = -Math.PI / 2;
    this.hintMark.visible = false;
    this.board.add(this.hintMark);

    // 影のカメラ範囲を盤に合わせる
    this.resize();
  }

  px(x) {
    return -((this.size - 1) * this.geom.sx) / 2 + x * this.geom.sx;
  }
  pz(y) {
    return -((this.size - 1) * this.geom.sz) / 2 + y * this.geom.sz;
  }
  pointPos(p) {
    const x = p % this.size, y = (p / this.size) | 0;
    return new THREE.Vector3(this.px(x), this.geom.top + this.stoneH * 0.93, this.pz(y));
  }

  // ---------------- 石 ----------------
  _makeStone(p, color) {
    const grp = new THREE.Group();
    const mesh = new THREE.Mesh(this.stoneGeo, color === 1 ? this.matBlack : this.matWhite);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.rotation.y = Math.random() * Math.PI * 2;
    // 手で置いたような、ごくわずかなずれ
    const jx = (Math.random() - 0.5) * this.geom.sx * 0.05, jz = (Math.random() - 0.5) * this.geom.sz * 0.05;
    const pos = this.pointPos(p);
    pos.x += jx;
    pos.z += jz;
    grp.position.copy(pos);
    grp.add(mesh);
    const blobMat = new THREE.MeshBasicMaterial({ map: this.shared.blobTex, transparent: true, depthWrite: false, opacity: 0.75 });
    const blob = new THREE.Mesh(this.blobGeo, blobMat);
    blob.position.set(pos.x + this.stoneR * 0.18, this.geom.top + 0.03, pos.z + this.stoneR * 0.16);
    blob.renderOrder = 1;
    this.board.add(blob);
    this.board.add(grp);
    const st = { group: grp, mesh, blob, color, base: pos.clone() };
    this.stones.set(p, st);
    return st;
  }

  // アニメーションなしで盤面を合わせる
  setPosition(board) {
    for (const [p, st] of this.stones) {
      if (board[p] !== st.color) this._removeStone(p);
    }
    for (let p = 0; p < board.length; p++) {
      if (board[p] && !this.stones.has(p)) this._makeStone(p, board[p]);
    }
  }

  _removeStone(p) {
    const st = this.stones.get(p);
    if (!st) return;
    this.board.remove(st.group);
    this.board.remove(st.blob);
    st.blob.material.dispose();
    this.stones.delete(p);
  }

  clearStones() {
    for (const p of [...this.stones.keys()]) this._removeStone(p);
    if (this.lastMark) this.lastMark.visible = false;
    this.clearOverlay();
  }

  // ふわっと持ち上がってからカチッと置く
  placeStone(p, color, { animate = true } = {}) {
    this.hideGhost();
    this.hintMark.visible = false;
    if (this.stones.has(p)) this._removeStone(p);
    const st = this._makeStone(p, color);
    this.setLastMove(-1);
    if (!animate) {
      this.setLastMove(p);
      return Promise.resolve();
    }
    const base = st.base;
    const lift = this.stoneR * 3.2;
    return new Promise((resolve) => {
      st.mesh.material = st.mesh.material.clone();
      st.mesh.material.transparent = true;
      st.mesh.material.opacity = 0;
      const tilt = (Math.random() - 0.5) * 0.5;
      this.tween(520, (k) => {
        let y, op = 1, sc = 1, rot = 0;
        if (k < 0.55) {
          // ふわっと現れて持ち上がる
          const t = easeOutCubic(k / 0.55);
          y = base.y + lift * (0.55 + 0.45 * t);
          op = Math.min(1, t * 1.6);
          rot = tilt * (1 - t * 0.3);
        } else if (k < 0.8) {
          // すっと下ろす
          const t = easeInQuad((k - 0.55) / 0.25);
          y = base.y + lift * (1 - t);
          rot = tilt * 0.7 * (1 - t);
          if (!st._clicked && t >= 0.999) {
            st._clicked = true;
            if (this.onImpact) this.onImpact(color);
          }
        } else {
          // カチッ（わずかに沈み込んで戻る）
          if (!st._clicked) {
            st._clicked = true;
            if (this.onImpact) this.onImpact(color);
          }
          const t = (k - 0.8) / 0.2;
          y = base.y - Math.sin(t * Math.PI) * this.stoneH * 0.08;
          sc = 1 + Math.sin(t * Math.PI) * 0.03;
        }
        st.group.position.y = y;
        st.group.rotation.z = rot;
        st.mesh.scale.set(sc, 1 / sc, sc);
        st.mesh.material.opacity = op;
        const h = (y - base.y) / lift;
        st.blob.material.opacity = 0.75 * (1 - h * 0.75) * op;
        st.blob.scale.setScalar(1 + h * 0.5);
      }, () => {
        st.group.position.copy(base);
        st.group.rotation.z = 0;
        st.mesh.scale.set(1, 1, 1);
        st.mesh.material.dispose();
        st.mesh.material = color === 1 ? this.matBlack : this.matWhite;
        st.blob.material.opacity = 0.75;
        st.blob.scale.setScalar(1);
        this.setLastMove(p);
        resolve();
      });
    });
  }

  // 取られた石：少し浮いて薄れて消える
  captureStones(points) {
    if (!points.length) return Promise.resolve();
    const list = points.map((p) => this.stones.get(p)).filter(Boolean);
    for (const p of points) this.stones.delete(p);
    return new Promise((resolve) => {
      list.forEach((st, i) => {
        st.mesh.material = st.mesh.material.clone();
        st.mesh.material.transparent = true;
        const delay = i * 40;
        const y0 = st.group.position.y;
        this.tween(
          520 + delay,
          (k0) => {
            const k = Math.max(0, (k0 * (520 + delay) - delay) / 520);
            const t = easeInOutSine(k);
            st.group.position.y = y0 + t * this.stoneR * 2.2;
            st.mesh.material.opacity = 1 - t;
            st.mesh.scale.setScalar(1 - t * 0.35);
            st.blob.material.opacity = 0.75 * (1 - t);
          },
          () => {
            this.board.remove(st.group);
            this.board.remove(st.blob);
            st.mesh.material.dispose();
            st.blob.material.dispose();
          }
        );
      });
      setTimeout(resolve, 520 + list.length * 40);
    });
  }

  setLastMove(p) {
    this.lastPoint = p;
    if (!this.lastMark) return;
    if (p < 0 || !this.stones.has(p)) {
      this.lastMark.visible = false;
      return;
    }
    const st = this.stones.get(p);
    this.lastMark.position.set(st.base.x, st.base.y + this.stoneH * 0.99, st.base.z);
    this.lastMark.children[0].material.color.set(st.color === 1 ? 0xffffff : 0x222222);
    this.lastMark.children[0].material.opacity = st.color === 1 ? 0.7 : 0.25;
    this.lastMark.visible = true;
  }

  showGhost(p, color) {
    if (p < 0) return this.hideGhost();
    const pos = this.pointPos(p);
    this.ghost.position.copy(pos);
    this.ghost.material = this.ghostMats[color];
    this.ghost.visible = true;
  }
  hideGhost() {
    if (this.ghost) this.ghost.visible = false;
  }

  showHint(p) {
    if (p < 0) return;
    const pos = this.pointPos(p);
    this.hintMark.position.set(pos.x, this.geom.top + 0.1, pos.z);
    this.hintMark.visible = true;
    this.hintT = 0;
  }
  hideHint() {
    if (this.hintMark) this.hintMark.visible = false;
  }

  // 形勢・地の表示：ownership(+1黒〜-1白) を小さな四角で表示
  showOwnership(values, { dead = null, threshold = 0.25 } = {}) {
    this.clearOverlay();
    const sq = this.geom.sx * 0.42;
    const geo = new THREE.PlaneGeometry(sq, sq);
    geo.rotateX(-Math.PI / 2);
    const mB = new THREE.MeshBasicMaterial({ color: 0x101010, transparent: true, opacity: 0.85, depthWrite: false });
    const mW = new THREE.MeshBasicMaterial({ color: 0xfbfbf6, transparent: true, opacity: 0.9, depthWrite: false });
    for (let p = 0; p < values.length; p++) {
      const v = values[p];
      if (Math.abs(v) < threshold) continue;
      const m = new THREE.Mesh(geo, v > 0 ? mB : mW);
      const pos = this.pointPos(p);
      const hasStone = this.stones.has(p);
      const s = Math.min(1, Math.abs(v)) * (hasStone ? 0.9 : 1);
      m.scale.set(s, 1, s);
      m.position.set(pos.x, hasStone ? pos.y + this.stoneH * 1.02 : this.geom.top + 0.06, pos.z);
      m.renderOrder = 3;
      this.overlay.add(m);
    }
    if (dead) {
      for (const [p, st] of this.stones) {
        const isDead = dead.has(p);
        if (isDead) {
          st.mesh.material = (st.color === 1 ? this.matBlack : this.matWhite).clone();
          st.mesh.material.transparent = true;
          st.mesh.material.opacity = 0.45;
          st._dead = true;
        }
      }
    }
  }
  clearOverlay() {
    for (const c of [...this.overlay.children]) this.overlay.remove(c);
    for (const st of this.stones.values()) {
      if (st._dead) {
        st.mesh.material.dispose();
        st.mesh.material = st.color === 1 ? this.matBlack : this.matWhite;
        st._dead = false;
      }
    }
  }

  // 五目並べの勝ち筋を強調
  showWinLine(points) {
    this.clearOverlay();
    const R = this.stoneR;
    const geo = new THREE.RingGeometry(R * 0.55, R * 0.78, 32);
    geo.rotateX(-Math.PI / 2);
    const mat = new THREE.MeshBasicMaterial({ color: 0xff3030, toneMapped: false, transparent: true, opacity: 0.95, depthWrite: false });
    for (const p of points) {
      const m = new THREE.Mesh(geo, mat);
      const pos = this.pointPos(p);
      m.position.set(pos.x, pos.y + this.stoneH * 1.02, pos.z);
      m.renderOrder = 4;
      this.overlay.add(m);
    }
    this.setLastMove(-1);
  }

  // ---------------- 入力 ----------------
  pickPoint(clientX, clientY) {
    if (!this.topPlane) return -1;
    const rect = this.canvas.getBoundingClientRect();
    const v = new THREE.Vector2(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
    this.raycaster.setFromCamera(v, this.camera);
    const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -(this.geom.top + this.stoneH));
    const hit = new THREE.Vector3();
    if (!this.raycaster.ray.intersectPlane(plane, hit)) return -1;
    const n = this.size;
    const x = Math.round((hit.x - this.px(0)) / this.geom.sx);
    const y = Math.round((hit.z - this.pz(0)) / this.geom.sz);
    if (x < 0 || y < 0 || x >= n || y >= n) return -1;
    // 交点から離れすぎていたら無効
    const dx = (hit.x - this.px(x)) / this.geom.sx, dz = (hit.z - this.pz(y)) / this.geom.sz;
    if (Math.abs(dx) > 0.62 || Math.abs(dz) > 0.62) return -1;
    return y * n + x;
  }

  // ---------------- カメラ ----------------
  setReserve(r) {
    this.reserve = { ...this.reserve, ...r };
    this.fitCamera();
  }

  setMode(mode) {
    this.mode = mode;
    if (this.labels) this.labels.visible = mode === 'game';
    this.fitCamera();
  }

  resize() {
    const w = window.innerWidth, h = window.innerHeight;
    this.renderer.setSize(w, h, false);
    this.canvas.style.width = w + 'px';
    this.canvas.style.height = h + 'px';
    this.camera.aspect = w / h;
    this.fitCamera();
  }

  _boardBoxPoints() {
    const { W, D, top, legH } = this.geom;
    const lsz = Math.min(3.2, this.geom.sx * 1.15);
    const xr = W / 2 + lsz * 1.4;
    const pts = [];
    for (const x of [-W / 2, xr]) for (const z of [-D / 2, D / 2]) pts.push(new THREE.Vector3(x, top, z));
    pts.push(new THREE.Vector3(-W / 2, legH * 0.6, D / 2), new THREE.Vector3(W / 2, legH * 0.6, D / 2));
    return pts;
  }

  fitCamera() {
    if (!this.geom) return;
    const cam = this.camera;
    const w = window.innerWidth, h = window.innerHeight;
    cam.aspect = w / h;
    if (this.mode !== 'game') {
      cam.clearViewOffset();
      cam.fov = 34;
      cam.updateProjectionMatrix();
      return;
    }
    cam.fov = 36;
    const { top } = this.geom;
    const target = new THREE.Vector3(0, top, 0);
    // お手本どおり、正面やや上からの見下ろし（仰角 約58°）
    const elev = THREE.MathUtils.degToRad(this.compact ? 64 : 56);
    const dir = new THREE.Vector3(0, Math.sin(elev), Math.cos(elev));
    const R = this.reserve;
    const availW = Math.max(100, w - R.left - R.right), availH = Math.max(100, h - R.top - R.bottom);
    const pts = this._boardBoxPoints();
    cam.clearViewOffset();
    const measure = (d) => {
      cam.position.copy(target).addScaledVector(dir, d);
      cam.lookAt(target);
      cam.updateProjectionMatrix();
      cam.updateMatrixWorld();
      let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
      for (const p of pts) {
        const v = p.clone().project(cam);
        const sx = (v.x * 0.5 + 0.5) * w, sy = (-v.y * 0.5 + 0.5) * h;
        minX = Math.min(minX, sx);
        maxX = Math.max(maxX, sx);
        minY = Math.min(minY, sy);
        maxY = Math.max(maxY, sy);
      }
      return { minX, maxX, minY, maxY };
    };
    let lo = 20, hi = 1500;
    const pad = 0.97;
    for (let i = 0; i < 40; i++) {
      const mid = (lo + hi) / 2;
      const b = measure(mid);
      if (b.maxX - b.minX <= availW * pad && b.maxY - b.minY <= availH * pad) hi = mid;
      else lo = mid;
    }
    const b = measure(hi);
    const cx = (b.minX + b.maxX) / 2, cy = (b.minY + b.maxY) / 2;
    const rx = R.left + availW / 2, ry = R.top + availH / 2;
    cam.setViewOffset(w, h, cx - rx, cy - ry, w, h);
    cam.updateProjectionMatrix();
    this.camDist = hi;
  }

  // ---------------- アニメーション ----------------
  tween(ms, update, done) {
    this.tweens.push({ start: performance.now(), ms, update, done });
  }

  _frame() {
    const now = performance.now();
    const dt = Math.min(0.05, (now - this._clock) / 1000);
    this._clock = now;
    if (this.tweens.length) {
      const list = this.tweens;
      this.tweens = [];
      for (const tw of list) {
        const k = Math.min(1, (now - tw.start) / tw.ms);
        tw.update(k);
        if (k >= 1) tw.done && tw.done();
        else this.tweens.push(tw);
      }
    }
    if (this.hintMark && this.hintMark.visible) {
      this.hintT = (this.hintT || 0) + dt;
      const s = 1 + Math.sin(this.hintT * 5) * 0.15;
      this.hintMark.scale.set(s, s, s);
    }
    if (this.mode !== 'game' && this.geom) {
      // タイトル画面：ゆっくり回る
      this.orbitT += dt * 0.06;
      const r = Math.max(110, this.geom.W * 2.6);
      const a = this.orbitT + 0.6;
      this.camera.position.set(Math.sin(a) * r, this.geom.top + 46, Math.cos(a) * r);
      this.camera.lookAt(0, this.geom.top - 6, 0);
    }
    this.renderer.render(this.scene, this.camera);
  }
}
