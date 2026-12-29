import * as pc from 'playcanvas';
import { app, cameraEntity } from './engine';

// --------------------------------------------------
// CAMERA EFFECTS ("post-processing")
// After the 3D scene is drawn, a few photographic effects are applied
// to the whole picture, like a real camera lens and film would:
//   - tone mapping: bright snow keeps its detail instead of turning
//     flat white (like a camera's exposure curve)
//   - ambient occlusion: soft darkening where things meet (tree
//     bases, folds in clothes, under the chairs)
//   - bloom: a soft glow around very bright spots (sun glints)
//   - grading and vignette: gentle contrast and darker corners
// --------------------------------------------------

export let cameraFrame: pc.CameraFrame | null = null;

export function createPostEffects() {
    const frame = new pc.CameraFrame(app, cameraEntity.camera!);

    frame.rendering.toneMapping = pc.TONEMAP_ACES2;
    frame.rendering.samples = 4;              // smooth edges (anti-aliasing)
    frame.rendering.sharpness = 0.25;

    frame.ssao.type = pc.SSAOTYPE_LIGHTING;
    // (gently: snow throws light into every corner, none is black)
    frame.ssao.intensity = 0.26;
    frame.ssao.radius = 1.0;
    frame.ssao.samples = 12;
    frame.ssao.blurEnabled = true;

    frame.bloom.intensity = 0.006;
    frame.bloom.blurLevel = 6;

    frame.grading.enabled = true;
    frame.grading.contrast = 1.06;
    frame.grading.saturation = 1.05;

    frame.vignette.intensity = 0.25;
    frame.vignette.inner = 0.55;
    frame.vignette.outer = 1.3;

    frame.update();
    cameraFrame = frame;
}

// --------------------------------------------------
// THE LENS FOR STILL PICTURES AND REPLAYS
// While you ski the edges are smoothed by 4x multisampling: sharp even at
// speed. Photo mode (a still picture) switches to temporal smoothing
// (TAA: the picture is built up over several frames, a little shifted
// each time, so thin cables, poles and branches come out clean, which it
// only does well while nothing moves) and both photo mode and replays
// can blur what's out of focus, like a real camera's lens.
// --------------------------------------------------

export interface Lens {
    still: boolean;             // nothing moves: temporal smoothing
    focus: number | null;       // metres to what's sharp (null: no blur)
    depth: number;              // metres either side that stay sharp
    blur: number;               // how strong the blur is (pixels-ish)
}

let lensKey = '';
export function setLens(lens: Lens | null) {
    const frame = cameraFrame;
    if (!frame) return;
    const still = !!lens?.still, dof = !!lens && lens.focus !== null;
    const key = `${still}-${dof}`;
    if (dof) {
        frame.dof.focusDistance = lens!.focus!;
        frame.dof.focusRange = lens!.depth;
        frame.dof.blurRadius = lens!.blur;
    }
    if (key === lensKey && !dof) return;
    if (key !== lensKey) {
        lensKey = key;
        frame.taa.enabled = still;
        frame.rendering.samples = still ? 1 : 4;
        // (TAA softens a little: sharpen it back)
        frame.rendering.sharpness = still ? 0.6 : 0.25;
        frame.dof.enabled = dof;
        frame.dof.nearBlur = true;
        frame.dof.highQuality = true;
    }
    frame.update();
}
