// 五目並べのルールエンジン
// rule: 'free'（自由ルール：5つ以上で勝ち） / 'renju'（連珠：黒の三三・四四・長連は禁じ手）
import { EMPTY, BLACK, WHITE, other } from './go.js';

export const DIRS = [[1, 0], [0, 1], [1, 1], [1, -1]];

export class GomokuGame {
  constructor({ size = 15, rule = 'free' } = {}) {
    this.size = size;
    this.rule = rule;
    this.board = new Uint8Array(size * size);
    this.toPlay = BLACK;
    this.moves = [];
    this.over = false;
    this.result = null;
    this.winLine = null;
    this.captures = { 1: 0, 2: 0 };
  }

  clone() {
    const g = Object.create(GomokuGame.prototype);
    Object.assign(g, this);
    g.board = this.board.slice();
    g.moves = this.moves.slice();
    return g;
  }

  at(x, y) {
    if (x < 0 || y < 0 || x >= this.size || y >= this.size) return -1;
    return this.board[y * this.size + x];
  }

  // p を通る dir 方向の連続数
  lineLen(p, color, dx, dy, board = this.board) {
    const s = this.size;
    const x0 = p % s, y0 = (p / s) | 0;
    let n = 1;
    for (const sg of [1, -1]) {
      let x = x0 + dx * sg, y = y0 + dy * sg;
      while (x >= 0 && y >= 0 && x < s && y < s && board[y * s + x] === color) {
        n++;
        x += dx * sg;
        y += dy * sg;
      }
    }
    return n;
  }

  winLineAt(p, color) {
    const s = this.size;
    for (const [dx, dy] of DIRS) {
      const n = this.lineLen(p, color, dx, dy);
      const exact = this.rule === 'renju' && color === BLACK;
      if (exact ? n === 5 : n >= 5) {
        // 線の端点
        const x0 = p % s, y0 = (p / s) | 0;
        let a = 0, b = 0;
        while (this.at(x0 - dx * (a + 1), y0 - dy * (a + 1)) === color) a++;
        while (this.at(x0 + dx * (b + 1), y0 + dy * (b + 1)) === color) b++;
        const pts = [];
        for (let i = -a; i <= b; i++) pts.push((y0 + dy * i) * s + (x0 + dx * i));
        return pts;
      }
    }
    return null;
  }

  // ---- 連珠の禁じ手判定 ----
  // 方向ごとに「その手で四ができるか」「活三ができるか」を数える（簡易判定）
  _cellsInDir(p, dx, dy, r = 5) {
    const s = this.size;
    const x0 = p % s, y0 = (p / s) | 0;
    const cells = [];
    for (let i = -r; i <= r; i++) {
      const x = x0 + dx * i, y = y0 + dy * i;
      cells.push(x < 0 || y < 0 || x >= s || y >= s ? -1 : y * s + x);
    }
    return cells; // 中央 index = r
  }

  // 方向 (dx,dy) 上で、p に黒を置いた状態から「あと1手で五（ちょうど5）」になる空点の集合
  _fivePointsInDir(p, dx, dy) {
    const b = this.board;
    const cells = this._cellsInDir(p, dx, dy, 5);
    const pts = new Set();
    for (let i = 0; i < cells.length; i++) {
      const q = cells[i];
      if (q < 0 || b[q] !== EMPTY || q === p) continue;
      b[q] = BLACK;
      if (this.lineLen(q, BLACK, dx, dy) === 5) {
        // p を含む五か確認
        const r = this.lineLen(p, BLACK, dx, dy);
        if (r === 5) pts.add(q);
      }
      b[q] = EMPTY;
    }
    return pts;
  }

  _isFourInDir(p, dx, dy) {
    return this._fivePointsInDir(p, dx, dy).size > 0;
  }

  // 活三：もう1手で「達四（両端が五になる四）」になれる三
  _isOpenThreeInDir(p, dx, dy) {
    const b = this.board;
    const cells = this._cellsInDir(p, dx, dy, 4);
    for (const q of cells) {
      if (q < 0 || b[q] !== EMPTY) continue;
      b[q] = BLACK;
      const fives = this._fivePointsInDir(p, dx, dy);
      let straight = false;
      if (fives.size >= 2 && this.lineLen(q, BLACK, dx, dy) === 4) straight = true;
      // q に打つこと自体が禁じ手なら活三ではない（1段だけ再帰的に判定）
      if (straight && this.rule === 'renju') {
        b[q] = EMPTY;
        const f = this.forbiddenReason(q, 1);
        b[q] = BLACK;
        if (f) straight = false;
      }
      b[q] = EMPTY;
      if (straight) return true;
    }
    return false;
  }

  // 黒の禁じ手なら理由を返す
  forbiddenReason(p, depth = 0) {
    if (this.rule !== 'renju') return null;
    const b = this.board;
    if (b[p] !== EMPTY) return null;
    b[p] = BLACK;
    let reason = null;
    try {
      let five = false, over = false;
      for (const [dx, dy] of DIRS) {
        const n = this.lineLen(p, BLACK, dx, dy);
        if (n === 5) five = true;
        if (n > 5) over = true;
      }
      if (five) return null; // 五ができるなら禁じ手にならない
      if (over) return (reason = '長連（6つ以上）');
      if (depth > 1) return null;
      let fours = 0, threes = 0;
      for (const [dx, dy] of DIRS) {
        if (this._isFourInDir(p, dx, dy)) fours++;
        else if (this._isOpenThreeInDir(p, dx, dy)) threes++;
      }
      if (fours >= 2) reason = '四四';
      else if (threes >= 2) reason = '三三';
    } finally {
      b[p] = EMPTY;
    }
    return reason;
  }

  check(p, color = this.toPlay) {
    if (this.over) return { ok: false, reason: '対局は終了しています' };
    if (p < 0 || p >= this.board.length) return { ok: false, reason: '盤外' };
    if (this.board[p] !== EMPTY) return { ok: false, reason: 'すでに石があります' };
    if (color === BLACK && this.rule === 'renju') {
      const f = this.forbiddenReason(p);
      if (f) return { ok: false, reason: `禁じ手です（${f}）` };
    }
    return { ok: true };
  }

  isLegal(p, color = this.toPlay) {
    return this.check(p, color).ok;
  }

  play(p) {
    const color = this.toPlay;
    const chk = this.check(p, color);
    if (!chk.ok) return chk;
    this.board[p] = color;
    this.moves.push({ color, point: p, captured: [] });
    this.toPlay = other(color);
    const line = this.winLineAt(p, color);
    if (line) {
      this.over = true;
      this.winLine = line;
      this.result = { winner: color, reason: 'five' };
    } else if (this.moves.length >= this.board.length) {
      this.over = true;
      this.result = { winner: 0, reason: 'full' };
    }
    return { ok: true, captured: [], win: !!line };
  }

  legalMoves(color = this.toPlay) {
    const r = [];
    for (let p = 0; p < this.board.length; p++) if (this.board[p] === EMPTY && this.isLegal(p, color)) r.push(p);
    return r;
  }
}

export { EMPTY, BLACK, WHITE };
