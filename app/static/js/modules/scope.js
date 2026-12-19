import { ScopeSignal } from './scope-signal.js';
import { createRenderer, palettes } from './scope-renderer.js';
import { scopeExport } from './scope-export.js';

const storage = 'browser-jockey.scope.v1';
const choices = {
    mode: ['Lissajous','Stereo','Dual Deck','Radial','3D Tunnel','Classic','Frequency Bands'],
    source: ['Master','Deck 1','Deck 2','Sequencer','Mic'],
    theme: Object.keys(palettes)
};
const ranges = {
    gain: ['Gain', .1, 4, .1, 1, '×'], persistence: ['Persistence', 0, 1000, 10, 130, ' ms'],
    glow: ['Bloom', 0, 100, 1, 65, '%'], width: ['Line width', .5, 3, .1, 1.2, ' px'],
    phase: ['Phase', 1, 768, 1, 256, ' samples', ['Lissajous','Dual Deck','Frequency Bands']],
    sensitivity: ['Beat sensitivity', .5, 2, .1, 1, '×'],
    time: ['Time window', 2, 32, 1, 16, ' ms', ['Classic']],
    speed: ['Travel', .25, 3, .25, 1, '×', ['3D Tunnel']],
    tilt: ['3D tilt', -60, 60, 1, 18, '°', ['3D Tunnel']]
};
const toggles = {
    grid: 'Grid', auto: 'Auto gain', reactive: 'Frequency colors', beats: 'Beat pulse',
    rotate: 'Rotate', mirror: 'Kaleidoscope', paint: 'Paint trails', scanlines: 'Scanlines',
    gpu: 'WebGL bloom', metadata: 'Track / BPM', reduced: 'Low motion'
};
function settings(saved) {
    const result = {grid:true, auto:true, reactive:true, beats:true, reduced:matchMedia('(prefers-reduced-motion: reduce)').matches};
    for (const [key,list] of Object.entries(choices)) result[key] = list.includes(saved?.[key]) ? saved[key] : list[0];
    for (const [key,[,min,max,,initial]] of Object.entries(ranges)) {
        const n = saved?.[key];
        result[key] = Number.isFinite(n) && n >= min && n <= max ? n : initial;
    }
    for (const key in toggles) result[key] = typeof saved?.[key] === 'boolean' ? saved[key] : Boolean(result[key]);
    return result;
}
function load(key) {
    try { return settings(JSON.parse(localStorage.getItem(key))); } catch { return settings(); }
}
function buildControls(root) {
    function add(parent, tag, text = '', attributes = {}) {
        const node = document.createElement(tag);
        node.textContent = text;
        for (const [key,value] of Object.entries(attributes)) node.setAttribute(key,value);
        parent.append(node);
        return node;
    }
    const bar = add(root,'div','',{class:'scope-bar'});
    add(bar,'strong','Oscilloscope');
    for (const [name,list] of Object.entries(choices)) {
        const select = add(add(bar,'label',name),'select','',{name,'aria-label':`Scope ${name}`});
        for (const value of list) add(select,'option',value);
    }
    add(bar,'button','Settings',{id:'scopeSettings','aria-expanded':false,'aria-controls':'scopePanel'});
    add(bar,'button','⛶',{id:'oscilloscopeFullscreenBtn','aria-label':'Toggle fullscreen',title:'Fullscreen · Esc to exit'});
    const panel = add(root,'div','',{id:'scopePanel',hidden:''});
    root.prepend(bar,panel);
    const sliders = add(panel,'div','',{class:'scope-ranges'});
    for (const [name,[title,min,max,step]] of Object.entries(ranges)) {
        const label = add(sliders,'label',title);
        add(label,'output');
        add(label,'input','',{name,type:'range',min,max,step,'aria-label':title});
    }
    const checks = add(panel,'div','',{class:'scope-actions'});
    for (const [name,text] of Object.entries(toggles)) {
        const label = add(checks,'label');
        add(label,'input','',{name,type:'checkbox'});
        label.append(' '+text);
    }
    const presets = add(panel,'div','',{class:'scope-actions'});
    add(presets,'button','Save preset',{id:'scopeSave'});
    add(presets,'button','Recall preset',{id:'scopeLoad'});
    add(presets,'button','Reset',{id:'scopeReset'});
    add(panel,'small','Fullscreen: M mode · T theme · F freeze · Esc exit. Drag the 3D tunnel to tilt.');
    const footer = add(root,'div','',{class:'scope-actions scope-footer'});
    add(footer,'span','',{id:'scopeStatus'});
    add(footer,'span','',{id:'scopeNotice',role:'status'});
    add(footer,'button','Freeze',{id:'scopeFreeze'});
    add(footer,'button','PNG',{id:'scopePhoto'});
    add(footer,'button','Record video',{id:'scopeVideo',title:'Record scope with master audio'});
    add(footer,'button','Pop out',{id:'scopeMonitor'});
}

