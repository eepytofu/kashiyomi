// Everything that knows the shape of NCM's lyric DOM: how to find lines, how
// to read the text a line came from, how to record that we handled it, and
// how to see the player's own translation row.

import type { TranslationMeta } from "../engine/aiTranslation.ts";
import type { CjkDocumentBranch, LineTranslationState } from "../engine/cjk.ts";
import { hasHan, hasKana } from "../engine/kana.ts";
import { scriptForFont, type ScriptLang } from "../engine/scriptLang.ts";
import { MARK_ATTR, ROW_CLASS, SRC_ATTR } from "./render.ts";
const LYRIC_ROOTS = ["ul.lyric", 'ul[class*="lyric"]', ".lyric-scroll"];
const LYRIC_ROOT_SELECTOR = LYRIC_ROOTS.join(", ");
const annotatedChildren = new WeakMap<HTMLElement, readonly ChildNode[]>();

export function inLyricRoot(element: Element): boolean {
  return element.closest(LYRIC_ROOT_SELECTOR) !== null;
}

function annotationChildren(el: HTMLElement): ChildNode[] {
  return Array.from(el.childNodes).filter((node) => !isTranslationRow(node));
}

function isTranslationRow(node: Node): boolean {
  return node.nodeType === 1 && (node as Element).classList.contains("kashiyomi-tx");
}

function stillOwnsLine(el: HTMLElement): boolean {
  const previous = annotatedChildren.get(el);
  if (!previous) return false;
  let i = 0;
  for (const node of el.childNodes) {
    if (!isTranslationRow(node) && previous[i++] !== node) return false;
  }
  return i === previous.length;
}

export function findLineElements(): HTMLElement[] {
  for (const [index, root] of LYRIC_ROOTS.entries()) {
    const matches = document.querySelectorAll<HTMLElement>(index === 2 ? `${root} p` : `${root} li p`);
    if (matches.length >= 2) return [...matches];
  }
  return [];
}

/** Ignore playback progress, highlight classes, and every other non-lyric change. */
export function lyricsChanged(records: readonly MutationRecord[]): boolean {
  return records.some(({ target, addedNodes, removedNodes }) => {
    const element = target.nodeType === 1 ? target as Element : target.parentElement;
    const root = element?.closest(LYRIC_ROOT_SELECTOR);
    if (root && element?.closest("p")) return true;
    const selector = root ? "p" : LYRIC_ROOT_SELECTOR;
    for (const nodes of [addedNodes, removedNodes]) {
      for (const node of nodes) {
        if (node.nodeType !== 1) continue;
        const child = node as Element;
        if (child.matches(selector) || child.querySelector(selector)) return true;
      }
    }
    return false;
  });
}

// Title and artist from the lyric page header (NCM 3.1.42 test ids). Either may
// be missing; the translation prompt then simply leaves it out.
export function readTrackMeta(): TranslationMeta {
  const titleOf = (selector: string): string | undefined =>
    document.querySelector<HTMLElement>(selector)?.title.trim() || undefined;
  return {
    title: titleOf('[data-testid="tid_tracktitle_container"] .title[title]'),
    artist: titleOf('[data-testid="tid_tracktitle_artist"] [title]'),
  };
}

// Reads the line's text with our own markup (reading rows, rt readings)
// stripped, so an annotated element compares equal to what we rendered and a
// recycled element compares as fresh text.
function renderedText(el: HTMLElement): string {
  if (!el.querySelector(`.${ROW_CLASS}, ruby.kashiyomi-ruby`)) {
    return (el.textContent ?? "").trim();
  }
  // Skip the annotation subtrees without cloning all their nodes.
  const walker = el.ownerDocument.createTreeWalker(el, 5, {
    acceptNode(node) {
      if (node.nodeType === 3) return 1;
      return (node as Element).matches(`.${ROW_CLASS}, rt`) ? 2 : 3;
    },
  });
  let text = "";
  while (walker.nextNode()) text += walker.currentNode.nodeValue;
  return text.trim();
}

