// The browser host owns task identity, observations and dispatch.
// No model-specific API, arbitrary script execution, cookies or raw CDP surface.
import { createHash, randomUUID } from "node:crypto";
import { deferBrowserStop } from "./browser-navigation.mjs";
import { createBrowserGuards } from "./browser-guards.mjs";

const WORLD = 1001;
const TRUST = "untrusted-site-content";

// Injected into every isolated-world call. It traverses same-origin frames
// (SEI builds its tree, toolbar and forms inside nested iframes) and translates
// their coordinates to the top-level viewport that Input.dispatchMouseEvent and
// elementFromPoint use. Cross-origin frames stop at the frame element.
const FRAME_HELPERS = `
const __owDocs = () => {
  const list = [];
  const walk = (doc, depth) => {
    if (!doc || !doc.documentElement || depth > 8) return;
    list.push(doc);
    let frames = [];
    try { frames = [...doc.querySelectorAll('iframe,frame')]; } catch { frames = []; }
    for (const frame of frames) {
      let child = null;
      try { child = frame.contentDocument; } catch { child = null; }
      if (child && child.documentElement) walk(child, depth + 1);
    }
  };
  try { walk(document, 0); } catch { list.push(document); }
  return list.length ? list : [document];
};
const __owWindowOf = (el) => el?.ownerDocument?.defaultView || window;
const __owStyleOf = (el) => __owWindowOf(el).getComputedStyle(el);
const __owTopRect = (el) => {
  let rect;
  try { rect = el.getBoundingClientRect(); } catch { return null; }
  let left = rect.left, top = rect.top, right = rect.right, bottom = rect.bottom;
  let doc = el.ownerDocument;
  for (let depth = 0; doc && doc !== document && depth < 8; depth += 1) {
    const win = doc.defaultView;
    const frame = win && win.frameElement;
    if (!frame) return null;
    const fr = frame.getBoundingClientRect();
    const cl = fr.left + (frame.clientLeft || 0);
    const ct = fr.top + (frame.clientTop || 0);
    const cw = frame.clientWidth || fr.width;
    const ch = frame.clientHeight || fr.height;
    left = Math.max(left + cl, cl);
    right = Math.min(right + cl, cl + cw);
    top = Math.max(top + ct, ct);
    bottom = Math.min(bottom + ct, ct + ch);
    if (right <= left || bottom <= top) return { left, top, right, bottom, width: 0, height: 0 };
    doc = frame.ownerDocument;
  }
  return { left, top, right, bottom, width: Math.max(0, right - left), height: Math.max(0, bottom - top) };
};
const __owDeepPoint = (x, y) => {
  let doc = document, px = x, py = y;
  for (let depth = 0; depth < 8; depth += 1) {
    let hit = null;
    try { hit = doc.elementFromPoint(px, py); } catch { hit = null; }
    if (!hit) return null;
    if (hit.tagName !== 'IFRAME' && hit.tagName !== 'FRAME') return hit;
    let child = null;
    try { child = hit.contentDocument; } catch { child = null; }
    if (!child) return hit;
    const rect = hit.getBoundingClientRect();
    px -= rect.left + (hit.clientLeft || 0);
    py -= rect.top + (hit.clientTop || 0);
    doc = child;
  }
  return null;
};
const __owDeepActive = () => {
  let el = document.activeElement;
  for (let depth = 0; depth < 8; depth += 1) {
    if (!el) return null;
    if (el.tagName !== 'IFRAME' && el.tagName !== 'FRAME') return el;
    let child = null;
    try { child = el.contentDocument; } catch { child = null; }
    const next = child && child.activeElement;
    if (!next) return el;
    el = next;
  }
  return el;
};
const __owDocUrl = (el) => {
  try { return el?.ownerDocument?.location?.href || location.href; } catch { return location.href; }
};
const __owText = (docs) => docs.map((doc) => { try { return doc.body?.innerText || ''; } catch { return ''; } }).filter(Boolean).join('\\n');
`;

// The observe/action functions below are serialized and run in the page's
// isolated world, where FRAME_HELPERS defines these names. Declarations here
// exist only for type checking and are never called in Node.
/** @returns {any} */ function __owDocs() { throw new Error("isolated-world helper"); }
/** @returns {any} */ function __owWindowOf(_el) { throw new Error("isolated-world helper"); }
/** @returns {any} */ function __owStyleOf(_el) { throw new Error("isolated-world helper"); }
/** @returns {any} */ function __owTopRect(_el) { throw new Error("isolated-world helper"); }
/** @returns {any} */ function __owDeepPoint(_x, _y) { throw new Error("isolated-world helper"); }
/** @returns {any} */ function __owDeepActive() { throw new Error("isolated-world helper"); }
/** @returns {string} */ function __owDocUrl(_el) { throw new Error("isolated-world helper"); }
/** @returns {string} */ function __owText(_docs) { throw new Error("isolated-world helper"); }

export class BrowserTaskError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}
const fail = (code, message) => { throw new BrowserTaskError(code, message); };
export function browserTaskUrl(value) {
  let url;
  try { url = new URL(value); } catch { fail("invalid_url", "Use a complete HTTP or HTTPS website address."); }
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) {
    fail("invalid_url", "Use HTTP or HTTPS without credentials in the address.");
  }
  return url;
}
function safeUrl(value) {
  try { const url = new URL(value); return `${url.origin}${url.pathname}`; } catch { return ""; }
}
function originOf(value) {
  try { return new URL(value).origin; } catch { return null; }
}

// After click, key or scroll: wait for navigation, network idle and a DOM that
// stops changing structure (text-only tickers and clocks do not count).
const SETTLE_MS = 3000;
const QUIET_MS = 250;
const NAMED_KEYS = { Enter: "Enter", Tab: "Tab", Escape: "Escape", ArrowDown: "Down", ArrowUp: "Up", ArrowLeft: "Left", ArrowRight: "Right",
  Backspace: "Backspace", Delete: "Delete", Space: "Space", Home: "Home", End: "End", PageUp: "PageUp", PageDown: "PageDown" };
const KEY_MODIFIERS = { control: "control", command: "meta", shift: "shift", option: "alt" };
// Clipboard, window, app-switch, screenshot and developer-tool chords stay
// unavailable. "primary" is control or command.
const BLOCKED_CHORDS = [
  ["primary", "c"], ["primary", "x"], ["primary", "v"], ["control", "k"], ["control", "y"],
  ["primary", "q"], ["primary", "w"], ["primary", "h"], ["primary", "m"], ["primary", "n"], ["primary", "t"],
  ["primary", "Tab"], ["primary", "Space"], ["primary", "Escape"], ["option", "Tab"], ["option", "Space"], ["option", "Escape"],
  ["primary", "shift", "3"], ["primary", "shift", "4"], ["primary", "shift", "5"], ["primary", "shift", "6"],
  ["primary", "shift", "i"], ["primary", "shift", "j"], ["primary", "option", "i"], ["primary", "option", "j"],
  ["command", "control", "f"], ["command", "option", "d"], ["command", "control", "q"], ["command", "shift", "q"],
].map((parts) => ({ key: parts.at(-1), modifiers: parts.slice(0, -1) }));
// Chromium on macOS runs these through the app menu, not page key events.
const EDIT_COMMANDS = { a: "selectAll", z: "undo", "shift+z": "redo" };
const ACTION_TYPES = ["click", "fill", "select", "set_checked", "key", "scroll", "reveal", "attach"];
/** As many files as the approval card lists; the broker refuses more. */
const MAX_FILES = 20;
const PREPARE_CODES = ["stale_observation", "stale_element", "use_attach", "unverifiable_focus", "element_disabled", "element_outside_viewport",
  "element_obscured", "not_editable", "not_selectable", "option_unavailable", "not_checkable", "outside_viewport"];

/** @param {{ key?: unknown, modifiers?: unknown }} action */
function resolveKey(action) {
  /** @type {string[]} */
  const modifiers = action.modifiers === undefined ? [] : Array.isArray(action.modifiers) ? action.modifiers : fail("invalid_key", "Modifiers must be a list.");
  if (modifiers.length > 3 || new Set(modifiers).size !== modifiers.length || !modifiers.every((name) => Object.hasOwn(KEY_MODIFIERS, name))) {
    fail("invalid_key", "Modifiers are control, command, shift or option, each at most once.");
  }
  const raw = typeof action.key === "string" ? action.key : "";
  const named = Object.hasOwn(NAMED_KEYS, raw) ? raw : null;
  const character = /^[a-zA-Z0-9]$/.test(raw) ? raw.toLowerCase() : null;
  if (!named && !character) fail("invalid_key", "Use Enter, Tab, Escape, arrows, Backspace, Delete, Space, Home, End, PageUp, PageDown, or a letter or digit with control or command.");
  if (character && !modifiers.some((name) => name === "control" || name === "command")) fail("invalid_key", "Letters and digits need control or command. Use fill for text.");
  const base = named ?? character;
  const held = new Set(modifiers);
  const holds = (name) => name === "primary" ? held.has("control") || held.has("command") : held.has(name);
  if (BLOCKED_CHORDS.some((chord) => chord.key === base && chord.modifiers.every(holds))) {
    fail("blocked_shortcut", "Clipboard and browser or system escape shortcuts are unavailable. Use fill, select or observed page controls.");
  }
  const primary = held.has("control") || held.has("command");
  const extra = modifiers.filter((name) => name !== "control" && name !== "command").sort().join("+");
  const edit = primary && character && !(held.has("control") && held.has("command")) ? EDIT_COMMANDS[extra ? `${extra}+${character}` : character] : undefined;
  return { keyCode: named ? NAMED_KEYS[named] : character.toUpperCase(), modifiers: modifiers.map((name) => KEY_MODIFIERS[name]),
    chord: [...modifiers].sort().concat(base).join("+"), ...(edit ? { edit } : {}) };
}

