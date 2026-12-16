let fallbackCounter = 0;

/** 生成唯一 ID；优先使用 crypto.randomUUID，不可用时退回时间戳 + 计数 + 随机数 */
export function createId(prefix: string): string {
  const cryptoObj = (globalThis as { crypto?: Crypto }).crypto;
  if (cryptoObj && typeof cryptoObj.randomUUID === 'function') {
    return `${prefix}_${cryptoObj.randomUUID()}`;
  }
  fallbackCounter += 1;
  return `${prefix}_${Date.now().toString(36)}_${fallbackCounter}_${Math.random()
    .toString(36)
    .slice(2, 10)}`;
}

export type IdFactory = (prefix: string) => string;

/** 生成一个当前集合中尚未使用的 ID */
export function createUniqueId(prefix: string, existing: Iterable<string>, factory: IdFactory = createId): string {
  const used = new Set(existing);
  for (let attempt = 0; attempt < 50; attempt += 1) {
    const id = factory(prefix);
    if (!used.has(id)) return id;
  }
  // 工厂在有限样本内持续碰撞时，追加序号保证必然终止（不陷入无限循环）
  let suffix = 1;
  let id = `${factory(prefix)}_${suffix}`;
  while (used.has(id)) {
    suffix += 1;
    id = `${factory(prefix)}_${suffix}`;
  }
  return id;
}
