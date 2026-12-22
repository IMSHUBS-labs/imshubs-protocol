// Imshubs avatars. The head and its two-tone split follow the logo. Every feature comes from the
// wallet address, so a member looks the same on every platform and nobody uploads a photo.
// Returns an SVG string. No imports, so any site can copy this one file.
const INK = "#17132e";
const LINE = `stroke="${INK}" stroke-width="3" stroke-linejoin="round" stroke-linecap="round"`;
const HEAD = "M50 13L77 34L71 41L88 55L71 69L77 76L50 96L23 76L29 69L12 55L29 41L23 34Z";
const SPLIT = "M50 13L77 34L71 41L88 55L71 69L77 76L50 96L50 78L60 68L50 58L50 46L60 37L50 28Z";
const BACKGROUNDS = [["#cfc4ff", "#efeaff"], ["#ffd98a", "#fff1d2"], ["#a9ecd0", "#e2faf0"], ["#ffb9cf", "#ffe6ee"], ["#a8cdfd", "#e3effe"], ["#ffc3a6", "#ffe9dd"], ["#3b2f7a", "#251d55"], ["#6a4be6", "#8a70f2"]];
const SKINS = [["#8fd16a", "#64a844"], ["#9c88f5", "#6a4be6"], ["#74dcc4", "#3fae96"], ["#ff9f7a", "#e2704a"], ["#fdf6e3", "#d9cfb4"], ["#7fb4ff", "#4a83de"], ["#f58fb4", "#cf5a86"], ["#ffd35c", "#dda022"], ["#b9bfd6", "#858cab"]];
const GLOWS = ["#7CFFB2", "#ff7ac6", "#ffe14d", "#74e0ff", "#ff8a5c"];

const wide = (x, y, r) => `<circle cx="${x}" cy="${y}" r="${r}" fill="#fff" ${LINE}/><circle cx="${x + 1}" cy="${y + 1}" r="${r * 0.48}" fill="${INK}"/><circle cx="${x + 2.6}" cy="${y - 1.4}" r="${r * 0.19}" fill="#fff"/>`;
const gem = (x, y, r, glow) => `<path d="M${x} ${y - r - 2}L${x + r + 1} ${y}L${x} ${y + r + 2}L${x - r - 1} ${y}Z" fill="${INK}" ${LINE}/><path d="M${x} ${y - r * 0.55}L${x + r * 0.5} ${y}L${x} ${y + r * 0.55}L${x - r * 0.5} ${y}Z" fill="${glow}"/>`;
const cross = (x, y, r) => `<path d="M${x - r * 0.72} ${y - r * 0.72}L${x + r * 0.72} ${y + r * 0.72}M${x + r * 0.72} ${y - r * 0.72}L${x - r * 0.72} ${y + r * 0.72}" fill="none" stroke="${INK}" stroke-width="4.4" stroke-linecap="round"/>`;
const lidded = (x, y, r, _glow, dark) => `<circle cx="${x}" cy="${y}" r="${r}" fill="#fffbe0" ${LINE}/><circle cx="${x}" cy="${y + 2.5}" r="${r * 0.4}" fill="${INK}"/><path d="M${x - r} ${y}A${r} ${r} 0 0 1 ${x + r} ${y}Z" fill="${dark}" ${LINE}/>`;
const socket = (x, y, r, glow) => `<circle cx="${x}" cy="${y}" r="${r + 1}" fill="${INK}"/><circle cx="${x}" cy="${y}" r="${r * 0.45}" fill="${glow}"/>`;
const EYES = [wide, gem, cross, lidded, socket];

const pair = (left, right) => left(37, 53, 9) + right(63, 53, 9);
const uneven = (left, right) => left(37, 53, 9) + right(63, 53, 7);
const single = (left) => left(50, 52, 14);
const triple = (left, right) => left(33, 56, 7) + right(67, 56, 7) + left(50, 44, 7);
const masked = (_left, _right, glow) => `<path d="M24 55L33 46H67L76 55L67 64H33Z" fill="${INK}" ${LINE}/><path d="M37 55h9M54 55h9" stroke="${glow}" stroke-width="5" stroke-linecap="round"/>`;
const FACES = [pair, pair, uneven, single, triple, masked];

