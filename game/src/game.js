// Pure simulation for Goal Rush 3D: pitch physics, players, AI, goals and the match
// clock. No rendering here — world.js paints this state with Three.js.
// Field: x = length (goals at x = +/-30), z = width (sidelines at z = +/-20).
// Blue (player team) attacks the +x goal; red (AI) attacks the -x goal.
import { createRandom } from './random.js';

export const STEP = 1 / 60;
export const MATCH_SECONDS = 120; // 2:00, or first to 3 goals
export const WIN_GOALS = 3;
export const FIELD = { length: 60, width: 40, goalWidth: 10, goalHeight: 2.6, goalDepth: 3.2 };
export const BALL_R = 0.55;
export const PLAYER_SPEED = 11;

export const EVENT_NONE = 0;
export const EVENT_KICK = 1;
export const EVENT_GOAL = 2;
export const EVENT_FULLTIME = 4;
export const EVENT_POST = 8;
export const EVENT_WHISTLE = 16;
export const EVENT_PASS = 32;

const PLAYER_R = 0.7;
const DRIBBLE_DIST = 1.35;
const KICK_DIST = 1.9;
const GRAVITY = 24;
const GOAL_X = FIELD.length / 2; // 30
const HALF_W = FIELD.width / 2; // 20
const GOAL_HALF = FIELD.goalWidth / 2; // 5

// Balance (round 6): the round 5 autopilot (blue 17-4, 75% possession)
// measured an OPTIMAL blue that drives every player perfectly — but a
// human only controls ONE blue player and the AI teammates did the rest.
// In real play blue still lost the ball within ~15 s and red walked from
// kickoff to the box. So: the press is a team effort (any blue counts for
// pressure/fumble, helpers run at full speed and share the tackle window,
// a second helper joins deep in blue's half, defenders drop goal-side),
// the red carrier is slower under a double press, and blue keeps the ball
// longer after a steal (1.6 s). Red still attacks and scores sometimes.
const STEAL_DIST = 1.9; // controlled blue's tackle window (vs 1.35 for everyone)
const TRAP_SPEED = 12; // a new owner can only trap a ball slower than a shot (13+)
const PRESS_DIST = 2.6; // a red carrier slows + may fumble/pass when blue is this close
const FUMBLE_RATE = 0.4; // per second, a pressed red carrier loses the ball
const RED_PASS_RATE = 0.9; // per second, a pressed red carrier offloads it
const RED_DRIBBLE_MUL = 1.0; // a red carrier dribbles at full running speed
const RED_CHASE_BLUE_MUL = 0.85; // red chases a blue carrier a touch slower
const PRESS_SLOW_MUL = 0.85; // a pressed red carrier slows further
const DOUBLE_PRESS_MUL = 0.95; // a carrier pressed by 2+ blues slows further still
const HELPER_STEAL_DIST = 1.6; // pressing helpers' tackle window (between 1.35 and 1.9)
const BLUE_HELPER_MUL = 0.95; // nearest blue outfielder helps press, near full speed
const BLUE_HELPER2_MUL = 0.85; // second presser, when red is deep in blue's half
const BLUE_PROTECT = 1.2; // seconds after a blue steal during which red can't take it
const DASH_TIME = 0.45; // gocek burst length (s)
const DASH_CD = 1.4; // gocek cooldown (s) so it can't be spammed
const DASH_SPEED = 2.0; // gocek burst speed (x PLAYER_SPEED)
const DASH_BEAT_DIST = 2.6; // reds this close to the dasher get staggered
const STAGGER_TIME = 0.6; // how long a beaten defender is slowed
const STAGGER_MUL = 0.45; // a staggered defender's speed multiplier

function dist(ax, az, bx, bz) {
  return Math.hypot(ax - bx, az - bz);
}
function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

// Home (formation) spots. Blue defends -x, red defends +x.
const FORMATION = {
  blue: [
    { role: 'GK', x: -27, z: 0, num: 1 },
    { role: 'DF', x: -17, z: -11, num: 2 },
    { role: 'DF', x: -17, z: 11, num: 3 },
    { role: 'MF', x: -7, z: 0, num: 8 },
    { role: 'FW', x: -2, z: 0, num: 9 },
  ],
  red: [
    { role: 'GK', x: 27, z: 0, num: 1 },
    { role: 'DF', x: 17, z: -11, num: 4 },
    { role: 'DF', x: 17, z: 11, num: 5 },
    { role: 'MF', x: 7, z: 0, num: 7 },
    { role: 'FW', x: 2, z: 0, num: 10 },
  ],
};

