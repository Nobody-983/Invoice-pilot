/**
 * Normalize an AI assistant response into plain text and safe rendered HTML.
 *
 * The backend assistant endpoint already returns a validated object shaped as
 * { answer, suggestedNextSteps, needsClarification, meta }. Some providers,
 * tests, or future integrations may still hand the frontend a JSON string or a
 * nested envelope, so this utility accepts multiple shapes and extracts only
 * the actual answer text. It never stringifies objects, never renders raw JSON
 * wrappers, and never exposes [object Object].
 *
 * After extraction, the answer is converted to sanitized HTML so the same
 * source of truth is used for both text {content} rendering and rich
 * rendering. External links are opened safely with rel="noopener noreferrer".
 */

/** @param {unknown} raw */
export function extractAssistantAnswer(raw) {
  if (raw === null || raw === undefined) return '';
  if (typeof raw === 'string') {
    const text = raw.trim();
    if (text.length === 0) return '';

    // A JSON string (format B): {"answer":"..."}. Extract the answer and never
    // show the surrounding wrapper.
    let parsed = null;
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = null;
    }

    if (parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)) {
      const answer = normalizedAnswerFromObject(parsed);
      if (typeof answer === 'string' && answer.length > 0) {
        return normalizeLineEndings(answer);
      }
      // A JSON object without a usable answer must not leak its wrapper.
      return '';
    }

    if (parsed === null && Array.isArray(parsed) === false) {
      // JSON.parse threw: malformed JSON (format B, broken). Never display a
      // broken JSON wrapper. If the text does not look like a JSON envelope at
      // all, treat it as plain conversational text (format C).
      // JSON.parse threw: malformed JSON (format B, broken). Never display a
      // broken JSON wrapper. Any text that looks like a JSON envelope but fails
      // to parse is dropped gracefully; anything else is plain text (format C).
      const looksLikeJsonEnvelope = text.startsWith('{') || text.startsWith('[');
      if (looksLikeJsonEnvelope) return '';
      return normalizeLineEndings(text);
    }

    // JSON parsed to an array or scalar: not a usable answer envelope.
    return '';
  }
  if (typeof raw === 'object') {
    const answer = normalizedAnswerFromObject(raw);
    if (typeof answer === 'string') return normalizeLineEndings(answer);
    // Unexpected object shape (format D without an answer, random payloads):
    // never guess and never stringify.
    return '';
  }
  return '';
}

/**
 * Extract the answer string from an already-parsed object.
 *
 * Supports:
 *   - Direct shape: { answer: "..." }
 *   - Nested envelopes: { data: { answer: "..." } } (any depth)
 *
 * @param {object} obj
 * @returns {string | false}
 */
function normalizedAnswerFromObject(obj) {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return false;

  // Direct answer shape: { answer: "..." }
  if (typeof obj.answer === 'string' && obj.answer.trim().length > 0) {
    return obj.answer.trim();
  }

  // Nested response shape: { data: { answer: "..." } } or any deeper envelope.
  for (const key of Object.keys(obj)) {
    try {
      const child = obj[key];
      if (child && typeof child === 'object' && !Array.isArray(child)) {
        const nested = normalizedAnswerFromObject(child);
        if (typeof nested === 'string') return nested;
      }
    } catch {
      // Ignore invalid child objects.
    }
  }

  return false;
}

/** @param {string} text */
function normalizeLineEndings(text) {
  // Normalize CRLF/CR to LF, and convert escaped newline sequences (\n) into
  // real line breaks so escaped answers render with proper line breaks.
  return text.replace(/\r\n?/g, '\n').replace(/\\n/g, '\n');
}

/**
 * Convert an extracted assistant answer into sanitized inline HTML for
 * rendering.
 *
 * Supported markdown:
 * - H1, H2 and H3 headings
 * - Bold and italic text
 * - Paragraphs and blank-line breaks
 * - Bullet and numbered lists
 * - Markdown tables
 * - Horizontal dividers
 * - Inline code and fenced code blocks
 * - Links (external only, opened safely)
 *
 * Security:
 * - AI-authored text is HTML-escaped before any markdown is applied, so tags
 *   like <script> are neutralized rather than executed.
 * - Link URLs are validated; javascript: and data: URLs are blocked.
 * - Generated HTML is stripped of script/style blocks and event handlers.
 *
 * @param {string} text
 * @returns {string}
 */
export function renderAssistantMarkdown(text) {
  const source = typeof text === 'string' ? text : '';
  if (source.length === 0) return '';

  const tokens = tokenizeMarkdown(source);
  let html = tokens.map(renderToken).join('\n');
  html = sanitizeGeneratedHtml(html);
  return safeInlineHtml(html);
}

