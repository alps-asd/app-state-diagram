import * as crypto from 'crypto';
import { once } from 'events';
import * as fs from 'fs';
import * as http from 'http';
import { AddressInfo } from 'net';
import * as os from 'os';
import * as path from 'path';
import { setTimeout } from 'timers/promises';
import { EditServer, EditServerOptions, startEditServer } from './edit-server';

const editorDir = path.resolve(__dirname, '../../../../docs');
const sha1 = (text: string): string => crypto.createHash('sha1').update(text).digest('hex');
const json = async (res: Response): Promise<Record<string, string>> => (await res.json()) as Record<string, string>;
const profileWithTitle = (title: string): string =>
  JSON.stringify({ alps: { title, descriptor: [{ id: 'Home' }, { id: 'goHome', type: 'safe', rt: '#Home' }] } }, null, 2);

describe('edit server', () => {
  let dir: string;
  let profile: string;
  let backupDir: string;
  let server: EditServer;
  let origin: string;
  let log: jest.SpyInstance;

  const start = async (options: Partial<EditServerOptions> = {}): Promise<void> => {
    server = await startEditServer({
      profile,
      editorDir,
      host: '127.0.0.1',
      port: 0,
      html: { enable3d: false },
      backupDir,
      ...options,
    });
    origin = new URL(server.url).origin;
  };

  const cookieOf = async (): Promise<string> => {
    const res = await fetch(server.url);
    return res.headers.get('set-cookie')!.split(';')[0];
  };

  const put = async (body: string, headers: Record<string, string> = {}): Promise<Response> =>
    fetch(`${origin}/profile`, {
      method: 'PUT',
      headers: {
        Origin: origin,
        Cookie: headers.Cookie ?? (await cookieOf()),
        'X-Alps-Base': headers['X-Alps-Base'] ?? sha1(fs.readFileSync(profile, 'utf-8')),
        ...headers,
      },
      body,
    });

  const backups = (): string[] => fs.readdirSync(backupDir);
  const savedLines = (): unknown[] => log.mock.calls.filter(([line]) => String(line).startsWith('Saved '));

  beforeEach(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asd-edit-test-'));
    profile = path.join(dir, 'alps.json');
    backupDir = path.join(dir, 'backup');
    fs.mkdirSync(backupDir);
    fs.writeFileSync(profile, profileWithTitle('Shop'));
    log = jest.spyOn(console, 'log').mockImplementation(() => undefined);
    await start();
  });

  afterEach(async () => {
    await server.close();
    log.mockRestore();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  describe('editor page', () => {
    it('refuses a request without the token', async () => {
      expect((await fetch(`${origin}/`)).status).toBe(403);
      expect((await fetch(`${origin}/?token=wrong`)).status).toBe(403);
      expect((await fetch(`${origin}/`, { headers: { Cookie: 'asd_edit=wrong' } })).status).toBe(403);
    });

    it('serves the editor with the profile and its version, and sets the cookie', async () => {
      // "</script>" must not end the injected script; "$'" must not be read as a replacement pattern.
      const content = profileWithTitle("Shop </script> $' $&");
      fs.writeFileSync(profile, content);

      const res = await fetch(server.url);
      const html = await res.text();

      expect(res.status).toBe(200);
      expect(res.headers.get('cache-control')).toBe('no-store');
      const { port, searchParams } = new URL(server.url);
      expect(res.headers.get('set-cookie')).toBe(
        `asd_edit_${port}=${searchParams.get('token')}; HttpOnly; SameSite=Strict; Path=/`
      );
      expect(html).toContain(
        `window.ALPS_INITIAL_CONTENT = ${JSON.stringify(content).replace(/</g, '\\u003c')};`
      );
      expect(html).toContain(`window.ALPS_EDIT = { version: "${sha1(content)}" };</script>\n</head>`);
      expect(html).toContain('<title>ALPS Online Editor</title>');
    });

    it('lets the cookie in without the token', async () => {
      const res = await fetch(`${origin}/index.html`, { headers: { Cookie: `other=1; ${await cookieOf()}` } });

      expect(res.status).toBe(200);
      expect(await res.text()).toContain('window.ALPS_INITIAL_CONTENT');
    });

    it('keeps two servers on one host apart, as a browser sends both cookies to both', async () => {
      const first = server;
      const firstCookie = await cookieOf();
      await start();
      const jar = `${firstCookie}; ${await cookieOf()}`;
      try {
        const saveFirst = await fetch(`${new URL(first.url).origin}/profile`, {
          method: 'PUT',
          headers: { Origin: new URL(first.url).origin, Cookie: jar, 'X-Alps-Base': sha1(profileWithTitle('Shop')) },
          body: profileWithTitle('First'),
        });

        expect(saveFirst.status).toBe(200);
        expect((await put(profileWithTitle('Second'), { Cookie: jar })).status).toBe(200);
      } finally {
        await first.close();
      }
    });
  });

  describe('editor assets', () => {
    it('serves the files the page loads with their content types', async () => {
      const script = await fetch(`${origin}/js/scripts.js?v=1`);
      const schema = await fetch(`${origin}/schemas/alps.json`);
      const style = await fetch(`${origin}/js/styles.css`, { method: 'HEAD' });

      expect(script.status).toBe(200);
      expect(script.headers.get('content-type')).toBe('text/javascript; charset=utf-8');
      expect(await script.text()).toBe(fs.readFileSync(path.join(editorDir, 'js/scripts.js'), 'utf-8'));
      expect(schema.headers.get('content-type')).toBe('application/json; charset=utf-8');
      expect(style.status).toBe(200);
      expect(style.headers.get('content-type')).toBe('text/css; charset=utf-8');
      expect(await style.text()).toBe('');
    });

    it('serves nothing outside the editor directory, missing or of another type', async () => {
      const error = jest.spyOn(console, 'error');
      for (const asset of ['/js/..%2f..%2fpackage.json', '/js/missing.js', '/CNAME', '/js', '/%zz', '/js/a%00.js', '/js/scripts.js/x', '//']) {
        const res = await fetch(`${origin}${asset}`);

        expect([asset, res.status, await res.text()]).toEqual([asset, 404, 'Not found\n']);
      }
      expect(error).not.toHaveBeenCalled();
      error.mockRestore();
    });

    it('allows only reading', async () => {
      const deleted = await fetch(`${origin}/`, { method: 'DELETE' });
      const read = await fetch(`${origin}/profile`);

      expect(deleted.status).toBe(405);
      expect(deleted.headers.get('allow')).toBe('GET, HEAD');
      expect(read.status).toBe(405);
      expect(read.headers.get('allow')).toBe('PUT');
    });
  });

  describe('PUT /profile', () => {
    const original = profileWithTitle('Shop');

    it('refuses a save without the cookie or from another origin', async () => {
      const changed = profileWithTitle('Changed');

      expect((await put(changed, { Cookie: '' })).status).toBe(403);
      expect((await put(changed, { Cookie: (await cookieOf()).replace(/=/, '_0=') })).status).toBe(403);
      for (const other of ['http://evil.example', 'null', '']) {
        expect([other, (await put(changed, { Origin: other })).status]).toEqual([other, 403]);
      }
      expect(fs.readFileSync(profile, 'utf-8')).toBe(original);
    });

    it('accepts the page served over https by a proxy in front', async () => {
      const res = await put(profileWithTitle('Proxied'), { Origin: `https://${new URL(origin).host}` });

      expect(res.status).toBe(200);
    });

    it('refuses a save based on an older version of the file', async () => {
      const res = await put(profileWithTitle('Changed'), { 'X-Alps-Base': sha1('older') });

      expect(res.status).toBe(409);
      expect((await json(res)).error).toContain('Reload the editor');
      expect(fs.readFileSync(profile, 'utf-8')).toBe(original);
    });

    it('refuses a body over 5 MB', async () => {
      const res = await put('x'.repeat(5 * 1024 * 1024 + 1));

      expect(res.status).toBe(413);
      expect(fs.readFileSync(profile, 'utf-8')).toBe(original);
    });

    it.each([
      ['not JSON', '{"alps": ', /JSON/],
      ['a broken rt reference', JSON.stringify({ alps: { descriptor: [{ id: 'go', type: 'safe', rt: '#Nowhere' }] } }), /^\[E004\] .+ at alps\.descriptor/m],
      ['no alps property', '{"profile": {}}', /^\[E008\] Missing alps property$/m],
    ])('refuses %s', async (_name, body, error) => {
      const res = await put(body);

      expect(res.status).toBe(422);
      expect((await json(res)).error).toMatch(error);
      expect(fs.readFileSync(profile, 'utf-8')).toBe(original);
      expect(backups()).toEqual([]);
    });

    it('does not write the same content again', async () => {
      const res = await put(original);

      expect(res.status).toBe(200);
      expect(await json(res)).toEqual({ version: sha1(original) });
      expect(backups()).toEqual([]);
      expect(savedLines()).toEqual([]);
    });

    it('answers a retried save whose answer was lost as saved', async () => {
      const changed = profileWithTitle('Changed');
      const headers = { 'X-Alps-Base': sha1(original) };
      await put(changed, headers);

      const retried = await put(changed, headers);

      expect(retried.status).toBe(200);
      expect(await json(retried)).toEqual({ version: sha1(changed) });
      expect(backups()).toHaveLength(1);
    });

    it('saves through a symlink into the file it points to', async () => {
      const target = path.join(dir, 'target.json');
      fs.renameSync(profile, target);
      fs.symlinkSync(target, profile);
      const changed = profileWithTitle('Changed');

      expect((await put(changed)).status).toBe(200);
      expect(fs.lstatSync(profile).isSymbolicLink()).toBe(true);
      expect(fs.readFileSync(target, 'utf-8')).toBe(changed);
      expect(backups().map((name) => fs.readFileSync(path.join(backupDir, name), 'utf-8'))).toEqual([original]);
    });

    it('keeps the permissions of the profile, also those the umask would drop', async () => {
      fs.chmodSync(profile, 0o666);
      const umask = process.umask(0o022);
      try {
        expect((await put(profileWithTitle('Changed'))).status).toBe(200);
      } finally {
        process.umask(umask);
      }

      expect(fs.statSync(profile).mode & 0o777).toBe(0o666);
    });

    it('writes the profile, keeps the previous one and reports the save', async () => {
      const changed = profileWithTitle('Changed');

      const res = await put(changed);

      expect(res.status).toBe(200);
      expect(await json(res)).toEqual({ version: sha1(changed) });
      expect(fs.readFileSync(profile, 'utf-8')).toBe(changed);
      expect(fs.readdirSync(dir).sort()).toEqual(['alps.json', 'backup']);
      expect(backups().map((name) => fs.readFileSync(path.join(backupDir, name), 'utf-8'))).toEqual([original]);
      expect(savedLines()).toEqual([[`Saved ${profile}`]]);
    });

    it('keeps a backup for each of two saves in the same second', async () => {
      const first = profileWithTitle('First');
      const second = profileWithTitle('Second');

      const { version } = await json(await put(first));
      expect((await put(second, { 'X-Alps-Base': version })).status).toBe(200);

      const kept = backups().map((name) => fs.readFileSync(path.join(backupDir, name), 'utf-8'));
      expect(kept.sort()).toEqual([first, original].sort());
    });

    it('lets only one of two saves from the same version through', async () => {
      const headers = { Cookie: await cookieOf(), 'X-Alps-Base': sha1(fs.readFileSync(profile, 'utf-8')) };

      const responses = await Promise.all([put(profileWithTitle('A'), headers), put(profileWithTitle('B'), headers)]);
      const statuses = responses.map((res) => res.status);

      expect(statuses.sort()).toEqual([200, 409]);
    });

    it('checks the base against the file as it is once the body has arrived', async () => {
      const req = http.request(`${origin}/profile`, {
        method: 'PUT',
        headers: { Origin: origin, Cookie: await cookieOf(), 'X-Alps-Base': sha1(original) },
      });
      const response = once(req, 'response');
      const changed = profileWithTitle('Changed');
      const elsewhere = profileWithTitle('Elsewhere');

      req.write(changed.slice(0, 10));
      // The server exposes no event for "headers in, body pending"; give it a moment to start reading.
      await setTimeout(50);
      fs.writeFileSync(profile, elsewhere);
      req.end(changed.slice(10));
      const [res] = (await response) as [http.IncomingMessage];
      res.resume();

      expect(res.statusCode).toBe(409);
      expect(fs.readFileSync(profile, 'utf-8')).toBe(elsewhere);
    });

    it('saves while another save is still sending its body', async () => {
      const stalled = http.request(`${origin}/profile`, {
        method: 'PUT',
        headers: { Origin: origin, Cookie: await cookieOf(), 'X-Alps-Base': sha1(original) },
      });
      const stalledResponse = once(stalled, 'response');
      const late = profileWithTitle('Late');
      stalled.write(late.slice(0, 10));
      // The server exposes no event for "headers in, body pending"; give it a moment to start reading.
      await setTimeout(50);

      expect((await put(profileWithTitle('Quick'))).status).toBe(200);

      stalled.end(late.slice(10));
      const [res] = (await stalledResponse) as [http.IncomingMessage];
      res.resume();
      expect(res.statusCode).toBe(409);
    });

    it('saves an XML profile', async () => {
      const xml = '<alps><title>Xml</title><descriptor id="Home"/><descriptor id="goHome" type="safe" rt="#Home"/></alps>';

      expect((await put(xml)).status).toBe(200);
      expect(fs.readFileSync(profile, 'utf-8')).toBe(xml);
    });

    it('regenerates the HTML page after a save', async () => {
      await server.close();
      const output = path.join(dir, 'alps.html');
      await start({ output });

      expect((await put(profileWithTitle('Regenerated'))).status).toBe(200);
      expect(fs.readFileSync(output, 'utf-8')).toContain('Regenerated');
    });

    it('still reports the save when the HTML page cannot be written', async () => {
      await server.close();
      await start({ output: path.join(dir, 'missing', 'alps.html') });
      const error = jest.spyOn(console, 'error').mockImplementation(() => undefined);
      const changed = profileWithTitle('Changed');

      const res = await put(changed);

      expect(res.status).toBe(200);
      expect(fs.readFileSync(profile, 'utf-8')).toBe(changed);
      expect(error).toHaveBeenCalledWith(expect.stringMatching(/^Could not regenerate .+missing.+alps\.html: ENOENT/));
      expect(savedLines()).toEqual([[`Saved ${profile}`]]);
      error.mockRestore();
    });
  });

  it('answers 500 without details while the profile is gone, and saves again once it is back', async () => {
    const cookie = await cookieOf();
    const error = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    fs.rmSync(profile);

    const page = await fetch(server.url);
    const saved = await fetch(`${origin}/profile`, {
      method: 'PUT',
      headers: { Origin: origin, Cookie: cookie },
      body: profileWithTitle('Gone'),
    });

    expect(page.status).toBe(500);
    expect(saved.status).toBe(500);
    expect(await page.text()).not.toContain(dir);
    expect(error).toHaveBeenCalledWith(expect.stringMatching(/^asd --edit: ENOENT.+alps\.json/));
    error.mockRestore();

    fs.writeFileSync(profile, profileWithTitle('Shop'));
    expect((await put(profileWithTitle('Back'))).status).toBe(200);
  });

  it('leaves the profile and no temporary file behind when the write fails', async () => {
    const error = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    // On the module object itself: the `import * as fs` namespace above has read-only getters.
    const rename = jest.spyOn(require('fs') as typeof fs, 'renameSync').mockImplementationOnce(() => {
      throw new Error('EXDEV: cross-device link not permitted');
    });
    try {
      const res = await put(profileWithTitle('Changed'));

      expect(res.status).toBe(500);
      expect(fs.readFileSync(profile, 'utf-8')).toBe(profileWithTitle('Shop'));
      expect(fs.readdirSync(dir).sort()).toEqual(['alps.json', 'backup']);
      expect(error).toHaveBeenCalledWith('asd --edit: EXDEV: cross-device link not permitted');
    } finally {
      rename.mockRestore();
      error.mockRestore();
    }
  });

  describe('without a backup directory given', () => {
    let tmpdir: jest.SpyInstance;

    // A temp directory of the test's own, so it sees every directory the server makes.
    // On the module object itself: the `import * as os` namespace above has read-only getters.
    beforeEach(() => {
      fs.mkdirSync(path.join(dir, 'tmp'));
      tmpdir = jest.spyOn(require('os') as typeof os, 'tmpdir').mockReturnValue(path.join(dir, 'tmp'));
    });
    afterEach(() => tmpdir.mockRestore());

    it('keeps backups in a new private directory', async () => {
      await server.close();
      await start({ backupDir: undefined });

      expect((await put(profileWithTitle('Changed'))).status).toBe(200);

      expect(path.dirname(server.backupDir)).toBe(os.tmpdir());
      expect(fs.statSync(server.backupDir).mode & 0o777).toBe(0o700);
      const kept = fs.readdirSync(server.backupDir).map((name) => fs.readFileSync(path.join(server.backupDir, name), 'utf-8'));
      expect(kept).toEqual([profileWithTitle('Shop')]);
    });

    it('fails to start on a port in use and leaves no directory', async () => {
      const { port } = new URL(server.url);

      await expect(
        startEditServer({ profile, editorDir, host: '127.0.0.1', port: Number(port), html: { enable3d: false } })
      ).rejects.toThrow('EADDRINUSE');
      expect(fs.readdirSync(os.tmpdir())).toEqual([]);
    });

    it('frees its port when the backup directory cannot be made', async () => {
      const probe = http.createServer().listen(0, '127.0.0.1');
      await once(probe, 'listening');
      const { port } = probe.address() as AddressInfo;
      probe.close();
      await once(probe, 'close');
      tmpdir.mockReturnValue(path.join(dir, 'missing'));

      await expect(
        startEditServer({ profile, editorDir, host: '127.0.0.1', port, html: { enable3d: false } })
      ).rejects.toThrow('ENOENT');

      const again = http.createServer().listen(port, '127.0.0.1');
      await once(again, 'listening');
      again.close();
      await once(again, 'close');
    });
  });

  it('names the machine in the URL when listening on all its addresses', async () => {
    await server.close();
    await start({ host: '0.0.0.0' });

    expect(server.url).toMatch(new RegExp(`^http://${os.hostname().replace(/\./g, '\\.')}:\\d+/\\?token=[0-9a-f]{32}$`));
    expect((await fetch(`http://127.0.0.1:${new URL(server.url).port}/`)).status).toBe(403);
  });

  it('puts an IPv6 host in brackets in the URL', async () => {
    await server.close();
    await start({ host: '::1' });

    expect(server.url).toMatch(/^http:\/\/\[::1\]:\d+\/\?token=[0-9a-f]{32}$/);
    expect((await fetch(server.url)).status).toBe(200);
    expect((await put(profileWithTitle('Changed'))).status).toBe(200);
  });
});
