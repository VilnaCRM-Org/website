import { connectFlags } from '@/lib/flags/connect';
import { FLAGS } from '@/lib/flags/flag-names';
import type { FlagReader } from '@/lib/flags/types';

jest.mock('../../../../lib/flags/connect', () => ({ connectFlags: jest.fn() }));

type FlagsModule = typeof import('@/lib/flags/flags');

const FLAGS_URL = 'https://flags.example.com';
const NAME = FLAGS.signUpBackend;
const ON: FlagReader = () => true;
const OFF: FlagReader = () => false;

const connect = jest.mocked(connectFlags);

/** A new copy of the module stands for a new page load. */
function loadPage(): FlagsModule {
  let loaded: FlagsModule | undefined;
  jest.isolateModules(() => {
    jest.doMock('../../../../lib/flags/connect', () => ({ connectFlags: connect }));
    loaded = jest.requireActual<FlagsModule>('../../../../lib/flags/flags');
  });
  return loaded as FlagsModule;
}

beforeEach(() => {
  connect.mockReset();
});

afterEach(() => {
  jest.useRealTimers();
});

describe('flags without an address', () => {
  it('connect to nothing and are off (positive)', async () => {
    const { startFlags, isFlagOn } = loadPage();

    startFlags('');

    await expect(isFlagOn('', NAME)).resolves.toBe(false);
    expect(connect).not.toHaveBeenCalled();
  });
});

describe('flags with an address', () => {
  it('connect once, at the start, and the first question waits for it (positive)', async () => {
    let finish: (reader: FlagReader) => void = () => undefined;
    connect.mockReturnValue(
      new Promise(resolve => {
        finish = resolve;
      })
    );
    const { startFlags, isFlagOn } = loadPage();
    startFlags(FLAGS_URL);
    expect(connect).toHaveBeenCalledWith(FLAGS_URL);
    const answer = isFlagOn(FLAGS_URL, NAME);

    finish(ON);

    await expect(answer).resolves.toBe(true);
    await expect(isFlagOn(FLAGS_URL, NAME)).resolves.toBe(true);
    expect(connect).toHaveBeenCalledTimes(1);
  });

  it('ask for exactly the flag of the question (positive)', async () => {
    const reader = jest.fn<boolean, [string]>().mockReturnValue(true);
    connect.mockResolvedValue(reader);

    await loadPage().isFlagOn(FLAGS_URL, NAME);

    expect(reader).toHaveBeenCalledWith(NAME);
  });

  it('ask the service again after an answer of off (positive)', async () => {
    connect.mockResolvedValueOnce(OFF).mockResolvedValueOnce(ON);
    const { isFlagOn } = loadPage();

    await expect(isFlagOn(FLAGS_URL, NAME)).resolves.toBe(false);
    await expect(isFlagOn(FLAGS_URL, NAME)).resolves.toBe(true);
    expect(connect).toHaveBeenCalledTimes(2);
  });

  it('are off when the start fails, and the next question starts again (negative)', async () => {
    connect.mockRejectedValueOnce(new Error('relay down')).mockResolvedValueOnce(ON);
    const { startFlags, isFlagOn } = loadPage();
    startFlags(FLAGS_URL);

    await expect(isFlagOn(FLAGS_URL, NAME)).resolves.toBe(false);
    await expect(isFlagOn(FLAGS_URL, NAME)).resolves.toBe(true);
  });

  it('never leave a failed start unhandled (negative)', async () => {
    const onUnhandled = jest.fn();
    process.on('unhandledRejection', onUnhandled);
    connect.mockRejectedValue(new Error('chunk not loaded'));

    loadPage().startFlags(FLAGS_URL);
    await new Promise(resolve => {
      setTimeout(resolve, 20);
    });

    process.off('unhandledRejection', onUnhandled);
    expect(connect).toHaveBeenCalledTimes(1);
    expect(onUnhandled).not.toHaveBeenCalled();
  });

  it('are off when the service does not answer within the limit (boundary)', async () => {
    jest.useFakeTimers();
    connect.mockReturnValue(new Promise(() => {}));
    const { isFlagOn, START_LIMIT_MS } = loadPage();
    const onAnswer = jest.fn();
    const answer = isFlagOn(FLAGS_URL, NAME).then(onAnswer);

    await jest.advanceTimersByTimeAsync(START_LIMIT_MS - 1);
    expect(onAnswer).not.toHaveBeenCalled();
    await jest.advanceTimersByTimeAsync(1);
    await answer;

    expect(START_LIMIT_MS).toBe(5000);
    expect(onAnswer).toHaveBeenCalledWith(false);
  });
});