export function createGame(seed) {
  const rng = createRandom(seed);
  const state = {
    rng,
    phase: 'title', // title | play | goal | fulltime
    clock: MATCH_SECONDS,
    score: { blue: 0, red: 0 },
    ball: { x: 0, y: BALL_R, z: 0, vx: 0, vy: 0, vz: 0, lastTouch: null, lastTouchPlayer: null },
    players: [],
    controlled: 4, // index into players (blue FW by default)
    charge: 0, // 0..1 while Space is held near the ball
    celebrate: 0,
    scorer: null,
    scorerNum: null, // shirt number of the goal scorer (banner + confetti)
    scorerRole: null, // GK | DF | MF | FW of the scorer
    crowd: 0, // seconds of crowd cheering left (drives the stands in world.js)
    kickoffTeam: 'blue',
    kickCooldown: 0,
    lastOwnerIdx: -1, // index into players of the last dribble owner (visual only)
    blueProtect: 0, // seconds left of the no-steal window after a blue steal
    stats: { fumbles: 0, redPasses: 0, blueSteals: 0, dashes: 0 }, // balance counters
    result: '',
  };
  for (const team of ['blue', 'red']) {
    for (const spot of FORMATION[team]) {
      state.players.push({
        team, role: spot.role, num: spot.num,
        homeX: spot.x, homeZ: spot.z,
        x: spot.x, z: spot.z, vx: 0, vz: 0,
        faceX: team === 'blue' ? 1 : -1, faceZ: 0,
        runPhase: rng() * 6.28, speed: 0, celebrate: 0,
        dive: 0, diveDir: 0, // keeper dive animation state (visual only)
        kickAnim: 0, // follow-through swing after a kick (visual only, world.js)
        receiveAnim: 0, // trap/receive animation on first taking the ball (visual only, world.js)
        dashT: 0, dashCd: 0, // gocek burst timer + cooldown (seconds)
        dashDirX: 1, dashDirZ: 0, // committed gocek direction
        dashAnim: 0, // gocek burst pose (visual only, world.js)
        stagger: 0, // beaten-defender slow timer (seconds)
        readErr: 0, // keeper's misread of the current shot (drawn once per shot)
        wasClosing: false, // keeper was tracking a fast closing ball last step
      });
    }
  }
  return state;
}

export function resetPositions(state, kickoffTeam) {
  state.kickoffTeam = kickoffTeam;
  for (const p of state.players) {
    p.x = p.homeX;
    p.z = p.homeZ;
    p.vx = 0;
    p.vz = 0;
    p.faceX = p.team === 'blue' ? 1 : -1;
    p.faceZ = 0;
    p.celebrate = 0;
    p.dive = 0;
    p.diveDir = 0;
    p.kickAnim = 0;
    p.receiveAnim = 0;
    p.dashT = 0;
    p.dashCd = 0;
    p.dashDirX = 1;
    p.dashDirZ = 0;
    p.dashAnim = 0;
    p.stagger = 0;
    p.readErr = 0;
    p.wasClosing = false;
  }
  // Kickoff taker stands on the ball, so the kicking team starts in possession.
  const taker = state.players.find((p) => p.team === kickoffTeam && p.role === 'FW');
  taker.x = kickoffTeam === 'blue' ? -0.9 : 0.9;
  taker.z = 0;
  state.ball.x = 0;
  state.ball.y = BALL_R;
  state.ball.z = 0;
  state.ball.vx = 0;
  state.ball.vy = 0;
  state.ball.vz = 0;
  state.ball.lastTouch = null;
  state.ball.lastTouchPlayer = null;
  state.kickCooldown = 0;
  state.lastOwnerIdx = -1;
  state.blueProtect = 0;
  state.charge = 0;
}

export function startMatch(state) {
  state.score.blue = 0;
  state.score.red = 0;
  state.clock = MATCH_SECONDS;
  state.scorer = null;
  state.scorerNum = null;
  state.scorerRole = null;
  state.result = '';
  state.crowd = 0;
  state.blueProtect = 0;
  state.stats = { fumbles: 0, redPasses: 0, blueSteals: 0, dashes: 0 };
  resetPositions(state, 'blue');
  state.phase = 'play';
}

function endMatch(state) {
  state.phase = 'fulltime';
  const b = state.score.blue;
  const r = state.score.red;
  state.result = b > r ? 'BIRU FC WIN!' : r > b ? 'MERAH UTD WIN!' : 'DRAW!';
}

function doGoal(state, team) {
  state.score[team] += 1;
  state.scorer = team;
  // Who scored, for the banner: the player who last touched the ball, when
  // they are on the scoring team (a ball that flies in untouched has none).
  const hero = state.ball.lastTouchPlayer;
  state.scorerNum = hero && hero.team === team ? hero.num : null;
  state.scorerRole = hero && hero.team === team ? hero.role : null;
  state.phase = 'goal';
  state.celebrate = 2.8;
  state.crowd = 2.8; // stands erupt for the whole celebration window
  state.charge = 0;
  for (const p of state.players) p.celebrate = p.team === team ? 2.8 : 0;
}

function kickBall(state, fromX, fromZ, targetX, targetZ, power, lift, player) {
  const b = state.ball;
  const dx = targetX - fromX;
  const dz = targetZ - fromZ;
  const d = Math.hypot(dx, dz) || 1;
  const speed = 13 + power * 17;
  b.vx = (dx / d) * speed;
  b.vz = (dz / d) * speed;
  b.vy = lift * (0.5 + power);
  if (player) {
    b.lastTouch = player.team;
    b.lastTouchPlayer = { team: player.team, num: player.num, role: player.role };
    player.kickAnim = 0.28; // follow-through swing (visual only, world.js)
  }
  state.kickCooldown = 0.3;
}

// Steer a player toward (tx, tz) with acceleration; returns nothing.
// A staggered (beaten) defender moves at STAGGER_MUL speed.
function moveToward(p, tx, tz, dt, maxSpeed) {
  if (p.stagger > 0) maxSpeed *= STAGGER_MUL;
  const dx = tx - p.x;
  const dz = tz - p.z;
  const d = Math.hypot(dx, dz);
  const want = d > 0.4 ? maxSpeed : maxSpeed * (d / 0.4);
  const ax = d > 0.01 ? (dx / d) * want : 0;
  const az = d > 0.01 ? (dz / d) * want : 0;
  const k = 1 - Math.exp(-8 * dt);
  p.vx += (ax - p.vx) * k;
  p.vz += (az - p.vz) * k;
  p.x += p.vx * dt;
  p.z += p.vz * dt;
  p.x = clamp(p.x, -29.4, 29.4);
  p.z = clamp(p.z, -19.4, 19.4);
  p.speed = Math.hypot(p.vx, p.vz);
  if (p.speed > 0.5) {
    p.faceX = p.vx / p.speed;
    p.faceZ = p.vz / p.speed;
    p.runPhase += p.speed * dt * 1.9;
  }
}

