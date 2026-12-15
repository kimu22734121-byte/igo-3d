// 囲碁のルールエンジン（日本ルール基準）
// 盤は 0=空, 1=黒, 2=白 の一次元配列 (index = y * size + x)。
// x は左→右、y は上(奥)→下(手前)。

export const EMPTY = 0, BLACK = 1, WHITE = 2;
export const other = (c) => 3 - c;

export function neighbors(size, p) {
  const x = p % size, y = (p / size) | 0;
  const r = [];
  if (x > 0) r.push(p - 1);
  if (x < size - 1) r.push(p + 1);
  if (y > 0) r.push(p - size);
  if (y < size - 1) r.push(p + size);
  return r;
}

// 連（つながった石）と呼吸点を求める
export function groupAt(board, size, p) {
  const color = board[p];
  const stones = [p];
  const seen = new Set([p]);
  const libs = new Set();
  for (let i = 0; i < stones.length; i++) {
    for (const n of neighbors(size, stones[i])) {
      if (board[n] === EMPTY) libs.add(n);
      else if (board[n] === color && !seen.has(n)) {
        seen.add(n);
        stones.push(n);
      }
    }
  }
  return { color, stones, libs };
}

// 置き石の位置（日本の慣習の配置）
export function handicapPoints(size, n) {
  if (n < 2) return [];
  const e = size >= 13 ? 3 : 2;
  const lo = e, hi = size - 1 - e, mid = (size - 1) / 2;
  const P = (x, y) => y * size + x;
  // 黒は手前（y が大きい側）から見て右上・左下…の順
  const corners = [P(hi, lo), P(lo, hi), P(hi, hi), P(lo, lo)];
  const sides = [P(lo, mid), P(hi, mid), P(mid, lo), P(mid, hi)];
  const center = P(mid, mid);
  const odd = size % 2 === 1;
  let pts = [];
  if (n <= 4) pts = corners.slice(0, n);
  else if (n === 5) pts = [...corners, center];
  else if (n === 6) pts = [...corners, sides[0], sides[1]];
  else if (n === 7) pts = [...corners, sides[0], sides[1], center];
  else if (n === 8) pts = [...corners, ...sides];
  else pts = [...corners, ...sides, center];
  if (!odd) pts = pts.filter((p) => p !== center);
  return pts;
}

export function starPoints(size) {
  const P = (x, y) => y * size + x;
  if (size === 19) {
    const a = [3, 9, 15];
    const r = [];
    for (const y of a) for (const x of a) r.push(P(x, y));
    return r;
  }
  if (size === 13) {
    return [P(3, 3), P(9, 3), P(3, 9), P(9, 9), P(6, 6)];
  }
  if (size === 9) {
    return [P(2, 2), P(6, 2), P(2, 6), P(6, 6), P(4, 4)];
  }
  if (size === 15) {
    return [P(3, 3), P(11, 3), P(3, 11), P(11, 11), P(7, 7)];
  }
  return [];
}

export class GoGame {
  constructor({ size = 19, komi = 6.5, handicap = 0 } = {}) {
    this.size = size;
    this.komi = komi;
    this.handicap = handicap;
    this.board = new Uint8Array(size * size);
    this.captures = { 1: 0, 2: 0 }; // 色 c が取った石の数（アゲハマ）
    this.toPlay = BLACK;
    this.ko = -1;
    this.moves = []; // {color, point(-1=pass), captured:[...]}
    this.passes = 0;
    this.over = false;
    this.result = null;
    if (handicap >= 2) {
      for (const p of handicapPoints(size, handicap)) this.board[p] = BLACK;
      this.toPlay = WHITE;
    }
  }

  clone() {
    const g = Object.create(GoGame.prototype);
    Object.assign(g, this);
    g.board = this.board.slice();
    g.captures = { ...this.captures };
    g.moves = this.moves.slice();
    return g;
  }

