import { copyShareText, shareText } from './runOfTheDay';
import * as pc from 'playcanvas';
import { coach, hasTrainer, bookTraining, type Attribute } from './skierRating';
import { showTrick } from './hud';
import { openSpin } from './rewardSpins';
import { career, careerPageHtml, hubPageHtml, signSponsor, formatChf, goToRace, levelOf, profile, profilePageHtml, resetCareer, setProfile, type Profile } from './career';
import { passHtml } from './liftPass';
import { flag } from './nations';
import { buyItem, buyWax, equipItem, equippedItem, gearSummaryHtml, ITEMS, shopPageHtml, skiSwapProblem } from './equipment';
import { designOf, setDesign } from './skiDesign';
import { skisPageHtml } from './skiRoomPage';
import { openSkiRoom, closeSkiRoom, focusSki } from './skiRoom';
import { buyProperty, goToProperty, makeHome, propertiesSummaryHtml, propertyPageHtml } from './properties';
import { bookTaxi, taxiPageHtml } from './taxi';
import { bookHeli, heliPageHtml, paintHeli } from './heli';
import { homeDecoration, setHomeStyle, type StylePart } from './homeStyle';
import { buyKit } from './avalanche';
import { orderDish, restaurantPageHtml, restaurantsSummaryHtml } from './restaurants';
import { jobsPageHtml, quitJob, takeJob } from './jobs';
import { sun } from './engine';
import { clearKeys, onPadNav, padInUse, type PadNav } from './input';
import { controlsHtml } from './controlsGuide';
import { settings, saveSettings } from './settings';
import type { GraphicsQuality, Outfit, RaceDifficulty, ShadowQuality, Weather } from './settings';
import { applyGraphics, graphicsLevelName } from './graphicsQuality';
import { applyWeather } from './weather';
import { forecast, weatherName, freshSnow } from './weatherCycle';
import { dangerLabel } from './avalanche';
import { setClock, formatClock, type TimeSpeed } from './dayClock';
import { worldName } from './world/ground';
import { isKeyForPisteMap } from './pisteMap';
import { nextSong } from './music';
import {
    jacketMaterial,
    pantsMaterial,
    helmetMaterial,
    goggleMaterial,
    gloveMaterial,
    poleMaterial
} from './materials';

// The "Other skiers" slider's steps
const NPC_NAMES = ['NONE', 'FEW', 'NORMAL', 'MANY', 'LOTS', 'CROWDED', 'PEAK SEASON'];

// --------------------------------------------------
// PAUSE MENU (press ESC)
//
// Pauses the game and lets you change the weather, the skier's
// outfit and settings. Changes are applied immediately and saved in the
// browser. The outfit colours have their own page inside the menu.
// --------------------------------------------------

// Colour choices for each part of the outfit
const OUTFIT_OPTIONS: { key: keyof Outfit; label: string; colors: string[] }[] = [
    {
        key: 'jacket',
        label: 'Jacket',
        colors: ['#d91f0f', '#1d4fbf', '#141414', '#f2f2f2', '#f2c014', '#2f7d3a', '#f26a0f', '#6a2fa8']
    },
    {
        key: 'pants',
        label: 'Pants',
        colors: ['#141f30', '#141414', '#5a5f66', '#f2f2f2', '#a3170c', '#4b5a2a', '#1d4fbf']
    },
    {
        key: 'helmet',
        label: 'Helmet',
        colors: ['#141f29', '#f2f2f2', '#a3170c', '#1d4fbf', '#f2c014', '#8a8f96']
    },
    {
        key: 'goggles',
        label: 'Goggle lens',
        colors: ['#0d598c', '#e08a12', '#8a2fb8', '#b8c0c8', '#1f8a4a', '#c21f5a']
    },
    {
        key: 'gloves',
        label: 'Gloves',
        colors: ['#141414', '#f2f2f2', '#d91f0f', '#1d4fbf', '#f2c014', '#6b4a2f']
    },
    {
        key: 'poles',
        label: 'Poles',
        colors: ['#8a8f96', '#141414', '#f2f2f2', '#d91f0f', '#1d4fbf', '#f2b814']
    }
];

// (not the skis: each pair has its own design, in MY SKIS: skiDesign.ts)
const OUTFIT_MATERIALS: Partial<Record<keyof Outfit, pc.StandardMaterial>> = {
    jacket: jacketMaterial,
    pants: pantsMaterial,
    helmet: helmetMaterial,
    goggles: goggleMaterial,
    gloves: gloveMaterial,
    poles: poleMaterial
};

// ---------- WEATHER ICONS ----------
// Small drawings (SVG) for the weather cards. Coordinates are in a
// 64 x 48 box; the card scales them.

const CLOUD = 'M19 38 H45 A8.5 8.5 0 0 0 46.5 21.2 A12 12 0 0 0 24 18.5 A10 10 0 0 0 19 38 Z';

function sunShape(x: number, y: number, radius: number, rays: number): string {
    let lines = '';
    for (let i = 0; i < 8; i++) {
        const angle = i * Math.PI / 4;
        const c = Math.cos(angle), s = Math.sin(angle);
        lines += `<line x1="${x + c * (radius + 3.5)}" y1="${y + s * (radius + 3.5)}" x2="${x + c * (radius + 3.5 + rays)}" y2="${y + s * (radius + 3.5 + rays)}"/>`;
    }
    return `
        <circle cx="${x}" cy="${y}" r="${radius + 6}" fill="url(#sunGlow)" stroke="none"/>
        <g stroke="#ffd24a" stroke-width="2.6" stroke-linecap="round">${lines}</g>
        <circle cx="${x}" cy="${y}" r="${radius}" fill="url(#sunFill)"/>`;
}

// A six-armed snowflake
function flake(x: number, y: number, size: number): string {
    let arms = '';
    for (let i = 0; i < 3; i++) {
        const angle = i * Math.PI / 3 + Math.PI / 2;
        const c = Math.cos(angle) * size, s = Math.sin(angle) * size;
        arms += `<line x1="${x - c}" y1="${y - s}" x2="${x + c}" y2="${y + s}"/>`;
    }
    return `<g stroke="#fff" stroke-width="1.6" stroke-linecap="round">${arms}</g>`;
}

const ICON_DEFS = `
    <defs>
        <radialGradient id="sunFill" cx="40%" cy="35%" r="70%">
            <stop offset="0" stop-color="#fff6c4"/><stop offset="0.55" stop-color="#ffd84d"/><stop offset="1" stop-color="#f5a623"/>
        </radialGradient>
        <radialGradient id="sunGlow">
            <stop offset="0" stop-color="#fff3b0" stop-opacity="0.55"/><stop offset="1" stop-color="#fff3b0" stop-opacity="0"/>
        </radialGradient>
        <linearGradient id="cloudWhite" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stop-color="#ffffff"/><stop offset="1" stop-color="#dfe7f1"/>
        </linearGradient>
        <linearGradient id="cloudGrey" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stop-color="#f4f6f9"/><stop offset="1" stop-color="#aeb8c5"/>
        </linearGradient>
    </defs>`;

