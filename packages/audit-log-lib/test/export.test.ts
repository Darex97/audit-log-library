import { describe, expect, it, vi } from 'vitest';
import { createAudit } from './helpers';

// Records downloads instead of performing them.
const captureDownloads = () => {
  const files: string[] = [];
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
    files.push(this.download);
  });
  vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:test');
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
  return files;
};

describe('downloadLogs (legacy export)', () => {
  it('downloads nothing when there are no entries', async () => {
    const files = captureDownloads();
    await createAudit().downloadLogs('json');
    expect(files).toEqual([]);
  });

  it.each([
    ['json', /^audit-logs-.+\.json$/],
    ['excel', /^audit-logs-.+\.xlsx$/],
    ['both', /^audit-logs-.+\.zip$/],
  ] as const)('%s produces one download with the right file type', async (format, name) => {
    const files = captureDownloads();
    const audit = createAudit();
    await audit.log('a', { x: 1 });
    await audit.downloadLogs(format);
    expect(files).toHaveLength(1);
    expect(files[0]).toMatch(name);
  });
});