function goalkeeperAI(state, p, dt) {
  const b = state.ball;
  const ownGoalX = p.team === 'blue' ? -GOAL_X : GOAL_X;
  const dir = p.team === 'blue' ? 1 : -1;
  // Stay on the goal line, tracking the ball's z (and where a shot is heading);
  // charge out when the ball is close.
  const ballDist = dist(p.x, p.z, b.x, b.z);
  const ballSpeed = Math.hypot(b.vx, b.vz);
  const closing = (p.team === 'blue' ? b.vx < -3 : b.vx > 3) && Math.abs(b.x - ownGoalX) < 14;
  // One misread per shot: the keeper's error is drawn when a fast ball
  // first starts closing in, then held for the whole flight. Re-drawing
  // it every step averaged the noise out and made the keeper track the
  // true crossing point almost perfectly (measured: 200/200 central
  // shots saved even with a ±2 error).
  if (closing && ballSpeed > 8) {
    if (!p.wasClosing) {
      p.readErr = (state.rng() - 0.5) * 4;
      p.wasClosing = true;
    }
  } else {
    p.wasClosing = false;
  }
  // Dive cue (visual only — the save itself is unchanged): a fast ball heading
  // for the goal inside ~12 units commits the keeper to a dive toward the
  // ball's z. Refreshed while the threat lasts, decays in step().
  if (closing && ballSpeed > 8 && ballDist < 13 && p.dive <= 0) {
    p.dive = 0.45;
    p.diveDir = b.z >= p.z ? 1 : -1;
    if (Math.abs(b.vz) > 4) p.diveDir = b.vz > 0 ? 1 : -1;
  }
  // The player's keeper is a touch quicker — a small, fair edge for the human.
  const trackSpeed = p.team === 'blue' ? PLAYER_SPEED * 0.72 : PLAYER_SPEED * 0.55;
  const chargeSpeed = p.team === 'blue' ? PLAYER_SPEED * 0.9 : PLAYER_SPEED * 0.7;
  // Charge out only for slow balls the keeper can actually reach; a fast shot is
  // cut off at the goal line instead of chased from behind.
  if (ballDist < 8 && ballSpeed < 7 && Math.abs(b.x - ownGoalX) < 13) {
    moveToward(p, b.x, b.z, dt, chargeSpeed);
  } else {
    const gx = ownGoalX + dir * 1.6;
    let gz = clamp(b.z * 0.55, -6, 6);
    if (closing) {
      const t = Math.abs(b.x - ownGoalX) / Math.max(Math.abs(b.vx), 1);
      // Imperfect reading of the shot: the keeper is a step or two off, so
      // a well-placed shot can beat them — a shot straight at the keeper
      // still gets saved. And a fast shot gives the keeper less time to
      // get across: they can only shuffle at 80% of tracking speed toward
      // the predicted spot.
      gz = clamp(b.z + b.vz * t + p.readErr, -6.5, 6.5);
    }
    const closeFast = closing && ballSpeed > 15;
    // A fast shot gives the keeper little time to get across: they can
    // only shuffle at 80% of tracking speed toward the predicted spot,
    // so a well-placed shot into the corner can beat them while a shot
    // straight at the keeper still gets saved.
    const closeSpeed = closeFast ? trackSpeed * 0.8 : chargeSpeed;
    moveToward(p, gx, gz, dt, closing ? closeSpeed : trackSpeed);
  }
  // Clear the ball if it reaches the keeper — but only a ball the keeper
  // can actually catch. The old check had no speed gate, so the keeper
  // "caught" 28-speed shots out of the air (measured: 200/200 central
  // shots from 15 out saved, 0 goals — shooting was pointless). A fast
  // shot can only be blocked by the keeper's body (the pusher rule), not
  // caught, like every other player (TRAP_SPEED gate in step()).
  if (ballDist < DRIBBLE_DIST && ballSpeed < TRAP_SPEED && state.kickCooldown <= 0) {
    const upX = p.team === 'blue' ? 18 : -18;
    kickBall(state, p.x, p.z, upX, (state.rng() - 0.5) * 20, 0.75, 2.2, p);
    state.ball.lastTouch = p.team;
  }
}

