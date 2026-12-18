import { spawn, spawnSync } from 'child_process';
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

describe('asd --tag', () => {
  let dir: string;
  let profile: string;

  beforeAll(() => {
    if (!fs.existsSync(cli)) throw new Error('dist/asd.js is missing: run pnpm build before this test');
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asd-cli-tag-'));
    profile = path.join(dir, 'alps.json');
    fs.writeFileSync(
      profile,
      JSON.stringify({
        alps: {
          title: 'Tagged',
          descriptor: [
            { id: 'Home', descriptor: [{ href: '#goCart' }, { href: '#goOther' }] },
            { id: 'Cart', title: 'Shopping Cart' },
            { id: 'Done', descriptor: [{ href: '#goDone' }] },
            { id: 'Other' },
            { id: 'note', type: 'semantic', tag: 'only-semantic' },
            { id: 'goCart', type: 'safe', rt: '#Cart', tag: 'flow-a' },
            { id: 'goDone', type: 'safe', rt: '#Done', tag: 'flow-b' },
            { id: 'goOther', type: 'safe', rt: '#Other' },
          ],
        },
      })
    );
  });
  afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

  const run = (...args: string[]) => {
    const result = spawnSync(process.execPath, [cli, ...args, profile], { encoding: 'utf-8', timeout: 30_000 });
    return { status: result.status, stdout: result.stdout, stderr: result.stderr };
  };
  const generate = (...args: string[]): string => {
    const result = run('--echo', ...args);
    expect(result.status).toBe(0);
    return result.stdout;
  };

  it('keeps tagged transitions with their endpoints in dot', () => {
    const dot = generate('-f', 'dot', '--tag', 'flow-a');

    expect(dot).toContain('Home');
    expect(dot).toContain('Cart');
    expect(dot).not.toContain('Done');
    expect(dot).not.toContain('Other');
  });

  it('keeps tagged transitions with their endpoints in mermaid', () => {
    const mermaid = generate('-f', 'mermaid', '--tag', 'flow-a');

    expect(mermaid).toContain('Home');
    expect(mermaid).toContain('Cart');
    expect(mermaid).not.toContain('Done');
    expect(mermaid).not.toContain('Other');
  });

  it('slices svg', () => {
    const svg = generate('-f', 'svg', '--tag', 'flow-a');

    expect(svg).toContain('<svg');
    expect(svg).toContain('Cart');
    expect(svg).not.toContain('Other');
  });

  it('treats commas, spaces and a repeated --tag alike and matches any tag', () => {
    const comma = generate('-f', 'dot', '--tag', 'flow-a,flow-b');

    expect(generate('-f', 'dot', '--tag', 'flow-a flow-b')).toBe(comma);
    expect(generate('-f', 'dot', '--tag', 'flow-a', '--tag', 'flow-b')).toBe(comma);
    expect(comma).toContain('Cart');
    expect(comma).toContain('Done');
    expect(comma).not.toContain('Other');
  });

  it('applies --label to the slice', () => {
    expect(generate('-f', 'dot', '--tag', 'flow-a', '--label', 'title')).toContain('label="Shopping Cart"');
  });

  it('writes the file with -o', () => {
    const out = path.join(dir, 'out.mmd');
    const result = run('-f', 'mermaid', '--tag', 'flow-a', '-o', out);

    expect(result.status).toBe(0);
    expect(fs.readFileSync(out, 'utf-8')).toContain('Cart');
  });

  it('rejects html output', () => {
    for (const args of [['--tag', 'flow-a'], ['-f', 'html', '--tag', 'flow-a']]) {
      const result = run('--echo', ...args);

      expect(result.status).toBe(1);
      expect(result.stderr).toContain('--tag works with -f svg, dot or mermaid');
    }
  });

  it('rejects watch mode before it starts', () => {
    const result = run('--watch', '-f', 'svg', '--tag', 'flow-a');

    expect(result.status).toBe(1);
    expect(result.stderr).toContain('not with --watch');
  });

  it('treats an empty or separator-only tag as no filter', () => {
    const unfiltered = generate('-f', 'dot');

    expect(generate('-f', 'dot', '--tag', '')).toBe(unfiltered);
    expect(generate('-f', 'dot', '--tag', ',')).toBe(unfiltered);
  });

  it('fails without writing a file when no descriptor matches', () => {
    const out = path.join(dir, 'none.svg');
    const result = run('-f', 'svg', '--tag', 'missing', '-o', out);

    expect(result.status).toBe(1);
    expect(result.stderr).toContain('No descriptors match tag(s): missing');
    expect(fs.existsSync(out)).toBe(false);
  });

  it('fails without writing a file when the tagged part has no nodes', () => {
    for (const format of ['dot', 'mermaid', 'svg']) {
      const out = path.join(dir, `empty.${format}`);
      const result = run('-f', format, '--tag', 'only-semantic', '-o', out);

      expect(result.status).toBe(1);
      expect(result.stderr).toContain('No diagram nodes match the selected tags.');
      expect(fs.existsSync(out)).toBe(false);
    }
  });
});