function icon(body: string): string {
    return `<svg viewBox="0 0 64 48" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">${ICON_DEFS}${body}</svg>`;
}

const WEATHER_ICONS: Record<Weather, string> = {
    clear: icon(sunShape(32, 24, 9, 5)),
    cloudy: icon(`
        <g transform="translate(-6 -4)">${sunShape(30, 20, 7.5, 4)}</g>
        <path d="${CLOUD}" fill="url(#cloudWhite)" transform="translate(2 3)"/>`),
    snowing: icon(`
        <path d="${CLOUD}" fill="url(#cloudGrey)" transform="translate(-6 -10)"/>
        ${flake(20, 36, 3.6)}${flake(32, 41, 3.6)}${flake(44, 35, 3.6)}`),
    blizzard: icon(`
        <path d="${CLOUD}" fill="url(#cloudGrey)" transform="translate(-4 -12)"/>
        <g fill="none" stroke="#fff" stroke-width="2.4" stroke-linecap="round">
            <path d="M8 31 H34 a4 4 0 1 0 -4 -4"/>
            <path d="M14 38 H46 a4.5 4.5 0 1 1 -4.5 4.5"/>
        </g>
        ${flake(50, 30, 2.6)}${flake(24, 45, 2.6)}${flake(56, 42, 2.2)}`)
};

const SHADOW_RESOLUTION: Record<ShadowQuality, number> = {
    low: 1024,
    medium: 2048,
    high: 4096
};

let menuOpen = false;
let restartHandler: () => void = () => {};

// The game is paused while the menu is open
export function isMenuOpen(): boolean {
    return menuOpen;
}

// Look at a property (at its door): the menu opens on its page
export function openProperty(id: string) {
    if (!menuElement) return;
    propertyId = id;
    setMenuOpen(menuElement, true);
    showPage(menuElement, 'property');
}

// Walk into a sports shop: the menu opens on the shop's page
// The career hub: the start screen (false: this world has none)
export function openHub(): boolean {
    if (!menuElement || hubPageHtml() === null) return false;
    setMenuOpen(menuElement, true);
    showPage(menuElement, 'hub');
    return true;
}

// The Run of the Day, from the hub (main.ts says how to start it)
let startRunOfTheDay: () => boolean = () => false;
export function onRunOfTheDay(start: () => boolean) {
    startRunOfTheDay = start;
}

// The job board (J)
export function openJobs() {
    if (!menuElement) return;
    setMenuOpen(menuElement, true);
    showPage(menuElement, 'jobs');
}

// J again on the job board: it closes (as M closes the map)
export function closeJobs(): boolean {
    if (!menuElement || !menuOpen || menuPage !== 'jobs') return false;
    setMenuOpen(menuElement, false);
    return true;
}

// The heli-skiing page (H)
export function openHeli() {
    if (!menuElement) return;
    setMenuOpen(menuElement, true);
    showPage(menuElement, 'heli');
}

// The taxi page (T in the village)
export function openTaxi() {
    if (!menuElement) return;
    setMenuOpen(menuElement, true);
    showPage(menuElement, 'taxi');
}

// A mountain restaurant (ENTER at its door): `message` is its first-visit news
export function openRestaurant(message = '') {
    if (!menuElement) return;
    setMenuOpen(menuElement, true);
    showPage(menuElement, 'restaurant', message);
}

export function openShop(name: string) {
    if (!menuElement) return;
    shopName = name;
    setMenuOpen(menuElement, true);
    showPage(menuElement, 'shop');
}

// ---------- APPLYING SETTINGS TO THE GAME ----------

function applyOutfit() {
    for (const key of Object.keys(OUTFIT_MATERIALS) as (keyof Outfit)[]) {
        const material = OUTFIT_MATERIALS[key]!;
        material.diffuse = new pc.Color().fromString(settings.outfit[key]);
        material.update();
    }
}

function applyShadows() {
    sun.light!.shadowResolution = SHADOW_RESOLUTION[settings.shadowQuality];
    applyGraphics();
}

function applyControlsVisibility() {
    const controls = document.querySelector<HTMLDivElement>('.instructions');
    if (controls) controls.style.display = settings.showControls ? '' : 'none';
}

function applyAll() {
    applyWeather();
    applyOutfit();
    applyShadows();
    applyControlsVisibility();
}

// ---------- BUILDING THE MENU ----------

