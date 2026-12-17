/**
 * Local server for `asd --edit`: serves the ALPS editor with the profile
 * loaded, and writes the profile back when the editor saves it.
 */

import * as crypto from 'crypto';
import { once } from 'events';
import * as fs from 'fs';
import * as http from 'http';
import { AddressInfo } from 'net';
import * as os from 'os';
import * as path from 'path';
import { promisify } from 'util';
import { parseAlpsAuto } from '../parser/alps-parser';
import { AlpsValidator } from '../validator';
import { generateHtmlDocument, HtmlDocumentOptions } from '../generator/html-document';

export interface EditServerOptions {
  /** Profile to edit; a save writes it back */
  profile: string;
  /** Directory with the editor's index.html, js/ and schemas/ */
  editorDir: string;
  host: string;
  /** 0 picks a free port */
  port: number;
  /** HTML page regenerated after every save */
  output?: string;
  html: HtmlDocumentOptions;
  /** Existing directory for the previous version on every save (default: a new private one under <tmpdir>) */
  backupDir?: string;
}

export interface EditServer {
  /** Editor URL with the token that grants access */
  url: string;
  backupDir: string;
  close(): Promise<void>;
}

const COOKIE = 'asd_edit';
const MAX_BODY_BYTES = 5 * 1024 * 1024;
const CONTENT_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

const sha1 = (text: string): string => crypto.createHash('sha1').update(text).digest('hex');

// Hashing first gives timingSafeEqual inputs of equal length.
const digest = (text: string): Buffer => crypto.createHash('sha256').update(text).digest();
const matchesToken = (given: string | null | undefined, token: string): boolean =>
  given != null && crypto.timingSafeEqual(digest(given), digest(token));

function readCookie(req: http.IncomingMessage): string | undefined {
  for (const pair of (req.headers.cookie ?? '').split(';')) {
    const [name, ...value] = pair.trim().split('=');
    if (name === COOKIE) return value.join('=');
  }
  return undefined;
}

function send(
  res: http.ServerResponse,
  status: number,
  type: string,
  body: string | Buffer,
  headers: http.OutgoingHttpHeaders = {}
): void {
  res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store', ...headers });
  res.end(body);
}

const sendJson = (res: http.ServerResponse, status: number, data: object): void =>
  send(res, status, 'application/json; charset=utf-8', JSON.stringify(data));

/** Resolves to null when the body is over the limit; the rest is read and dropped. */
async function readBody(req: http.IncomingMessage): Promise<string | null> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size <= MAX_BODY_BYTES) chunks.push(chunk);
  }
  return size > MAX_BODY_BYTES ? null : Buffer.concat(chunks).toString('utf-8');
}

function findErrors(content: string): string | null {
  let document;
  try {
    document = parseAlpsAuto(content);
  } catch (error) {
    return (error as Error).message;
  }
  const { errors } = new AlpsValidator().validate(document);
  if (errors.length === 0) return null;
  return errors.map((error) => `[${error.code}] ${error.message}${error.path ? ` at ${error.path}` : ''}`).join('\n');
}

