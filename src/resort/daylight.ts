import * as pc from 'playcanvas';
import { app, sun, lighting } from '../engine';
import { SkyPainter, setSky, type SkyLook, type RGB } from '../sky';
import { advanceClock, clockJumps, clockMinutes, clockTotal, formatClock, moonAt, sunAt, sunDirection } from '../dayClock';
import { showClock } from '../hud';
import { setNightLights } from './nightLights.ts';
import { hazeScale, mixWeather, type WeatherLook } from '../weather';
import { setSnowfall } from '../effects/snowfall';
import type { SunShadows } from './sunShadows.ts';

// --------------------------------------------------
// DAY AND NIGHT
// Every frame: the clock moves on, the sun goes where the real sun over
// Zermatt is at that time, and the light follows it:
//   - morning and evening: a low, warm, golden sun and long shadows;
//     the mountains' shadows creep across the valleys (sunShadows.ts)
//   - sunset: an orange glow on the horizon, the sky darkening
//   - night: a deep blue sky with stars, pale moonlight on the snow
// The weather (clear, cloudy, snowing...) still sets how bright and how
// hazy it is; the time of day changes it from there.
// --------------------------------------------------

// The moonlight: from the real moon (dayClock.ts moonAt), as bright as
// it is full; with the moon down only the starlight and the sky's glow
const NIGHT_ROCK_FILL = 0.4;      // the snow's glow on bare rock at night (terrainMaterial.ts)
const MOON_LIGHT = 0.42;           // a full moon high up
const STARLIGHT = 0.13;            // no moon (snow under the stars is still plainly seen)
const STAR_AZIMUTH = 170, STAR_ELEVATION = 65;
const MOON_COLOR: RGB = [0.8, 0.86, 1.0];
const LOW_SUN: RGB = [1.0, 0.58, 0.34];         // the colour of a sun near the horizon
const LOW_GLOW: RGB = [1.0, 0.52, 0.24];        // and the glow round it
const ALPENGLOW: RGB = [1.0, 0.44, 0.4];        // the last light on the peaks, after the valley's sunset

// The sky at night (clear): almost black overhead, a faint blue towards the horizon
// (its faint glow is what lights the walls and snow turned away from the moon)
// (the ground: the snow under the moon and the lights gives a soft glow
// back up onto the walls and under the eaves)
const NIGHT_SKY = { zenith: [0.017, 0.025, 0.05] as RGB, horizon: [0.05, 0.058, 0.085] as RGB, ground: [0.14, 0.135, 0.14] as RGB };
const NIGHT_FOG: RGB = [0.02, 0.025, 0.038];

// The haze thins with height: as thick as the weather says at HAZE_HEIGHT,
// e times thinner every HAZE_THINS metres higher (real air: its dust and
// moisture stay low, so from up high the far peaks are sharp)
// How much sunlit snow lights things from below (its whiteness, less
// what the sky's light already gives from below)
const SNOW_BOUNCE = 0.95;
const HAZE_HEIGHT = 2000;
const HAZE_THINS = 1400;

const BLEND_MINUTES = 25;       // game minutes for one weather to turn into the next
const REPAINT_DEGREES = 1.5;    // repaint the sky when the sun has moved this far
const TWILIGHT_REPAINT = 0.5;   // ...and in the twilight, when its colours change fastest
const PAINT_BUDGET_MS = 3;      // per frame for painting the sky

const smoothstep = (a: number, b: number, x: number) => {
    const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
    return t * t * (3 - 2 * t);
};
const mix = (a: RGB, b: RGB, t: number): RGB => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const scale = (a: RGB, k: number): RGB => [a[0] * k, a[1] * k, a[2] * k];

// How bright a sky is overall (its horizon and overhead)
function skyLevel(sky: SkyLook): number {
    const lum = (c: RGB) => c[0] * 0.2 + c[1] * 0.7 + c[2] * 0.1;
    return Math.max(0.002, lum(sky.horizon) * 0.6 + lum(sky.zenith) * 0.4);
}

// The same sky at an even brightness (the scene dims it back to `level`)
function evenSky(sky: SkyLook, level: number): SkyLook {
    const k = 1 / level;
    return {
        ...sky,
        zenith: scale(sky.zenith, k), horizon: scale(sky.horizon, k), ground: scale(sky.ground, k),
        cloudLit: scale(sky.cloudLit, k), cloudShade: scale(sky.cloudShade, k),
        glow: scale(sky.glow ?? [1.0, 0.90, 0.72], k),
        stars: (sky.stars ?? 0) * k
    };
}

