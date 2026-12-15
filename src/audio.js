// 効果音・BGM・環境音はすべて Web Audio API でその場で合成する自作音源。
// （録音素材やフリー素材ファイルを使っていないため、著作権の問題がありません）
//  - 碁石の「カチッ」: 木の板の固有振動（モード合成）＋短いノイズ
//  - BGM: 琴風の撥弦音（Karplus-Strong 法）を都節音階でゆったり鳴らす生成音楽
//  - 環境音: かすかな風の音と、遠くの鹿威し（水音 → 竹が石を打つ「コン」）

const SCALE = [146.83, 220.0, 293.66, 311.13, 392.0, 440.0, 466.16, 587.33, 622.25, 783.99, 880.0];

export class AudioEngine {
  constructor(settings) {
    this.settings = settings;
    this.ctx = null;
    this.started = false;
  }

  // ユーザー操作の後で呼ぶ（ブラウザの自動再生制限のため）
  start() {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') this.ctx.resume();
      return;
    }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    const ctx = new AC();
    this.ctx = ctx;
    this.master = ctx.createGain();
    this.master.connect(ctx.destination);
    this.seGain = ctx.createGain();
    this.seGain.connect(this.master);
    this.bgmGain = ctx.createGain();
    this.bgmGain.connect(this.master);
    this.musicGain = ctx.createGain();
    this.musicGain.connect(this.bgmGain);
    this.ambGain = ctx.createGain();
    this.ambGain.connect(this.bgmGain);
    // リバーブ
    this.reverb = ctx.createConvolver();
    this.reverb.buffer = this._impulse(3.2, 2.6);
    this.reverbOut = ctx.createGain();
    this.reverbOut.gain.value = 0.55;
    this.reverb.connect(this.reverbOut);
    this.reverbOut.connect(this.musicGain);
    this.farReverb = ctx.createConvolver();
    this.farReverb.buffer = this._impulse(4.5, 2.0);
    this.farReverb.connect(this.ambGain);

