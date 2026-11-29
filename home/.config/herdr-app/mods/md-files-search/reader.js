import { View, div, image } from "gpui-kit";
import { h_flex, v_flex, Input, InputState, TextView, Editor, EditorState, Popup } from "gpui-base";
import { focused, home, props, readTextFile, writeTextFile, theme, settings, exec, appHome, shared, setShared, spaces, knownAgents, checking } from "herdr";

import { writeFile, mkdir, unlink } from "fs/promises";
import { anchorAt, locateAnchor, passages } from "./review.js";
import { normalizeReview, createAgent, groupNotes, clearSent, pruneAgents } from "./review-state.js";
import { dispatchReviews } from "./review-dispatch.js";
import { DEFAULT_MODEL, HARNESSES } from "./review-launch.js";

export default class Reader extends View {
  init(_props, cx) {
    const options = _props?.embedded ? _props : (props() || _props || {});
    this.embedded = Boolean(options.embedded);
    this.media = null;
    this.mediaKey = "";
    this.mediaGeneration = 0;
    this.mediaBusy = false;
    this.mediaError = "";
    this.requestId = String(Date.now()) + "-" + String(Math.random()).slice(2);
    this.base = focused()?.cwd || home();
    this.machine = options.on ?? null;
    this.file = "";
    this.text = null;
    this.saved = null;
    this.error = "";
    this.mode = "preview";
    this.loading = false;
    this.saving = false;
    this.generation = 0;
    this.reviewing = true;
    this.noteDraft = null;
    this.noteError = "";
    this.sending = false;
    this.sendMessage = "";
    this.sendError = false;
    this.assignmentMenu = null;
    this.assignmentIndex = 0;
    this.agentConfig = null;
    this.availableHarnesses = [];
    this.harnessLoading = false;
    this.harnessError = "";
    this.agentModel = InputState.new({ placeholder: "Model ID or alias; blank uses harness default" });
    this.agentModel.on("submit", (_event, cx) => this.saveAgentSettings(cx));
    this.reviewFocus = cx.focus_handle();
    this.selectionAnchor = null;
    this.noteInput = InputState.new({ placeholder: "Add a note… Enter to save · Esc to cancel" });
    this.noteInput.on("change", () => this.persistNoteDraft());
    this.noteInput.on("submit", (_e, cx) => this.saveNote(cx));
    this.input = InputState.new({ placeholder: "Markdown or image file path…", value: options.file || "" });
    this.input.on("submit", (_event, cx) => this.open(this.input.value(), cx));
    if (options.file) this.open(options.file, cx);
    cx.timer.every(3000, (cx) => {
      if (!this.isImage && this.mode === "preview" && !this.dirty()) this.reload(cx);
    });
  }

  dirty() { return this.text !== null && this.text !== this.saved; }
  draftKey() { return "md-viewer:draft:" + JSON.stringify([this.machine, this.file]); }
  persistDraft() {
    if (this.dirty()) localStorage.setItem(this.draftKey(), JSON.stringify({ text: this.text, saved: this.saved }));
    else localStorage.removeItem(this.draftKey());
  }

  notesKey() { return "file-review:" + JSON.stringify([this.machine, this.file]); }
  reviewState() { return normalizeReview(shared(this.notesKey())); }
  notes() { return this.reviewState().notes; }
  reviewId() { return String(Date.now()) + "-" + String(Math.random()).slice(2); }
  storeReview(state) { setShared(this.notesKey(), state); }
  persistNoteDraft() {
    if (this.noteDraft) localStorage.setItem(this.notesKey() + ":draft", JSON.stringify({
      ...this.noteDraft, body: this.noteInput.value() }));
    else localStorage.removeItem(this.notesKey() + ":draft");
  }

  beginNote(anchor, cx, note = null, initial = "") {
    if (this.sending) return;
    if (this.noteDraft) {
      this.noteError = "Save or cancel the current annotation first.";
      cx.notify();
      return;
    }
    const state = pruneAgents(this.reviewState());
    let agentId = note?.agentId || state.notes.find(n => n.id === note?.id)?.agentId;
    if (!state.agents.some(agent => agent.id === agentId)) {
      const agent = createAgent(state.agents, this.reviewId());
      state.agents.push(agent);
      agentId = agent.id;
    }
    this.storeReview(state);
    this.noteDraft = { anchor, id: note?.id || null, agentId };
    this.sendMessage = "";
    this.noteInput.set_value(note?.body ?? initial);
    this.noteError = "";
    this.selectionAnchor = null;
    this.reviewing = true;
    this.persistNoteDraft();
    this.noteInput.focus();
    cx.notify();
  }

  cancelNote(cx) {
    this.noteDraft = null;
    this.noteError = "";
    this.persistNoteDraft();
    this.storeReview(pruneAgents(this.reviewState()));
    this.reviewFocus.focus();
    cx.notify();
  }

