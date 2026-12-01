// The application icon artwork. scripts/make-icon.mjs draws it into
// build/icon.png, and iconSvg() gives the same shapes as SVG for the logo at
// the top of the side bar (src/renderer/logo.svg). Units are pixels of the
// 1024 x 1024 icon.

export const SIZE = 1024;

/** Background tile: a rounded square with a diagonal gradient from FROM (top left) to TO (bottom right). */
export const TILE = { x0: 40, y0: 40, x1: 984, y1: 984, r: 210, from: [37, 99, 235], to: [124, 58, 237] };
/**
 * Tile colours of each build. The dev build (electron-builder.dev.yml) has a
 * warm tile, so that it is easy to tell apart from the release in the taskbar.
 */
export const THEMES = {
  release: { from: TILE.from, to: TILE.to },
  dev: { from: [245, 158, 11], to: [220, 38, 38] },
};
/** White label with a punched hole on the left. */
export const LABEL = { x0: 170, y0: 300, x1: 854, y1: 724, r: 70 };
export const HOLE = { cx: 265, cy: 512, r: 42 };
/** Barcode on the label: one bar for each 1. */
export const BARS = [0, 1, 0, 1, 1, 0, 1, 0, 0, 1, 1, 0, 1, 0, 1, 1, 0, 0, 1, 0, 1, 1, 0, 1];
export const BARCODE = { x: 380, y0: 380, y1: 600, barWidth: 18 };
/** Text line under the barcode. */
export const TEXT_LINE = { x0: 380, y0: 630, x1: 760, y1: 662, r: 16 };
export const INK = [22, 24, 29];

const hex = (rgb) => `#${rgb.map((v) => v.toString(16).padStart(2, '0')).join('')}`;

function roundedRectPath({ x0, y0, x1, y1, r }) {
  return (
    `M${x0 + r} ${y0}H${x1 - r}A${r} ${r} 0 0 1 ${x1} ${y0 + r}V${y1 - r}A${r} ${r} 0 0 1 ${x1 - r} ${y1}` +
    `H${x0 + r}A${r} ${r} 0 0 1 ${x0} ${y1 - r}V${y0 + r}A${r} ${r} 0 0 1 ${x0 + r} ${y0}Z`
  );
}

/** The bars as runs of neighbouring bars, so that no hairline shows between them. */
function barRuns() {
  const runs = [];
  BARS.forEach((bar, i) => {
    if (!bar) return;
    const last = runs[runs.length - 1];
    if (last && last.end === i) last.end = i + 1;
    else runs.push({ start: i, end: i + 1 });
  });
  return runs;
}

/**
 * The icon as SVG, cropped to the tile. The same shapes as build/icon.png.
 * `id` names the gradient, so that two copies on one page do not share it.
 */
export function iconSvg(id = 'oyn-logo', theme = 'release') {
  const colours = THEMES[theme];
  const { x0, y0, x1, y1 } = TILE;
  const w = x1 - x0;
  const h = y1 - y0;
  const label = `${roundedRectPath(LABEL)}M${HOLE.cx - HOLE.r} ${HOLE.cy}a${HOLE.r} ${HOLE.r} 0 1 0 ${HOLE.r * 2} 0a${HOLE.r} ${HOLE.r} 0 1 0 ${-HOLE.r * 2} 0Z`;
  const bars = barRuns()
    .map(({ start, end }) => {
      const x = BARCODE.x + start * BARCODE.barWidth;
      return `M${x} ${BARCODE.y0}h${(end - start) * BARCODE.barWidth}v${BARCODE.y1 - BARCODE.y0}h${-(end - start) * BARCODE.barWidth}Z`;
    })
    .join('');
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${x0} ${y0} ${w} ${h}">`,
    `<defs><linearGradient id="${id}" x1="0" y1="0" x2="${SIZE}" y2="${SIZE}" gradientUnits="userSpaceOnUse">`,
    `<stop offset="0" stop-color="${hex(colours.from)}"/><stop offset="1" stop-color="${hex(colours.to)}"/></linearGradient></defs>`,
    `<path fill="url(#${id})" d="${roundedRectPath(TILE)}"/>`,
    `<path fill="#ffffff" fill-rule="evenodd" d="${label}"/>`,
    `<path fill="${hex(INK)}" d="${bars}${roundedRectPath(TEXT_LINE)}"/>`,
    '</svg>',
    '',
  ].join('\n');
}
