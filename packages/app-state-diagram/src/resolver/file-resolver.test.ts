import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { FileResolver } from './file-resolver';
import { AlpsDescriptor } from '../parser/alps-parser';

const SHARED = { id: 'shared', type: 'safe', rt: '#Cart', tag: 'cart' };
const EXT = { alps: { descriptor: [SHARED, { id: 'Group', descriptor: [{ id: 'nested', type: 'semantic' }] }] } };

let dir: string;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'file-resolver-'));
  fs.writeFileSync(path.join(dir, 'ext.json'), JSON.stringify(EXT));
  fs.writeFileSync(path.join(dir, 'empty.json'), JSON.stringify({ alps: {} }));
});

afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
  jest.restoreAllMocks();
});

const resolve = async (descriptor: AlpsDescriptor[]) =>
  (await new FileResolver(dir).resolve({ alps: { descriptor } })).alps.descriptor;

describe('FileResolver', () => {
  it('keeps the local id and takes the other properties from the external descriptor', async () => {
    expect(await resolve([{ id: 'goCart', href: 'ext.json#shared' }])).toEqual([
      { ...SHARED, id: 'goCart', href: 'ext.json#shared' },
    ]);
  });

  it('takes the external id when the local descriptor has none', async () => {
    expect(await resolve([{ href: 'ext.json#shared' }, { id: '', href: 'ext.json#shared' }])).toEqual([
      { ...SHARED, href: 'ext.json#shared' },
      { ...SHARED, href: 'ext.json#shared' },
    ]);
  });

  it('resolves nested descriptors, nested targets and absolute paths', async () => {
    const absolute = `${path.join(dir, 'ext.json')}#nested`;
    expect(await resolve([{ id: 'Home', descriptor: [{ href: 'ext.json#nested' }, { href: absolute }] }])).toEqual([
      {
        id: 'Home',
        descriptor: [
          { id: 'nested', type: 'semantic', href: 'ext.json#nested' },
          { id: 'nested', type: 'semantic', href: absolute },
        ],
      },
    ]);
  });

  it('leaves descriptors unchanged when the reference does not resolve', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    const descriptors: AlpsDescriptor[] = [
      { id: 'a', href: 'missing.json#shared' },
      { id: 'b', href: 'ext.json#missing' },
      { id: 'c', href: 'ext.json' },
      { id: 'd', href: 'empty.json#shared' },
      { id: 'e', href: '#Cart' },
      { id: 'f' },
    ];
    expect(await resolve(descriptors)).toEqual(descriptors);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0][0]).toBe('Failed to resolve external reference: missing.json#shared');
  });

  it('fetches http(s) references', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    jest.spyOn(globalThis, 'fetch').mockImplementation(async (url) =>
      String(url).endsWith('/ext.json')
        ? new Response(JSON.stringify(EXT))
        : new Response('', { status: 404, statusText: 'Not Found' })
    );
    const found = 'https://example.com/ext.json#shared';
    const missing = 'https://example.com/missing.json#shared';
    expect(await resolve([{ id: 'goCart', href: found }, { id: 'x', href: missing }])).toEqual([
      { ...SHARED, id: 'goCart', href: found },
      { id: 'x', href: missing },
    ]);
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it('stops loading http(s) references when its signal aborts, and rejects', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    // A server that never answers: only the signal ends the request
    jest.spyOn(globalThis, 'fetch').mockImplementation(
      (_url, init) =>
        new Promise((_resolve, reject) => init!.signal!.addEventListener('abort', () => reject(init!.signal!.reason)))
    );
    const controller = new AbortController();
    const resolving = new FileResolver(dir, controller.signal).resolve({
      alps: { descriptor: [{ id: 'goCart', href: 'https://example.com/ext.json#shared' }] },
    });

    controller.abort();

    await expect(resolving).rejects.toThrow('aborted');
    expect(warn).not.toHaveBeenCalled();
  });

  it('gives a document without descriptors an empty list', async () => {
    expect(await new FileResolver(dir).resolve({ alps: { title: 'Empty' } })).toEqual({
      alps: { title: 'Empty', descriptor: [] },
    });
  });
});
