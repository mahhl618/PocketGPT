export interface ExtractedSelection {
  text: string;
  messageId: string | null;
  role: 'user' | 'assistant' | null;
  rect: DOMRect;
}

export function isTouchMobileViewport(): boolean {
  if (typeof window === 'undefined') return false;
  if (window.innerWidth < 768) return true;
  try {
    return window.matchMedia('(pointer: coarse)').matches;
  } catch {
    return false;
  }
}

function getElementFromNode(node: Node | null): Element | null {
  if (!node) return null;
  return node.nodeType === Node.ELEMENT_NODE ? (node as Element) : node.parentElement;
}

/**
 * Extract selected text cleanly from either user or assistant messages,
 * turning any KaTeX DOM formula nodes back into lossless LaTeX ($...$ / $$...$$)!
 */
export function extractCleanSelectionFromWindow(): ExtractedSelection | null {
  if (typeof window === 'undefined') return null;
  const sel = window.getSelection();
  if (!sel || sel.isCollapsed || sel.rangeCount === 0) return null;

  const activeEl = document.activeElement;
  if (
    activeEl &&
    (activeEl.tagName === 'INPUT' ||
      activeEl.tagName === 'TEXTAREA' ||
      (activeEl instanceof HTMLElement && activeEl.isContentEditable))
  ) {
    return null;
  }

  const range = sel.getRangeAt(0);
  const ancestorEl =
    getElementFromNode(range.commonAncestorContainer) || getElementFromNode(sel.anchorNode);
  const quotable = ancestorEl?.closest('[data-quotable-msg="true"]');
  if (!quotable) return null;

  const messageId = quotable.getAttribute('data-msg-id') || null;
  const roleAttr = quotable.getAttribute('data-msg-role');
  const role: 'user' | 'assistant' | null =
    roleAttr === 'user' || roleAttr === 'assistant' ? roleAttr : null;

  // Clone range and expand cleanly to include whole KaTeX formula boundaries
  const clonedRange = range.cloneRange();
  try {
    const startKatex = getElementFromNode(range.startContainer)?.closest(
      '.katex-display, .katex'
    );
    if (startKatex) {
      clonedRange.setStartBefore(startKatex);
    }
    const endKatex = getElementFromNode(range.endContainer)?.closest('.katex-display, .katex');
    if (endKatex) {
      clonedRange.setEndAfter(endKatex);
    }
  } catch {
    // Non-fatal: fall back to original range bounds
  }

  let extracted = '';
  try {
    const frag = clonedRange.cloneContents();

    // Replace KaTeX rendered nodes with clean LaTeX source from <annotation encoding="application/x-tex">
    const displayMathNodes = Array.from(frag.querySelectorAll('.katex-display'));
    for (const node of displayMathNodes) {
      const tex = node.querySelector('annotation[encoding="application/x-tex"]')?.textContent?.trim();
      if (tex) {
        node.replaceWith(document.createTextNode(`\n$$${tex}$$\n`));
      }
    }

    const inlineMathNodes = Array.from(frag.querySelectorAll('.katex'));
    for (const node of inlineMathNodes) {
      if (node.closest('.katex-display')) continue;
      const tex = node.querySelector('annotation[encoding="application/x-tex"]')?.textContent?.trim();
      if (tex) {
        node.replaceWith(document.createTextNode(`$${tex}$`));
      }
    }

    // Remove any orphaned duplicate mathml/katex-html spans if selection sliced halfway through
    for (const orphan of Array.from(frag.querySelectorAll('.katex-mathml, .katex-html'))) {
      if (!orphan.querySelector('annotation[encoding="application/x-tex"]')) {
        orphan.remove();
      } else {
        const tex = orphan
          .querySelector('annotation[encoding="application/x-tex"]')
          ?.textContent?.trim();
        if (tex) {
          orphan.replaceWith(document.createTextNode(`$${tex}$`));
        } else {
          orphan.remove();
        }
      }
    }

    // Preserve clean line breaks for blocks
    for (const br of Array.from(frag.querySelectorAll('br'))) {
      br.replaceWith(document.createTextNode('\n'));
    }
    for (const blk of Array.from(frag.querySelectorAll('p, div, li, pre, h1, h2, h3, h4, tr'))) {
      blk.appendChild(document.createTextNode('\n'));
    }

    extracted = (frag.textContent || '')
      .replace(/\r\n/g, '\n')
      .replace(/[ \t]+\n/g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  } catch {
    extracted = sel.toString().trim();
  }

  if (!extracted) {
    extracted = sel.toString().trim();
  }
  if (extracted.length < 1) return null;
  if (extracted.length > 1800) {
    extracted = `${extracted.slice(0, 1800)}…`;
  }

  const rect = range.getBoundingClientRect();
  return { text: extracted, messageId, role, rect };
}

/**
 * Cleanly condense a full message into a crisp 1-tap quote snippet (great for mobile!).
 */
export function summarizeMessageForQuickQuote(content: string, maxLen = 320): string {
  const cleaned = String(content || '')
    .replace(/```(?:openui|openui-lang|ui)[\s\S]*?```/gi, '[交互组件]')
    .replace(/```(?:sandbox|html-sandbox|svg-sandbox)[\s\S]*?```/gi, '[交互演示]')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  if (!cleaned) return '';
  if (cleaned.length <= maxLen) return cleaned;
  const slice = cleaned.slice(0, maxLen);
  const lastBreak = Math.max(slice.lastIndexOf('\n'), slice.lastIndexOf('。'), slice.lastIndexOf('；'));
  if (lastBreak > maxLen * 0.6) {
    return `${slice.slice(0, lastBreak + 1).trim()}…`;
  }
  return `${slice.trim()}…`;
}