export function createScope({source, masterStream, metadata}) {
    const root = document.querySelector('#oscilloscope-container');
    const canvas = root.querySelector('canvas');
    const el = id => root.querySelector(`#${id}`);
    buildControls(root);
    const controls = [...root.querySelectorAll('[name]')];
    const renderer = createRenderer(canvas);
    const inputs = [new ScopeSignal(), new ScopeSignal()];
    const panelEl = el('scopePanel');
    const video = el('scopeVideo');
    const status = el('scopeStatus');
    let options = load(storage), frozen = false, visible = false, frame, last = 0;
    let hideTimer, noteTimer, dragging, disposed = false, idleSince = 0;
    const events = new AbortController();
    const exporter = scopeExport(canvas,masterStream,notify,refresh);
    video.disabled = !(canvas.captureStream && window.MediaRecorder);
    if (video.disabled) video.title = 'Video capture is unavailable in this browser';
    function notify(message) {
        el('scopeNotice').textContent = message;
        clearTimeout(noteTimer);
        noteTimer = setTimeout(() => { el('scopeNotice').textContent = ''; }, 4000);
    }
    function store(key) {
        try { localStorage.setItem(key,JSON.stringify(options)); return true; }
        catch { notify('Cannot save settings in this browser.'); return false; }
    }
    function refresh() {
        if (disposed) return;
        video.textContent = exporter.recording ? 'Stop video' : 'Record video';
        video.classList.toggle('capturing',exporter.recording);
        if (!frame && !frozen && ((visible && !document.hidden) || exporter.active)) frame = requestAnimationFrame(render);
    }
    function render(now) {
        frame = null;
        if (disposed || frozen || ((!visible || document.hidden) && !exporter.active)) return;
        const dt = Math.min(100,now-last);
        last = now;
        const names = options.mode === 'Dual Deck' ? ['Deck 1','Deck 2'] : [options.source];
        const signals = inputs.slice(0,names.length);
        signals.forEach((s,i) => {
            s.attach(source(names[i]));
            s.read(now,dt,options.sensitivity);
        });
        const live = signals.some(s => s.peak > .0001);
        const label = `${live ? '● Live' : '○ Idle'} · ${names.join(' + ')}`;
        if (status.textContent !== label) status.textContent = label;
        if (live) idleSince = 0;
        else if (!idleSince) idleSince = now;
        // Once phosphor and depth history have faded, only sample for new audio.
        const decay = Math.max(500,options.persistence*6,options.mode === '3D Tunnel' ? 12000/options.speed : 0);
        if (!idleSince || now-idleSince < decay || options.metadata || exporter.active) {
            renderer.draw(signals,options,dt,options.metadata ? metadata() : null);
            exporter.copy();
        }
        frame = requestAnimationFrame(render);
    }
    function update(reset = true) {
        const dual = options.mode === 'Dual Deck';
        if (!dual) inputs[1].disconnect();
        for (const input of controls) {
            const key = input.name;
            if (input.type === 'checkbox') input.checked = options[key];
            else input.value = options[key];
            if (ranges[key]) {
                input.previousElementSibling.value = `${options[key]}${ranges[key][5]}`;
                input.parentElement.hidden = Boolean(ranges[key][6] && !ranges[key][6].includes(options.mode));
            }
            if (key === 'source') input.parentElement.hidden = dual;
            if (key === 'reactive') input.disabled = dual || options.mode === 'Frequency Bands';
            if (key === 'mirror') input.disabled = ['Classic','Stereo'].includes(options.mode);
            if (key === 'persistence') input.disabled = options.paint;
            if (key === 'rotate') input.disabled = options.reduced || ['Classic','Stereo'].includes(options.mode);
            if (key === 'beats') input.disabled = options.reduced;
        }
        root.style.setProperty('--scope-color',palettes[options.theme][1]);
        canvas.classList.toggle('tiltable',options.mode === '3D Tunnel');
        idleSince = 0;
        if (reset && !frozen) renderer.reset(options);
        refresh();
    }
    for (const input of controls) {
        input.oninput = () => {
            options[input.name] = input.type === 'checkbox' ? input.checked : input.type === 'range' ? input.valueAsNumber : input.value;
            update(['grid','mode','theme','source','paint'].includes(input.name));
        };
        input.onchange = () => store(storage);
    }
    el('scopeSave').onclick = () => { if (store(storage+'.preset')) notify('Preset saved'); };
    el('scopeLoad').onclick = () => { options = load(storage+'.preset'); update(); store(storage); };
    el('scopeReset').onclick = () => { options = settings(); update(); store(storage); };
    el('scopeSettings').onclick = () => {
        panelEl.hidden = !panelEl.hidden;
        el('scopeSettings').setAttribute('aria-expanded',String(!panelEl.hidden));
        wake();
    };
    el('scopeFreeze').onclick = () => {
        frozen = !frozen;
        el('scopeFreeze').textContent = frozen ? 'Resume' : 'Freeze';
        if (frozen) status.textContent = 'Frozen';
        else update();
    };
    el('scopePhoto').onclick = exporter.photo;
    video.onclick = () => { exporter.record(); wake(); };
    el('scopeMonitor').onclick = exporter.popout;
    canvas.onpointerdown = e => {
        if (options.mode !== '3D Tunnel') return;
        dragging = {x:e.clientX, tilt:options.tilt};
        canvas.setPointerCapture(e.pointerId);
    };
    canvas.onpointermove = e => {
        if (!dragging) return;
        options.tilt = Math.max(-60,Math.min(60,Math.round(dragging.tilt+(e.clientX-dragging.x)*120/canvas.clientWidth)));
        update(false);
    };
    canvas.onlostpointercapture = () => { dragging = null; store(storage); };
    const fullscreen = () => root.classList.contains('fullscreen');
    function wake() {
        clearTimeout(hideTimer);
        root.classList.remove('quiet');
        if (fullscreen() && panelEl.hidden && !exporter.recording) hideTimer = setTimeout(() => root.classList.add('quiet'),3000);
    }
    const full = el('oscilloscopeFullscreenBtn');
    full.onclick = () => {
        root.classList.toggle('fullscreen');
        document.body.classList.toggle('oscilloscope-fullscreen',fullscreen());
        full.setAttribute('aria-pressed',String(fullscreen()));
        wake();
    };
    root.onpointermove = root.onpointerdown = root.onfocusin = wake;
    document.addEventListener('keydown',event => {
        if (!fullscreen() || event.ctrlKey || event.metaKey || event.altKey) return;
        wake();
        const key = event.key.toLowerCase();
        if (key === 'escape') full.click();
        else if (event.target.matches('input,select,textarea')) return;
        else if (key === 'f') el('scopeFreeze').click();
        else if (key === 'm' || key === 't') {
            const name = key === 'm' ? 'mode' : 'theme';
            const list = choices[name];
            options[name] = list[(list.indexOf(options[name])+1)%list.length];
            update(); store(storage);
        } else return;
        event.preventDefault(); event.stopImmediatePropagation();
    },{capture:true,signal:events.signal});
    const resize = new ResizeObserver(() => { if (!frozen) renderer.reset(options); });
    resize.observe(canvas);
    const observer = new IntersectionObserver(([entry]) => { visible = entry.isIntersecting; refresh(); });
    observer.observe(canvas);
    document.addEventListener('visibilitychange',refresh,{signal:events.signal});
    update();
    return {destroy() {
        disposed = true;
        cancelAnimationFrame(frame);
        clearTimeout(hideTimer); clearTimeout(noteTimer);
        events.abort(); observer.disconnect(); resize.disconnect();
        inputs.forEach(s => s.disconnect());
        exporter.destroy();
    }};
}
