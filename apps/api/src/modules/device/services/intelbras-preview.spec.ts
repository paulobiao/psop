import { validate } from 'class-validator';
import { IntelbrasPreviewDto } from './intelbras-preview.js';

const valid = {
  siteId: 'cb9c5211-febe-4923-baad-411c23dc874d', host: '192.168.0.20',
  port: 80, username: 'reader', password: 'fixture',
};
describe('Intelbras preview validation', () => {
  it('accepts connection basics only, with no identity fields', async () => {
    const dto = Object.assign(new IntelbrasPreviewDto(), valid,
      { serial: 'typed', model: 'typed', firmware: 'typed', channels: 8 });
    expect(await validate(dto, { whitelist: true })).toHaveLength(0);
    for (const field of ['serial', 'model', 'firmware', 'channels'])
      expect(dto).not.toHaveProperty(field);
  });
  it('rejects malformed connection input', async () => {
    for (const change of [{ host: 'example.invalid' }, { host: '' },
      { port: 0 }, { port: 65536 }, { password: '' },
      { username: 'a\nb' }, { siteId: 'bad' }]) {
      expect((await validate(Object.assign(new IntelbrasPreviewDto(), valid, change))).length).toBeGreaterThan(0);
    }
  });
});
