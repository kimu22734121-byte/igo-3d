// 小さな DOM ヘルパーとモーダル
export const $ = (s, r = document) => r.querySelector(s);
export const $$ = (s, r = document) => [...r.querySelectorAll(s)];

export function h(tag, attrs = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (k === 'class') el.className = v;
    else if (k === 'html') el.innerHTML = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (v === true) el.setAttribute(k, '');
    else if (v !== false && v != null) el.setAttribute(k, v);
  }
  for (const c of kids.flat()) if (c != null) el.append(c.nodeType ? c : document.createTextNode(c));
  return el;
}

let toastTimer = null;
export function toast(msg, ms = 2200) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), ms);
}

export const modalState = { open: 0 };

// buttons: [{label, value, primary}] → Promise<value>
export function modal({ title, body, buttons = [{ label: '閉じる', value: null }], onOpen, dismissible = true }) {
  return new Promise((resolve) => {
    modalState.open++;
    const wrap = h('div', { class: 'modal-wrap' });
    const box = h('div', { class: 'modal', role: 'dialog', 'aria-modal': 'true' });
    if (title) box.append(h('h2', {}, title));
    const b = h('div', { class: 'mbody' });
    if (typeof body === 'string') b.innerHTML = body;
    else if (body) b.append(body);
    box.append(b);
    const close = (v) => {
      if (!wrap.isConnected) return;
      wrap.remove();
      modalState.open--;
      resolve(v);
    };
    if (buttons.length) {
      const row = h('div', { class: 'mbtns' });
      for (const bt of buttons) row.append(h('button', { class: bt.primary ? 'primary' : '', onclick: () => close(bt.value) }, bt.label));
      box.append(row);
    }
    wrap.append(box);
    if (dismissible) wrap.addEventListener('pointerdown', (e) => e.target === wrap && close(null));
    $('#modal-root').append(wrap);
    if (onOpen) onOpen(box, close);
  });
}

// セグメント（ボタン群）入力
export function seg(options, value, onChange) {
  const el = h('div', { class: 'seg' });
  for (const o of options) {
    const btn = h('button', { type: 'button', class: o.value === value ? 'sel' : '' }, o.label);
    btn.addEventListener('click', () => {
      for (const c of el.children) c.classList.remove('sel');
      btn.classList.add('sel');
      onChange(o.value);
    });
    el.append(btn);
  }
  return el;
}

export function switchEl(on, onChange) {
  const el = h('button', { type: 'button', class: 'switch' + (on ? ' on' : ''), role: 'switch', 'aria-checked': String(!!on) });
  el.addEventListener('click', () => {
    on = !on;
    el.classList.toggle('on', on);
    el.setAttribute('aria-checked', String(on));
    onChange(on);
  });
  return el;
}

export function fmtTime(ms) {
  const s = Math.floor(ms / 1000);
  const hh = String(Math.floor(s / 3600)).padStart(2, '0');
  const mm = String(Math.floor((s % 3600) / 60)).padStart(2, '0');
  const ss = String(s % 60).padStart(2, '0');
  return `${hh}:${mm}:${ss}`;
}