function buildMenu(): HTMLDivElement {
    const menu = document.createElement('div');
    menu.id = 'menu';
    menu.className = 'menu';

    const outfitRows = OUTFIT_OPTIONS.map(option => `
        <div class="menu-row">
            <div class="menu-label">${option.label}</div>
            <div class="swatches" data-outfit="${option.key}">
                ${option.colors.map(color => `
                    <button class="swatch" data-color="${color}" style="background:${color}" aria-label="${option.label} ${color}"></button>
                `).join('')}
            </div>
        </div>
    `).join('');

    menu.innerHTML = `
        <div class="menu-panel">
          <div class="menu-page" data-page="main">
            <div class="menu-title">ALPINE<span>.</span></div>
            <div class="menu-subtitle">PAUSED</div>

            <div class="menu-buttons">
                <button class="menu-button primary" data-action="resume">RESUME</button>
                <button class="menu-button" data-action="restart">RESTART RUN</button>
            </div>
            <button class="career-button" data-action="career">
                <span class="career-button-text"></span>
                <span class="outfit-edit">CAREER &rsaquo;</span>
            </button>
            <button class="menu-button hub-open" data-action="hub">WHAT'S NEXT</button>
            <div class="menu-pair">
                <button class="outfit-button skis-button" data-action="skis">
                    <span class="outfit-edit">MY SKIS &rsaquo;</span>
                    <span class="skis-current"></span>
                </button>
                <button class="outfit-button" data-action="colours">
                    <span class="outfit-edit">OUTFIT &rsaquo;</span>
                    <span class="outfit-preview"></span>
                </button>
            </div>
            <div class="menu-more">
                <button data-action="settings" data-open="world">WEATHER & TIME</button>
                <button data-action="settings" data-open="game">SETTINGS</button>
                <button data-action="settings" data-open="controls">CONTROLS</button>
            </div>

            <div class="menu-footer">ESC &nbsp; RESUME</div>
            <details class="menu-credits">
                <summary>CREDITS · Map © OpenStreetMap contributors · Heights © swisstopo, Copernicus</summary>
                <p><b>Map</b>: pistes, lifts, buildings, streets and names © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap contributors</a>, under the Open Database Licence (ODbL).</p>
                <p><b>Mountains in Switzerland</b>: swissALTI3D © <a href="https://www.swisstopo.admin.ch" target="_blank" rel="noopener">swisstopo</a>.</p>
                <p><b>Mountains around it</b>: Copernicus DEM GLO-30, © DLR e.V. 2010–2014 and © Airbus Defence and Space GmbH 2014–2018, provided under COPERNICUS by the European Union and ESA; all rights reserved.</p>
                <p><b>Far mountains</b>: <a href="https://github.com/tilezen/joerd/blob/master/docs/attribution.md" target="_blank" rel="noopener">Terrain Tiles</a> by Mapzen (SRTM, EU-DEM and others; produced using Copernicus data and information funded by the European Union).</p>
                <p><b>3D engine</b>: <a href="https://playcanvas.com" target="_blank" rel="noopener">PlayCanvas</a>, © PlayCanvas Ltd. (MIT licence, see <a href="licenses.txt" target="_blank" rel="noopener">licenses.txt</a>).</p>
                <p><b>Music, sounds and textures</b>: made by the game itself.</p>
                <p>ALPINE is a fan-made game. It is not connected to or endorsed by Zermatt Bergbahnen, Zermatt Tourism or any business on the map. The racers, sponsors and ski brands are made up.</p>
            </details>
          </div>

          <div class="menu-page" data-page="settings">
            <button class="back-button" data-action="back">&lsaquo; BACK</button>
            <div class="menu-title">SETTINGS<span>.</span></div>

            <div class="menu-tabs" data-tabs="settings">
                <button data-action="tab" data-tab="world">WEATHER & TIME</button>
                <button data-action="tab" data-tab="racing">RACING</button>
                <button data-action="tab" data-tab="game">GAME</button>
                <button data-action="tab" data-tab="sound">SOUND</button>
                <button data-action="tab" data-tab="controls">CONTROLS</button>
            </div>

            <div class="tab-panel" data-tab="racing">
            <div class="menu-section">
                <div class="menu-heading">RACES</div>
                <div class="menu-row">
                    <div class="menu-label">Race difficulty</div>
                    <div class="segmented" data-choice="raceDifficulty">
                        <button data-option="easy">EASY</button>
                        <button data-option="normal">NORMAL</button>
                        <button data-option="hard">HARD</button>
                        <button data-option="pro">PRO</button>
                        <button data-option="legend">LEGEND</button>
                    </div>
                </div>
                <div class="menu-row">
                    <div class="menu-label">Racing line</div>
                    <div class="segmented" data-choice="racingLine">
                        <button data-option="true">ON</button>
                        <button data-option="false">OFF</button>
                    </div>
                </div>
                <div class="menu-row">
                    <div class="menu-label">TV replay after the finish</div>
                    <div class="segmented" data-choice="raceReplay">
                        <button data-option="true">ON</button>
                        <button data-option="false">OFF</button>
                    </div>
                </div>
            </div>
            </div>

            <div class="tab-panel" data-tab="world">
            <div class="menu-section">
                <div class="menu-heading">WEATHER</div>
                <div class="weather-report"></div>
            </div>

            <div class="menu-section">
                <div class="menu-heading">TIME OF DAY <span class="menu-clock"></span></div>
                <div class="menu-row">
                    <div class="menu-label">Time passes</div>
                    <div class="segmented" data-choice="timeSpeed">
                        <button data-option="stopped">STOPPED</button>
                        <button data-option="normal">NORMAL</button>
                        <button data-option="fast">FAST</button>
                    </div>
                </div>
                <div class="time-skips">
                    <button class="menu-button" data-skip="510">MORNING 8:30</button>
                    <button class="menu-button" data-skip="720">NOON</button>
                    <button class="menu-button" data-skip="975">SUNSET 16:15</button>
                    <button class="menu-button" data-skip="1260">NIGHT 21:00</button>
                </div>
            </div>
            </div>

            <div class="tab-panel" data-tab="game">
            <div class="menu-section">
                <div class="menu-heading">GAME</div>

                <div class="menu-row">
                    <div class="menu-label">Camera distance</div>
                    <input type="range" min="0.7" max="1.5" step="0.1" data-setting="cameraDistance">
                    <div class="menu-value" data-value="cameraDistance"></div>
                </div>

                <div class="menu-row">
                    <div class="menu-label">Other skiers</div>
                    <input type="range" min="0" max="6" step="1" data-setting="npcs">
                    <div class="menu-value" data-value="npcs"></div>
                </div>

                <div class="menu-row">
                    <div class="menu-label">Graphics <span class="menu-value graphics-now"></span></div>
                    <div class="segmented" data-choice="graphics">
                        <button data-option="auto">AUTO</button>
                        <button data-option="high">HIGH</button>
                        <button data-option="balanced">BALANCED</button>
                        <button data-option="fast">FAST</button>
                    </div>
                </div>

                <div class="menu-row">
                    <div class="menu-label">Shadow quality</div>
                    <div class="segmented" data-choice="shadowQuality">
                        <button data-option="low">LOW</button>
                        <button data-option="medium">MEDIUM</button>
                        <button data-option="high">HIGH</button>
                    </div>
                </div>

                <div class="menu-row">
                    <div class="menu-label">Show controls</div>
                    <div class="segmented" data-choice="showControls">
                        <button data-option="true">ON</button>
                        <button data-option="false">OFF</button>
                    </div>
                </div>
            </div>
            </div>

            <div class="tab-panel" data-tab="sound">
            <div class="menu-section">
                <div class="menu-heading">SOUND & MUSIC</div>
                <div class="menu-row">
                    <div class="menu-label">Sound volume</div>
                    <input type="range" min="0" max="1" step="0.1" data-setting="volume">
                    <div class="menu-value" data-value="volume"></div>
                </div>

                <div class="menu-row">
                    <div class="menu-label">Music volume</div>
                    <input type="range" min="0" max="1" step="0.1" data-setting="musicVolume">
                    <div class="menu-value" data-value="musicVolume"></div>
                </div>

                <div class="menu-row">
                    <div class="menu-label">Music</div>
                    <div class="segmented">
                        <button data-action="next-song">NEXT SONG</button>
                    </div>
                </div>

            </div>
            </div>

            <div class="tab-panel" data-tab="controls">
            <div class="menu-section">
                <div class="menu-heading">CONTROLS</div>
                <div class="segmented controls-switch">
                    <button data-action="controls-view" data-view="keys">KEYBOARD</button>
                    <button data-action="controls-view" data-view="pad">CONTROLLER</button>
                </div>
                <div class="controls-guide"></div>
            </div>
            </div>

            <div class="menu-footer">ESC &nbsp; BACK</div>
          </div>

          <div class="menu-page" data-page="hub">
            <div class="menu-title">ALPINE<span>.</span></div>
            <div class="menu-subtitle">YOUR CAREER · ZERMATT</div>
            <div class="hub-page"></div>
            <div class="menu-footer">ENTER OR ESC &nbsp; SKI</div>
          </div>

          <div class="menu-page" data-page="career">
            <button class="back-button" data-action="back">&lsaquo; BACK</button>
            <div class="menu-title">CAREER<span>.</span></div>
            <div class="menu-subtitle">EMERGING PROFESSIONAL SKIER</div>
            <div class="career-page"></div>
            <div class="menu-footer">ESC &nbsp; BACK</div>
          </div>

          <div class="menu-page" data-page="shop">
            <button class="back-button" data-action="leave-shop">&lsaquo; LEAVE THE SHOP</button>
            <div class="menu-title">SKI SHOP<span>.</span></div>
            <div class="menu-subtitle">SKIS · BOOTS · SUITS · POLES · WAX</div>
            <div class="shop-page"></div>
            <div class="menu-footer">ESC &nbsp; LEAVE</div>
          </div>

          <div class="menu-page" data-page="restaurant">
            <button class="back-button" data-action="leave-shop">&lsaquo; BACK ON THE SNOW</button>
            <div class="menu-title">MOUNTAIN RESTAURANT<span>.</span></div>
            <div class="menu-subtitle">A BREAK ON THE TERRACE</div>
            <div class="restaurant-page"></div>
            <div class="menu-footer">ESC &nbsp; BACK ON THE SNOW</div>
          </div>

          <div class="menu-page" data-page="property">
            <button class="back-button" data-action="leave-shop">&lsaquo; BACK OUTSIDE</button>
            <div class="menu-title">PROPERTY<span>.</span></div>
            <div class="menu-subtitle">REAL ESTATE IN ZERMATT</div>
            <div class="property-page"></div>
            <div class="menu-footer">ESC &nbsp; BACK OUTSIDE</div>
          </div>

          <div class="menu-page" data-page="jobs">
            <button class="back-button" data-action="leave-shop">&lsaquo; BACK TO THE MOUNTAIN</button>
            <div class="menu-title">JOBS<span>.</span></div>
            <div class="menu-subtitle">WORK FOR MONEY AND REPUTATION</div>
            <div class="jobs-page"></div>
            <div class="menu-footer">ESC &nbsp; CLOSE</div>
          </div>

          <div class="menu-page" data-page="heli">
            <button class="back-button" data-action="leave-shop">&lsaquo; NOT NOW</button>
            <div class="menu-title">HELI-SKIING<span>.</span></div>
            <div class="menu-subtitle">UNTRACKED POWDER, FAR FROM THE LIFTS</div>
            <div class="heli-page"></div>
            <div class="menu-footer">ESC &nbsp; CLOSE</div>
          </div>

          <div class="menu-page" data-page="taxi">
            <button class="back-button" data-action="leave-shop">&lsaquo; NOT NOW</button>
            <div class="menu-title">TAXI<span>.</span></div>
            <div class="menu-subtitle">ZERMATT ELECTRIC TAXI</div>
            <div class="taxi-page"></div>
            <div class="menu-footer">ESC &nbsp; CLOSE</div>
          </div>

          <div class="menu-page" data-page="profile">
            <button class="back-button" data-action="career">&lsaquo; BACK</button>
            <div class="menu-title">YOUR SKIER<span>.</span></div>
            <div class="menu-subtitle">NAME · NATIONALITY · CLUB</div>
            <div class="profile-page"></div>
            <div class="menu-footer">ESC &nbsp; BACK</div>
          </div>

          <div class="menu-page" data-page="skis">
            <button class="back-button" data-action="back">&lsaquo; BACK</button>
            <div class="menu-title">MY SKIS<span>.</span></div>
            <div class="menu-subtitle">YOUR SKI ROOM · PICK A PAIR · DESIGN IT</div>
            <div class="skis-page"></div>
            <div class="menu-footer">ESC &nbsp; BACK</div>
          </div>

          <div class="menu-page" data-page="colours">
            <button class="back-button" data-action="back">&lsaquo; BACK</button>
            <div class="menu-title">OUTFIT<span>.</span></div>
            <div class="menu-subtitle">PICK YOUR COLOURS</div>
            <div class="menu-section">
                ${outfitRows}
            </div>
            <div class="menu-footer">ESC &nbsp; BACK</div>
          </div>
        </div>
    `;

    return menu;
}

