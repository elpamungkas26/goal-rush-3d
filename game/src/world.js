// Three.js scene for Goal Rush 3D: checkered pitch, blocky striped-jersey players,
// blue stepped stands, 3D goals with nets, a textured ball, shadows, and a broadcast
// camera that follows the ball (slow orbit on the title screen). No network use —
// everything is procedural.
import * as THREE from '../vendor/three.module.min.js';
import { FIELD, BALL_R } from './game.js';

const GOAL_X = FIELD.length / 2;
const HALF_W = FIELD.width / 2;
const GOAL_HALF = FIELD.goalWidth / 2;

function canvasTexture(size, draw) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  draw(canvas.getContext('2d'), size);
  const tex = new THREE.CanvasTexture(canvas);
  tex.anisotropy = 4;
  return tex;
}

function ballTexture() {
  return canvasTexture(256, (ctx, s) => {
    ctx.fillStyle = '#f8f8f2';
    ctx.fillRect(0, 0, s, s);
    ctx.fillStyle = '#1c1c22';
    // A few pentagons scattered like a classic ball pattern.
    const spots = [[64, 60], [190, 40], [128, 150], [40, 200], [210, 190], [128, 230], [200, 110]];
    for (const [cx, cy] of spots) {
      ctx.beginPath();
      for (let i = 0; i < 5; i += 1) {
        const a = -Math.PI / 2 + (i * 2 * Math.PI) / 5;
        const x = cx + Math.cos(a) * 22;
        const y = cy + Math.sin(a) * 22;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.closePath();
      ctx.fill();
    }
    ctx.strokeStyle = 'rgba(0,0,0,0.25)';
    ctx.lineWidth = 3;
    for (let i = 0; i < spots.length; i += 1) {
      for (let j = i + 1; j < spots.length; j += 1) {
        const [ax, ay] = spots[i];
        const [bx, by] = spots[j];
        if (Math.hypot(ax - bx, ay - by) < 150) {
          ctx.beginPath();
          ctx.moveTo(ax, ay);
          ctx.lineTo(bx, by);
          ctx.stroke();
        }
      }
    }
  });
}

function netTexture() {
  // Dense white grid on transparency: 128 px tile, 4x4 cells, thick
  // strokes — so the net reads as a net from the broadcast camera. (The
  // old 64 px tile with hairline strokes every 16 px made ~2 m mesh
  // squares at 0.45 opacity: effectively invisible, which is why the goals
  // looked like bare frames.)
  const tex = canvasTexture(128, (ctx, s) => {
    ctx.clearRect(0, 0, s, s);
    ctx.strokeStyle = 'rgba(255,255,255,0.95)';
    ctx.lineWidth = 5;
    for (let i = 0; i <= s; i += 32) {
      ctx.beginPath(); ctx.moveTo(i, 0); ctx.lineTo(i, s); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(0, i); ctx.lineTo(s, i); ctx.stroke();
    }
  });
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  return tex;
}

function stripeTexture(c1, c2) {
  // Vertical jersey stripes (blue-white / red-white), blocky style.
  return canvasTexture(128, (ctx, s) => {
    for (let i = 0; i < 8; i += 1) {
      ctx.fillStyle = i % 2 === 0 ? c1 : c2;
      ctx.fillRect((i * s) / 8, 0, s / 8, s);
    }
  });
}

function checkerTexture() {
  // Checkered mowed grass: 10 x 6 squares across the pitch.
  const canvas = document.createElement('canvas');
  canvas.width = 600;
  canvas.height = 400;
  const ctx = canvas.getContext('2d');
  const cols = 10, rows = 6;
  for (let r = 0; r < rows; r += 1) {
    for (let c = 0; c < cols; c += 1) {
      ctx.fillStyle = (r + c) % 2 === 0 ? '#3aa655' : '#2e8f47';
      ctx.fillRect((c * 600) / cols, (r * 400) / rows, 600 / cols, 400 / rows);
    }
  }
  return new THREE.CanvasTexture(canvas);
}

function numberSprite(num, color) {
  const tex = canvasTexture(128, (ctx, s) => {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(s / 2, s / 2, s / 2 - 4, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 6;
    ctx.stroke();
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 64px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(num), s / 2, s / 2 + 4);
  });
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthTest: true }));
  sprite.scale.set(1.15, 1.15, 1);
  return sprite;
}

