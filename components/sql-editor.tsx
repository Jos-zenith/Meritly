"use client";
import dynamic from "next/dynamic";
import { useEffect, useRef, useState } from "react";
import type { OnMount } from "@monaco-editor/react";

const Monaco = dynamic(() => import("@monaco-editor/react").then((m) => m.default), {
  ssr: false,
  loading: () => <div className="grid h-full place-items-center text-sm text-ink-soft">Loading editor…</div>,
});

type Editor = Parameters<OnMount>[0];

/**
 * Monaco SQL editor. With `markable`, clicking a line number toggles a mark
 * (used by the AI-output audit to point at suspect lines).
 */
export function SqlEditor({ value, onChange, readOnly, height = 360, markable, marks = [], onMarksChange, onRun, label, language = "sql" }: {
  value: string; onChange?: (v: string) => void; readOnly?: boolean; height?: number; markable?: boolean;
  marks?: number[]; onMarksChange?: (m: number[]) => void; onRun?: () => void; label: string; language?: "sql" | "python";
}) {
  const ed = useRef<Editor | null>(null);
  const deco = useRef<string[]>([]);
  const marksRef = useRef(marks);
  const runRef = useRef(onRun);
  const [plain, setPlain] = useState(false);
  marksRef.current = marks;
  runRef.current = onRun;

  useEffect(() => {
    const e = ed.current;
    if (!e) return;
    deco.current = e.deltaDecorations(deco.current, marks.map((n) => ({
      range: { startLineNumber: n, startColumn: 1, endLineNumber: n, endColumn: 1 },
      options: { isWholeLine: true, className: "pp-marked-line", linesDecorationsClassName: "pp-marked-gutter" },
    })));
  }, [marks]);

  const onMount: OnMount = (editor, monaco) => {
    ed.current = editor;
    monaco.editor.defineTheme("meritly", {
      base: "vs", inherit: true, rules: [{ token: "keyword", foreground: "c63c10", fontStyle: "bold" }, { token: "comment", foreground: "8a7a74", fontStyle: "italic" }, { token: "string", foreground: "05705f" }],
      colors: { "editor.background": "#ffffff", "editorLineNumber.foreground": "#c9a99d", "editor.lineHighlightBackground": "#fdf3ef" },
    });
    monaco.editor.setTheme("meritly");
    editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.Enter, () => runRef.current?.());
    if (markable) {
      editor.onMouseDown((ev) => {
        const t = ev.target;
        if (t.type === monaco.editor.MouseTargetType.GUTTER_LINE_NUMBERS || t.type === monaco.editor.MouseTargetType.GUTTER_LINE_DECORATIONS || t.type === monaco.editor.MouseTargetType.GUTTER_GLYPH_MARGIN) {
          const n = t.position?.lineNumber;
          if (!n) return;
          const cur = marksRef.current;
          onMarksChange?.(cur.includes(n) ? cur.filter((x) => x !== n) : [...cur, n].sort((a, b) => a - b));
        }
      });
    }
    // trigger decoration effect on mount
    deco.current = editor.deltaDecorations([], []);
  };

  return (
    <div className="overflow-hidden rounded-[28px] border-[1.5px] border-ink bg-white">
      <div className="flex items-center justify-between border-b border-line px-5 py-2 text-xs text-ink-soft">
        <span>{label}{markable && " · click a line number to mark it"}</span>
        {!readOnly && <button className="inline-flex min-h-6 items-center underline underline-offset-2" onClick={() => setPlain(!plain)}>{plain ? "Rich editor" : "Plain editor"}</button>}
      </div>
      <div style={{ height }}>
        {plain && !readOnly ? (
          <textarea aria-label={label} className="mono h-full w-full resize-none p-4 text-sm outline-none" value={value} onChange={(e) => onChange?.(e.target.value)} spellCheck={false} />
        ) : (
          <Monaco
            height={height}
            defaultLanguage={language}
            value={value}
            onChange={(v) => onChange?.(v ?? "")}
            onMount={onMount}
            options={{ readOnly, minimap: { enabled: false }, fontSize: 14, fontFamily: "IBM Plex Mono, ui-monospace, monospace", scrollBeyondLastLine: false, lineNumbersMinChars: 3, glyphMargin: false, lineDecorationsWidth: markable ? 14 : 6, renderLineHighlight: "line", wordWrap: "on", padding: { top: 12 }, ariaLabel: label }}
          />
        )}
      </div>
      <style>{`.pp-marked-line{background:rgba(236,83,35,.12)} .pp-marked-gutter{background:#ec5323;width:6px!important;margin-left:4px;border-radius:3px}`}</style>
    </div>
  );
}