    this.clicks = [0, 1, 2, 3].map((i) => this._clickBuffer(i));
    this.notes = SCALE.map((f) => this._pluck(f));
    this.apply();
    this._startMusic();
    this._startAmbience();
    document.addEventListener('visibilitychange', () => {
      if (!this.ctx) return;
      if (document.hidden) this.ctx.suspend();
      else this.ctx.resume();
    });
    this.started = true;
  }

  apply() {
    if (!this.ctx) return;
    const s = this.settings;
    const t = this.ctx.currentTime;
    this.seGain.gain.setTargetAtTime(s.seOn ? s.seVol * 1.2 : 0, t, 0.05);
    this.bgmGain.gain.setTargetAtTime(s.bgmOn ? s.bgmVol : 0, t, 0.3);
    this.ambGain.gain.setTargetAtTime(s.ambOn ? 1 : 0, t, 0.3);
  }

  _impulse(sec, decay) {
    const ctx = this.ctx;
    const len = Math.floor(ctx.sampleRate * sec);
    const buf = ctx.createBuffer(2, len, ctx.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const d = buf.getChannelData(ch);
      for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, decay);
    }
    return buf;
  }

  // 碁石を盤に打ちつける「カチッ」という音
  //  低い胴鳴り（コン）は入れず、硬いもの同士が当たる高く短い響きだけで作る。
  //  「カ」：当たった瞬間の鋭いノイズ ＋ 高い固有振動（数ミリ秒で消える）
  //  「チッ」：ごく短い2回目の当たり（石が落ち着く音）
  _clickBuffer(v) {
    const ctx = this.ctx;
    const sr = ctx.sampleRate;
    const len = Math.floor(sr * 0.07);
    const buf = ctx.createBuffer(1, len, sr);
    const d = buf.getChannelData(0);
    const j = 1 + (v - 1.5) * 0.04;
    const modes = [
      [3350 * j, 0.0075, 0.9],
      [4900 * j, 0.0055, 0.7],
      [6600 * j, 0.004, 0.45],
      [2650 * j, 0.009, 0.3],
    ];
    const second = 0.0045 + v * 0.0007; // 2回目の当たりまでの時間
    let prev = 0;
    for (let i = 0; i < len; i++) {
      const t = i / sr;
      let s = 0;
      for (const [f, dec, a] of modes) {
        s += Math.sin(2 * Math.PI * f * t) * Math.exp(-t / dec) * a;
        if (t > second) s += Math.sin(2 * Math.PI * f * 1.02 * (t - second)) * Math.exp(-(t - second) / (dec * 0.7)) * a * 0.35;
      }
      // 当たりの瞬間の鋭いノイズ（高い成分だけ残す）
      let n = (Math.random() * 2 - 1) * Math.exp(-t / 0.0009);
      if (t > second) n += (Math.random() * 2 - 1) * Math.exp(-(t - second) / 0.0006) * 0.4;
      const hp = n - prev;
      prev = n;
      s += hp * 0.9;
      // 最後の数ミリ秒で滑らかに消す
      const fade = Math.min(1, (len - i) / (sr * 0.004));
      d[i] = s * 0.55 * fade;
    }
    return buf;
  }

  // Karplus-Strong による琴風の音
  _pluck(freq) {
    const ctx = this.ctx;
    const sr = ctx.sampleRate;
    const len = Math.floor(sr * 4.5);
    const buf = ctx.createBuffer(1, len, sr);
    const d = buf.getChannelData(0);
    const N = Math.max(2, Math.round(sr / freq));
    const line = new Float32Array(N);
    let prev = 0;
    for (let i = 0; i < N; i++) {
      const r = Math.random() * 2 - 1;
      prev = prev * 0.55 + r * 0.45; // 柔らかめの撥
      line[i] = prev;
    }
    let idx = 0;
    const damp = freq > 500 ? 0.9965 : 0.998;
    for (let i = 0; i < len; i++) {
      const a = line[idx], b = line[(idx + 1) % N];
      const out = a;
      line[idx] = (a + b) * 0.5 * damp;
      idx = (idx + 1) % N;
      // 弦をはじいた瞬間の硬さ
      d[i] = out * (i < 200 ? 1 + (200 - i) / 400 : 1);
    }
    // 軽い揺れ（押し手の余韻）は再生時の detune で表現
    return buf;
  }

  _note(i, when, vel = 0.5, bend = 0) {
    const ctx = this.ctx;
    const src = ctx.createBufferSource();
    src.buffer = this.notes[Math.max(0, Math.min(this.notes.length - 1, i))];
    if (bend) {
      src.detune.setValueAtTime(0, when + 0.35);
      src.detune.linearRampToValueAtTime(bend, when + 0.8);
    }
    const g = ctx.createGain();
    g.gain.value = vel * 0.32;
    const pan = ctx.createStereoPanner ? ctx.createStereoPanner() : null;
    const lpf = ctx.createBiquadFilter();
    lpf.type = 'lowpass';
    lpf.frequency.value = 3200;
    src.connect(lpf);
    lpf.connect(g);
    if (pan) {
      pan.pan.value = (Math.random() - 0.5) * 0.6;
      g.connect(pan);
      pan.connect(this.musicGain);
      pan.connect(this.reverb);
    } else {
      g.connect(this.musicGain);
      g.connect(this.reverb);
    }
    src.start(when);
  }

  _startMusic() {
    const ctx = this.ctx;
    // ごく静かな持続音（笙のような響き）
    const drone = ctx.createGain();
    drone.gain.value = 0.0;
    drone.connect(this.musicGain);
    drone.connect(this.reverb);
    const f = ctx.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.value = 700;
    f.connect(drone);
    for (const [fr, a] of [[73.42, 0.5], [110, 0.35], [146.83, 0.22], [220.5, 0.1]]) {
      const o = ctx.createOscillator();
      o.type = 'triangle';
      o.frequency.value = fr;
      const og = ctx.createGain();
      og.gain.value = a;
      o.connect(og);
      og.connect(f);
      o.start();
    }
    const lfo = ctx.createOscillator();
    lfo.frequency.value = 0.05;
    const lg = ctx.createGain();
    lg.gain.value = 0.012;
    lfo.connect(lg);
    lg.connect(drone.gain);
    lfo.start();
    drone.gain.setValueAtTime(0, ctx.currentTime);
    drone.gain.linearRampToValueAtTime(0.02, ctx.currentTime + 6);

    let cur = 4;
    const phrase = () => {
      if (!this.ctx) return;
      const now = ctx.currentTime + 0.05;
      let t = now;
      const n = 1 + ((Math.random() * 4) | 0);
      for (let k = 0; k < n; k++) {
        cur += [-2, -1, -1, 1, 1, 2][(Math.random() * 6) | 0];
        if (cur < 1) cur = 2;
        if (cur > SCALE.length - 1) cur = SCALE.length - 3;
        const bend = Math.random() < 0.2 ? 100 : 0;
        this._note(cur, t, 0.35 + Math.random() * 0.35, bend);
        if (Math.random() < 0.18) this._note(Math.max(0, cur - 3), t + 0.02, 0.25);
        t += [0.35, 0.5, 0.7, 1.0][(Math.random() * 4) | 0];
      }
      // 低音の合いの手
      if (Math.random() < 0.3) this._note(Math.random() < 0.5 ? 0 : 1, now + 0.01, 0.35);
      const gap = 2.6 + Math.random() * 4.5 + (t - now);
      this._musicTimer = setTimeout(phrase, gap * 1000);
    };
    this._musicTimer = setTimeout(phrase, 1500);
  }

  _startAmbience() {
    const ctx = this.ctx;
    // かすかな風（ブラウンノイズ）
    const len = ctx.sampleRate * 6;
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = buf.getChannelData(0);
    let last = 0;
    for (let i = 0; i < len; i++) {
      last = (last + 0.02 * (Math.random() * 2 - 1)) / 1.02;
      d[i] = last * 3.2;
    }
    // ループの継ぎ目をならす
    for (let i = 0; i < 2000; i++) {
      const a = i / 2000;
      d[len - 2000 + i] = d[len - 2000 + i] * (1 - a) + d[i] * a;
    }
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.loop = true;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 380;
    const g = ctx.createGain();
    g.gain.value = 0.05;
    src.connect(lp);
    lp.connect(g);
    g.connect(this.ambGain);
    src.start();

    const schedule = (first) => {
      const wait = first ? 9000 + Math.random() * 8000 : 25000 + Math.random() * 30000;
      this._shishiTimer = setTimeout(() => {
        this.shishiOdoshi();
        schedule(false);
      }, wait);
    };
    schedule(true);
  }

  // 遠くの鹿威し
  shishiOdoshi() {
    if (!this.ctx) return;
    const ctx = this.ctx;
    const t0 = ctx.currentTime + 0.05;
    // 水が溜まる音（ちょろちょろ）
    for (let i = 0; i < 14; i++) {
      const t = t0 + i * 0.09 + Math.random() * 0.05;
      const o = ctx.createOscillator();
      o.type = 'sine';
      const f = 900 + Math.random() * 900;
      o.frequency.setValueAtTime(f, t);
      o.frequency.exponentialRampToValueAtTime(f * 1.6, t + 0.04);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(0.012, t + 0.005);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.05);
      o.connect(g);
      g.connect(this.farReverb);
      g.connect(this.ambGain);
      o.start(t);
      o.stop(t + 0.07);
    }
    // 竹が石を打つ「コン」
    const tk = t0 + 1.5;
    const sr = ctx.sampleRate;
    const len = Math.floor(sr * 1.2);
    const buf = ctx.createBuffer(1, len, sr);
    const d = buf.getChannelData(0);
    const modes = [
      [415, 0.22, 1],
      [1090, 0.08, 0.45],
      [2010, 0.035, 0.2],
      [2950, 0.02, 0.1],
    ];
    for (let i = 0; i < len; i++) {
      const t = i / sr;
      let s = 0;
      for (const [f, dec, a] of modes) s += Math.sin(2 * Math.PI * f * t) * Math.exp(-t / dec) * a;
      s += (Math.random() * 2 - 1) * Math.exp(-t / 0.003) * 0.6;
      d[i] = s * 0.5;
    }
    const src = ctx.createBufferSource();
    src.buffer = buf;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 2200; // 遠くの音なので高音をおさえる
    const dry = ctx.createGain();
    dry.gain.value = 0.16;
    const wet = ctx.createGain();
    wet.gain.value = 0.22;
    src.connect(lp);
    lp.connect(dry);
    lp.connect(wet);
    dry.connect(this.ambGain);
    wet.connect(this.farReverb);
    src.start(tk);
    // 竹が戻る小さな音
    const src2 = ctx.createBufferSource();
    src2.buffer = buf;
    src2.playbackRate.value = 1.35;
    const g2 = ctx.createGain();
    g2.gain.value = 0.05;
    src2.connect(lp);
    lp.connect(g2);
    src2.start(tk + 0.42);
  }

  click(strength = 1) {
    if (!this.ctx || !this.settings.seOn) return;
    const ctx = this.ctx;
    const src = ctx.createBufferSource();
    src.buffer = this.clicks[(Math.random() * this.clicks.length) | 0];
    src.playbackRate.value = 0.96 + Math.random() * 0.08;
    const g = ctx.createGain();
    g.gain.value = 0.9 * strength;
    src.connect(g);
    g.connect(this.seGain);
    // ほんの少しだけ部屋の響き
    const r = ctx.createGain();
    r.gain.value = 0.015 * strength; // 響きを足しすぎると「コン」に聞こえるので控えめに
    g.connect(r);
    r.connect(this.reverb);
    src.start();
  }

  // 取った石をつまみ上げる音
  pickup(n) {
    if (!this.ctx || !this.settings.seOn) return;
    const k = Math.min(5, Math.max(1, n));
    for (let i = 0; i < k; i++) {
      setTimeout(() => this.click(0.25 + Math.random() * 0.15), 120 + i * 70 + Math.random() * 40);
    }
  }

  // 決定ボタンなどの小さな音
  ui() {
    if (!this.ctx || !this.settings.seOn) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;
    const o = ctx.createOscillator();
    o.type = 'sine';
    o.frequency.setValueAtTime(1320, t);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.06, t + 0.005);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.18);
    o.connect(g);
    g.connect(this.seGain);
    o.start(t);
    o.stop(t + 0.2);
  }

  // 終局のチャイム（琴の和音）
  fanfare(win) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime + 0.05;
    const seq = win ? [2, 4, 5, 7, 9] : [5, 4, 2, 1];
    seq.forEach((n, i) => this._note(n, t + i * 0.22, 0.6));
  }
}