export class Daylight {
    private weather: WeatherLook | null = null;     // now (between `from` and `to` while it changes)
    private from: WeatherLook | null = null;
    private to: WeatherLook | null = null;
    private blend = 1;
    private paintedBlend = 1;
    private lastTotal = clockTotal();
    private readonly painter = new SkyPainter();
    private paintedAt: { elevation: number; azimuth: number } | null = null;
    private readonly shadows: SunShadows;
    private readonly direction = new pc.Vec3();
    private readonly rotation = new pc.Quat();
    private readonly axis = new pc.Vec3();
    private readonly shadowBlend: pc.ScopeId;
    private readonly shadowStrength: pc.ScopeId;
    private readonly snowBounce: pc.ScopeId;
    private readonly nightFill: pc.ScopeId;
    private readonly fill = [0, 0, 0];
    private readonly bounceMix: pc.ScopeId;
    private readonly bounce = [0, 0, 0];
    private readonly bounceMixValue = [0, 0];
    // the haze (engine.ts): the sun's way and glow, how it thins with height
    private readonly hazeSunDir: pc.ScopeId;
    private readonly hazeSunGlow: pc.ScopeId;
    private readonly hazeHeight: pc.ScopeId;
    private readonly hazeFalloff: pc.ScopeId;
    private readonly hazeDir = [0, 1, 0];
    private readonly hazeGlow = [0, 0, 0];
    private jumps = clockJumps();
    // how dark it is (0 day .. 1 night), for others (the crowd, lights)
    night = 0;

    constructor(shadows: SunShadows) {
        this.shadows = shadows;
        const scope = app.graphicsDevice.scope;
        this.shadowBlend = scope.resolve('sunShadowBlend');
        this.shadowStrength = scope.resolve('sunShadowStrength');
        this.shadowBlend.setValue(0);
        this.shadowStrength.setValue(1);
        this.hazeSunDir = scope.resolve('hazeSunDir');
        this.hazeSunGlow = scope.resolve('hazeSunGlow');
        this.hazeHeight = scope.resolve('hazeHeight');
        this.hazeFalloff = scope.resolve('hazeFalloff');
        this.snowBounce = scope.resolve('snowBounce');
        this.nightFill = scope.resolve('nightFill');
        this.bounceMix = scope.resolve('bounceSunMix');
        const area = shadows.map(0);
        scope.resolve('bounceSunMap').setValue(area.texture);
        scope.resolve('bounceSunArea').setValue(area.place);
        this.hazeHeight.setValue(HAZE_HEIGHT);
        this.hazeFalloff.setValue(1 / HAZE_THINS);
    }

    // The weather changed (weather.ts hands its look over). The first one
    // is painted straight away; after that one weather turns into the
    // next over a while (clouds gather, the snow sets in)
    setWeather(look: WeatherLook) {
        if (!this.weather) {
            this.weather = this.from = this.to = look;
            this.blend = this.paintedBlend = 1;
            this.paintedAt = null;
            this.update(0);
            return;
        }
        this.from = this.weather;
        this.to = look;
        this.blend = this.paintedBlend = 0;
    }

