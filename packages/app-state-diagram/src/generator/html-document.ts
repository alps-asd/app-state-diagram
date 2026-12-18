import { parseAlpsAuto } from '../parser/alps-parser';
import { inlineExternalDocs } from '../resolver/doc-inliner';
import { FileResolver } from '../resolver/file-resolver';
import { generateDot, LabelMode } from './dot-generator';
import { dotToSvg } from './svg-generator';
import { generateHtml } from './html-generator';
import { loadFlowDocs } from './flow-vocabulary';

export interface HtmlDocumentOptions {
  label?: LabelMode;
  theme?: string;
  enable3d: boolean;
}

/**
 * The HTML page `asd <profile>` writes, from the profile's text.
 * External docs (doc.href to local files) are inlined so the page shows them.
 * `signal` aborts loading remote references, and the page with them.
 */
export async function generateHtmlDocument(
  content: string,
  basePath: string,
  options: HtmlDocumentOptions,
  signal?: AbortSignal
): Promise<string> {
  const sourceContent = inlineExternalDocs(content, basePath).content;
  const document = await new FileResolver(basePath, signal).resolve(parseAlpsAuto(sourceContent));
  const svgContent = await dotToSvg(generateDot(document, options.label ?? 'id'));

  return generateHtml(document, svgContent, sourceContent, options.theme, options.enable3d, loadFlowDocs(document, basePath));
}
