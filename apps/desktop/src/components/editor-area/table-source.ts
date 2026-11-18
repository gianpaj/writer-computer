import {
  ChangeSet,
  countColumn,
  EditorState,
  Prec,
  type ChangeSpec,
  type Text,
} from "@codemirror/state";
import { ensureSyntaxTree, syntaxTree } from "@codemirror/language";
import { keymap, type Command } from "@codemirror/view";
import type { SyntaxNode } from "@lezer/common";
import { TAB_WIDTH_CH } from "@/lib/prosemark-core/tabWidthExtension";

interface TableCell {
  from: number;
  to: number;
  textFrom: number;
  textTo: number;
  text: string;
  leftPipe: boolean;
  rightPipe: boolean;
}

interface TableSource {
  header: TableCell[];
  separator: TableCell[];
  rows: TableCell[][];
}

function readRow(doc: Text, row: SyntaxNode): TableCell[] {
  const cells: TableCell[] = [];
  let from = row.from;

  function addCell(
    to: number,
    content: { from: number; to: number } | undefined,
    rightPipe: boolean,
  ) {
    const leftPipe = from > row.from;
    const emptyPosition = from + (leftPipe && from < to ? 1 : 0);
    const textFrom = content?.from ?? emptyPosition;
    const textTo = content?.to ?? emptyPosition;
    cells.push({
      from,
      to,
      textFrom,
      textTo,
      text: doc.sliceString(textFrom, textTo),
      leftPipe,
      rightPipe,
    });
  }

  if (row.name === "TableDelimiter") {
    const source = doc.sliceString(row.from, row.to);
    for (const match of source.matchAll(/:?-+:?/g)) {
      const textFrom = row.from + match.index;
      const textTo = textFrom + match[0].length;
      const pipe = source.indexOf("|", textTo - row.from);
      const previousPipe = source.lastIndexOf("|", match.index);
      from = row.from + previousPipe + 1;
      addCell(pipe < 0 ? row.to : row.from + pipe, { from: textFrom, to: textTo }, pipe >= 0);
    }
    return cells;
  }

  let content: SyntaxNode | undefined;
  for (let child = row.firstChild; child; child = child.nextSibling) {
    if (child.name === "TableCell") {
      content = child;
    } else if (child.name === "TableDelimiter") {
      if (child.from > row.from) addCell(child.from, content, true);
      from = child.to;
      content = undefined;
    }
  }
  if (content) addCell(row.to, content, false);
  return cells;
}

export function readTableSource(doc: Text, table: SyntaxNode): TableSource | undefined {
  const header = table.getChild("TableHeader");
  const separator = table.getChild("TableDelimiter");
  if (!header || !separator) return;
  return {
    header: readRow(doc, header),
    separator: readRow(doc, separator),
    rows: table.getChildren("TableRow").map((row) => readRow(doc, row)),
  };
}

function tableAt(
  state: EditorState,
  pos: number,
  end = state.doc.lineAt(pos).to,
): SyntaxNode | null {
  const tree = ensureSyntaxTree(state, end, 5) ?? syntaxTree(state);
  for (const side of [1, -1] as const) {
    for (let node: SyntaxNode | null = tree.resolve(pos, side); node; node = node.parent) {
      if (node.name === "Table") return node;
    }
  }
  return null;
}

function cellWidth(text: string): number {
  // Writer displays tabs as fixed-width widgets throughout the editor.
  return countColumn(text.replace(/\t/g, " ".repeat(TAB_WIDTH_CH)), TAB_WIDTH_CH);
}

function alignTable(doc: Text, table: TableSource, active: TableCell, head: number) {
  const changes: ChangeSpec[] = [];
  const { header, separator, rows } = table;
  const columns: { cell: TableCell; separator: boolean }[][] = [];

  for (const row of [header, separator, ...rows]) {
    row.forEach((cell, index) => {
      (columns[index] ??= []).push({ cell, separator: row === separator });
    });
  }

  function replace(from: number, to: number, insert: string) {
    if (doc.sliceString(from, to) !== insert) changes.push({ from, to, insert });
  }

  let precedingPipe = 0;
  let caretOffset = 0;
  for (const column of columns) {
    const layouts = column.map(({ cell, separator }) => {
      const isActive = cell === active;
      // Whitespace between cell text and the caret can become part of the text
      // on the very next keystroke, as when typing a space between two words.
      const textFrom = isActive ? Math.min(cell.textFrom, head) : cell.textFrom;
      const textTo = isActive ? Math.max(cell.textTo, head) : cell.textTo;
      const text = doc.sliceString(textFrom, textTo);
      const left = cell.leftPipe ? " " : doc.sliceString(cell.from, textFrom);
      const start = (cell.leftPipe ? precedingPipe + 1 : 0) + cellWidth(left);
      const minimumText = separator ? text.replace(/-+/, "---") : text;
      return {
        cell,
        separator,
        textFrom,
        textTo,
        text,
        left,
        end: start + cellWidth(minimumText),
      };
    });
    const pipe = layouts.reduce((max, layout) => Math.max(max, layout.end + 1), 0);

    for (const { cell, separator, textFrom, textTo, text, left, end } of layouts) {
      replace(cell.from, textFrom, left);
      if (separator) {
        const extra = cell.rightPipe ? pipe - end - 1 : 0;
        replace(textFrom, textTo, text.replace(/-+/, "-".repeat(3 + extra)));
        if (cell.rightPipe) replace(textTo, cell.to, " ");
      } else if (cell.rightPipe) {
        replace(textTo, cell.to, " ".repeat(pipe - end));
      }
      if (cell === active) caretOffset = left.length + head - textFrom;
    }
    precedingPipe = pipe;
  }

  const padding = ChangeSet.of(changes, doc.length);
  return { padding, anchor: padding.mapPos(active.from, -1) + caretOffset };
}

