// Types of scripts/icon-art.mjs for the tests.
type Rgb = [number, number, number];

export declare const SIZE: number;
export declare const TILE: { x0: number; y0: number; x1: number; y1: number; r: number; from: Rgb; to: Rgb };
export declare const LABEL: { x0: number; y0: number; x1: number; y1: number; r: number };
export declare const HOLE: { cx: number; cy: number; r: number };
export declare const BARS: number[];
export declare const BARCODE: { x: number; y0: number; y1: number; barWidth: number };
export declare const TEXT_LINE: { x0: number; y0: number; x1: number; y1: number; r: number };
export declare const INK: Rgb;
export declare const THEMES: Record<'release' | 'dev', { from: Rgb; to: Rgb }>;
export declare function iconSvg(id?: string, theme?: 'release' | 'dev'): string;
