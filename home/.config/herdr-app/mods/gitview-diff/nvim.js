// Enter → nvim, from the list or the diff pane. Shared (linked; install
// copies it).
//
// A local editor opened from the Changes panel runs in a real terminal pane,
// zoomed over the tab. This keeps the underlying Gitview layout unchanged;
// closing the editor reveals it again. The editor stays tracked with Gitview.

import { exec, layout, notify, panes, terminals } from "herdr";
import { event, run } from "./telemetry.js";
import { liveEditor, setEditor, socketFor } from "./editors.js";
import { gv, message, onArgs } from "./engine.js";
import { setHandoff, viewIn } from "./shared.js";
import { diffPane } from "./layout.js";

// Terminals shown in the layout's blocks (an nvim panel, say).
function layoutTerminals(node, out = []) {
  if (node?.content?.terminal) out.push(node.content.terminal);
  for (const c of node?.children ?? []) layoutTerminals(c, out);
  return out;
}

// The editor per "<machine>:<repo>": {at, editor: {argv, kind, name} |
// null, error}. A miss is asked again after 30 s.
const editors = new Map();
const editorKey = (root, on) => `${on ?? ""}:${root}`;

async function editorFor(root, on) {
  const hit = editors.get(editorKey(root, on));
  if (hit && (hit.editor || Date.now() - hit.at < 30000)) return hit;
  const r = await gv(["editor", "--repo", root, ...onArgs(on)]);
  const found = { at: Date.now(), editor: r.editor ?? null, error: r.error ?? null };
  editors.set(editorKey(root, on), found);
  return found;
}

// Look the repo's editor up once, for Enter's label (redraws when known).
const asking = new Set();
export function knowEditor(root, on, cx) {
  const key = editorKey(root, on);
  if (!root || editors.has(key) || asking.has(key)) return;
  asking.add(key);
  cx.spawn(async (cx) => {
    try {
      await editorFor(root, on);
    } catch {
      // asked again on Enter
    } finally {
      asking.delete(key);
      cx.notify();
    }
  });
}

// What Enter starts there, for the keycaps and the keys card.
export const editorLabel = (root, on) => editors.get(editorKey(root, on))?.editor?.name ?? "editor";

// {root, on, path, line, tab, space, closeDiff, view, cx}; on the local
// Changes panel, a real terminal pane is zoomed to cover Gitview. Zoom hides
// the tab's other panes without changing their split sizes; closing the editor
// restores them. The editor is tracked with the Gitview tab for cleanup.
export async function openNvim(o) {
  try {
    const pane = diffPane(o.tab);
    const cover = Boolean(pane && o.closeDiff && o.view && o.tab && !o.on);
    const args = ["nvim", "--repo", o.root, "--root", "--path", o.path, "--line", String(o.line || 1)];
    if (o.tab) args.push("--tab", o.tab);
    if (o.space) args.push("--space", o.space);
    if (!o.on) args.push("--shown", layoutTerminals(layout()).join(","));
    const r = cover ? {} : await gv([...args, ...onArgs(o.on)]);
    event("nvim", { opened: r.terminal ?? null, path: o.path, cover });
    if (r.terminal === "herdr-nvim") {
      if (pane && o.closeDiff) {
        const v = o.view;
        if (v && o.tab) setHandoff(o.tab, { root: v.root, on: v.on ?? null, path: v.path, section: v.section, commit: v.commit ?? null, line: o.line || 1, showing: viewIn(o.tab)?.showing ?? 0, at: Date.now(), seen: false });
        run("pane.close", { pane: pane.pane });
      }
      return "herdr-nvim";
    }
    if (r.terminal) {
      const editorPane = cover && panes().find((p) => p.terminal === r.terminal);
      if (editorPane) run("pane.zoom", { pane: editorPane.pane });
      else run("pane.focus", { terminal: r.terminal });
      return r.terminal;
    }
    const { editor, error } = await editorFor(o.root, o.on);
    if (!editor) {
      notify({ title: "gitview", body: error ?? "No editor found", level: "error" });
      return null;
    }
    const file = `${o.root}/${o.path}`;
    if (editor.kind === "system") {
      const opened = await exec(editor.argv[0], [...editor.argv.slice(1), file]);
      if (opened.code !== 0) throw new Error(`${editor.name}: ${(opened.stderr || `exit ${opened.code}`).trim()}`);
      return "system";
    }
    const line = editor.kind === "nvim" || editor.kind === "vim" ? [`+${o.line || 1}`] : [];
    const sock = editor.kind === "nvim" && !o.on && o.tab ? await socketFor(o.tab) : null;
    const listen = sock ? ["--cmd", `call serverstart('${sock.replaceAll("'", "''")}')`] : [];
    const before = new Set(terminals().map((t) => t.address));
    event("nvim", { opens: editor.name, tab: o.tab ?? null, cover });
    if (o.tab) setEditor(o.tab, { kind: editor.kind, name: editor.name, bin: editor.argv[0], sock, file, terminal: null, at: Date.now(), before: [...before] });
    const argv = [...editor.argv, ...listen, ...line, file];
    if (cover) {
      run("pane.focus", { pane: pane.pane });
      run("terminal.open", { argv, folder: o.root, place: "right", name: "Gitview editor" });
      for (let i = 0; i < 30 && o.cx; i++) {
        const t = terminals().find((t) => !before.has(t.address) && (t.argv ?? []).includes(file));
        const editorPane = t && panes().find((p) => p.terminal === t.address);
        if (t && editorPane) {
          run("pane.zoom", { pane: editorPane.pane });
          return t.address;
        }
        await o.cx.sleep(100);
      }
      throw new Error("Neovim started but its pane did not appear for Gitview");
    }
    if (pane) run("pane.focus", { pane: pane.pane });
    run("terminal.open", { argv, folder: o.root, place: "right" });
    if (pane && o.closeDiff) run("pane.close", { pane: pane.pane });
    for (let i = 0; o.tab && o.cx && i < 30 && !liveEditor(o.tab)?.terminal; i++) await o.cx.sleep(100);
    return "new";
  } catch (e) {
    event("nvim", { failed: message(e) });
    notify({ title: "gitview", body: message(e), level: "error" });
    return null;
  }
}