    update(dt: number) {
        if (!this.weather) return;
        advanceClock(dt);
        const at = clockMinutes();
        const { elevation: e, azimuth } = sunAt(at);

        // the mountains' shadows (between their last two keyframes)
        // (skipped ahead in the menu: work them out again for the new time, and repaint the sky)
        const jumped = clockJumps() !== this.jumps;
        this.jumps = clockJumps();
        if (jumped) this.paintedAt = null;

        // the weather turning into the next (at once after a skip ahead;
        // with the clock stopped, still over half a minute)
        const passed = clockTotal() - this.lastTotal;
        this.lastTotal = clockTotal();
        if (this.blend < 1 && this.from && this.to) {
            this.blend = jumped ? 1 : Math.min(1, this.blend + Math.max(passed / BLEND_MINUTES, dt / 30));
            const t = this.blend * this.blend * (3 - 2 * this.blend);
            this.weather = this.blend >= 1 ? this.to : mixWeather(this.from, this.to, t);
        }
        const look = this.weather;
        setSnowfall(look.snow);
        const keyBlend = this.shadows.update(clockTotal(), jumped);
        this.shadowBlend.setValue(keyBlend);
        showClock(formatClock(at));

        // how much of the day is left in the light (the last of it, below
        // the horizon, only on the summits: the mountains' shadows decide)
        const sunUp = smoothstep(-2.2, 8, e) * (0.7 + 0.3 * smoothstep(5, 30, e));
        // low sun: golden. (Only really low: in December the sun over
        // Zermatt is never more than about 20° up, and in the clean air
        // up here it's nearly white by 16°)
        const warm = 1 - smoothstep(1.5, 16, e);
        const day = smoothstep(-11, 5, e);                   // the sky's brightness (a long twilight)
        this.night = 1 - smoothstep(-12, -1, e);
        lighting.night = this.night;
        // the village's lights come on around sunset (nightLights.ts)
        setNightLights(1 - smoothstep(-3, 5, e));
        const clear = look.sky.overcast > 0.5 ? 0 : 1;       // (no golden hour under thick cloud)

        // ----- the light: the sun, or after dusk the moon -----
        const light = sun.light!;
        const moon = e < -3;
        if (moon) {
            const m = moonAt(clockTotal());
            const up = smoothstep(-1, 10, m.elevation);
            const moonlight = MOON_LIGHT * (0.15 + 0.85 * m.lit) * up;
            // (the moon, if it's up and brighter than the stars; never quite flat)
            if (moonlight > STARLIGHT) this.point(Math.max(8, m.elevation), m.azimuth);
            else this.point(STAR_ELEVATION, STAR_AZIMUTH);
            // (under thick cloud the moon is hidden, but the cloud gives back the
            // village's lights and the snow: a snowy night is never pitch black)
            light.intensity = Math.max(STARLIGHT, moonlight) * this.night * Math.max(0.65, look.sunIntensity / 3.2);
            light.color = new pc.Color(...MOON_COLOR);
            this.shadowStrength.setValue(0);              // (the moon ignores the far mountains' shadows)
        } else {
            const [x, y, z] = sunDirection(at);
            this.direction.set(x, Math.max(y, 0.02), z).normalize();   // (never quite flat: the shadows stay sane)
            this.orient(this.direction);
            light.intensity = look.sunIntensity * sunUp;
            // golden low down, and pink-red at the very end (the alpenglow)
            const golden = mix(look.sunColor, LOW_SUN, warm * 0.85 * clear);
            light.color = new pc.Color(...mix(golden, ALPENGLOW, smoothstep(2.5, -1.5, e) * clear));
            this.shadowStrength.setValue(1);
        }
        light.castShadows = look.shadows && light.intensity > 0.04;

        // ----- the light off the snow (engine.ts): the sunlit snow's
        // brightness (the more the sun is up, the brighter), white-ish ----
        const lit = moon ? 0 : light.intensity * Math.max(0, Math.sin(e * Math.PI / 180)) * SNOW_BOUNCE;
        this.bounce[0] = light.color.r * lit; this.bounce[1] = light.color.g * lit; this.bounce[2] = light.color.b * lit;
        this.snowBounce.setValue(this.bounce);
        // (at night bare rock isn't black: the snow all round gives back the
        // moon and starlight, a faint cool light on its faces; terrainMaterial.ts)
        const fill = NIGHT_ROCK_FILL * this.night * (moon ? 0.6 + 0.4 * Math.min(1, light.intensity / (MOON_LIGHT * 0.6)) : 1);
        this.fill[0] = 0.78 * fill; this.fill[1] = 0.88 * fill; this.fill[2] = 1.0 * fill;
        this.nightFill.setValue(this.fill);
        this.bounceMixValue[0] = keyBlend; this.bounceMixValue[1] = moon ? 0 : 1;
        this.bounceMix.setValue(this.bounceMixValue);

        // ----- the haze and the camera -----
        const fog = mix(NIGHT_FOG, mix(look.fogColor, scale(mix(look.fogColor, LOW_SUN, 0.35), 0.8), warm * 0.6 * clear), day);
        app.scene.fog.color = new pc.Color(...fog);
        app.scene.fog.density = look.fogDensity * hazeScale();
        // the haze lit by the sun: a glow round it, warm when it's low
        // (nothing at night, and little under thick cloud)
        const glow = moon ? 0 : sunUp * (0.25 + 0.75 * clear) * (0.7 + 0.8 * warm);
        const tint = mix([1.0, 0.93, 0.8], LOW_GLOW, warm * clear);
        this.hazeGlow[0] = tint[0] * glow; this.hazeGlow[1] = tint[1] * glow; this.hazeGlow[2] = tint[2] * glow;
        if (!moon) { this.hazeDir[0] = this.direction.x; this.hazeDir[1] = this.direction.y; this.hazeDir[2] = this.direction.z; }
        this.hazeSunDir.setValue(this.hazeDir);
        this.hazeSunGlow.setValue(this.hazeGlow);
        // (the eye adapts: a darker scene is shown brighter, though night stays night)
        const brighten = 1 + 2.2 * (1 - day) + 0.5 * (1 - sunUp) * day;
        app.scene.exposure = look.exposure * brighten;
        // (unshaded snow, the spray and flakes: as bright as snow in this light,
        // after the camera's brightening; a moonlit night leaves them faint grey)
        const moonlit = moon ? Math.min(1, light.intensity / (MOON_LIGHT * 0.6)) : 1;
        const snowLight = 0.22 + 0.78 * (sunUp + (1 - sunUp) * day * 0.55);
        lighting.particles = Math.max(0.12 + 0.1 * moonlit, snowLight) / brighten;

        // ----- the sky, painted again as the sun moves -----
        // Painted at an even brightness, and dimmed smoothly every frame
        // (the sky's light on everything with it): each new painting only
        // changes its colours, so dusk fades instead of stepping darker.
        // (Set straight on the scene: through its setter every material
        // would check its shader again, every frame)
        const twilight = e > -14 && e < 10;
        const step = twilight ? TWILIGHT_REPAINT : REPAINT_DEGREES;
        const moved = !this.paintedAt || Math.abs(this.paintedAt.elevation - e) > step ||
            Math.abs(this.paintedAt.azimuth - azimuth) > step * 2;
        const full = this.skyLook(look.sky, e, warm * clear, day);
        const level = skyLevel(full);
        (app.scene as unknown as { _skyboxIntensity: number })._skyboxIntensity = level;
        const sky = evenSky(full, level);
        // (and as the weather changes)
        const changing = Math.abs(this.blend - this.paintedBlend) > 0.12 || (this.blend >= 1 && this.paintedBlend < 1);
        if (!this.paintedAt) {
            // at once (the start, a skip ahead)
            this.paintedAt = { elevation: e, azimuth };
            this.paintedBlend = this.blend;
            setSky(sky);
        } else if ((changing || (moved && !(e < -14 && this.paintedAt.elevation < -14))) && !this.painter.busy) {
            this.paintedAt = { elevation: e, azimuth };
            this.paintedBlend = this.blend;
            const [x, y, z] = sunDirection(at);
            this.painter.start(sky, new pc.Vec3(x, y, z));
        }
        this.painter.step(PAINT_BUDGET_MS);
    }

