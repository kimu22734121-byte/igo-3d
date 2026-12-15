// プレイアウト用の高速な碁盤（周囲に番兵を置いた配列＋連のリスト＋擬似呼吸点）
export const EMPTY = 0, BLACK = 1, WHITE = 2, EDGE = 3;

export class FastBoard {
  constructor(size) {
    this.size = size;
    this.W = size + 2;
    const n = this.W * this.W;
    this.n = n;
    this.color = new Uint8Array(n);
    this.chain = new Int32Array(n); // 連の代表点
    this.next = new Int32Array(n); // 連内の循環リスト
    this.libs = new Int32Array(n); // 代表点にのみ有効（擬似呼吸点）
    this.stonesN = new Int32Array(n);
    this.ko = -1;
    this.dirs = [1, -1, this.W, -this.W];
    this.diag = [this.W + 1, this.W - 1, -this.W + 1, -this.W - 1];
    this.empties = new Int32Array(size * size);
    this.emptyIdx = new Int32Array(n).fill(-1);
    this.emptyCount = 0;
    this.captured = [0, 0, 0];
    this.reset();
  }

  reset() {
    const W = this.W;
    this.color.fill(EDGE);
    this.emptyCount = 0;
    this.emptyIdx.fill(-1);
    for (let y = 1; y <= this.size; y++)
      for (let x = 1; x <= this.size; x++) {
        const p = y * W + x;
        this.color[p] = EMPTY;
        this.emptyIdx[p] = this.emptyCount;
        this.empties[this.emptyCount++] = p;
      }
    this.ko = -1;
    this.captured = [0, 0, 0];
  }

  toFast(p) {
    const s = this.size;
    return ((p / s) | 0) * this.W + this.W + (p % s) + 1;
  }
  fromFast(q) {
    const W = this.W;
    return (((q / W) | 0) - 1) * this.size + ((q % W) - 1);
  }

  copyFrom(o) {
    this.color.set(o.color);
    this.chain.set(o.chain);
    this.next.set(o.next);
    this.libs.set(o.libs);
    this.stonesN.set(o.stonesN);
    this.empties.set(o.empties);
    this.emptyIdx.set(o.emptyIdx);
    this.emptyCount = o.emptyCount;
    this.ko = o.ko;
    this.captured = o.captured.slice();
  }

  // GoGame の盤面から構築
  loadFrom(board, ko = -1) {
    this.reset();
    for (let p = 0; p < board.length; p++) if (board[p]) this.place(this.toFast(p), board[p]);
    this.ko = ko >= 0 ? this.toFast(ko) : -1;
  }

  _removeEmpty(p) {
    const i = this.emptyIdx[p];
    const last = this.empties[--this.emptyCount];
    this.empties[i] = last;
    this.emptyIdx[last] = i;
    this.emptyIdx[p] = -1;
  }
  _addEmpty(p) {
    this.emptyIdx[p] = this.emptyCount;
    this.empties[this.emptyCount++] = p;
  }

  // 合法か（自殺手・コウを除く）
  legal(p, c) {
    if (this.color[p] !== EMPTY || p === this.ko) return false;
    const col = this.color, ch = this.chain, d = this.dirs;
    const opp = 3 - c;
    for (let i = 0; i < 4; i++) {
      const q = p + d[i];
      const qc = col[q];
      if (qc === EMPTY) return true;
      if (qc === EDGE) continue;
      const r = ch[q];
      const cnt = this._adjCount(p, r);
      if (qc === c) {
        if (this.libs[r] > cnt) return true;
      } else if (qc === opp) {
        if (this.libs[r] === cnt) return true;
      }
    }
    return false;
  }

  _adjCount(p, r) {
    const d = this.dirs, col = this.color, ch = this.chain;
    let n = 0;
    for (let i = 0; i < 4; i++) {
      const q = p + d[i];
      if (col[q] !== EMPTY && col[q] !== EDGE && ch[q] === r) n++;
    }
    return n;
  }

