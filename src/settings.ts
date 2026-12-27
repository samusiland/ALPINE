// --------------------------------------------------
// PLAYER SETTINGS
//
// Everything the pause menu can change. Settings are saved in the
// browser (localStorage), so they are still there next time you play.
// --------------------------------------------------

export interface Outfit {
    jacket: string;     // colours as '#rrggbb'
    pants: string;
    helmet: string;
    goggles: string;
    skis: string;
    gloves: string;
    poles: string;
}

// Your helicopter's paint (see resort/helicopter.ts)
export interface HeliPaint {
    body: string;       // colours as '#rrggbb'
    stripe: string;
}

export type ShadowQuality = 'low' | 'medium' | 'high';
// AUTO: steps down when the frame rate drops, back up when there's room (graphicsQuality.ts)
export type GraphicsQuality = 'auto' | 'high' | 'balanced' | 'fast';

export type Weather = 'clear' | 'cloudy' | 'snowing' | 'blizzard';

// How fast the other racers are (resort/resortRaces.ts)
export type RaceDifficulty = 'easy' | 'normal' | 'hard' | 'pro' | 'legend';

export interface Settings {
    map: string;              // which map to play (see world/maps.ts)
    outfit: Outfit;
    heli: HeliPaint;
    weather: Weather;
    maxSpeedKmh: number;
    cameraDistance: number;   // 1 = normal, 0.7 = close, 1.5 = far
    shadowQuality: ShadowQuality;
    graphics: GraphicsQuality;
    showControls: boolean;
    volume: number;           // sound volume, 0 = off, 1 = full
    musicVolume: number;      // background music volume, 0 = off, 1 = full
    npcs: number;             // how many other skiers: 0 none .. 6 peak season
    timeSpeed: 'stopped' | 'normal' | 'fast';    // how fast the day goes (see dayClock.ts)
    raceDifficulty: RaceDifficulty;
    racingLine: boolean;      // the blue line on the snow through a race's gates
    raceReplay: boolean;      // a TV replay of your run after the finish (see replay.ts)
    helmetCam: boolean;       // the view from your helmet instead of the chase camera (C; camera.ts)
}

const STORAGE_KEY = 'alpine.settings.v1';

const DEFAULT_SETTINGS: Settings = {
    map: 'mountain',
    outfit: {
        jacket: '#d91f0f',
        pants: '#141f30',
        helmet: '#141f29',
        goggles: '#0d598c',
        skis: '#f2b814',
        gloves: '#141414',
        poles: '#8a8f96'
    },
    heli: { body: '#eceef0', stripe: '#162a5c' },
    weather: 'clear',
    maxSpeedKmh: 140,
    cameraDistance: 1,
    shadowQuality: 'medium',
    graphics: 'auto',
    showControls: true,
    volume: 0.8,
    musicVolume: 0.5,
    npcs: 2,
    timeSpeed: 'normal',
    raceDifficulty: 'normal',
    racingLine: true,
    raceReplay: true,
    helmetCam: false
};

function loadSettings(): Settings {
    const settings: Settings = structuredClone(DEFAULT_SETTINGS);

    try {
        const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null');

        if (saved) {
            Object.assign(settings.outfit, saved.outfit);
            Object.assign(settings.heli, saved.heli);
            settings.map = saved.map ?? settings.map;
            settings.weather = saved.weather ?? settings.weather;
            settings.maxSpeedKmh = saved.maxSpeedKmh ?? settings.maxSpeedKmh;
            settings.cameraDistance = saved.cameraDistance ?? settings.cameraDistance;
            settings.shadowQuality = saved.shadowQuality ?? settings.shadowQuality;
            settings.graphics = saved.graphics ?? settings.graphics;
            settings.showControls = saved.showControls ?? settings.showControls;
            settings.volume = saved.volume ?? settings.volume;
            settings.musicVolume = saved.musicVolume ?? settings.musicVolume;
            settings.npcs = saved.npcs ?? settings.npcs;
            settings.raceDifficulty = saved.raceDifficulty ?? settings.raceDifficulty;
            settings.racingLine = saved.racingLine ?? settings.racingLine;
            settings.raceReplay = saved.raceReplay ?? settings.raceReplay;
        }
    } catch {
        // Broken or missing saved settings: just use the defaults
    }

    return settings;
}

export const settings = loadSettings();

export function saveSettings() {
    try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
    } catch {
        // Saving can fail in private browsing; the game still works
    }
}
