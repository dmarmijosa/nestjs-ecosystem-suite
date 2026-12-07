import type { ScalarUiOptions } from './types.js';

const DEFAULT_SCALAR_CDN_URL = 'https://cdn.jsdelivr.net/npm/@scalar/api-reference';

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function safeJsonForAttribute(value: unknown): string {
  return escapeHtml(JSON.stringify(value));
}

export interface RenderScalarHtmlOptions {
  /** URL path to the OpenAPI 3.1 JSON document (e.g. `'/openapi.json'`). */
  jsonPath: string;
  /** Default document title if `scalar.title` is not specified. */
  title?: string;
  /** Scalar UI customization options. */
  scalar?: ScalarUiOptions;
}

/**
 * Renders a self-contained HTML5 page that mounts the **Scalar API Reference** UI
 * pointing at `jsonPath`.
 */
export function renderScalarHtml(options: RenderScalarHtmlOptions): string {
  const { jsonPath, title = 'API Reference', scalar = {} } = options;
  const pageTitle = escapeHtml(scalar.title ?? title);
  const cdnUrl = escapeHtml(scalar.cdnUrl ?? DEFAULT_SCALAR_CDN_URL);
  const safeJsonPath = escapeHtml(jsonPath);

  const scalarConfig: Record<string, unknown> = {
    url: jsonPath,
  };

  if (scalar.theme !== undefined) {
    scalarConfig['theme'] = scalar.theme;
  }
  if (scalar.layout !== undefined) {
    scalarConfig['layout'] = scalar.layout;
  }
  if (scalar.darkMode !== undefined) {
    scalarConfig['darkMode'] = scalar.darkMode;
  }
  if (scalar.hideModels !== undefined) {
    scalarConfig['hideModels'] = scalar.hideModels;
  }
  if (scalar.hideDownloadButton !== undefined) {
    scalarConfig['hideDownloadButton'] = scalar.hideDownloadButton;
  }

  const faviconTag = scalar.favicon
    ? `\n    <link rel="icon" href="${escapeHtml(scalar.favicon)}" />`
    : '';

  const customCssTag = scalar.customCss
    ? `\n    <style>${scalar.customCss.replace(/<\/style>/gi, '<\\/style>')}</style>`
    : '';

  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>${pageTitle}</title>${faviconTag}${customCssTag}
  </head>
  <body>
    <script
      id="api-reference"
      data-url="${safeJsonPath}"
      data-configuration="${safeJsonForAttribute(scalarConfig)}"
    ></script>
    <script src="${cdnUrl}"></script>
  </body>
</html>
`;
}