// Highlights the currently chosen options and shows current values
// The CONTROLS tab: the keyboard or the controller (the one you're
// playing with when the menu opens; the switch shows the other)
let controlsView: 'keys' | 'pad' = 'keys';
function showControlsGuide(menu: HTMLDivElement) {
    const guide = menu.querySelector<HTMLElement>('.controls-guide');
    if (guide) guide.innerHTML = controlsHtml(controlsView);
    menu.querySelectorAll<HTMLElement>('[data-action="controls-view"]').forEach(b => b.classList.toggle('selected', b.dataset.view === controlsView));
}

function refreshMenu(menu: HTMLDivElement) {
    menu.querySelectorAll<HTMLButtonElement>('[data-choice="raceDifficulty"] button').forEach(button => {
        button.classList.toggle('selected', button.dataset.option === settings.raceDifficulty);
    });
    menu.querySelectorAll<HTMLButtonElement>('[data-choice="raceReplay"] button').forEach(button => {
        button.classList.toggle('selected', button.dataset.option === String(settings.raceReplay));
    });
    menu.querySelectorAll<HTMLButtonElement>('[data-choice="racingLine"] button').forEach(button => {
        button.classList.toggle('selected', button.dataset.option === String(settings.racingLine));
    });
    // (the career hub only where there is one)
    const hubButton = menu.querySelector<HTMLElement>('.hub-open');
    if (hubButton) hubButton.style.display = hubPageHtml() === null ? 'none' : '';
    const level = levelOf(career.reputation);
    const me = profile();
    const who = me.name.trim() ? `${flag(me.nation)} ${me.name.trim().toUpperCase()} · ` : '';
    menu.querySelector('.career-button-text')!.textContent = `${who}LV ${level.level} · ${level.title.toUpperCase()}   ${formatChf(career.chf)}`;

    // the weather report (it changes by itself: weatherCycle.ts)
    const report = forecast();
    const later = report.changes.length
        ? report.changes.map(c => `${weatherName(c.weather)} from ${c.at}`).join(' · ')
        : 'No change in the next hours';
    const fresh = Math.round(freshSnow());
    menu.querySelector('.weather-report')!.innerHTML = `
        <div class="weather-report-sky weather-${report.now}"><span class="weather-icon">${WEATHER_ICONS[report.now]}</span></div>
        <div class="weather-report-text">
            <div class="weather-name">${weatherName(report.now).toUpperCase()}</div>
            <div class="weather-description">Forecast: ${later}</div>
            <div class="weather-description">Fresh snow: ${fresh > 0 ? `${fresh} cm` : 'none'} · Avalanche danger ${dangerLabel()}</div>
        </div>`;

    // Little dots showing the current outfit on the main page
    menu.querySelector('.outfit-preview')!.innerHTML = OUTFIT_OPTIONS.map(option =>
        `<span class="outfit-dot" title="${option.label}" style="background:${settings.outfit[option.key]}"></span>`
    ).join('');

    // (which skis you're on, beside MY SKIS)
    const skis = equippedItem('skis');
    menu.querySelector('.skis-current')!.innerHTML = `<span class="skis-current-chip" style="background:linear-gradient(90deg, ${designOf(skis.id).base} 65%, ${designOf(skis.id).accent} 65%)"></span>${skis.name.toUpperCase()}`;

    menu.querySelectorAll<HTMLDivElement>('.swatches[data-outfit]').forEach(group => {
        const key = group.dataset.outfit as keyof Outfit;
        group.querySelectorAll<HTMLButtonElement>('.swatch').forEach(swatch => {
            swatch.classList.toggle('selected', swatch.dataset.color === settings.outfit[key]);
        });
    });

    const cameraSlider = menu.querySelector<HTMLInputElement>('[data-setting="cameraDistance"]')!;
    cameraSlider.value = String(settings.cameraDistance);
    menu.querySelector('[data-value="cameraDistance"]')!.textContent = `${Math.round(settings.cameraDistance * 100)}%`;

    const npcSlider = menu.querySelector<HTMLInputElement>('[data-setting="npcs"]')!;
    npcSlider.value = String(settings.npcs);
    menu.querySelector('[data-value="npcs"]')!.textContent = NPC_NAMES[settings.npcs] ?? '';

    const volumeSlider = menu.querySelector<HTMLInputElement>('[data-setting="volume"]')!;
    volumeSlider.value = String(settings.volume);
    menu.querySelector('[data-value="volume"]')!.textContent = settings.volume > 0 ? `${Math.round(settings.volume * 100)}%` : 'OFF';

    const musicSlider = menu.querySelector<HTMLInputElement>('[data-setting="musicVolume"]')!;
    musicSlider.value = String(settings.musicVolume);
    menu.querySelector('[data-value="musicVolume"]')!.textContent = settings.musicVolume > 0 ? `${Math.round(settings.musicVolume * 100)}%` : 'OFF';

    menu.querySelectorAll<HTMLButtonElement>('[data-choice="graphics"] button').forEach(button => {
        button.classList.toggle('selected', button.dataset.option === settings.graphics);
    });
    // (on AUTO: which step it's on now)
    const now = menu.querySelector<HTMLSpanElement>('.graphics-now');
    if (now) now.textContent = settings.graphics === 'auto' ? `· NOW ${graphicsLevelName()}` : '';
    menu.querySelectorAll<HTMLButtonElement>('[data-choice="shadowQuality"] button').forEach(button => {
        button.classList.toggle('selected', button.dataset.option === settings.shadowQuality);
    });

    menu.querySelectorAll<HTMLButtonElement>('[data-choice="timeSpeed"] button').forEach(button => {
        button.classList.toggle('selected', button.dataset.option === settings.timeSpeed);
    });
    menu.querySelector('.menu-clock')!.textContent = `· ${formatClock()}`;

    menu.querySelectorAll<HTMLButtonElement>('[data-choice="showControls"] button').forEach(button => {
        button.classList.toggle('selected', button.dataset.option === String(settings.showControls));
    });
}

