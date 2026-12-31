/**
 * Converts Atlassian Document Format to plain text, keeping list items on their own lines.
 */
export function adfToText(value: unknown): string {
  if (typeof value === 'string') return value;
  if (!value || typeof value !== 'object') return '';
  return renderBlock(value).replace(/\n{3,}/g, '\n\n').trim();
}

const INLINE_CONTAINERS = new Set(['paragraph', 'heading', 'codeBlock']);

function renderInline(node: any): string {
  switch (node?.type) {
    case 'text':
      return node.text || '';
    case 'hardBreak':
      return '\n';
    case 'mention':
    case 'emoji':
    case 'status':
      return node.attrs?.text || node.attrs?.shortName || '';
    case 'inlineCard':
      return node.attrs?.url || '';
    case 'date': {
      const time = Number(node.attrs?.timestamp);
      return Number.isFinite(time) ? new Date(time).toISOString().slice(0, 10) : '';
    }
    default:
      return (node?.content || []).map(renderInline).join('');
  }
}

function renderBlock(node: any): string {
  const children: any[] = Array.isArray(node?.content) ? node.content : [];

  if (INLINE_CONTAINERS.has(node?.type)) return children.map(renderInline).join('');

  switch (node?.type) {
    case 'orderedList': {
      const start = Number(node.attrs?.order ?? 1);
      return children.map((item, i) => renderListItem(item, `${start + i}. `)).join('\n');
    }
    case 'bulletList':
      return children.map((item) => renderListItem(item, '- ')).join('\n');
    case 'taskList':
      return children.map((item) => `- ${renderInline(item)}`).join('\n');
    case 'tableRow':
      return children.map((cell) => renderBlock(cell).replace(/\s*\n\s*/g, ' ')).join(' | ');
    case 'text':
    case 'hardBreak':
    case 'inlineCard':
      return renderInline(node);
    default:
      return children.map(renderBlock).filter((text) => text.length > 0).join('\n');
  }
}

function renderListItem(item: any, marker: string): string {
  return marker + renderBlock(item).replace(/\n/g, '\n  ');
}