  saveNote(cx) {
    if (this.sending) return;
    if (!this.noteDraft) return;
    const body = this.noteInput.value().trim();
    if (!body) { this.noteError = "Write an annotation before saving."; cx.notify(); return; }
    const anchor = this.noteDraft.anchor;
    const state = this.reviewState(), existing = state.notes.find(n => n.id === this.noteDraft.id);
    const note = { id: this.noteDraft.id || this.reviewId(), anchor, body, agentId: this.noteDraft.agentId };
    if (!state.agents.some(agent => agent.id === note.agentId)) state.agents.push(createAgent(state.agents, note.agentId));
    state.notes = existing ? state.notes.map(n => n.id === note.id ? note : n) : [...state.notes, note];
    this.storeReview(state);
    this.cancelNote(cx);
  }

  deleteNote(id, cx) {
    if (this.sending) return;
    const state = this.reviewState();
    state.notes = state.notes.filter(note => note.id !== id);
    this.storeReview(pruneAgents(state, this.noteDraft?.agentId));
    cx.notify();
  }

  assignAgent(target, agentId, cx) {
    if (this.sending || (target === "draft" ? !this.noteDraft : !this.notes().some(note => note.id === target))) return;
    const state = this.reviewState();
    if (agentId === null) {
      const agent = createAgent(state.agents, this.reviewId());
      state.agents.push(agent);
      agentId = agent.id;
    }
    if (!state.agents.some(agent => agent.id === agentId)) {
      this.noteError = "That agent is no longer pending. Choose another agent.";
      cx.notify();
      return;
    }
    if (target === "draft") this.noteDraft.agentId = agentId;
    else state.notes = state.notes.map(note => note.id === target ? { ...note, agentId } : note);
    this.storeReview(pruneAgents(state, this.noteDraft?.agentId));
    this.assignmentMenu = null;
    this.noteError = "";
    if (target === "draft") {
      this.persistNoteDraft();
      cx.spawn(async cx => { await cx.sleep(0); this.noteInput.focus(); });
    }
    cx.notify();
  }

  agentSummary(agent) {
    const model = agent.model === DEFAULT_MODEL ? "Luna" :
      agent.model === "github-copilot/gpt-6.1-sol" ? "Sol" : agent.model?.split("/").pop() || "Default model";
    return model + " · " + (HARNESSES.find(harness => harness.key === agent.harness)?.label || agent.harness);
  }

  loadHarnesses(cx) {
    if (this.harnessLoading) return;
    const machine = this.machine;
    this.harnessLoading = true;
    this.harnessError = "";
    cx.spawn(async cx => {
      try {
        const installed = await knownAgents({ on: machine });
        if (this.machine === machine) this.availableHarnesses = installed.filter(harness => harness.installed);
      } catch (error) {
        if (this.machine === machine) this.harnessError = String(error?.message || error);
      } finally {
        if (this.machine === machine) this.harnessLoading = false;
        cx.notify();
      }
    });
  }

  configureAgent(id, cx) {
    const agent = this.reviewState().agents.find(agent => agent.id === id);
    if (!agent || this.sending) return;
    this.agentConfig = { id, harness: agent.harness };
    this.agentModel.set_value(agent.model);
    cx.spawn(async cx => { await cx.sleep(0); this.agentModel.focus(); });
    cx.notify();
  }

  saveAgentSettings(cx) {
    if (!this.agentConfig || this.sending) return;
    const { id, harness } = this.agentConfig;
    if (this.harnessLoading || !this.availableHarnesses.some(entry => entry.key === harness)) return;
    const state = this.reviewState();
    if (!state.agents.some(agent => agent.id === id)) {
      this.harnessError = "That agent is no longer pending.";
      cx.notify();
      return;
    }
    const model = this.agentModel.value().trim() || HARNESSES.find(entry => entry.key === harness).model;
    state.agents = state.agents.map(agent => agent.id === id ? { ...agent, harness, model } : agent);
    this.storeReview(state);
    this.agentConfig = null;
    this.reviewFocus.focus();
    cx.notify();
  }