// Runs in Electron's isolated world. It has DOM access but no page globals,
// Node, IPC, browser profile or network tools. References never enter page DOM.
// Refs live in this world for the document's lifetime: the same element keeps
// the same ref across observations, so one observation can drive many actions.
function observePage(id, options = {}) {
  const { mode = "full", query = null } = options;
  const interactive = mode === "interactive";
  const limit = Number.isInteger(options.limit) && options.limit > 0 ? Math.min(options.limit, 500) : interactive ? 200 : 500;
  const includeText = options.includeText ?? !interactive;
  const docs = __owDocs();
  const all = (selector) => docs.flatMap((doc) => { try { return [...doc.querySelectorAll(selector)]; } catch { return []; } });
  const tag = (el, name) => el?.tagName === name;
  // Site hints come from the browser guard configuration for this page's URL.
  // A hint reports matching labels (for example SEI's rgb(204, 158, 128) tree
  // labels for a process not shared with the current user) once per observation.
  const hints = [];
  for (const hint of Array.isArray(options.hints) ? options.hints : []) {
    try {
      if (!hint || typeof hint !== "object" || typeof hint.selector !== "string" || typeof hint.color !== "string") continue;
      if (hint.titlePrefix && !(document.title || "").trim().startsWith(hint.titlePrefix)) continue;
      const wantedColor = hint.color.replace(/\s+/g, "").toLowerCase();
      const labels = [];
      for (const doc of docs) {
        let nodes = [];
        try { nodes = [...doc.querySelectorAll(hint.selector)]; } catch { nodes = []; }
        for (const node of nodes) {
          const label = (node.innerText || node.textContent || "").trim();
          if (!label) continue;
          if (__owStyleOf(node).color.replace(/\s+/g, "").toLowerCase() === wantedColor) labels.push(label.slice(0, 80));
        }
      }
      if (!labels.length) continue;
      hints.push({ code: hint.code, message: hint.message, labels: [...new Set(labels)].slice(0, 8) });
    } catch { /* malformed hint config */ }
  }
  // Chromium's embedded PDF viewer lives in an extension frame whose toolbar is
  // not part of the page DOM. Report the viewer rectangle and the download arrow
  // position so the model can click it from an image observation instead of
  // guessing where the icon is.
  try {
    const viewers = [];
    for (const doc of docs) {
      try {
        if (!/pdf/i.test(doc.contentType || "")) continue;
        if (doc === document) {
          viewers.push({ left: 0, top: 0, width: innerWidth, height: innerHeight });
          continue;
        }
        const frame = doc.defaultView?.frameElement;
        const rect = frame ? __owTopRect(frame) : null;
        if (rect) viewers.push(rect);
      } catch { /* frame went away */ }
    }
    for (const node of all('embed[type="application/pdf"], object[type="application/pdf"]')) {
      const rect = __owTopRect(node);
      if (rect) viewers.push(rect);
    }
    const viewer = viewers.find((rect) => rect && rect.width > 120 && rect.height > 120);
    if (viewer) {
      hints.push({
        code: "embedded_pdf_viewer",
        message: "This page shows an embedded PDF viewer. Its toolbar is not in the DOM. Observe with includeImage and click the download arrow at the top right of the viewer, then call browser_download with the workspace path. Do not use Print or the three-dot menu.",
        viewer: { x: Math.round(viewer.left), y: Math.round(viewer.top), width: Math.round(viewer.width), height: Math.round(viewer.height) },
        download: { x: Math.round(viewer.left + viewer.width - 100), y: Math.round(viewer.top + 32) },
      });
    }
  } catch { /* best-effort viewer probe */ }
  const hintFields = hints.length ? { hints, notice: hints.map((hint) => hint.message).filter(Boolean).join(" ") } : {};
  const registry = globalThis.__openworkBrowserRefs ??= { byElement: new WeakMap(), byRef: new Map(), identities: new WeakMap(), next: 0,
    observations: new Map(), latest: null, last: null, describe: null, identify: null };
  const elements = [];
  registry.snapshots ??= new WeakMap();
  registry.optionRefs ??= new WeakMap();
  registry.shownOptions ??= new WeakMap();
  registry.nextOption ??= 0;
  const optionRef = option => {
    let entry = registry.optionRefs.get(option);
    if (!entry || entry.value !== option.value) {
      entry = { value: option.value, ref: `o${++registry.nextOption}` };
      registry.optionRefs.set(option, entry);
    }
    return entry.ref;
  };
  // Values the page or person filled (autofill, a typed address) stay in the page: the model sees
  // only whether a field is filled, unless the agent entered that exact value itself. In-page
  // staleness and verification checks read the real value (reveal).
  const entered = globalThis.__openworkAgentEntered ??= new WeakMap();
  const autocomplete = element => (element.getAttribute("autocomplete") || "").toLowerCase().split(/\s+/);
  const isPayment = element => autocomplete(element).some(token => token.startsWith("cc-"));
  const isCredential = element => element.matches('input[type="password"]')
    || autocomplete(element).some(token => ["current-password", "new-password", "one-time-code"].includes(token));
  // Passwords, one-time codes and card fields are never read back, even after the agent fills them.
  const isSensitive = element => isCredential(element) || isPayment(element);
  const isTextValue = element => tag(element, "TEXTAREA") ||
    tag(element, "INPUT") && !["button", "submit", "reset", "checkbox", "radio", "hidden", "file", "range", "color"].includes(element.type) ||
    element.isContentEditable || ["textbox", "combobox"].includes(element.getAttribute("role"));
  const candidates = all('a[href],button,input,textarea,select,[role],h1,h2,h3,h4,p,label,tr,table,main,aside,section,div,[contenteditable]:not([contenteditable="false"])');
  const withheld = new Set();
  const identities = new Set();
  for (const element of candidates) {
    if (!element || element.nodeType !== 1) continue;
    const input = tag(element, "INPUT"), textarea = tag(element, "TEXTAREA"), select = tag(element, "SELECT");
    const role = element.getAttribute("role");
    if (!input && !textarea && !select && !element.isContentEditable && !["textbox", "combobox"].includes(role)) continue;
    const value = input || textarea || select ? element.value : element.isContentEditable ? element.innerText : element.getAttribute("aria-valuetext") || element.textContent || "";
    const sensitive = isSensitive(element);
    if (value?.trim() && (sensitive || isTextValue(element) && entered.get(element) !== value)) withheld.add(value);
    // A public option label can itself be its backing value ("Plan 1" / "1").
    // Preserve that visible label; other backing identities remain private.
    if (select) for (const option of element.options) if (option.value?.trim() && !option.label.includes(option.value)) identities.add(option.value);
  }
  const escape = value => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const privateValues = [...withheld].sort((a, b) => b.length - a.length).map(escape);
  for (const value of [...identities].sort((a, b) => b.length - a.length)) {
    // Short backing IDs are common fragments of unrelated public labels:
    // "en" must not erase "French". They are private as complete tokens.
    privateValues.push(value.length < 5 ? `(?<![\\p{L}\\p{N}_])${escape(value)}(?![\\p{L}\\p{N}_])` : escape(value));
  }
  const privatePattern = privateValues.length ? new RegExp(privateValues.join("|"), "gu") : null;
  const text = (value, limit = 200) => {
    // Labels, referenced nodes, body text and titles can all echo a field's
    // withheld content. Redact before truncation, throughout the observation.
    const safe = privatePattern ? (value || "").replace(privatePattern, "[withheld]") : value || "";
    return safe.trim().slice(0, limit);
  };
  // browser_extract reads page text, which includes editable content and can echo field values.
  if (mode === "extract") return { title: text(document.title, 300), text: text(__owText(docs), 500_000), ...hintFields };
  const describe = (element, reveal = false) => {
    const doc = element.ownerDocument;
    const referenced = (attribute) => (element.getAttribute(attribute) || "").split(/\s+/)
      .map(id => doc.getElementById(id)?.textContent || "").join(" ").trim();
    const labelText = (label) => {
      const copy = label.cloneNode(true);
      if (copy && copy.nodeType === 1) for (const control of copy.querySelectorAll("input,textarea,select,button")) control.remove();
      return copy.textContent || "";
    };
    const input = tag(element, "INPUT");
    const textarea = tag(element, "TEXTAREA");
    const select = tag(element, "SELECT");
    // One-time codes and payment-card fields (cc-number, cc-csc, cc-exp...) never leave the page.
    const sensitive = isSensitive(element);
    const role = element.getAttribute("role");
    // Non-text backing values stay private, but still bind the internal
    // staleness check to the identity the page exposed when observed.
    const field = select || isTextValue(element) || reveal && input;
    const value = field ? input || textarea || select ? element.value : element.isContentEditable ? element.innerText : element.getAttribute("aria-valuetext") || element.textContent || "" : "";
    const mediaLabel = element.getAttribute("title") || element.getAttribute("alt") ||
      [...(typeof element.querySelectorAll === "function" ? element.querySelectorAll("[title],[alt]") : [])]
        .map((node) => node.getAttribute("alt") || node.getAttribute("title")).filter(Boolean).join(" ");
    const name = referenced("aria-labelledby") || element.getAttribute("aria-label") ||
      (input || textarea || select ? [...(element.labels || [])].map(labelText).join(" ") : "") ||
      (input && ["submit", "button", "reset"].includes(element.type) ? element.value : "") ||
      (!input && !textarea && !select ? (element.innerText || "").trim() : "") || mediaLabel ||
      element.getAttribute("placeholder") || element.getAttribute("name") || "";
    /** @type {{ tag: string, role: string | null, name: string, disabled: boolean, sensitive: boolean, required: boolean, readOnly: boolean,
     * type?: string, value?: string, valueTruncated?: boolean, filled?: boolean, valueWithheld?: boolean, checked?: boolean | "mixed", expanded?: boolean, selected?: boolean,
     * multiple?: boolean, options?: { value: string, label: string, selected?: boolean, disabled: boolean }[], optionsTruncated?: boolean,
     * selectedValues?: string[], valid?: boolean, validationMessage?: string, description?: string }} */
    const state = {
      tag: element.tagName.toLowerCase(), role: role || (input ? ["checkbox", "radio"].includes(element.type) ? element.type : ["button", "submit", "reset"].includes(element.type) ? "button" : element.type === "search" ? "searchbox" : "textbox" :
        { BUTTON: "button", A: "link", TEXTAREA: "textbox", SELECT: "combobox", H1: "heading", H2: "heading", H3: "heading", H4: "heading", TR: "row", TABLE: "table",
          IMG: element.hasAttribute("onclick") || element.hasAttribute("tabindex") ? "button" : "img" }[element.tagName]) ||
        (element.scrollHeight > element.clientHeight + 4 && /auto|scroll/.test(__owStyleOf(element).overflowY) ? "region" : "text"),
      name: text(name),
      disabled: element.matches(":disabled") || element.getAttribute("aria-disabled") === "true" || !!element.closest("[inert]"),
      sensitive,
      required: element.required === true || element.getAttribute("aria-required") === "true",
      readOnly: element.readOnly === true || element.getAttribute("aria-readonly") === "true",
    };
    if (input) state.type = element.type;
    if (field) {
      if (reveal || (!sensitive && !select && entered.get(element) === value)) { state.value = value.slice(0, 8000); state.valueTruncated = value.length > 8000; }
      else { state.filled = value.length > 0; state.valueWithheld = true; }
    }
    if (input && ["checkbox", "radio"].includes(element.type)) state.checked = element.indeterminate ? "mixed" : element.checked;
    else if (element.hasAttribute("aria-checked")) state.checked = element.getAttribute("aria-checked") === "mixed" ? "mixed" : element.getAttribute("aria-checked") === "true";
    if (element.hasAttribute("aria-expanded")) state.expanded = element.getAttribute("aria-expanded") === "true";
    if (element.hasAttribute("aria-selected")) state.selected = element.getAttribute("aria-selected") === "true";
    if (select && !sensitive) {
      const chosen = [...element.selectedOptions].map(option => option.value);
      const shown = reveal || entered.get(element) === JSON.stringify(chosen);
      state.multiple = element.multiple;
      state.options = [...element.options].slice(0, 200).map(option => ({ value: optionRef(option), label: text(option.label),
        ...(shown ? { selected: option.selected } : {}), disabled: option.disabled || (tag(option.parentElement, "OPTGROUP") && option.parentElement.disabled) }));
      state.optionsTruncated = element.options.length > 200;
      if (shown) { state.selectedValues = [...element.selectedOptions].slice(0, 200).map(optionRef); delete state.value; delete state.valueTruncated; delete state.filled; delete state.valueWithheld; }
      else { delete state.value; delete state.valueTruncated; state.filled = chosen.length > 0; state.valueWithheld = true; }
    }
    if (element.validity || element.hasAttribute("aria-invalid")) {
      state.valid = (element.validity?.valid ?? true) && !["true", "grammar", "spelling"].includes(element.getAttribute("aria-invalid"));
      // A page can echo a field's value into its error or description text.
      state.validationMessage = sensitive || state.valueWithheld || select ? "" : text(element.validationMessage || referenced("aria-errormessage"), 1000);
    }
    const description = referenced("aria-describedby");
    if (description && !sensitive && !state.valueWithheld && !select) state.description = text(description, 1000);
    return state;
  };
  // A control keeps its ref while it stays the same kind of control with the
  // same accessible name. Values, checked state and validity may change.
  // Editable text controls derive their name from content, so use only labels.
  const identify = (element, control) => JSON.stringify([control.tag, control.role, control.type ?? null, control.sensitive,
    element.isContentEditable || ["textbox", "combobox", "searchbox"].includes(control.role) && !(tag(element, "INPUT") || tag(element, "TEXTAREA") || tag(element, "SELECT"))
      ? [element.getAttribute("aria-label"), element.getAttribute("aria-labelledby")] : control.name]);
  const compact = (ref, control, visible) => {
    /** @type {Record<string, unknown>} */
    const item = { ref, role: control.role, name: control.name.slice(0, 120) };
    if (control.type && !["text", "submit", "button"].includes(control.type)) item.type = control.type;
    if (control.value !== undefined && control.value !== "" && !control.options) item.value = control.value.length > 300 ? `${control.value.slice(0, 300)}…` : control.value;
    if (control.valueWithheld) { item.filled = control.filled === true; item.valueWithheld = true; }
    if (control.checked !== undefined) item.checked = control.checked;
    if (control.selected) item.selected = true;
    if (control.expanded !== undefined) item.expanded = control.expanded;
    if (control.disabled) item.disabled = true;
    if (control.readOnly) item.readOnly = true;
    if (control.required) item.required = true;
    if (control.sensitive) item.sensitive = true;
    if (control.valid === false) item.invalid = control.validationMessage || true;
    if (control.options) {
      item.options = control.options.slice(0, 50).map((option) => ({ value: option.value, label: option.label, ...(option.selected ? { selected: true } : {}), ...(option.disabled ? { disabled: true } : {}) }));
      if (control.multiple) item.multiple = true;
      if (control.optionsTruncated || control.options.length > 50) item.optionsTruncated = true;
    }
    if (control.description) item.description = control.description.slice(0, 200);
    if (!visible) item.offscreen = true;
    return item;
  };
  const targets = all(interactive
    ? 'a[href],button,input:not([type="hidden"]),textarea,select,summary,[contenteditable]:not([contenteditable="false"]),[tabindex]:not([tabindex="-1"]),[role="button"],[role="link"],[role="checkbox"],[role="radio"],[role="switch"],[role="tab"],[role="menuitem"],[role="menuitemcheckbox"],[role="menuitemradio"],[role="option"],[role="combobox"],[role="textbox"],[role="searchbox"],[role="slider"],[role="spinbutton"],[role="listbox"],[role="treeitem"],img[onclick],img[title][tabindex]'
    : 'a[href],button,input,textarea,select,[role],h1,h2,h3,h4,p,label,tr,table,main,aside,section,div,[contenteditable]:not([contenteditable="false"])');
  const scrollRegions = [];
  const items = [];
  let scanned = 0, truncated = false;
  for (const element of targets) {
    if (!element || element.nodeType !== 1) continue;
    // An associated label already supplies the control's accessible name.
    // Returning it again makes ordinary name-based form targets ambiguous.
    if (tag(element, "LABEL") && element.control) continue;
    if (++scanned > 6000 || items.length >= limit) { truncated = true; break; }
    const rect = element.getBoundingClientRect();
    const style = __owStyleOf(element);
    if (!rect.width || !rect.height || style.visibility !== "visible" || style.display === "none") continue;
    const scrollable = element.scrollHeight > element.clientHeight + 4 && /auto|scroll/.test(style.overflowY);
    if (!interactive && element.tagName === "DIV" && !element.hasAttribute("role") && !element.isContentEditable && !scrollable) continue;
    if (scrollable) scrollRegions.push([text(element.getAttribute("aria-label") || element.id), element.scrollTop, element.scrollHeight, element.clientHeight]);
    const control = describe(element);
    if (query) {
      const match = (actual, expected) => !expected || (query.exact === false ? actual.toLowerCase().includes(expected.toLowerCase()) : actual.toLowerCase() === expected.toLowerCase());
      if (!match(control.role, query.role) || !match(control.name, query.name) || !match(control.name, query.text)) continue;
    }
    let ref = registry.byElement.get(element);
    if (!ref) { ref = `e${++registry.next}`; registry.byElement.set(element, ref); }
    // A control moved out of and back into the document keeps its ref.
    if (registry.byRef.get(ref)?.deref() !== element) registry.byRef.set(ref, new WeakRef(element));
    registry.identities.set(element, identify(element, control));
    // Coordinates are translated to the top-level viewport so image clicks,
    // bounds and hit tests agree across iframes.
    const topRect = __owTopRect(element);
    let left = Math.max(0, rect.left), top = Math.max(0, rect.top), right = Math.min(__owWindowOf(element).innerWidth, rect.right), bottom = Math.min(__owWindowOf(element).innerHeight, rect.bottom);
    for (let parent = element.parentElement; parent && right > left && bottom > top; parent = parent.parentElement) {
      const parentStyle = __owStyleOf(parent), clip = parent.getBoundingClientRect();
      if (/auto|scroll|hidden|clip/.test(parentStyle.overflowX)) { left = Math.max(left, clip.left); right = Math.min(right, clip.right); }
      if (/auto|scroll|hidden|clip/.test(parentStyle.overflowY)) { top = Math.max(top, clip.top); bottom = Math.min(bottom, clip.bottom); }
    }
    const visible = (right > left && bottom > top) && !!topRect && topRect.width > 0 && topRect.height > 0
      && topRect.right > 0 && topRect.bottom > 0 && topRect.left < innerWidth && topRect.top < innerHeight;
    const item = compact(ref, control, visible);
    items.push(item);
    // Only options the model was shown can be chosen; a truncated list hides the rest.
    if (Array.isArray(item.options)) registry.shownOptions.set(element, new Set((interactive ? item.options : control.options).map((option) => option.value)));
    // The real value the agent last observed: actions are refused if the page or person changed it since.
    registry.snapshots.set(element, JSON.stringify(describe(element, true)));
    if (!interactive) elements.push({ ref, ...control, visible, needsReveal: left > rect.left || top > rect.top || right < rect.right || bottom < rect.bottom,
      bounds: topRect ? { x: topRect.left, y: topRect.top, width: topRect.width, height: topRect.height } : { x: rect.x, y: rect.y, width: rect.width, height: rect.height },
      ...(element.ownerDocument !== document ? { frame: __owDocUrl(element) } : {}) });
  }
  for (const [ref, weak] of registry.byRef) if (!weak.deref()?.isConnected) registry.byRef.delete(ref);
  registry.describe = describe;
  registry.optionRef = optionRef;
  registry.identify = identify;
  registry.isCredential = isCredential;
  registry.observations.set(id, { createdAt: performance.now(), width: innerWidth, height: innerHeight, x: scrollX, y: scrollY });
  registry.latest = id;
  for (const old of registry.observations.keys()) { if (registry.observations.size <= 20) break; registry.observations.delete(old); }
  // Observing the same document again reports what changed since the last
  // unfiltered observation in this mode, so the model need not reread it.
  let diff;
  if (!query) {
    const current = new Map(items.map((item) => [item.ref, JSON.stringify(item)]));
    const previous = registry.last?.mode === mode ? registry.last.items : null;
    if (previous) {
      const added = [...current.keys()].filter((ref) => !previous.has(ref));
      const changed = [...current.keys()].filter((ref) => previous.has(ref) && previous.get(ref) !== current.get(ref));
      diff = { added, removed: [...previous.keys()].filter((ref) => !current.has(ref)), changed, unchanged: current.size - added.length - changed.length };
    }
    registry.last = { mode, items: current };
  }
  const focused = registry.byElement.get(__owDeepActive());
  // A card field shows its digits in an image. Page script can copy a typed or autofilled
  // password or code into visible text, then clear, hide or remove the field: no image while
  // the document has such a field anywhere, or after the agent filled one in it.
  const onScreen = (element) => { const rect = element.getBoundingClientRect(); return rect.width > 0 && rect.height > 0; };
  const payment = [...candidates].some((element) => element.nodeType === 1 && isPayment(element) && onScreen(element));
  const credential = globalThis.__openworkCredentialEntered === true
    || [...candidates].some((element) => element.nodeType === 1 && isCredential(element));
  const page = { viewport: { width: innerWidth, height: innerHeight }, scroll: { x: scrollX, y: scrollY }, hasPaymentField: payment, hasCredentialField: credential };
  const bodyText = () => __owText(docs);
  if (!interactive) {
    return { truncated, scrollRegions, title: text(document.title, 300), ...(includeText ? { text: text(bodyText(), 16000) } : {}), elements,
      ...page, ...(diff ? { diff } : {}), ...(focused ? { focused } : {}), ...hintFields,
      limitations: ["DOM references include same-origin frames; cross-origin frames and canvas are visible only in images."] };
  }
  const shown = diff ? items.filter((item) => diff.added.includes(item.ref) || diff.changed.includes(item.ref)) : items;
  const status = all('[role="alert"],[role="status"],[aria-live]:not([aria-live="off"]),output')
    .filter((element) => element.nodeType === 1 && element.getClientRects().length > 0)
    .map((element) => text(element.innerText || "", 300)).filter(Boolean).slice(0, 5);
  return { mode, title: text(document.title, 300), elements: shown, ...(diff ? { diff } : {}), ...(focused ? { focused } : {}),
    ...(status.length ? { status } : {}), ...(truncated ? { truncated } : {}), ...(includeText ? { text: text(bodyText(), 16000) } : {}),
    ...hintFields, ...page };
}
// Records when the document last changed structure. Text-only changes (live
// counters, clocks) are ignored; elements appearing, disappearing, showing,
// hiding or turning busy are not.
function readSettle(arm) {
  let state = globalThis.__openworkBrowserSettle;
  if (!state) state = globalThis.__openworkBrowserSettle = { at: performance.now(), observed: new WeakSet() };
  state.observed ??= new WeakSet();
  for (const doc of __owDocs()) {
    if (state.observed.has(doc)) continue;
    state.observed.add(doc);
    try {
      new MutationObserver((records) => {
        if (records.some((record) => record.type === "attributes" || [...record.addedNodes, ...record.removedNodes].some((node) => node.nodeType === Node.ELEMENT_NODE))) state.at = performance.now();
      }).observe(doc, { subtree: true, childList: true, attributes: true, attributeFilter: ["hidden", "disabled", "aria-busy", "aria-hidden", "open"] });
    } catch { /* document went away */ }
  }
  if (arm) state.at = performance.now();
  const docs = __owDocs();
  const busy = docs.some((doc) => { try { return !!doc.querySelector('[aria-busy="true"]'); } catch { return false; } });
  return { quietMs: performance.now() - state.at, readyState: document.readyState, busy, textChars: (__owText(docs) || "").trim().length };
}
// What stands between the agent and the page's content: a cookie or consent wall, or a human-verification check.
// Only kinds and a character count leave the page, never its text.
function readBlockers() {
  const docs = __owDocs();
  const shown = (element) => { const rect = element.getBoundingClientRect(); return rect.width > 40 && rect.height > 20 && __owStyleOf(element).visibility !== "hidden"; };
  const any = (selectors) => docs.some((doc) => selectors.some((selector) => { try { return [...doc.querySelectorAll(selector)].some(shown); } catch { return false; } }));
  const consent = /^consent\./.test(location.hostname) || any(["#onetrust-banner-sdk", "#onetrust-consent-sdk", "#CybotCookiebotDialog", "#didomi-host",
    ".fc-consent-root", "[id^='sp_message_container']", "#qc-cmp2-container", "#truste-consent-track", "#usercentrics-root", "#cmpbox",
    "form[action*='consent.']", "ytd-consent-bump-v2-lightbox", "[aria-modal='true'][aria-label*='cookie' i]", "[role='dialog'][aria-label*='cookie' i]", "[role='dialog'][aria-label*='consent' i]"]);
  const challenge = /^(just a moment|attention required|are you a robot|prove your humanity|verify you are human|security check|access denied)/i.test(document.title.trim())
    || any(["iframe[src*='challenges.cloudflare.com']", "iframe[src*='recaptcha']", "iframe[src*='hcaptcha.com']", "#challenge-form", "#px-captcha", "#captcha-container"]);
  return { blocker: challenge ? "bot_check" : consent ? "consent" : null, textChars: (__owText(docs) || "").trim().length };
}
const BLOCKER_NEXT = {
  consent: "A cookie or consent dialog covers this page. Observe it (mode interactive) and choose the option the person would want, the most private one such as Reject all unless they said otherwise, then continue.",
  bot_check: "The site is showing a human-verification check the agent must not solve. Tell the person and let them complete it in the browser view, then observe again.",
};
// Failures that are the page being busy, not something for a person to fix: the tab stays usable.
const TRANSIENT_CODES = new Set(["page_changed", "busy", "navigation_timeout", "download_missing", "download_incomplete"]);
function prepareAction(id, action) {
  const registry = globalThis.__openworkBrowserRefs;
  const observation = registry?.observations.get(id);
  if (!observation) throw new Error("stale_observation");
  const tag = (el, name) => el?.tagName === name;
  // Image coordinates are only meaningful for the latest, unchanged view.
  if (action.type === "click" && !action.ref && (registry.latest !== id || performance.now() - observation.createdAt > 60_000
    || observation.width !== innerWidth || observation.height !== innerHeight || observation.x !== scrollX || observation.y !== scrollY)) throw new Error("stale_observation");
  const element = action.ref ? registry.byRef.get(action.ref)?.deref() : null;
  if (action.ref && (!element || !element.isConnected)) throw new Error("stale_element");
  const control = element ? registry.describe(element) : null;
  // The control must still be what the model saw: same kind and name.
  if (element && registry.identities.get(element) !== registry.identify(element, control)) throw new Error("stale_element");
  if (control?.disabled) throw new Error("element_disabled");
  if (action.type === "key") {
    if (element) {
      const doc = element.ownerDocument;
      if (doc.activeElement !== element) element.focus();
      if (doc.activeElement !== element) throw new Error("unverifiable_focus");
    }
    const active = __owDeepActive();
    if (active?.matches?.('input[type="file"]')) throw new Error("use_attach");
    // Only a directly focused, observed control can receive keys. Frames and
    // generic containers can conceal a different focused descendant.
    if (!active?.matches?.('input,textarea,select,button,a,[contenteditable]:not([contenteditable="false"]),[role="textbox"],[role="combobox"],[role="listbox"],[role="option"],[role="checkbox"],[role="radio"],[role="switch"]')
      || !registry.byElement.has(active)) throw new Error("unverifiable_focus");
  }
  // Bind the action to what the agent observed: a value changed by the page or
  // person since then needs a fresh observation.
  const target = element || (action.type === "key" ? __owDeepActive() : null);
  if (target && registry.snapshots.get(target) !== JSON.stringify(registry.describe(target, true))) throw new Error("stale_observation");
  const describeTarget = (el) => {
    if (!el || el.nodeType !== 1) return null;
    const parts = [];
    const push = (value) => { const clean = typeof value === "string" ? value.trim() : ""; if (clean && clean.length <= 200 && !parts.includes(clean)) parts.push(clean); };
    let node = el, href = null;
    for (let depth = 0; node && node.nodeType === 1 && depth < 4; depth += 1, node = node.parentElement) {
      for (const attribute of ["title", "aria-label", "alt", "value"]) push(node.getAttribute?.(attribute));
      if (["A", "BUTTON", "LABEL"].includes(node.tagName)) {
        push((node.innerText || "").trim());
        if (typeof node.querySelectorAll === "function") {
          for (const media of [...node.querySelectorAll("img[alt],img[title],[title]")].slice(0, 6)) {
            push(media.getAttribute("title") || media.getAttribute("alt"));
          }
        }
      }
      if (node.tagName === "A" && node.href) { href = node.href; break; }
      if (node.tagName === "FORM") { if (node.action) href = node.action; break; }
      if (node.tagName === "BUTTON" || (node.tagName === "INPUT" && ["submit", "button", "image"].includes(node.type))) break;
    }
    if (!href) { try { const actionable = el.closest?.("a[href],form[action]"); if (actionable) href = actionable.href || actionable.action || null; } catch { /* detached */ } }
    return { pageUrl: __owDocUrl(el), label: parts.join(" | ").slice(0, 600), href };
  };
  let x = action.x, y = action.y;
  let targetInfo = null;
  if (element) {
    const style = __owStyleOf(element);
    const win = __owWindowOf(element);
    let rect = element.getBoundingClientRect();
    if (style.visibility !== "visible" || style.display === "none" || !rect.width || !rect.height) throw new Error("stale_element");
    // Bring an observed control into view instead of asking for a scroll and
    // another observation; the hit test below still guards what is clicked.
    if (action.type === "reveal" || rect.x + rect.width / 2 < 0 || rect.y + rect.height / 2 < 0 || rect.x + rect.width / 2 >= win.innerWidth || rect.y + rect.height / 2 >= win.innerHeight) {
      element.scrollIntoView({ block: "center", inline: "nearest", behavior: "instant" });
      rect = element.getBoundingClientRect();
    }
    const top = __owTopRect(element);
    if (!top) throw new Error("element_outside_viewport");
    x = top.left + top.width / 2; y = top.top + top.height / 2;
    if (action.type !== "reveal" && (x < 0 || y < 0 || x >= innerWidth || y >= innerHeight)) throw new Error("element_outside_viewport");
    const hit = __owDeepPoint(x, y);
    if (action.type !== "reveal" && (!hit || (hit !== element && !element.contains(hit)))) throw new Error("element_obscured");
    targetInfo = describeTarget(element);
  }
  if (action.type === "reveal" && !element) throw new Error("stale_element");
  if (action.type === "fill") {
    const editable = tag(element, "TEXTAREA") || element?.isContentEditable || (tag(element, "INPUT") && ["text", "search", "email", "url", "tel", "number", "password", "date", "time", "datetime-local", "month", "week"].includes(element.type));
    if (!editable || control.readOnly) throw new Error("not_editable");
  }
  if (action.type === "select") {
    if (!tag(element, "SELECT") || (!element.multiple && action.values.length > 1)) throw new Error("not_selectable");
    for (const value of action.values) {
      // Option refs are opaque, belong to this control and must have been shown.
      if (!registry.shownOptions.get(element)?.has(value)) throw new Error("option_unavailable");
      const option = [...element.options].find(option => registry.optionRefs.get(option)?.ref === value && registry.optionRefs.get(option)?.value === option.value);
      if (!option || option.disabled || (tag(option.parentElement, "OPTGROUP") && option.parentElement.disabled)) throw new Error("option_unavailable");
    }
  }
  if (action.type === "set_checked") {
    const native = tag(element, "INPUT") && ["checkbox", "radio"].includes(element.type);
    if ((!native && !["checkbox", "radio", "switch"].includes(element?.getAttribute("role"))) || control.readOnly) throw new Error("not_checkable");
    if ((element.type === "radio" || element.getAttribute("role") === "radio") && !action.checked) throw new Error("not_checkable");
  }
  if ((action.type === "click" || action.type === "scroll") && (!Number.isFinite(x) || !Number.isFinite(y) || x < 0 || y < 0 || x >= innerWidth || y >= innerHeight)) throw new Error("outside_viewport");
  if (!element && action.type === "click") {
    const hit = __owDeepPoint(x, y);
    if (hit?.matches?.('input[type="file"]')) throw new Error("use_attach");
    targetInfo = describeTarget(hit);
  }
  return { x, y, unchanged: action.type === "set_checked" && control.checked === action.checked, ...(targetInfo ? { target: targetInfo } : {}) };
}
/** Whether this step would click, fill or press a key in a password or one-time-code field. */
function credentialTarget(id, action) {
  const registry = globalThis.__openworkBrowserRefs;
  if (!registry?.observations.get(id)) return false;
  const point = action.type === "click" && Number.isFinite(action.x) && Number.isFinite(action.y);
  const element = action.ref ? registry.byRef.get(action.ref)?.deref() : point ? __owDeepPoint(action.x, action.y) : __owDeepActive();
  // Clicking a label, or anything inside one, focuses its field.
  const control = element?.closest?.("label")?.control ?? element;
  return control?.isConnected === true && registry.isCredential(control);
}
function applyFormAction(action) {
  const registry = globalThis.__openworkBrowserRefs;
  const element = registry?.byRef.get(action.ref)?.deref();
  if (!element?.isConnected) throw new Error("stale_element");
  if (registry.identities.get(element) !== registry.identify(element, registry.describe(element))) throw new Error("stale_element");
  if (registry.snapshots.get(element) !== JSON.stringify(registry.describe(element, true))) throw new Error("stale_observation");
  const doc = element.ownerDocument;
  const win = __owWindowOf(element);
  const isTextarea = element.tagName === "TEXTAREA";
  // Once a password or code was filled in this document, it takes no more images.
  if (action.type === "fill" && registry.isCredential(element)) globalThis.__openworkCredentialEntered = true;
  // The agent may read back exactly what it entered.
  if (action.type === "fill" || action.type === "select") globalThis.__openworkAgentEntered?.set(element, action.type === "select"
    ? JSON.stringify([...element.options].filter(option => action.values.includes(registry.optionRefs.get(option)?.ref)).map(option => option.value))
    : isTextarea ? action.text.replace(/\r\n?/g, "\n") : action.text);
  element.focus();
  if (doc.activeElement !== element || !element.isConnected) throw new Error("stale_element");
  if (action.type === "select") {
    for (const option of element.options) option.selected = action.values.includes(registry.optionRefs.get(option)?.ref);
    if (!action.values.length) element.selectedIndex = -1;
    element.dispatchEvent(new win.Event("input", { bubbles: true }));
    element.dispatchEvent(new win.Event("change", { bubbles: true }));
    return { inserted: true };
  }
  if (action.type === "fill") {
    if (element.tagName === "INPUT" && ["date", "time", "datetime-local", "month", "week"].includes(element.type)) {
      Object.getOwnPropertyDescriptor(win.HTMLInputElement.prototype, "value").set.call(element, action.text);
      element.dispatchEvent(new win.Event("input", { bubbles: true }));
      element.dispatchEvent(new win.Event("change", { bubbles: true }));
      return { inserted: true };
    }
    if (element.isContentEditable) doc.getSelection()?.selectAllChildren(element);
    else element.select();
    if (doc.activeElement !== element || !element.isConnected) throw new Error("stale_element");
  }
  return { inserted: false };
}
async function verifyFormAction(action) {
  const registry = globalThis.__openworkBrowserRefs;
  const element = registry?.byRef.get(action.ref)?.deref();
  const deadline = performance.now() + 1500;
  let matchingSince = null, control;
  do {
    if (!element?.isConnected) throw new Error("stale_element");
    control = registry.describe(element, true);
    const matches = action.type === "set_checked" ? control.checked === action.checked
      : action.type === "select" ? control.selectedValues.length === new Set(action.values).size && action.values.every(value => control.selectedValues.includes(value))
      : !control.valueTruncated && control.value === (element.tagName === "TEXTAREA" ? action.text.replace(/\r\n?/g, "\n") : action.text);
    matchingSince = matches ? matchingSince ?? performance.now() : null;
    if (matchingSince !== null && performance.now() - matchingSince >= 150) {
      // The agent's own verified entry is what it now knows; later actions in a batch bind to it.
      registry.snapshots.set(element, JSON.stringify(control));
      return { verified: true, control: registry.describe(element) };
    }
    await new Promise(resolve => setTimeout(resolve, 50));
  } while (performance.now() < deadline);
  // A rejected or transformed entry can restore a value filled by the page or
  // person. Only the exact requested value remains eligible for readback.
  if (!element.isConnected) throw new Error("stale_element");
  return { verified: false, control: registry.describe(element) };
}
async function captureObservation(webContents, viewport, hostCapture = undefined) {
  if (typeof webContents.captureObservation === "function") return webContents.captureObservation(viewport);
  const captured = await hostCapture?.(viewport);
  if (captured) return captured;
  const capture = await webContents.capturePage();
  return capture.resize({ width: viewport.width, height: viewport.height }).toPNG({ scaleFactor: 1 });
}
function imageDigest(bytes) { return createHash("sha256").update(bytes).digest("hex"); }
async function isolated(webContents, fn, ...args) {
  // Electron strips exceptions crossing an isolated world to a generic error.
  // Carry our validation result as data so a refused control keeps its reason.
  const result = await webContents.executeJavaScriptInIsolatedWorld(WORLD, [{ code: `(async () => {
    ${FRAME_HELPERS}
    try { return { ok: true, value: await (${fn.toString()})(...${JSON.stringify(args)}) }; }
    catch (error) { return { ok: false, message: typeof error?.message === "string" ? error.message : "Browser page operation failed",
      ...(typeof error?.code === "string" ? { code: error.code } : {}) }; }
  })()` }]);
  if (!result.ok) {
    throw Object.assign(new Error(result.message), result.code ? { code: result.code } : {});
  }
  return result.value;
}

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const STOP_WORDS = new Set("a an and are as at be by can did do does for from has have how i in is it its me my of on or should that the their there this to was what when where which who why will with you your".split(" "));
// Word forms such as block, blocker and blocking: a shared stem of five
// letters, or four when one word is the other's prefix.
const related = (a, b) => {
  let shared = 0;
  while (shared < a.length && a[shared] === b[shared]) shared++;
  return shared >= 5 || shared >= 4 && (a.length === shared || b.length === shared);
};
const terms = (value) => (value.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).filter((term) => (term.length > 1 || /\d/.test(term)) && !STOP_WORDS.has(term));
/**
 * Lines of page text that best match the question, in page order, within a
 * character budget. A label line ("Total:") brings the line that follows (its value).
 * @param {string} text @param {string} question @param {number} maxChars
 */
