import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { FileResolver } from './file-resolver';
import { AlpsDescriptor } from '../parser/alps-parser';

let dir: string;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'file-resolver-'));
  fs.writeFileSync(
    path.join(dir, 'ext.json'),
    JSON.stringify({ alps: { descriptor: [{ id: 'shared', type: 'safe', rt: '#Cart', tag: 'cart' }] } })
  );
});

afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

const resolve = async (descriptor: AlpsDescriptor[]) =>
  (await new FileResolver(dir).resolve({ alps: { descriptor } })).alps.descriptor;

describe('FileResolver external href', () => {
  it('keeps the local id and takes the other properties from the external descriptor', async () => {
    expect(await resolve([{ id: 'goCart', href: 'ext.json#shared' }])).toEqual([
      { id: 'goCart', href: 'ext.json#shared', type: 'safe', rt: '#Cart', tag: 'cart' },
    ]);
  });

  it('takes the external id when the local descriptor has none', async () => {
    expect(await resolve([{ href: 'ext.json#shared' }, { id: '', href: 'ext.json#shared' }])).toEqual([
      { id: 'shared', href: 'ext.json#shared', type: 'safe', rt: '#Cart', tag: 'cart' },
      { id: 'shared', href: 'ext.json#shared', type: 'safe', rt: '#Cart', tag: 'cart' },
    ]);
  });
});