describe('asd --edit', () => {
  let dir: string;
  let profile: string;

  beforeAll(() => {
    if (!fs.existsSync(cli)) throw new Error('dist/asd.js is missing: run pnpm build before this test');
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asd-cli-edit-'));
    profile = path.join(dir, 'alps.json');
    fs.writeFileSync(profile, JSON.stringify({ alps: { title: 'Edit', descriptor: [{ id: 'Home' }] } }));
  });
  afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

  const run = (...args: string[]) =>
    spawnSync(process.execPath, [cli, '--edit', ...args, profile], { encoding: 'utf-8', timeout: 30_000 });

  it.each([['--watch'], ['--echo'], ['--validate'], ['--tag', 'flow'], ['-f', 'svg']])(
    'rejects %s before it starts',
    (...flags) => {
      const result = run(...flags);

      expect(result.status).toBe(1);
      expect(result.stderr).toBe('--edit does not work with --watch, --echo, --validate, --tag or -f other than html\n');
    }
  );

  it.each([['localhost'], ['::1:8080'], ['::1']])('rejects --listen %s', (listen) => {
    const result = run('--listen', listen);

    expect(result.status).toBe(1);
    expect(result.stderr).toBe('--listen takes host:port, e.g. 127.0.0.1:8080 or [::1]:8080\n');
  });

  it('rejects --port, which belongs to --watch', () => {
    const result = run('--port', '8080');

    expect(result.status).toBe(1);
    expect(result.stderr).toBe('--port is the CDP port of --watch; give --edit its address with --listen host:port\n');
  });

  it('refuses -o that is the profile itself or a link to it', () => {
    const link = path.join(dir, 'link.json');
    const hardLink = path.join(dir, 'hard-link.json');
    fs.symlinkSync(profile, link);
    fs.linkSync(profile, hardLink);

    for (const output of [profile, path.relative(process.cwd(), profile), link, hardLink]) {
      const result = run('-o', output);

      expect(result.status).toBe(1);
      expect(result.stderr).toBe('-o must not be the profile being edited\n');
    }
  });

  /** Starts `asd --edit` and resolves once it has printed its URL and backup directory. */
  const startEditing = async (...args: string[]) => {
    const child = spawn(process.execPath, [cli, '--edit', ...args, profile]);
    let printed = '';
    for await (const chunk of child.stdout) {
      printed += chunk;
      if (printed.includes('Press Ctrl+C to stop.')) break;
    }
    const backups = /^Backups: (.+)$/m.exec(printed)![1];
    const stop = () => {
      child.kill();
      fs.rmSync(backups, { recursive: true, force: true });
    };
    return { printed, backups, stop };
  };

  it('serves the editor copied into dist', async () => {
    const { printed, backups, stop } = await startEditing('-f', 'html');
    try {
      const url = /^Editing .+ at (http:\/\/127\.0\.0\.1:\d+\/\?token=[0-9a-f]{32})$/m.exec(printed)![1];

      const page = await fetch(url);
      const script = await fetch(new URL('/js/scripts.js', url));

      expect(page.status).toBe(200);
      expect(await page.text()).toContain('window.ALPS_INITIAL_CONTENT');
      expect(await script.text()).toContain("this.saveButton.id = 'saveButton'");
      expect(path.dirname(backups)).toBe(os.tmpdir());
    } finally {
      stop();
    }
  });

  it('names the machine when listening on all its addresses', async () => {
    const { printed, stop } = await startEditing('--listen', '0.0.0.0:0');
    try {
      expect(printed).toContain(`Editing ${profile} at http://${os.hostname()}:`);
      expect(printed).toContain("Listening on all of this machine's addresses (0.0.0.0)");
    } finally {
      stop();
    }
  });

  it('accepts -o that is another existing file', async () => {
    const page = path.join(dir, 'page.html');
    fs.writeFileSync(page, '');
    const { printed, stop } = await startEditing('-o', page);
    try {
      expect(printed).toContain(`Editing ${profile} at http://127.0.0.1:`);
    } finally {
      stop();
    }
  });

  it('listens on an IPv6 host given in brackets', async () => {
    const { printed, stop } = await startEditing('--listen', '[::1]:0');
    try {
      expect(printed).toMatch(/^Editing .+ at http:\/\/\[::1\]:\d+\/\?token=[0-9a-f]{32}$/m);
    } finally {
      stop();
    }
  });
});