/**
 * The lyric text as NetEase provided it. For a line we already annotated, that's the remembered
 * source, because reading repaired characters back could permanently change how the line is
 * classified.
 */
export function sourceText(el: HTMLElement): string {
  const rendered = renderedText(el);
  const remembered = el.getAttribute(SRC_ATTR);
  if (remembered !== null && el.getAttribute(MARK_ATTR) === rendered && stillOwnsLine(el)) return remembered;
  return rendered;
}

/**
 * Record that a line has been handled: what is on screen now, and the source
 * it came from.
 */
export function markAnnotated(el: HTMLElement, source: string, rendered = source): void {
  el.setAttribute(MARK_ATTR, rendered);
  el.setAttribute(SRC_ATTR, source);
  annotatedChildren.set(el, annotationChildren(el));
}

/** True when the line is already annotated from exactly this source text. */
export function isAnnotatedFrom(el: HTMLElement, source: string): boolean {
  return el.getAttribute(SRC_ATTR) === source && el.hasAttribute(MARK_ATTR) && stillOwnsLine(el);
}

export function clearAnnotation(el: HTMLElement): void {
  const source = el.getAttribute(SRC_ATTR);
  if (source !== null && stillOwnsLine(el) && renderedText(el) === el.getAttribute(MARK_ATTR)) {
    if (source !== el.getAttribute(MARK_ATTR) || el.querySelector(`.${ROW_CLASS}, ruby.kashiyomi-ruby`)) {
      el.textContent = source;
    }
  } else if (source !== null) {
    for (const row of el.querySelectorAll(`.${ROW_CLASS}`)) row.remove();
    for (const ruby of el.querySelectorAll("ruby.kashiyomi-ruby")) {
      ruby.querySelector("rt")?.remove();
      ruby.replaceWith(...ruby.childNodes);
    }
  }
  annotatedChildren.delete(el);
  el.removeAttribute(MARK_ATTR);
  el.removeAttribute(SRC_ATTR);
}

/**
 * Undo every annotation on the page, putting the lyric NetEase supplied back
 * on screen first.
 */
export function clearAnnotations(): void {
  for (const el of document.querySelectorAll<HTMLElement>(`[${MARK_ATTR}]`)) {
    clearAnnotation(el);
  }
}

/**
 * Only the first `<p>` in a lyric entry is the lyric. NCM renders its
 * translation (译) and its own romanization (音) as additional `<p>` siblings
 * after it.
 */
export function isOriginalLyricElement(el: HTMLElement): boolean {
  let sibling = el.previousElementSibling;
  while (sibling) {
    if (sibling.tagName === "P") return false;
    sibling = sibling.previousElementSibling;
  }
  return true;
}

/**
 * Tag a line we are not going to annotate with the script it is written in, so
 * the Japanese/Chinese font settings still reach it. Routing normally does
 * this; lines we skip never get routed.
 */
export function applyScriptFont(
  el: HTMLElement,
  text: string,
  branch?: CjkDocumentBranch,
): void {
  const lang = scriptForFont(text, branchScript(branch));
  if (lang !== undefined) el.setAttribute("lang", lang);
}

/** The routing branch as a font tag. Two vocabularies for the same two languages. */
function branchScript(branch: CjkDocumentBranch): ScriptLang {
  if (branch === "japanese") return "ja";
  if (branch === "chinese") return "zh";
  return undefined;
}

export function hasProviderTranslationSibling(el: HTMLElement): boolean {
  let sibling = el.nextElementSibling;
  while (sibling) {
    if (sibling.tagName === "P") {
      const text = (sibling.textContent ?? "").trim();
      if (hasHan(text) && !hasKana(text)) return true;
    }
    sibling = sibling.nextElementSibling;
  }
  return false;
}

/**
 * Whether NetEase is showing its own Chinese translation for this line.
 * Only meaningful when the song carries translations at all, which the
 * document context decides.
 */
export function translationStateFor(el: HTMLElement): LineTranslationState {
  return hasProviderTranslationSibling(el) ? "translated" : "untranslated";
}
