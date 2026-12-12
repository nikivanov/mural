export const cmykInks = ['Y', 'M', 'C', 'K'] as const;
export type CmykInk = typeof cmykInks[number];

/** Ideal ink coverage in [0, 1], with the shared neutral component assigned to K. */
export function inkCoverage(ink: CmykInk, r: number, g: number, b: number): number {
    const white = Math.max(r, g, b);
    if (ink === 'K') return 1 - white / 255;
    if (white === 0) return 0;
    const channel = ink === 'C' ? r : ink === 'M' ? g : b;
    return 1 - channel / white;
}
