import assert from 'node:assert/strict';
import { test } from 'node:test';
import { extractAssistantAnswer, renderAssistantMarkdown } from '../../src/ai/assistantResponse.js';

// ---------------------------------------------------------------------------
// Phase 2: response extraction (formats A-D)
// ---------------------------------------------------------------------------

test('extractAssistantAnswer extracts answer from an object (format A)', () => {
  const result = extractAssistantAnswer({ answer: 'Your project has two milestones.' });
  assert.equal(result, 'Your project has two milestones.');
});

test('extractAssistantAnswer extracts answer from a JSON string (format B)', () => {
  const result = extractAssistantAnswer('{"answer":"Your project has two milestones."}');
  assert.equal(result, 'Your project has two milestones.');
});

test('extractAssistantAnswer extracts the answer field from the reported assistant JSON payload', () => {
  const result = extractAssistantAnswer(
    '{"answer":"The agreement review period is 72 hours, and the revision allowance limit is 2."}'
  );
  assert.equal(result, 'The agreement review period is 72 hours, and the revision allowance limit is 2.');
  assert.ok(!result.includes('{'), 'JSON wrapper must not be leaked to the user');
  assert.ok(!result.includes('"answer"'), 'JSON key must not be leaked to the user');
});

test('extractAssistantAnswer passes plain text through (format C)', () => {
  const result = extractAssistantAnswer('Your project has two milestones.');
  assert.equal(result, 'Your project has two milestones.');
});

test('extractAssistantAnswer extracts answer from a nested API response (format D)', () => {
  const result = extractAssistantAnswer({
    data: { answer: 'Your project has two milestones.' },
  });
  assert.equal(result, 'Your project has two milestones.');
});

test('extractAssistantAnswer handles the real API response envelope', () => {
  const result = extractAssistantAnswer({
    answer: 'The total obligation is 200,000,000 XLM.',
    suggestedNextSteps: ['Review milestone 1.'],
    needsClarification: false,
    meta: { source: 'project', aiGenerated: true, readOnly: true },
  });
  assert.equal(result, 'The total obligation is 200,000,000 XLM.');
});

test('extractAssistantAnswer handles empty and null input gracefully', () => {
  assert.equal(extractAssistantAnswer(null), '');
  assert.equal(extractAssistantAnswer(undefined), '');
  assert.equal(extractAssistantAnswer(''), '');
  assert.equal(extractAssistantAnswer('   '), '');
});

test('extractAssistantAnswer never displays a malformed JSON wrapper (format B, broken)', () => {
  assert.equal(extractAssistantAnswer('{ "answer": broken json'), '');
  assert.equal(extractAssistantAnswer('{not valid json'), '');
  assert.equal(extractAssistantAnswer('[1, 2, 3]'), '');
});

test('extractAssistantAnswer handles unexpected objects without an answer property', () => {
  assert.equal(extractAssistantAnswer({ foo: 'bar', baz: 'qux' }), '');
  assert.equal(extractAssistantAnswer({ answer: '', suggestedNextSteps: [] }), '');
  assert.equal(extractAssistantAnswer({ suggestedNextSteps: [], needsClarification: false }), '');
});

test('extractAssistantAnswer converts escaped newline characters into line breaks', () => {
  // JSON escape sequence \n becomes a real newline after parsing.
  const result = extractAssistantAnswer('{"answer":"Line one\\nLine two\\nLine three"}');
  assert.equal(result, 'Line one\nLine two\nLine three');
});

test('extractAssistantAnswer trims surrounding whitespace', () => {
  assert.equal(extractAssistantAnswer('  hello  '), 'hello');
  assert.equal(extractAssistantAnswer({ answer: '  spaced  ' }), 'spaced');
});

test('extractAssistantAnswer never stringifies objects or shows [object Object]', () => {
  assert.equal(extractAssistantAnswer({ nested: { answer: 'real answer' } }), 'real answer');
  assert.notEqual(extractAssistantAnswer({ answer: 'ok' }), '[object Object]');
});

// ---------------------------------------------------------------------------
// Phase 3: markdown rendering
// ---------------------------------------------------------------------------

test('renderAssistantMarkdown renders H1, H2 and H3 headings', () => {
  assert.equal(renderAssistantMarkdown('# Main title'), '<h1 class="ai-heading-ai-h1">Main title</h1>');
  assert.equal(
    renderAssistantMarkdown('## Section'),
    '<h2 class="ai-heading-ai-h2">Section</h2>'
  );
  assert.equal(
    renderAssistantMarkdown('### Subsection'),
    '<h3 class="ai-heading-ai-h3">Subsection</h3>'
  );
  // H4+ are not headings.
  assert.equal(renderAssistantMarkdown('#### Not a heading'), '<p class="ai-paragraph">#### Not a heading</p>');
});

test('renderAssistantMarkdown renders bold and italic text', () => {
  assert.equal(
    renderAssistantMarkdown('This is **bold** and *italic* text.'),
    '<p class="ai-paragraph">This is <strong class="ai-inline-strong">bold</strong> and <em class="ai-inline-em">italic</em> text.</p>'
  );
});