/** @param {string} source */
function tokenizeMarkdown(source) {
  const lines = source.split('\n');
  const tokens = [];
  let i = 0;

  while (i < lines.length) {
    const raw = lines[i];
    const trimmed = raw.trim();

    // Blank line: skip (paragraphs/lists are already terminated by structure).
    if (trimmed === '') {
      i += 1;
      continue;
    }

    // Fenced code block.
    if (trimmed.startsWith('```')) {
      const codeLines = [];
      i += 1;
      while (i < lines.length && !lines[i].startsWith('```')) {
        codeLines.push(lines[i]);
        i += 1;
      }
      if (i < lines.length) i += 1; // skip closing fence
      const fence = raw.replace(/^```\s*/i, '').replace(/\s*```$/i, '').trim();
      tokens.push({
        type: 'codeblock',
        lang: fence || null,
        code: codeLines.join('\n'),
      });
      continue;
    }

    // Horizontal rule.
    if (/^(\*{3,}|-{3,}|_{3,})$/.test(trimmed)) {
      tokens.push({ type: 'hr' });
      i += 1;
      continue;
    }

    // Headings (H1-H3 only).
    if (/^#{1,3}\s/.test(trimmed)) {
      const level = trimmed.match(/^(#{1,3})\s/)[1].length;
      const content = trimmed.replace(/^#{1,3}\s+/, '').trim();
      tokens.push({ type: 'heading', level, content });
      i += 1;
      continue;
    }

    // Table: header row, separator row, then body rows.
    if (trimmed.includes('|') && i + 1 < lines.length) {
      const nextTrimmed = lines[i + 1].trim();
      const separatorBody = nextTrimmed.replace(/\|/g, '').trim();
      if (/^[\s:-]+$/.test(separatorBody) && separatorBody.length > 0) {
        const bodyRows = [];
        i += 2;
        while (i < lines.length && lines[i].trim() !== '' && lines[i].includes('|')) {
          bodyRows.push(lines[i]);
          i += 1;
        }
        tokens.push({
          type: 'table',
          header: parseTableRow(trimmed),
          body: bodyRows.map(parseTableRow),
        });
        continue;
      }
    }

    // Bullet or numbered list block.
    if (trimmed.startsWith('-') || trimmed.startsWith('*') || /^\d+\./.test(trimmed)) {
      const listTokens = [];
      while (i < lines.length) {
        const item = lines[i];
        const itemTrimmed = item.trim();
        if (itemTrimmed === '') break;
        if (
          itemTrimmed.startsWith('-') ||
          itemTrimmed.startsWith('*') ||
          /^\d+\./.test(itemTrimmed)
        ) {
          listTokens.push({ type: 'listitem', raw: itemTrimmed });
          i += 1;
        } else {
          break;
        }
      }
      if (listTokens.length > 0) {
        tokens.push({
          type: 'list',
          ordered: !!listTokens[0].raw.match(/^\d+\./),
          items: listTokens.map((t) => t.raw),
        });
      }
      continue;
    }

    // Plain paragraph: collect consecutive non-blank, non-special lines.
    const paragraphLines = [];
    while (i < lines.length) {
      const line = lines[i];
      const lineTrimmed = line.trim();
      if (lineTrimmed === '') break;
      if (
        lineTrimmed.startsWith('```') ||
        /^(#{1,3}\s|^\*{3,}|^-{3,}|^_{3,})$/.test(lineTrimmed) ||
        (lineTrimmed.includes('|') && i + 1 < lines.length && /^[\s:-]+$/.test(lines[i + 1].trim().replace(/\|/g, ''))) ||
        lineTrimmed.startsWith('-') ||
        lineTrimmed.startsWith('*') ||
        /^\d+\./.test(lineTrimmed)
      ) {
        break;
      }
      paragraphLines.push(lineTrimmed);
      i += 1;
    }
    if (paragraphLines.length > 0) {
      tokens.push({ type: 'paragraph', lines: paragraphLines });
    }
  }

  return tokens;
}

/** @param {string} row */
function parseTableRow(row) {
  const text = row.replace(/^\||\|$/g, '').trim();
  if (text === '') return [];
  return text.split('|').map((cell) => cell.trim());
}

/** @param {{ header: string[], body: string[][] }} token */
function renderToken(token) {
  switch (token.type) {
    case 'heading':
      return `<h${token.level} class="ai-heading-ai-h${token.level}">${inlineMarkdown(token.content)}</h${token.level}>`;
    case 'paragraph':
      // Single newlines inside a paragraph become hard breaks; blank lines
      // already separate paragraphs into their own <p> blocks.
      return `<p class="ai-paragraph">${token.lines.map((line) => inlineMarkdown(line)).join('<br>')}</p>`;
    case 'list': {
      const tag = token.ordered ? 'ol' : 'ul';
      const items = token.items
        .map((item) => `<li class="ai-list-item">${inlineMarkdown(item.replace(/^[-*]\s*|\d+\.\s*/, ''))}</li>`)
        .join('');
      return `<${tag} class="ai-list ai-list-${token.ordered ? 'ordered' : 'unordered'}" style="margin:0 0 0.75em 1.5em">${items}</${tag}>`;
    }
    case 'table':
      return renderTable(token);
    case 'hr':
      return '<hr class="ai-rule" />';
    case 'codeblock':
      return token.code.length === 0
        ? '<pre class="ai-code-block"><code></code></pre>'
        : `<pre class="ai-code-block"><code class="ai-code-block-code">${escapeHtml(token.code)}</code></pre>`;
    default:
      return '';
  }
}

/** @param {{ header: string[], body: string[][] }} table */
function renderTable({ header, body }) {
  const headerCells = header.map((cell) => `<th class="ai-table-cell ai-table-header">${inlineMarkdown(cell)}</th>`).join('');
  const bodyCells = body
    .map(
      (row) =>
        `<tr class="ai-table-row">${row.map((cell) => `<td class="ai-table-cell">${inlineMarkdown(cell)}</td>`).join('')}</tr>`
    )
    .join('');
  return `<div class="ai-table-wrapper"><table class="ai-table">
    <thead>
      <tr class="ai-table-row ai-table-header-row">${headerCells}</tr>
    </thead>
    <tbody>${bodyCells}</tbody>
  </table></div>`;
}

/**
 * Render inline markdown fragments safely.
 * Supports **bold**, *italic*, `code`, and [text](url).
 *
 * All plain text is HTML-escaped first, so AI-authored HTML can never execute.
 * Code spans, link labels and link URLs are restored as safe, escaped HTML.
 */
/** @param {string} text */
function inlineMarkdown(text) {
  if (typeof text !== 'string') return '';

  // Protect code spans and link URLs before escaping so their contents are not
  // entity-encoded when restored.
  const placeholders = [];
  let working = text.replace(/`([^`]+)`/g, (match, code) => {
    placeholders.push({ type: 'code', value: code });
    return `__AI_INLINE_CODE_${placeholders.length - 1}__`;
  });
  working = working.replace(/\[([^\]]+)\]\(([^)]+)\)/g, (match, label, url) => {
    placeholders.push({ type: 'link', label, url: sanitizeLinkUrl(url) });
    return `__AI_INLINE_LINK_${placeholders.length - 1}__`;
  });

  // Neutralize any AI-authored HTML before rebuilding intentional markup.
  working = escapeHtml(working);

  // Bold, then italic. Use non-greedy patterns.
  working = working.replace(/\*\*([^*]+)\*\*/g, '<strong class="ai-inline-strong">$1</strong>');
  working = working.replace(/(?<!\*)\*([^*]+)\*(?!\*)/g, '<em class="ai-inline-em">$1</em>');

  // Restore placeholders as safe HTML.
  for (let i = 0; i < placeholders.length; i++) {
    const p = placeholders[i];
    if (p.type === 'code') {
      working = working.replace(
        `__AI_INLINE_CODE_${i}__`,
        `<code class="ai-inline-code">${escapeHtml(p.value)}</code>`
      );
    } else if (p.type === 'link') {
      working = working.replace(
        `__AI_INLINE_LINK_${i}__`,
        `<a class="ai-link" href="${escapeHtml(p.url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(p.label)}</a>`
      );
    }
  }

  return working;
}

