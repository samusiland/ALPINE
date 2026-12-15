import * as pc from 'playcanvas';
import { app, sun } from './engine';
import { setSky, CLEAR_SKY, type SkyLook } from './sky';
import { createSnowfall, setSnowfall, NO_SNOW, type SnowfallLook } from './effects/snowfall';
import { settings, type Weather } from './settings';

// --------------------------------------------------
// WEATHER
// Each weather is a set of choices for the sky, the sun, the haze in
// the distance and the falling snow. Picked in the pause menu.
// --------------------------------------------------

export interface WeatherLook {
    sky: SkyLook;
    sunIntensity: number;
    sunColor: [number, number, number];
    shadows: boolean;          // overcast light comes from everywhere: no sharp shadows
    fogColor: [number, number, number];
    fogDensity: number;        // how quickly the distance fades into haze
    exposure: number;          // camera brightness (dull days need a brighter exposure)
    snow: SnowfallLook;
}

// Overcast: the sun is hidden, the sky is a soft white-grey dome,
// brightest overhead
const OVERCAST_SKY: SkyLook = {
    zenith: [0.92, 0.95, 1.0],
    horizon: [0.66, 0.70, 0.76],
    ground: [0.60, 0.63, 0.68],
    horizonSharpness: 2,
    sunGlow: 0.08,
    clouds: 0,
    cloudLit: [1, 1, 1],
    cloudShade: [0.6, 0.62, 0.66],
    overcast: 1
};

export const WEATHERS: { id: Weather; name: string; description: string }[] = [
    { id: 'clear', name: 'Clear', description: 'Bluebird day, sharp sunshine' },
    { id: 'cloudy', name: 'Cloudy', description: 'Sun and big white clouds' },
    { id: 'snowing', name: 'Snowing', description: 'Grey sky, soft flakes falling' },
    { id: 'blizzard', name: 'Blizzard', description: 'Heavy snow, wind, low visibility' }
];

const LOOKS: Record<Weather, WeatherLook> = {
    clear: {
        sky: CLEAR_SKY,
        sunIntensity: 3.2,
        sunColor: [1, 0.96, 0.9],
        shadows: true,
        fogColor: [0.66, 0.77, 0.91],
        fogDensity: 0.00011,
        // (a little under: sunlit snow keeps its shape instead of
        // burning out to flat white, as in a good photo)
        exposure: 0.64,
        snow: NO_SNOW
    },
    cloudy: {
        sky: {
            ...CLEAR_SKY,
            zenith: [0.08, 0.19, 0.50],
            horizon: [0.56, 0.66, 0.82],
            clouds: 0.75
        },
        sunIntensity: 2.8,
        sunColor: [1, 0.97, 0.92],
        shadows: true,
        fogColor: [0.70, 0.78, 0.89],
        fogDensity: 0.00016,
        exposure: 0.76,
        snow: NO_SNOW
    },
    snowing: {
        sky: OVERCAST_SKY,
        sunIntensity: 0.35,
        sunColor: [0.9, 0.93, 1],
        shadows: false,
        fogColor: [0.80, 0.83, 0.87],
        fogDensity: 0.0011,
        exposure: 1.25,
        snow: { flakes: 6500, fallSpeed: 1.1, wind: [0.5, 0.3], gusts: 0.2, size: 0.045 }
    },
    blizzard: {
        sky: {
            ...OVERCAST_SKY,
            zenith: [0.84, 0.87, 0.92],
            horizon: [0.74, 0.77, 0.81],
            horizonSharpness: 1
        },
        sunIntensity: 0.15,
        sunColor: [0.88, 0.92, 1],
        shadows: false,
        fogColor: [0.86, 0.88, 0.91],
        fogDensity: 0.0055,
        exposure: 1.3,
        snow: { flakes: 9000, fallSpeed: 2.2, wind: [7, 3.5], gusts: 1.6, size: 0.032 }
    }
};

let current: Weather | null = null;

// How thick the haze is compared with the classic valley (a real
// mountain range is seen from much further away)
let fogScale = 1;
export function setWorldScale(scale: number) {
    fogScale = scale;
    current = null;         // apply again with the new haze
    applyWeather();
}

// Sets up the weather saved in the settings (called once at the start)
export function createWeather() {
    createSnowfall();
    applyWeather();
}

// In the resort the time of day (resort/daylight.ts) sets the sky, the
// sun and the haze from the weather's look: it takes them over here
let daylight: ((look: WeatherLook) => void) | null = null;
export function setDaylight(handler: ((look: WeatherLook) => void) | null) {
    daylight = handler;
    current = null;
    applyWeather();
}

// How thick the haze is now (the daylight multiplies it like this too)
export function hazeScale(): number {
    return fogScale;
}

// Between two weathers (0 = a, 1 = b): every number, colour and setting
// on its way from one to the other (the haze thickens evenly)
export function mixWeather(a: WeatherLook, b: WeatherLook, t: number): WeatherLook {
    const mix = (x: unknown, y: unknown): unknown => {
        if (typeof x === 'number' && typeof y === 'number') return x + (y - x) * t;
        if (Array.isArray(x) && Array.isArray(y)) return x.map((v, i) => mix(v, y[i]));
        if (x && y && typeof x === 'object' && typeof y === 'object') {
            const out: Record<string, unknown> = {};
            for (const k of new Set([...Object.keys(x), ...Object.keys(y)])) {
                const xv = (x as Record<string, unknown>)[k], yv = (y as Record<string, unknown>)[k];
                out[k] = xv === undefined ? yv : yv === undefined ? xv : mix(xv, yv);
            }
            return out;
        }
        return t < 0.5 ? x : y;
    };
    const out = mix(a, b) as WeatherLook;
    out.fogDensity = a.fogDensity * Math.pow(b.fogDensity / a.fogDensity, t);
    out.snow = { ...out.snow, flakes: Math.round(out.snow.flakes) };
    return out;
}

// Changes everything to the weather in `settings.weather`
export function applyWeather() {
    if (settings.weather === current) return;
    current = settings.weather;
    const look = LOOKS[current] ?? LOOKS.clear;
    if (daylight) {
        // (the daylight fades from one weather to the next, snowfall too)
        daylight(look);
        return;
    }

    setSky(look.sky);

    const light = sun.light!;
    light.intensity = look.sunIntensity;
    light.color = new pc.Color(...look.sunColor);
    light.castShadows = look.shadows;

    app.scene.fog.color = new pc.Color(...look.fogColor);
    app.scene.fog.density = look.fogDensity * fogScale;
    app.scene.exposure = look.exposure;

    setSnowfall(look.snow);
}