test('renderAssistantMarkdown renders bullet lists', () => {
  const html = renderAssistantMarkdown('- Review period: 72 hours.\n- Grace period: 48 hours.');
  assert.ok(html.includes('<ul class="ai-list ai-list-unordered"'));
  assert.ok(html.includes('<li class="ai-list-item">Review period: 72 hours.</li>'));
  assert.ok(html.includes('<li class="ai-list-item">Grace period: 48 hours.</li>'));
  assert.ok(html.includes('</ul>'));
});

test('renderAssistantMarkdown renders numbered lists', () => {
  const html = renderAssistantMarkdown('1. First step.\n2. Second step.');
  assert.ok(html.includes('<ol class="ai-list ai-list-ordered"'));
  assert.ok(html.includes('<li class="ai-list-item">First step.</li>'));
  assert.ok(html.includes('<li class="ai-list-item">Second step.</li>'));
  assert.ok(html.includes('</ol>'));
});

test('renderAssistantMarkdown renders markdown tables', () => {
  const source = '| Milestone | Amount |\n|---|---|\n| Architecture & Initial Prototype | 80,000,000 XLM |\n| Production Implementation & QA | 120,000,000 XLM |';
  const html = renderAssistantMarkdown(source);
  assert.ok(html.includes('<div class="ai-table-wrapper">'));
  assert.ok(html.includes('<table class="ai-table">'));
  assert.ok(html.includes('<th class="ai-table-cell ai-table-header">Milestone</th>'));
  assert.ok(html.includes('<th class="ai-table-cell ai-table-header">Amount</th>'));
  assert.ok(html.includes('<td class="ai-table-cell">Architecture &amp; Initial Prototype</td>'));
  assert.ok(html.includes('<td class="ai-table-cell">80,000,000 XLM</td>'));
  assert.ok(html.includes('<td class="ai-table-cell">120,000,000 XLM</td>'));
});

test('renderAssistantMarkdown renders horizontal dividers and code', () => {
  assert.ok(renderAssistantMarkdown('---').includes('<hr class="ai-rule" />'));
  const code = renderAssistantMarkdown('Here is `inline code`.');
  assert.ok(code.includes('<code class="ai-inline-code">inline code</code>'));
  const block = renderAssistantMarkdown('```\nconst x = 1;\n```');
  assert.ok(block.includes('<pre class="ai-code-block"><code class="ai-code-block-code">const x = 1;</code></pre>'));
});

test('renderAssistantMarkdown renders links safely', () => {
  const html = renderAssistantMarkdown('[InvoicePilot docs](https://example.com/docs)');
  assert.ok(html.includes('<a class="ai-link" href="https://example.com/docs" target="_blank" rel="noopener noreferrer">InvoicePilot docs</a>'));
});

test('renderAssistantMarkdown preserves paragraphs and line breaks', () => {
  const html = renderAssistantMarkdown('First paragraph.\n\nSecond paragraph.');
  assert.ok(html.includes('<p class="ai-paragraph">First paragraph.</p>'));
  assert.ok(html.includes('<p class="ai-paragraph">Second paragraph.</p>'));
  const breaks = renderAssistantMarkdown('Line one.\nLine two.');
  assert.ok(breaks.includes('Line one.<br>Line two.'));
});

test('renderAssistantMarkdown handles long responses without overflowing markup', () => {
  const long = 'A'.repeat(100) + '\n\n' + 'B'.repeat(5000);
  const html = renderAssistantMarkdown(long);
  assert.ok(html.includes('<p class="ai-paragraph">'));
  assert.ok(html.includes('B'.repeat(5000)));
});

// ---------------------------------------------------------------------------
// Phase 5: security
// ---------------------------------------------------------------------------

test('renderAssistantMarkdown neutralizes potentially unsafe HTML', () => {
  const html = renderAssistantMarkdown('<script>alert(1)</script>Safe text.');
  assert.ok(!html.includes('<script>'), 'script tag must not appear in output');
  assert.ok(html.includes('&lt;script&gt;'), 'script text must be escaped');
  assert.ok(html.includes('alert(1)'), 'text content must be preserved as escaped text');
  assert.ok(html.includes('<p class="ai-paragraph">'));
});

test('renderAssistantMarkdown blocks javascript: and data: URLs', () => {
  const js = renderAssistantMarkdown('[click](javascript:alert(1))');
  assert.ok(js.includes('href="#"'), 'javascript: URLs must be blocked');
  assert.ok(!js.includes('javascript:'), 'javascript: must not appear in href');
  const data = renderAssistantMarkdown('[click](data:text/html,<html>)');
  assert.ok(data.includes('href="#"'), 'data: URLs must be blocked');
});

test('renderAssistantMarkdown escapes ampersands and angle brackets in plain text', () => {
  const html = renderAssistantMarkdown('Price < $100 & stock > 0');
  assert.ok(html.includes('&lt;'), '< must be escaped');
  assert.ok(html.includes('&gt;'), '> must be escaped');
  assert.ok(html.includes('&amp;'), '& must be escaped');
});