function relevantPassages(text, question, maxChars) {
  const lines = text.split(/\n+/).map((line) => line.replace(/\s+/g, " ").trim()).filter(Boolean);
  const wanted = [...new Set(terms(question))];
  if (!wanted.length || !lines.length) return [];
  const lineTerms = lines.map((line) => new Set(terms(line)));
  const weight = new Map(wanted.map((term) => [term, Math.log(1 + lines.length / (1 + lineTerms.filter((set) => set.has(term)).length))]));
  const scored = lines.map((_, index) => {
    let score = 0;
    for (const term of wanted) {
      if (lineTerms[index].has(term)) score += weight.get(term) ?? 0;
      else if (term.length >= 4 && [...lineTerms[index]].some((word) => related(term, word))) score += (weight.get(term) ?? 0) / 2;
    }
    return { index, score };
  }).filter((line) => line.score > 0).sort((a, b) => b.score - a.score || a.index - b.index);
  const chosen = new Set();
  let used = 0;
  for (const { index } of scored) {
    if (used >= maxChars) break;
    const label = /:$/.test(lines[index]) || lines[index].length <= 25;
    for (const at of label && index + 1 < lines.length ? [index, index + 1] : [index]) {
      if (chosen.has(at)) continue;
      chosen.add(at); used += Math.min(lines[at].length, 600) + 1;
    }
  }
  const passages = [];
  let previous = -2;
  for (const index of [...chosen].sort((a, b) => a - b)) {
    const line = lines[index].length > 600 ? `${lines[index].slice(0, 600)}…` : lines[index];
    if (index === previous + 1 && passages.length) passages[passages.length - 1] += `\n${line}`;
    else passages.push(line);
    previous = index;
  }
  let total = 0;
  return passages.filter((passage) => (total += passage.length) <= maxChars || total === passage.length);
}

