// 五目並べCPU：入門〜達人の5段階
import { DIRS } from '../rules/gomoku.js';

export const GOMOKU_LEVELS = [
  { name: '入門', depth: 0, noise: 1.0 },
  { name: '初級', depth: 0, noise: 0.45 },
  { name: '中級', depth: 0, noise: 0.06 },
  { name: '上級', depth: 3, width: 8, noise: 0 },
  { name: '達人', depth: 5, width: 10, noise: 0 },
];

// 5マスの窓に含まれる自分の石の数ごとの点数
const WIN_W = [0, 2, 24, 300, 6000, 1e7];

function windowsScoreAt(board, size, p, c) {
  // p に c を置いたと仮定した、p を含む全ての5マス窓の点数
  const x0 = p % size, y0 = (p / size) | 0;
  let total = 0;
  let open3 = 0, four = 0;
  for (const [dx, dy] of DIRS) {
    let dirBest = 0;
    for (let s = -4; s <= 0; s++) {
      let k = 0, blocked = false;
      for (let i = s; i < s + 5; i++) {
        const x = x0 + dx * i, y = y0 + dy * i;
        if (x < 0 || y < 0 || x >= size || y >= size) {
          blocked = true;
          break;
        }
        const v = i === 0 ? c : board[y * size + x];
        if (v === c) k++;
        else if (v !== 0) {
          blocked = true;
          break;
        }
      }
      if (!blocked) {
        total += WIN_W[k];
        if (k > dirBest) dirBest = k;
      }
    }
    if (dirBest === 4) four++;
    if (dirBest === 3) open3++;
  }
  // 複数方向の脅威（四三・三三など）にボーナス
  if (four >= 2) total += 40000;
  else if (four && open3) total += 20000;
  else if (open3 >= 2) total += 3000;
  return total;
}

function makesFive(game, p, c) {
  const b = game.board;
  b[p] = c;
  let ok = false;
  for (const [dx, dy] of DIRS) {
    const n = game.lineLen(p, c, dx, dy);
    if (game.rule === 'renju' && c === 1 ? n === 5 : n >= 5) ok = true;
  }
  b[p] = 0;
  return ok;
}

function nearCandidates(game, r = 2) {
  const s = game.size, b = game.board;
  const set = new Uint8Array(s * s);
  let any = false;
  for (let p = 0; p < b.length; p++) {
    if (!b[p]) continue;
    any = true;
    const x0 = p % s, y0 = (p / s) | 0;
    for (let dy = -r; dy <= r; dy++)
      for (let dx = -r; dx <= r; dx++) {
        const x = x0 + dx, y = y0 + dy;
        if (x >= 0 && y >= 0 && x < s && y < s && !b[y * s + x]) set[y * s + x] = 1;
      }
  }
  if (!any) return [((s / 2) | 0) * s + ((s / 2) | 0)];
  const r2 = [];
  for (let p = 0; p < set.length; p++) if (set[p]) r2.push(p);
  return r2;
}

function scoreMoves(game, c, noise = 0) {
  const b = game.board, s = game.size;
  const cands = nearCandidates(game);
  const res = [];
  for (const p of cands) {
    const atk = windowsScoreAt(b, s, p, c);
    const def = windowsScoreAt(b, s, p, 3 - c);
    let v = atk * 1.0 + def * 0.85;
    if (noise) v *= 1 + (Math.random() - 0.5) * 2 * noise;
    res.push({ p, v });
  }
  res.sort((a, b2) => b2.v - a.v);
  return res;
}

