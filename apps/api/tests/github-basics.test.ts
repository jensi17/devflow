import { extractTaskKeys } from '@devflow/shared';
import { decryptSecret, encryptSecret } from '../src/common/token-crypto';
import { loadEnv } from '../src/config/env';

const KEY = 'a'.repeat(64);
const OTHER_KEY = 'b'.repeat(64);

describe('token encryption (AES-256-GCM)', () => {
  it('round-trips, including non-ASCII text', () => {
    const secret = 'gho_exampleToken123 ✓';
    expect(decryptSecret(encryptSecret(secret, KEY), KEY)).toBe(secret);
  });

  it('does not store the plaintext', () => {
    expect(encryptSecret('gho_visible', KEY)).not.toContain('gho_visible');
  });

  it('uses a fresh IV, so equal inputs give different ciphertext', () => {
    expect(encryptSecret('same', KEY)).not.toBe(encryptSecret('same', KEY));
  });

  it('refuses the wrong key', () => {
    expect(() => decryptSecret(encryptSecret('x', KEY), OTHER_KEY)).toThrow();
  });

  it('detects tampering', () => {
    const [v, iv, tag, data] = encryptSecret('hello world', KEY).split('.');
    const flipped = Buffer.from(data!, 'base64url');
    flipped[0] = flipped[0]! ^ 1;
    expect(() =>
      decryptSecret([v, iv, tag, flipped.toString('base64url')].join('.'), KEY),
    ).toThrow();
  });

  it('rejects malformed values and bad keys', () => {
    expect(() => decryptSecret('not-encrypted', KEY)).toThrow('Unrecognised');
    expect(() => encryptSecret('x', 'abcd')).toThrow('32 bytes');
  });
});

describe('extractTaskKeys', () => {
  const ids = (t: string) => extractTaskKeys(t).map((r) => `${r.projectKey}-${r.number}`);

  it('finds keys in commit-style text', () => {
    expect(ids('DEV-12: fix login, also closes WEB-3')).toEqual(['DEV-12', 'WEB-3']);
  });

  it('works in branch names and ignores duplicates', () => {
    expect(ids('feature/DEV-7-board DEV-7 again')).toEqual(['DEV-7']);
  });

  it('ignores lowercase and look-alikes inside longer tokens', () => {
    expect(ids('dev-12 utf-8 XDEV-1x DEV-1a DEV-0 DEV-')).toEqual([]);
  });

  it('does not match a key inside a longer token', () => {
    expect(ids('ADEV-5')).toEqual(['ADEV-5']); // a different, longer key: the caller filters by real keys
    expect(ids('DEV-5x')).toEqual([]);
  });

  it('returns nothing for empty text', () => {
    expect(ids('')).toEqual([]);
  });
});

describe('GitHub env settings', () => {
  const base = {
    DATABASE_URL: 'postgresql://x',
    JWT_ACCESS_SECRET: 'x'.repeat(32),
  };

  it('treats empty values as unset (AWAITING CONFIG)', () => {
    const env = loadEnv({
      ...base,
      TOKEN_ENCRYPTION_KEY: '',
      GITHUB_CLIENT_ID: '',
      GITHUB_CLIENT_SECRET: '',
    });
    expect(env.TOKEN_ENCRYPTION_KEY).toBeUndefined();
    expect(env.GITHUB_CLIENT_ID).toBeUndefined();
  });

  it('rejects an encryption key of the wrong shape without echoing it', () => {
    expect(() => loadEnv({ ...base, TOKEN_ENCRYPTION_KEY: 'secret-short' })).toThrow(
      /TOKEN_ENCRYPTION_KEY: must be 64 hex/,
    );
    try {
      loadEnv({ ...base, TOKEN_ENCRYPTION_KEY: 'secret-short' });
    } catch (e) {
      expect(String(e)).not.toContain('secret-short');
    }
  });
});
