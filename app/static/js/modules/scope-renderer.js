import { createBloom } from './scope-bloom.js';

export const palettes = {
    Cyberpunk: ['#ff3fb4', '#40eaff', '#ac89ff'], Phosphor: ['#28c843', '#77ff93', '#d5ffd2'],
    Amber: ['#ff7232', '#ffbc49', '#ffeab1'], Glacier: ['#437cff', '#4addff', '#cdfcff'],
    'Solar Flare': ['#ff381c', '#ff9031', '#ffed85'], Synthwave: ['#ff418e', '#aa68ff', '#66dcff'],
    Monochrome: ['#91a0b6', '#d4deee', '#ffffff'], Aurora: ['#32ffb3', '#00d6ff', '#c67bff']
};
const tau = Math.PI * 2;
const layer = () => document.createElement('canvas').getContext('2d');

function drawGlass(ctx, color, options) {
    const { width: w, height: h } = ctx.canvas;
    const glass = ctx.createRadialGradient(w/2,h/2,0,w/2,h/2,Math.hypot(w,h)/2);
    glass.addColorStop(0, '#101a2a');
    glass.addColorStop(1, '#02040a');
    ctx.fillStyle = glass;
    ctx.fillRect(0,0,w,h);
    if (!options.grid) return;
    const step = Math.min(w,h) / 8;
    ctx.save();
    ctx.translate(w/2,h/2);
    ctx.strokeStyle = color;
    for (let axis = 0; axis < 2; axis++) {
        const span = axis ? h : w, length = axis ? w : h;
        for (let i = -Math.floor(span/step*2); i <= span/step*2; i++) {
            const x = i * step/4;
            const y = i % 4 ? step/18 : length/2;
            ctx.globalAlpha = !i ? .28 : i % 4 ? .36 : .085;
            ctx.beginPath(); ctx.moveTo(x,-y); ctx.lineTo(x,y); ctx.stroke();
        }
        ctx.rotate(Math.PI/2);
    }
    if (['Stereo','Radial','3D Tunnel'].includes(options.mode)) {
        ctx.globalAlpha = .13;
        for (const radius of [step*1.5, step*3]) {
            ctx.beginPath(); ctx.arc(0,0,radius,0,tau); ctx.stroke();
        }
    }
    ctx.restore();
}

function classic(path, wave, gain, width, radius, samples) {
    let start = 1;
    while (start < wave.length - samples && !(wave[start-1] <= 0 && wave[start] > 0)) start++;
    for (let i = 0; i < samples; i++) {
        path.lineTo(width * (i/(samples-1) - .5), -wave[start+i]*radius*gain);
    }
}

function radial(wave, gain, bass) {
    const ring = new Float32Array(360);
    for (let i = 0; i < ring.length; i++) {
        const u = i / ring.length;
        // Taper the seam so non-periodic samples meet cleanly.
        ring[i] = .6 + bass*.12 + wave[i*3]*gain*.32*Math.min(1, u*16, (1-u)*16);
    }
    return ring;
}

// Rotate each slice around Y, then perspective-divide. Depth is elapsed audio history.
function project(ring, depth, tilt, radius) {
    const path = new Path2D();
    const cos = Math.cos(tilt), sin = Math.sin(tilt);
    for (let i = 0; i < ring.length; i++) {
        const angle = tau*i/ring.length;
        const x = Math.cos(angle)*ring[i], y = Math.sin(angle)*ring[i];
        const z = depth*cos - x*sin;
        const scale = radius * 2.6 / Math.max(1.4, 2.6 + z);
        path.lineTo((x*cos + (depth-1)*sin)*scale, y*scale);
    }
    path.closePath();
    return path;
}