function settingsChanged(menu: HTMLDivElement) {
    applyAll();
    saveSettings();
    refreshMenu(menu);
}

// ---------- OPEN / CLOSE ----------

type Page = 'hub' | 'main' | 'settings' | 'colours' | 'profile' | 'career' | 'shop' | 'property' | 'taxi' | 'jobs' | 'heli' | 'restaurant' | 'skis';

// MY SKIS: the pair you're looking at in the ski room, and whether its
// design is open
let skiPick = '';
let skiDesigning = false;
let menuPage: Page = 'main';
export function currentMenuPage(): string {
    return menuPage;
}
let shopName = '';
let propertyId = '';
let menuElement: HTMLDivElement | null = null;

function showPage(menu: HTMLDivElement, page: Page, message = '') {
    menuPage = page;
    if (page === 'career') menu.querySelector('.career-page')!.innerHTML = careerPageHtml(passHtml() + gearSummaryHtml() + propertiesSummaryHtml() + restaurantsSummaryHtml());
    if (page === 'profile') menu.querySelector('.profile-page')!.innerHTML = profilePageHtml();
    if (page === 'hub') menu.querySelector('.hub-page')!.innerHTML = hubPageHtml() ?? '';
    if (page === 'shop') menu.querySelector('.shop-page')!.innerHTML = shopPageHtml(shopName, message);
    if (page === 'property') menu.querySelector('.property-page')!.innerHTML = propertyPageHtml(propertyId, message);
    if (page === 'jobs') menu.querySelector('.jobs-page')!.innerHTML = jobsPageHtml(message);
    if (page === 'taxi') menu.querySelector('.taxi-page')!.innerHTML = taxiPageHtml(message);
    if (page === 'heli') menu.querySelector('.heli-page')!.innerHTML = heliPageHtml(message);
    if (page === 'restaurant') menu.querySelector('.restaurant-page')!.innerHTML = restaurantPageHtml(message);
    if (page === 'skis') {
        skiPick ||= equippedItem('skis').id;
        menu.querySelector('.skis-page')!.innerHTML = skisPageHtml(skiPick, skiDesigning, message);
        openSkiRoom(skiPick);
    } else closeSkiRoom();
    foldSections(menu, page);
    applyTabs(menu);
    menu.querySelectorAll<HTMLDivElement>('.menu-page').forEach(element => {
        element.classList.toggle('active', element.dataset.page === page);
    });
    menu.querySelector('.menu-panel')!.scrollTop = 0;
}

// Tabs (on the main page and the career page): the tab last open in
// each group stays open, also when the page is drawn again
const openTabs = new Map<string, string>();

function applyTabs(menu: HTMLDivElement) {
    menu.querySelectorAll<HTMLDivElement>('.menu-tabs').forEach(bar => {
        const group = bar.dataset.tabs ?? '';
        const buttons = [...bar.querySelectorAll<HTMLButtonElement>('[data-tab]')];
        const want = openTabs.get(group);
        const open = buttons.some(b => b.dataset.tab === want) ? want : buttons[0]?.dataset.tab;
        buttons.forEach(b => b.classList.toggle('selected', b.dataset.tab === open));
        const page = bar.closest('.menu-page');
        page?.querySelectorAll<HTMLDivElement>('.tab-panel').forEach(panel => panel.classList.toggle('active', panel.dataset.tab === open));
    });
}