function fieldPlayerAI(state, p, dt, chaser, speedMul = 1) {
  const b = state.ball;
  const rng = state.rng;
  const attackX = p.team === 'blue' ? GOAL_X : -GOAL_X;
  // How close the nearest blue player is — the press that slows a red
  // carrier and can force a fumble or an offload. Round 5 only counted the
  // human-controlled player, so a red carrier strolled past the AI
  // teammates untouched; the press is a team effort now.
  let pressD = Infinity;
  let pressers = 0;
  for (const q of state.players) {
    if (q.team !== 'blue') continue;
    const dq = dist(p.x, p.z, q.x, q.z);
    if (dq < pressD) pressD = dq;
    if (dq < PRESS_DIST) pressers += 1;
  }
  const ownerTeam = state.lastOwnerIdx >= 0 ? state.players[state.lastOwnerIdx].team : null;
  if (chaser) {
    // Chase the ball, lead it slightly; once on it, dribble toward the goal
    // instead of standing still on top of it. "Has the ball" means actually
    // owning it — the old proximity check made the chaser dribble toward the
    // goal whenever it got NEAR the ball, even when the opponent owned it,
    // so it oscillated around the ball instead of tackling it (measured: a
    // red chaser parked ~1.3 away from a blue carrier forever).
    const hasBall = state.lastOwnerIdx >= 0 && state.players[state.lastOwnerIdx] === p;
    // A carrier dribbles a touch slower than they run, slower still when
    // pressed, and a red chaser closes on a blue carrier a touch slower —
    // so the human can actually catch up, keep the ball and get away.
    let mul = speedMul;
    if (p.team === 'red') {
      if (hasBall) mul *= RED_DRIBBLE_MUL;
      if (hasBall && pressD < PRESS_DIST) mul *= PRESS_SLOW_MUL;
      if (hasBall && pressers >= 2) mul *= DOUBLE_PRESS_MUL;
      if (!hasBall && ownerTeam === 'blue') mul *= RED_CHASE_BLUE_MUL;
    }
    if (hasBall) {
      const dx = attackX - b.x;
      const dz = 0 - b.z;
      const dl = Math.hypot(dx, dz) || 1;
      moveToward(p, b.x + (dx / dl) * 3, b.z + (dz / dl) * 3, dt, PLAYER_SPEED * mul);
    } else {
      moveToward(p, b.x + b.vx * 0.15, b.z + b.vz * 0.15, dt, PLAYER_SPEED * mul);
    }
    // With the ball: dribble at goal, shoot when in range.
    if (dist(p.x, p.z, b.x, b.z) < DRIBBLE_DIST && state.kickCooldown <= 0) {
      const goalDist = dist(b.x, b.z, attackX, 0);
      if (goalDist < 22) {
        const aimZ = (rng() - 0.5) * 9;
        kickBall(state, p.x, p.z, attackX, aimZ, 0.65 + rng() * 0.35, 2.6, p);
        state.ball.lastTouch = p.team;
      } else {
        p.faceX = attackX > 0 ? 1 : -1;
        p.faceZ = 0;
      }
      // A pressed red carrier far from goal offloads instead of dribbling
      // into the press — and the pass is imperfect, so blue can intercept it.
      if (p.team === 'red' && goalDist > 22 && pressD < PRESS_DIST && state.rng() < RED_PASS_RATE * dt) {
        let mate = null;
        let best = -Infinity;
        for (const q of state.players) {
          if (q.team !== 'red' || q === p || q.role === 'GK') continue;
          const s = (q.x - p.x) * (attackX > 0 ? 1 : -1) * 0.1 - dist(q.x, q.z, p.x, p.z) * 0.05 + state.rng();
          if (s > best) { best = s; mate = q; }
        }
        if (mate) {
          kickBall(state, p.x, p.z, mate.x + (state.rng() - 0.5) * 4, mate.z + (state.rng() - 0.5) * 4, 0.35, 0.8, p);
          state.ball.lastTouch = 'red';
          state.stats.redPasses += 1;
        }
      }
    }
    return;
  }
  // Support: hold a formation spot pulled toward the ball.
  const pull = 0.3;
  let tx = p.homeX + (b.x - p.homeX) * pull;
  let tz = p.homeZ + (b.z - p.homeZ) * pull * 1.4;
  if (p.team === 'red' && b.x < 5) {
    // Red attackers spread wide when attacking (ball in/near blue's half),
    // stretching the defence instead of bunching centrally.
    tz = clamp(p.homeZ * 1.45 + (b.z - p.homeZ) * pull, -18, 18);
    tx = clamp(tx - 2, -28, 28);
  } else if (p.team === 'blue' && p.role === 'DF' && ownerTeam === 'red') {
    // Defenders drop goal-side when red attacks: stand between the ball
    // and the blue goal instead of holding a formation spot, so a red
    // carrier meets a defensive line instead of empty space.
    tx = clamp(b.x - 7, -28, -6);
    tz = clamp(b.z * 0.7 + p.homeZ * 0.3, -16, 16);
  } else if (p.team === 'blue' && p.role !== 'DF' && b.x > -5) {
    // Uncontrolled blue outfielders make a supporting run into open space:
    // push upfield into their own lane (opposite side from the ball carrier's
    // lane when possible) instead of collapsing onto the ball.
    const lane = p.homeZ >= 0 ? 1 : -1;
    tx = clamp(b.x + 5 + (p.role === 'FW' ? 3 : 0), -24, 24);
    tz = clamp(lane * 11 + b.z * 0.2, -18, 18);
  }
  moveToward(p, clamp(tx, -28, 28), clamp(tz, -18, 18), dt, PLAYER_SPEED * 0.75 * speedMul);
}

