import { renderCommandsToSvgJson } from "./toSvgJson";
import { renderSvgJsonToCommands } from "./toCommands";
import { vectorizeImageData } from './vectorizer';
import { renderRasterZigZag } from './zigzag';
import { renderCmykZigZag } from './cmykZigzag';
import { renderFiniteCurve } from './finiteCurve';
import { renderSvgMulticolor } from './svgMulticolor';
import { RequestTypes } from "./types";

const updateStatusFn = (status: string) => {
    self.postMessage({
        type: "status",
        payload: status,
    });
};

self.onmessage = async (e: MessageEvent<any>) => {
    if (isVectorizeRequest(e.data)) {
        vectorize(e.data);
    } else if (isRenderSvgRequest(e.data)) {
        await render(e.data);
    } else if (isRenderSvgMulticolorRequest(e.data)) {
        const result = renderSvgMulticolor(e.data, updateStatusFn);
        postChannels(result.channels, { sourceColorCount: result.sourceColorCount });
    } else if (isRenderRasterZigZagRequest(e.data)) {
        renderZigZag(e.data);
    } else if (isRenderCmykZigZagRequest(e.data)) {
        postChannels(renderCmykZigZag(e.data, updateStatusFn));
    } else if (isRenderFiniteCurveRequest(e.data)) {
        await renderFiniteCurveRequest(e.data);
    } else {
        throw new Error("Bad request");
    }
};

function vectorize(request: RequestTypes.VectorizeRequest) {
    updateStatusFn("Vectorizing");
    const svgString = vectorizeImageData(request.raster, request.turdSize);
    self.postMessage({
        type: "vectorizer",
        payload: {
            svg: svgString,
        }
    });
}

async function render(request: RequestTypes.RenderSVGRequest) {
    const renderResult = await renderSvgJsonToCommands(
        request,
        updateStatusFn,
    )
    const resultSvgJson = renderCommandsToSvgJson(renderResult.commands, renderResult.width, renderResult.height, updateStatusFn);
    self.postMessage({
        type: "renderer",
        payload: {
            commands: renderResult.commands,
            svgJson: resultSvgJson,
            distance: renderResult.distance,
            drawDistance: renderResult.drawDistance,
            penLiftCount: renderResult.penLiftCount,
        }
    });
}

function isVectorizeRequest(obj: any): obj is RequestTypes.VectorizeRequest {
    if (!('type' in obj) || obj.type !== 'vectorize') {
        return false;
    }

    if (!('raster' in obj) || typeof obj.raster !== 'object') {
        return false;
    }

    if (!('turdSize' in obj) || typeof obj.turdSize !== 'number') {
        return false;
    }

    return true;
}


function renderZigZag(request: RequestTypes.RenderRasterZigZagRequest) {
    const result = renderRasterZigZag(request, updateStatusFn);
    self.postMessage({
        type: "renderer",
        payload: {
            commands: result.commands,
            svgJson: result.svgJson,
            distance: result.distance,
            drawDistance: result.drawDistance,
            penLiftCount: result.penLiftCount,
        }
    });
}

type ChannelResult = { commands: string[], svgJson: string, distance: number, drawDistance: number, penLiftCount: number };

function postChannels(channels: ChannelResult[], extra: Record<string, unknown> = {}) {
    // The top-level fields describe all channels together; each channel is drawn on its own.
    self.postMessage({
        type: "renderer",
        payload: {
            ...extra,
            commands: channels[0]?.commands ?? [],
            svgJson: channels[0]?.svgJson ?? '',
            distance: +channels.reduce((sum, c) => sum + c.distance, 0).toFixed(1),
            drawDistance: +channels.reduce((sum, c) => sum + c.drawDistance, 0).toFixed(1),
            penLiftCount: channels.reduce((sum, c) => sum + c.penLiftCount, 0),
            channels,
        }
    });
}

async function renderFiniteCurveRequest(request: RequestTypes.RenderFiniteCurveRequest) {
    const result = await renderFiniteCurve(request, updateStatusFn);
    self.postMessage({
        type: "renderer",
        payload: {
            commands: result.commands,
            svgJson: result.svgJson,
            distance: result.distance,
            drawDistance: result.drawDistance,
            penLiftCount: result.penLiftCount,
        }
    });
}