  agentSettingsForm() {
    const t = theme(), config = this.agentConfig;
    const agent = this.reviewState().agents.find(agent => agent.id === config.id);
    const action = (id, label, fn, active = false) => div().id(id).px(8).py(5).rounded(4).cursor_pointer()
      .role("button").text_size(11).bg(active ? t.selected : t.raised).hover(s => s.bg(t.hover)).on_click(fn).child(label);
    const back = (_event, cx) => { this.agentConfig = null; this.reviewFocus.focus(); cx.notify(); };
    const presets = config.harness === "omp" ? [
      { label: "Luna", model: DEFAULT_MODEL }, { label: "Sol", model: "github-copilot/gpt-6.1-sol" },
    ] : config.harness === "claude" ? [
      { label: "Opus", model: "opus" }, { label: "Sonnet", model: "sonnet" }, { label: "Haiku", model: "haiku" },
    ] : [];
    return v_flex().p(7).gap(10).text_color(t.foreground)
      .on_key_down((event, cx) => {
        if (event.key === "escape") { cx.stop_propagation(); back(event, cx); }
        else if (event.key === "enter") { cx.stop_propagation(); this.saveAgentSettings(cx); }
      })
      .child(h_flex().items_center().gap(8)
        .child(action("agent-settings-back", "‹", back))
        .child(div().text_size(12).font_semibold().child("Agent " + (agent?.number ?? "") + " settings")))
      .child(v_flex().gap(5)
        .child(div().text_size(10).text_color(t.muted).child("Harness"))
        .child(h_flex().gap(4).children(HARNESSES.filter(harness => this.availableHarnesses.some(entry => entry.key === harness.key))
          .map(harness => action("agent-harness-" + harness.key, harness.label, (_event, cx) => {
            config.harness = harness.key;
            this.agentModel.set_value(harness.model);
            cx.notify();
          }, config.harness === harness.key))))
        .when(this.harnessLoading, el => el.child(div().text_size(10).text_color(t.muted).child("Checking installed harnesses…"))))
      .child(v_flex().gap(5)
        .child(div().text_size(10).text_color(t.muted).child("Model"))
        .child(Input.new(this.agentModel).w_full().h(30).px(7).rounded(4).bg(t.background)
          .text_size(11).accessibility_label("Agent model"))
        .when(presets.length > 0, el => el.child(h_flex().gap(5).children(presets.map(preset =>
          action("agent-model-" + preset.label, preset.label, (_event, cx) => { this.agentModel.set_value(preset.model); cx.notify(); })))))
        .child(div().text_size(10).text_color(t.muted).child(config.harness === "omp"
          ? "Provider/model or alias. Blank uses Luna." : "Use a model accepted by this harness; blank uses its default.")))
      .when(Boolean(this.harnessError), el => el.child(div().text_size(10).text_color(t.blocked).child(this.harnessError)))
      .child(h_flex().gap(6).justify_end()
        .child(action("agent-settings-cancel", "Cancel", back))
        .child(action("agent-settings-save", "Apply", (_event, cx) => this.saveAgentSettings(cx), true)
          .disabled(this.harnessLoading || !this.availableHarnesses.some(entry => entry.key === config.harness))));
  }

  agentPicker(target, agentId) {
    const t = theme(), pending = this.reviewState().agents;
    const current = pending.find(agent => agent.id === agentId);
    const label = current ? "Agent " + current.number : "Choose agent";
    const trigger = div().id("agent-trigger-" + target).px(8).py(5).rounded(4).bg(t.raised)
      .text_size(11).text_color(t.foreground).cursor_pointer().role("button")
      .accessibility_label("Assigned agent: " + label)
      .tooltip("Notes assigned to the same agent are sent together" + (current ? " · " + this.agentSummary(current) : ""))
      .child(label + " ▾");
    if (this.sending) return trigger.disabled(true);
    trigger.on_mouse_down("left", event => { this.assignmentTriggerBounds = event.bounds; })
      .on_click((_event, cx) => {
        this.assignmentMenu = this.assignmentMenu === target ? null : target;
        this.agentConfig = null;
        this.assignmentIndex = Math.max(0, pending.findIndex(agent => agent.id === agentId));
        if (this.assignmentMenu !== null) this.loadHarnesses(cx);
        this.reviewFocus.focus();
        cx.notify();
      });
    const options = [...pending.map(agent => ({ id: agent.id, label: "Agent " + agent.number, agent })), { id: null, label: "+ New agent" }];
    return Popup.new("agent-picker-" + target, trigger).anchor("top_right")
      .when(this.assignmentMenu === target, el => el.content(v_flex().id("agent-options-" + target).w(310).max_h(400)
        .overflow_y_scrollbar().p(5).gap(2).rounded(6).bg(t.popover).border_1().border_color(t.border)
        .role(this.agentConfig ? "dialog" : "menu").accessibility_label(this.agentConfig ? "Agent settings" : "Assign note to agent")
        .on_mouse_down_out((event, cx) => {
          const b = this.assignmentTriggerBounds, p = event.position;
          if (b && p.x >= b.x && p.x <= b.x + b.width && p.y >= b.y && p.y <= b.y + b.height) return;
          this.assignmentMenu = null;
          this.agentConfig = null;
          cx.notify();
        })
        .when(this.agentConfig === null, el => el.children(options.map((option, index) => h_flex().id("agent-option-" + target + "-" + index)
          .rounded(4).items_center().text_color(t.foreground)
          .bg(index === this.assignmentIndex ? t.selected : t.popover)
          .child(v_flex().id("agent-assign-" + target + "-" + index).flex_1().min_w(0).px(8).py(7).gap(3)
            .cursor_pointer().hover(s => s.bg(t.hover)).role("menu_item")
            .when(index === this.assignmentIndex, el => el.aria_active_descendant())
            .on_click((_event, cx) => { cx.stop_propagation(); this.assignAgent(target, option.id, cx); })
            .child(div().text_size(12).child((option.id === agentId ? "✓ " : "") + option.label))
            .when(Boolean(option.agent), el => el.child(div().text_size(10).text_color(t.muted).truncate()
              .tooltip(option.agent.harness + " · " + (option.agent.model || "Harness default"))
              .child(this.agentSummary(option.agent)))))
          .when(Boolean(option.agent), el => el.child(div().id("agent-configure-" + target + "-" + index)
            .px(8).py(10).rounded(4).cursor_pointer().text_size(13).text_color(t.muted).hover(s => s.bg(t.hover))
            .role("button").accessibility_label("Configure " + option.label).tooltip("Model and harness")
            .on_click((_event, cx) => { cx.stop_propagation(); this.configureAgent(option.id, cx); }).child("⚙"))))))
        .when(this.agentConfig !== null, el => el.child(this.agentSettingsForm()))));
  }