function stepBall(state, dt) {
  const b = state.ball;
  // Friction on the ground, air drag otherwise.
  const drag = b.y <= BALL_R + 0.02 ? 0.9 : 0.12;
  const f = Math.exp(-drag * dt);
  b.vx *= f;
  b.vz *= f;
  b.vy -= GRAVITY * dt;
  b.x += b.vx * dt;
  b.z += b.vz * dt;
  b.y += b.vy * dt;
  if (b.y < BALL_R) {
    b.y = BALL_R;
    if (b.vy < -1) b.vy = -b.vy * 0.45;
    else b.vy = 0;
  }
  // Sidelines bounce.
  if (b.z > HALF_W - BALL_R) { b.z = HALF_W - BALL_R; b.vz = -Math.abs(b.vz) * 0.55; }
  if (b.z < -HALF_W + BALL_R) { b.z = -HALF_W + BALL_R; b.vz = Math.abs(b.vz) * 0.55; }
  // Goal posts (at x = +/-30, z = +/-5): reflect the ball.
  for (const px of [-GOAL_X, GOAL_X]) {
    for (const pz of [-GOAL_HALF, GOAL_HALF]) {
      const d = dist(b.x, b.z, px, pz);
      if (d < BALL_R + 0.15 && b.y < FIELD.goalHeight + 0.2) {
        const nx = (b.x - px) / (d || 1);
        const nz = (b.z - pz) / (d || 1);
        const dot = b.vx * nx + b.vz * nz;
        if (dot < 0) {
          b.vx -= 2 * dot * nx;
          b.vz -= 2 * dot * nz;
          b.vx *= 0.7;
          b.vz *= 0.7;
          return EVENT_POST;
        }
      }
    }
  }
  // Goal line: in the mouth the ball flies into the net; outside it bounces.
  const inMouth = Math.abs(b.z) < GOAL_HALF - 0.2 && b.y < FIELD.goalHeight;
  if (b.x > GOAL_X - BALL_R) {
    if (inMouth) {
      if (b.x > GOAL_X + FIELD.goalDepth - BALL_R) {
        b.x = GOAL_X + FIELD.goalDepth - BALL_R;
        b.vx = -Math.abs(b.vx) * 0.3;
        b.vz *= 0.5;
      }
    } else {
      b.x = GOAL_X - BALL_R;
      b.vx = -Math.abs(b.vx) * 0.55;
    }
  }
  if (b.x < -GOAL_X + BALL_R) {
    if (inMouth) {
      if (b.x < -GOAL_X - FIELD.goalDepth + BALL_R) {
        b.x = -GOAL_X - FIELD.goalDepth + BALL_R;
        b.vx = Math.abs(b.vx) * 0.3;
        b.vz *= 0.5;
      }
    } else {
      b.x = -GOAL_X + BALL_R;
      b.vx = Math.abs(b.vx) * 0.55;
    }
  }
  return EVENT_NONE;
}

