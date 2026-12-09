import { describe, expect, it } from 'vitest';
import { getUpstreamFailureCode, getUpstreamFailureStatus } from './upstream-error';

describe('upstream failure classification', () => {
  it('finds connection codes inside nested fetch causes', () => {
    const error = new TypeError('fetch failed', {
      cause: new Error('socket error', { cause: Object.assign(new Error('refused'), { code: 'ECONNREFUSED' }) }),
    });

    expect(getUpstreamFailureCode(error)).toBe('ECONNREFUSED');
    expect(getUpstreamFailureStatus(error)).toBe(502);
  });

  it('classifies timeout causes as gateway timeouts', () => {
    expect(getUpstreamFailureStatus(Object.assign(new Error('timed out'), { code: 'ETIMEDOUT' }))).toBe(504);
  });
});
