// 自動保存・保存枠・SGF（棋譜ファイル）の読み書き
const KEY_AUTO = 'igo3d.autosave.v1';
const KEY_SLOTS = 'igo3d.slots.v1';
const KEY_SETTINGS = 'igo3d.settings.v1';

function safeGet(k) {
  try {
    const v = localStorage.getItem(k);
    return v ? JSON.parse(v) : null;
  } catch {
    return null;
  }
}
function safeSet(k, v) {
  try {
    if (v == null) localStorage.removeItem(k);
    else localStorage.setItem(k, JSON.stringify(v));
  } catch {
    /* 容量不足などは無視 */
  }
}

export const autosave = {
  load: () => safeGet(KEY_AUTO),
  save: (rec) => safeSet(KEY_AUTO, rec),
  clear: () => safeSet(KEY_AUTO, null),
};

export const slots = {
  list() {
    const s = safeGet(KEY_SLOTS) || [];
    while (s.length < 5) s.push(null);
    return s.slice(0, 5);
  },
  save(i, rec) {
    const s = this.list();
    s[i] = { ...rec, savedAt: Date.now() };
    safeSet(KEY_SLOTS, s);
  },
  remove(i) {
    const s = this.list();
    s[i] = null;
    safeSet(KEY_SLOTS, s);
  },
};

export const DEFAULT_SETTINGS = {
  bgmOn: true,
  bgmVol: 0.5,
  seOn: true,
  seVol: 0.8,
  ambOn: true,
  touchConfirm: true,
  showCoords: true,
  // 対局の設定（前回の選択を覚えておく）
  go: { size: 19, color: 1, handicap: 0, komi: 6.5, level: 0 },
  gomoku: { size: 15, color: 1, level: 0, rule: 'free' },
};

export function loadSettings() {
  const s = safeGet(KEY_SETTINGS) || {};
  return {
    ...DEFAULT_SETTINGS,
    ...s,
    go: { ...DEFAULT_SETTINGS.go, ...(s.go || {}) },
    gomoku: { ...DEFAULT_SETTINGS.gomoku, ...(s.gomoku || {}) },
  };
}
export function saveSettings(s) {
  safeSet(KEY_SETTINGS, s);
}

// ---------------- SGF ----------------
const letters = 'abcdefghijklmnopqrstuvwxyz';
const enc = (size, p) => (p < 0 ? '' : letters[p % size] + letters[(p / size) | 0]);
const esc = (s) => String(s).replace(/\\/g, '\\\\').replace(/]/g, '\\]');

// rec: {kind, size, komi, handicap, userColor, level, rule, moves:[point], handicapPoints:[...], result}
export function toSGF(rec, extra = {}) {
  const gm = rec.kind === 'gomoku' ? 4 : 1;
  const names = { cpu: extra.cpuName || 'CPU', you: 'あなた' };
  const pb = rec.userColor === 1 ? names.you : names.cpu;
  const pw = rec.userColor === 1 ? names.cpu : names.you;
  const date = new Date().toISOString().slice(0, 10);
  let s = `(;GM[${gm}]FF[4]CA[UTF-8]AP[igo-3d:1.0]SZ[${rec.size}]DT[${date}]PB[${esc(pb)}]PW[${esc(pw)}]`;
  if (rec.kind === 'go') {
    s += `KM[${rec.komi}]RU[Japanese]`;
    if (rec.handicap >= 2) {
      s += `HA[${rec.handicap}]AB` + (rec.handicapPoints || []).map((p) => `[${enc(rec.size, p)}]`).join('');
    }
  }
  if (rec.resultText) s += `RE[${esc(rec.resultText)}]`;
  const meta = { kind: rec.kind, userColor: rec.userColor, level: rec.level, rule: rec.rule, handicap: rec.handicap, komi: rec.komi, times: rec.times, over: rec.over, result: rec.result };
  s += `IG[${esc(JSON.stringify(meta))}]`;
  s += '\n';
  let color = rec.kind === 'go' && rec.handicap >= 2 ? 2 : 1;
  rec.moves.forEach((p, i) => {
    s += `;${color === 1 ? 'B' : 'W'}[${enc(rec.size, p)}]`;
    if (i % 10 === 9) s += '\n';
    color = 3 - color;
  });
  s += ')\n';
  return s;
}

// 本譜（最初の変化）のみを読む簡易パーサ
export function fromSGF(text) {
  const props = [];
  let i = text.indexOf('(');
  if (i < 0) throw new Error('SGF ではありません');
  let depth = 0;
  let node = null;
  while (i < text.length) {
    const ch = text[i];
    if (ch === '(') {
      depth++;
      if (depth > 1) {
        // 変化は読み飛ばす
        let d = 1;
        i++;
        while (i < text.length && d > 0) {
          if (text[i] === '\\') i++;
          else if (text[i] === '[') {
            i++;
            while (i < text.length && text[i] !== ']') {
              if (text[i] === '\\') i++;
              i++;
            }
          } else if (text[i] === '(') d++;
          else if (text[i] === ')') d--;
          i++;
        }
        depth--;
        continue;
      }
      i++;
    } else if (ch === ')') {
      break;
    } else if (ch === ';') {
      node = {};
      props.push(node);
      i++;
    } else if (/[A-Za-z]/.test(ch)) {
      let id = '';
      while (/[A-Za-z]/.test(text[i])) id += text[i++];
      const vals = [];
      while (true) {
        while (/\s/.test(text[i])) i++;
        if (text[i] !== '[') break;
        i++;
        let v = '';
        while (i < text.length && text[i] !== ']') {
          if (text[i] === '\\') i++;
          v += text[i++];
        }
        i++;
        vals.push(v);
      }
      if (node) node[id.replace(/[a-z]/g, '')] = vals;
    } else i++;
  }
  if (!props.length) throw new Error('SGF の中身がありません');
  const root = props[0];
  const size = parseInt((root.SZ || ['19'])[0], 10);
  const gm = parseInt((root.GM || ['1'])[0], 10);
  let meta = {};
  try {
    if (root.IG) meta = JSON.parse(root.IG[0]);
  } catch {
    meta = {};
  }
  const dec = (v) => {
    if (!v || v === 'tt' && size <= 19) return -1;
    const x = letters.indexOf(v[0]), y = letters.indexOf(v[1]);
    return y * size + x;
  };
  const moves = [];
  for (const n of props) {
    if (n.B) moves.push(dec(n.B[0]));
    else if (n.W) moves.push(dec(n.W[0]));
  }
  const kind = meta.kind || (gm === 4 ? 'gomoku' : 'go');
  const handicap = parseInt((root.HA || [meta.handicap || 0])[0], 10) || 0;
  return {
    kind,
    size,
    komi: root.KM ? parseFloat(root.KM[0]) : meta.komi ?? 6.5,
    handicap: kind === 'go' ? handicap : 0,
    userColor: meta.userColor || 1,
    level: meta.level ?? 0,
    rule: meta.rule || 'free',
    moves,
    times: meta.times || { 1: 0, 2: 0 },
    over: !!meta.over,
    result: meta.result || null,
  };
}
