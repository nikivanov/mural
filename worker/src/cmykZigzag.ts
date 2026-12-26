import { RequestTypes, updateStatusFn } from './types';
import { createRasterField, RasterChannel } from './rasterField';
import { finalizeCommands, FinalizedCommands, generateZigZagRaw } from './zigzag';

export type CmykChannel = Exclude<RasterChannel, 'luma'>;

export type CmykChannelResult = FinalizedCommands & { id: CmykChannel };

/** Light to dark: the order the channels should be drawn in, so a light marker never
 *  drags through dark ink. */
export const CMYK_CHANNELS: CmykChannel[] = ['yellow', 'magenta', 'cyan', 'black'];

/** Scan line angles 45° apart, spreading the four channels evenly over the 180° a set of
 *  lines can take. Black, the most visible ink, goes on a diagonal, where the eye notices
 *  the pattern least. */
const CHANNEL_ANGLE: Record<CmykChannel, number> = {
    yellow: 0,
    black: 45,
    cyan: 90,
    magenta: 135,
};

const CHANNEL_LABEL: Record<CmykChannel, string> = {
    yellow: 'Yellow',
    magenta: 'Magenta',
    cyan: 'Cyan',
    black: 'Black',
};

export function renderCmykZigZag(
    request: RequestTypes.RenderCmykZigZagRequest,
    updateStatus: updateStatusFn,
): CmykChannelResult[] {
    const { imageData, widthMm, heightMm, brightness, contrast, blackPoint, whitePoint, gamma, angleOffset, liftBelow } = request;

    return CMYK_CHANNELS.map((channel) => {
        const label = CHANNEL_LABEL[channel];
        updateStatus(`${label}: sampling image`);
        const field = createRasterField(imageData, widthMm, heightMm, { channel, brightness, contrast, blackPoint, whitePoint, gamma });
        const raw = generateZigZagRaw(field, {
            ...request,
            angle: angleOffset + CHANNEL_ANGLE[channel],
            liftOnTransparent: true,
            liftBelow,
            statusPrefix: `${label}: `,
        }, updateStatus);
        const result = finalizeCommands(raw, request.placement, widthMm, heightMm, (s) => updateStatus(`${label}: ${s}`));
        return { id: channel, ...result };
    });
}