/**
 * `prepare` runs before each operation on a tab and may settle its viewport.
 * A host that draws the page scaled reports that scale in `inputScale`, since
 * CDP input is in view pixels, and may `capture` the page at full resolution.
 */
/**
 * Clicks an upload control with the page's file chooser intercepted, then gives
 * the input that asked these files. The system file picker never opens.
 * @returns {Promise<"attached" | "no_file_chooser" | "single_file" | "files_permission_changed">}
 */
async function attachFiles(contents, point, files, signal, waitMs, beforeShare = null) {
  const cdp = contents.debugger;
  const attached = !cdp.isAttached();
  if (attached) cdp.attach("1.3");
  let listener = null;
  let receivingFrame = null;
  let receiverChanged = false;
  try {
    const opened = new Promise((resolve) => {
      listener = (_event, method, params) => {
        if (method === "Page.fileChooserOpened") { receivingFrame = params.frameId ?? null; resolve(params); }
        // history.pushState/replaceState keeps the input's backend node alive.
        // Reject even same-document changes while policy/files are checked.
        if (receivingFrame && ((method === "Page.navigatedWithinDocument" && params.frameId === receivingFrame)
          || (method === "Page.frameNavigated" && params.frame?.id === receivingFrame)
          || (method === "Page.frameDetached" && params.frameId === receivingFrame))) receiverChanged = true;
      };
      cdp.on("message", listener);
      setTimeout(() => resolve(null), waitMs).unref?.();
    });
    await cdp.sendCommand("Page.enable");
    await cdp.sendCommand("Page.setInterceptFileChooserDialog", { enabled: true });
    signal.throwIfAborted();
    await cdp.sendCommand("Input.dispatchMouseEvent", { type: "mousePressed", x: point.x, y: point.y, button: "left", clickCount: 1 });
    await cdp.sendCommand("Input.dispatchMouseEvent", { type: "mouseReleased", x: point.x, y: point.y, button: "left", clickCount: 1 });
    const chooser = await opened;
    signal.throwIfAborted();
    if (!chooser || !Number.isInteger(chooser.backendNodeId)) return "no_file_chooser";
    if (chooser.mode === "selectSingle" && files.length > 1) return "single_file";
    // A chooser can belong to a cross-origin frame, or opening it can navigate.
    // A managed/remembered grant is only for the exact top-level origin shown.
    if (beforeShare) {
      const tree = await cdp.sendCommand("Page.getFrameTree");
      const findFrame = (node) => node?.frame?.id === chooser.frameId ? node.frame
        : (node?.childFrames ?? []).map(findFrame).find(Boolean);
      const frame = typeof chooser.frameId === "string" ? findFrame(tree?.frameTree) : null;
      if (!frame || receiverChanged || !await beforeShare(frame.url) || receiverChanged) return "files_permission_changed";
      // Re-read after asynchronous authorization, not just before it. The
      // listener remains active through DOM.setFileInputFiles.
      const finalTree = await cdp.sendCommand("Page.getFrameTree");
      const finalFrame = findFrame(finalTree?.frameTree);
      if (!finalFrame || receiverChanged || finalFrame.url !== frame.url) return "files_permission_changed";
    }
    signal.throwIfAborted();
    await cdp.sendCommand("DOM.setFileInputFiles", { files, backendNodeId: chooser.backendNodeId });
    return "attached";
  } finally {
    if (listener) cdp.removeListener("message", listener);
    if (cdp.isAttached()) await cdp.sendCommand("Page.setInterceptFileChooserDialog", { enabled: false }).catch(() => {});
    if (attached && cdp.isAttached()) cdp.detach();
  }
}