// ---------- ONE THING AT A TIME ----------
// The career page and the shop show the first part of a page open and the
// others as just their headings: click one to open it. (What you opened
// or closed stays that way, also when the page is drawn again)
const folded = new Map<string, boolean>();

function foldName(section: HTMLElement): string {
    const page = section.closest<HTMLElement>('.menu-page')?.dataset.page ?? '', tab = section.closest<HTMLElement>('.tab-panel')?.dataset.tab ?? '';
    // (without the numbers in it, which change)
    const heading = section.querySelector('.menu-heading')?.firstChild?.textContent ?? '';
    return `${page} ${tab} ${heading.replace(/[\d·].*$/, '').trim()}`;
}

function foldSections(menu: HTMLDivElement, page: Page) {
    if (page !== 'career' && page !== 'shop') return;
    const root = menu.querySelector<HTMLElement>(`.menu-page[data-page="${page}"]`)!;
    const groups = page === 'career' ? [...root.querySelectorAll<HTMLElement>('.tab-panel')] : [root];
    for (const group of groups) {
        const sections = [...group.querySelectorAll<HTMLElement>('.menu-section')].filter(s => s.querySelector(':scope > .menu-heading'));
        if (sections.length < 2) continue;
        sections.forEach((section, i) => {
            const heading = section.querySelector<HTMLElement>(':scope > .menu-heading')!;
            heading.dataset.action = 'fold';
            heading.tabIndex = 0;
            heading.setAttribute('role', 'button');
            section.classList.add('foldable');
            setFold(section, folded.get(foldName(section)) ?? i > 0);
        });
    }
}

function setFold(section: HTMLElement, closed: boolean) {
    section.classList.toggle('folded', closed);
    section.querySelector(':scope > .menu-heading')!.setAttribute('aria-expanded', String(!closed));
}

function fold(section: HTMLElement) {
    const closed = !section.classList.contains('folded');
    folded.set(foldName(section), closed);
    setFold(section, closed);
}

function setMenuOpen(menu: HTMLDivElement, open: boolean) {
    menuOpen = open;
    menu.classList.toggle('open', open);
    document.body.classList.toggle('menu-open', open);
    if (open) showPage(menu, 'main');

    // Forget any keys held down, so the skier doesn't keep turning after closing
    clearKeys();

    if (open) {
        controlsView = padInUse() ? 'pad' : 'keys';
        refreshMenu(menu);
        showControlsGuide(menu);
    }
}

