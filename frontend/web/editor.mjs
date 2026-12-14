// Code editor: CodeMirror 6 with a dark theme, C++/Python/JSON/Markdown modes,
// and highlighting for the Arduino API. One EditorState per file, so each
// file keeps its own undo history and cursor.

import { EditorView, basicSetup } from 'codemirror';
import { EditorState, Prec } from '@codemirror/state';
import { keymap, ViewPlugin, Decoration, MatchDecorator, lineNumbers } from '@codemirror/view';
import { indentWithTab } from '@codemirror/commands';
import { HighlightStyle, syntaxHighlighting, syntaxTree, indentUnit } from '@codemirror/language';
import { cpp } from '@codemirror/lang-cpp';
import { json } from '@codemirror/lang-json';
import { markdown } from '@codemirror/lang-markdown';
import { python } from '@codemirror/lang-python';
import { tags as t } from '@lezer/highlight';

const MONO = 'Consolas, "Cascadia Mono", "Droid Sans Mono", "DejaVu Sans Mono", monospace';

const theme = EditorView.theme({
  '&': { color: '#d4d4d4', backgroundColor: '#1e1e1e', height: '100%', fontSize: '16px' },
  '.cm-scroller': { fontFamily: MONO, lineHeight: '23.5px' },
  '.cm-content': { caretColor: '#aeafad', padding: '2px 0 40vh' },
  '&.cm-focused .cm-cursor': { borderLeftColor: '#aeafad', borderLeftWidth: '2px' },
  '&.cm-focused': { outline: 'none' },
  '.cm-gutters': { backgroundColor: '#1e1e1e', color: '#858585', border: 'none' },
  '.cm-lineNumbers .cm-gutterElement': { minWidth: '52px', padding: '0 20px 0 8px' },
  '.cm-activeLineGutter': { backgroundColor: 'transparent', color: '#c6c6c6' },
  '.cm-activeLine': { backgroundColor: 'transparent', boxShadow: 'inset 0 0 0 1px #2f2f2f' },
  '.cm-selectionBackground, &.cm-focused .cm-selectionBackground, .cm-content ::selection': { backgroundColor: '#264f78 !important' },
  '.cm-selectionMatch': { backgroundColor: '#3a3d41' },
  '.cm-matchingBracket, &.cm-focused .cm-matchingBracket': { backgroundColor: 'transparent', outline: '1px solid #888' },
  '.cm-foldGutter .cm-gutterElement': { color: '#c5c5c5', padding: '0 4px' },
  '.cm-foldPlaceholder': { backgroundColor: '#3a3d41', border: 'none', color: '#bbb' },
  '.cm-tooltip': { backgroundColor: '#252526', color: '#ccc', border: '1px solid #454545' },
  '.cm-tooltip-autocomplete > ul > li[aria-selected]': { backgroundColor: '#04395e', color: '#fff' },
  '.cm-panels': { backgroundColor: '#252526', color: '#ccc' },
  '.cm-searchMatch': { backgroundColor: '#623315' },
  '.cm-arduino-object': { color: '#f28b82' },
  '.cm-arduino-function': { color: '#dcdcaa' },
  '.cm-arduino-constant': { color: '#4fc1ff' },
}, { dark: true });

const colors = HighlightStyle.define([
  { tag: [t.keyword, t.controlKeyword, t.operatorKeyword, t.definitionKeyword, t.modifier, t.processingInstruction,
    t.typeName, t.standard(t.typeName), t.bool, t.null, t.self], color: '#569cd6' },
  { tag: [t.string, t.special(t.string), t.character], color: '#ce9178' },
  { tag: [t.number, t.integer, t.float], color: '#b5cea8' },
  { tag: [t.comment, t.lineComment, t.blockComment, t.docComment], color: '#8f8f8f' },
  { tag: [t.function(t.variableName), t.function(t.definition(t.variableName)), t.function(t.propertyName)], color: '#dcdcaa' },
  { tag: t.brace, color: '#ffd700' },
  { tag: t.propertyName, color: '#9cdcfe' },
  { tag: t.heading, color: '#569cd6', fontWeight: 'bold' },
  { tag: t.strong, fontWeight: 'bold' },
  { tag: t.emphasis, fontStyle: 'italic' },
  { tag: [t.link, t.url], color: '#3794ff' },
  { tag: t.monospace, color: '#ce9178' },
  { tag: t.invalid, color: '#f44747' },
]);

// Arduino API names, coloured outside comments and strings.
const ARDUINO_OBJECTS = 'Serial|Serial1|Serial2|Serial3|Wire|SPI|EEPROM|String';
const ARDUINO_FUNCTIONS = 'pinMode|digitalWrite|digitalRead|analogRead|analogWrite|analogReference|delay|delayMicroseconds|millis|micros|'
  + 'tone|noTone|shiftOut|shiftIn|pulseIn|random|randomSeed|map|constrain|attachInterrupt|detachInterrupt|interrupts|noInterrupts|'
  + 'bitRead|bitWrite|bitSet|bitClear|abs|min|max|sq|sqrt|begin|end|print|println|write|read|available|peek|flush|setup|loop';