export async function startEditServer(options: EditServerOptions): Promise<EditServer> {
  const { profile, output } = options;
  const editorDir = path.resolve(options.editorDir);
  const indexHtml = fs.readFileSync(path.join(editorDir, 'index.html'), 'utf-8');
  // mkdtemp makes it 0700: backups stay private on a shared machine.
  const backupDir = options.backupDir ?? fs.mkdtempSync(path.join(os.tmpdir(), 'asd-edit-'));
  const token = crypto.randomBytes(16).toString('hex');
  // One save at a time, so each one checks its base against what the previous one wrote.
  let saving: Promise<void> = Promise.resolve();

  function serveEditor(req: http.IncomingMessage, res: http.ServerResponse, url: URL): void {
    if (!matchesToken(url.searchParams.get('token'), token) && !matchesToken(readCookie(req), token)) {
      send(res, 403, 'text/plain; charset=utf-8', 'Open the editor from the URL that asd --edit printed.\n');
      return;
    }
    const content = fs.readFileSync(profile, 'utf-8');
    const boot =
      `<script>window.ALPS_INITIAL_CONTENT = ${JSON.stringify(content).replace(/</g, '\\u003c')};` +
      ` window.ALPS_EDIT = { version: "${sha1(content)}" };</script>\n`;
    send(res, 200, CONTENT_TYPES['.html'], indexHtml.replace('</head>', () => `${boot}</head>`), {
      'Set-Cookie': `${COOKIE}=${token}; HttpOnly; SameSite=Strict; Path=/`,
    });
  }

  function serveAsset(res: http.ServerResponse, pathname: string): void {
    let file: string;
    try {
      file = path.join(editorDir, decodeURIComponent(pathname));
    } catch {
      send(res, 404, 'text/plain; charset=utf-8', 'Not found\n');
      return;
    }
    const type = CONTENT_TYPES[path.extname(file)];
    if (!file.startsWith(editorDir + path.sep) || !type || !fs.statSync(file, { throwIfNoEntry: false })?.isFile()) {
      send(res, 404, 'text/plain; charset=utf-8', 'Not found\n');
      return;
    }
    send(res, 200, type, fs.readFileSync(file));
  }

  async function save(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    if (req.headers.origin !== `http://${req.headers.host}` || !matchesToken(readCookie(req), token)) {
      sendJson(res, 403, { error: 'Open the editor from the URL that asd --edit printed, then save again.' });
      return;
    }
    const body = await readBody(req);
    if (body === null) {
      sendJson(res, 413, { error: `The profile is larger than ${MAX_BODY_BYTES / 1024 / 1024} MB.` });
      return;
    }
    const errors = findErrors(body);
    if (errors !== null) {
      sendJson(res, 422, { error: errors });
      return;
    }
    // Read last, so that nothing written while the body arrived is overwritten.
    const current = fs.readFileSync(profile, 'utf-8');
    if (req.headers['x-alps-base'] !== sha1(current)) {
      sendJson(res, 409, { error: `${profile} was changed after the editor opened it. Reload the editor.` });
      return;
    }
    if (body === current) {
      sendJson(res, 200, { version: sha1(current) });
      return;
    }

    const ext = path.extname(profile);
    const stamp = new Date().toISOString().replace(/[-:]/g, '');
    const backup = path.join(
      backupDir,
      `${path.basename(profile, ext)}-${stamp}-${crypto.randomBytes(3).toString('hex')}${ext}`
    );
    fs.copyFileSync(profile, backup, fs.constants.COPYFILE_EXCL);

    const temp = path.join(path.dirname(profile), `.${path.basename(profile)}.${crypto.randomBytes(4).toString('hex')}.tmp`);
    fs.writeFileSync(temp, body, { mode: fs.statSync(profile).mode });
    fs.renameSync(temp, profile);

    if (output) {
      // The profile is saved already; a failed page must not report the save as failed.
      try {
        fs.writeFileSync(output, await generateHtmlDocument(body, path.dirname(path.resolve(profile)), options.html));
      } catch (error) {
        console.error(`Could not regenerate ${output}: ${(error as Error).message}`);
      }
    }
    console.log(`Saved ${profile}`);
    sendJson(res, 200, { version: sha1(body) });
  }

  async function handle(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    const url = new URL(req.url!, 'http://localhost');
    if (url.pathname === '/profile') {
      if (req.method !== 'PUT') {
        send(res, 405, 'text/plain; charset=utf-8', 'Method not allowed\n', { Allow: 'PUT' });
        return;
      }
      const run = saving.then(() => save(req, res));
      saving = run.catch(() => undefined);
      return run;
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      send(res, 405, 'text/plain; charset=utf-8', 'Method not allowed\n', { Allow: 'GET, HEAD' });
      return;
    }
    if (url.pathname === '/' || url.pathname === '/index.html') {
      serveEditor(req, res, url);
      return;
    }
    serveAsset(res, url.pathname);
  }

  const server = http.createServer((req, res) => {
    handle(req, res).catch((error: Error) => sendJson(res, 500, { error: error.message }));
  });
  server.listen(options.port, options.host);
  await once(server, 'listening');
  const { port } = server.address() as AddressInfo;
  const close = promisify(server.close.bind(server));

  const host = options.host.includes(':') ? `[${options.host}]` : options.host;

  return {
    url: `http://${host}:${port}/?token=${token}`,
    backupDir,
    close: async () => {
      server.closeAllConnections();
      await close();
    },
  };
}
