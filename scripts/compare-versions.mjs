export function compareVersions(left, right) {
  const parse = (value, label) => {
    const match = /^(\d+)\.(\d+)\.(\d+)$/.exec(String(value).trim());
    if (!match) throw new Error(`unparseable ${label} version: "${value}"`);
    return match.slice(1).map(Number);
  };
  const a = parse(left, "left");
  const b = parse(right, "right");
  for (let index = 0; index < 3; index += 1) {
    if (a[index] !== b[index]) return a[index] < b[index] ? -1 : 1;
  }
  return 0;
}