  // 合法手判定。理由付き
  check(p, color = this.toPlay) {
    if (this.over) return { ok: false, reason: '対局は終了しています' };
    if (p < 0 || p >= this.board.length) return { ok: false, reason: '盤外' };
    if (this.board[p] !== EMPTY) return { ok: false, reason: 'すでに石があります' };
    if (p === this.ko && color === this.toPlay) return { ok: false, reason: 'コウです（すぐには取り返せません）' };
    const b = this.board;
    b[p] = color;
    let captures = false;
    for (const n of neighbors(this.size, p)) {
      if (b[n] === other(color) && groupAt(b, this.size, n).libs.size === 0) {
        captures = true;
        break;
      }
    }
    let ok = true;
    if (!captures && groupAt(b, this.size, p).libs.size === 0) ok = false;
    b[p] = EMPTY;
    return ok ? { ok: true } : { ok: false, reason: '着手禁止点です（自殺手）' };
  }

  isLegal(p, color = this.toPlay) {
    return this.check(p, color).ok;
  }

  play(p) {
    const color = this.toPlay;
    if (p === -1) return this.pass();
    const chk = this.check(p, color);
    if (!chk.ok) return chk;
    const b = this.board, size = this.size;
    b[p] = color;
    const captured = [];
    for (const n of neighbors(size, p)) {
      if (b[n] === other(color)) {
        const g = groupAt(b, size, n);
        if (g.libs.size === 0) {
          for (const s of g.stones) {
            b[s] = EMPTY;
            captured.push(s);
          }
        }
      }
    }
    this.captures[color] += captured.length;
    // コウ：1子を取り、打った石が1子で呼吸点が1つ
    this.ko = -1;
    if (captured.length === 1) {
      const g = groupAt(b, size, p);
      if (g.stones.length === 1 && g.libs.size === 1) this.ko = captured[0];
    }
    this.moves.push({ color, point: p, captured });
    this.passes = 0;
    this.toPlay = other(color);
    return { ok: true, captured };
  }

  pass() {
    const color = this.toPlay;
    this.moves.push({ color, point: -1, captured: [] });
    this.passes++;
    this.ko = -1;
    this.toPlay = other(color);
    return { ok: true, captured: [], pass: true, bothPassed: this.passes >= 2 };
  }

  legalMoves(color = this.toPlay) {
    const r = [];
    for (let p = 0; p < this.board.length; p++) if (this.board[p] === EMPTY && this.isLegal(p, color)) r.push(p);
    return r;
  }

  // 日本ルールの地計算。dead は死に石の index 集合
  score(dead = new Set()) {
    const size = this.size;
    const b = this.board.slice();
    const prisoners = { 1: this.captures[1], 2: this.captures[2] };
    for (const p of dead) {
      if (b[p] !== EMPTY) {
        prisoners[other(b[p])]++;
        b[p] = EMPTY;
      }
    }
    const owner = new Int8Array(size * size); // 1=黒地, 2=白地, 0=ダメ/石
    const territory = { 1: 0, 2: 0 };
    const seen = new Uint8Array(size * size);
    for (let p = 0; p < b.length; p++) {
      if (b[p] !== EMPTY || seen[p]) continue;
      const region = [p];
      seen[p] = 1;
      let touch = 0;
      for (let i = 0; i < region.length; i++) {
        for (const n of neighbors(size, region[i])) {
          if (b[n] === EMPTY) {
            if (!seen[n]) {
              seen[n] = 1;
              region.push(n);
            }
          } else touch |= b[n];
        }
      }
      if (touch === 1 || touch === 2) {
        territory[touch] += region.length;
        for (const q of region) owner[q] = touch;
      }
    }
    // セキの中の地は数えない（簡易：両色に接する領域は既にダメ扱い）
    const black = territory[1] + prisoners[1];
    const white = territory[2] + prisoners[2] + this.komi;
    return { territory, prisoners, black, white, diff: black - white, owner, board: b };
  }
}

// 座標表記（お手本どおり：横は右から 1..N のアラビア数字、縦は手前から 一..十九 の漢数字）
const KANJI = ['', '一', '二', '三', '四', '五', '六', '七', '八', '九', '十', '十一', '十二', '十三', '十四', '十五', '十六', '十七', '十八', '十九'];
export function colLabel(size, x) {
  return String(size - x);
}
export function rowLabel(size, y) {
  return KANJI[size - y];
}
export function pointLabel(size, p) {
  if (p < 0) return 'パス';
  const x = p % size, y = (p / size) | 0;
  return `${colLabel(size, x)},${rowLabel(size, y)}`;
}
export { KANJI };
