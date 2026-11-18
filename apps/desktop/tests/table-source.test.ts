// @vitest-environment jsdom

import { history, redo, undo } from "@codemirror/commands";
import { markdown } from "@codemirror/lang-markdown";
import { EditorState, type Transaction } from "@codemirror/state";
import { EditorView, runScopeHandlers } from "@codemirror/view";
import { GFM } from "@lezer/markdown";
import { describe, expect, test } from "vite-plus/test";
import { tableDecorations } from "../src/components/editor-area/table-decorations";
import { prosemarkBasicSetup } from "../src/lib/prosemark-core/main";

const sample = [
  "Intro",
  "",
  "| Model | Year | Price |",
  "| :--- | :-: | ---: |",
  "| Air | 2014 | $899 |",
  "|  |  |  |",
  "",
  "Outro",
].join("\n");

function makeState(doc: string, anchor: number) {
  return EditorState.create({
    doc,
    selection: { anchor },
    extensions: [
      markdown({ extensions: [GFM] }),
      history(),
      tableDecorations(),
      prosemarkBasicSetup(),
    ],
  });
}

function type(state: EditorState, text: string) {
  return state.update(state.replaceSelection(text), { userEvent: "input.type" }).state;
}

describe("Markdown table assistance", () => {
  test("widens every row, preserves a space being typed, and keeps undo in the editor history", () => {
    const start = makeState(sample, sample.indexOf("|  |  |  |") + 2);
    const firstWord = type(start, "Laptop");
    const space = type(firstWord, " ");
    const edited = type(space, "Pro");
    const expected = [
      "Intro",
      "",
      "| Model      | Year  | Price |",
      "| :--------- | :---: | ----: |",
      "| Air        | 2014  | $899  |",
      "| Laptop Pro |       |       |",
      "",
      "Outro",
    ].join("\n");
    expect(edited.doc.toString()).toBe(expected);
    expect(edited.selection.main.head).toBe(expected.indexOf("Laptop Pro") + "Laptop Pro".length);

    let current = edited;
    const dispatch = (tr: Transaction) => {
      current = tr.state;
    };
    expect(undo({ state: current, dispatch })).toBe(true);
    expect(current.doc.toString()).toBe(sample);
    expect(current.selection.main.head).toBe(start.selection.main.head);
    expect(redo({ state: current, dispatch })).toBe(true);
    expect(current.doc.toString()).toBe(expected);
  });

  test("preserves optional outer pipes, escaped pipes, and short rows", () => {
    const doc = ["Name | Price", ":--- | ---:", "| [[Note\\|Alias]] | 2 |", "| A |"].join("\n");
    const edited = type(makeState(doc, doc.indexOf("2 |") + 1), "000");
    expect(edited.doc.toString()).toBe(
      [
        "Name              | Price",
        ":---------------- | ---:",
        "| [[Note\\|Alias]] | 2000  |",
        "| A               |",
      ].join("\n"),
    );
    expect(edited.doc.sliceString(edited.selection.main.head - 4, edited.selection.main.head)).toBe(
      "2000",
    );
  });

  test("lets structural edits and external document updates edit the source directly", () => {
    const state = makeState(sample, sample.indexOf("2014") + 2);
    const piped = type(state, "|");
    expect(piped.doc.toString()).toBe(sample.replace("2014", "20|14"));
    const changed = state.update({
      ...state.replaceSelection("0"),
      userEvent: "writer.reload",
    }).state;
    expect(changed.doc.toString()).toBe(sample.replace("2014", "20014"));
  });

  test("shows inline markup literally in the table's source rows", () => {
    const doc = [
      "Before",
      "",
      "| **Name** | [Price](price.md) |",
      "| --- | --- |",
      "| `Tea` | ![Photo](photo.png) |",
      "|  |  |",
      "",
      "After",
    ].join("\n");
    const view = new EditorView({ state: makeState(doc, doc.indexOf("|  |") + 2) });
    try {
      const rows = [...view.contentDOM.querySelectorAll(".cm-table-source-line")];
      expect(rows.map((row) => row.textContent)).toEqual(doc.split("\n").slice(2, 6));
    } finally {
      view.destroy();
    }
  });

  test("moves between existing cells across the separator and stops at the final cell", () => {
    const view = new EditorView({ state: makeState(sample, sample.indexOf("Year")) });
    const pressTab = (shiftKey = false) =>
      runScopeHandlers(view, new KeyboardEvent("keydown", { key: "Tab", shiftKey }), "editor");
    const caret = () => view.state.selection.main.head;
    try {
      expect(pressTab()).toBe(true);
      expect(caret()).toBe(sample.indexOf("Price"));
      expect(pressTab()).toBe(true);
      expect(caret()).toBe(sample.indexOf("Air"));
      expect(pressTab(true)).toBe(true);
      expect(caret()).toBe(sample.indexOf("Price"));

      const lastCell = sample.indexOf("|  |  |  |") + 8;
      view.dispatch({ selection: { anchor: lastCell } });
      expect(pressTab()).toBe(true);
      expect(caret()).toBe(lastCell);
      expect(pressTab(true)).toBe(true);
      expect(caret()).toBe(lastCell - 3);
      expect(view.state.doc.toString()).toBe(sample);

      view.dispatch({ selection: { anchor: sample.indexOf("Outro") } });
      expect(pressTab()).toBe(true);
      expect(view.state.doc.toString()).toBe(sample.replace("Outro", "  Outro"));
    } finally {
      view.destroy();
    }
  });
});
