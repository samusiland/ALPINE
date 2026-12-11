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
    frame.ssao.intensity = 0.45;
    frame.ssao.radius = 1.2;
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
