import { connectFlags, loadFlagClient } from '@/lib/flags/connect';
import { FLAGS } from '@/lib/flags/flag-names';
import { ANSWER_LIMIT_MS, isFlagOn, startFlags } from '@/lib/flags/flags';
import type { FlagReader } from '@/lib/flags/types';

jest.mock('../../../../lib/flags/connect', () => ({
  connectFlags: jest.fn(),
  loadFlagClient: jest.fn(),
}));

const FLAGS_URL = 'https://flags.example.com';
const NAME = FLAGS.signUpBackend;
const ON: FlagReader = () => true;
const OFF: FlagReader = () => false;

const connect = jest.mocked(connectFlags);
const load = jest.mocked(loadFlagClient);

beforeEach(() => {
  connect.mockReset();
  load.mockReset();
});

afterEach(() => {
  jest.useRealTimers();
});

describe('flags without an address', () => {
  it('load nothing, ask nothing and are off (positive)', async () => {
    startFlags('');

    await expect(isFlagOn('', NAME)).resolves.toBe(false);
    expect(load).not.toHaveBeenCalled();
    expect(connect).not.toHaveBeenCalled();
  });
});

describe('the start of the flags', () => {
  it('loads the code and sends no request (positive)', () => {
    load.mockResolvedValue({} as never);

    startFlags(FLAGS_URL);

    expect(load).toHaveBeenCalledTimes(1);
    expect(connect).not.toHaveBeenCalled();
  });

  it('never leaves a failed load unhandled (negative)', async () => {
    const onUnhandled = jest.fn();
    process.on('unhandledRejection', onUnhandled);
    load.mockRejectedValue(new Error('chunk not loaded'));

    startFlags(FLAGS_URL);
    await new Promise(resolve => {
      setTimeout(resolve, 20);
    });

    process.off('unhandledRejection', onUnhandled);
    expect(load).toHaveBeenCalledTimes(1);
    expect(onUnhandled).not.toHaveBeenCalled();
  });
});

describe('a question for a flag', () => {
  it('asks the given service for exactly this flag (positive)', async () => {
    const reader = jest.fn<boolean, [string]>().mockReturnValue(true);
    connect.mockResolvedValue(reader);

    await expect(isFlagOn(FLAGS_URL, NAME)).resolves.toBe(true);

    expect(connect).toHaveBeenCalledWith(FLAGS_URL);
    expect(reader).toHaveBeenCalledWith(NAME);
  });

  it('asks the service each time, so an earlier answer never counts (positive)', async () => {
    connect.mockResolvedValueOnce(ON).mockResolvedValueOnce(OFF).mockResolvedValueOnce(ON);

    await expect(isFlagOn(FLAGS_URL, NAME)).resolves.toBe(true);
    await expect(isFlagOn(FLAGS_URL, NAME)).resolves.toBe(false);
    await expect(isFlagOn(FLAGS_URL, NAME)).resolves.toBe(true);
  });

  it('is answered with off when the service fails, also after an on (negative)', async () => {
    connect.mockResolvedValueOnce(ON).mockRejectedValueOnce(new Error('relay down'));

    await expect(isFlagOn(FLAGS_URL, NAME)).resolves.toBe(true);
    await expect(isFlagOn(FLAGS_URL, NAME)).resolves.toBe(false);
  });

  it('is answered with off when there is no answer within the limit (boundary)', async () => {
    jest.useFakeTimers();
    connect.mockReturnValue(new Promise(() => {}));
    const onAnswer = jest.fn();
    const answer = isFlagOn(FLAGS_URL, NAME).then(onAnswer);

    await jest.advanceTimersByTimeAsync(ANSWER_LIMIT_MS - 1);
    expect(onAnswer).not.toHaveBeenCalled();
    await jest.advanceTimersByTimeAsync(1);
    await answer;

    expect(ANSWER_LIMIT_MS).toBe(5000);
    expect(onAnswer).toHaveBeenCalledWith(false);
  });
});
