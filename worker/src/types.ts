
export type updateStatusFn = (status: string) => void;

export type CoordinateCommand = {
    x: number;
    y: number;
}

export type PenUpCommand = 'p0';
export type PenDownCommand = 'p1';
export type DistanceCommand = `d${number}`
export type HeightCommand = `h${number}`;

export type Command = CoordinateCommand | PenUpCommand | PenDownCommand | DistanceCommand | HeightCommand;

export type InfilledPath = {
    /** Outlines, with the infill joined into them. Each is drawn without lifting the pen. */
    strokes: paper.Path[],
    originalPath: paper.PathItem,
}

/** Where a drawing sits inside the user's drawing area (all mm). The drawing may be
 *  narrower than the area when it was scaled down to fit the area's max height. */
export type Placement = {
    /** Horizontal shift from drawing coordinates to drawing-area coordinates. */
    offsetX: number,
    areaWidth: number,
    /** null = the drawing's own height decides. */
    maxHeight: number | null,
};

export namespace RequestTypes {
    export type RenderSVGRequest = {
        type: 'renderSvg',
        svgJson: string,
        width: number,
        height: number,
        svgWidth: number,
        svgHeight: number,
        homeX: number,
        homeY: number,
        /** Distance between neighboring infill lines in mm, null for no infill */
        infillSpacing: number | null,
        flattenPaths: boolean,
        placement?: Placement,
    };

    /** Like RenderSVGRequest, drawn as one layer per color */
    export type RenderSvgMulticolorRequest = Omit<RenderSVGRequest, 'type'> & {
        type: 'renderSvgMulticolor',
        /** Colors closer than mergeThreshold (CIE76 ΔE) share a layer; otherwise only identical ones do */
        mergeColors: boolean,
        mergeThreshold: number,
        /** Least distance between lines of different layers in mm, 0 to leave them where they are.
         *  Only used with flattenPaths. */
        colorGap: number,
    };

    export type VectorizeRequest = {
        type: 'vectorize',
        raster: ImageData,
        turdSize: number,
    }

    export type RenderRasterZigZagRequest = {
        type: 'renderRasterZigZag',
        imageData: ImageData,
        widthMm: number,
        heightMm: number,
        homeX: number,
        homeY: number,
        lineSpacing: number,
        amplitude: number,
        brightness: number,
        contrast: number,
        blackPoint: number,
        whitePoint: number,
        gamma: number,
        angle: number,
        continuousPath: boolean,
        liftOnTransparent: boolean,
        /** Bounding box of the actual image content within the canvas (mm).
         *  Points outside this rectangle are always skipped, regardless of trimWhite. */
        imageLeft: number,
        imageTop: number,
        imageRight: number,
        imageBottom: number,
        placement?: Placement,
    }

    export type RenderCmykZigZagRequest = {
        type: 'renderCmykZigZag',
        imageData: ImageData,
        widthMm: number,
        heightMm: number,
        homeX: number,
        homeY: number,
        lineSpacing: number,
        amplitude: number,
        brightness: number,
        contrast: number,
        blackPoint: number,
        whitePoint: number,
        gamma: number,
        /** Rotates all four channels' scan lines together (degrees) */
        angleOffset: number,
        /** Pen lifts where a channel's darkness (0..1) is below this */
        liftBelow: number,
        continuousPath: boolean,
        imageLeft: number,
        imageTop: number,
        imageRight: number,
        imageBottom: number,
        placement?: Placement,
    }

    export type RenderFiniteCurveRequest = {
        type: 'renderFiniteCurve',
        imageData: ImageData,
        widthMm: number,
        heightMm: number,
        homeX: number,
        homeY: number,
        /** Working resolution; internal engine px size = round(resolution*150) */
        resolution: number,
        contrast: number,
        /** 0..255, matches the engine's internal raw scale */
        whiteCutoff: number,
        invert: boolean,
        placement?: Placement,
    }
}