// input: { mx, mz, charging, shootPower (0 = none), pass (bool), click {x,z} | null,
//   sprint (bool), dash (bool) }
// shootPower is set on Space release (0.15..1); pass on a quick Space tap;
// click is a one-frame mouse shot toward the ground point. sprint (Shift key
// or touch O button, held) multiplies the controlled player's speed while
// held. dash (quick Shift tap or quick O tap, one frame) is the gocek burst:
// 0.45 s at double speed with a 1.4 s cooldown.
export function step(state, input, dt) {
  let events = EVENT_NONE;
  if (state.phase === 'goal') {
    state.celebrate -= dt;
    if (state.crowd > 0) state.crowd -= dt;
    for (const p of state.players) {
      if (p.celebrate > 0) p.celebrate -= dt;
      if (p.dive > 0) p.dive -= dt;
      if (p.kickAnim > 0) p.kickAnim -= dt;
      if (p.receiveAnim > 0) p.receiveAnim -= dt;
      if (p.dashT > 0) p.dashT -= dt;
      if (p.dashCd > 0) p.dashCd -= dt;
      if (p.dashAnim > 0) p.dashAnim -= dt;
      if (p.stagger > 0) p.stagger -= dt;
    }
    events |= stepBall(state, dt);
    if (state.celebrate <= 0) {
      if (state.score.blue >= WIN_GOALS || state.score.red >= WIN_GOALS || state.clock <= 0) {
        endMatch(state);
        events |= EVENT_FULLTIME | EVENT_WHISTLE;
      } else {
        resetPositions(state, state.scorer === 'blue' ? 'red' : 'blue');
        state.phase = 'play';
      }
    }
    return events;
  }
  if (state.phase !== 'play') return events;

  state.clock -= dt;
  if (state.crowd > 0) state.crowd -= dt;
  if (state.blueProtect > 0) state.blueProtect -= dt;
  for (const p of state.players) {
    if (p.dive > 0) p.dive -= dt;
    if (p.kickAnim > 0) p.kickAnim -= dt;
    if (p.receiveAnim > 0) p.receiveAnim -= dt;
    if (p.dashT > 0) p.dashT -= dt;
    if (p.dashCd > 0) p.dashCd -= dt;
    if (p.dashAnim > 0) p.dashAnim -= dt;
    if (p.stagger > 0) p.stagger -= dt;
  }
  if (state.clock <= 0) {
    state.clock = 0;
    endMatch(state);
    return events | EVENT_FULLTIME | EVENT_WHISTLE;
  }
  if (state.kickCooldown > 0) state.kickCooldown -= dt;

  const b = state.ball;
  const blues = state.players.filter((p) => p.team === 'blue');
  const reds = state.players.filter((p) => p.team === 'red');

  // Auto-switch: control the blue player nearest the ball (with a little stickiness).
  let nearest = state.controlled;
  let nearestD = dist(blues[state.controlled].x, blues[state.controlled].z, b.x, b.z);
  for (let i = 0; i < blues.length; i += 1) {
    const d = dist(blues[i].x, blues[i].z, b.x, b.z);
    if (d < nearestD - 1.2) { nearestD = d; nearest = i; }
  }
  state.controlled = nearest;
  const controlled = blues[nearest];

  // Controlled player runs with the input direction.
  const mLen = Math.hypot(input.mx, input.mz) || 1;
  const mx = input.mx / mLen;
  const mz = input.mz / mLen;
  const moving = Math.hypot(input.mx, input.mz) > 0.05;
  // Gocek (dash): a short burst at double speed in the input direction
  // (or the facing direction from a standstill), with a cooldown so it
  // can't be spammed. Nearby red defenders are beaten — staggered briefly
  // so the burst actually gets past them instead of into them.
  if (input.dash && controlled.dashCd <= 0) {
    controlled.dashT = DASH_TIME;
    controlled.dashCd = DASH_CD;
    controlled.dashAnim = DASH_TIME;
    state.stats.dashes += 1;
    controlled.dashDirX = moving ? mx : controlled.faceX;
    controlled.dashDirZ = moving ? mz : controlled.faceZ;
    for (const q of reds) {
      if (dist(q.x, q.z, controlled.x, controlled.z) < DASH_BEAT_DIST) q.stagger = STAGGER_TIME;
    }
  }
  const dashing = controlled.dashT > 0;
  const speed = dashing ? PLAYER_SPEED * DASH_SPEED : input.sprint ? PLAYER_SPEED * 1.45 : PLAYER_SPEED;
  if (moving || dashing) {
    // A dash commits to its stored direction; normal running steers freely.
    const ex = dashing ? controlled.dashDirX : mx;
    const ez = dashing ? controlled.dashDirZ : mz;
    if (dashing) {
      // Full burst speed at once — easing in would eat the whole 0.45 s.
      controlled.vx = ex * speed;
      controlled.vz = ez * speed;
    } else {
      controlled.vx += (ex * speed - controlled.vx) * (1 - Math.exp(-10 * dt));
      controlled.vz += (ez * speed - controlled.vz) * (1 - Math.exp(-10 * dt));
    }
    controlled.x += controlled.vx * dt;
    controlled.z += controlled.vz * dt;
    controlled.x = clamp(controlled.x, -29.4, 29.4);
    controlled.z = clamp(controlled.z, -19.4, 19.4);
    controlled.speed = Math.hypot(controlled.vx, controlled.vz);
    if (controlled.speed > 0.5) {
      controlled.faceX = controlled.vx / controlled.speed;
      controlled.faceZ = controlled.vz / controlled.speed;
    }
    controlled.runPhase += controlled.speed * dt * 1.9;
  } else {
    controlled.vx *= Math.exp(-8 * dt);
    controlled.vz *= Math.exp(-8 * dt);
    controlled.x += controlled.vx * dt;
    controlled.z += controlled.vz * dt;
    controlled.speed = Math.hypot(controlled.vx, controlled.vz);
  }

  // Other blue players: the nearest outfielder helps press when red has the
  // ball — the human is the main defender, but the team no longer stands
  // and watches a red carrier stroll through midfield. A second presser
  // joins when red is deep in blue's half (ball x < -8), so the carrier
  // faces 2v1 instead of an open runway. Helpers get a mid-size tackle
  // window (1.6): a helper that can only take the ball at 1.35 while the
  // carrier runs at ~10 is decoration, not defence — but a full 1.9 window
  // for two pressers made red unable to keep the ball at all (first round
  // 6 tuning: optimal red 0 goals, human-like blue 85% possession).
  const ownerTeamNow = state.lastOwnerIdx >= 0 ? state.players[state.lastOwnerIdx].team : null;
  const redHasBall = ownerTeamNow === 'red' || (ownerTeamNow === null && state.ball.lastTouch === 'red');
  const helpers = [];
  if (redHasBall) {
    const want = b.x < -8 ? 2 : 1;
    const cands = blues
      .map((p, i) => ({ p, i, d: dist(p.x, p.z, b.x, b.z) }))
      .filter((c) => c.i !== nearest && c.p.role !== 'GK')
      .sort((a, b2) => a.d - b2.d);
    for (let k = 0; k < Math.min(want, cands.length); k += 1) helpers.push(cands[k].p);
  }
  const helperSet = new Set(helpers);
  for (let i = 0; i < blues.length; i += 1) {
    if (i === nearest) continue;
    const p = blues[i];
    if (p.role === 'GK') goalkeeperAI(state, p, dt);
    else if (helperSet.has(p)) fieldPlayerAI(state, p, dt, true, p === helpers[0] ? BLUE_HELPER_MUL : BLUE_HELPER2_MUL);
    else fieldPlayerAI(state, p, dt, false);
  }

  // Red AI: nearest outfield red chases; keeper guards; the rest support.
  let chaser = null;
  let chaserD = Infinity;
  for (const p of reds) {
    if (p.role === 'GK') continue;
    const d = dist(p.x, p.z, b.x, b.z);
    if (d < chaserD) { chaserD = d; chaser = p; }
  }
  for (const p of reds) {
    if (p.role === 'GK') goalkeeperAI(state, p, dt);
    else fieldPlayerAI(state, p, dt, p === chaser);
  }

  // Dribbling: the closest player to a slow ball carries it on their boot.
  // Ownership rules (round 5, extended in round 6):
  // - The controlled blue player — and the pressing helpers — have a bigger
  //   tackle window (STEAL_DIST).
  // - A new owner can only trap a ball slower than a shot (TRAP_SPEED), so
  //   shots and hard passes can't be caught out of the air — but a dribbled
  //   ball can be tackled, because it moves at carrier speed, not shot speed.
  // - The current owner keeps a dribbled ball at ANY speed: sprinting used
  //   to push-dribble the ball away from its own carrier (measured: the
  //   sprinting autopilot's blue possession collapsed 64% -> 9%), because
  //   the old <7 gate dropped ownership the moment the carrier ran fast.
  // - Right after blue wins the ball from red, red can't take it back for
  //   BLUE_PROTECT seconds — blue gets a real chance to keep it.
  const ballSpeed = Math.hypot(b.vx, b.vz);
  const prevOwnerTeam = state.lastOwnerIdx >= 0 ? state.players[state.lastOwnerIdx].team : null;
  const prevOwner = state.lastOwnerIdx >= 0 ? state.players[state.lastOwnerIdx] : null;
  let owner = null;
  let ownerD = Infinity;
  // Red is only blocked while the ball is actually at blue's feet during
  // the protect window — a loose ball elsewhere stays fair game.
  const blueOwner = !!prevOwner && prevOwner.team === 'blue'
    && dist(prevOwner.x, prevOwner.z, b.x, b.z) < DRIBBLE_DIST;
  if (state.kickCooldown <= 0 && b.y < 1.4) {
    for (const p of state.players) {
      if (state.blueProtect > 0 && p.team === 'red' && blueOwner) continue;
      const d = dist(p.x, p.z, b.x, b.z);
      const radius = p === controlled ? STEAL_DIST
        : helperSet.has(p) ? HELPER_STEAL_DIST : DRIBBLE_DIST;
      if (d >= radius) continue;
      if (p !== prevOwner && ballSpeed >= TRAP_SPEED) continue;
      if (d < ownerD) { ownerD = d; owner = p; }
    }
  }
  if (owner) {
    // First touch: whoever takes the ball plays a short trap animation
    // (visual only, world.js). Same trigger for blue and red, so both teams
    // receive the ball through exactly the same code path.
    const oi = state.players.indexOf(owner);
    if (oi !== state.lastOwnerIdx) {
      owner.receiveAnim = 0.25;
      state.lastOwnerIdx = oi;
      if (owner.team === 'blue' && prevOwnerTeam !== 'blue') {
        if (prevOwnerTeam === 'red') state.stats.blueSteals += 1;
        if (prevOwnerTeam === 'red' || state.ball.lastTouch === 'red') state.blueProtect = BLUE_PROTECT;
      }
    }
    const fx = owner.speed > 0.5 ? owner.faceX : owner.team === 'blue' ? 1 : -1;
    const fz = owner.speed > 0.5 ? owner.faceZ : 0;
    // Ball glued to the boot anchor: the dribble-in goal (ball 1.05 ahead of
    // the carrier crossing the line first) only works with an exact anchor —
    // any lag or facing smoothing in game state lets defenders intercept it
    // (measured: lag and/or smoothed facing drop autopilot goals 13 -> 0
    // over 20 matches). The "natural lag" feel is visual-only, in world.js.
    b.x = owner.x + fx * 1.05;
    b.z = owner.z + fz * 1.05;
    b.y = BALL_R;
    b.vx = owner.vx;
    b.vz = owner.vz;
    b.vy = 0;
  } else {
    state.lastOwnerIdx = -1;
    // One player running into a loose ball pushes it away (once per step, so a
    // kickoff scrum can't rocket the ball — velocity is set, never accumulated).
    let pusher = null;
    let pusherD = PLAYER_R + BALL_R + 0.15;
    for (const p of state.players) {
      if (state.blueProtect > 0 && p.team === 'red' && blueOwner) continue;
      const d = dist(p.x, p.z, b.x, b.z);
      if (d < pusherD) { pusherD = d; pusher = p; }
    }
    if (pusher && pusherD > 0.01) {
      let nx = (b.x - pusher.x) / pusherD;
      let nz = (b.z - pusher.z) / pusherD;
      if (pusher.role === 'GK') {
        // A keeper always clears upfield, never into their own net.
        nx = pusher.team === 'blue' ? 1 : -1;
        nz = clamp(-b.z * 0.1, -0.5, 0.5);
      }
      // A soft trap, not a boot: the ball takes the player's momentum plus a
      // small nudge, so it stays playable instead of pinballing away.
      // Near a wall or corner the nudge also points toward the middle, so the
      // ball can never be pinned there by a scrum.
      if (Math.abs(b.x) > 27.5 || Math.abs(b.z) > 18) {
        const cl = Math.hypot(b.x, b.z) || 1;
        nx = (nx - b.x / cl) / 2;
        nz = (nz - b.z / cl) / 2;
        const nl = Math.hypot(nx, nz) || 1;
        nx /= nl;
        nz /= nl;
      }
      b.vx = pusher.vx * 0.8 + nx * 4;
      b.vz = pusher.vz * 0.8 + nz * 4;
      b.x = pusher.x + nx * (PLAYER_R + BALL_R + 0.2);
      b.z = pusher.z + nz * (PLAYER_R + BALL_R + 0.2);
    }
  }

  // Pressure fumble: a red carrier pressed hard by blue can lose the
  // ball — it pops loose, and blue (right there, with the bigger tackle
  // window) can collect it. Pressing must pay off. Round 5 only counted
  // the human-controlled player, so a carrier pressed by a teammate never
  // lost the ball; any blue player pressing counts now.
  if (owner && owner.team === 'red' && state.kickCooldown <= 0) {
    let pressD = Infinity;
    for (const q of blues) pressD = Math.min(pressD, dist(q.x, q.z, b.x, b.z));
    if (pressD < 2.2 && state.rng() < FUMBLE_RATE * dt) {
      const away = Math.atan2(b.z - controlled.z, b.x - controlled.x);
      b.vx = Math.cos(away) * 4 + (state.rng() - 0.5) * 4;
      b.vz = Math.sin(away) * 4 + (state.rng() - 0.5) * 4;
      b.vy = 1.2;
      state.kickCooldown = 0.3;
      state.lastOwnerIdx = -1;
      state.stats.fumbles += 1;
    }
  }

  // Player shots / passes (only when close enough to the ball).
  const nearBall = dist(controlled.x, controlled.z, b.x, b.z) < KICK_DIST;
  if (input.charging && nearBall) {
    state.charge = Math.min(1, state.charge + dt / 0.8);
  } else if (!input.charging) {
    state.charge = 0;
  }
  if (input.shootPower > 0 && nearBall) {
    // Aim across the goal mouth with the player's facing: run down a wing and
    // shoot and the ball goes to the far corner.
    const aimZ = clamp(b.z + controlled.faceZ * 8 + (state.rng() - 0.5) * 1.5, -4.2, 4.2);
    kickBall(state, controlled.x, controlled.z, GOAL_X, aimZ, 0.25 + input.shootPower * 0.75, 2.6, controlled);
    state.ball.lastTouch = 'blue';
    events |= EVENT_KICK;
  } else if (input.pass && nearBall) {
    // Pass to the teammate best placed ahead of the controlled player.
    let best = null;
    let bestScore = -Infinity;
    for (let i = 0; i < blues.length; i += 1) {
      if (i === nearest) continue;
      const p = blues[i];
      const dx = p.x - controlled.x;
      const dz = p.z - controlled.z;
      const d = Math.hypot(dx, dz);
      const ahead = (dx * controlled.faceX + dz * controlled.faceZ) / (d || 1);
      const s = ahead * 2 - d * 0.05 + (p.x > controlled.x ? 0.5 : 0);
      if (s > bestScore) { bestScore = s; best = p; }
    }
    if (best) {
      kickBall(state, controlled.x, controlled.z, best.x, best.z, 0.35, 0.8, controlled);
      state.ball.lastTouch = 'blue';
      events |= EVENT_PASS;
    }
  } else if (input.click && nearBall) {
    const d = dist(controlled.x, controlled.z, input.click.x, input.click.z);
    const power = clamp(d / 30, 0.3, 1);
    kickBall(state, controlled.x, controlled.z, input.click.x, input.click.z, power, 1.6, controlled);
    state.ball.lastTouch = 'blue';
    events |= EVENT_KICK;
  }

  events |= stepBall(state, dt);

  // Goal?
  if (b.x > GOAL_X + 0.2 && Math.abs(b.z) < GOAL_HALF - 0.2 && b.y < FIELD.goalHeight) {
    doGoal(state, 'blue');
    events |= EVENT_GOAL | EVENT_WHISTLE;
  } else if (b.x < -GOAL_X - 0.2 && Math.abs(b.z) < GOAL_HALF - 0.2 && b.y < FIELD.goalHeight) {
    doGoal(state, 'red');
    events |= EVENT_GOAL | EVENT_WHISTLE;
  }
  return events;
}

