import React from 'react';
import { ExternalLink } from 'lucide-react';
import { resolveDocIdFromCitation } from '../lib/corpusCatalog';

/** Normalizes run-on inline numbered lists and bold answer conclusions into clean Markdown lines. */
function normalizeMarkdownLayout(raw: string): string {
  return raw
    .replace(/\r\n/g, '\n')
    .replace(/([^\n])\s+(\*\*(?:Answer|Summary|Total|Takeaway):)/gi, '$1\n\n$2')
    .replace(/([a-zA-Z):])\s+(?=\d{1,2}\.\s+[A-Z*])/g, '$1\n');
}

const renderInline = (
  text: string,
  onJump?: (docId: string, page: number, title?: string) => void,
) => {
  const parts = text.split(
    /(\*\*.*?\*\*|`[^`]+`|\[(?:Source:\s*)?[^\]]+?,\s*(?:Page|P\.?)\s*\d+\])/g,
  );
  return parts.map((part, idx) => {
    if (part.startsWith('**') && part.endsWith('**')) {
      return (
        <strong key={idx} className="inline-em">
          {part.slice(2, -2)}
        </strong>
      );
    }
    if (part.startsWith('`') && part.endsWith('`') && part.length > 2) {
      return (
        <code key={idx} className="mono-badge">
          {part.slice(1, -1)}
        </code>
      );
    }
    const cit = part.match(/\[(?:Source:\s*)?([^,\]]+?),\s*(?:Page|P\.?)\s*(\d+)\]/i);
    if (cit && onJump) {
      const rawName = cit[1].trim();
      const pageNum = parseInt(cit[2], 10);
      const docId = resolveDocIdFromCitation(rawName);
      return (
        <button
          key={idx}
          type="button"
          className="inline-citation-chip"
          onClick={() => onJump(docId, pageNum, rawName)}
          title={`View ${rawName}, Page ${pageNum}`}
        >
          <span>P.{pageNum}</span>
          <ExternalLink size={10} aria-hidden="true" />
        </button>
      );
    }
    return part;
  });
};

export const EditorialMarkdown: React.FC<{
  text: string;
  onJump?: (docId: string, page: number, title?: string) => void;
}> = ({ text, onJump }) => {
  if (!text) return null;

  const lines = normalizeMarkdownLayout(text).split('\n');
  const elements: React.ReactNode[] = [];
  let idx = 0;

  while (idx < lines.length) {
    const raw = lines[idx];
    const trimmed = raw.trim();

    if (!trimmed) {
      idx += 1;
      continue;
    }

    // 1. Headings (#, ##, ###)
    const hMatch = trimmed.match(/^(#{1,4})\s+(.+)$/);
    if (hMatch) {
      const level = hMatch[1].length;
      const content = renderInline(hMatch[2], onJump);
      elements.push(
        level <= 2 ? (
          <h3 key={`h-${idx}`} className="editorial-h2">
            {content}
          </h3>
        ) : (
          <h4 key={`h-${idx}`} className="editorial-h3">
            {content}
          </h4>
        ),
      );
      idx += 1;
      continue;
    }

    // 2. Markdown Table (at least 2 pipe lines)
    if (trimmed.includes('|') && idx + 1 < lines.length && lines[idx + 1].trim().includes('|')) {
      const tableLines: string[] = [];
      while (idx < lines.length && lines[idx].trim().includes('|')) {
        tableLines.push(lines[idx].trim());
        idx += 1;
      }
      const hasSep = tableLines.length > 1 && tableLines[1].includes('---');
      const dataLines = hasSep ? tableLines.slice(2) : tableLines.slice(1);
      const parseRow = (row: string) =>
        row
          .split('|')
          .map((c) => c.trim())
          .filter((_, i, arr) => i > 0 && i < arr.length - (row.trim().endsWith('|') ? 1 : 0));
      const headers = parseRow(tableLines[0]);
      elements.push(
        <div key={`tbl-${idx}`} className="table-wrap">
          <table className="forensic-table">
            <thead>
              <tr>
                {headers.map((h, i) => (
                  <th key={i}>{renderInline(h, onJump)}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {dataLines.map((row, rIdx) => (
                <tr key={rIdx}>
                  {parseRow(row).map((cell, cIdx) => (
                    <td key={cIdx}>{renderInline(cell, onJump)}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>,
      );
      continue;
    }

    // 3. Bullet or Numbered List
    if (/^(?:[-*•]|\d+\.)\s+/.test(trimmed)) {
      const isOrdered = /^\d+\.\s+/.test(trimmed);
      const listItems: string[] = [];
      while (idx < lines.length) {
        const lt = lines[idx].trim();
        if (/^(?:[-*•]|\d+\.)\s+/.test(lt)) {
          listItems.push(lt.replace(/^(?:[-*•]|\d+\.)\s+/, '').trim());
          idx += 1;
        } else if (lt && !/^#{1,4}\s+/.test(lt) && !lt.includes('|') && listItems.length > 0) {
          listItems[listItems.length - 1] += ` ${lt}`;
          idx += 1;
        } else {
          break;
        }
      }
      const ListTag = isOrdered ? 'ol' : 'ul';
      elements.push(
        <ListTag key={`list-${idx}`} className="prose-list">
          {listItems.map((item, iIdx) => (
            <li key={iIdx}>{renderInline(item, onJump)}</li>
          ))}
        </ListTag>,
      );
      continue;
    }

    // 4. Paragraph lines until blank / heading / table / list
    const paraLines: string[] = [];
    while (idx < lines.length) {
      const pt = lines[idx].trim();
      if (!pt || /^#{1,4}\s+/.test(pt) || /^(?:[-*•]|\d+\.)\s+/.test(pt) || pt.includes('|')) {
        break;
      }
      paraLines.push(pt);
      idx += 1;
    }
    elements.push(
      <p key={`p-${idx}`} className="prose-para">
        {renderInline(paraLines.join(' '), onJump)}
      </p>,
    );
  }

  return <div className="editorial-prose">{elements}</div>;
};
