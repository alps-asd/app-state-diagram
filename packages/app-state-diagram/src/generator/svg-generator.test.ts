import type * as ChildProcess from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import type * as SvgGeneratorModule from './svg-generator';

type SvgGenerator = typeof SvgGeneratorModule;

const dot = 'digraph { Home -> Cart }';

describe('svg-generator', () => {
  let dir: string;

  beforeAll(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asd-svg-'));
    // A stand-in for Graphviz that shows it got the DOT: it counts the lines it read.
    fs.mkdirSync(path.join(dir, 'with-dot'));
    fs.writeFileSync(
      path.join(dir, 'with-dot', 'dot'),
      '#!/bin/sh\n[ "$1" = -V ] && exit 0\nn=0\nwhile IFS= read -r line || [ -n "$line" ]; do n=$((n+1)); done\nprintf \'<svg data-lines="%s"/>\' "$n"\n',
      { mode: 0o755 }
    );
    fs.mkdirSync(path.join(dir, 'without-dot'));
  });
  afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));
  afterEach(() => jest.resetModules());

  /** Loads the module afresh with commands looked up only in `pathDir`, whatever is installed. */
  const load = (pathDir: string): { svg: SvgGenerator; execSync: jest.Mock } => {
    const actual = jest.requireActual<typeof ChildProcess>('child_process');
    const execSync = jest.fn((command: string, options: object) =>
      actual.execSync(command, { ...options, env: { PATH: path.join(dir, pathDir) } })
    );
    jest.doMock('child_process', () => ({ execSync }));
    return { svg: require('./svg-generator') as SvgGenerator, execSync };
  };

  it('renders with WebAssembly for the HTML page, whether dot is installed or not', async () => {
    const { svg, execSync } = load('with-dot');

    const first = await svg.dotToSvg(dot);

    expect(first).toMatch(/<svg[\s\S]*Home[\s\S]*Cart[\s\S]*<\/svg>/);
    expect(await svg.dotToSvg(dot)).toBe(first);
    expect(execSync).not.toHaveBeenCalled();
  });

  it('renders with the local dot when there is one, and looks for it once', async () => {
    const { svg, execSync } = load('with-dot');

    expect(await svg.dotToSvgHighQuality(`${dot}\n`)).toBe('<svg data-lines="1"/>');
    expect(await svg.dotToSvgHighQuality('digraph {\n}\n')).toBe('<svg data-lines="2"/>');
    expect(execSync.mock.calls.map(([command]) => command)).toEqual(['dot -V', 'dot -Tsvg', 'dot -Tsvg']);
  });

  it('falls back to WebAssembly without a local dot, and looks for it once', async () => {
    const { svg, execSync } = load('without-dot');

    expect(await svg.dotToSvgHighQuality(dot)).toMatch(/<svg[\s\S]*Home[\s\S]*Cart[\s\S]*<\/svg>/);
    expect(await svg.dotToSvgHighQuality(dot)).toMatch(/<svg/);
    expect(execSync.mock.calls.map(([command]) => command)).toEqual(['dot -V']);
  });
});
