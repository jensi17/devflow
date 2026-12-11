import { createHmac } from 'node:crypto';
import { isPublicUrl } from '../src/modules/github/public-url';
import { computeReviewStatus } from '../src/modules/webhooks/review-status';
import { signBody, verifySignature } from '../src/modules/webhooks/webhook.signature';

describe('verifySignature', () => {
  const secret = 's3cret';
  const body = Buffer.from('{"a":1}');

  it('accepts a correct signature', () => {
    expect(verifySignature(body, secret, signBody(body, secret))).toBe(true);
  });

  it("matches GitHub's documented format (sha256= + hex HMAC)", () => {
    const expected = `sha256=${createHmac('sha256', secret).update(body).digest('hex')}`;
    expect(signBody(body, secret)).toBe(expected);
  });

  it.each([
    ['missing header', undefined],
    ['not a string', 42],
    ['wrong prefix', 'sha1=abc'],
    ['empty digest', 'sha256='],
    ['not hex', 'sha256=zzzz'],
    ['too short', 'sha256=abcd'],
    ['too long', `sha256=${'a'.repeat(200)}`],
  ])('rejects %s without throwing', (_label, header) => {
    expect(verifySignature(body, secret, header)).toBe(false);
  });

  it('rejects the wrong secret and altered bytes', () => {
    expect(verifySignature(body, secret, signBody(body, 'other'))).toBe(false);
    expect(verifySignature(Buffer.from('{"a":2}'), secret, signBody(body, secret))).toBe(false);
  });
});

describe('computeReviewStatus', () => {
  const r = (
    state: 'APPROVED' | 'CHANGES_REQUESTED' | 'COMMENTED',
    who: string,
    minute: number,
  ) => ({
    state,
    reviewerLogin: who,
    submittedAt: new Date(2026, 11, 1, 10, minute),
  });

  it('is NONE without reviews', () => expect(computeReviewStatus([])).toBe('NONE'));
  it('is COMMENTED with only comments', () =>
    expect(computeReviewStatus([r('COMMENTED', 'a', 1)])).toBe('COMMENTED'));
  it('is APPROVED when approved', () =>
    expect(computeReviewStatus([r('APPROVED', 'a', 1)])).toBe('APPROVED'));

  it('lets one outstanding change request outweigh approvals', () => {
    expect(computeReviewStatus([r('APPROVED', 'a', 1), r('CHANGES_REQUESTED', 'b', 2)])).toBe(
      'CHANGES_REQUESTED',
    );
  });

  it("counts only each reviewer's latest decision, whatever the input order", () => {
    const later = [r('CHANGES_REQUESTED', 'a', 1), r('APPROVED', 'a', 5)];
    expect(computeReviewStatus(later)).toBe('APPROVED');
    expect(computeReviewStatus([...later].reverse())).toBe('APPROVED');
  });

  it('does not let a later plain comment cancel an earlier decision', () => {
    expect(computeReviewStatus([r('CHANGES_REQUESTED', 'a', 1), r('COMMENTED', 'a', 9)])).toBe(
      'CHANGES_REQUESTED',
    );
  });
});

describe('isPublicUrl', () => {
  it.each([
    'https://api.devflow.example.com',
    'https://devflow-api.onrender.com',
    'https://8.8.8.8',
  ])('accepts %s', (u) => expect(isPublicUrl(u)).toBe(true));

  it.each([
    'http://localhost:4000',
    'https://localhost:4000',
    'http://api.example.com', // GitHub should call https
    'https://127.0.0.1',
    'https://10.1.2.3',
    'https://192.168.1.5',
    'https://172.20.0.1',
    'https://169.254.169.254',
    'https://[::1]',
    'https://printer.local',
    'not a url',
    '',
  ])('rejects %s', (u) => expect(isPublicUrl(u)).toBe(false));
});
