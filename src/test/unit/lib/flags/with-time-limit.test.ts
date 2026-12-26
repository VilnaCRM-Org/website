import { withTimeLimit } from '@/lib/flags/with-time-limit';

const never = (): Promise<string> => new Promise(() => {});

beforeEach(() => {
  jest.useFakeTimers();
});

afterEach(() => {
  jest.useRealTimers();
});

describe('withTimeLimit', () => {
  it('gives the result and leaves no timer behind (positive)', async () => {
    await expect(withTimeLimit(Promise.resolve('done'), 100)).resolves.toBe('done');

    expect(jest.getTimerCount()).toBe(0);
  });

  it('passes a failure on and leaves no timer behind (negative)', async () => {
    await expect(withTimeLimit(Promise.reject(new Error('broken')), 100)).rejects.toThrow('broken');

    expect(jest.getTimerCount()).toBe(0);
  });

  it('fails exactly at the limit, not before (boundary)', async () => {
    const onFailure = jest.fn();
    const limited = withTimeLimit(never(), 100).catch(onFailure);

    await jest.advanceTimersByTimeAsync(99);
    expect(onFailure).not.toHaveBeenCalled();

    await jest.advanceTimersByTimeAsync(1);
    await limited;
    expect(onFailure).toHaveBeenCalledWith(new Error('No result after 100 ms'));
  });
});