/** @param {string} url */
function sanitizeLinkUrl(url) {
  const trimmed = (url || '').trim();
  if (!trimmed) return '#';
  try {
    const parsed = new URL(trimmed);
    const protocol = parsed.protocol.toLowerCase();
    if (protocol === 'javascript:' || protocol === 'data:') return '#';
    return parsed.href;
  } catch {
    return '#';
  }
}

/** @param {string} html */
function safeInlineHtml(html) {
  return html.replace(/\s*\n\s*/g, '\n').trim();
}

/**
 * Defense-in-depth sanitizer for generated HTML. The pipeline escapes all
 * author text before rendering, so no author-controlled tags should exist
 * here; this layer removes anything that slipped through and blocks active
 * content.
 *
 * @param {string} html
 * @returns {string}
 */
function sanitizeGeneratedHtml(html) {
  return html
    // Remove script and style blocks entirely.
    .replace(/<(script|style)\b[^<]*>([\s\S]*?)<\/\1>/gi, '')
    // Strip event handler attributes (onclick=..., onerror=..., etc.).
    .replace(/\s(on\w+)=(["'][^"']*["']|[^\s>]+)/gi, '')
    // Block any remaining javascript: or data: URLs in attributes.
    .replace(/\s(href|src)=(["'])javascript:[^"']*\2/gi, '')
    .replace(/\s(href|src)=(["'])data:[^"']*\2/gi, '');
}

/** Supported token types for the markdown tokenizer. */
export const MARKDOWN_TOKEN_TYPES = [
  'heading',
  'paragraph',
  'list',
  'table',
  'hr',
  'codeblock',
];

/** @param {string} text */
function escapeHtml(text) {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** @typedef {object} Token */
/**
 * @property {'heading'|'paragraph'|'list'|'table'|'hr'|'codeblock'} type
 * @property {number} [level]
 * @property {string} [content]
 * @property {string[]} [lines]
 * @property {boolean} [ordered]
 * @property {string[]} [items]
 * @property {string[]} [header]
 * @property {string[][]} [body]
 * @property {string} [code]
 * @property {string} [lang]
 */
