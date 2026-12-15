// 囲碁CPU：入門〜達人の5段階
//  入門: ほぼランダム（取れる石は取る）
//  初級: 1手読みのヒューリスティック
//  中級〜達人: RAVE付きモンテカルロ木探索（時間とプレイアウト数が段階で増える）
import { FastBoard, EMPTY, BLACK, WHITE, EDGE } from './fastboard.js';

export const GO_LEVELS = [
  { name: '入門', kind: 'random' },
  { name: '初級', kind: 'heuristic' },
  { name: '中級', kind: 'mcts', time: 1200, playouts: 2500 },
  { name: '上級', kind: 'mcts', time: 3000, playouts: 9000 },
  { name: '達人', kind: 'mcts', time: 6000, playouts: 30000 },
];

const rnd = (n) => (Math.random() * n) | 0;
const yieldUI = () => new Promise((r) => setTimeout(r, 0));

// ---------------- プレイアウト ----------------
function playout(fb, toPlay, komi, amaf, ownership, maxMoves) {
  let c = toPlay;
  let passes = 0;
  let last = -1;
  const col = fb.color, d = fb.dirs;
  for (let m = 0; m < maxMoves && passes < 2; m++) {
    let move = -1;
    // 直前の手の周りでアタリの相手を取る / アタリの自分を逃げる
    if (last >= 0 && Math.random() < 0.9) {
      for (let i = 0; i < 4 && move < 0; i++) {
        const q = last + d[i];
        const v = col[q];
        if (v === BLACK || v === WHITE) {
          const lib = fb.inAtari(fb.chain[q]);
          if (lib >= 0 && fb.legal(lib, c)) {
            if (v !== c) move = lib; // 取る
            else if (fb.libs[fb.chain[q]] < 4 && Math.random() < 0.5) move = lib; // 逃げる
          }
        }
      }
      if (move < 0) {
        const lv = col[last];
        if (lv === 3 - c) {
          const lib = fb.inAtari(fb.chain[last]);
          if (lib >= 0 && fb.legal(lib, c)) move = lib;
        }
      }
    }
    if (move < 0) {
      const n = fb.emptyCount;
      if (n > 0) {
        const start = rnd(n);
        for (let k = 0; k < n; k++) {
          const p = fb.empties[(start + k) % n];
          if (!fb.isEyeish(p, c) && fb.legal(p, c)) {
            move = p;
            break;
          }
        }
      }
    }
    if (move < 0) {
      passes++;
      last = -1;
    } else {
      passes = 0;
      fb.place(move, c);
      if (amaf && amaf[move] === 0) amaf[move] = c;
      last = move;
    }
    c = 3 - c;
  }
  return fb.areaScore(komi, ownership);
}

// 形勢判断：所有率（+1=黒, -1=白）と推定差
export async function estimate(game, playouts = null) {
  const size = game.size;
  const n = playouts || (size <= 9 ? 400 : size <= 13 ? 300 : 200);
  const base = new FastBoard(size);
  base.loadFrom(game.board, game.ko);
  const fb = new FastBoard(size);
  const own = new Float32Array(size * size);
  let sum = 0;
  let t = performance.now();
  for (let i = 0; i < n; i++) {
    fb.copyFrom(base);
    sum += playout(fb, i % 2 ? BLACK : WHITE, 0, null, own, size * size * 3);
    if (performance.now() - t > 30) {
      await yieldUI();
      t = performance.now();
    }
  }
  for (let i = 0; i < own.length; i++) own[i] /= n;
  return { ownership: own, area: sum / n };
}

// 終局時の死に石推定
export async function guessDead(game) {
  const { ownership } = await estimate(game, game.size <= 9 ? 600 : 400);
  const dead = new Set();
  const b = game.board;
  for (let p = 0; p < b.length; p++) {
    if (!b[p]) continue;
    const o = b[p] === BLACK ? ownership[p] : -ownership[p];
    if (o < -0.3) dead.add(p);
  }
  return { dead, ownership };
}