export function createBrowserTaskHost({ getTab, tabsFor, ownerOf, activeFor, isVisible, openTab, navigate,
  allowed, enabled, changed, siteTools, runSiteTool, beforeInput = async (_tab) => {}, inFlight = (_tab, _since) => 0,
  prepare = async (_tab) => {}, inputScale = (_tab) => 1, capture = (_tab, _viewport) => null,
  // Once the agent drives a tab the person opened, that tab's downloads belong
  // to the agent too: the host stops showing the native save dialog for it.
  adoptTab = /** @type {(tabId: string) => void} */ ((_tabId) => {}),
  // A download the page started is already captured in app staging; saving it
  // is a host responsibility because only the host knows the authorized roots.
  saveDownload = /** @type {(tabId: string, destinationPath: string, options: { signal: AbortSignal, timeoutMs: number, workspaceRoot?: string }) => Promise<{ path: string, bytes: number, name?: string, mime?: string }>} */ (async () => fail("download_unavailable", "Saving browser downloads is unavailable in this host.")),
  downloadCount = /** @type {(tabId: string) => number} */ (() => 0),
  // Protected-navigation counter: a click can make a subframe try a blocked
  // navigation; the host reports that attempt instead of letting it land.
  blockedNavigationCount = /** @type {(tabId: string) => number} */ (() => 0),
  openedTabs = /** @type {(tabId: string) => string[]} */ (() => []),
  lastBlockedNavigation = /** @type {(tabId: string) => { code?: string, action?: string, message?: string, url?: string } | null} */ (() => null),
  // Per-domain rules from browser-guards.json (built-in SEI profile by default).
  guards = createBrowserGuards(),
  // A page receives files only after the person approves exactly these, in the chat.
  checkFiles = /** @type {(paths: string[]) => Promise<void>} */ (async () => { throw new Error("files_unavailable"); }),
  approveFiles = /** @type {(sessionId: string, request: { app: string, url: string, files: string[] }, signal: AbortSignal) => Promise<boolean | { allowed: boolean, code?: string, error?: string, revalidate?: (frameUrl?: string) => Promise<boolean> }>} */ (async (_sessionId, _request, _signal) => false),
  // A password or code is typed only on a site (exact origin) the person confirmed. Without
  // this, as on hosts that cannot ask, sign-in fields stay with the person.
  approveCredential = /** @type {((sessionId: string, request: { site: string }, signal: AbortSignal) => Promise<boolean>) | undefined} */ (undefined),
  fileChooserMs = 5000,
  // After a takeover or cancellation stops the agent's navigation, page navigation stays guarded this long
  // (and while any agent operation is still unwinding), so a late task redirect cannot land; then the tab is the person's.
  navigationReleaseMs = 1000,
  // With a budget, open and navigate wait up to this long for the page to load and stop changing, and an observation
  // or extract that a still-loading page invalidated is retried once. 0 keeps the original behavior.
  loadSettleMs = 0,
  // Unexpected (uncoded) failures, for the host's own log: operation, code, whether input was sent, and the error.
  onFailure = /** @type {(failure: { operation?: string, code: string, dispatched: boolean, detail: string }) => void} */ ((_failure) => {}) }) {
  const states = new Map();
  // request_id -> first receipt, per conversation: a retried act never replays input.
  const receipts = new Map();
  const controls = new Map();
  const pausedSessions = new Set();
  const opening = new Map();
  const navigations = new Map();
  function controlFor(sessionId) {
    if (!controls.has(sessionId)) controls.set(sessionId, { controller: new AbortController() });
    return controls.get(sessionId);
  }
  function stopControl(sessionId, control = controls.get(sessionId), reason = new BrowserTaskError("canceled", "Browser control stopped. Retry the browser operation.")) {
    if (!control || controls.get(sessionId) !== control) return;
    controls.delete(sessionId);
    control.controller.abort(reason);
    for (const tab of tabsFor(sessionId)) forget(states.get(tab.tabId));
  }
  function checkControl(sessionId, control) {
    control.controller.signal.throwIfAborted();
    if (controls.get(sessionId) !== control) fail("canceled", "Browser control stopped. Retry the browser operation.");
  }
  function trackNavigation(sessionId, tab, signal = undefined) {
    const previous = navigations.get(tab.tabId);
    const control = controlFor(sessionId);
    const sameTab = previous?.tab === tab && previous.sessionId === sessionId && previous.control === control;
    // Popup lifetimes follow deliberate cancellation/closure, not the routine
    // replacement of an operation scope when its parent is observed again.
    const lifetime = sameTab && !previous.lifetime.signal.aborted ? previous.lifetime : new AbortController();
    if (signal?.aborted) lifetime.abort(signal.reason);
    else signal?.addEventListener("abort", () => lifetime.abort(signal.reason), { once: true, signal: lifetime.signal });
    const controller = new AbortController();
    const scope = { tab, sessionId, controller, lifetime, control, manual: false, abortedAt: 0,
      signal: AbortSignal.any([lifetime.signal, controller.signal, control.controller.signal]) };
    if (scope.signal.aborted) scope.abortedAt = Date.now();
    else scope.signal.addEventListener("abort", () => { scope.abortedAt = Date.now(); }, { once: true });
    previous?.controller.abort();
    navigations.set(tab.tabId, scope);
    return scope;
  }
  function checkNavigation(scope) {
    scope.signal.throwIfAborted();
    const { tab, sessionId } = scope;
    checkControl(sessionId, scope.control);
    if (getTab(tab.tabId) !== tab || tab.view.webContents.isDestroyed()) fail("tab_closed", "The browser tab closed while navigation was pending.");
    if (ownerOf(tab.tabId) !== sessionId || navigations.get(tab.tabId) !== scope) fail("wrong_conversation", "The browser navigation owner changed.");
    if (pausedSessions.has(sessionId)) fail("paused", "The user has browser control until they resume it or send their next message.");
    if (!enabled()) fail("browser_disabled", "Browser control was disabled while navigation was pending.");
  }
  async function authorizeNavigation(scope, value) {
    const url = browserTaskUrl(value);
    checkNavigation(scope);
    if (!await allowed(url.href)) fail("website_blocked", "Your organization does not allow this website.");
    checkNavigation(scope);
    // The request hook rechecks the full managed policy (including uploads).
    // Give it a synchronous final ownership/cancellation check.
    return () => checkNavigation(scope);
  }
  /**
   * Whether a stopped scope no longer guards its tab. A takeover or cancellation
   * aborts the scope; once every agent operation in that conversation has
   * unwound and the release delay has passed, nothing queued by the agent can
   * still navigate, so links, sign-in forms and their redirects belong to the
   * person. A new agent operation tracks a fresh scope and is guarded again.
   */
  function released(scope) {
    if (!scope.abortedAt || Date.now() - scope.abortedAt < navigationReleaseMs) return false;
    return !tabsFor(scope.sessionId).some((item) => states.get(item.tabId)?.controller);
  }
  function navigationGuard(tabId) {
    const scope = navigations.get(tabId);
    // Pausing alone must not turn a late task redirect into manual browsing:
    // right after a takeover, page input can still come from queued automation.
    // Explicit app-toolbar navigation enables manual mode at once; otherwise
    // the tab is released to the person after the stopped task settles.
    if (!scope || (scope.manual && pausedSessions.has(scope.sessionId) && ownerOf(tabId) === scope.sessionId)) return null;
    if (released(scope)) return null;
    return (url) => authorizeNavigation(scope, url);
  }
  function manualNavigation(tabId) {
    const scope = navigations.get(tabId);
    if (scope && pausedSessions.has(scope.sessionId) && ownerOf(tabId) === scope.sessionId) scope.manual = true;
  }
  function inheritNavigation(parentId, tab) {
    const scope = navigations.get(parentId);
    if (scope && navigationGuard(parentId)) trackNavigation(scope.sessionId, tab, scope.lifetime.signal);
  }
  function stateFor(tabId) {
    if (!states.has(tabId)) states.set(tabId, { status: "idle", operation: null, observations: new Map(), latest: null, controller: null });
    return states.get(tabId);
  }
  // Observations last for one document; navigation and takeover end them.
  function forget(state) {
    if (!state) return;
    state.observations.clear();
    state.latest = null;
  }
  function publish(tabId, status, operation = null) {
    const state = stateFor(tabId); state.status = status; state.operation = operation;
    changed(tabId, { status, operation });
  }
  async function resolve(sessionId, tabId, allowBlocked = false) {
    if (typeof sessionId !== "string" || !sessionId.trim()) fail("missing_session", "Browser control requires a requesting conversation.");
    const id = tabId || activeFor(sessionId);
    const tab = id && getTab(id);
    if (!tab || tab.view.webContents.isDestroyed()) fail("tab_closed", "This conversation has no live browser tab. List tabs or open a website.");
    if (ownerOf(id) !== sessionId) fail("wrong_conversation", "That tab belongs to another conversation. Select one of this conversation's tabs.");
    const url = tab.view.webContents.getURL();
    if (!allowBlocked && !await allowed(url)) fail("website_blocked", "Your organization does not allow this website.");
    if (tab.view.webContents.isDestroyed() || url !== tab.view.webContents.getURL()) fail("page_changed", "The page changed while checking policy. Observe again.");
    return tab;
  }
  function pause(tabId, reason = "Paused by you") {
    const owner = ownerOf(tabId);
    if (owner) {
      pausedSessions.add(owner);
      const reason = new BrowserTaskError("paused", "The user has taken over this browser conversation.");
      stopControl(owner, controls.get(owner), reason);
      opening.get(owner)?.abort(reason);
    }
    for (const item of tabsFor(owner)) {
      const navigation = navigations.get(item.tabId);
      if (navigation) { navigation.manual = false; navigation.lifetime.abort(); }
      const revision = item.webMcpRevision;
      deferBrowserStop(item.view.webContents, () => pausedSessions.has(owner)
        && getTab(item.tabId) === item && item.webMcpRevision === revision);
      const sibling = states.get(item.tabId); sibling?.controller?.abort(); forget(sibling); publish(item.tabId, "paused", reason);
    }
    const state = stateFor(tabId); forget(state);
    state.controller?.abort(new BrowserTaskError("paused", "Browser control paused. It comes back when the user resumes it or sends their next message."));
    publish(tabId, "paused", reason);
  }
  function resume(tabId) {
    const owner = ownerOf(tabId);
    if (tabsFor(owner).some((item) => stateFor(item.tabId).controller)) return;
    pausedSessions.delete(owner);
    for (const item of tabsFor(owner)) {
      if (navigations.has(item.tabId)) trackNavigation(owner, item);
      forget(stateFor(item.tabId)); publish(item.tabId, "idle");
    }
  }
  function invalidate(tabId, { closed = false, reason = undefined } = {}) {
    if (closed) {
      const owner = ownerOf(tabId);
      if (owner && !tabsFor(owner).some((tab) => tab.tabId !== tabId && !tab.view.webContents.isDestroyed())) {
        stopControl(owner, controls.get(owner), reason);
        pausedSessions.delete(owner);
      }
      navigations.get(tabId)?.lifetime.abort(); navigations.delete(tabId);
    }
    const state = states.get(tabId); if (!state) return;
    forget(state);
    if (closed) { state.controller?.abort(); states.delete(tabId); }
  }
  /**
   * @param {{ mode?: string, limit?: number, includeText?: boolean }} [options]
   */
  async function observe(tab, includeImage, signal, query = null, options = {}) {
    const state = stateFor(tab.tabId);
    const revision = tab.webMcpRevision;
    const url = tab.view.webContents.getURL();
    const id = randomUUID();
    const mode = options.mode === "interactive" ? "interactive" : "full";
    const limit = Number.isInteger(options.limit) && options.limit >= 1 && options.limit <= 500 ? options.limit : undefined;
    const pageHints = typeof guards.hintsFor === "function" ? guards.hintsFor(url) : [];
    const page = await isolated(tab.view.webContents, observePage, id, { mode, query: query ?? null, ...(limit ? { limit } : {}),
      ...(typeof options.includeText === "boolean" ? { includeText: options.includeText } : {}),
      ...(pageHints.length ? { hints: pageHints } : {}) });
    let image, digest;
    if (includeImage) {
      if (page.hasPaymentField) fail("payment_required", "This page shows payment card fields. Take over and complete them directly in the browser, then resume.");
      if (page.hasCredentialField) fail("credential_on_screen", "This page has a password or code field, or one was filled on it, so no image was taken. Work from its controls without an image.");
      const png = await captureObservation(tab.view.webContents, page.viewport, (viewport) => capture(tab, viewport));
      digest = imageDigest(png);
      image = { mimeType: "image/png", data: png.toString("base64"), width: page.viewport.width, height: page.viewport.height };
    }
    if (!await allowed(url)) fail("website_blocked", "Your organization does not allow this website.");
    if (revision !== tab.webMcpRevision || url !== tab.view.webContents.getURL()) fail("page_changed", "The page changed during observation. Observe again.");
    signal.throwIfAborted();
    // Every observation of this document stays usable while its refs resolve.
    const record = { id, revision, url, viewport: page.viewport, digest, sent: new Set() };
    if (state.latest && (state.latest.revision !== revision || state.latest.url !== url)) state.observations.clear();
    state.observations.set(id, record); state.latest = record;
    for (const old of state.observations.keys()) { if (state.observations.size <= 20) break; state.observations.delete(old); }
    // This page script is isolated from the site's own tools, so the host's count says whether to look for them.
    const siteTools = tab.webMcpToolCount > 0 ? { siteTools: tab.webMcpToolCount } : {};
    if (mode === "interactive") {
      const { hasPaymentField, hasCredentialField: _credential, viewport: _viewport, scroll: _scroll, ...compact } = page;
      return { ok: true, tabId: tab.tabId, observationId: id, url: safeUrl(url), trust: TRUST, ...compact, ...siteTools, ...(hasPaymentField ? { payment: "take_over" } : {}), ...(image ? { image } : {}) };
    }
    const { hasCredentialField: _credential, ...full } = page;
    return { ok: true, tabId: tab.tabId, observationId: id, url: safeUrl(url), trust: TRUST, ...full, ...siteTools, ...(image ? { image } : {}) };
  }
  /** Bounded wait after input: navigation, in-flight requests and DOM structure. */
  async function settle(tab, observed, since, signal) {
    const contents = tab.view.webContents;
    const deadline = Date.now() + SETTLE_MS;
    let navigated = false;
    for (;;) {
      signal.throwIfAborted();
      if (contents.isDestroyed()) fail("tab_closed", "The browser tab closed after the action.");
      navigated ||= tab.webMcpRevision !== observed.revision || contents.getURL() !== observed.url;
      const loading = typeof contents.isLoading === "function" && contents.isLoading();
      const requests = inFlight(tab, since);
      // A document between navigations may not answer; treat that as loading.
      const page = loading ? null : await Promise.race([isolated(contents, readSettle, false).catch(() => null), delay(500).then(() => null)]);
      if (page && requests === 0 && page.readyState !== "loading" && !page.busy && page.quietMs >= QUIET_MS) return { outcome: navigated ? "navigated" : "settled", navigated };
      if (Date.now() >= deadline) return { outcome: "still_loading", navigated };
      await delay(50);
    }
  }
  /**
   * Bounded wait for a page that just loaded: its document readable and complete (or interactive and quiet), its
   * structure unchanged for a moment, and no request it started in the last moment still running. Long polls and
   * streams that started earlier don't hold it up. Reports what stands in the way of reading it, if anything.
   */
  async function settleLoad(tab, signal, budgetMs, recovery = false, requireText = false) {
    const contents = tab.view.webContents;
    const deadline = Date.now() + budgetMs;
    for (;;) {
      signal.throwIfAborted();
      if (contents.isDestroyed()) fail("tab_closed", "The browser tab closed while it loaded.");
      const loading = typeof contents.isLoading === "function" && contents.isLoading();
      // Between two documents the page may not answer; that is still loading.
      const page = loading ? null : await Promise.race([isolated(contents, readSettle, false).catch(() => null), delay(1000).then(() => null)]);
      const recent = inFlight(tab, Date.now() - 1500);
      const ready = page && (!requireText || page.textChars > 0) && !page.busy && recent === 0 && (page.readyState === "complete" ? page.quietMs >= 400 : page.readyState === "interactive" && page.quietMs >= 1000);
      if (ready || Date.now() >= deadline) {
        const found = recovery ? await Promise.race([isolated(contents, readBlockers).catch(() => null), delay(1000).then(() => null)]) : null;
        return { outcome: ready ? "settled" : "still_loading", ...(found?.blocker ? { blocker: found.blocker } : {}), textChars: found?.textChars ?? null };
      }
      await delay(100);
    }
  }
  /** What a load receipt adds: whether the page settled and what to do about anything in the way. */
  function loaded(page) {
    const next = page.blocker ? BLOCKER_NEXT[page.blocker]
      : page.outcome === "still_loading" ? "The page is still loading. Observe it; if it is not ready, observe again in a moment. Do not open it again."
      : page.textChars === 0 ? "The page shows no text (it may draw into a canvas or frames). Observe with includeImage to see it." : "observe";
    return { page: page.outcome, ...(page.blocker ? { blocker: page.blocker } : {}), next };
  }
  /** A read-only operation a still-loading page changed under: wait for it to settle, then read once more. */
  async function readAgain(tab, signal, recovery, read) {
    try { return await read(); }
    catch (error) {
      if (!recovery || !loadSettleMs || !(error instanceof BrowserTaskError) || error.code !== "page_changed") throw error;
      await settleLoad(tab, signal, Math.min(loadSettleMs, 4000));
      return read();
    }
  }
  async function extract(tab, args, signal, recovery) {
    const question = typeof args.question === "string" ? args.question.trim() : "";
    if (!question || question.length > 1000) fail("invalid_question", "Ask one question of at most 1000 characters.");
    const maxChars = Number.isInteger(args.maxChars) ? Math.min(8000, Math.max(200, args.maxChars)) : 2000;
    const revision = tab.webMcpRevision;
    const url = tab.view.webContents.getURL();
    // Withheld field values are redacted exactly as observations redact them.
    const pageHints = typeof guards.hintsFor === "function" ? guards.hintsFor(url) : [];
    const extractOptions = { mode: "extract", ...(pageHints.length ? { hints: pageHints } : {}) };
    let page = await isolated(tab.view.webContents, observePage, null, extractOptions);
    // A page that has not drawn its text yet (an app still starting) gets one bounded wait before it is read again.
    let found = null;
    if (loadSettleMs && !page.text.trim()) {
      found = await settleLoad(tab, signal, Math.min(loadSettleMs, 4000), recovery, true);
      page = await isolated(tab.view.webContents, observePage, null, extractOptions);
    }
    if (!await allowed(url)) fail("website_blocked", "Your organization does not allow this website.");
    if (revision !== tab.webMcpRevision || url !== tab.view.webContents.getURL()) fail("page_changed", "The page changed while reading it. Try again.");
    signal.throwIfAborted();
    const passages = relevantPassages(page.text, question, maxChars);
    if (recovery && !passages.length && !found) found = await Promise.race([isolated(tab.view.webContents, readBlockers).catch(() => null), delay(1000).then(() => null)]);
    if (revision !== tab.webMcpRevision || url !== tab.view.webContents.getURL()) fail("page_changed", "The page changed while reading it. Try again.");
    signal.throwIfAborted();
    const next = found?.blocker ? BLOCKER_NEXT[found.blocker]
      : !page.text.trim() ? "The page has no readable text yet. Observe with includeImage to see what it shows, or observe again in a moment if it is still loading."
      : "No passage matched. Try other words, or browser_observe with includeText.";
    return { ok: true, tabId: tab.tabId, url: safeUrl(url), title: page.title, trust: TRUST, question, passages, pageChars: page.text.length,
      ...(page.hints ? { hints: page.hints, notice: page.notice } : {}), ...(found?.blocker ? { blocker: found.blocker } : {}), ...(passages.length ? {} : { next }) };
  }
  /**
   * @typedef {{ type?: string, ref?: string, text?: string, checked?: boolean, values?: string[], key?: string, modifiers?: string[], x?: number, y?: number, deltaY?: number, files?: string[] }} BrowserAction
   * @param {{ sessionId?: string, operation?: string, workspaceRoot?: string, args?: { tabId?: string, url?: string, newTab?: boolean, provider?: string, includeImage?: boolean, mode?: string, limit?: number, includeText?: boolean,
   *   query?: {role?: string, name?: string, text?: string, exact?: boolean}, observationId?: string, toolId?: string, input?: unknown, question?: string, maxChars?: number,
   *   destinationPath?: string, timeoutMs?: number, action?: BrowserAction, actions?: BrowserAction[], request_id?: string } }} request
   * @param {{ signal?: AbortSignal, recovery?: boolean }} options
   */
  async function request({ sessionId, operation, args = {}, workspaceRoot } = {}, { signal, recovery = false } = {}) {
    let tab, state, dispatched = false, abort, controller, openingController, openedDownloadsBefore = 0;
    /** @type {{ id: string, input: string, receipt: Record<string, unknown> } | null} */
    let entry = null;
    try {
      if (typeof sessionId !== "string" || !sessionId.trim()) fail("missing_session", "Browser control requires a requesting conversation.");
      if (!enabled()) fail("browser_disabled", "Enable Rocket Browser in Library, or ask your organization to allow browser control.");
      if (operation === "tabs") return { ok: true, provider: "builtin", externalBrowsers: "unsupported", tabs: tabsFor(sessionId).map((item) => ({ tabId: item.tabId, url: safeUrl(item.view.webContents.getURL()), title: item.view.webContents.getTitle().slice(0, 300), visible: isVisible(item.tabId), status: stateFor(item.tabId).status, operation: stateFor(item.tabId).operation })) };
      if (pausedSessions.has(sessionId)) fail("paused", "The user has browser control until they resume it or send their next message. End your turn and wait.");
      const control = controlFor(sessionId);
      controller = new AbortController();
      const requestSignal = AbortSignal.any([controller.signal, control.controller.signal]);
      abort = () => controller.abort(signal?.reason);
      signal?.addEventListener("abort", abort, { once: true });
      if (signal?.aborted) abort();
      requestSignal.throwIfAborted();
      const canceled = new Promise((_, reject) => requestSignal.addEventListener("abort", () => reject(requestSignal.reason), { once: true }));
      void canceled.catch(() => {});
      for (const item of tabsFor(sessionId)) {
        if (!navigations.has(item.tabId)) trackNavigation(sessionId, item);
      }
      if (operation === "open") {
        if (args.provider && !["builtin", "auto"].includes(args.provider)) fail("unsupported_browser", "External browser control is not connected. Use the built-in browser or open the requested external browser yourself.");
        const url = browserTaskUrl(args.url);
        const protectedOpen = guards.blockedNavigation(url.href);
        if (protectedOpen) fail(protectedOpen.code, protectedOpen.message);
        if (opening.has(sessionId)) fail("busy", "A tab is already opening for this conversation. List tabs after it finishes.");
        openingController = controller;
        opening.set(sessionId, openingController);
        if (!await Promise.race([allowed(url.href), canceled])) fail("website_blocked", "Your organization does not allow this website.");
        if (!enabled()) fail("browser_disabled", "Browser control was disabled while opening the page.");
        requestSignal.throwIfAborted();
        checkControl(sessionId, control);
        const ownTabs = tabsFor(sessionId);
        const matches = ownTabs.filter((item) => item.view.webContents.getURL() === url.href);
        const wantedOrigin = originOf(url.href);
        const sameSite = (item) => originOf(item.view.webContents.getURL()) === wantedOrigin;
        const activeTab = ownTabs.find((item) => item.tabId === activeFor(sessionId)) ?? null;
        // Systems like SEI reject a second tab on the same session and can
        // invalidate CSRF tokens already held by the signed-in tab. Reuse this
        // conversation's tab on the site and navigate it instead.
        const reusable = args.newTab
          ? null
          : (activeTab && sameSite(activeTab) ? activeTab : ownTabs.find(sameSite));
        tab = args.tabId
          ? await Promise.race([resolve(sessionId, args.tabId), canceled])
          : (args.newTab ? null : (matches[0] ?? reusable));
        requestSignal.throwIfAborted();
        checkControl(sessionId, control);
        if (pausedSessions.has(sessionId)) fail("paused", "The user has browser control until they resume it or send their next message. End your turn and wait.");
        const opened = !tab;
        if (!tab) {
          try {
            tab = await Promise.race([
              openTab(url.href, sessionId, requestSignal, async (created) => {
                // Keep the tab's identity even if loading fails: the agent can inspect it, not open another blindly.
                tab = created;
                state = stateFor(created.tabId);
                state.controller = controller;
                openedDownloadsBefore = downloadCount(created.tabId);
                publish(created.tabId, "running", "open");
                const validate = await authorizeNavigation(trackNavigation(sessionId, created, requestSignal), url.href);
                validate();
                dispatched = true;
              }),
              canceled,
            ]);
            requestSignal.throwIfAborted();
          } catch (error) {
            // The address was a file: Chromium aborted the load after capturing
            // the download. Keep the tab and hand the file to the agent.
            if (!tab || downloadCount(tab.tabId) <= openedDownloadsBefore) throw error;
            requestSignal.throwIfAborted();
            publish(tab.tabId, "idle");
            return { ok: true, provider: "builtin", tabId: tab.tabId, url: safeUrl(tab.view.webContents.getURL()),
              visible: isVisible(tab.tabId), dispatched: true, outcome: "download_started", download: "captured",
              next: "Call browser_download with an absolute workspace destinationPath to save the file." };
          }
        }
        else if (tab.view.webContents.getURL() !== url.href) {
          // The address differs from the reused tab: follow the navigate path
          // for that tab, with the same authorization, adoption and download
          // detection as browser_navigate instead of creating another tab.
          operation = "navigate";
          args = { ...args, tabId: tab.tabId, url: url.href };
        }
        else {
          if (stateFor(tab.tabId).controller) fail("busy", "A browser operation is already running in this tab.");
          const validate = await Promise.race([authorizeNavigation(trackNavigation(sessionId, tab, requestSignal), url.href), canceled]);
          validate();
          adoptTab(tab.tabId);
        }
        if (operation === "open") {
          const page = opened && loadSettleMs ? await Promise.race([settleLoad(tab, requestSignal, loadSettleMs, recovery), canceled]) : null;
          publish(tab.tabId, "idle");
          return { ok: true, provider: "builtin", tabId: tab.tabId, url: safeUrl(tab.view.webContents.getURL()), visible: isVisible(tab.tabId), next: "observe", ...(page ? loaded(page) : {}) };
        }
      }
      tab = await Promise.race([resolve(sessionId, args.tabId, ["navigate", "pause", "handoff"].includes(operation)), canceled]);
      requestSignal.throwIfAborted();
      checkControl(sessionId, control);
      state = stateFor(tab.tabId);
      if (operation === "pause" || operation === "handoff") { pause(tab.tabId, operation === "handoff" ? "Sign in or continue in the browser, then resume" : "Paused"); return { ok: true, status: "paused", tabId: tab.tabId, next: "user_resume" }; }
      if (pausedSessions.has(sessionId) || state.status === "paused") fail("paused", "The user has browser control until they resume it or send their next message. End your turn and wait.");
      if (state.controller) fail("busy", "A browser operation is already running in this tab. Wait for its result; do not queue another action.");
      state.controller = controller;
      const navigationScope = trackNavigation(sessionId, tab, requestSignal);
      const run = async () => {
        requestSignal.throwIfAborted();
        if (operation !== "navigate") {
          const url = tab.view.webContents.getURL();
          const validate = await authorizeNavigation(navigationScope, url);
          validate();
          if (url !== tab.view.webContents.getURL()) fail("page_changed", "The page changed while checking access. Observe again.");
        }
        requestSignal.throwIfAborted();
        await prepare(tab);
        requestSignal.throwIfAborted();
        publish(tab.tabId, "running", operation);
        if (operation === "observe") return readAgain(tab, requestSignal, recovery, () => observe(tab, args.includeImage === true, requestSignal, args.query, { mode: args.mode, limit: args.limit, includeText: args.includeText }));
        if (operation === "site_tools") return siteTools({ tabId: tab.tabId, sessionId });
        if (operation === "site_tool") {
          forget(state);
          dispatched = true;
          const result = await runSiteTool({ ...args, tabId: tab.tabId, sessionId }, { signal: requestSignal });
          dispatched = result.dispatched === true || result.mayHaveChangedState === true;
          return result;
        }
        if (operation === "navigate") {
          const url = browserTaskUrl(args.url);
          const protectedNavigate = guards.blockedNavigation(url.href);
          if (protectedNavigate) fail(protectedNavigate.code, protectedNavigate.message);
          const validate = await authorizeNavigation(navigationScope, url.href);
          validate();
          adoptTab(tab.tabId);
          forget(state); dispatched = true;
          const stop = () => {
            const revision = tab.webMcpRevision;
            deferBrowserStop(tab.view.webContents, () => getTab(tab.tabId) === tab
              && tab.webMcpRevision === revision && navigations.get(tab.tabId) === navigationScope);
          };
          requestSignal.addEventListener("abort", stop, { once: true });
          const downloadsBefore = downloadCount(tab.tabId);
          try {
            try { await navigate(tab, url.href); }
            catch (error) {
              // Chromium aborts a navigation that became a download. The file is
              // already captured, so the address is not a failure: tell the
              // model to save it instead of navigating again.
              if (downloadCount(tab.tabId) > downloadsBefore) {
                requestSignal.throwIfAborted();
                return { ok: true, tabId: tab.tabId, dispatched: true, outcome: "download_started",
                  url: safeUrl(tab.view.webContents.getURL()), next: "Call browser_download with an absolute workspace destinationPath to save the file." };
              }
              throw error;
            }
            requestSignal.throwIfAborted();
          }
          finally { requestSignal.removeEventListener("abort", stop); }
          const page = loadSettleMs ? await settleLoad(tab, requestSignal, loadSettleMs, recovery) : null;
          return { ok: true, tabId: tab.tabId, dispatched: true, outcome: "navigation_finished", url: safeUrl(tab.view.webContents.getURL()), next: "observe", ...(page ? loaded(page) : {}) };
        }
        if (operation === "download") {
          const destinationPath = typeof args.destinationPath === "string" ? args.destinationPath.trim() : "";
          if (!destinationPath || destinationPath.length > 32_768) {
            fail("invalid_destination", "Pass the absolute file path where the download should be saved, including its name.");
          }
          const timeoutMs = Number.isFinite(args.timeoutMs) ? Math.min(Math.max(Math.trunc(args.timeoutMs), 0), 120_000) : 30_000;
          const saved = await saveDownload(tab.tabId, destinationPath, { signal: requestSignal, timeoutMs, workspaceRoot });
          return { ok: true, tabId: tab.tabId, path: saved.path, bytes: saved.bytes, name: saved.name, mime: saved.mime,
            retrySafe: false, next: "The file is saved at path. Continue the task; do not download it again." };
        }
        if (operation === "extract") return readAgain(tab, requestSignal, recovery, () => extract(tab, args, requestSignal, recovery));
        if (operation !== "act") fail("unknown_operation", "Use a supported browser operation.");
        // One action keeps the original receipt; actions (1-8) run in order
        // against one observation and return one receipt with the new state.
        const batch = args.actions !== undefined;
        if (batch === (args.action !== undefined)) fail("invalid_action", "Provide exactly one of action or actions.");
        const actions = structuredClone(batch ? args.actions : [args.action]);
        if (!Array.isArray(actions) || actions.length < 1 || actions.length > 8) fail("invalid_action", "Provide one to eight actions.");
        // At most once: a repeated request_id returns its first receipt.
        if (args.request_id !== undefined) {
          if (typeof args.request_id !== "string" || !args.request_id || args.request_id.length > 256) fail("invalid_action", "request_id must be a short string.");
          const input = JSON.stringify([tab.tabId, args.observationId, actions]);
          const previous = receipts.get(sessionId)?.get(args.request_id);
          if (previous) {
            if (previous.input !== input) fail("request_conflict", "This request_id already belongs to different input. Nothing was dispatched.");
            return previous.receipt;
          }
          entry = { id: args.request_id, input, receipt: { ok: false, code: "dispatch_uncertain", error: "This request was interrupted after it may have sent input. Observe before continuing; it is never replayed.",
            dispatched: true, mayHaveChangedState: true, retrySafe: false, next: "observe", request_id: args.request_id } };
        }
        const observed = state.observations.get(args.observationId);
        if (!observed || observed.revision !== tab.webMcpRevision || observed.url !== tab.view.webContents.getURL()) fail("stale_observation", "Observe the current page before acting.");
        const keys = new Map();
        for (const [index, action] of actions.entries()) {
          if (!action || typeof action !== "object" || !ACTION_TYPES.includes(action.type)) fail("invalid_action", "Use click, fill, select, set_checked, key, scroll, reveal or attach.");
          if (action.ref !== undefined && (typeof action.ref !== "string" || !action.ref || action.ref.length > 64)) fail("invalid_action", "Use a ref from an observation of this page.");
          if (action.type === "click" && !action.ref) {
            if (index > 0) fail("invalid_action", "An image-coordinate click can only be the first action. Use refs for later steps.");
            if (!observed.digest || state.latest !== observed) fail("image_required", "Observe with includeImage before clicking image coordinates.");
          }
          if (action.type === "fill" && (typeof action.text !== "string" || action.text.length > 8000 || !action.ref)) fail("invalid_action", "Fill needs an observed editable reference and text of at most 8000 characters.");
          if (action.type === "attach" && (!action.ref || !Array.isArray(action.files) || action.files.length < 1 || action.files.length > 10
            || !action.files.every((file) => typeof file === "string" && file.startsWith("/") && file.length <= 4096))) {
            fail("invalid_action", "Attach needs the observed upload control's ref and one to ten absolute file paths.");
          }
          if (action.type === "select" && (!action.ref || !Array.isArray(action.values) || action.values.length > 200 || !action.values.every(value => typeof value === "string" && value.length <= 8000))) fail("invalid_action", "Select needs an observed select reference and an array of option values.");
          if (action.type === "set_checked" && (!action.ref || typeof action.checked !== "boolean")) fail("invalid_action", "Set_checked needs an observed checkbox, radio or switch reference and checked true or false.");
          if (action.type === "reveal" && !action.ref) fail("invalid_action", "Reveal needs an observed reference.");
          if (action.type === "key") keys.set(index, resolveKey(action));
          if (action.type === "scroll" && (!Number.isFinite(action.deltaY) || Math.abs(action.deltaY) > 1200)) fail("invalid_scroll", "Scroll distance must be between -1200 and 1200.");
        }
        // A click or key already sent from this observation is not sent again
        // from it: the page may have acted on the first one.
        const signature = (action, index) => ["click", "key"].includes(action.type)
          ? JSON.stringify([action.type, action.ref ?? null, action.x ?? null, action.y ?? null, keys.get(index)?.chord ?? null]) : null;
        if (actions.some((action, index) => observed.sent.has(signature(action, index)))) {
          fail("repeat_requires_observe", "That click or key was already sent from this observation. Observe to confirm the page before repeating it; nothing was dispatched.");
        }
        // Files leave this computer only with the person's yes to exactly these paths.
        const attaching = actions.filter((action) => action.type === "attach").flatMap((action) => action.files);
        // The person sees every file before any is sent, so a batch never carries more than the card lists.
        if (attaching.length > MAX_FILES) fail("invalid_action", `Attach at most ${MAX_FILES} files in one call. Nothing was dispatched.`);
        let fileAuthorization = null;
        if (attaching.length) {
          let host = "this page";
          try { host = new URL(observed.url).host || host; } catch { /* Keep the generic name. */ }
          // Nothing about the files is read before the person answers, so a page cannot probe
          // paths; afterwards each must be exactly the regular file approved, not a link to another.
          const approval = await approveFiles(sessionId, { app: host, url: observed.url, files: attaching }, requestSignal);
          const decision = typeof approval === "object" && approval ? approval : null;
          if (decision?.allowed === false && decision.code === "organization_policy_denied") fail(decision.code, decision.error);
          if (approval !== true && !(decision?.allowed === true && typeof decision.revalidate === "function")) {
            fail("files_declined", "The person did not approve giving these files to the page. Nothing was dispatched.");
          }
          fileAuthorization = decision;
          requestSignal.throwIfAborted();
          try { await checkFiles(attaching); }
          catch { fail("file_unavailable", "Attach readable regular files by their real absolute paths, not links. Nothing was dispatched."); }
        }
        if (!await allowed(observed.url) || state.observations.get(observed.id) !== observed || observed.revision !== tab.webMcpRevision || observed.url !== tab.view.webContents.getURL()) fail("page_changed", "The page changed or access was blocked while preparing the action. Observe again.");
        requestSignal.throwIfAborted();
        if (actions[0].type === "click" && !actions[0].ref && imageDigest(await captureObservation(tab.view.webContents, observed.viewport, (viewport) => capture(tab, viewport))) !== observed.digest) fail("stale_observation", "The image changed. Observe again before choosing coordinates.");
        if (actions.some((action) => ["fill", "select", "reveal"].includes(action.type))) {
          // DOM-backed form edits must release the same native input lease as
          // keyboard and pointer events on the shared cloud desktop.
          await beforeInput(tab);
          requestSignal.throwIfAborted();
        }
        if (entry) {
          const stored = receipts.get(sessionId) ?? new Map();
          receipts.set(sessionId, stored);
          stored.set(entry.id, entry);
          for (const old of stored.keys()) { if (stored.size <= 64) break; stored.delete(old); }
        }
        adoptTab(tab.tabId);
        const contents = tab.view.webContents;
        const steps = [];
        const downloadsBefore = downloadCount(tab.tabId);
        const tabsBefore = new Set(openedTabs(tab.tabId));
        // Tabs this page opened during these actions, for the receipt.
        const newTabs = () => openedTabs(tab.tabId).filter((id) => !tabsBefore.has(id)).map((id) => ({
          tabId: id, url: safeUrl(getTab(id)?.view.webContents.getURL()), ...(downloadCount(id) > 0 ? { download: "captured" } : {}) }));
        const NEW_TAB_NEXT = "The page opened a new tab in this browser. Observe openedTabs[0].tabId to continue there; the original tab is unchanged. If it says download captured, call browser_download with that tabId.";
        let failure = null, page = null, interrupted = null;
        // A password or code goes only to the exact site the person confirmed, asked at the step
        // that clicks, fills or presses a key in its field: focusing it can autofill a saved
        // password, Enter can submit one, and a click earlier in a batch can focus the field.
        let confirmedSite = null;
        // Taking focus gives a page a moment to leave: nothing goes out unless it is still on that site.
        const leftConfirmedSite = () => confirmedSite !== null && originOf(contents.getURL()) !== confirmedSite;
        const LEFT_SITE = "The page left the site the person confirmed, so nothing was sent to it.";
        for (const [index, action] of actions.entries()) {
          checkNavigation(navigationScope);
          const blockedBefore = blockedNavigationCount(tab.tabId);
          if (!confirmedSite && observed.url === contents.getURL() && ["click", "fill", "key"].includes(action.type)
            && await isolated(contents, credentialTarget, observed.id, action)) {
            const site = new URL(observed.url).origin;
            const refused = !approveCredential ? ["sign_in_required", "Take over and sign in directly in the browser, then resume."]
              : !await approveCredential(sessionId, { site }, requestSignal) ? ["credential_declined", "The person did not confirm entering a password or code on this site."] : null;
            requestSignal.throwIfAborted();
            if (refused) {
              if (!batch) fail(refused[0], refused[1]);
              failure = { index, type: action.type, ...(action.ref ? { ref: action.ref } : {}), code: refused[0], error: refused[1] };
              break;
            }
            confirmedSite = site;
          }
          // Runs after the person's answer too, so a redirect while they decide stops here.
          if (state.observations.get(observed.id) !== observed || observed.revision !== tab.webMcpRevision || observed.url !== contents.getURL()) {
            if (!steps.length) fail("stale_observation", "The page or observation changed while preparing the action. Observe again.");
            interrupted = "page_changed";
            break;
          }
          let point;
          // Attach clicks the observed upload control, which opens the page's file chooser.
          try { point = await isolated(contents, prepareAction, observed.id, action.type === "attach" ? { type: "click", ref: action.ref } : action); }
          catch (error) {
            const code = PREPARE_CODES.find((item) => String(error?.message).includes(item));
            if (!code) throw error;
            const message = code === "unverifiable_focus" ? "Keyboard input requires a directly focused observed page control. Pass the control's ref or click it first."
              : code === "use_attach" ? "Upload controls take files through attach with the control's ref."
              : "The observed control is no longer ready. Observe again before choosing an action.";
            if (!batch) fail(code, message);
            failure = { index, type: action.type, ...(action.ref ? { ref: action.ref } : {}), code, error: message };
            break;
          }
          if ((action.type === "click" || action.type === "attach") && point?.target) {
            const guard = guards.blockedClick(point.target);
            if (guard) {
              if (!batch) fail(guard.code, guard.message);
              failure = { index, type: action.type, ...(action.ref ? { ref: action.ref } : {}), code: guard.code, error: guard.message };
              break;
            }
          }
          checkNavigation(navigationScope);
          requestSignal.throwIfAborted();
          publish(tab.tabId, "running", action.type);
          if (!point.unchanged) dispatched = true;
          const sent = signature(action, index);
          if (sent) observed.sent.add(sent);
          const since = Date.now();
          if (["click", "key", "scroll"].includes(action.type)) await isolated(contents, readSettle, true).catch(() => null);
          if (action.type === "key" && leftConfirmedSite()) {
            if (!steps.length) fail("page_changed", LEFT_SITE);
            interrupted = "page_changed";
            break;
          }
          if (action.type === "fill" || action.type === "select") {
            const prepared = await isolated(contents, applyFormAction, action);
            if (action.type === "fill" && !prepared.inserted) {
              if (leftConfirmedSite()) {
                if (!steps.length) fail("page_changed", LEFT_SITE);
                interrupted = "page_changed";
                break;
              }
              if (action.text) await contents.insertText(action.text);
              else {
                await contents.sendInputEvent({ type: "keyDown", keyCode: "Backspace" });
                requestSignal.throwIfAborted();
                await contents.sendInputEvent({ type: "keyUp", keyCode: "Backspace" });
              }
            }
          }
          if (action.type === "attach") {
            const scale = inputScale(tab);
            const outcome = await attachFiles(contents, { x: point.x * scale, y: point.y * scale }, action.files, requestSignal, fileChooserMs,
              fileAuthorization ? async (frameUrl) => {
                if (originOf(frameUrl) !== originOf(observed.url) || contents.getURL() !== observed.url || !await allowed(observed.url)) return false;
                if (!await fileAuthorization.revalidate(frameUrl)) return false;
                // Recheck actual paths immediately before CDP receives them.
                await checkFiles(action.files);
                return contents.getURL() === observed.url && originOf(frameUrl) === originOf(contents.getURL());
              } : null);
            if (outcome !== "attached") {
              const error = outcome === "files_permission_changed" ? "The website, receiving frame or file-sharing permission changed. No files were shared. Observe and review permission again."
                : outcome === "single_file" ? "This control takes one file. Attach one." : "No file chooser opened. Use the page's upload button or file input ref.";
              if (!batch) fail(outcome, error);
              failure = { index, type: action.type, ref: action.ref, code: outcome, error };
              break;
            }
            if (!batch) return { ok: true, dispatched: true, outcome: "attached", files: action.files.length, retrySafe: false, tabId: tab.tabId, next: "observe" };
            steps.push({ i: index, type: action.type, ref: action.ref, outcome: "attached" });
            continue;
          }
          if (action.type === "click" || action.type === "scroll" || (action.type === "set_checked" && !point.unchanged)) {
            // sendInputEvent targets the main widget, not an OOPIF's widget.
            // Chromium's input router hit-tests these observed CSS pixels,
            // converted to view pixels when the page is drawn scaled.
            const cdp = contents.debugger;
            const attached = !cdp.isAttached();
            if (attached) cdp.attach("1.3");
            try {
              const scale = inputScale(tab);
              const x = point.x * scale, y = point.y * scale;
              if (action.type === "scroll") {
                await cdp.sendCommand("Input.dispatchMouseEvent", { type: "mouseWheel", x, y, deltaX: 0, deltaY: action.deltaY * scale });
              } else {
                await cdp.sendCommand("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", clickCount: 1 });
                requestSignal.throwIfAborted();
                await cdp.sendCommand("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", clickCount: 1 });
              }
            } finally {
              if (attached && cdp.isAttached()) cdp.detach();
            }
          }
          if (action.type === "key") {
            const key = keys.get(index);
            if (key.edit && typeof contents[key.edit] === "function") contents[key.edit]();
            else {
              await contents.sendInputEvent({ type: "keyDown", keyCode: key.keyCode, modifiers: key.modifiers });
              requestSignal.throwIfAborted();
              await contents.sendInputEvent({ type: "keyUp", keyCode: key.keyCode, modifiers: key.modifiers });
            }
          }
          if (["fill", "select", "set_checked"].includes(action.type)) {
            const result = await isolated(contents, verifyFormAction, action);
            requestSignal.throwIfAborted();
            if (!batch) {
              return { ok: result.verified, dispatched, mayHaveChangedState: dispatched, outcome: result.verified ? "verified" : "value_mismatch", retrySafe: false,
                ...(result.verified ? {} : { code: "value_mismatch", error: "The control did not retain the requested value. Observe its current state before deciding how to continue." }),
                tabId: tab.tabId, control: result.control, next: "observe" };
            }
            if (!result.verified) {
              failure = { index, type: action.type, ref: action.ref, code: "value_mismatch", error: "The control did not retain the requested value.", control: result.control };
              break;
            }
            steps.push({ i: index, type: action.type, ref: action.ref, outcome: point.unchanged ? "unchanged" : "verified" });
            continue;
          }
          if (action.type === "reveal") {
            if (!batch) return { ok: true, dispatched: true, outcome: "revealed", retrySafe: false, tabId: tab.tabId, next: "observe" };
            steps.push({ i: index, type: action.type, ref: action.ref, outcome: "revealed" });
            continue;
          }
          page = await settle(tab, observed, since, requestSignal);
          if (blockedNavigationCount(tab.tabId) > blockedBefore) {
            const blocked = lastBlockedNavigation(tab.tabId);
            const code = blocked?.code || "protected_action";
            const message = blocked?.message || "That navigation is blocked on this site.";
            if (!batch) fail(code, message);
            failure = { index, type: action.type, ...(action.ref ? { ref: action.ref } : {}), code, error: message };
            break;
          }
          if (!batch) {
            const downloaded = downloadCount(tab.tabId) > downloadsBefore;
            const opened = newTabs();
            return { ok: true, dispatched: true, ...(opened.length ? { openedTabs: opened } : {}), outcome: page.outcome, ...(page.navigated ? { navigated: true } : {}), retrySafe: false, tabId: tab.tabId,
              ...(downloaded ? { download: "captured", next: "Call browser_download with an absolute workspace destinationPath to save this file. Do not click the download control again." } : { next: opened.length ? NEW_TAB_NEXT : "observe" }) };
          }
          steps.push({ i: index, type: action.type, ...(action.ref ? { ref: action.ref } : {}), outcome: page.outcome });
          if (page.navigated) { interrupted = "navigated"; break; }
          if (newTabs().length) { interrupted = "opened_tab"; break; }
        }
        // The receipt carries the resulting page so the model need not observe again.
        let observation;
        try {
          const { ok: _ok, tabId: _tabId, trust: _trust, ...post } = await observe(tab, false, requestSignal, null, { mode: "interactive" });
          observation = post;
        } catch (error) {
          if (requestSignal.aborted) throw error;
          observation = { ok: false, code: error instanceof BrowserTaskError ? error.code : "observation_unavailable", error: "The resulting page could not be read. Observe before continuing." };
        }
        const completed = steps.length, failed = failure ? 1 : 0, skipped = actions.length - completed - failed;
        const downloaded = downloadCount(tab.tabId) > downloadsBefore;
        const opened = newTabs();
        const receipt = { ok: !failure, tabId: tab.tabId, trust: TRUST, completed, failed, skipped,
          ...(failure ? { code: failure.code, error: failure.error, failedStep: failure } : {}),
          ...(skipped && interrupted ? { skippedBecause: interrupted } : {}),
          steps, ...(page ? { page: page.outcome } : {}), ...(downloaded ? { download: "captured" } : {}), ...(opened.length ? { openedTabs: opened } : {}), dispatched, mayHaveChangedState: dispatched, retrySafe: false,
          ...(entry ? { request_id: entry.id } : {}), observation,
          next: downloaded ? "Call browser_download with an absolute workspace destinationPath to save the file. Do not click the download control again."
            : failure ? "Read observation, then fix or replan the failed step; completed steps are not repeated."
            : opened.length ? NEW_TAB_NEXT
            : skipped ? "The page changed; plan the skipped steps from observation." : "Verify the result in observation; act on it directly." };
        if (entry) entry.receipt = receipt;
        return receipt;
      };
      const result = await Promise.race([run(), canceled]);
      requestSignal.throwIfAborted();
      if (state.status !== "paused") publish(tab.tabId, result.ok ? "idle" : "needs_attention", result.ok ? null : result.code);
      return result;
    } catch (error) {
      // Refs stay usable after a refused action; after input, the page may differ.
      if (state && state.controller === controller && (dispatched || !(error instanceof BrowserTaskError))) forget(state);
      if (entry && !dispatched && receipts.get(sessionId)?.get(entry.id) === entry) receipts.get(sessionId)?.delete(entry.id);
      // A host's own coded failures (paused, egress_unavailable) keep their code and words; anything else is
      // unexpected, so it is logged and the agent hears plainly whether anything reached the page and what to do.
      const coded = error instanceof BrowserTaskError || (typeof error?.code === "string" && /^[a-z][a-z_]{2,40}$/.test(error.code) && typeof error.message === "string");
      const timedOut = !coded && (error?.name === "TimeoutError" || error?.timedOut === true);
      const code = coded ? error.code : timedOut ? "operation_timeout" : "browser_operation_failed";
      const detail = !coded ? /disconnect|socket/i.test(error?.message ?? "") ? "connection_lost"
        : /timed out|timeout/i.test(error?.message ?? "") ? "receipt_timeout"
        : /ENOENT/.test(error?.code ?? "") ? "runtime_dependency_missing" : "unexpected_failure" : "";
      if (!coded) { try { onFailure({ operation, code, dispatched, detail }); } catch { /* Logging never changes the receipt. */ } }
      const message = coded ? error.message
        : timedOut ? "The browser operation was not confirmed before the timeout. It may still be running."
        : dispatched ? "The browser did not confirm this operation, and it may have changed the page."
        : "The browser could not run this operation. Nothing reached the page.";
      const next = dispatched ? "Observe the tab before doing anything else; never repeat input it may have received."
        : code === "page_changed" ? "The page is still loading or redirecting. Observe again."
        : coded ? "review" : "Retry this operation once. If it fails again, open the page in a new tab.";
      if (tab && state?.status !== "paused" && (!state?.controller || state.controller === controller)) {
        publish(tab.tabId, TRANSIENT_CODES.has(code) ? "idle" : "needs_attention", TRANSIENT_CODES.has(code) ? null : code);
      }
      return { ok: false, code, error: message, ...(tab ? { tabId: tab.tabId } : {}), ...(detail ? { detail } : {}), dispatched, mayHaveChangedState: dispatched, retrySafe: false, next, trust: TRUST };
    } finally {
      if (openingController && opening.get(sessionId) === openingController) opening.delete(sessionId);
      if (signal && abort) signal.removeEventListener("abort", abort);
      if (state && state.controller === controller) state.controller = null;
    }
  }
  return { request, pause, resume, invalidate, stateFor, navigationGuard, inheritNavigation, manualNavigation };
}
