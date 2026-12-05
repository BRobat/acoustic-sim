/**
 * The 3D engine is framework-free: nothing under scene/engine may import Angular, RxJS or an
 * Angular service/store. SceneService is the only bridge.
 *
 * Tests run in Node; the project has no @types/node, so the few fs calls are typed here.
 */
interface DirEntry {
  name: string;
  isDirectory(): boolean;
}
interface Fs {
  readdirSync(dir: string, opts: { withFileTypes: true }): DirEntry[];
  readFileSync(file: string, encoding: 'utf8'): string;
}

const FORBIDDEN = [/@angular\//, /\.store['"]/, /\.service['"]/, /from ['"]rxjs/];
const nodeModule = (name: string) => import(/* @vite-ignore */ `node:${name}`);

async function engineSources(): Promise<{ fs: Fs; files: string[] }> {
  const fs = (await nodeModule('fs')) as Fs;
  const cwd = (globalThis as unknown as { process: { cwd(): string } }).process.cwd();
  const walk = (dir: string): string[] =>
    fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
      const path = `${dir}/${e.name}`;
      if (e.isDirectory()) return walk(path);
      return e.name.endsWith('.ts') && !e.name.endsWith('.spec.ts') ? [path] : [];
    });
  return { fs, files: walk(`${cwd}/src/app/scene/engine`) };
}

describe('scene/engine boundary', () => {
  it('imports nothing from Angular, RxJS, stores or services', async () => {
    const { fs, files } = await engineSources();
    expect(files.length).toBeGreaterThan(5);
    const offenders = files.flatMap((file) =>
      fs
        .readFileSync(file, 'utf8')
        .split('\n')
        .filter((line) => /^\s*(import|export)\b.*from\s/.test(line) && FORBIDDEN.some((re) => re.test(line)))
        .map((line) => `${file}: ${line.trim()}`),
    );
    expect(offenders).toEqual([]);
  });
});
