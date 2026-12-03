import { describe, expect, it, vi } from 'vitest';
import { setupGlobalLogging } from '../src';
import { createAudit, sleep, waitFor } from './helpers';

describe('setupGlobalLogging', () => {
  it('mirrors console calls into the log and still prints them', async () => {
    const printed = vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const audit = createAudit();
    const stop = setupGlobalLogging(audit, { errors: false });

    console.error('boom', { id: 1 });
    console.warn('careful', 'a', 'b');
    await waitFor(async () => (await audit.getLogs()).length === 2);

    const [err, warn] = await audit.getLogs();
    expect(err).toMatchObject({ action: 'boom', level: 'error', payload: { id: 1 } });
    expect(err.context).toMatchObject({ type: 'console' });
    expect(warn).toMatchObject({ action: 'careful', level: 'warn', payload: ['a', 'b'] });
    expect(printed).toHaveBeenCalledWith('boom', { id: 1 });
    stop();
  });

  it('teardown restores console and window handlers', () => {
    const originalLog = console.log;
    const previous = () => false;
    window.onerror = previous;
    const stop = setupGlobalLogging(createAudit());
    expect(console.log).not.toBe(originalLog);
    expect(window.onerror).not.toBe(previous);
    stop();
    expect(console.log).toBe(originalLog);
    expect(window.onerror).toBe(previous);
    window.onerror = null;
  });

  it('captures window.onerror and chains the previous handler', async () => {
    const previous = vi.fn(() => true);
    window.onerror = previous;
    const audit = createAudit();
    const stop = setupGlobalLogging(audit, { console: false });

    const result = window.onerror!('Script error', 'app.js', 10, 5, new Error('x'));
    expect(result).toBe(true);
    expect(previous).toHaveBeenCalled();
    await waitFor(async () => (await audit.getLogs()).length === 1);
    const [e] = await audit.getLogs();
    expect(e).toMatchObject({ action: 'Script error', level: 'error' });
    expect(e.payload).toMatchObject({ source: 'app.js', lineno: 10, colno: 5 });
    expect(e.context).toMatchObject({ type: 'window.onerror' });
    stop();
    window.onerror = null;
  });

  it('captures unhandled promise rejections', async () => {
    const audit = createAudit();
    const stop = setupGlobalLogging(audit, { console: false });
    window.onunhandledrejection!({ reason: new Error('lost') } as PromiseRejectionEvent);
    await waitFor(async () => (await audit.getLogs()).length === 1);
    expect((await audit.getLogs())[0]).toMatchObject({
      action: 'Unhandled promise rejection',
      payload: { reason: 'lost' },
    });
    stop();
  });

  describe('dedupeMs (render-loop guard)', () => {
    const actions = async (audit: ReturnType<typeof createAudit>) =>
      (await audit.getLogs()).map((e) => e.action);

    it('logs a message that keeps repeating once; each repeat extends the window', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => {});
      const audit = createAudit();
      const stop = setupGlobalLogging(audit, { errors: false, dedupeMs: 100 });

      // 120 ms after the first one, but only 60 ms after the previous: still a repeat.
      console.error('same warning', 'key-1');
      await sleep(60);
      console.error('same warning', 'key-2');
      await sleep(60);
      console.error('same warning', 'key-3');
      console.error('other warning');
      await waitFor(async () => (await audit.getLogs()).length === 2);
      await sleep(30);

      expect(await actions(audit)).toEqual(['same warning', 'other warning']);
      stop();
    });

    it('logs the message again after it stayed quiet for dedupeMs', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => {});
      const audit = createAudit();
      const stop = setupGlobalLogging(audit, { errors: false, dedupeMs: 50 });

      console.error('flaky');
      await sleep(80);
      console.error('flaky');
      await waitFor(async () => (await audit.getLogs()).length === 2);

      expect(await actions(audit)).toEqual(['flaky', 'flaky']);
      stop();
    });

    it('logs every repeat with dedupeMs: 0', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => {});
      const audit = createAudit();
      const stop = setupGlobalLogging(audit, { errors: false, dedupeMs: 0 });

      console.error('again');
      console.error('again');
      console.error('again');
      await waitFor(async () => (await audit.getLogs()).length === 3);

      expect(await actions(audit)).toEqual(['again', 'again', 'again']);
      stop();
    });
  });

  it('leaves console alone with { console: false }', () => {
    const originalError = console.error;
    const stop = setupGlobalLogging(createAudit(), { console: false });
    expect(console.error).toBe(originalError);
    stop();
  });
});
