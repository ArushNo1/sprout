/** A Map-backed stand-in for a Workers KV namespace, enough for the OAuth library in tests. */
export function memoryKv(): KVNamespace {
  const store = new Map<string, { value: string; metadata?: unknown; expiresAt?: number }>();
  const live = (key: string) => {
    const entry = store.get(key);
    if (entry?.expiresAt && entry.expiresAt <= Date.now()) {
      store.delete(key);
      return undefined;
    }
    return entry;
  };
  const kv = {
    async get(key: string, options?: unknown) {
      const entry = live(key);
      if (!entry) return null;
      const type = typeof options === 'string' ? options : (options as { type?: string } | undefined)?.type;
      return type === 'json' ? JSON.parse(entry.value) : entry.value;
    },
    async getWithMetadata(key: string, options?: unknown) {
      const value = await kv.get(key, options);
      return { value, metadata: live(key)?.metadata ?? null, cacheStatus: null };
    },
    async put(key: string, value: string, options?: { expirationTtl?: number; expiration?: number; metadata?: unknown }) {
      const expiresAt = options?.expirationTtl
        ? Date.now() + options.expirationTtl * 1000
        : options?.expiration
          ? options.expiration * 1000
          : undefined;
      store.set(key, { value: String(value), metadata: options?.metadata, expiresAt });
    },
    async delete(key: string) {
      store.delete(key);
    },
    async list(options?: { prefix?: string; limit?: number; cursor?: string }) {
      const keys = [...store.keys()]
        .filter((k) => live(k) && (!options?.prefix || k.startsWith(options.prefix)))
        .sort()
        .map((name) => ({ name, metadata: store.get(name)?.metadata }));
      return { keys, list_complete: true, cacheStatus: null };
    },
  };
  return kv as unknown as KVNamespace;
}