const ARDUINO_CONSTANTS = 'HIGH|LOW|INPUT|OUTPUT|INPUT_PULLUP|LED_BUILTIN|MSBFIRST|LSBFIRST|CHANGE|RISING|FALLING|A[0-7]|true|false';
const arduinoPattern = new RegExp(`\\b(?:(${ARDUINO_OBJECTS})|(${ARDUINO_FUNCTIONS})|(${ARDUINO_CONSTANTS}))\\b`, 'g');
const marks = {
  object: Decoration.mark({ class: 'cm-arduino-object' }),
  function: Decoration.mark({ class: 'cm-arduino-function' }),
  constant: Decoration.mark({ class: 'cm-arduino-constant' }),
};
const arduinoDecorator = new MatchDecorator({
  regexp: arduinoPattern,
  decorate: (add, from, to, match, view) => {
    const node = syntaxTree(view.state).resolveInner(from, 1);
    if (/Comment|String|Char/.test(node.name) || /Comment|String/.test(node.parent?.name ?? '')) return;
    add(from, to, match[1] ? marks.object : match[2] ? marks.function : marks.constant);
  },
});
const arduinoHighlight = ViewPlugin.fromClass(class {
  constructor(view) { this.decorations = arduinoDecorator.createDeco(view); }
  update(update) { this.decorations = arduinoDecorator.updateDeco(update, this.decorations); }
}, { decorations: (v) => v.decorations });

function languageFor(name) {
  if (name.endsWith('.json')) return [json()];
  if (name.endsWith('.md')) return [markdown()];
  if (name.endsWith('.py')) return [python(), Prec.high(indentUnit.of('    '))];   // MicroPython: 4-space indents (PEP 8)
  return [cpp(), arduinoHighlight];
}

export class CodeEditor {
  constructor(parent, { onChange, onRun, onSave }) {
    this.states = new Map();
    this.current = null;
    this.onChange = onChange;
    this.shortcuts = Prec.highest(keymap.of([
      { key: 'Mod-Enter', run: () => { onRun(); return true; } },
      { key: 'Mod-s', run: () => { onSave(); return true; }, preventDefault: true },
    ]));
    this.view = new EditorView({ parent, state: EditorState.create({ doc: '' }) });
  }

  makeState(name, text) {
    return EditorState.create({
      doc: text,
      extensions: [
        this.shortcuts,
        basicSetup,
        keymap.of([indentWithTab]),
        indentUnit.of('  '),
        EditorState.tabSize.of(2),
        theme,
        syntaxHighlighting(colors),
        ...languageFor(name),
        EditorView.updateListener.of((update) => {
          if (update.docChanged && this.current === name) this.onChange(name, update.state.doc.toString());
        }),
      ],
    });
  }

  // Load a project's files; previous files and their histories are dropped.
  load(files) {
    this.states.clear();
    for (const [name, text] of Object.entries(files)) this.states.set(name, this.makeState(name, text));
    this.current = null;
  }

  show(name) {
    if (this.current) this.states.set(this.current, this.view.state);
    this.current = name;
    this.view.setState(this.states.get(name));
    this.view.scrollDOM.scrollTop = 0;
  }

  // Replace a file's text from outside the editor (e.g. canvas edits to diagram.json).
  setText(name, text) {
    if (name === this.current) {
      const doc = this.view.state.doc.toString();
      if (doc !== text) this.view.dispatch({ changes: { from: 0, to: doc.length, insert: text } });
    } else {
      this.states.set(name, this.makeState(name, text));
    }
  }

  focus() {
    this.view.focus();
  }
}

// ---- read-only code preview (the blocks editor's Code Panel): light theme

const lightTheme = EditorView.theme({
  '&': { color: '#1f1f1f', backgroundColor: '#ffffff', height: '100%', fontSize: '14px' },
  '.cm-scroller': { fontFamily: MONO, lineHeight: '21px' },
  '.cm-content': { padding: '6px 0 30vh' },
  '&.cm-focused': { outline: 'none' },
  '.cm-gutters': { backgroundColor: '#ffffff', color: '#9a9a9a', border: 'none' },
  '.cm-lineNumbers .cm-gutterElement': { minWidth: '36px', padding: '0 12px 0 6px' },
  '.cm-selectionBackground, &.cm-focused .cm-selectionBackground, .cm-content ::selection': { backgroundColor: '#cfe3ff !important' },
  '.cm-arduino-object': { color: '#b5371f' },
  '.cm-arduino-function': { color: '#795e26' },
  '.cm-arduino-constant': { color: '#0070c1' },
}, { dark: false });

const lightColors = HighlightStyle.define([
  { tag: [t.keyword, t.controlKeyword, t.operatorKeyword, t.definitionKeyword, t.modifier, t.processingInstruction,
    t.typeName, t.standard(t.typeName), t.bool, t.null, t.self], color: '#0000ff' },
  { tag: [t.string, t.special(t.string), t.character], color: '#a31515' },
  { tag: [t.number, t.integer, t.float], color: '#098658' },
  { tag: [t.comment, t.lineComment, t.blockComment, t.docComment], color: '#008000', fontStyle: 'italic' },
  { tag: [t.function(t.variableName), t.function(t.definition(t.variableName)), t.function(t.propertyName)], color: '#795e26' },
  { tag: t.propertyName, color: '#001080' },
]);

export function createCodeView(parent) {
  const view = new EditorView({
    parent,
    state: EditorState.create({
      doc: '',
      extensions: [lineNumbers(), EditorState.readOnly.of(true), EditorView.editable.of(false), lightTheme,
        syntaxHighlighting(lightColors), cpp(), arduinoHighlight, EditorState.tabSize.of(2)],
    }),
  });
  return {
    setText(text) {
      const doc = view.state.doc.toString();
      if (doc !== text) view.dispatch({ changes: { from: 0, to: doc.length, insert: text } });
    },
    text: () => view.state.doc.toString(),
  };
}