export function initMenu(onRestart: () => void) {
    restartHandler = onRestart;

    const menu = buildMenu();
    document.querySelector('#app')!.appendChild(menu);
    menuElement = menu;
    // (with a controller: the stick moves round the menu, A presses)
    onPadNav(n => {
        if (!menuOpen) return false;
        padNavigate(menu, n);
        return true;
    });

    // (MY SKIS: pointing at a pair in the list shows it in the rack)
    menu.addEventListener('mouseover', event => {
        if (menuPage !== 'skis') return;
        const row = (event.target as HTMLElement).closest<HTMLElement>('[data-action="ski-pick"]');
        focusSki(row?.dataset.item ?? skiPick);
    });

    // Buttons and swatches (one click handler for the whole menu)
    menu.addEventListener('click', event => {
        const target = event.target as HTMLElement;

        const action = target.closest<HTMLElement>('[data-action]')?.dataset.action;
        if (action === 'resume') setMenuOpen(menu, false);
        if (action === 'tab') {
            const button = target.closest<HTMLElement>('[data-tab]')!;
            const bar = button.closest<HTMLElement>('.menu-tabs')!;
            openTabs.set(bar.dataset.tabs ?? '', button.dataset.tab ?? '');
            applyTabs(menu);
            // (back up to the tabs if scrolled down past them)
            const panel = menu.querySelector<HTMLElement>('.menu-panel')!;
            if (panel.scrollTop > bar.offsetTop) panel.scrollTop = bar.offsetTop - 8;
        }
        if (action === 'settings') {
            openTabs.set('settings', target.closest<HTMLElement>('[data-open]')?.dataset.open ?? '');
            showPage(menu, 'settings');
        }
        if (action === 'fold') fold(target.closest<HTMLElement>('.menu-section')!);
        if (action === 'colours') showPage(menu, 'colours');
        if (action === 'skis') {
            skiPick = equippedItem('skis').id;
            skiDesigning = false;
            showPage(menu, 'skis');
        }
        if (action === 'ski-pick') {
            const id = target.closest<HTMLElement>('[data-item]')?.dataset.item ?? '';
            if (id !== skiPick) skiDesigning = false;
            skiPick = id;
            showPage(menu, 'skis');
        }
        if (action === 'ski-equip') {
            const problem = skiSwapProblem();
            if (!problem) equipItem(skiPick);
            const name = ITEMS.find(i => i.id === skiPick)?.name ?? '';
            showPage(menu, 'skis', problem ?? `You're on the ${name} now.`);
            refreshMenu(menu);
        }
        if (action === 'ski-design') {
            skiDesigning = !skiDesigning;
            showPage(menu, 'skis');
        }
        if (action === 'ski-colour' || action === 'ski-pattern' || action === 'ski-text') {
            const part = action === 'ski-pattern' ? 'pattern' : action === 'ski-text' ? 'text' : (target.dataset.part as 'base' | 'accent');
            setDesign(skiPick, part, (action === 'ski-colour' ? target.dataset.color : target.closest<HTMLElement>('[data-value]')?.dataset.value) ?? '');
            showPage(menu, 'skis');
            refreshMenu(menu);
        }
        if (action === 'ski-reset') {
            setDesign(skiPick, 'reset');
            showPage(menu, 'skis');
            refreshMenu(menu);
        }
        if (action === 'career') showPage(menu, 'career');
        if (action === 'profile') showPage(menu, 'profile');
        if (action === 'new-career' && window.confirm('Start a new career? Your money, level and discoveries will be lost.')) {
            resetCareer();
            showPage(menu, 'career');
        }
        if (action === 'back') showPage(menu, 'main');
        if (action === 'leave-shop') setMenuOpen(menu, false);
        const property = target.closest<HTMLElement>('[data-property]')?.dataset.property ?? '';
        if (action === 'buy-property') showPage(menu, 'property', buyProperty(property));
        if (action === 'home-property') showPage(menu, 'property', makeHome(property));
        if (action === 'home-style') {
            const swatch = target.closest<HTMLElement>('[data-part]');
            if (swatch) showPage(menu, 'property', setHomeStyle(propertyId, swatch.dataset.part as StylePart, swatch.dataset.value ?? ''));
        }
        if (action === 'home-deco') showPage(menu, 'property', homeDecoration(propertyId, target.closest<HTMLElement>('[data-deco]')?.dataset.deco ?? ''));
        if (action === 'go-property') {
            setMenuOpen(menu, false);
            goToProperty(property);
        }
        const itemId = target.closest<HTMLElement>('[data-item]')?.dataset.item ?? '';
        if (action === 'buy' || action === 'equip' || action === 'wax') {
            let message = '';
            if (action === 'buy') message = buyItem(itemId).message;
            if (action === 'wax') message = buyWax(itemId).message;
            if (action === 'equip') equipItem(itemId);
            // (new skis come in their own design: skiDesign.ts paints them)
            showPage(menu, 'shop', message);
        }
        if (action === 'job-take') {
            const message = takeJob(target.closest<HTMLElement>('[data-job]')?.dataset.job ?? '');
            if (message) showPage(menu, 'jobs', message);
            else setMenuOpen(menu, false);
        }
        if (action === 'job-quit') {
            quitJob();
            showPage(menu, 'jobs');
        }
        if (action === 'taxi-go') {
            const message = bookTaxi(target.closest<HTMLElement>('[data-taxi]')?.dataset.taxi ?? '');
            if (message) showPage(menu, 'taxi', message);
            else setMenuOpen(menu, false);
        }
        if (action === 'order') showPage(menu, 'restaurant', orderDish(target.closest<HTMLElement>('[data-dish]')?.dataset.dish ?? ''));
        if (action === 'kit-shop') showPage(menu, 'shop', buyKit());
        if (action === 'kit-heli') showPage(menu, 'heli', buyKit());
        if (action === 'heli-paint') {
            const swatch = target.closest<HTMLElement>('[data-part]');
            if (swatch) paintHeli(swatch.dataset.part as 'body' | 'stripe', swatch.dataset.color ?? '');
            saveSettings();
            showPage(menu, 'heli');
        }
        if (action === 'heli-go') {
            const message = bookHeli(target.closest<HTMLElement>('[data-heli]')?.dataset.heli ?? '');
            if (message) showPage(menu, 'heli', message);
            else setMenuOpen(menu, false);
        }
        if (action === 'hub-ski') setMenuOpen(menu, false);
        if (action === 'hub') showPage(menu, 'hub');
        if (action === 'sponsor-sign') {
            const id = target.closest<HTMLElement>('[data-offer]')?.dataset.offer;
            const problem = id ? signSponsor(id) : '';
            if (problem) window.alert(problem);
            showPage(menu, 'career');
        }
        if (action === 'race-go') {
            const id = target.closest<HTMLElement>('[data-race]')?.dataset.race;
            setMenuOpen(menu, false);
            if (id) goToRace(id);
        }
        if (action === 'day-go') {
            setMenuOpen(menu, false);
            startRunOfTheDay();
        }
        if (action === 'day-share') {
            const button = target.closest<HTMLElement>('[data-action]')!;
            void copyShareText().then(ok => {
                if (ok) button.textContent = 'COPIED · PASTE IT ANYWHERE';
                else window.prompt('Copy your result:', shareText());
            });
        }
        if (action === 'next-song') nextSong();
        if (action === 'controls-view') {
            controlsView = target.closest<HTMLElement>('[data-view]')?.dataset.view === 'pad' ? 'pad' : 'keys';
            showControlsGuide(menu);
        }
        if (action === 'coach') {
            const attr = target.closest<HTMLElement>('[data-attr]')?.dataset.attr as Attribute | undefined;
            if (attr && hasTrainer()) {
                // (a training session: off to the drill)
                setMenuOpen(menu, false);
                const problem = bookTraining(attr);
                if (problem) showTrick(problem, 3);
            } else {
                const problem = attr ? coach(attr) : '';
                if (problem) window.alert(problem);
                showPage(menu, 'career');
            }
        }
        if (action === 'spin') openSpin(() => showPage(menu, 'career'));

        if (action === 'restart') {
            restartHandler();
            setMenuOpen(menu, false);
        }

        if (target.classList.contains('swatch') && (target.parentElement as HTMLElement).dataset.outfit) {
            const key = (target.parentElement as HTMLElement).dataset.outfit as keyof Outfit;
            settings.outfit[key] = target.dataset.color!;
            settingsChanged(menu);
        }

        const choice = (target.parentElement as HTMLElement | null)?.dataset.choice;
        if (choice === 'shadowQuality') {
            settings.shadowQuality = target.dataset.option as ShadowQuality;
            settingsChanged(menu);
        }
        if (choice === 'graphics') {
            settings.graphics = target.dataset.option as GraphicsQuality;
            settingsChanged(menu);
        }
        if (choice === 'raceDifficulty') {
            settings.raceDifficulty = target.dataset.option as RaceDifficulty;
            settingsChanged(menu);
            // (the career page says what it means: drawn again, where you were on it)
            if (menuPage === 'career') {
                const panel = menu.querySelector('.menu-panel')!, at = panel.scrollTop;
                showPage(menu, 'career');
                panel.scrollTop = at;
            }
        }
        if (choice === 'raceReplay') {
            settings.raceReplay = target.dataset.option === 'true';
            settingsChanged(menu);
        }
        if (choice === 'racingLine') {
            settings.racingLine = target.dataset.option === 'true';
            settingsChanged(menu);
        }
        if (choice === 'timeSpeed') {
            settings.timeSpeed = target.dataset.option as TimeSpeed;
            settingsChanged(menu);
        }
        // skipping ahead to a time (the next one: today or tomorrow)
        const skip = target.dataset.skip;
        if (skip) {
            setClock(Number(skip));
            refreshMenu(menu);
        }
        if (choice === 'showControls') {
            settings.showControls = target.dataset.option === 'true';
            settingsChanged(menu);
        }
    });

    // Sliders (and the YOUR SKIER fields)
    menu.addEventListener('input', event => {
        const slider = event.target as HTMLInputElement;
        const field = slider.dataset.profile as keyof Profile | undefined;
        if (field) {
            setProfile(field, slider.value);
            return;
        }

        if (slider.dataset.setting === 'cameraDistance') settings.cameraDistance = Number(slider.value);
        if (slider.dataset.setting === 'npcs') settings.npcs = Number(slider.value);
        if (slider.dataset.setting === 'volume') settings.volume = Number(slider.value);
        if (slider.dataset.setting === 'musicVolume') settings.musicVolume = Number(slider.value);

        settingsChanged(menu);
    });

    // Typing your name mustn't press game keys (M for the map, E, ...)
    menu.addEventListener('keydown', event => {
        if ((event.target as HTMLElement).closest('.profile-input') && event.key !== 'Escape') event.stopPropagation();
    });

    // ENTER or SPACE on a heading that opens and closes its part of the page
    menu.addEventListener('keydown', event => {
        const heading = event.target as HTMLElement;
        if (heading.dataset.action !== 'fold' || (event.key !== 'Enter' && event.key !== ' ')) return;
        event.preventDefault();
        heading.click();
    });

    // ENTER on the career hub: off skiing
    window.addEventListener('keydown', event => {
        if (event.key === 'Enter' && menuOpen && menuPage === 'hub') {
            event.preventDefault();
            setMenuOpen(menu, false);
        }
    });

    // ESC opens and closes the menu
    window.addEventListener('keydown', event => {
        if (event.key === 'Escape' && !isKeyForPisteMap(event)) {
            event.preventDefault();
            // On the colours page ESC goes back; otherwise it opens/closes
            // (and in a shop it takes you out of the shop)
            if (menuOpen && (menuPage === 'hub' || menuPage === 'shop' || menuPage === 'property' || menuPage === 'taxi' || menuPage === 'jobs' || menuPage === 'heli' || menuPage === 'restaurant')) setMenuOpen(menu, false);
            else if (menuOpen && menuPage === 'profile') showPage(menu, 'career');
            else if (menuOpen && menuPage !== 'main') showPage(menu, 'main');
            else setMenuOpen(menu, !menuOpen);
        }
    });

    // Pause automatically when you switch to another window or tab
    window.addEventListener('blur', () => {
        if (!menuOpen) setMenuOpen(menu, true);
    });

    // Show the map's name in the corner
    const status = document.querySelector('.status');
    if (status) status.innerHTML = `${worldName.toUpperCase()} &nbsp; • &nbsp; ALPINE`;

    applyAll();
}

