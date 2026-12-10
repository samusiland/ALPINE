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
// --------------------------------------------------

app.scene.ambientLight = new pc.Color(0.48, 0.55, 0.68);

// Sky colour behind everything
const skyColor = new pc.Color(0.55, 0.72, 0.88);

export const cameraEntity = new pc.Entity('Main Camera');
cameraEntity.addComponent('camera', {
    clearColor: skyColor,
    fov: 65,
    nearClip: 0.3,
    farClip: 14000      // far enough to see the distant peaks
});

// Distance haze: far-away mountains fade into the sky colour,
// which makes the world feel huge
app.scene.fog.type = pc.FOG_LINEAR;
app.scene.fog.color = new pc.Color(0.70, 0.80, 0.90);
app.scene.fog.start = 300;
app.scene.fog.end = 11000;
app.root.addChild(cameraEntity);

// Sunlight
const sun = new pc.Entity('Sun');

sun.addComponent('light', {
    type: 'directional',
    color: new pc.Color(1, 0.95, 0.85),
    intensity: 1.5,
    castShadows: true,
    shadowResolution: 2048,
    shadowDistance: 500,
    normalOffsetBias: 0.05
});

sun.setEulerAngles(45, 25, 0);
app.root.addChild(sun);
