import * as pc from 'playcanvas';
import { canvas } from './hud';

// --------------------------------------------------
// ENGINE SETUP
// Creates the PlayCanvas application, the camera and the sun.
// Every other file imports `app` from here.
// --------------------------------------------------

export const app = new pc.Application(canvas, {
    graphicsDeviceOptions: {
        antialias: true,
        alpha: false
    }
});

app.setCanvasFillMode(pc.FILLMODE_FILL_WINDOW);
app.setCanvasResolution(pc.RESOLUTION_AUTO);

window.addEventListener('resize', () => app.resizeCanvas());

// --------------------------------------------------
// SCENE LIGHTING
// The sky (sky.ts) lights the world softly from every direction; the
// sun adds strong direct light and shadows. Brightness values are
// "real-world-like" (the sun is much brighter than the sky) and the
// camera's tone mapping (postEffects.ts) turns them into screen colours.
// --------------------------------------------------

// Only used until the sky lighting is ready
app.scene.ambientLight = new pc.Color(0.48, 0.55, 0.68);
app.scene.exposure = 0.72;

export const cameraEntity = new pc.Entity('Main Camera');
cameraEntity.addComponent('camera', {
    clearColor: new pc.Color(0.55, 0.72, 0.88),
    fov: 65,
    nearClip: 0.3,
    farClip: 14000      // far enough to see the distant peaks
});

// Aerial perspective: far-away mountains fade into the bright blue
// haze of the horizon, which makes the world feel huge
app.scene.fog.type = pc.FOG_EXP;
app.scene.fog.color = new pc.Color(0.66, 0.77, 0.91);
app.scene.fog.density = 0.00011;
app.root.addChild(cameraEntity);

// Sunlight
// How dark it is (0 day .. 1 night), kept by the daylight for things
// drawn without lighting (the glider's lines) or glowing faintly at night
export const lighting = { night: 0 };

export const sun = new pc.Entity('Sun');

sun.addComponent('light', {
    type: 'directional',
    color: new pc.Color(1, 0.96, 0.9),
    intensity: 3.2,
    castShadows: true,
    shadowType: pc.SHADOW_PCF5_32F,   // soft shadow edges
    shadowResolution: 2048,
    // Shadows in 3 bands ("cascades"): very sharp close to the camera,
    // coarser far away, so near and distant shadows both look right.
    // (Each band redraws everything that casts shadows, so more bands
    // cost a lot of speed.)
    numCascades: 3,
    cascadeDistribution: 0.86,      // (most of the detail close by, where you look)
    shadowDistance: 400,
    shadowBias: 0.15,
    normalOffsetBias: 0.04
});

sun.setEulerAngles(58, 25, 0);   // a low winter sun: long shadows
app.root.addChild(sun);
