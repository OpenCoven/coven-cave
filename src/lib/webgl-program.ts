type ProgramOptions = {
  positionAttribute?: string;
  logShaderErrors?: boolean;
};

function compileShader(gl: WebGL2RenderingContext, type: number, source: string, logErrors: boolean) {
  const shader = gl.createShader(type);
  if (!shader) return null;
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (gl.getShaderParameter(shader, gl.COMPILE_STATUS)) return shader;
  if (logErrors) console.error(gl.getShaderInfoLog(shader));
  gl.deleteShader(shader);
  return null;
}

export function createWebGlProgram(
  gl: WebGL2RenderingContext,
  vertexSource: string,
  fragmentSource: string,
  { positionAttribute, logShaderErrors = false }: ProgramOptions = {},
): WebGLProgram | null {
  const vertex = compileShader(gl, gl.VERTEX_SHADER, vertexSource, logShaderErrors);
  if (!vertex) return null;
  const fragment = compileShader(gl, gl.FRAGMENT_SHADER, fragmentSource, logShaderErrors);
  const program = fragment ? gl.createProgram() : null;
  if (program && fragment) {
    gl.attachShader(program, vertex);
    gl.attachShader(program, fragment);
    if (positionAttribute) gl.bindAttribLocation(program, 0, positionAttribute);
    gl.linkProgram(program);
  }
  gl.deleteShader(vertex);
  if (fragment) gl.deleteShader(fragment);
  if (!program || gl.getProgramParameter(program, gl.LINK_STATUS)) return program;
  gl.deleteProgram(program);
  return null;
}