// 日本ルールの見かけの推定（所有率から地＋アゲハマ）
export function japaneseEstimate(game, ownership) {
  let bt = 0, wt = 0, bDead = 0, wDead = 0;
  for (let p = 0; p < game.board.length; p++) {
    const o = ownership[p];
    const v = game.board[p];
    if (v === EMPTY) {
      if (o > 0.4) bt++;
      else if (o < -0.4) wt++;
    } else if (v === BLACK && o < -0.4) {
      wt += 1;
      bDead++;
    } else if (v === WHITE && o > 0.4) {
      bt += 1;
      wDead++;
    }
  }
  const black = bt + game.captures[BLACK] + wDead;
  const white = wt + game.captures[WHITE] + bDead + game.komi;
  return { black, white, diff: black - white };
}

// ---------------- ヒューリスティック ----------------
function lineOf(size, p) {
  const x = p % size, y = (p / size) | 0;
  return Math.min(x, y, size - 1 - x, size - 1 - y) + 1; // 1 = 1線
}

const scratchBoards = {};
function scratch(size) {
  return scratchBoards[size] || (scratchBoards[size] = new FastBoard(size));
}

// p(GoGame 座標) に c が打つ手の事前評価（0..1）
function priorOf(fb, game, p, c, moveNo, ownership) {
  const size = game.size;
  const q = fb.toFast(p);
  const d = fb.dirs, col = fb.color;
  let v = 0.5;
  let nearStones = 0;
  // 周囲の石
  for (let dy = -2; dy <= 2; dy++)
    for (let dx = -2; dx <= 2; dx++) {
      if (!dx && !dy) continue;
      const r = q + dy * fb.W + dx;
      if (r >= 0 && r < fb.n && (col[r] === BLACK || col[r] === WHITE)) nearStones++;
    }
  const line = lineOf(size, p);
  const total = size * size;
  const opening = moveNo < total * 0.15;
  if (opening) {
    if (line === 1) v -= 0.35;
    else if (line === 2) v -= 0.15;
    else if (line === 3 || line === 4) v += 0.12;
    if (size >= 13 && nearStones === 0 && (line === 3 || line === 4)) v += 0.05;
  } else {
    if (line === 1 && nearStones === 0) v -= 0.3;
    if (nearStones > 0) v += 0.05;
  }
  // 取る・逃げる・アタリ
  for (let i = 0; i < 4; i++) {
    const n = q + d[i];
    const nv = col[n];
    if (nv !== BLACK && nv !== WHITE) continue;
    const r = fb.chain[n];
    const lib = fb.inAtari(r);
    if (lib === q) {
      if (nv !== c) v += 0.35 + Math.min(0.3, fb.stonesN[r] * 0.05); // 取れる
      else v += 0.2 + Math.min(0.3, fb.stonesN[r] * 0.05); // 逃げる
    }
  }
  // 自分からアタリになる手（自殺的）を避ける
  const tmp = scratch(size);
  tmp.copyFrom(fb);
  tmp.place(q, c);
  const myLib = tmp.inAtari(tmp.chain[q]);
  if (myLib >= 0 && tmp.stonesN[tmp.chain[q]] >= 1) {
    // 相手に取られるなら減点（取られても大きく取り返す場合は除く）
    if (tmp.legal(myLib, 3 - c)) v -= 0.25 + Math.min(0.3, tmp.stonesN[tmp.chain[q]] * 0.05);
  }
  // 相手をアタリにする
  for (let i = 0; i < 4; i++) {
    const n = q + d[i];
    if (tmp.color[n] === 3 - c && tmp.inAtari(tmp.chain[n]) >= 0) v += 0.08;
  }
  // 確定地の中の手は価値が低い
  if (ownership) {
    const o = c === BLACK ? ownership[p] : -ownership[p];
    if (o > 0.8) v -= 0.35;
    if (o < -0.9) v -= 0.2;
  }
  return Math.max(0.02, Math.min(0.98, v));
}

function candidateMoves(fb, game, c, ownership) {
  const r = [];
  for (let p = 0; p < game.board.length; p++) {
    if (game.board[p] !== EMPTY) continue;
    const q = fb.toFast(p);
    if (!fb.legal(q, c)) continue;
    if (fb.isEyeish(q, c)) continue;
    if (ownership) {
      const o = c === BLACK ? ownership[p] : -ownership[p];
      // 自分の確定地の内側（相手の石に接していない）は打たない
      if (o > 0.9) {
        let touchOpp = false;
        for (const dd of fb.dirs) if (fb.color[q + dd] === 3 - c) touchOpp = true;
        if (!touchOpp) continue;
      }
    }
    r.push(p);
  }
  return r;
}

