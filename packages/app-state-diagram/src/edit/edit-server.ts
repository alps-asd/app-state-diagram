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
  /** How long a save may spend regenerating `output` before it gives up (default: 30 s) */
  htmlTimeoutMs?: number;
  /** Called when an authorised save starts receiving its body (a seam for tests) */
  onReceive?: () => void;
}

export interface EditServer {
  /** Editor URL with the token that grants access */
  url: string;
  backupDir: string;
  /** Resolves once the saves received so far are written and their pages regenerated */
  idle(): Promise<void>;
  close(): Promise<void>;
}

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

/** A host that listens on every address of the machine, so it is no address to open. */
export function isWildcardHost(host: string): boolean {
  return host === '0.0.0.0' || host === '::';
}

// Of the bytes: a string is hashed as UTF-8, the same bytes it is saved as.
const sha1 = (data: string | Buffer): string => crypto.createHash('sha1').update(data).digest('hex');

// Hashing first gives timingSafeEqual inputs of equal length.
const digest = (text: string): Buffer => crypto.createHash('sha256').update(text).digest();
const matchesToken = (given: string | null | undefined, token: string): boolean =>
  given != null && crypto.timingSafeEqual(digest(given), digest(token));

function readCookie(req: http.IncomingMessage, cookie: string): string | undefined {
  for (const pair of (req.headers.cookie ?? '').split(';')) {
    const [name, ...value] = pair.trim().split('=');
    if (name === cookie) return value.join('=');
  }
  return undefined;
}