const liveTableAlignment = EditorState.transactionFilter.of((tr) => {
  if (
    !tr.docChanged ||
    tr.startState.selection.ranges.length !== 1 ||
    tr.newSelection.ranges.length !== 1 ||
    !tr.newSelection.main.empty ||
    tr.isUserEvent("input.type.compose") ||
    !(tr.isUserEvent("input.type") || tr.isUserEvent("input.paste") || tr.isUserEvent("delete"))
  ) {
    return tr;
  }

  let from = Number.POSITIVE_INFINITY;
  let to = -1;
  let singleLine = true;
  tr.changes.iterChanges((fromA, toA, _fromB, _toB, inserted) => {
    from = Math.min(from, fromA);
    to = Math.max(to, toA);
    singleLine &&= inserted.lines === 1;
  });
  const line = tr.startState.doc.lineAt(from);
  if (!singleLine || to > line.to) return tr;

  const oldTableNode = tableAt(tr.startState, from, line.to);
  const oldRow = oldTableNode?.childBefore(line.to);
  if (!oldTableNode || (oldRow?.name !== "TableRow" && oldRow?.name !== "TableHeader")) return tr;
  const oldCell = readRow(tr.startState.doc, oldRow).find(
    (cell) => cell.from <= from && to <= cell.to,
  );
  if (!oldCell) return tr;

  const expectedFrom = tr.changes.mapPos(oldCell.from, -1);
  const expectedTo = tr.changes.mapPos(oldCell.to, 1);
  const head = tr.newSelection.main.head;
  if (head < expectedFrom || head > expectedTo) return tr;
  const tableEnd = tr.changes.mapPos(oldTableNode.to, 1);
  const tableNode = tableAt(tr.state, head, tableEnd);
  if (
    !tableNode ||
    tableNode.from !== tr.changes.mapPos(oldTableNode.from, -1) ||
    tableNode.to !== tableEnd
  )
    return tr;
  const table = readTableSource(tr.newDoc, tableNode);
  if (!table) return tr;
  const active = [table.header, ...table.rows]
    .flat()
    .find((cell) => cell.from === expectedFrom && cell.to === expectedTo);
  if (!active) return tr;

  const { padding, anchor } = alignTable(tr.newDoc, table, active, head);
  if (padding.empty && anchor === head) return tr;
  return [tr, { changes: padding, selection: { anchor }, sequential: true }];
});

function moveTableCell(direction: 1 | -1): Command {
  return (view) => {
    const { state } = view;
    if (state.selection.ranges.length !== 1) return false;
    const { from, to, head } = state.selection.main;
    const tableNode = tableAt(state, head);
    if (!tableNode || from < tableNode.from || to > tableNode.to) return false;
    const table = readTableSource(state.doc, tableNode);
    if (!table) return false;

    const cells = [table.header, ...table.rows].flat();
    const selectedTable = from === tableNode.from && to === tableNode.to && from < to;
    const ordered = direction === 1 ? cells : cells.reverse();
    const next = selectedTable
      ? ordered[0]
      : ordered.find((cell) => (direction === 1 ? cell.from > head : cell.to < head));
    if (next) {
      view.dispatch({
        selection: { anchor: next.textFrom },
        scrollIntoView: true,
        userEvent: "select",
      });
    }
    return true;
  };
}

export const tableSourceAssistance = [
  liveTableAlignment,
  Prec.highest(
    keymap.of([
      { key: "Tab", run: moveTableCell(1) },
      { key: "Shift-Tab", run: moveTableCell(-1) },
    ]),
  ),
];