  // c にとっての眼形（自分で埋めると損な点）
  isEyeish(p, c) {
    const col = this.color, d = this.dirs;
    for (let i = 0; i < 4; i++) {
      const v = col[p + d[i]];
      if (v !== c && v !== EDGE) return false;
    }
    let bad = 0, edge = 0;
    const dg = this.diag;
    for (let i = 0; i < 4; i++) {
      const v = col[p + dg[i]];
      if (v === EDGE) edge = 1;
      else if (v === 3 - c) bad++;
    }
    return bad + edge < 2;
  }

  // 呼吸点1つ（アタリ）の連か
  inAtari(r) {
    // 擬似呼吸点では正確に分からないので、実際の空点を数える（2つ見つかったら打ち切り）
    let q = r, lib = -1;
    const d = this.dirs, col = this.color;
    do {
      for (let i = 0; i < 4; i++) {
        const n = q + d[i];
        if (col[n] === EMPTY) {
          if (lib === -1) lib = n;
          else if (lib !== n) return -1;
        }
      }
      q = this.next[q];
    } while (q !== r);
    return lib;
  }

  place(p, c) {
    const col = this.color, ch = this.chain, d = this.dirs, nx = this.next, libs = this.libs;
    const opp = 3 - c;
    col[p] = c;
    ch[p] = p;
    nx[p] = p;
    libs[p] = 0;
    this.stonesN[p] = 1;
    this._removeEmpty(p);
    for (let i = 0; i < 4; i++) {
      const q = p + d[i];
      const qc = col[q];
      if (qc === EMPTY) libs[p]++;
      else if (qc !== EDGE) libs[ch[q]]--;
    }
    let capturedN = 0, capturedPt = -1;
    for (let i = 0; i < 4; i++) {
      const q = p + d[i];
      const qc = col[q];
      if (qc === c) {
        const r1 = ch[p], r2 = ch[q];
        if (r1 !== r2) this._merge(r1, r2);
      } else if (qc === opp && libs[ch[q]] === 0) {
        const r = ch[q];
        const n = this.stonesN[r];
        capturedN += n;
        capturedPt = q;
        this._remove(r);
      }
    }
    this.captured[c] += capturedN;
    this.ko = -1;
    if (capturedN === 1) {
      const r = ch[p];
      if (this.stonesN[r] === 1 && libs[r] === 1) this.ko = capturedPt;
    }
    return capturedN;
  }

  _merge(a, b) {
    // 小さい方を大きい方へ
    if (this.stonesN[a] < this.stonesN[b]) {
      const t = a;
      a = b;
      b = t;
    }
    const ch = this.chain, nx = this.next;
    let q = b;
    do {
      ch[q] = a;
      q = nx[q];
    } while (q !== b);
    const t = nx[a];
    nx[a] = nx[b];
    nx[b] = t;
    this.stonesN[a] += this.stonesN[b];
    this.libs[a] += this.libs[b];
  }

  _remove(r) {
    const col = this.color, ch = this.chain, d = this.dirs, nx = this.next;
    let q = r;
    do {
      col[q] = EMPTY;
      this._addEmpty(q);
      q = nx[q];
    } while (q !== r);
    q = r;
    do {
      for (let i = 0; i < 4; i++) {
        const n = q + d[i];
        const v = col[n];
        if (v === BLACK || v === WHITE) this.libs[ch[n]]++;
      }
      q = nx[q];
    } while (q !== r);
  }

  // 面積計算（石＋眼）で黒−白
  areaScore(komi, ownership) {
    const W = this.W, col = this.color, d = this.dirs;
    let s = 0;
    for (let y = 1; y <= this.size; y++)
      for (let x = 1; x <= this.size; x++) {
        const p = y * W + x;
        let v = col[p];
        if (v === EMPTY) {
          let b = 0, w = 0;
          for (let i = 0; i < 4; i++) {
            const c = col[p + d[i]];
            if (c === BLACK) b++;
            else if (c === WHITE) w++;
          }
          v = b && !w ? BLACK : w && !b ? WHITE : 0;
        }
        if (v === BLACK) s++;
        else if (v === WHITE) s--;
        if (ownership) ownership[(y - 1) * this.size + (x - 1)] += v === BLACK ? 1 : v === WHITE ? -1 : 0;
      }
    return s - komi;
  }
}