/** Compares hosts only, so a TLS proxy in front (https://) passes too. */
function isSameOrigin(req: http.IncomingMessage): boolean {
  try {
    return new URL(req.headers.origin!).host === req.headers.host;
  } catch {
    return false;
  }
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

const notFound = (res: http.ServerResponse): void => send(res, 404, 'text/plain; charset=utf-8', 'Not found\n');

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
  const token = crypto.randomBytes(16).toString('hex');
  // Per port, so that two asd --edit on one host do not replace each other's cookie.
  let cookie = '';
  let backupDir = '';
  // One write at a time, so each one checks its base against what the previous one wrote.
  let writing: Promise<void> = Promise.resolve();
  // The -o page has a chain of its own, so a slow page holds up no save. One generation at a
  // time, in save order; saves made meanwhile are coalesced into one run with the latest content.
  let pages: Promise<void> = Promise.resolve();
  let nextPage: string | null = null;
  let generating = false;

  function serveEditor(req: http.IncomingMessage, res: http.ServerResponse, url: URL): void {
    if (!matchesToken(url.searchParams.get('token'), token) && !matchesToken(readCookie(req, cookie), token)) {
      send(res, 403, 'text/plain; charset=utf-8', 'Open the editor from the URL that asd --edit printed.\n');
      return;
    }
    const bytes = fs.readFileSync(profile);
    const boot =
      `<script>window.ALPS_INITIAL_CONTENT = ${JSON.stringify(bytes.toString('utf-8')).replace(/</g, '\\u003c')};` +
      ` window.ALPS_EDIT = { version: "${sha1(bytes)}" };</script>\n`;
    send(res, 200, CONTENT_TYPES['.html'], indexHtml.replace('</head>', () => `${boot}</head>`), {
      'Set-Cookie': `${cookie}=${token}; HttpOnly; SameSite=Strict; Path=/`,
    });
  }

  function serveAsset(res: http.ServerResponse, pathname: string): void {
    let file: string;
    try {
      file = path.join(editorDir, decodeURIComponent(pathname));
      // statSync throws on a NUL byte or a file used as a directory as well as on a missing file.
      if (!file.startsWith(editorDir + path.sep) || !CONTENT_TYPES[path.extname(file)] || !fs.statSync(file).isFile()) {
        notFound(res);
        return;
      }
    } catch {
      notFound(res);
      return;
    }
    send(res, 200, CONTENT_TYPES[path.extname(file)], fs.readFileSync(file));
  }

  /** Checks the request and reads the profile it carries; null when it has answered already. */
  async function receive(req: http.IncomingMessage, res: http.ServerResponse): Promise<string | null> {
    if (!isSameOrigin(req) || !matchesToken(readCookie(req, cookie), token)) {
      sendJson(res, 403, { error: 'Open the editor from the URL that asd --edit printed, then save again.' });
      return null;
    }
    options.onReceive?.();
    const body = await readBody(req);
    if (body === null) {
      sendJson(res, 413, { error: `The profile is larger than ${MAX_BODY_BYTES / 1024 / 1024} MB.` });
      return null;
    }
    const errors = findErrors(body);
    if (errors !== null) {
      sendJson(res, 422, { error: errors });
      return null;
    }
    return body;
  }

  /**
   * Writes the page for `content` to `output`. Past the deadline it gives up: remote references
   * still loading are aborted, and the page is not written, even when it is done later.
   */
  async function generatePage(target: string, content: string): Promise<void> {
    const timeoutMs = options.htmlTimeoutMs ?? 30_000;
    const deadline = new AbortController();
    const timer = setTimeout(() => {
      deadline.abort();
      console.error(`Gave up regenerating ${target} after ${timeoutMs / 1000} s; save again to retry.`);
    }, timeoutMs);
    try {
      const basePath = path.dirname(path.resolve(profile));
      const html = await generateHtmlDocument(content, basePath, options.html, deadline.signal);
      if (!deadline.signal.aborted) fs.writeFileSync(target, html);
    } catch (error) {
      // Not instanceof: errors from Node's own modules can come from another realm
      const reason = String((error as Error | null)?.message ?? error);
      if (!deadline.signal.aborted) console.error(`Could not regenerate ${target}: ${reason}`);
    } finally {
      clearTimeout(timer);
    }
  }

  function regenerate(content: string): void {
    if (!output) return;
    nextPage = content;
    if (generating) return;
    generating = true;
    pages = (async () => {
      try {
        while (nextPage !== null) {
          const latest = nextPage;
          nextPage = null;
          await generatePage(output, latest);
        }
      } finally {
        generating = false;
      }
    })();
  }

  async function write(res: http.ServerResponse, body: string, base: string | string[] | undefined): Promise<void> {
    // The file itself, so that a symlinked profile stays a link to the saved file.
    const file = fs.realpathSync(profile);
    // Bytes, so that a backup keeps a file in any encoding as it was
    const current = fs.readFileSync(file);
    // Before the base check: a retried save whose answer was lost is already on disk.
    // As the editor got it: a file not in UTF-8 saved unedited is not rewritten either.
    if (current.toString('utf-8') === body) {
      sendJson(res, 200, { version: sha1(current) });
      // Saving the same content again repairs a page that could not be regenerated.
      regenerate(body);
      return;
    }
    if (base !== sha1(current)) {
      sendJson(res, 409, { error: `${profile} was changed after the editor opened it. Reload the editor.` });
      return;
    }

    const ext = path.extname(profile);
    const stamp = new Date().toISOString().replace(/[-:]/g, '');
    const backup = path.join(
      backupDir,
      `${path.basename(profile, ext)}-${stamp}-${crypto.randomBytes(3).toString('hex')}${ext}`
    );
    const mode = fs.statSync(file).mode & 0o7777;
    // The content the base was checked against, not whatever is on disk by now, with the profile's mode.
    fs.writeFileSync(backup, current, { flag: 'wx', mode });
    fs.chmodSync(backup, mode);

    const temp = path.join(path.dirname(file), `.${path.basename(file)}.${crypto.randomBytes(4).toString('hex')}.tmp`);
    try {
      fs.writeFileSync(temp, body, { mode });
      // writeFileSync's mode goes through the umask; the saved file keeps the profile's own.
      fs.chmodSync(temp, mode);
      // A last look: a program other than asd may have written the file since it was read.
      if (!fs.readFileSync(file).equals(current)) {
        fs.rmSync(temp);
        fs.rmSync(backup);
        sendJson(res, 409, { error: `${profile} was changed while saving. Reload the editor.` });
        return;
      }
      fs.renameSync(temp, file);
    } catch (error) {
      fs.rmSync(temp, { force: true });
      throw error;
    }

    sendJson(res, 200, { version: sha1(body) });
    console.log(`Saved ${profile}`);
    // The page follows on its own chain; a failed page does not make the save fail.
    regenerate(body);
  }

  /** The saves received so far, written, and their page. */
  async function settled(): Promise<void> {
    await writing;
    await pages;
  }

  async function handle(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    let url: URL;
    try {
      url = new URL(req.url!, 'http://localhost');
    } catch {
      notFound(res);
      return;
    }
    if (url.pathname === '/profile') {
      if (req.method !== 'PUT') {
        send(res, 405, 'text/plain; charset=utf-8', 'Method not allowed\n', { Allow: 'PUT' });
        return;
      }
      // Outside the queue: a client that stalls sending its body holds up no other save.
      const body = await receive(req, res);
      if (body === null) return;
      const run = writing.then(() => write(res, body, req.headers['x-alps-base']));
      writing = run.catch(() => undefined);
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
    handle(req, res).catch((error: Error) => {
      // The message can hold local paths; it stays in the terminal.
      console.error(`asd --edit: ${error.message}`);
      sendJson(res, 500, { error: 'The server could not do this; see the asd --edit output.' });
    });
  });
  server.listen(options.port, options.host);
  await once(server, 'listening');
  const { port } = server.address() as AddressInfo;
  cookie = `asd_edit_${port}`;
  const close = promisify(server.close.bind(server));
  try {
    // After listening, so a failed start leaves no directory. mkdtemp makes it 0700: backups stay private.
    backupDir = options.backupDir ?? fs.mkdtempSync(path.join(os.tmpdir(), 'asd-edit-'));
  } catch (error) {
    await close();
    throw error;
  }

  let host = options.host;
  if (isWildcardHost(host)) host = os.hostname();
  else if (host.includes(':')) host = `[${host}]`;

  return {
    url: `http://${host}:${port}/?token=${token}`,
    backupDir,
    idle: settled,
    close: async () => {
      server.closeAllConnections();
      await close();
      await settled();
    },
  };
}
