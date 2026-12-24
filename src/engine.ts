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

// The haze, as real air makes it (replaces the plain fog everywhere):
//   - thick down low, thinning higher up (it halves every 1.4 km or
//     so), so the village sits in a soft haze while the summits stay
//     crisp, and looking down into a valley you see more of it than
//     looking across at a peak
//   - lit by the sun: a warm, bright glow round the sun's direction,
//     cooler and bluer the other way
// fog_density is the haze at hazeHeight; hazeFalloff 0 = even haze (the
// classic hill, which has no time of day)
const HAZE = `
float dBlendModeFogFactor = 1.0;
#if (FOG != NONE)
    uniform vec3 fog_color;
    #if (FOG == LINEAR)
        uniform float fog_start;
        uniform float fog_end;
    #else
        uniform float fog_density;
    #endif
    uniform vec3 hazeSunDir;
    uniform vec3 hazeSunGlow;
    uniform float hazeHeight;
    uniform float hazeFalloff;
#endif
#ifdef VERTEXSHADER
    float getFogFactor(float depth) {
        float fogFactor = 0.0;
        #if (FOG == LINEAR)
            fogFactor = (fog_end - depth) / (fog_end - fog_start);
        #elif (FOG == EXP)
            fogFactor = exp(-depth * fog_density);
        #elif (FOG == EXP2)
            fogFactor = exp(-depth * depth * fog_density * fog_density);
        #endif
        return clamp(fogFactor, 0.0, 1.0);
    }
    vec3 addFog(vec3 color, float depth) {
        #if (FOG != NONE)
            return mix(fog_color * dBlendModeFogFactor, color, getFogFactor(depth));
        #endif
        return color;
    }
#else
    #if (FOG != NONE)
    // how much air (as if it were all at hazeHeight) lies between the
    // camera and here, along the way
    float hazeDepth(float depth) {
        float y0 = view_position.y, y1 = vPositionW.y;
        float k = hazeFalloff;
        float d0 = exp(-(y0 - hazeHeight) * k);
        float dy = (y1 - y0) * k;
        // (nearly level: the haze at the camera's height all the way)
        float along = abs(dy) < 0.001 ? d0 : d0 * (1.0 - exp(-dy)) / dy;
        return depth * along;
    }
    #endif
    float getFogFactor() {
        float depth = gl_FragCoord.z / gl_FragCoord.w;
        float fogFactor = 0.0;
        #if (FOG == LINEAR)
            fogFactor = (fog_end - depth) / (fog_end - fog_start);
        #elif (FOG == EXP)
            fogFactor = exp(-hazeDepth(depth) * fog_density);
        #elif (FOG == EXP2)
            float h = hazeDepth(depth) * fog_density;
            fogFactor = exp(-h * h);
        #endif
        return clamp(fogFactor, 0.0, 1.0);
    }
    vec3 addFog(vec3 color) {
        #if (FOG != NONE)
            vec3 toward = normalize(vPositionW - view_position);
            float sunward = max(dot(toward, hazeSunDir), 0.0);
            // (a wide soft glow, and a brighter one close round the sun)
            vec3 haze = fog_color * (1.0 + hazeSunGlow * (sunward * sunward * 0.35 + pow(sunward, 12.0) * 0.6))
                * mix(vec3(1.0), vec3(0.94, 0.97, 1.04), (1.0 - sunward) * length(hazeSunGlow) * 0.5);
            return mix(haze * dBlendModeFogFactor, color, getFogFactor());
        #endif
        return color;
    }
#endif
`;
pc.ShaderChunks.get(app.graphicsDevice, pc.SHADERLANGUAGE_GLSL).set('fogPS', HAZE);
{
    const scope = app.graphicsDevice.scope;
    scope.resolve('hazeSunDir').setValue([0, 1, 0]);
    scope.resolve('hazeSunGlow').setValue([0, 0, 0]);
    scope.resolve('hazeHeight').setValue(0);
    scope.resolve('hazeFalloff').setValue(0);
}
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
