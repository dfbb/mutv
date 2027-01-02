/**
 * color.mjs — Zero-dependency color parser shared by Node CLI and browser preview.
 * Accepts R:G:B (0-255), #rgb / #rrggbb hex, or standard CSS named colors.
 */

const CSS_NAMED_COLORS = new Set([
  'aliceblue','antiquewhite','aqua','aquamarine','azure','beige','bisque','black','blanchedalmond','blue',
  'blueviolet','brown','burlywood','cadetblue','chartreuse','chocolate','coral','cornflowerblue','cornsilk','crimson',
  'cyan','darkblue','darkcyan','darkgoldenrod','darkgray','darkgreen','darkgrey','darkkhaki','darkmagenta','darkolivegreen',
  'darkorange','darkorchid','darkred','darksalmon','darkseagreen','darkslateblue','darkslategray','darkslategrey','darkturquoise','darkviolet',
  'deeppink','deepskyblue','dimgray','dimgrey','dodgerblue','firebrick','floralwhite','forestgreen','fuchsia','gainsboro',
  'ghostwhite','gold','goldenrod','gray','green','greenyellow','grey','honeydew','hotpink','indianred',
  'indigo','ivory','khaki','lavender','lavenderblush','lawngreen','lemonchiffon','lightblue','lightcoral','lightcyan',
  'lightgoldenrodyellow','lightgray','lightgreen','lightgrey','lightpink','lightsalmon','lightseagreen','lightskyblue','lightslategray','lightslategrey',
  'lightsteelblue','lightyellow','lime','limegreen','linen','magenta','maroon','mediumaquamarine','mediumblue','mediumorchid',
  'mediumpurple','mediumseagreen','mediumslateblue','mediumspringgreen','mediumturquoise','mediumvioletred','midnightblue','mintcream','mistyrose','moccasin',
  'navajowhite','navy','oldlace','olive','olivedrab','orange','orangered','orchid','palegoldenrod','palegreen',
  'paleturquoise','palevioletred','papayawhip','peachpuff','peru','pink','plum','powderblue','purple','rebeccapurple',
  'red','rosybrown','royalblue','saddlebrown','salmon','sandybrown','seagreen','seashell','sienna','silver',
  'skyblue','slateblue','slategray','slategrey','snow','springgreen','steelblue','tan','teal','thistle',
  'tomato','turquoise','violet','wheat','white','whitesmoke','yellow','yellowgreen',
]);

/**
 * Parse CLI/preview color string into a valid CSS color string, or undefined if invalid.
 */
export function parseFontColor(raw) {
  const s = String(raw ?? '').trim();
  if (!s) return undefined;
  const rgb = s.match(/^(\d{1,3}):(\d{1,3}):(\d{1,3})$/);
  if (rgb) {
    const [r, g, b] = rgb.slice(1).map((v) => Number.parseInt(v, 10));
    if (r <= 255 && g <= 255 && b <= 255) return `rgb(${r}, ${g}, ${b})`;
    return undefined;
  }
  const hex3 = s.match(/^#([0-9a-fA-F]{3})$/);
  if (hex3) {
    const [r, g, b] = hex3[1].split('').map((ch) => Number.parseInt(ch + ch, 16));
    return `rgb(${r}, ${g}, ${b})`;
  }
  const hex6 = s.match(/^#([0-9a-fA-F]{6})$/);
  if (hex6) {
    const r = Number.parseInt(hex6[1].slice(0, 2), 16);
    const g = Number.parseInt(hex6[1].slice(2, 4), 16);
    const b = Number.parseInt(hex6[1].slice(4, 6), 16);
    return `rgb(${r}, ${g}, ${b})`;
  }
  const lower = s.toLowerCase();
  if (CSS_NAMED_COLORS.has(lower)) return lower;
  return undefined;
}

/**
 * Format CSS color string (rgb(...) or #hex or named color) back to CLI format.
 */
export function formatColorForCli(raw) {
  if (!raw) return undefined;
  const parsed = parseFontColor(raw);
  if (!parsed) return undefined;
  const m = parsed.match(/^rgb\((\d+),\s*(\d+),\s*(\d+)\)$/);
  if (m) return `${m[1]}:${m[2]}:${m[3]}`;
  return parsed;
}
