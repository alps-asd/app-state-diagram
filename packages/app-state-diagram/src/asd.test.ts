import { spawnSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

// Runs the built CLI (pnpm build first); asd.ts parses its arguments on import.
const cli = path.resolve(__dirname, '../dist/asd.js');

describe('asd HTML output and 3D browse mode', () => {
  let dir: string;
  let profile: string;

  beforeAll(() => {
    if (!fs.existsSync(cli)) throw new Error('dist/asd.js is missing: run pnpm build before this test');
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asd-cli-'));
    profile = path.join(dir, 'alps.json');
    fs.writeFileSync(
      profile,
      JSON.stringify({
        alps: {
          title: 'Shop',
          descriptor: [{ id: 'Home' }, { id: 'goHome', type: 'safe', rt: '#Home' }],
        },
      })
    );
  });
  afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

  const generate = (...flags: string[]): string => {
    const result = spawnSync(process.execPath, [cli, '--echo', ...flags, profile], { encoding: 'utf-8' });
    expect(result.status).toBe(0);
    return result.stdout;
  };

  it('embeds 3D without options', () => {
    const html = generate();

    expect(html).toContain('id="asd3d-overlay"');
    expect(html).toContain('window.ASD3D_THEME');
  });

  it('leaves 3D out with --no-3d', () => {
    const html = generate('--no-3d');

    expect(html).not.toContain('asd3d-overlay');
    expect(html).not.toContain('ASD3D_THEME');
  });

  it('accepts --3d and produces the default output', () => {
    expect(generate('--3d')).toBe(generate());
  });

  it('lets --no-3d win over --3d whichever comes last', () => {
    const without3d = generate('--no-3d');

    expect(generate('--no-3d', '--3d')).toBe(without3d);
    expect(generate('--3d', '--no-3d')).toBe(without3d);
  });
});