// ---------------- MCTS ----------------
class Node {
  constructor(move, color, prior) {
    this.move = move; // fast index
    this.color = color; // この手を打った色
    this.children = null;
    this.N = 0;
    this.W = 0;
    this.aN = 0;
    this.aW = 0;
    // 事前知識を仮想的な勝ち数として加える
    const pv = 12;
    this.N = pv;
    this.W = pv * prior;
    this.aN = pv;
    this.aW = pv * prior;
  }
}

function expand(node, fb, game, toPlay, moveNo, ownership, isRoot, rootCands) {
  node.children = [];
  const cands = isRoot ? rootCands : null;
  if (cands) {
    for (const p of cands) node.children.push(new Node(fb.toFast(p), toPlay, priorOf(fb, game, p, toPlay, moveNo, ownership)));
    return;
  }
  const n = fb.emptyCount;
  for (let i = 0; i < n; i++) {
    const q = fb.empties[i];
    if (fb.isEyeish(q, toPlay) || !fb.legal(q, toPlay)) continue;
    const p = fb.fromFast(q);
    node.children.push(new Node(q, toPlay, priorOf(fb, game, p, toPlay, moveNo, ownership)));
  }
}

function select(node) {
  let best = null, bv = -Infinity;
  const K = 800;
  const logN = Math.log(node.N + 1);
  for (const ch of node.children) {
    const beta = Math.sqrt(K / (3 * ch.N + K));
    const q = ch.W / ch.N;
    const a = ch.aW / ch.aN;
    const v = (1 - beta) * q + beta * a + 0.1 * Math.sqrt(logN / ch.N);
    if (v > bv) {
      bv = v;
      best = ch;
    }
  }
  return best;
}

export async function mctsSearch(game, { time = 1500, playouts = 3000, onProgress } = {}) {
  const size = game.size;
  const toPlay = game.toPlay;
  const moveNo = game.moves.length + (game.handicap || 0);
  const base = new FastBoard(size);
  base.loadFrom(game.board, game.ko);
  let ownership = null;
  const filled = 1 - base.emptyCount / (size * size);
  if (filled > 0.35) ownership = (await estimate(game, size <= 9 ? 150 : 100)).ownership;
  const rootCands = candidateMoves(base, game, toPlay, ownership);
  if (rootCands.length === 0) return { move: -1, winrate: 0.5, ownership };
  const root = new Node(-1, 3 - toPlay, 0.5);
  root.N = 0;
  root.W = 0;
  expand(root, base, game, toPlay, moveNo, ownership, true, rootCands);
  const fb = new FastBoard(size);
  const amaf = new Uint8Array(base.n);
  const path = [];
  const start = performance.now();
  let t = start;
  let done = 0;
  const maxMoves = size * size * 2;
  while (done < playouts && performance.now() - start < time) {
    for (let b = 0; b < 16; b++) {
      fb.copyFrom(base);
      amaf.fill(0);
      path.length = 0;
      let node = root;
      let c = toPlay;
      path.push(node);
      let depth = 0;
      while (node.children && node.children.length) {
        const ch = select(node);
        if (!fb.legal(ch.move, c)) break;
        fb.place(ch.move, c);
        if (amaf[ch.move] === 0) amaf[ch.move] = c;
        node = ch;
        path.push(node);
        c = 3 - c;
        depth++;
      }
      if (!node.children && node.N >= 14 && depth < 30) {
        expand(node, fb, game, c, moveNo + depth, null, false);
      }
      const score = playout(fb, c, game.komi, amaf, null, maxMoves);
      const winner = score > 0 ? BLACK : WHITE;
      for (let i = 0; i < path.length; i++) {
        const nd = path[i];
        nd.N++;
        if (nd.color === winner) nd.W++;
        if (nd.children) {
          // AMAF: このノードの手番の色が後で打った手
          const cc = 3 - nd.color;
          for (const ch of nd.children) {
            if (amaf[ch.move] === cc) {
              ch.aN++;
              if (cc === winner) ch.aW++;
            }
          }
        }
      }
      done++;
    }
    if (performance.now() - t > 25) {
      if (onProgress) onProgress(Math.min(1, Math.max(done / playouts, (performance.now() - start) / time)));
      await yieldUI();
      t = performance.now();
    }
  }
  let best = null;
  for (const ch of root.children) if (!best || ch.N > best.N) best = ch;
  const ranked = root.children.slice().sort((a, b) => b.N - a.N).slice(0, 5).map((ch) => ({ move: fb.fromFast(ch.move), winrate: ch.W / ch.N }));
  return { move: fb.fromFast(best.move), winrate: best.W / best.N, ranked, playouts: done, ownership };
}