function makePlayerMesh(team, num, role) {
  // Keepers wear a solid jersey in a different colour from the outfield
  // players, so they are recognisable at a glance: bright yellow for the
  // blue keeper, bright orange for the red keeper. Both stand out against
  // the green pitch and against the striped blue/red shirts — and a solid
  // shirt reads differently from a striped one even at a distance. Visual
  // only: the keeper still defends the same goal the same way.
  const isGK = role === 'GK';
  const jerseyMat = isGK
    ? new THREE.MeshLambertMaterial({ color: team === 'blue' ? 0xeab308 : 0xf97316 })
    : new THREE.MeshLambertMaterial({
      map: team === 'blue'
        ? stripeTexture('#2563eb', '#f8fafc')
        : stripeTexture('#dc2626', '#f8fafc'),
    });
  const shorts = team === 'blue' ? 0x172554 : 0x111827;
  const group = new THREE.Group();

  // Blocky torso: box with striped jersey texture (solid for keepers).
  const bodyMat = jerseyMat;
  const body = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.95, 0.55), bodyMat);
  body.position.y = 1.28;
  body.castShadow = true;
  group.add(body);

  const shortsMesh = new THREE.Mesh(
    new THREE.BoxGeometry(0.85, 0.42, 0.5),
    new THREE.MeshLambertMaterial({ color: shorts }),
  );
  shortsMesh.position.y = 0.82;
  group.add(shortsMesh);

  // Blocky head + flat hair cap.
  const head = new THREE.Mesh(
    new THREE.BoxGeometry(0.56, 0.56, 0.56),
    new THREE.MeshLambertMaterial({ color: 0xf2c89b }),
  );
  head.position.y = 2.08;
  head.castShadow = true;
  group.add(head);
  const hair = new THREE.Mesh(
    new THREE.BoxGeometry(0.6, 0.2, 0.6),
    new THREE.MeshLambertMaterial({ color: team === 'blue' ? 0x2b2118 : 0x1a1a1a }),
  );
  hair.position.y = 2.42;
  group.add(hair);

  // Blocky arms, pivoted at the shoulder so they can swing while running
  // (geometry translated down, pivot at the top of the box).
  const armGeo = new THREE.BoxGeometry(0.24, 0.78, 0.24);
  armGeo.translate(0, -0.39, 0);
  const armMat = jerseyMat;
  const armL = new THREE.Mesh(armGeo, armMat);
  armL.position.set(-0.62, 1.66, 0);
  armL.castShadow = true;
  const armR = new THREE.Mesh(armGeo, armMat);
  armR.position.set(0.62, 1.66, 0);
  armR.castShadow = true;
  group.add(armL, armR);

  // Legs pivot at the hip so they can swing while running.
  const legGeo = new THREE.BoxGeometry(0.3, 0.72, 0.3);
  legGeo.translate(0, -0.36, 0);
  const legMat = new THREE.MeshLambertMaterial({ color: 0x1f2937 });
  const legL = new THREE.Mesh(legGeo, legMat);
  legL.position.set(-0.22, 0.72, 0);
  const legR = new THREE.Mesh(legGeo, legMat);
  legR.position.set(0.22, 0.72, 0);
  group.add(legL, legR);

  // Dark badge on keepers so the white number reads on yellow/orange.
  const badge = numberSprite(num, isGK ? '#111827' : team === 'blue' ? '#1d4ed8' : '#b91c1c');
  badge.position.y = 3.0;
  group.add(badge);

  return { group, legL, legR, armL, armR, body };
}

function makeGoal(side, netTex) {
  const g = new THREE.Group();
  // A real goal frame: round white posts and crossbar with a proper
  // diameter, not the thin square rails from before. Same size and same
  // position as before — the goal mouth and the goal physics are untouched.
  const postMat = new THREE.MeshLambertMaterial({ color: 0xffffff });
  const postGeo = new THREE.CylinderGeometry(0.22, 0.22, FIELD.goalHeight, 12);
  for (const pz of [-GOAL_HALF, GOAL_HALF]) {
    const post = new THREE.Mesh(postGeo, postMat);
    post.position.set(0, FIELD.goalHeight / 2, pz);
    post.castShadow = true;
    g.add(post);
  }
  const barGeo = new THREE.CylinderGeometry(0.22, 0.22, FIELD.goalWidth + 0.44, 12);
  const bar = new THREE.Mesh(barGeo, postMat);
  bar.rotation.x = Math.PI / 2; // lie along z, post to post
  bar.position.set(0, FIELD.goalHeight, 0);
  bar.castShadow = true;
  g.add(bar);

  // Net: a white grid box with depth behind the goal line (back + roof +
  // sides). Repeats are chosen per face so the mesh squares are ~0.3 m —
  // dense enough to read as a net, open enough not to become a white sheet.
  const netMat = new THREE.MeshBasicMaterial({
    map: netTex, transparent: true, opacity: 0.75,
    side: THREE.DoubleSide, depthWrite: false,
  });
  const depth = FIELD.goalDepth;
  const back = new THREE.Mesh(new THREE.PlaneGeometry(FIELD.goalWidth, FIELD.goalHeight), netMat.clone());
  back.material.map = netTex.clone();
  back.material.map.repeat.set(8, 2);
  back.material.map.needsUpdate = true;
  back.position.set(side * depth, FIELD.goalHeight / 2, 0);
  back.rotation.y = Math.PI / 2;
  g.add(back);
  const top = new THREE.Mesh(new THREE.PlaneGeometry(depth, FIELD.goalWidth), netMat.clone());
  top.material.map = netTex.clone();
  top.material.map.repeat.set(3, 8);
  top.material.map.needsUpdate = true;
  top.rotation.x = -Math.PI / 2;
  top.position.set(side * depth / 2, FIELD.goalHeight, 0);
  g.add(top);
  for (const pz of [-GOAL_HALF, GOAL_HALF]) {
    const sideNet = new THREE.Mesh(new THREE.PlaneGeometry(depth, FIELD.goalHeight), netMat.clone());
    sideNet.material.map = netTex.clone();
    sideNet.material.map.repeat.set(3, 2);
    sideNet.material.map.needsUpdate = true;
    sideNet.position.set(side * depth / 2, FIELD.goalHeight / 2, pz);
    sideNet.rotation.y = Math.PI / 2;
    g.add(sideNet);
  }
  g.position.x = side * GOAL_X;
  return g;
}

