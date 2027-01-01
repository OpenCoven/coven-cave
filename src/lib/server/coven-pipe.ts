export class CovenPipeError extends Error { code = ""; }
export const pipeRefusal = (_error: unknown): CovenPipeError | null => null;