// 入門：ほぼランダム
function randomMove(game) {
  const fb = new FastBoard(game.size);
  fb.loadFrom(game.board, game.ko);
  const c = game.toPlay;
  const cands = candidateMoves(fb, game, c, null);
  if (!cands.length) return -1;
  // 取れる石があれば半分の確率で取る
  if (Math.random() < 0.6) {
    for (const p of cands) {
      const q = fb.toFast(p);
      for (const dd of fb.dirs) {
        const n = q + dd;
        if (fb.color[n] === 3 - c && fb.inAtari(fb.chain[n]) === q) return p;
      }
    }
  }
  // 1線・2線は序盤になるべく避ける
  const moveNo = game.moves.length;
  const good = cands.filter((p) => moveNo > game.size * 2 || lineOf(game.size, p) >= 3);
  const list = good.length ? good : cands;
  return list[rnd(list.length)];
}

function heuristicMove(game, ownership) {
  const fb = new FastBoard(game.size);
  fb.loadFrom(game.board, game.ko);
  const c = game.toPlay;
  const cands = candidateMoves(fb, game, c, ownership);
  if (!cands.length) return -1;
  let best = -1, bv = -Infinity;
  const moveNo = game.moves.length;
  for (const p of cands) {
    const v = priorOf(fb, game, p, c, moveNo, ownership) + Math.random() * 0.25;
    if (v > bv) {
      bv = v;
      best = p;
    }
  }
  return best;
}

// CPU の着手を決める。{move:-1} はパス、{resign:true} は投了
export async function chooseGoMove(game, level, onProgress) {
  const L = GO_LEVELS[level] || GO_LEVELS[0];
  const c = game.toPlay;
  const last = game.moves[game.moves.length - 1];
  const oppPassed = last && last.point === -1;
  const size = game.size;
  const filled = game.board.reduce((a, v) => a + (v ? 1 : 0), 0) / (size * size);

  // 終盤の判断（パスするか）
  let ownership = null;
  if (filled > 0.4 || oppPassed) {
    const est = await estimate(game, size <= 9 ? 200 : 120);
    ownership = est.ownership;
    // 未確定の空点が残っていない → パス
    let open = 0;
    for (let p = 0; p < game.board.length; p++) if (game.board[p] === EMPTY && Math.abs(ownership[p]) < 0.7) open++;
    const j = japaneseEstimate(game, ownership);
    const myLead = c === BLACK ? j.diff : -j.diff;
    if (open === 0) return { move: -1 };
    if (oppPassed && (myLead > 0 || open <= 2)) return { move: -1 };
  }

  if (L.kind === 'random') {
    await new Promise((r) => setTimeout(r, 350));
    return { move: randomMove(game) };
  }
  if (L.kind === 'heuristic') {
    await new Promise((r) => setTimeout(r, 450));
    return { move: heuristicMove(game, ownership) };
  }
  // 盤が小さいほどプレイアウトが速いので、時間は同じでも回数で上限
  const res = await mctsSearch(game, { time: L.time, playouts: L.playouts, onProgress });
  if (game.moves.length > size * size * 0.5 && res.winrate < 0.04 && level >= 2) return { resign: true };
  return { move: res.move, winrate: res.winrate };
}

export async function goHint(game) {
  const res = await mctsSearch(game, { time: 1500, playouts: 4000 });
  return res;
}
