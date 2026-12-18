/** Capture only the environment keys a fixture owns and return its cleanup. */
export function captureTestEnv(...keys: string[]): () => void {
  const original = keys.map((key) => [key, process.env[key]] as const);
  return () => {
    for (const [key, value] of original) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  };
}
