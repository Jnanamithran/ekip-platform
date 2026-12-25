const INLINE_MARKDOWN_TOKEN = /(\*\*[^*]+\*\*|`[^`]+`|\*[^*]+\*|\[SOURCE \d+\]|\[S\d+\]|\[\d+\])/gi;

export function parseAnswerMarkdown(answer) {
  const blocks = [];
  let currentList = null;

  for (const line of (answer || "").split(/\r?\n/)) {
    const heading = line.match(/^\s*(#{1,4})\s+(.+)$/);
    if (heading) {
      currentList = null;
      blocks.push({ type: "heading", level: heading[1].length, text: heading[2].trim() });
      continue;
    }

    const item = line.match(/^\s*[-*]\s+(.+)$/);
    if (item) {
      if (!currentList) {
        currentList = { type: "list", items: [] };
        blocks.push(currentList);
      }
      currentList.items.push(item[1]);
      continue;
    }

    currentList = null;
    if (line.trim()) blocks.push({ type: "paragraph", text: line });
  }

  return blocks;
}

export function parseAnswerInline(text) {
  const parts = [];
  for (const part of text.split(INLINE_MARKDOWN_TOKEN)) {
    if (/^\*\*[^*]+\*\*$/.test(part)) {
      parts.push({ type: "strong", text: part.slice(2, -2) });
    } else if (/^`[^`]+`$/.test(part)) {
      parts.push({ type: "code", text: part.slice(1, -1) });
    } else if (/^\*[^*]+\*$/.test(part)) {
      parts.push({ type: "em", text: part.slice(1, -1) });
    } else if (/^\[SOURCE \d+\]$|^\[S\d+\]$|^\[\d+\]$/i.test(part)) {
      parts.push({ type: "citation", text: part });
    } else if (part) {
      parts.push({ type: "text", text: part });
    }
  }
  return parts;
}