  async launchReviewTab(args) {
    const result = await exec("herdr-app", ["do", "tab.new", JSON.stringify(args)]);
    let receipt;
    try { receipt = JSON.parse(result.stdout); }
    catch { throw new Error("Unreadable app acknowledgement; check Review tabs before retrying."); }
    if (result.code !== 0 || receipt.error) throw new Error(receipt.error || result.stderr || "Could not create an agent tab.");
    return receipt;
  }

  sendNotes(cx) {
    if (this.sending) return;
    if (this.dirty() || this.text === null) {
      this.noteError = "Save or discard document edits before sending notes.";
      cx.notify();
      return;
    }
    if (this.noteDraft) {
      if (!this.noteInput.value().trim()) {
        this.noteError = "Write your draft note, or press Esc to cancel it before sending.";
        cx.notify();
        return;
      }
      this.saveNote(cx);
    }
    const snapshot = this.reviewState(), groups = groupNotes(snapshot);
    if (!groups.length) return;
    const file = this.file, text = this.text, key = this.notesKey(), machine = this.machine;
    const context = focused();
    const space = spaces().find(space => space.id === context?.space && (space.machine ?? null) === machine);
    if (!space) {
      this.noteError = "Open a space on the document's machine before sending notes.";
      cx.notify();
      return;
    }
    const separator = Math.max(file.lastIndexOf("/"), file.lastIndexOf("\\"));
    const folder = separator <= 0 || separator === 2 && /^[a-z]:/i.test(file) ? file.slice(0, separator + 1) : file.slice(0, separator);
    this.sending = true;
    this.assignmentMenu = null;
    this.noteError = "";
    this.sendMessage = "";
    this.sendError = false;
    cx.spawn(async cx => {
      try {
        const installed = await knownAgents({ on: machine });
        const result = await dispatchReviews({ file, text, space: space.id, folder, installed, groups },
          args => this.launchReviewTab(args),
          group => setShared(key, clearSent(normalizeReview(shared(key)), group.notes, [group.agent.id])));
        if (!result.error) setShared(key, clearSent(normalizeReview(shared(key)), [], snapshot.agents.map(agent => agent.id)));
        this.sendError = Boolean(result.error);
        const sent = result.sentNotes.length + " note" + (result.sentNotes.length === 1 ? "" : "s") + " to " +
          result.receipts.length + " agent" + (result.receipts.length === 1 ? "" : "s");
        this.sendMessage = result.error
          ? (result.sentNotes.length ? "Sent " + sent + ". " : "") + result.error + " Unsent notes are kept."
          : "Sent " + sent + ". Pending agents cleared.";
      } catch (error) {
        this.sendError = true;
        this.sendMessage = "Could not send notes: " + String(error?.message || error) + " Unsent notes are kept.";
      }
      this.sending = false;
      cx.notify();
    });
    cx.notify();
  }

  noteCard(note, cx, detached = false) {
    const t = theme();
    const action = (id, label, fn) => div().id(id + note.id).px(6).py(4).rounded(4).cursor_pointer()
      .disabled(this.sending).hover(s => s.bg(t.hover)).text_size(11).text_color(t.muted).on_click(fn).child(label);
    return h_flex().px(10).py(8).gap(8).items_center().rounded(6).bg(t.selected).border(2).border_color(t.accent)
      .child(div().px(5).py(3).rounded(3).bg(t.accent).text_color(t.accent_foreground).text_size(10).font_semibold().child("NOTE"))
      .when(detached, el => el.child(div().text_size(10).text_color(t.blocked).child("Passage changed")))
      .child(div().flex_1().min_w(0).text_size(13).font_semibold().text_color(t.foreground).child(note.body))
      .child(this.agentPicker(note.id, note.agentId))
      .child(action("edit-note-", "Edit", (_e, cx) => this.beginNote(note.anchor, cx, note)))
      .child(action("delete-note-", "×", (_e, cx) => this.deleteNote(note.id, cx)));
  }