const MOUTHS = [
  `<path d="M38 76H62M43 72v8M50 72v8M57 72v8" fill="none" stroke="${INK}" stroke-width="2.8" stroke-linecap="round"/>`,
  `<path d="M39 73L61 73L56 82H44Z" fill="${INK}" ${LINE}/><path d="M43 73l2.5 4.5 2.5-4.5zM52 73l2.5 4.5 2.5-4.5z" fill="#fff"/>`,
  `<path d="M40 75l5 4 5-4 5 4 5-4" fill="none" ${LINE}/>`,
  `<path d="M40 74Q50 83 60 74" fill="none" ${LINE}/><path d="M53.5 78.5l1 5 3.6-6.4z" fill="#fff" stroke="${INK}" stroke-width="2" stroke-linejoin="round"/>`,
  `<path d="M41 74h18v6H41z" fill="#fff" ${LINE}/><path d="M47 74v6M53 74v6" stroke="${INK}" stroke-width="2.2"/>`,
];
const TOPS = [
  (_skin, dark) => `<path d="M27 37L15 27V8L29 21L37 27Z" fill="${dark}" ${LINE}/><path d="M73 37L85 27V8L71 21L63 27Z" fill="${dark}" ${LINE}/>`,
  (_skin, _dark, glow) => `<path d="M37 27L30 10L43 17L50 3L57 17L70 10L63 27L50 16Z" fill="${glow}" ${LINE}/>`,
  (_skin, _dark, glow) => `<path d="M34 28L27 12M66 28L73 12" ${LINE}/><path d="M27 5l6 6-6 6-6-6zM73 5l6 6-6 6-6-6z" fill="${glow}" ${LINE}/>`,
  (_skin, _dark, glow) => `<path d="M43 24L40 5L50 11L53 2L62 9L58 24L50 14Z" fill="${glow}" ${LINE}/>`,
  (skin) => `<path d="M21 46L9 41V26L25 36ZM79 46L91 41V26L75 36Z" fill="${skin}" ${LINE}/>`,
  () => "",
];
const scar = () => `<path d="M60 27l9 9M61.5 34l5-5" fill="none" stroke="${INK}" stroke-width="2.4" stroke-linecap="round"/>`;
const stone = (glow) => `<path d="M50 25l4.5 6-4.5 6-4.5-6z" fill="${glow}" stroke="${INK}" stroke-width="2.4" stroke-linejoin="round"/>`;
const stitch = () => `<path d="M20 57h9M23 53.5v7" stroke="${INK}" stroke-width="2.4" stroke-linecap="round"/>`;
const none = () => "";
const MARKS = [scar, stone, stitch, none];

// A small repeatable number source: the same address always gives the same sequence.
function sequence(text) {
  let s = 2166136261;
  for (const c of text) { s ^= c.charCodeAt(0); s = Math.imul(s, 16777619); }
  return () => {
    s = Math.imul(s ^ (s >>> 15), 2246822507); s = Math.imul(s ^ (s >>> 13), 3266489909); s ^= s >>> 16;
    return (s >>> 0) / 4294967296;
  };
}

export function avatar(address) {
  const key = String(address).toLowerCase(), next = sequence(key);
  const pick = (list) => list[Math.floor(next() * list.length)];
  const [skin, dark] = pick(SKINS);
  const [from, to] = pick(BACKGROUNDS.filter((b) => !b.includes(dark)));
  const glow = pick(GLOWS), first = pick(EYES), second = next() < 0.45 ? first : pick(EYES), face = pick(FACES);
  const left = (x, y, r) => (face === single && first === cross ? gem : first)(x, y, r, glow, dark);
  const right = (x, y, r) => second(x, y, r, glow, dark);
  const mouth = pick(MOUTHS), top = pick(TOPS), mark = pick(MARKS);
  const clash = face === triple || (face === masked && mark === stitch); // these would overlap
  const id = `av${key.slice(2)}`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><defs><linearGradient id="${id}" x1="0" y1="0" x2="1" y2="1"><stop stop-color="${from}"/><stop offset="1" stop-color="${to}"/></linearGradient></defs><rect width="100" height="100" fill="${from}"/><rect width="100" height="100" fill="url(#${id})"/>${top(skin, dark, glow)}<path d="${HEAD}" fill="${skin}"/><path d="${SPLIT}" fill="${dark}" opacity=".5"/><path d="${HEAD}" fill="none" ${LINE}/>${clash ? "" : mark(glow)}${face(left, right, glow)}${mouth}</svg>`;
}