// Simple autopilot that plays blue for the screenshot scenes. `mem` persists
// across calls ({ charge: 0 }). It plays like a skilled human: sprint to close
// down the ball, drive upfield at pace, and dash (gocek) past a red defender
// standing in the way. The balance test measures it over 20 seeds.
export function autopilot(state, dt, mem) {
  const blues = state.players.filter((p) => p.team === 'blue');
  const c = blues[state.controlled];
  const b = state.ball;
  const dx = b.x - c.x;
  const dz = b.z - c.z;
  const d = Math.hypot(dx, dz) || 1;
  const input = { mx: 0, mz: 0, charging: false, shootPower: 0, pass: false, click: null, sprint: false, dash: false };
  const owner = state.lastOwnerIdx >= 0 ? state.players[state.lastOwnerIdx] : null;
  const blueHasBall = !!owner && owner.team === 'blue';
  if (d > 1.6) {
    input.mx = dx / d;
    input.mz = dz / d;
    input.sprint = d > 4; // sprint to close down the ball
    mem.charge = 0;
    return input;
  }
  // On the ball: dribble toward the red goal, and only shoot once in range.
  const goalDist = Math.hypot(GOAL_X - b.x, b.z);
  if (goalDist > 22) {
    const tx = b.x + 1.5;
    const tz = b.z * 0.9;
    const tdx = tx - c.x;
    const tdz = tz - c.z;
    const td = Math.hypot(tdx, tdz) || 1;
    input.mx = tdx / td;
    input.mz = tdz / td;
    input.sprint = true; // drive upfield at pace
    // Gocek: a red defender close ahead — dash past them toward goal.
    if (blueHasBall) {
      for (const p of state.players) {
        if (p.team !== 'red' || p.role === 'GK') continue;
        if (Math.hypot(p.x - c.x, p.z - c.z) < 3.5 && p.x > c.x - 1) { input.dash = true; break; }
      }
    }
    mem.charge = 0;
    return input;
  }
  mem.charge += 1;
  input.charging = true;
  if (mem.charge > 30) {
    input.shootPower = 0.85;
    input.charging = false;
    mem.charge = 0;
  }
  return input;
}