    // The weather's sky at this time of day
    private skyLook(base: SkyLook, e: number, golden: number, day: number): SkyLook {
        const dusk = golden * smoothstep(-6, 0, e);     // (fades once the sun is well down)
        const horizon = mix(base.horizon, [0.95, 0.6, 0.42], dusk * 0.45);
        const zenith = mix(base.zenith, scale(base.zenith, 0.6), golden * 0.6);
        const ground = mix(base.ground, [0.75, 0.6, 0.55], dusk * 0.3);
        return {
            ...base,
            zenith: mix(NIGHT_SKY.zenith, zenith, day),
            horizon: mix(NIGHT_SKY.horizon, horizon, day),
            ground: mix(NIGHT_SKY.ground, ground, day),
            cloudLit: scale(mix(base.cloudLit, [1.5, 1.0, 0.7], dusk * 0.6), 0.03 + 0.97 * day),
            cloudShade: scale(base.cloudShade, 0.04 + 0.96 * day),
            sunGlow: base.sunGlow * smoothstep(-5, 0, e),
            glow: mix([1.0, 0.90, 0.72], LOW_GLOW, golden),
            stars: (1 - smoothstep(-14, -5, e)) * (1 - base.overcast),
            // sunset (and sunrise) colours round the horizon, in clear weather
            sunset: (golden > 0 ? 1 : 0) * (1 - base.overcast) * smoothstep(9, 1, e) * smoothstep(-10, -4, e)
        };
    }

    // The light shines down its own -Y: turn its +Y towards the sun
    private orient(to: pc.Vec3) {
        // axis = up × to, angle between them
        this.axis.set(to.z, 0, -to.x);
        const length = this.axis.length();
        if (length < 1e-6) this.rotation.set(0, 0, 0, 1);
        else this.rotation.setFromAxisAngle(this.axis.mulScalar(1 / length), Math.acos(Math.max(-1, Math.min(1, to.y))) * 180 / Math.PI);
        sun.setRotation(this.rotation);
    }

    private point(elevation: number, azimuth: number) {
        const e = elevation * Math.PI / 180, a = azimuth * Math.PI / 180;
        this.direction.set(Math.sin(a) * Math.cos(e), Math.sin(e), -Math.cos(a) * Math.cos(e));
        this.orient(this.direction);
    }
}
