const PHOTO_VIEWER_MIN_SCALE_BASE = 0.25;
const PHOTO_VIEWER_MIN_SCALE_RATIO = 0.5;
const PHOTO_VIEWER_MAX_SCALE_BASE = 5;
const PHOTO_VIEWER_MAX_SCALE_RATIO = 5;

export function getInitialPhotoScale({ stageWidth, stageHeight, naturalWidth, naturalHeight, rotation = 0, allowUpscale = false }) {
    if (!naturalWidth || !naturalHeight || !stageWidth || !stageHeight) {
        return 1;
    }

    // 查看器只按四分之一圈转动。横竖互换时，基于落位后的方向适配。
    if (Math.abs(rotation % 180) === 90) [naturalWidth, naturalHeight] = [naturalHeight, naturalWidth];
    const fitScale = Math.min(stageWidth / naturalWidth, stageHeight / naturalHeight);
    return allowUpscale ? fitScale : Math.min(1, fitScale);
}

export function getMinimumPhotoScale(initialScale = 1) {
    return Math.min(PHOTO_VIEWER_MIN_SCALE_BASE, initialScale * PHOTO_VIEWER_MIN_SCALE_RATIO);
}

export function getMaximumPhotoScale(initialScale = 1) {
    return Math.max(PHOTO_VIEWER_MAX_SCALE_BASE, initialScale * PHOTO_VIEWER_MAX_SCALE_RATIO);
}

export function getPhotoViewerBounds({ stageWidth, stageHeight, sourceWidth, sourceHeight, scale, rotation = 0 }) {
    if (!stageWidth || !stageHeight || !sourceWidth || !sourceHeight || !scale) {
        return null;
    }

    const radians = (Math.abs(rotation) % 180) * Math.PI / 180;
    const scaledWidth = sourceWidth * scale;
    const scaledHeight = sourceHeight * scale;
    const imageWidth = Math.abs(Math.cos(radians)) * scaledWidth + Math.abs(Math.sin(radians)) * scaledHeight;
    const imageHeight = Math.abs(Math.sin(radians)) * scaledWidth + Math.abs(Math.cos(radians)) * scaledHeight;

    return {
        stageWidth,
        stageHeight,
        imageWidth,
        imageHeight
    };
}

export function constrainPhotoViewerTranslate({ translateX, translateY, bounds }) {
    if (!bounds) {
        return {
            translateX,
            translateY
        };
    }

    const maxTranslateX = getPhotoViewerAxisTranslateLimit(bounds.stageWidth, bounds.imageWidth);
    const maxTranslateY = getPhotoViewerAxisTranslateLimit(bounds.stageHeight, bounds.imageHeight);

    return {
        translateX: clampTranslateAxis(translateX, maxTranslateX),
        translateY: clampTranslateAxis(translateY, maxTranslateY)
    };
}

export function getPhotoViewerRenderMetrics({ naturalWidth, naturalHeight, scale = 1 }) {
    if (!naturalWidth || !naturalHeight) {
        return null;
    }

    // 按显示尺寸重新栅格化，避免原尺寸合成层缩放时露出分块接缝。
    return {
        width: naturalWidth * scale,
        height: naturalHeight * scale
    };
}

export function getPhotoViewerZoomTranslate({
    translateX,
    translateY,
    previousScale,
    nextScale,
    startFocalPoint,
    currentFocalPoint = startFocalPoint
}) {
    if (!startFocalPoint || !currentFocalPoint || !previousScale) {
        return {
            translateX,
            translateY
        };
    }

    const ratio = nextScale / previousScale;

    return {
        translateX: currentFocalPoint.x - (startFocalPoint.x - translateX) * ratio,
        translateY: currentFocalPoint.y - (startFocalPoint.y - translateY) * ratio
    };
}

function getPhotoViewerAxisTranslateLimit(stageSize, imageSize) {
    if (!stageSize || !imageSize) {
        return 0;
    }

    // 边缘允许露出少量背景，便于查看阴影；留白不随媒体缩放放大。
    const edgeSpace = Math.min(32, stageSize * 0.06);
    return Math.max(0, (imageSize - stageSize) / 2) + edgeSpace;
}

function clampTranslateAxis(value, maxTranslate) {
    if (maxTranslate === 0) {
        return 0;
    }

    return clamp(value, -maxTranslate, maxTranslate);
}

function clamp(value, min, max) {
    return Math.min(max, Math.max(min, value));
}
