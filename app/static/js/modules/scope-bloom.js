// Only the diffuse light goes through WebGL. The fine trace stays at display resolution.
export function createBloom() {
    const surface = document.createElement('canvas');
    const gl = surface.getContext('webgl', { antialias: false, depth: false });
    if (!gl) return null;
    const program = gl.createProgram();
    function compile(type, source) {
        const shader = gl.createShader(type);
        gl.shaderSource(shader, source);
        gl.compileShader(shader);
        gl.attachShader(program, shader);
        gl.deleteShader(shader);
    }
    compile(gl.VERTEX_SHADER, `
        attribute vec2 point;
        varying vec2 uv;
        void main() {
            gl_Position = vec4(point, 0., 1.);
            uv = vec2(point.x, -point.y) * .5 + .5;
        }`);
    compile(gl.FRAGMENT_SHADER, `
        precision mediump float;
        uniform sampler2D image;
        uniform vec2 stepSize;
        varying vec2 uv;
        void main() {
            vec4 sum = vec4(0.);
            for (int x = -2; x <= 2; ++x) {
                for (int y = -2; y <= 2; ++y) {
                    vec2 d = vec2(float(x), float(y));
                    sum += texture2D(image, uv + d * stepSize) * exp(-.35 * dot(d,d));
                }
            }
            gl_FragColor = min(sum * .33, vec4(1.));
        }`);
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return null;
    gl.useProgram(program);
    const point = gl.getAttribLocation(program, 'point');
    const step = gl.getUniformLocation(program, 'stepSize');
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1,-1, 3,-1, -1,3]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(point);
    gl.vertexAttribPointer(point, 2, gl.FLOAT, false, 0, 0);
    gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    return source => {
        if (gl.isContextLost()) return null;
        if (surface.width !== source.width || surface.height !== source.height) {
            surface.width = source.width;
            surface.height = source.height;
            gl.viewport(0, 0, surface.width, surface.height);
            gl.uniform2f(step, 1 / surface.width, 1 / surface.height);
        }
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
        return surface;
    };
}
