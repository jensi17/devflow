/** An in-memory stand-in for Upstash's REST pipeline endpoint, with an on/off switch for outages. */
export function fakeUpstash() {
  const data = new Map<string, { v: string; exp: number | null }>();
  let down = false;
  const calls: unknown[][] = [];
  const fetchFn = (async (_url: string, init: { body: string }) => {
    if (down) throw new Error('network down');
    const commands = JSON.parse(init.body) as (string | number)[][];
    const result = commands.map((c) => {
      calls.push(c);
      const [op, key, ...rest] = c as [string, string, ...(string | number)[]];
      const now = Date.now();
      const e = data.get(key);
      const alive = e && (e.exp === null || e.exp > now) ? e : undefined;
      if (!alive && e) data.delete(key);
      switch (op) {
        case 'INCR': {
          const n = Number(alive?.v ?? 0) + 1;
          data.set(key, { v: String(n), exp: alive?.exp ?? null });
          return { result: n };
        }
        case 'PEXPIRE': {
          const cur = data.get(key)!;
          if (rest[1] === 'NX' && cur.exp !== null) return { result: 0 };
          cur.exp = now + Number(rest[0]);
          return { result: 1 };
        }
        case 'PTTL': {
          const cur = data.get(key);
          return { result: !cur ? -2 : cur.exp === null ? -1 : cur.exp - now };
        }
        case 'GET':
          return { result: alive?.v ?? null };
        case 'SET': {
          const ex = rest.indexOf('EX');
          data.set(key, {
            v: String(rest[0]),
            exp: ex >= 0 ? now + Number(rest[ex + 1]) * 1000 : null,
          });
          return { result: 'OK' };
        }
        case 'DEL':
          data.delete(key);
          return { result: 1 };
        case 'DECR': {
          const n = Number(alive?.v ?? 0) - 1;
          data.set(key, { v: String(n), exp: alive?.exp ?? null });
          return { result: n };
        }
        default:
          return { error: `unknown ${op}` };
      }
    });
    return { ok: true, status: 200, json: async () => result } as Response;
  }) as unknown as typeof fetch;
  return { fetchFn, data, calls, setDown: (v: boolean) => (down = v) };
}