// 盤全体の評価（c から見て）
function evaluate(game, c) {
  const s = game.size, b = game.board;
  let my = 0, op = 0;
  for (const [dx, dy] of DIRS) {
    for (let y = 0; y < s; y++)
      for (let x = 0; x < s; x++) {
        const ex = x + dx * 4, ey = y + dy * 4;
        if (ex < 0 || ey < 0 || ex >= s || ey >= s) continue;
        let k1 = 0, k2 = 0;
        for (let i = 0; i < 5; i++) {
          const v = b[(y + dy * i) * s + (x + dx * i)];
          if (v === 1) k1++;
          else if (v === 2) k2++;
        }
        if (k1 && !k2) {
          if (c === 1) my += WIN_W[k1];
          else op += WIN_W[k1];
        } else if (k2 && !k1) {
          if (c === 2) my += WIN_W[k2];
          else op += WIN_W[k2];
        }
      }
  }
  return my - op * 1.15;
}

function legalFor(game, p, c) {
  if (game.board[p]) return false;
  if (c === 1 && game.rule === 'renju' && game.forbiddenReason(p)) return false;
  return true;
}

function negamax(game, depth, alpha, beta, c, width, deadline) {
  if (performance.now() > deadline) return evaluate(game, c);
  const moves = scoreMoves(game, c).slice(0, width);
  // 即勝ち
  for (const m of moves) if (legalFor(game, m.p, c) && makesFive(game, m.p, c)) return 1e9 - (10 - depth);
  if (depth === 0) return evaluate(game, c);
  let best = -Infinity;
  for (const m of moves) {
    if (!legalFor(game, m.p, c)) continue;
    game.board[m.p] = c;
    const v = -negamax(game, depth - 1, -beta, -alpha, 3 - c, width, deadline);
    game.board[m.p] = 0;
    if (v > best) best = v;
    if (v > alpha) alpha = v;
    if (alpha >= beta) break;
  }
  return best === -Infinity ? 0 : best;
}

export async function chooseGomokuMove(game, level, { forHint = false } = {}) {
  const L = GOMOKU_LEVELS[level] || GOMOKU_LEVELS[0];
  const c = game.toPlay;
  const g = game.clone();
  await new Promise((r) => setTimeout(r, forHint ? 50 : 300 + Math.random() * 300));
  const cands = scoreMoves(g, c).filter((m) => legalFor(g, m.p, c));
  if (!cands.length) return { move: -1 };
  // 1. 自分が五にできるなら打つ
  for (const m of cands) if (makesFive(g, m.p, c)) return { move: m.p };
  // 2. 相手の五を止める（入門は時々見逃す）
  if (L.noise < 1 || Math.random() < 0.6) {
    for (const m of scoreMoves(g, 3 - c)) if (makesFive(g, m.p, 3 - c) && legalFor(g, m.p, c)) return { move: m.p };
  }
  if (L.depth === 0) {
    if (L.noise >= 1) {
      // 入門：上位から大きくばらつかせて選ぶ
      const top = cands.slice(0, Math.min(cands.length, 8));
      return { move: top[(Math.random() * top.length) | 0].p };
    }
    const sc = scoreMoves(g, c, L.noise).filter((m) => legalFor(g, m.p, c));
    return { move: sc[0].p };
  }
  // 探索（反復深化）
  const deadline = performance.now() + (L.depth >= 5 ? 2500 : 1200);
  let bestMove = cands[0].p;
  for (let d = 1; d <= L.depth; d += 2) {
    let best = -Infinity, bm = bestMove;
    const list = cands.slice(0, L.width);
    // 前回の最善手を先頭に
    list.sort((a, b) => (a.p === bestMove ? -1 : b.p === bestMove ? 1 : 0));
    for (const m of list) {
      g.board[m.p] = c;
      const v = -negamax(g, d - 1, -Infinity, -best, 3 - c, L.width, deadline);
      g.board[m.p] = 0;
      if (v > best) {
        best = v;
        bm = m.p;
      }
      await new Promise((r) => setTimeout(r, 0));
    }
    if (performance.now() > deadline && d > 1) break;
    bestMove = bm;
  }
  return { move: bestMove };
}

export async function gomokuHint(game) {
  return chooseGomokuMove(game, 3, { forHint: true });
}