function isRenderRasterZigZagRequest(obj: any): obj is RequestTypes.RenderRasterZigZagRequest {
    return typeof obj === 'object' && obj !== null && obj.type === 'renderRasterZigZag'
        && typeof obj.widthMm === 'number'
        && typeof obj.heightMm === 'number'
        && typeof obj.homeX === 'number'
        && typeof obj.homeY === 'number'
        && typeof obj.lineSpacing === 'number'
        && typeof obj.amplitude === 'number'
        && typeof obj.brightness === 'number'
        && typeof obj.contrast === 'number'
        && typeof obj.blackPoint === 'number'
        && typeof obj.whitePoint === 'number'
        && typeof obj.gamma === 'number'
        && typeof obj.angle === 'number'
        && typeof obj.continuousPath === 'boolean'
        && typeof obj.imageLeft === 'number'
        && typeof obj.imageTop === 'number'
        && typeof obj.imageRight === 'number'
        && typeof obj.imageBottom === 'number';
}

function isRenderCmykZigZagRequest(obj: any): obj is RequestTypes.RenderCmykZigZagRequest {
    return typeof obj === 'object' && obj !== null && obj.type === 'renderCmykZigZag'
        && typeof obj.widthMm === 'number'
        && typeof obj.heightMm === 'number'
        && typeof obj.homeX === 'number'
        && typeof obj.homeY === 'number'
        && typeof obj.lineSpacing === 'number'
        && typeof obj.amplitude === 'number'
        && typeof obj.brightness === 'number'
        && typeof obj.contrast === 'number'
        && typeof obj.blackPoint === 'number'
        && typeof obj.whitePoint === 'number'
        && typeof obj.gamma === 'number'
        && typeof obj.angleOffset === 'number'
        && typeof obj.liftBelow === 'number'
        && typeof obj.continuousPath === 'boolean'
        && typeof obj.imageLeft === 'number'
        && typeof obj.imageTop === 'number'
        && typeof obj.imageRight === 'number'
        && typeof obj.imageBottom === 'number';
}

function isRenderFiniteCurveRequest(obj: any): obj is RequestTypes.RenderFiniteCurveRequest {
    return typeof obj === 'object' && obj !== null && obj.type === 'renderFiniteCurve'
        && typeof obj.widthMm === 'number'
        && typeof obj.heightMm === 'number'
        && typeof obj.homeX === 'number'
        && typeof obj.homeY === 'number'
        && typeof obj.resolution === 'number'
        && typeof obj.contrast === 'number'
        && typeof obj.whiteCutoff === 'number'
        && typeof obj.invert === 'boolean';
}

function isRenderSvgMulticolorRequest(obj: any): obj is RequestTypes.RenderSvgMulticolorRequest {
    return typeof obj === 'object' && obj !== null && obj.type === 'renderSvgMulticolor'
        && isRenderSvgRequest({ ...obj, type: 'renderSvg' })
        && typeof obj.mergeColors === 'boolean'
        && typeof obj.mergeThreshold === 'number'
        && typeof obj.colorGap === 'number' && obj.colorGap >= 0;
}

function isRenderSvgRequest(obj: any): obj is RequestTypes.RenderSVGRequest {
    if (!('type' in obj) || obj.type !== 'renderSvg') {
        return false;
    }

    if (!('svgJson' in obj) || typeof obj.svgJson !== 'string') {
        return false;
    }

    if (!('width' in obj) || typeof obj.width !== 'number') {
        return false;
    }

    if (!('height' in obj) || typeof obj.height !== 'number') {
        return false;
    }

    if (!('svgWidth' in obj) || typeof obj.svgWidth !== 'number') {
        return false;
    }

    if (!('svgHeight' in obj) || typeof obj.svgHeight !== 'number') {
        return false;
    }

    if (!('homeX' in obj) || typeof obj.homeX !== 'number') {
        return false;
    }

    if (!('homeY' in obj) || typeof obj.homeY !== 'number') {
        return false;
    }

    if (!('infillSpacing' in obj) || (obj.infillSpacing !== null && !(typeof obj.infillSpacing === 'number' && obj.infillSpacing >= 1 && Number.isFinite(obj.infillSpacing)))) {
        return false;
    }

    if (!('flattenPaths' in obj) || typeof obj.flattenPaths !== 'boolean') {
        return false;
    }

    return true;
}