  noteEntry() {
    const t = theme();
    this.inlineDraft = true;
    return h_flex().id("inline-note-entry").p(8).gap(8).items_center().rounded(6).bg(t.selected).border(2).border_color(t.accent)
      .on_key_down((event, cx) => {
        if (event.key === "escape" && this.assignmentMenu === null) { cx.stop_propagation(); this.cancelNote(cx); }
      })
      .child(Input.new(this.noteInput).flex_1().min_w(0).h(30).px(8).rounded(4).bg(t.background).text_size(13))
      .child(this.agentPicker("draft", this.noteDraft.agentId));
  }

  typeNote(event, cx) {
    if (this.assignmentMenu !== null) {
      if (this.agentConfig) return;
      const options = [...this.reviewState().agents.map(agent => agent.id), null];
      if (event.key === "up" || event.key === "down") {
        cx.stop_propagation();
        this.assignmentIndex = (this.assignmentIndex + (event.key === "down" ? 1 : -1) + options.length) % options.length;
        cx.notify();
      } else if (event.key === "enter") {
        cx.stop_propagation();
        this.assignAgent(this.assignmentMenu, options[this.assignmentIndex], cx);
      } else if (event.key === "escape") {
        cx.stop_propagation();
        this.assignmentMenu = null;
        cx.notify();
      }
      return;
    }
    if (event.key === "escape") { this.selectionAnchor = null; cx.notify(); return; }
    if (this.mode !== "preview" || !this.reviewing || this.sending || this.noteDraft || !this.selectionAnchor ||
      event.modifiers.platform || event.modifiers.control || !event.key_char || event.key_char.codePointAt(0) < 32) return;
    cx.stop_propagation();
    this.beginNote(this.selectionAnchor, cx, null, event.key_char);
  }