// ---------- THE MENU WITH A CONTROLLER ----------
// The stick (or the d-pad) moves a highlight from button to button, the
// nearest one that way on screen; A presses it; B goes back (or closes
// the menu); LB and RB switch tabs; on a slider, left and right move it.

const PAD_TARGETS = 'button, summary, input[type="range"], select, [data-action], .swatch, [data-option], [data-race]';
let padFocus: HTMLElement | null = null;

function padTargets(menu: HTMLDivElement): HTMLElement[] {
    const all = [...menu.querySelectorAll<HTMLElement>(PAD_TARGETS)].filter(e => {
        if ((e as HTMLButtonElement).disabled) return false;
        const r = e.getBoundingClientRect();
        if (r.width < 2 || r.height < 2 || !e.offsetParent) return false;
        return getComputedStyle(e).visibility !== 'hidden';
    });
    // (the button itself, not a box round several)
    return all.filter(e => !all.some(o => o !== e && e.contains(o)));
}

function showPadFocus(e: HTMLElement | null) {
    padFocus?.classList.remove('pad-focus');
    padFocus = e;
    if (!e) return;
    e.classList.add('pad-focus');
    e.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    // (in MY SKIS: the ski room's camera goes to the pair you're on)
    if (e.dataset.action === 'ski-pick' && e.dataset.item) focusSki(e.dataset.item);
    else if (menuPage === 'skis') focusSki(skiPick);
}

// A button like this one (same action, same item or colour) in a page drawn again
function sameButton(menu: HTMLDivElement, old: HTMLElement): HTMLElement | null {
    const d = old.dataset;
    if (!d.action) return null;
    return padTargets(menu).find(t => t.dataset.action === d.action && t.dataset.item === d.item && t.dataset.color === d.color
        && t.dataset.value === d.value && t.dataset.part === d.part) ?? null;
}

function padNavigate(menu: HTMLDivElement, n: PadNav) {
    const targets = padTargets(menu);
    if (!targets.length) return;
    if (!padFocus || !targets.includes(padFocus)) {
        // (the first touch only shows where you are: SKI on the start
        // screen, RESUME in the menu, else a selected tab or the first button)
        const first = targets.find(t => t.classList.contains('hub-ski') || t.dataset.action === 'resume')
            ?? targets.find(t => t.classList.contains('selected')) ?? targets[0];
        if (n !== 'back') { showPadFocus(first); return; }
    }
    const focus = padFocus ?? targets[0];
    if (n === 'select') {
        if (focus instanceof HTMLInputElement) return;
        focus.click();
        // (the page may have changed under it)
        // (drawn again: the same button in the new page, if there is one)
        requestAnimationFrame(() => { if (!focus.isConnected || !focus.offsetParent) showPadFocus(sameButton(menu, focus) ?? padTargets(menu)[0] ?? null); });
        return;
    }
    if (n === 'back') {
        const back = targets.find(t => t.dataset.action === 'back');
        if (back) back.click();
        else setMenuOpen(menu, false);
        showPadFocus(null);
        return;
    }
    if (n === 'prev' || n === 'next') {
        const bar = (focus.closest('.menu-page') ?? menu).querySelector<HTMLElement>('.menu-tabs');
        const tabs = bar ? [...bar.querySelectorAll<HTMLElement>('[data-tab]')].filter(t => t.offsetParent) : [];
        if (!tabs.length) return;
        const at = Math.max(0, tabs.findIndex(t => t.classList.contains('selected')));
        const next = tabs[(at + (n === 'next' ? 1 : tabs.length - 1)) % tabs.length];
        next.click();
        showPadFocus(next);
        return;
    }
    // a slider: left and right move it
    if (focus instanceof HTMLInputElement && focus.type === 'range' && (n === 'left' || n === 'right')) {
        const step = Number(focus.step) || 1;
        const value = Math.max(Number(focus.min), Math.min(Number(focus.max), Number(focus.value) + (n === 'right' ? step : -step)));
        focus.value = String(value);
        focus.dispatchEvent(new Event('input', { bubbles: true }));
        focus.dispatchEvent(new Event('change', { bubbles: true }));
        return;
    }
    // the nearest button that way
    const from = focus.getBoundingClientRect();
    const fx = from.left + from.width / 2, fy = from.top + from.height / 2;
    let best: HTMLElement | null = null, bestScore = Infinity;
    for (const t of targets) {
        if (t === focus) continue;
        const r = t.getBoundingClientRect();
        const tx = r.left + r.width / 2, ty = r.top + r.height / 2;
        const dx = tx - fx, dy = ty - fy;
        const along = n === 'right' ? dx : n === 'left' ? -dx : n === 'down' ? dy : -dy;
        const across = n === 'left' || n === 'right' ? Math.abs(dy) : Math.abs(dx);
        // (it has to be that way, past the edge of this one)
        const edge = n === 'left' || n === 'right' ? from.width / 2 : from.height / 2;
        if (along < Math.min(edge, 8)) continue;
        const score = along + across * 2.5;
        if (score < bestScore) { bestScore = score; best = t; }
    }
    if (best) showPadFocus(best);
}
