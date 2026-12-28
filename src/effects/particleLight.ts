import * as pc from 'playcanvas';
import { app, lighting } from '../engine';

// --------------------------------------------------
// LIGHT ON UNSHADED SNOW
// The snow spray and falling flakes are drawn without lighting (they
// are tiny and lit from every side). They used to glow white at night:
// the camera brightens a dark scene, and their brightness never fell.
// Their glow now follows the light (the daylight works it out:
// lighting.particles), and they stay bright under a street lamp.
// --------------------------------------------------

const followers: { material: pc.StandardMaterial; base: number; shown: number }[] = [];

// A material whose glow (emissiveIntensity) follows the light
export function followsLight(material: pc.StandardMaterial, base: number) {
    followers.push({ material, base, shown: -1 });
}

app.on('update', () => {
    // (a street lamp close by lights the snow warm-white again)
    const level = Math.max(lighting.particles, lighting.lampNear * 0.75);
    for (const f of followers) {
        const value = f.base * level;
        if (Math.abs(value - f.shown) < 0.004) continue;
        f.shown = value;
        f.material.emissiveIntensity = value;
        f.material.update();
    }
});