// Visual-only cascaded low passes: bass + mid + high reconstruct the input.
function splitBands(signal, bands) {
    const rate = signal.node.context.sampleRate;
    const low = 1-Math.exp(-tau*180/rate), high = 1-Math.exp(-tau*2500/rate);
    let bass = 0, body = 0;
    for (let i=0; i<signal.wave.length; i++) {
        const sample = signal.wave[i];
        bass += low*(sample-bass);
        body += high*(sample-body);
        bands[0][i] = bass;
        bands[1][i] = body-bass;
        bands[2][i] = sample-body;
    }
}

function hue(signal, colors, reactive) {
    if (!reactive) return colors[1];
    const weights = signal.bands.map(value => value ** 3 + .001);
    const total = weights.reduce((a,b) => a+b);
    const rgb = [1,3,5].map(i => colors.reduce((sum,c,j) =>
        sum + parseInt(c.slice(i,i+2),16)*weights[j]/total, 0));
    return `rgb(${rgb.join(',')})`;
}

export function createRenderer(canvas) {
    const output = canvas.getContext('2d', {alpha:false});
    const glass = layer(), trails = layer(), glow = layer();
    let bloom, gain = 1, angle = 0, dpr = 1;
    let history = [], travel = 0;
    const bands = Array.from({length:3}, () => new Float32Array(2048));

    function reset(options) {
        const box = canvas.getBoundingClientRect();
        if (!box.width || !box.height) return;
        dpr = Math.min(devicePixelRatio, 2, 4096/Math.max(box.width, box.height));
        const w = Math.round(box.width*dpr), h = Math.round(box.height*dpr);
        for (const target of [canvas, glass.canvas, trails.canvas]) {
            target.width = w; target.height = h;
        }
        glow.canvas.width = Math.max(1, Math.floor(box.width/3));
        glow.canvas.height = Math.max(1, Math.floor(box.height/3));
        history = [];
        travel = angle = 0;
        gain = 1;
        drawGlass(glass, palettes[options.theme][1], options);
        output.drawImage(glass.canvas,0,0);
    }

    function draw(signals, options, dt, info) {
        const {width:w, height:h} = canvas;
        const colors = palettes[options.theme];
        const radius = Math.min(w,h)*.44;
        const peak = Math.max(...signals.map(s => s.peak));
        const target = options.auto && peak > .002 ? Math.min(6, .85/peak) : 1;
        gain += (target-gain)*(1-Math.exp(-dt/(target < gain ? 35 : 500)));
        const amp = gain * options.gain;
        trails.globalCompositeOperation = 'destination-out';
        trails.fillStyle = `rgba(0,0,0,${options.paint ? 0 : 1-Math.exp(-dt/Math.max(.1,options.persistence))})`;
        trails.fillRect(0,0,w,h);
        trails.globalCompositeOperation = 'source-over';
        trails.save();
        trails.translate(w/2,h/2);
        if (options.rotate && !options.reduced && !['Classic','Stereo'].includes(options.mode)) {
            angle += dt*.00016;
            trails.rotate(angle);
        }
        trails.lineJoin = trails.lineCap = 'round';
        function trace(path, color, intensity) {
            if (options.mirror && options.mode !== 'Stereo' && options.mode !== 'Classic') {
                const reflected = new Path2D();
                for (let i = 0; i < 3; i++) {
                    const transform = new DOMMatrix().rotate(i*120);
                    reflected.addPath(path,transform);
                    reflected.addPath(path,transform.scale(-1,1));
                }
                path = reflected;
            }
            trails.globalAlpha = intensity*.3;
            trails.lineWidth = options.width*dpr*3;
            trails.strokeStyle = color;
            trails.stroke(path);
            trails.globalAlpha = intensity;
            trails.lineWidth = options.width*dpr;
            trails.stroke(path);
            trails.globalAlpha = intensity*.32;
            trails.strokeStyle = '#fff';
            trails.lineWidth = options.width*dpr*.42;
            trails.stroke(path);
        }
        if (options.mode === '3D Tunnel') {
            travel += dt*options.speed*(options.reduced ? .00045 : .0018);
            history = history.filter(slice => travel-slice.at < 5);
        }
        signals.forEach((s,index) => {
            if (s.peak < .0001) return;
            const color = signals.length > 1 ? ['#19edff','#ff3cae'][index] : hue(s,colors,options.reactive);
            const beat = options.beats && !options.reduced ? s.beat : 0;
            const strength = Math.min(1, .76 + beat*.24) * Math.min(1,s.peak*amp*12);
            if (options.mode === 'Frequency Bands') {
                splitBands(s,bands);
                bands.forEach((wave,i) => {
                    const layerPath = new Path2D();
                    for (let j = 0; j < wave.length-options.phase; j++) {
                        layerPath.lineTo(wave[j]*amp*radius,-wave[j+options.phase]*amp*radius);
                    }
                    trace(layerPath,colors[i],strength*s.bands[i]);
                });
                return;
            }
            const path = new Path2D();
            if (options.mode === 'Classic') {
                const samples = Math.min(1900,Math.round(s.node.context.sampleRate*options.time/1000));
                classic(path,s.wave,amp,w,radius,samples);
            } else if (options.mode === 'Radial' || options.mode === '3D Tunnel') {
                const ring = radial(s.wave,amp,s.bands[0]+beat);
                if (options.mode === '3D Tunnel') {
                    if (!history.length || travel-history.at(-1).at >= .14) history.push({ring,at:travel,color,strength});
                    return;
                }
                trace(project(ring,0,0,radius),color,strength);
                if (beat > .04) {
                    path.arc(0,0,radius*(1.1-beat*.45),0,tau);
                    trace(path,color,beat*.5);
                }
                return;
            } else if (options.mode === 'Stereo') {
                for (let i = 0; i < s.left.length; i++) {
                    path.lineTo((s.right[i]-s.left[i])*amp*radius/2, -(s.left[i]+s.right[i])*amp*radius/2);
                }
            } else {
                for (let i = 0; i < s.wave.length-options.phase; i++) {
                    path.lineTo(s.wave[i]*amp*radius, -s.wave[i+options.phase]*amp*radius);
                }
            }
            trace(path,color,strength);
        });
        for (const slice of history) {
            const z = travel-slice.at;
            trace(project(slice.ring,z,options.tilt*Math.PI/180,radius),slice.color,slice.strength*(1-z/5)**2);
        }
        trails.restore();
        output.drawImage(glass.canvas,0,0);
        output.globalCompositeOperation = 'lighter';
        if (options.glow && (peak || history.length || options.persistence || options.paint)) {
            glow.clearRect(0,0,glow.canvas.width,glow.canvas.height);
            glow.drawImage(trails.canvas,0,0,glow.canvas.width,glow.canvas.height);
            if (options.gpu && bloom === undefined) bloom = createBloom();
            const light = options.gpu && bloom?.(glow.canvas);
            output.globalAlpha = options.glow/100;
            if (!light) {
                // Blur at one-third resolution, not across the full Retina framebuffer.
                glow.save();
                glow.filter = 'blur(2px)';
                glow.globalCompositeOperation = 'copy';
                glow.drawImage(glow.canvas,0,0);
                glow.restore();
            }
            output.drawImage(light || glow.canvas,0,0,w,h);
            output.globalAlpha = 1;
        }
        output.drawImage(trails.canvas,0,0);
        output.globalCompositeOperation = 'source-over';
        if (options.scanlines) {
            output.fillStyle = '#0003';
            for (let y = 0; y < h; y += 4*dpr) output.fillRect(0,y,w,dpr);
        }
        output.fillStyle = colors[1];
        output.font = `${12*dpr}px monospace`;
        if (info) info.forEach((text,i) => output.fillText(text,18*dpr,h-(34-i*17)*dpr,w-36*dpr));
        if (options.mode === 'Stereo') {
            output.textAlign = 'center';
            output.fillText('M',w/2,18*dpr);
            output.fillText('−S',16*dpr,h/2);
            output.fillText('+S',w-16*dpr,h/2);
            output.textAlign = 'left';
        }
    }
    return {reset,draw};
}
