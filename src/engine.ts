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

// The small lamps (street lanterns, headlights...) never cast shadows,
// so no shadow atlas for them: that keeps one of the 16 texture slots a
// shader may use free for the ground's own maps (terrainMaterial.ts)
app.scene.lighting.shadowsEnabled = false;
app.scene.lighting.cookiesEnabled = false;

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
// The light off the snow: everything standing on sunlit snow is lit
// from below by it, white and strong (a shaded wall facing a sunny
// street, the underside of a balcony, a skier's legs and chin), much
// more than the sky's light alone gives. Only where the snow round about
// is in the sun (the mountains' shadows: sunShadows.ts) and only by day
// (daylight.ts sets it). The rest is the engine's own ambient light.
const SNOW_BOUNCE = `
#ifdef LIT_AMBIENT_SOURCE == AMBIENTSH
    uniform vec3 ambientSH[9];
#endif
#if LIT_AMBIENT_SOURCE == ENVALATLAS
    #include "envAtlasPS"
    #ifndef ENV_ATLAS
    #define ENV_ATLAS
        uniform sampler2D {LIT_ENV_ATLAS};
    #endif
#endif
uniform vec3 snowBounce;
uniform sampler2D bounceSunMap;
uniform vec4 bounceSunArea;
uniform vec2 bounceSunMix;          // (between the two keyframes, how much they count)
void addAmbient(vec3 worldNormal) {
    #ifdef LIT_AMBIENT_SOURCE == AMBIENTSH
        vec3 n = cubeMapRotate(worldNormal);
        vec3 color =
            ambientSH[0] +
            ambientSH[1] * n.x +
            ambientSH[2] * n.y +
            ambientSH[3] * n.z +
            ambientSH[4] * n.x * n.z +
            ambientSH[5] * n.z * n.y +
            ambientSH[6] * n.y * n.x +
            ambientSH[7] * (3.0 * n.z * n.z - 1.0) +
            ambientSH[8] * (n.x * n.x - n.y * n.y);
        dDiffuseLight += processEnvironment(max(color, vec3(0.0)));
    #endif
    #if LIT_AMBIENT_SOURCE == ENVALATLAS
        vec3 dir = normalize(cubeMapRotate(worldNormal) * vec3(-1.0, 1.0, 1.0));
        vec2 uv = mapUv(toSphericalUv(dir), vec4(128.0, 256.0 + 128.0, 64.0, 32.0) / atlasSize);
        dDiffuseLight += processEnvironment({ambientDecode}(texture2D({LIT_ENV_ATLAS}, uv)));
    #endif
    #if LIT_AMBIENT_SOURCE == CONSTANT
        dDiffuseLight += light_globalAmbient;
    #endif
    // (how much of the snow below this surface sees: all of it facing
    // down, half for a wall, none facing up)
    float below = 0.5 - 0.5 * worldNormal.y;
    vec2 keys = texture2D(bounceSunMap, (vPositionW.xz - bounceSunArea.xy) * bounceSunArea.zw).rg;
    float sunny = mix(1.0, mix(keys.r, keys.g, bounceSunMix.x), bounceSunMix.y);
    // (snow in the shade still gives back the sky's light, and some comes
    // from all round: nothing by day is ever pitch black)
    dDiffuseLight += snowBounce * (1.5 * below * mix(0.45, 1.0, sunny) + 0.14);
}
`;
pc.ShaderChunks.get(app.graphicsDevice, pc.SHADERLANGUAGE_GLSL).set('ambientPS', SNOW_BOUNCE);
{
    const scope = app.graphicsDevice.scope;
    const white = new pc.Texture(app.graphicsDevice, { name: 'No mountain shadows', width: 1, height: 1, format: pc.PIXELFORMAT_RGBA8, mipmaps: false });
    white.lock().set([255, 255, 255, 255]);
    white.unlock();
    scope.resolve('snowBounce').setValue([0, 0, 0]);
    scope.resolve('nightFill').setValue([0, 0, 0]);
    scope.resolve('bounceSunMap').setValue(white);
    scope.resolve('bounceSunArea').setValue([0, 0, 0, 0]);
    scope.resolve('bounceSunMix').setValue([0, 0]);
    // (no snowcat lanes, fresh pistes: resort/groomMap.ts sets these)
    const black = new pc.Texture(app.graphicsDevice, { name: 'No groomed lanes', width: 1, height: 1, format: pc.PIXELFORMAT_RGBA8, mipmaps: false });
    black.lock().set([0, 0, 0, 255]);
    black.unlock();
    scope.resolve('groomMap').setValue(black);
    scope.resolve('groomArea').setValue([0, 0, 0, 0]);
    scope.resolve('pisteWear').setValue(0);
}

app.root.addChild(cameraEntity);

// Sunlight
// How dark it is (0 day .. 1 night), kept by the daylight for things
// drawn without lighting (the glider's lines) or glowing faintly at night
// particles: how bright unshaded snow (spray, flakes) should glow, already
// allowing for the camera brightening a dark scene (daylight.ts);
// lampNear: 0..1, how close a lit street lamp is to the camera (nightLights.ts)
export const lighting = { night: 0, particles: 1, lampNear: 0 };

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