export function createWorld(canvas) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x0d3b1e);
  scene.fog = new THREE.Fog(0x0d3b1e, 95, 170);

  const camera = new THREE.PerspectiveCamera(50, 1280 / 720, 0.1, 400);
  camera.position.set(0, 30, 42);

  // Lighting: hemisphere wash + one shadow-casting sun.
  scene.add(new THREE.HemisphereLight(0xcfe8ff, 0x2a6b35, 1.0));
  const sun = new THREE.DirectionalLight(0xffffff, 1.9);
  sun.position.set(25, 38, 18);
  sun.castShadow = true;
  sun.shadow.mapSize.set(1024, 1024);
  sun.shadow.camera.left = -42;
  sun.shadow.camera.right = 42;
  sun.shadow.camera.top = 32;
  sun.shadow.camera.bottom = -32;
  sun.shadow.camera.far = 120;
  sun.shadow.bias = -0.0005;
  scene.add(sun);

  // Surround (dark green apron) + mowed stripes.
  const apron = new THREE.Mesh(
    new THREE.PlaneGeometry(220, 160),
    new THREE.MeshLambertMaterial({ color: 0x14532a }),
  );
  apron.rotation.x = -Math.PI / 2;
  apron.position.y = -0.05;
  apron.receiveShadow = true;
  scene.add(apron);

  // Checkered mowed grass, one textured plane.
  const pitch = new THREE.Mesh(
    new THREE.PlaneGeometry(FIELD.length, FIELD.width),
    new THREE.MeshLambertMaterial({ map: checkerTexture() }),
  );
  pitch.rotation.x = -Math.PI / 2;
  pitch.receiveShadow = true;
  scene.add(pitch);

  // White pitch lines.
  const lineMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
  function line(w, d, x, z) {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, d), lineMat);
    m.rotation.x = -Math.PI / 2;
    m.position.set(x, 0.02, z);
    scene.add(m);
  }
  line(FIELD.length, 0.18, 0, -HALF_W);
  line(FIELD.length, 0.18, 0, HALF_W);
  line(0.18, FIELD.width, -GOAL_X, 0);
  line(0.18, FIELD.width, GOAL_X, 0);
  line(0.18, FIELD.width, 0, 0); // halfway line
  const centre = new THREE.Mesh(new THREE.RingGeometry(5.9, 6.1, 64), lineMat);
  centre.rotation.x = -Math.PI / 2;
  centre.position.y = 0.02;
  scene.add(centre);
  const spot = new THREE.Mesh(new THREE.CircleGeometry(0.28, 20), lineMat);
  spot.rotation.x = -Math.PI / 2;
  spot.position.y = 0.02;
  scene.add(spot);
  for (const s of [-1, 1]) {
    // Penalty box (13 deep, 24 wide) and goal box (5.5 deep, 14 wide).
    const px = s * GOAL_X;
    line(13, 0.18, px - s * 6.5, -12);
    line(13, 0.18, px - s * 6.5, 12);
    line(0.18, 24, px - s * 13, 0);
    line(5.5, 0.18, px - s * 2.75, -7);
    line(5.5, 0.18, px - s * 2.75, 7);
    line(0.18, 14, px - s * 5.5, 0);
    const pen = new THREE.Mesh(new THREE.CircleGeometry(0.28, 20), lineMat);
    pen.rotation.x = -Math.PI / 2;
    pen.position.set(px - s * 9.5, 0.02, 0);
    scene.add(pen);
  }

  // Goals with nets.
  const netTex = netTexture();
  scene.add(makeGoal(1, netTex));
  scene.add(makeGoal(-1, netTex));

  // Low ad boards around the pitch for a stadium feel.
  const boardMat = new THREE.MeshLambertMaterial({ color: 0xf8fafc });
  const boardTop = new THREE.MeshLambertMaterial({ color: 0x2563eb });
  for (const z of [-HALF_W - 2.2, HALF_W + 2.2]) {
    const board = new THREE.Mesh(new THREE.BoxGeometry(FIELD.length + 6, 1.1, 0.5), boardMat);
    board.position.set(0, 0.55, z);
    scene.add(board);
    const top = new THREE.Mesh(new THREE.BoxGeometry(FIELD.length + 6, 0.18, 0.52), boardTop);
    top.position.set(0, 1.15, z);
    scene.add(top);
  }
  for (const x of [-GOAL_X - 3.2, GOAL_X + 3.2]) {
    const board = new THREE.Mesh(new THREE.BoxGeometry(0.5, 1.1, FIELD.width + 6), boardMat);
    board.position.set(x, 0.55, 0);
    scene.add(board);
  }

  // Simple blue stadium stands: stepped blocky tiers on all four sides.
  const standColors = [0x1e3a8a, 0x1d4ed8, 0x3b82f6];
  for (let t = 0; t < 3; t += 1) {
    const mat = new THREE.MeshLambertMaterial({ color: standColors[t] });
    for (const s of [-1, 1]) {
      const side = new THREE.Mesh(new THREE.BoxGeometry(FIELD.length + 16, 2.4, 2.4), mat);
      side.position.set(0, 1.2 + t * 2.4, s * (HALF_W + 4.2 + t * 2.4));
      scene.add(side);
      const end = new THREE.Mesh(new THREE.BoxGeometry(2.4, 2.4, FIELD.width + 16), mat);
      end.position.set(s * (GOAL_X + 5.2 + t * 2.4), 1.2 + t * 2.4, 0);
      scene.add(end);
    }
  }

  // Blocky crowd on the stands: one InstancedMesh (~150 little boxes) so the
  // polygon count stays tiny. Each fan has a base spot, a phase and a shirt
  // colour; update() sways them gently and makes them jump when a goal goes in.
  const crowdSpots = [];
  {
    let s = 1234567;
    const rnd = () => { s = (Math.imul(s, 1664525) + 1013904223) | 0; return ((s >>> 0) / 4294967296); };
    const shirts = [0xffffff, 0xfde047, 0x2563eb, 0xdc2626, 0x16a34a, 0xf97316, 0xec4899, 0x0ea5e9];
    for (let t = 0; t < 3; t += 1) {
      const topY = 2.4 + t * 2.4;
      for (const side of [-1, 1]) {
        for (let x = -34; x <= 34; x += 4.6) {
          crowdSpots.push({ x: x + (rnd() - 0.5) * 1.2, y: topY + 0.5, z: side * (HALF_W + 4.2 + t * 2.4) + (rnd() - 0.5) * 0.6, phase: rnd() * 6.28, color: shirts[Math.floor(rnd() * shirts.length)] });
        }
        for (let z = -18; z <= 18; z += 4.6) {
          crowdSpots.push({ x: side * (GOAL_X + 5.2 + t * 2.4) + (rnd() - 0.5) * 0.6, y: topY + 0.5, z: z + (rnd() - 0.5) * 1.2, phase: rnd() * 6.28, color: shirts[Math.floor(rnd() * shirts.length)] });
        }
      }
    }
  }
  const crowd = new THREE.InstancedMesh(
    new THREE.BoxGeometry(0.6, 0.95, 0.6),
    new THREE.MeshLambertMaterial({ color: 0xffffff }),
    crowdSpots.length,
  );
  {
    const c = new THREE.Color();
    crowdSpots.forEach((spot, i) => { c.setHex(spot.color); crowd.setColorAt(i, c); });
    if (crowd.instanceColor) crowd.instanceColor.needsUpdate = true;
  }
  crowd.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  scene.add(crowd);

  // Goal confetti: a big Points burst in the scoring team's colours, fired
  // from the goal mouth when the phase flips to 'goal', then a second rain
  // over the middle of the pitch so the sky stays full for the whole ~3 s
  // celebration window. Lives 3 s, then hides until the next goal.
  const CONFETTI_N = 320;
  const confettiGeo = new THREE.BufferGeometry();
  const confettiPos = new Float32Array(CONFETTI_N * 3);
  const confettiCol = new Float32Array(CONFETTI_N * 3);
  confettiGeo.setAttribute('position', new THREE.BufferAttribute(confettiPos, 3));
  confettiGeo.setAttribute('color', new THREE.BufferAttribute(confettiCol, 3));
  const confetti = new THREE.Points(confettiGeo, new THREE.PointsMaterial({
    size: 0.65, vertexColors: true, transparent: true, opacity: 0.95, sizeAttenuation: true,
  }));
  confetti.visible = false;
  confetti.frustumCulled = false;
  scene.add(confetti);
  const confettiVel = new Float32Array(CONFETTI_N * 3);
  let confettiLife = 0;
  let confettiBursts = 0;

  // (Re)launch the confetti: from the goal mouth on a goal, then a second
  // rain over the centre of the pitch. Gold is weighted double in the
  // palette so the burst reads as a celebration, not just team colours.
  function burstConfetti(state, fromGoal) {
    const palette = state.scorer === 'red'
      ? [[0.86, 0.15, 0.15], [1, 1, 1], [0.99, 0.88, 0.28], [0.99, 0.88, 0.28]]
      : [[0.15, 0.39, 0.92], [1, 1, 1], [0.99, 0.88, 0.28], [0.99, 0.88, 0.28]];
    const gx = state.scorer === 'blue' ? GOAL_X : -GOAL_X;
    const col = new THREE.Color();
    for (let i = 0; i < CONFETTI_N; i += 1) {
      if (fromGoal) {
        confettiPos[i * 3] = gx + (Math.random() - 0.5) * 6;
        confettiPos[i * 3 + 1] = 3 + Math.random() * 5;
        confettiPos[i * 3 + 2] = (Math.random() - 0.5) * 12;
      } else {
        confettiPos[i * 3] = (Math.random() - 0.5) * 34;
        confettiPos[i * 3 + 1] = 8 + Math.random() * 6;
        confettiPos[i * 3 + 2] = (Math.random() - 0.5) * 24;
      }
      confettiVel[i * 3] = (Math.random() - 0.5) * 12;
      confettiVel[i * 3 + 1] = 2 + Math.random() * 7;
      confettiVel[i * 3 + 2] = (Math.random() - 0.5) * 12;
      col.setRGB(...palette[i % palette.length]);
      confettiCol[i * 3] = col.r;
      confettiCol[i * 3 + 1] = col.g;
      confettiCol[i * 3 + 2] = col.b;
    }
    confettiGeo.attributes.position.needsUpdate = true;
    confettiGeo.attributes.color.needsUpdate = true;
    confetti.visible = true;
  }

  // Ball trail: 8 fading ghost balls behind a fast ball so shots are readable.
  const trailGhosts = [];
  for (let i = 0; i < 8; i += 1) {
    const ghost = new THREE.Mesh(
      new THREE.SphereGeometry(BALL_R * (1 - i * 0.07), 12, 8),
      new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0 }),
    );
    ghost.visible = false;
    scene.add(ghost);
    trailGhosts.push(ghost);
  }
  const trailHistory = [];

  // Gocek (dash) burst effects: afterimage ghosts, dust puffs and speed
  // lines that fire while a player is dashing, so a tap-Shift dash reads
  // as a burst — clearly different from hold-Shift sprint, which only
  // leans the runner forward. Visual only; the burst itself lives in game.js.
  const DASH_GHOST_N = 6;
  const dashGhosts = [];
  for (let i = 0; i < DASH_GHOST_N; i += 1) {
    const ghost = new THREE.Mesh(
      new THREE.BoxGeometry(0.95, 1.9, 0.55),
      new THREE.MeshBasicMaterial({ color: 0x93c5fd, transparent: true, opacity: 0 }),
    );
    ghost.visible = false;
    scene.add(ghost);
    dashGhosts.push({ mesh: ghost, life: 0 });
  }
  let dashGhostNext = 0;
  const DASH_DUST_N = 10;
  const dashDust = [];
  for (let i = 0; i < DASH_DUST_N; i += 1) {
    const puff = new THREE.Mesh(
      new THREE.SphereGeometry(0.22, 8, 6),
      new THREE.MeshBasicMaterial({ color: 0xd6c9a8, transparent: true, opacity: 0 }),
    );
    puff.visible = false;
    scene.add(puff);
    dashDust.push({ mesh: puff, life: 0, vx: 0, vy: 0, vz: 0 });
  }
  let dashDustNext = 0;
  const dashLines = [];
  for (let i = 0; i < 3; i += 1) {
    const ln = new THREE.Mesh(
      new THREE.BoxGeometry(2.4, 0.07, 0.07),
      new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0 }),
    );
    ln.visible = false;
    scene.add(ln);
    dashLines.push(ln);
  }

  // Players and ball.
  const playerMeshes = [];
  const ball = new THREE.Mesh(
    new THREE.SphereGeometry(BALL_R, 24, 18),
    new THREE.MeshLambertMaterial({ map: ballTexture() }),
  );
  ball.castShadow = true;
  scene.add(ball);
  // Rendered ball position: lags the game ball slightly while being dribbled
  // (natural trailing touch at the feet), snaps to it on shots/passes so
  // flight stays true. Visual only — game logic keeps the exact anchor.

  const raycaster = new THREE.Raycaster();
  const groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  const camTarget = new THREE.Vector3(0, 0, 0);
  const camPos = new THREE.Vector3(0, 30, 42);
  const ballVisual = new THREE.Vector3(0, BALL_R, 0);
  let ballSpinAxis = new THREE.Vector3(0, 1, 0);

  function resize() {
    const w = canvas.clientWidth || 1280;
    const h = canvas.clientHeight || 720;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  }
  window.addEventListener('resize', resize);
  resize();

  return {
    renderer,
    buildPlayers(players) {
      for (const p of players) {
        const mesh = makePlayerMesh(p.team, p.num, p.role);
        scene.add(mesh.group);
        playerMeshes.push(mesh);
      }
    },
    screenToGround(clientX, clientY) {
      const rect = canvas.getBoundingClientRect();
      const nx = ((clientX - rect.left) / rect.width) * 2 - 1;
      const ny = -((clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera({ x: nx, y: ny }, camera);
      const point = new THREE.Vector3();
      raycaster.ray.intersectPlane(groundPlane, point);
      return point ? { x: point.x, z: point.z } : null;
    },
    update(state, dt, time) {
      const b = state.ball;
      const speed = Math.hypot(b.vx, b.vz);
      // Visual dribble lag: only while a player has the ball at their feet
      // (slow ball, carrier within reach) does the rendered ball trail the
      // game ball; otherwise it snaps so shots and loose balls stay true.
      // Right after a receive the ball glides into the boot instead of
      // snapping to the anchor (visual only — game state keeps the exact
      // anchor, so goal parity is untouched).
      let dribbling = speed < 12;
      let receiving = false;
      if (dribbling) {
        let near = false;
        let nearestD = Infinity;
        let nearestP = null;
        for (const p of state.players) {
          const dx = p.x - b.x;
          const dz = p.z - b.z;
          const d2 = dx * dx + dz * dz;
          if (d2 < nearestD) { nearestD = d2; nearestP = p; }
        }
        if (nearestP && nearestD < 1.35 * 1.35) {
          near = true;
          receiving = nearestP.receiveAnim > 0.05;
        }
        dribbling = near;
      }
      if (dribbling) {
        const rate = receiving ? 9 : 25;
        const k = 1 - Math.exp(-rate * dt);
        ballVisual.x += (b.x - ballVisual.x) * k;
        ballVisual.y += (b.y - ballVisual.y) * k;
        ballVisual.z += (b.z - ballVisual.z) * k;
      } else {
        ballVisual.set(b.x, b.y, b.z);
      }
      ball.position.set(ballVisual.x, ballVisual.y, ballVisual.z);
      if (speed > 0.5) {
        ballSpinAxis.set(b.vz, 0, -b.vx).normalize();
        ball.rotateOnWorldAxis(ballSpinAxis, (speed * dt) / BALL_R);
      }

      // --- Ball trail: keep the last positions; ghosts fade with age and
      // only show while the ball is actually moving fast (shots/passes).
      trailHistory.unshift([b.x, b.y, b.z]);
      if (trailHistory.length > trailGhosts.length) trailHistory.pop();
      const showTrail = speed > 12;
      trailGhosts.forEach((ghost, i) => {
        const spot = trailHistory[i + 1];
        if (showTrail && spot) {
          ghost.visible = true;
          ghost.position.set(spot[0], spot[1], spot[2]);
          ghost.material.opacity = 0.34 * (1 - i / trailGhosts.length);
        } else {
          ghost.visible = false;
        }
      });

      // --- Confetti: fire once when the phase flips into 'goal', then a
      // second rain halfway through so the celebration never goes quiet.
      if (state.phase === 'goal' && this._lastPhase !== 'goal') {
        burstConfetti(state, true);
        confettiBursts = 1;
        confettiLife = 3.0;
      }
      this._lastPhase = state.phase;
      if (confetti.visible) {
        confettiLife -= dt;
        if (confettiLife < 1.6 && confettiBursts < 2) {
          burstConfetti(state, false);
          confettiBursts = 2;
          confettiLife = Math.max(confettiLife, 1.6);
        }
        for (let i = 0; i < CONFETTI_N; i += 1) {
          confettiVel[i * 3 + 1] -= 8 * dt;
          confettiPos[i * 3] += confettiVel[i * 3] * dt;
          confettiPos[i * 3 + 1] += confettiVel[i * 3 + 1] * dt;
          confettiPos[i * 3 + 2] += confettiVel[i * 3 + 2] * dt;
          if (confettiPos[i * 3 + 1] < 0.1) { confettiPos[i * 3 + 1] = 0.1; confettiVel[i * 3 + 1] *= -0.3; }
        }
        confettiGeo.attributes.position.needsUpdate = true;
        confetti.material.opacity = Math.max(0, Math.min(0.95, confettiLife / 1.2));
        if (confettiLife <= 0) confetti.visible = false;
      }

      // --- Crowd: gentle sway idle, big jumping cheer while state.crowd > 0.
      {
        const cheering = (state.crowd > 0 || state.phase === 'goal');
        const dummy = this._crowdDummy || (this._crowdDummy = new THREE.Object3D());
        for (let i = 0; i < crowdSpots.length; i += 1) {
          const spot = crowdSpots[i];
          if (cheering) {
            // During a goal the stands erupt: higher jumps, faster rhythm.
            const amp = state.phase === 'goal' ? 1.25 : 0.85;
            const freq = state.phase === 'goal' ? 10 : 8;
            dummy.position.set(spot.x, spot.y + Math.abs(Math.sin(time * freq + spot.phase)) * amp, spot.z);
            dummy.rotation.z = Math.sin(time * freq + spot.phase) * 0.14;
          } else {
            dummy.position.set(spot.x, spot.y + Math.sin(time * 2 + spot.phase) * 0.09, spot.z);
            dummy.rotation.z = Math.sin(time * 2 + spot.phase) * 0.05;
            // Occasional wave: a slow ripple travelling along the stands.
            dummy.position.y += Math.max(0, Math.sin(time * 1.2 + spot.x * 0.25)) * 0.18;
          }
          dummy.rotation.y = 0;
          dummy.scale.set(1, 1, 1);
          dummy.updateMatrix();
          crowd.setMatrixAt(i, dummy.matrix);
        }
        crowd.instanceMatrix.needsUpdate = true;
      }
      // The controlled blue player (for the shot wind-up pose below).
      const ctrlBlue = state.players.filter((q) => q.team === 'blue')[state.controlled];
      for (let i = 0; i < state.players.length; i += 1) {
        const p = state.players[i];
        const mesh = playerMeshes[i];
        if (!mesh) continue;
        mesh.group.position.set(p.x, 0, p.z);
        const moving = p.speed > 0.5;
        // Turn smoothly toward the facing direction (shortest angle), never
        // snapping — the body flows through the turn.
        const targetRot = Math.atan2(p.faceX, p.faceZ);
        let dRot = targetRot - mesh.group.rotation.y;
        while (dRot > Math.PI) dRot -= Math.PI * 2;
        while (dRot < -Math.PI) dRot += Math.PI * 2;
        mesh.group.rotation.y += dRot * (1 - Math.exp(-12 * dt));
        const swing = moving ? Math.sin(p.runPhase) * 0.7 : 0;
        mesh.legL.rotation.x = swing;
        mesh.legR.rotation.x = -swing;
        // Arms counter-swing the legs; raised in celebration.
        mesh.armL.rotation.x = -swing * 0.9;
        mesh.armR.rotation.x = swing * 0.9;
        // Lean into the run, a little more the faster the player goes.
        mesh.group.rotation.x = moving ? Math.min(p.speed * 0.012, 0.14) : 0;
        // Keeper dive (visual only): lean/roll sideways toward the ball and
        // lunge in that direction while p.dive counts down (0.45 s in game.js).
        mesh.group.rotation.z = 0;
        if (p.role === 'GK' && p.dive > 0) {
          const prog = 1 - p.dive / 0.45; // 0 at launch -> 1 at full stretch
          const stretch = Math.sin(Math.min(prog * 1.4, 1) * (Math.PI / 2));
          mesh.group.rotation.z = (p.diveDir || 1) * stretch * 1.15;
          mesh.group.position.z += (p.diveDir || 1) * stretch * 0.9;
          mesh.group.position.y = 0.25 * stretch;
          mesh.legL.rotation.x = 0.9 * stretch;
          mesh.legR.rotation.x = 0.9 * stretch;
          mesh.group.rotation.x = 0;
        }
        // Kick follow-through: the striking leg swings through and the body
        // leans into the shot, then settles back.
        if (p.kickAnim > 0) {
          const kp = 1 - p.kickAnim / 0.28;
          const thru = Math.sin(kp * Math.PI);
          mesh.legR.rotation.x = -1.5 * thru;
          mesh.armL.rotation.x = -0.7 * thru;
          mesh.armR.rotation.x = 0.7 * thru;
          mesh.group.rotation.x = Math.max(mesh.group.rotation.x, 0.18 * thru);
        }
        // Receive/trap: when a player first takes the ball, the front leg
        // reaches to meet it and the body leans in (visual only). The trigger
        // in game.js is identical for blue and red, so both teams receive
        // through exactly this same pose. Yields to a kick follow-through.
        if (p.receiveAnim > 0 && p.kickAnim <= 0) {
          const rp = 1 - p.receiveAnim / 0.25;
          const trap = Math.sin(rp * Math.PI);
          mesh.legR.rotation.x = -0.85 * trap;
          mesh.armL.rotation.x = -0.5 * trap;
          mesh.armR.rotation.x = -0.5 * trap;
          mesh.group.rotation.x = Math.max(mesh.group.rotation.x, 0.12 * trap);
        }
        // Gocek (dash): burst pose — the body leans hard into the burst,
        // legs drive and arms sweep back (visual only; the speed and the
        // beaten-defender stagger live in game.js). Yields to a kick
        // follow-through, like the receive pose does. Plus the burst
        // effects: an afterimage ghost at the player's spot and a dust
        // puff at the feet, so the dash is unmissable on screen.
        if (p.dashAnim > 0 && p.kickAnim <= 0) {
          const dp = 1 - p.dashAnim / 0.45;
          const burst = Math.sin(dp * Math.PI);
          mesh.legL.rotation.x = -1.2 * burst;
          mesh.legR.rotation.x = 1.2 * burst;
          mesh.armL.rotation.x = 0.9 * burst;
          mesh.armR.rotation.x = 0.9 * burst;
          mesh.group.rotation.x = Math.max(mesh.group.rotation.x, 0.45 * burst);
          const g = dashGhosts[dashGhostNext];
          dashGhostNext = (dashGhostNext + 1) % DASH_GHOST_N;
          g.mesh.visible = true;
          g.mesh.position.set(p.x, 0.95, p.z);
          g.mesh.rotation.y = mesh.group.rotation.y;
          g.life = 0.35;
          const d = dashDust[dashDustNext];
          dashDustNext = (dashDustNext + 1) % DASH_DUST_N;
          d.mesh.visible = true;
          d.mesh.position.set(p.x - p.faceX * 0.6, 0.15, p.z - p.faceZ * 0.6);
          d.vx = -p.faceX * 1.5;
          d.vy = 1.2;
          d.vz = -p.faceZ * 1.5;
          d.life = 0.5;
          d.mesh.scale.set(1, 1, 1);
        }
        // Shot wind-up while the controlled player charges (visual only):
        // the striking leg cocks back and the body leans back, so the blue
        // kick has the same anticipation the AI's instant kick gets from its
        // follow-through — no more kick out of nowhere.
        if (p === ctrlBlue && state.charge > 0.02 && state.phase === 'play' && p.kickAnim <= 0) {
          const ch = state.charge;
          mesh.legR.rotation.x = 0.9 * ch;
          mesh.armL.rotation.x = 0.5 * ch;
          mesh.armR.rotation.x = 0.5 * ch;
          mesh.group.rotation.x = -0.1 * ch;
        }
        if (p.celebrate > 0) {
          // Jump for joy, arms in the air.
          mesh.group.position.y = Math.abs(Math.sin(time * 6)) * 0.5;
          mesh.legL.rotation.x = 0.5;
          mesh.legR.rotation.x = -0.5;
          mesh.armL.rotation.x = -2.6;
          mesh.armR.rotation.x = -2.6;
          mesh.group.rotation.x = 0;
        } else {
          mesh.group.position.y = moving ? Math.abs(Math.sin(p.runPhase)) * 0.08 : 0;
        }
        // Ring under the controlled player so the eye finds them.
        mesh.body.material.emissive = new THREE.Color(0x000000);
      }
      // --- Gocek burst effects: fade the afterimages and dust, and lay
      // speed lines behind whoever is dashing right now.
      for (const g of dashGhosts) {
        if (g.life > 0) {
          g.life -= dt;
          g.mesh.material.opacity = Math.max(0, (g.life / 0.35) * 0.5);
          if (g.life <= 0) g.mesh.visible = false;
        }
      }
      for (const d of dashDust) {
        if (d.life > 0) {
          d.life -= dt;
          d.mesh.position.x += d.vx * dt;
          d.mesh.position.y += d.vy * dt;
          d.mesh.position.z += d.vz * dt;
          d.mesh.material.opacity = Math.max(0, (d.life / 0.5) * 0.6);
          const s = 1 + (0.5 - d.life) * 1.6;
          d.mesh.scale.set(s, s, s);
          if (d.life <= 0) d.mesh.visible = false;
        }
      }
      let dasher = null;
      for (const p of state.players) {
        if (p.dashAnim > 0.02) { dasher = p; break; }
      }
      dashLines.forEach((ln, i) => {
        if (dasher) {
          const lat = (i - 1) * 0.7;
          const px = -dasher.faceZ;
          const pz = dasher.faceX;
          ln.visible = true;
          ln.position.set(
            dasher.x - dasher.faceX * (1.6 + i * 0.9) + px * lat,
            0.9 + i * 0.35,
            dasher.z - dasher.faceZ * (1.6 + i * 0.9) + pz * lat,
          );
          ln.rotation.y = Math.atan2(-dasher.faceZ, dasher.faceX);
          ln.material.opacity = 0.55 * (dasher.dashAnim / 0.45);
          ln.scale.x = 0.6 + 0.4 * (dasher.dashAnim / 0.45);
        } else {
          ln.visible = false;
        }
      });
      // Highlight the controlled blue player with a small ring.
      if (!this._ring) {
        this._ring = new THREE.Mesh(
          new THREE.RingGeometry(0.95, 1.15, 32),
          new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.85, side: THREE.DoubleSide }),
        );
        this._ring.rotation.x = -Math.PI / 2;
        this._ring.position.y = 0.03;
        scene.add(this._ring);
      }
      const blues = state.players.filter((p) => p.team === 'blue');
      const ctrl = blues[state.controlled];
      if (ctrl && state.phase === 'play') {
        this._ring.visible = true;
        this._ring.position.x = ctrl.x;
        this._ring.position.z = ctrl.z;
      } else {
        this._ring.visible = false;
      }

      // Camera: slow orbit on the title screen, broadcast follow in play.
      let desiredPos;
      let desiredTarget;
      if (state.phase === 'title') {
        const a = time * 0.12;
        desiredPos = new THREE.Vector3(Math.cos(a) * 42, 24, Math.sin(a) * 42);
        desiredTarget = new THREE.Vector3(0, 0, 0);
      } else if (state.phase === 'goal') {
        desiredPos = new THREE.Vector3(b.x * 0.7, 13, 20);
        desiredTarget = new THREE.Vector3(b.x, 1, b.z);
      } else {
        desiredPos = new THREE.Vector3(b.x * 0.45, 30, 40);
        desiredTarget = new THREE.Vector3(b.x * 0.5, 0, b.z * 0.35);
      }
      // Punch in faster on a goal so the celebration fills the frame.
      const rate = state.phase === 'goal' ? 4.5 : 2.5;
      const k = 1 - Math.exp(-rate * dt);
      camPos.lerp(desiredPos, k);
      camTarget.lerp(desiredTarget, k);
      camera.position.copy(camPos);
      camera.lookAt(camTarget);

      renderer.render(scene, camera);
    },
  };
}
