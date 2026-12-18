# app-state-diagram

[![CI](https://github.com/alps-asd/app-state-diagram/actions/workflows/ci.yml/badge.svg)](https://github.com/alps-asd/app-state-diagram/actions/workflows/ci.yml)
[![codecov](https://codecov.io/gh/alps-asd/app-state-diagram/branch/2.x/graph/badge.svg)](https://codecov.io/gh/alps-asd/app-state-diagram)

<img src="https://www.app-state-diagram.com/images/logo.png" width="120px" alt="logo">

**app-state-diagram** is a tool that visualizes state transitions and information structures of RESTful applications. It generates interactive state diagrams and hyperlinked documentation from ALPS (Application-Level Profile Semantics) profiles written in XML or JSON.

[![App State Diagram](docs/demo/bookstore/alps.svg)](https://editor.app-state-diagram.com/)

## Key Benefits

- **Application Overview**: Visually grasp complex RESTful applications and understand the big picture
- **Clear Information Semantics**: See how data flows and what each element means
- **Enhanced Team Communication**: Both technical and business teams can discuss using the same visual representation
- **Design Consistency**: Represent application structures uniformly and discover design issues early

## Quick Start

### Online Editor (No Installation)

[https://editor.app-state-diagram.com/](https://editor.app-state-diagram.com/)

### Install with Homebrew (Recommended)

```bash
brew install alps-asd/asd/asd
```

Auto-updates with `brew upgrade`.

### Install with npm

```bash
npm install -g @alps-asd/app-state-diagram
```

### Try It

```bash
curl -O https://raw.githubusercontent.com/alps-asd/app-state-diagram/2.x/docs/demo/bookstore/alps.xml
asd alps.xml
open index.html  # on macOS
```

## CLI Options

```bash
asd [options] <profile.json|profile.xml>
```

| Option | Description |
|--------|-------------|
| `-o, --output <file>` | Output file path |
| `-f, --format <format>` | Output format: `html` (default), `svg`, `dot`, `mermaid` |
| `-w, --watch` | Watch mode with live reload |
| `--port <port>` | CDP port for watch mode (default: 9222) |
| `--edit` | Edit the profile in the online editor served locally; Save writes it back to the file (and regenerates `-o` HTML). Each save keeps the previous version in a private directory under the system temp directory, printed as `Backups:` at start. The editor page loads its libraries from CDNs, so the browser needs network access. Run one `asd --edit` per file |
| `--listen <host:port>` | Address for `--edit` (default: `127.0.0.1:0`, a free port; IPv6 as `[::1]:8080`). The connection is plain HTTP, so the token is visible on the network: use `127.0.0.1`, a VPN such as Tailscale, or a TLS proxy. The browser also sends the cookie to other services on the same host name, so keep it on loopback unless you need otherwise |
| `--label <mode>` | Label mode: `id` (default) or `title` |
| `--tag <tags>` | Only the states and transitions tagged with any of these tags, as the page's "Show selected tags only" draws them: `--tag flow-a,flow-b`, `--tag "flow-a flow-b"` or `--tag flow-a --tag flow-b`. `svg`, `dot` and `mermaid` only |
| `--validate` | Validate ALPS profile only |
| `-e, --echo` | Output to stdout |
| `--no-3d` | Leave the 3D view out of the HTML (it loads its libraries from a CDN when opened) |

Generated HTML pages include a 3D view of the diagram. Press `3` (or open `?mode=3d`) to enter it, `3` or Esc to leave. `--3d` is still accepted and does nothing.

### Embedding a Diagram

Add `embed=1` to show only the diagram, fitted to the page width, so another page can frame it. A diagram that would shrink below 60% of its size scrolls sideways instead. It combines with the other parameters (`tag`, `tagOnly=1`, `label=title`). Clicking a state or transition opens the full page on that descriptor in a new tab.

```html
<iframe src="alps.html?tag=flow-checkout&tagOnly=1&label=title&embed=1" style="width:100%;border:0"></iframe>
```

In a frame, the page posts `{ type: 'diagramResized', height }` to the parent whenever the diagram's height changes. The parent can size the frame with it:

```html
<script>
addEventListener('message', (e) => {
  if (e.data?.type !== 'diagramResized') return;
  for (const frame of document.querySelectorAll('iframe')) {
    if (frame.contentWindow === e.source) frame.style.height = e.data.height + 'px';
  }
});
</script>
```

### Subcommands

```bash
asd merge <base.json> <partial.json>  # Merge partial ALPS into base profile
```

## Watch Mode

Start watch mode with automatic Chrome launch and live reload:

```bash
asd -w profile.json
```

Chrome opens automatically with remote debugging enabled. Changes to the ALPS file trigger instant browser refresh.

## Validation

The validator checks for errors, warnings, and suggestions:

- **Errors (E001-E011)** - Missing id/href, missing rt, invalid type, broken references, duplicate ids, etc.
- **Warnings (W001-W004)** - Missing title, naming conventions (go*/do* prefixes), orphan descriptors
- **Suggestions (S001-S003)** - Consider adding doc/title to improve documentation

See [Validation Issues Reference](docs/issues.md) for detailed explanations and how to fix each issue.

```bash
asd profile.json --validate
```

## Examples

See [live demos](docs/demo/) or visit [app-state-diagram.com](https://www.app-state-diagram.com/app-state-diagram/)

## Mock Generation

Generate a browsable HTML mock site from an ALPS profile. Every CSS class in the HTML is an ALPS descriptor ID — zero presentation classes. Switch between bare HTML, wireframe, and production quality by changing one CSS file.

```
alps.xml → html/ + css/level{1,2,3}.css + api/ + i18n/
```

See [AI Integration Guide](https://alps-asd.github.io/app-state-diagram/ai-integration.html) for setup (requires `alps2mock` skill).

## Design Application with AI

This repository includes `.mcp.json` for MCP clients. It starts the ALPS MCP server with:

```json
{
  "command": "npx",
  "args": ["-y", "@alps-asd/mcp"]
}
```

See [AI Integration Guide](https://alps-asd.github.io/app-state-diagram/ai-integration.html) and [MCP Server README](packages/mcp/README.md) for Claude Code, Claude Desktop, and other AI tools.

## Documentation

- [AI Integration Guide](https://alps-asd.github.io/app-state-diagram/ai-integration.html)
- [MCP Server](packages/mcp/README.md)
- [Quick Start Guide](https://www.app-state-diagram.com/manuals/1.0/en/quick-start.html)
- [Official Documentation](https://www.app-state-diagram.com/manuals/1.0/en/index.html)

## Related Projects

- [ALPS Specification](http://alps.io/)
- [asd-action](https://github.com/alps-asd/asd-action) - GitHub Action for CI/CD
- [alps-skills](https://github.com/alps-asd/alps-skills) - ALPS skills for Claude Code
- [alps-skeleton-xml](https://github.com/alps-asd/alps-skeleton-xml) - ALPS skeleton (XML)
- [alps-skeleton-json](https://github.com/alps-asd/alps-skeleton-json) - ALPS skeleton (JSON)

## License

MIT