  markdownBlock(block, index, cx) {
    if (!this.reviewing) return TextView.markdown("markdown-" + this.file + "-" + index, block.text).selectable(true).scrollable(false);
    const t = theme(), notes = this.notes();
    // Locate media-separated chunks in order, not by their array position.
    const preceding = (this.media || []).slice(0, index).filter(b => b.type === "markdown");
    let base = 0;
    for (const prior of preceding) {
      const at = this.text.indexOf(prior.text, base);
      if (at !== -1) base = at + prior.text.length;
    }
    base = this.text.indexOf(block.text, base);
    if (base === -1) return TextView.markdown("review-unavailable-" + index, block.text).selectable(true).scrollable(false);
    const definitions = this.text.match(/^ {0,3}\[[^\]\n]+\]:[^\n]*(?:\n[ \t]+[^\n]+)*/gm)?.join("\n") || "";
    return v_flex().gap(8).children(passages(block.text).map((part, partIndex) => {
      const start = base + part.start, end = base + part.end;
      const draftAt = this.noteDraft ? locateAnchor(this.text, this.noteDraft.anchor) : null;
      const attached = notes.filter(note => {
        const at = locateAnchor(this.text, note.anchor);
        return at !== null && at >= start && at < end;
      });
      const selected = this.selectionAnchor?.start === start || (draftAt !== null && draftAt >= start && draftAt < end);
      for (const note of attached) this.inlineNoteIds.add(note.id);
      return v_flex().gap(6)
        .child(h_flex().id("review-passage-" + index + "-" + partIndex).gap(6).rounded(4)
          .border_l(selected ? 4 : 2).border_color(selected || attached.length ? t.accent : t.border).pl(8)
          .hover(s => s.bg(t.hover))
          .on_mouse_down("left", (event, cx) => {
            this.selectionStart = { position: event.position, start, end };
            if (this.selectionAnchor) { this.selectionAnchor = null; cx.notify(); }
            this.reviewFocus.focus();
          })
          .on_mouse_up("left", (event, cx) => {
            const press = this.selectionStart;
            this.selectionStart = null;
            if (press && (event.click_count > 1 || Math.hypot(event.position.x - press.position.x, event.position.y - press.position.y) > 4)) {
              const anchor = anchorAt(this.text, press.start, press.end);
              this.selectionAnchor = anchor;
              this.reviewFocus.focus();
              cx.notify();
            }
          })
          .child(div().flex_1().min_w(0).child(
            TextView.markdown("review-text-" + index + "-" + partIndex,
              part.text + "\n\n" + definitions).selectable(true).scrollable(false))))
        .when(draftAt !== null && draftAt >= start && draftAt < end, el => el.child(this.noteEntry()))
        .children(attached.filter(note => note.id !== this.noteDraft?.id).map(note => this.noteCard(note, cx)));
    }));
  }

  open(path, cx) {
    if (this.dirty() || this.saving || this.sending) {
      this.error = this.sending ? "Wait for the note handoff to finish before opening another file." : "Save or discard your changes before opening another file.";
      cx.notify();
      return;
    }
    path = String(path || "").trim();
    const isImage = /\.(png|jpe?g|gif|webp|svg|avif|tiff?)$/i.test(path);
    if (!isImage && !/\.(md|markdown)$/i.test(path)) {
      this.error = "Choose Markdown or an image (PNG, JPEG, GIF, WebP, SVG, AVIF or TIFF).";
      cx.notify();
      return;
    }
    if (path.startsWith("~/") && !this.machine) path = home() + path.slice(1);
    if (!path.startsWith("/") && !/^[a-z]:[\\/]/i.test(path)) path = this.base + "/" + path;
    this.editor?.release();
    this.editor = null;
    this.noteDraft = null;
    this.noteError = "";
    this.sendMessage = "";
    this.sendError = false;
    this.assignmentMenu = null;
    this.agentConfig = null;
    this.availableHarnesses = [];
    this.harnessLoading = false;
    this.harnessError = "";
    this.selectionAnchor = null;
    this.reviewing = true;
    this.file = path;
    this.isImage = isImage;
    if (!checking()) this.storeReview(this.reviewState());
    this.mediaKey = "";
    this.media = null;
    this.mediaGeneration++;
    this.input.set_value(path);
    this.generation++;
    this.text = this.saved = null;
    this.error = "";
    this.mode = "preview";
    this.loading = false;
    this.reload(cx, true);
  }

  reload(cx, restore = false) {
    if (!this.file || this.loading || this.saving) return;
    if (this.isImage) {
      this.text = this.saved = "";
      this.error = "";
      cx.notify();
      return;
    }
    if (this.dirty()) {
      this.error = "Save or discard your changes before refreshing.";
      cx.notify();
      return;
    }
    const generation = this.generation;
    this.loading = true;
    cx.spawn(async (cx) => {
      let text = null, error = "";
      try {
        text = await readTextFile(this.file, { on: this.machine });
        if (text === null) error = "Could not read this file. Check the path and permissions.";
      } catch (e) { error = String(e?.message || e); }
      if (generation !== this.generation) return;
      this.loading = false;
      if (this.dirty() || this.saving) { cx.notify(); return; }
      const changed = text !== this.text || error !== this.error;
      this.text = this.saved = text;
      this.error = error;
      if (restore && text !== null) {
        try {
          const draft = JSON.parse(localStorage.getItem(this.notesKey() + ":draft") || "null");
          if (draft) this.beginNote(draft.anchor, cx, draft);
        } catch { this.noteError = "Could not restore the annotation draft."; }
      }
      if (restore && !this.machine) {
        try {
          const draft = JSON.parse(localStorage.getItem(this.draftKey()) || "null");
          if (draft && typeof draft.text === "string" && typeof draft.saved === "string") {
            this.text = draft.text;
            this.saved = draft.saved;
            this.error = "Recovered unsaved draft. Save checks for external changes.";
          }
        } catch { this.error = "Could not restore the saved draft."; }
      }
      this.editor?.set_value(this.text ?? "");
      if (changed || restore) cx.notify();
    });
    if (this.text === null) cx.notify();
  }

  edit(cx) {
    if (this.sending) return;
    if (this.machine || this.isImage || this.text === null) return;
    if (!this.editor) {
      this.editor = EditorState.new({ language: "markdown", value: this.text,
        readonly: false, soft_wrap: true, font_family: settings().font_family });
      this.editor.on("change", (_e, cx) => {
        this.text = this.editor.value();
        this.persistDraft();
        cx.notify();
      });
    }
    this.mode = "edit";
    cx.notify();
  }

  save(cx) {
    if (this.machine || !this.dirty() || this.saving || this.saved === null) return;
    const text = this.text, expected = this.saved;
    this.saving = true;
    this.error = "";
    cx.spawn(async (cx) => {
      try {
        await writeTextFile(this.file, text, expected);
        this.saved = text;
        this.persistDraft();
      } catch (e) {
        this.error = "Save failed; your draft is kept. " + String(e?.message || e);
      }
      this.saving = false;
      cx.notify();
    });
    cx.notify();
  }

  discard(cx) {
    if (this.saving) return;
    this.text = this.saved;
    this.editor?.set_value(this.text ?? "");
    this.persistDraft();
    this.error = "";
    this.mode = "preview";
    this.reload(cx);
    cx.notify();
  }

  prepareMedia(cx) {
    if (this.text === null || this.mode === "edit") return;
    const key = JSON.stringify([this.machine, this.file, this.text, settings().dark]);
    if (key === this.mediaKey) return;
    this.mediaKey = key;
    this.media = null;
    this.mediaError = "";
    const generation = ++this.mediaGeneration;
    this.mediaBusy = true;
    const machine = this.machine;
    const request = { text: this.text, file: this.file, root: appHome(), dark: settings().dark, imageFile: Boolean(this.isImage) };
    cx.spawn(async (cx) => {
      const requestFile = appHome() + "/data/md-viewer/request-" + this.requestId + "-" + generation + ".json";
      try {
        await mkdir(appHome() + "/data/md-viewer", { recursive: true });
        if (machine) {
          await writeFile(requestFile, JSON.stringify({ ...request, listImages: true }));
          const plan = await exec("node", [appHome() + "/mods/reader/renderer/render.mjs", requestFile]);
          if (plan.code !== 0) throw new Error(plan.stderr || "Could not resolve remote images");
          request.remoteImages = {};
          for (const path of JSON.parse(plan.stdout)) {
            if (generation !== this.mediaGeneration) break;
            try {
              // exec returns UTF-8, so transfer binary bytes as base64. Stay below
              // its 8 MiB output limit and pass paths as arguments, never shell code.
              const script = 'test -f "$1" || { echo "Remote image is not a regular file" >&2; exit 1; }; size=$(wc -c < "$1") || exit 1; [ "$size" -le 5242880 ] || { echo "Remote image exceeds the 5 MiB preview limit" >&2; exit 1; }; head -c 5242881 < "$1" | base64';
              const result = await exec("sh", ["-c", script, "reader-image", path], { on: machine });
              if (result.code !== 0) throw new Error(result.stderr || "Could not read remote image");
              request.remoteImages[path] = { base64: result.stdout };
            } catch (e) {
              request.remoteImages[path] = { error: String(e?.message || e).slice(0, 300) };
            }
          }
        }
        if (generation !== this.mediaGeneration) return;
        await writeFile(requestFile, JSON.stringify(request));
        const result = await exec("node", [appHome() + "/mods/reader/renderer/render.mjs", requestFile]);
        if (result.code !== 0) throw new Error(result.stderr || "Renderer failed");
        const blocks = JSON.parse(result.stdout);
        if (generation === this.mediaGeneration) this.media = blocks;
      } catch (e) {
        if (generation === this.mediaGeneration) this.mediaError = "Media preview failed. Run scripts/install.sh to install the renderer. " + String(e?.message || e).slice(0, 250);
      } finally {
        try { await unlink(requestFile); } catch {}
      }
      if (generation === this.mediaGeneration) { this.mediaBusy = false; cx.notify(); }
    });
  }

  render(cx) {
    this.prepareMedia(cx);
    this.inlineNoteIds = new Set();
    this.inlineDraft = false;
    const t = theme();
    const button = (id, label, action, active = false) => div().id(id).px(10).py(6).rounded(6)
      .cursor_pointer().bg(active ? t.accent : t.raised).text_color(active ? t.accent_foreground : t.foreground)
      .hover(s => s.bg(active ? t.accent : t.hover)).on_click(action).child(label);
    const filename = this.file.split(/[\\/]/).pop();
    const kind = this.isImage ? this.file.split(".").pop().toUpperCase() : "Markdown";
    const preview = this.media?.find(b => b.type === "image");
    const pending = this.reviewState(), groupCount = groupNotes(pending).length;
    return v_flex().id("reader").size_full().min_h(0)
      .track_focus(this.reviewFocus)
      .on_mouse_down("left", (_event, cx) => { if (this.selectionAnchor) { this.selectionAnchor = null; cx.notify(); } })
      .on_key_down((event, cx) => this.typeNote(event, cx))
      .on_size_change((size, cx) => { if (this.width !== size.width || this.height !== size.height) { this.width = size.width; this.height = size.height; cx.notify(); } })
      .bg(t.surface).text_color(t.foreground)
      .when(!this.embedded, el => el.on_drop((event, cx) => { if (event.paths?.length) this.open(event.paths[0], cx); }))
      .when(!this.embedded, el => el.child(h_flex().px(16).py(12).gap(10).items_center().border_b(1).border_color(t.border)
        .child(div().text_size(14).font_semibold().child("Reader"))
        .child(div().flex_1().min_w(0).truncate().text_size(12).text_color(t.muted).child(filename || "Markdown & images"))
        .when(Boolean(this.file), el => el.child(div().px(7).py(3).rounded(4).bg(t.raised).text_size(10).text_color(t.muted).child(kind)))))
      .when(!this.embedded, el => el.child(h_flex().px(16).py(10).gap(6).items_center().text_size(12)
        .child(Input.new(this.input).flex_1().min_w(0).h(32).px(10).rounded(6).bg(t.background).border_1().border_color(t.border))
        .child(button("open", "Open", (_e, cx) => this.open(this.input.value(), cx), true))
        .when(Boolean(this.file), el => el.child(button("reload", "↻", (_e, cx) => { this.mediaKey = ""; this.reload(cx); cx.notify(); })))))
      .when(this.text !== null, el => el.child(h_flex().px(12).py(10).gap(6).items_center().text_size(12)
        .when(!this.isImage && !this.machine, el => el
          .child(button("preview", "Read", (_e, cx) => { this.mode = "preview"; cx.notify(); }, this.mode === "preview"))
          .child(button("edit", "Edit", (_e, cx) => this.edit(cx), this.mode === "edit")))
        .when(!this.isImage && this.mode === "preview", el => el.child(button("review-notes", "Notes (" + this.notes().length + ")", (_e, cx) => {
          this.reviewing = !this.reviewing; cx.notify();
        }, this.reviewing)))
        .when(Boolean(this.isImage && preview), el => el
          .child(button("image-fit", this.actualSize ? "Fit to pane" : "Actual size", (_e, cx) => { this.actualSize = !this.actualSize; cx.notify(); }))
          .child(div().text_color(t.muted).child(preview ? preview.width + " × " + preview.height : "")))
        .child(div().flex_1())
        .child(div().text_size(11).text_color(this.dirty() ? t.working : t.muted)
          .child(this.dirty() ? "Unsaved draft" : this.machine ? "Remote · read only" : this.isImage ? "Image preview" : "Saved"))
        .when(this.dirty(), el => el
          .child(button("discard", "Discard", (_e, cx) => this.discard(cx)))
          .child(button("save", this.saving ? "Saving…" : "Save", (_e, cx) => this.save(cx), true)))))
      .when(Boolean(this.error), el => el.child(div().mx(16).mb(10).p(12).rounded(6).bg(t.raised).text_size(12).text_color(t.blocked).child(this.error)))
      .when(!this.isImage && this.mode === "preview" && this.reviewing, el => el.child(v_flex().px(12).py(8).gap(6).border_b(1).border_color(t.border)
        .child(div().text_size(11).text_color(this.selectionAnchor || this.noteDraft ? t.accent : t.muted).child(this.selectionAnchor || this.noteDraft ? "Text highlighted · type a note · Enter saves · Esc cancels" : "Highlight text, then type a note · Enter saves · Esc cancels"))
        .when(pending.notes.length > 0 || Boolean(this.noteDraft), el => el.child(h_flex().gap(8).items_center()
          .child(div().flex_1().text_size(11).text_color(t.muted).child(pending.notes.length + " notes → " + groupCount + " agents"))
          .child(button("send-notes", this.sending ? "Sending…" : "Send to agents", (_e, cx) => this.sendNotes(cx), true).disabled(this.sending))))
        .when(Boolean(this.sendMessage), el => el.child(div().text_size(12).text_color(this.sendError ? t.blocked : t.done).child(this.sendMessage)))))
      .when(Boolean(this.noteError), el => el.child(div().px(12).py(6).text_size(12).text_color(t.blocked).child(this.noteError)))
      .child(this.mode === "edit" && this.editor
        ? Editor.new(this.editor).flex_1().min_h(0)
        : div().id("document").flex_1().min_h(0).overflow_scroll().p(24).bg(this.isImage ? t.background : t.surface)
          .child(this.text !== null
            ? v_flex().gap(16).w_full()
              .when(this.isImage, el => el.items_center())
              .when(this.mediaBusy, el => el.child(div().text_size(12).text_color(t.muted).child("Preparing preview…")))
              .when(Boolean(this.mediaError), el => el.child(div().text_color(t.blocked).child(this.mediaError)))
              .children((this.media || [{ type: "markdown", text: this.text }]).map((block, index) => {
                if (block.type === "image") {
                  const available = Math.max(1, (this.width || 560) - 48);
                  const natural = block.width / (block.pixelRatio || 1);
                  const width = this.isImage && this.actualSize ? natural : Math.min(natural, available,
                    this.isImage ? Math.max(80, (this.height || 600) - 220) * block.width / block.height : Infinity);
                  return v_flex().gap(8).child(image(block.path).w(width).h(width * block.height / block.width))
                    .when(Boolean(block.alt) && !this.isImage, el => el.child(div().text_size(12).text_color(t.muted).child(block.alt)));
                }
                if (block.type === "error") return div().p(12).rounded(6).bg(t.raised).text_size(12).text_color(t.blocked).child(block.text);
                return this.markdownBlock(block, index, cx);
              }))
              .when(this.reviewing && Boolean(this.noteDraft) && !this.inlineDraft, el => el.child(this.noteEntry()))
              .when(this.reviewing, el => el.children(this.notes().filter(note => !this.inlineNoteIds.has(note.id) && note.id !== this.noteDraft?.id).map(note => this.noteCard(note, cx, true))))
            : v_flex().w_full().py(48).gap(12).items_center()
              .child(div().text_size(28).text_color(t.accent).child("▤"))
              .child(div().text_size(20).font_semibold().child(this.loading ? "Opening document…" : "A little room to read"))
              .child(div().text_size(13).text_color(t.muted).child("Drop Markdown or an image here"))
              .child(div().text_size(12).text_color(t.dim).child("or enter a file path above"))));
  }
}
