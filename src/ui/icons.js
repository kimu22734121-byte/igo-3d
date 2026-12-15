// メニューのアイコン（SVG 自作）
const g = (d) => `<svg viewBox="0 0 40 40" aria-hidden="true">${d}</svg>`;
const metal = `<defs><linearGradient id="mt" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ffffff"/><stop offset=".5" stop-color="#cfd3d9"/><stop offset="1" stop-color="#8c929c"/></linearGradient></defs>`;
const F = 'fill="url(#mt)"';
const S = 'stroke="url(#mt)" fill="none" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"';

const RAW = {
  newgame: g(`${metal}<ellipse cx="22" cy="26" rx="14" ry="6" ${F}/><ellipse cx="22" cy="24" rx="14" ry="6" fill="#2a2c31"/><ellipse cx="18" cy="16" rx="13" ry="5.5" ${F}/><ellipse cx="18" cy="14.5" rx="13" ry="5" fill="#f2f2f2"/>`),
  save: g(`${metal}<rect x="7" y="7" width="26" height="26" rx="2" ${F}/><rect x="12" y="7" width="15" height="9" fill="#2a2c31"/><rect x="22" y="8.5" width="3" height="6" ${F}/><rect x="11" y="21" width="18" height="10" fill="#2a2c31"/>`),
  undo: g(`${metal}<path d="M13 35V18c0-1.6 2.6-1.6 2.6 0v6V9c0-1.8 2.8-1.8 2.8 0v14V7c0-1.8 2.8-1.8 2.8 0v16V9c0-1.8 2.8-1.8 2.8 0v16l2-4c1-1.8 3.4-.6 2.6 1.3L24 35z" ${F}/>`),
  resume: g(`${metal}<path d="M12 8h16v4l-3 3v14l3 3v2H12v-2l3-3V15l-3-3z" ${F}/><rect x="17" y="15" width="6" height="14" fill="#2a2c31"/>`),
  hint: g(`${metal}<path d="M20 6a9 9 0 0 0-5 16.5V27h10v-4.5A9 9 0 0 0 20 6z" ${F}/><rect x="15" y="28.5" width="10" height="2.4" rx="1" ${F}/><rect x="16" y="32" width="8" height="2.4" rx="1" ${F}/><g stroke="#fff" stroke-width="1.6" stroke-linecap="round" opacity=".8"><path d="M5 15h-3M38 15h-3M8 5 6 3M32 5l2-2"/></g>`),
  judge: g(`${metal}<rect x="6" y="6" width="28" height="28" ${F}/><g fill="#2a2c31">${Array.from({ length: 16 }, (_, i) => {
    const x = i % 4, y = (i / 4) | 0;
    return (x + y) % 2 || x < 2 ? `<rect x="${8 + x * 6.5}" y="${8 + y * 6.5}" width="5" height="5"/>` : '';
  }).join('')}</g>`),
  pass: g(`${metal}<path d="M6 10c0-2 2-4 4-4h20c2 0 4 2 4 4v12c0 2-2 4-4 4H17l-7 6v-6c-2 0-4-2-4-4z" ${F}/><g fill="#2a2c31"><circle cx="13" cy="16" r="2"/><circle cx="20" cy="16" r="2"/><circle cx="27" cy="16" r="2"/></g>`),
  resign: g(`${metal}<path d="M10 5v31" ${S}/><path d="M11 7c6-3 10 3 18 0v13c-8 3-12-3-18 0z" ${F}/>`),
  settings: g(`${metal}<path d="M28 6a7 7 0 0 0-7 9L7 29a3 3 0 0 0 4 4l14-14a7 7 0 0 0 9-7l-4 4-4-1-1-4 4-4z" ${F}/>`),
  quit: g(`${metal}<path d="M32 8v14H12" ${S}/><path d="M17 15 10 22l7 7" ${S}/>`),
};

// SVG の id が重複しないよう、アイコンごとにグラデーション id を変える
export const ICONS = Object.fromEntries(Object.entries(RAW).map(([k, v]) => [k, v.replace(/id="mt"/g, `id="mt-${k}"`).replace(/url\(#mt\)/g, `url(#mt-${k})`)]));
