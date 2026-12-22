import { validate } from 'class-validator';
import { SpecoPreviewDto } from './speco-preview.js';

const valid = {
  siteId: 'cb9c5211-febe-4923-baad-411c23dc874d', serial: 'LAB-01',
  port: 80, username: 'reader', password: 'fixture',
};
describe('Speco preview validation', () => {
  it('rejects arbitrary target fields and malformed input', async () => {
    const dto = Object.assign(new SpecoPreviewDto(), valid, { host: 'example.invalid' });
    expect(await validate(dto, { whitelist: true })).toHaveLength(0);
    expect(dto).not.toHaveProperty('host');
    for (const change of [{ port: 0 }, { port: 65536 }, { serial: '' },
      { password: '' }, { username: 'a\nb' }, { siteId: 'bad' }]) {
      expect((await validate(Object.assign(new SpecoPreviewDto(), valid, change))).length).toBeGreaterThan(0);
    }
  });
});
