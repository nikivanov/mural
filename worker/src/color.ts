import paper from 'paper';

export type Rgb = { r: number; g: number; b: number };
export type Lab = { l: number; a: number; b: number };

/** Below this alpha a color counts as invisible */
const MIN_ALPHA = 0.05;

function toHexByte(v: number): string {
    return Math.round(Math.min(1, Math.max(0, v)) * 255).toString(16).padStart(2, '0');
}

/** 6 lowercase hex digits, no '#' */
export function rgbToHex({ r, g, b }: Rgb): string {
    return toHexByte(r) + toHexByte(g) + toHexByte(b);
}

export function hexToRgb(hex: string): Rgb {
    const n = parseInt(hex, 16);
    return { r: ((n >> 16) & 255) / 255, g: ((n >> 8) & 255) / 255, b: (n & 255) / 255 };
}

function srgbToLinear(c: number): number {
    return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

/** CIE L*a*b* under D65 */
export function rgbToLab({ r, g, b }: Rgb): Lab {
    const R = srgbToLinear(r), G = srgbToLinear(g), B = srgbToLinear(b);
    const x = (R * 0.4124 + G * 0.3576 + B * 0.1805) / 0.95047;
    const y = R * 0.2126 + G * 0.7152 + B * 0.0722;
    const z = (R * 0.0193 + G * 0.1192 + B * 0.9505) / 1.08883;
    const f = (t: number) => (t > 216 / 24389 ? Math.cbrt(t) : (24389 / 27 * t + 16) / 116);
    const fx = f(x), fy = f(y), fz = f(z);
    return { l: 116 * fy - 16, a: 500 * (fx - fy), b: 200 * (fy - fz) };
}

/** CIE76 color difference */
export function deltaE(p: Lab, q: Lab): number {
    return Math.sqrt((p.l - q.l) ** 2 + (p.a - q.a) ** 2 + (p.b - q.b) ** 2);
}

/** The color a marker would draw for a paper.js fill or stroke, as hex; null when nothing would show.
 *  Gradients are drawn in the average of their stop colors. */
export function paperColorToHex(color: paper.Color | null | undefined): string | null {
    if (!color) return null;
    if (color.type === 'gradient') {
        const stops = color.gradient?.stops ?? [];
        const visible = stops.map((s) => s.color).filter((c) => c && c.alpha >= MIN_ALPHA);
        if (visible.length === 0) return null;
        const sum = visible.reduce((acc, c) => ({ r: acc.r + c.red, g: acc.g + c.green, b: acc.b + c.blue }), { r: 0, g: 0, b: 0 });
        return rgbToHex({ r: sum.r / visible.length, g: sum.g / visible.length, b: sum.b / visible.length });
    }
    if (color.alpha < MIN_ALPHA) return null;
    return rgbToHex({ r: color.red, g: color.green, b: color.blue });
}

export type ColorGroup = {
    /** The group's heaviest color: the marker to draw it with */
    id: string;
    members: string[];
    lab: Lab;
};

export const PAPER_COLOR = 'ffffff';
/** How close to white a color must be to count as the paper when colors aren't merged */
const MIN_PAPER_DELTA_E = 3;
const PAPER_LAB = rgbToLab(hexToRgb(PAPER_COLOR));

/** The color is close enough to white to be left as the paper rather than drawn */
export function isPaperColor(hex: string, threshold: number | null): boolean {
    return deltaE(rgbToLab(hexToRgb(hex)), PAPER_LAB) < Math.max(threshold ?? 0, MIN_PAPER_DELTA_E);
}

/**
 * Groups colors that are within threshold (ΔE) of a group's representative; with a null threshold
 * only identical colors share a group. Heavier colors are placed first and become representatives,
 * so every group is drawn in a color the image really uses. Deterministic for the same input.
 * Groups come back lightest first, the order to draw them in.
 */
export function groupColors(weights: Map<string, number>, threshold: number | null): ColorGroup[] {
    const colors = [...weights.entries()]
        .map(([hex, weight]) => ({ hex, weight, lab: rgbToLab(hexToRgb(hex)) }))
        // Ties broken by hex so the result never depends on the SVG's element order
        .sort((p, q) => q.weight - p.weight || (p.hex < q.hex ? -1 : 1));

    const groups: ColorGroup[] = [];
    for (const c of colors) {
        const group = threshold == null ? undefined : groups.find((g) => deltaE(g.lab, c.lab) <= threshold);
        if (group) group.members.push(c.hex);
        else groups.push({ id: c.hex, members: [c.hex], lab: c.lab });
    }
    return groups.sort((p, q) => q.lab.l - p.lab.l || (p.id < q.id ? -1 : 1));
}
