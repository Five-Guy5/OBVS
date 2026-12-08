/** Human-readable changed paths between two JSON values. */
export function diffPaths(left: unknown, right: unknown, prefix = ""): string[] {
  if (Object.is(left, right)) return [];

  if (Array.isArray(left) || Array.isArray(right)) {
    if (!Array.isArray(left) || !Array.isArray(right)) {
      return [prefix === "" ? "(config)" : prefix];
    }
    const paths: string[] = [];
    for (let index = 0; index < Math.max(left.length, right.length); index += 1) {
      paths.push(
        ...diffPaths(
          left[index],
          right[index],
          prefix === "" ? String(index) : `${prefix}.${index}`,
        ),
      );
    }
    return paths;
  }

  if (typeof left !== "object" || left === null || typeof right !== "object" || right === null) {
    return [prefix === "" ? "(config)" : prefix];
  }

  const leftRecord = left as Record<string, unknown>;
  const rightRecord = right as Record<string, unknown>;
  const keys = new Set([...Object.keys(leftRecord), ...Object.keys(rightRecord)]);
  const paths: string[] = [];

  for (const key of keys) {
    const path = prefix === "" ? key : `${prefix}.${key}`;
    if (!Object.hasOwn(leftRecord, key) || !Object.hasOwn(rightRecord, key)) {
      paths.push(path);
    } else {
      paths.push(...diffPaths(leftRecord[key], rightRecord[key], path));
    }
  }

  return paths;
}
