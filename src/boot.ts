// --------------------------------------------------
// STARTING UP
// The first code that runs. It checks that the game can work here (a
// keyboard, WebGL), and only then loads it. If anything goes wrong while
// loading, you get a clear message instead of a blank page.
// --------------------------------------------------

const loading = document.querySelector<HTMLDivElement>('#loading');

// A message in place of the loading bar. The texts are ours; `detail`
// (an error's words) is only ever set as plain text.
function message(title: string, text: string, buttons: [label: string, act: (button: HTMLButtonElement) => void][], detail = '') {
    const box = document.createElement('div');
    box.className = 'boot-message';
    const h = document.createElement('div');
    h.className = 'boot-title';
    h.textContent = title;
    const p = document.createElement('div');
    p.className = 'boot-text';
    p.textContent = text;
    box.append(h, p);
    for (const [label, act] of buttons) {
        const button = document.createElement('button');
        button.className = 'boot-button';
        button.textContent = label;
        button.addEventListener('click', () => act(button));
        box.append(button);
    }
    if (detail) {
        const d = document.createElement('div');
        d.className = 'boot-detail';
        d.textContent = detail.slice(0, 300);
        box.append(d);
    }
    // (the loading screen may be gone already: a new one)
    const screen = loading?.isConnected ? loading : document.body.appendChild(Object.assign(document.createElement('div'), { className: 'loading-screen' }));
    screen.innerHTML = '<div class="loading-title">ALPINE<span>.</span></div>';
    screen.append(box);
}

async function copyLink(button: HTMLButtonElement) {
    // (with the challenge in it, if that's how you got here)
    try {
        await navigator.clipboard.writeText(location.href);
        button.textContent = 'LINK COPIED';
    } catch {
        const field = document.createElement('input');
        field.className = 'boot-link';
        field.readOnly = true;
        field.value = location.href;
        button.replaceWith(field);
        field.select();
    }
}

// A phone or tablet: only touch, no mouse or trackpad
function touchOnly(): boolean {
    return navigator.maxTouchPoints > 0 && !matchMedia('(any-pointer: fine)').matches;
}

function hasWebGL(): boolean {
    try {
        const gl = document.createElement('canvas').getContext('webgl2');
        gl?.getExtension('WEBGL_lose_context')?.loseContext();       // (only a test: give it back)
        return !!gl;
    } catch {
        return false;
    }
}

let failed = false;
function crashed(error: unknown) {
    if (failed) return;
    failed = true;
    console.error(error);
    message('SORRY, THE GAME COULD NOT LOAD',
        'Check your internet connection and try again. If it keeps happening, try the newest version of Chrome, Edge, Firefox or Safari. Your progress is safe.',
        [['TRY AGAIN', () => location.reload()]],
        error instanceof Error ? error.message : String(error));
}

async function start() {
    try {
        await import('./main');
    } catch (error) {
        crashed(error);
    }
}

if (touchOnly()) {
    message('BEST ON A COMPUTER',
        'ALPINE is a 3D skiing game played with a keyboard or a game controller. Send yourself the link and open it on your computer: it runs in the browser, nothing to install.',
        [['COPY THE LINK', button => void copyLink(button)]]);
} else if (!hasWebGL()) {
    message('YOUR BROWSER CAN\'T SHOW 3D GRAPHICS',
        'ALPINE needs WebGL 2. Turn on "hardware acceleration" (or "graphics acceleration") in your browser\'s settings and restart it, or try the newest version of Chrome, Edge, Firefox or Safari.',
        [['TRY AGAIN', () => location.reload()]]);
} else {
    void start();
}
