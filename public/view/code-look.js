// @ts-check
// How code looks in CodeMirror: in the viewer's own colours, by its light or dark theme. The file being edited (code-editor.js) and
// the two versions of a changed one (diff-editor.js) look alike.
import { HighlightStyle, syntaxHighlighting } from '@codemirror/language';
import { EditorView } from '@codemirror/view';
import { tags } from '@lezer/highlight';

/** The viewer's code colours — the ones its highlighted code blocks have — by tag. */
const viewerHighlight = HighlightStyle.define([
  { tag: [tags.keyword, tags.controlKeyword, tags.moduleKeyword, tags.operatorKeyword, tags.definitionKeyword, tags.modifier], color: 'var(--hl-keyword)' },
  { tag: [tags.string, tags.special(tags.string), tags.regexp, tags.character], color: 'var(--hl-string)' },
  { tag: [tags.comment, tags.lineComment, tags.blockComment, tags.docComment], color: 'var(--hl-comment)', fontStyle: 'italic' },
  { tag: [tags.number, tags.bool, tags.null, tags.atom, tags.propertyName, tags.attributeName], color: 'var(--hl-number)' },
  { tag: [tags.function(tags.variableName), tags.function(tags.propertyName), tags.heading, tags.className, tags.definition(tags.typeName)], color: 'var(--hl-title)' },
  { tag: [tags.typeName, tags.standard(tags.variableName), tags.self, tags.namespace], color: 'var(--hl-type)' },
  { tag: [tags.tagName, tags.angleBracket], color: 'var(--hl-tag)' },
  { tag: tags.inserted, backgroundColor: 'var(--diff-add)' },
  { tag: tags.deleted, backgroundColor: 'var(--diff-del)' },
  { tag: tags.strong, fontWeight: 'bold' },
  { tag: tags.emphasis, fontStyle: 'italic' },
  { tag: tags.link, textDecoration: 'underline' },
  { tag: tags.invalid, color: 'var(--danger)' },
]);

/** The editor in the viewer's colours: they follow its theme, light or dark, by its CSS variables. */
const viewerTheme = EditorView.theme({
  '&': { height: '100%', backgroundColor: 'var(--bg-code)', color: 'var(--text)', fontSize: '13px' },
  '.cm-scroller': { fontFamily: 'var(--font-mono)', lineHeight: '1.55' },
  '.cm-content': { caretColor: 'var(--text)' },
  '.cm-cursor, .cm-dropCursor': { borderLeftColor: 'var(--text)' },
  '.cm-gutters': { backgroundColor: 'var(--bg-code-bar)', color: 'var(--text-4)', borderRight: '1px solid var(--border)' },
  '.cm-activeLine': { backgroundColor: 'var(--bg-hover)' },
  '.cm-activeLineGutter': { backgroundColor: 'var(--bg-selected)', color: 'var(--text-2)' },
  '&.cm-focused .cm-selectionBackground, .cm-selectionBackground, ::selection': { backgroundColor: 'color-mix(in srgb, var(--accent) 28%, transparent)' },
  '.cm-selectionMatch': { backgroundColor: 'color-mix(in srgb, var(--accent) 14%, transparent)' },
  '&.cm-focused .cm-matchingBracket': { backgroundColor: 'color-mix(in srgb, var(--accent) 22%, transparent)', outline: 'none' },
  '.cm-searchMatch': { backgroundColor: 'color-mix(in srgb, var(--warning) 25%, transparent)' },
  '.cm-searchMatch.cm-searchMatch-selected': { backgroundColor: 'color-mix(in srgb, var(--accent) 35%, transparent)' },
  '.cm-panels': { backgroundColor: 'var(--bg-elev)', color: 'var(--text)' },
  '.cm-panels-top': { borderBottom: '1px solid var(--border)' },
  '.cm-panels-bottom': { borderTop: '1px solid var(--border)' },
  '.cm-panels input, .cm-panels button': { fontSize: '14px' },
  // CodeMirror's own are light in a dark theme as well: it is not told which one there is
  '.cm-textfield': { padding: '3px 8px', border: '1px solid var(--border-strong)', borderRadius: '6px', backgroundColor: 'var(--bg)', color: 'var(--text)' },
  '.cm-button': { padding: '3px 10px', border: '1px solid var(--border-strong)', borderRadius: '6px', backgroundColor: 'var(--bg-bubble)', backgroundImage: 'none', color: 'var(--text)' },
  '.cm-tooltip': { backgroundColor: 'var(--bg-elev)', color: 'var(--text)', border: '1px solid var(--border-strong)' },
  '.cm-tooltip-autocomplete ul li[aria-selected]': { backgroundColor: 'var(--bg-selected)', color: 'var(--text)' },
  '.cm-foldPlaceholder': { backgroundColor: 'var(--bg-bubble)', border: 'none', color: 'var(--text-3)' },
});

export const codeLook = [syntaxHighlighting(viewerHighlight), viewerTheme];
