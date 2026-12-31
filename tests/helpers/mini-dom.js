'use strict';

/*
 * A deliberately small DOM for local E2E journeys.
 *
 * It is not a browser and does not do layout. It implements only the DOM
 * surface public/app.js actually uses (parsing rendered HTML, selectors,
 * dataset/classList, forms/FormData, bubbling events, focus and validity)
 * so the real frontend can run in node:vm against the real local API
 * without adding Playwright/jsdom or another heavy dependency. Layout,
 * paint, real 320px overflow and phone behaviour still need a device or
 * a real browser; the E2E test says so explicitly instead of pretending
 * this harness proves them.
 */

const VOID_TAGS = new Set([
  'area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link',
  'meta', 'param', 'source', 'track', 'wbr',
]);
const BOOLEAN_ATTRS = new Set([
  'checked', 'selected', 'disabled', 'hidden', 'open', 'required',
  'readonly', 'multiple', 'autofocus', 'novalidate',
]);

function decodeEntities(text) {
  return String(text)
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(Number(dec)))
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&');
}
function escapeText(text) {
  return String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}
function escapeAttr(text) {
  return escapeText(text).replace(/"/g, '&quot;');
}
const camel = (name) => name.replace(/-([a-z])/g, (_, c) => c.toUpperCase());
const kebab = (name) => name.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);

class MiniEvent {
  constructor(type, options = {}) {
    this.type = type;
    this.bubbles = Boolean(options.bubbles);
    this.cancelable = options.cancelable !== false;
    this.defaultPrevented = false;
    this.target = null;
    this.currentTarget = null;
    this._stopped = false;
    Object.assign(this, options);
  }
  preventDefault() { if (this.cancelable) this.defaultPrevented = true; }
  stopPropagation() { this._stopped = true; }
  stopImmediatePropagation() { this._stopped = true; this._immediate = true; }
}

class TextNode {
  constructor(text) { this.nodeType = 3; this.textContent = text; this.parentNode = null; }
  get parentElement() { return this.parentNode?.nodeType === 1 ? this.parentNode : null; }
  remove() { this.parentNode?.removeChild(this); }
}

function parseAttributes(source) {
  const attrs = new Map();
  const re = /([^\s"'<>\/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'<>\/=]+)))?/g;
  let match;
  while ((match = re.exec(source))) {
    const name = match[1].toLowerCase();
    const value = match[2] ?? match[3] ?? match[4] ?? '';
    attrs.set(name, decodeEntities(value));
  }
  return attrs;
}

function parseFragment(html, ownerDocument) {
  const root = new Element('#fragment', ownerDocument);
  const stack = [root];
  const source = String(html ?? '');
  const tokenRe = /<!--[\s\S]*?-->|<![^>]*>|<\/?[a-zA-Z][^>]*>|[^<]+|</g;
  let match;
  while ((match = tokenRe.exec(source))) {
    const token = match[0];
    const parent = stack[stack.length - 1];
    if (token.startsWith('<!--') || token.startsWith('<!')) continue;
    if (token.startsWith('</')) {
      const tag = token.slice(2, -1).trim().toLowerCase();
      for (let i = stack.length - 1; i > 0; i -= 1) {
        if (stack[i].tagName.toLowerCase() === tag) { stack.length = i; break; }
      }
      continue;
    }
    if (token.startsWith('<') && token.length > 1) {
      const selfClosing = /\/\s*>$/.test(token);
      const inner = token.slice(1, selfClosing ? token.lastIndexOf('/') : -1).trim();
      const space = inner.search(/\s/);
      const tag = (space === -1 ? inner : inner.slice(0, space)).toLowerCase();
      const el = new Element(tag, ownerDocument);
      if (space !== -1) {
        for (const [name, value] of parseAttributes(inner.slice(space + 1))) {
          el.attributes.set(name, value);
        }
      }
      el._syncFromAttributes();
      parent.appendChild(el);
      if (!selfClosing && !VOID_TAGS.has(tag)) stack.push(el);
      continue;
    }
    const text = new TextNode(decodeEntities(token));
    parent.appendChild(text);
  }
  return root.childNodes.slice();
}

/* ---------------- selector engine (the subset app.js uses) ---------------- */

function splitSelectorList(selector) {
  const parts = [];
  let depth = 0; let quote = ''; let start = 0;
  for (let i = 0; i < selector.length; i += 1) {
    const ch = selector[i];
    if (quote) { if (ch === quote) quote = ''; continue; }
    if (ch === '"' || ch === "'") quote = ch;
    else if (ch === '[' || ch === '(') depth += 1;
    else if (ch === ']' || ch === ')') depth -= 1;
    else if (ch === ',' && depth === 0) { parts.push(selector.slice(start, i)); start = i + 1; }
  }
  parts.push(selector.slice(start));
  return parts.map((part) => part.trim()).filter(Boolean);
}

function splitCombinators(selector) {
  // Returns [{compound, combinator}] left-to-right; combinator links a
  // compound to the previous one (' ' descendant, '>' child).
  const steps = [];
  let depth = 0; let quote = ''; let current = ''; let combinator = ' ';
  const flush = () => {
    const compound = current.trim();
    if (compound) steps.push({ compound, combinator: steps.length ? combinator : null });
    current = '';
  };
  for (let i = 0; i < selector.length; i += 1) {
    const ch = selector[i];
    if (quote) { current += ch; if (ch === quote) quote = ''; continue; }
    if (ch === '"' || ch === "'") { quote = ch; current += ch; continue; }
    if (ch === '[' || ch === '(') depth += 1;
    if (ch === ']' || ch === ')') depth -= 1;
    if (depth === 0 && ch === '>') { flush(); combinator = '>'; continue; }
    if (depth === 0 && /\s/.test(ch)) {
      const had = current.trim().length > 0;
      flush();
      if (had && combinator !== '>') combinator = ' ';
      continue;
    }
    current += ch;
  }
  flush();
  return steps;
}

function matchesCompound(el, compound, scopeEl) {
  if (!el || el.nodeType !== 1 || el.tagName === '#FRAGMENT') return false;
  let rest = compound.trim();
  if (rest.startsWith(':scope')) {
    if (el !== scopeEl) return false;
    rest = rest.slice(':scope'.length);
    if (!rest) return true;
  }
  const notMatch = rest.match(/:not\(([^()]*)\)/);
  if (notMatch) {
    if (matchesCompound(el, notMatch[1], scopeEl)) return false;
    rest = rest.replace(notMatch[0], '');
  }
  if (rest.includes(':checked')) {
    if (!el.checked) return false;
    rest = rest.replace(':checked', '');
  }
  const attrRe = /\[([^\]=~|^$*\s]+)(?:\s*([~|^$*]?=)\s*(?:"([^"]*)"|'([^']*)'|([^\]]+)))?\]/g;
  let attrMatch;
  while ((attrMatch = attrRe.exec(rest))) {
    const [, name, op, dq, sq, bare] = attrMatch;
    const expected = dq ?? sq ?? (bare ? bare.trim() : undefined);
    const actual = el.getAttribute(name);
    if (actual === null) return false;
    if (op === '=' && actual !== expected) return false;
    if (op === '~=' && !actual.split(/\s+/).includes(expected)) return false;
    if (op === '^=' && !actual.startsWith(expected)) return false;
    if (op === '$=' && !actual.endsWith(expected)) return false;
    if (op === '*=' && !actual.includes(expected)) return false;
    if (op === '|=' && actual !== expected && !actual.startsWith(`${expected}-`)) return false;
  }
  rest = rest.replace(attrRe, '');
  const idMatch = rest.match(/#([^\s.#\[:]+)/);
  if (idMatch && el.id !== idMatch[1]) return false;
  rest = rest.replace(/#[^\s.#\[:]+/, '');
  const classes = [...rest.matchAll(/\.([^\s.#\[:]+)/g)].map((m) => m[1]);
  for (const cls of classes) if (!el.classList.contains(cls)) return false;
  rest = rest.replace(/\.[^\s.#\[:]+/g, '').trim();
  if (rest && rest !== '*' && el.tagName.toLowerCase() !== rest.toLowerCase()) return false;
  return true;
}

function matchesSelector(el, selector, scopeEl) {
  return splitSelectorList(selector).some((single) => {
    const steps = splitCombinators(single);
    if (!steps.length) return false;
    let node = el;
    for (let i = steps.length - 1; i >= 0; i -= 1) {
      if (i === steps.length - 1) {
        if (!matchesCompound(node, steps[i].compound, scopeEl)) return false;
        continue;
      }
      const combinator = steps[i + 1].combinator || ' ';
      if (combinator === '>') {
        node = node.parentElement;
        if (!node || !matchesCompound(node, steps[i].compound, scopeEl)) return false;
      } else {
        let ancestor = node.parentElement;
        let found = null;
        while (ancestor) {
          if (matchesCompound(ancestor, steps[i].compound, scopeEl)) { found = ancestor; break; }
          ancestor = ancestor.parentElement;
        }
        if (!found) return false;
        node = found;
      }
    }
    return true;
  });
}

/* ---------------- Element ---------------- */

class Element {
  constructor(tag, ownerDocument) {
    this.nodeType = 1;
    this.tagName = String(tag).toUpperCase();
    this.ownerDocument = ownerDocument || null;
    this.attributes = new Map();
    this.childNodes = [];
    this.parentNode = null;
    this._listeners = new Map();
    this._value = undefined;
    this._checked = false;
    this.files = [];
    this.selectionStart = null;
    this.selectionEnd = null;
    const self = this;
    this.dataset = new Proxy({}, {
      get(_, prop) {
        if (typeof prop !== 'string') return undefined;
        const value = self.getAttribute(`data-${kebab(prop)}`);
        return value === null ? undefined : value;
      },
      set(_, prop, value) { self.setAttribute(`data-${kebab(String(prop))}`, String(value)); return true; },
      deleteProperty(_, prop) { self.removeAttribute(`data-${kebab(String(prop))}`); return true; },
      has(_, prop) { return self.hasAttribute(`data-${kebab(String(prop))}`); },
    });
    this.classList = {
      add: (...names) => {
        const set = new Set(self.className.split(/\s+/).filter(Boolean));
        names.forEach((name) => name && set.add(name));
        self.className = [...set].join(' ');
      },
      remove: (...names) => {
        const set = new Set(self.className.split(/\s+/).filter(Boolean));
        names.forEach((name) => set.delete(name));
        self.className = [...set].join(' ');
      },
      contains: (name) => self.className.split(/\s+/).includes(name),
      toggle: (name, force) => {
        const has = self.classList.contains(name);
        const next = force === undefined ? !has : Boolean(force);
        if (next) self.classList.add(name); else self.classList.remove(name);
        return next;
      },
    };
    this.style = new Proxy({}, {
      get(_, prop) {
        if (prop === 'cssText') return self.getAttribute('style') || '';
        const style = self._styleMap();
        return style[kebab(String(prop))] || '';
      },
      set(_, prop, value) {
        const style = self._styleMap();
        const key = kebab(String(prop));
        if (value === '' || value === null || value === undefined) delete style[key];
        else style[key] = String(value);
        const css = Object.entries(style).map(([k, v]) => `${k}:${v}`).join(';');
        if (css) self.attributes.set('style', css); else self.attributes.delete('style');
        return true;
      },
    });
  }

  _styleMap() {
    const map = {};
    for (const part of String(this.getAttribute('style') || '').split(';')) {
      const idx = part.indexOf(':');
      if (idx > 0) map[part.slice(0, idx).trim()] = part.slice(idx + 1).trim();
    }
    return map;
  }
  _syncFromAttributes() {
    this._checked = this.attributes.has('checked');
    if (this.tagName === 'TEXTAREA') this._value = undefined; // text content below
  }

  get parentElement() { return this.parentNode?.nodeType === 1 ? this.parentNode : null; }
  get children() { return this.childNodes.filter((node) => node.nodeType === 1); }
  get firstElementChild() { return this.children[0] || null; }
  get nextElementSibling() {
    if (!this.parentNode) return null;
    const siblings = this.parentNode.children;
    return siblings[siblings.indexOf(this) + 1] || null;
  }
  get previousElementSibling() {
    if (!this.parentNode) return null;
    const siblings = this.parentNode.children;
    return siblings[siblings.indexOf(this) - 1] || null;
  }
  get isConnected() {
    let node = this;
    while (node?.parentNode) node = node.parentNode;
    return node === this.ownerDocument?.documentElement;
  }
  get id() { return this.getAttribute('id') || ''; }
  set id(value) { this.setAttribute('id', value); }
  get className() { return this.getAttribute('class') || ''; }
  set className(value) {
    if (value) this.attributes.set('class', String(value));
    else this.attributes.delete('class');
  }
  get name() { return this.getAttribute('name') || ''; }
  set name(value) { this.setAttribute('name', value); }
  get type() {
    if (this.tagName === 'BUTTON') return (this.getAttribute('type') || 'submit').toLowerCase();
    if (this.tagName === 'INPUT') return (this.getAttribute('type') || 'text').toLowerCase();
    return (this.getAttribute('type') || '').toLowerCase();
  }
  set type(value) { this.setAttribute('type', value); }
  get placeholder() { return this.getAttribute('placeholder') || ''; }
  get inputMode() { return this.getAttribute('inputmode') || ''; }
  get min() { return this.getAttribute('min') || ''; }
  get max() { return this.getAttribute('max') || ''; }
  get minLength() { return Number(this.getAttribute('minlength') ?? -1); }
  get maxLength() { return Number(this.getAttribute('maxlength') ?? -1); }
  get disabled() { return this.hasAttribute('disabled'); }
  set disabled(value) { this.toggleAttribute('disabled', Boolean(value)); }
  get hidden() { return this.hasAttribute('hidden'); }
  set hidden(value) { this.toggleAttribute('hidden', Boolean(value)); }
  get open() { return this.hasAttribute('open'); }
  set open(value) { this.toggleAttribute('open', Boolean(value)); }
  get checked() { return Boolean(this._checked); }
  set checked(value) {
    this._checked = Boolean(value);
    if (this._checked && this.type === 'radio' && this.name && this.ownerDocument) {
      for (const other of this.ownerDocument.querySelectorAll(`input[type="radio"][name="${this.name}"]`)) {
        if (other !== this) other._checked = false;
      }
    }
  }
  get value() {
    if (this.tagName === 'SELECT') {
      const options = this.querySelectorAll('option');
      const selected = options.find((option) => option.hasAttribute('selected')) || options[0];
      if (this._value !== undefined) return this._value;
      return selected ? (selected.getAttribute('value') ?? selected.textContent.trim()) : '';
    }
    if (this._value !== undefined) return this._value;
    if (this.tagName === 'TEXTAREA') return this.textContent;
    return this.getAttribute('value') ?? '';
  }
  set value(next) {
    this._value = next === null || next === undefined ? '' : String(next);
    if (this.tagName === 'SELECT') {
      for (const option of this.querySelectorAll('option')) {
        const optionValue = option.getAttribute('value') ?? option.textContent.trim();
        option.toggleAttribute('selected', optionValue === this._value);
      }
    }
  }
  get form() {
    let node = this.parentElement;
    while (node) { if (node.tagName === 'FORM') return node; node = node.parentElement; }
    return null;
  }
  get elements() {
    if (this.tagName !== 'FORM') return undefined;
    const controls = this.querySelectorAll('input,select,textarea,button');
    for (const control of controls) {
      if (control.name && !(control.name in controls)) controls[control.name] = control;
    }
    return controls;
  }
  get labels() {
    if (!this.ownerDocument) return [];
    const labels = [];
    if (this.id) {
      labels.push(...this.ownerDocument.querySelectorAll(`label[for="${this.id}"]`));
    }
    const wrapping = this.closest('label');
    if (wrapping && !labels.includes(wrapping)) labels.push(wrapping);
    return labels;
  }
  get validity() {
    const value = String(this.value ?? '');
    const required = this.hasAttribute('required');
    const type = this.type;
    const validity = {
      valueMissing: false, typeMismatch: false, patternMismatch: false,
      rangeUnderflow: false, rangeOverflow: false, tooShort: false,
      tooLong: false, stepMismatch: false, badInput: false, valid: true,
    };
    if (required) {
      if ((type === 'checkbox' || type === 'radio') && !this.checked) validity.valueMissing = true;
      else if (type === 'file' && !this.files.length) validity.valueMissing = true;
      else if (!['checkbox', 'radio', 'file'].includes(type) && value.trim() === '') validity.valueMissing = true;
    }
    if (value !== '' && type === 'number' && !Number.isFinite(Number(value))) validity.badInput = true;
    if (value !== '' && type === 'email' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) validity.typeMismatch = true;
    const pattern = this.getAttribute('pattern');
    if (value !== '' && pattern) {
      try { if (!new RegExp(`^(?:${pattern})$`).test(value)) validity.patternMismatch = true; } catch { /* invalid pattern ignored like browsers */ }
    }
    if (value !== '' && type === 'number' && Number.isFinite(Number(value))) {
      if (this.min !== '' && Number(value) < Number(this.min)) validity.rangeUnderflow = true;
      if (this.max !== '' && Number(value) > Number(this.max)) validity.rangeOverflow = true;
    }
    if (value !== '' && this.minLength > 0 && value.length < this.minLength) validity.tooShort = true;
    if (this.maxLength > 0 && value.length > this.maxLength) validity.tooLong = true;
    validity.valid = !Object.entries(validity).some(([key, flag]) => key !== 'valid' && flag);
    return validity;
  }
  checkValidity() { return this.validity.valid; }
  reportValidity() { return this.checkValidity(); }
  setCustomValidity() {}

  getAttribute(name) {
    const key = String(name).toLowerCase();
    return this.attributes.has(key) ? this.attributes.get(key) : null;
  }
  hasAttribute(name) { return this.attributes.has(String(name).toLowerCase()); }
  setAttribute(name, value) {
    const key = String(name).toLowerCase();
    this.attributes.set(key, String(value));
    if (key === 'checked') this._checked = true;
    if (key === 'value' && this._value === undefined) this._value = String(value);
  }
  removeAttribute(name) {
    const key = String(name).toLowerCase();
    this.attributes.delete(key);
    if (key === 'checked') this._checked = false;
  }
  toggleAttribute(name, force) {
    const next = force === undefined ? !this.hasAttribute(name) : Boolean(force);
    if (next) this.setAttribute(name, ''); else this.removeAttribute(name);
    return next;
  }

  appendChild(node) {
    if (node.parentNode) node.parentNode.removeChild(node);
    node.parentNode = this;
    if (!node.ownerDocument) node.ownerDocument = this.ownerDocument;
    this.childNodes.push(node);
    return node;
  }
  prepend(node) {
    if (node.parentNode) node.parentNode.removeChild(node);
    node.parentNode = this;
    this.childNodes.unshift(node);
    return node;
  }
  append(...nodes) {
    for (const node of nodes) {
      this.appendChild(typeof node === 'string' ? new TextNode(node) : node);
    }
  }
  removeChild(node) {
    const index = this.childNodes.indexOf(node);
    if (index >= 0) { this.childNodes.splice(index, 1); node.parentNode = null; }
    return node;
  }
  remove() { this.parentNode?.removeChild(this); }
  insertAdjacentElement(position, node) {
    if (position === 'beforeend') return this.appendChild(node);
    if (position === 'afterbegin') return this.prepend(node);
    if (!this.parentNode) return node;
    if (node.parentNode) node.parentNode.removeChild(node);
    const index = this.parentNode.childNodes.indexOf(this);
    node.parentNode = this.parentNode;
    this.parentNode.childNodes.splice(position === 'beforebegin' ? index : index + 1, 0, node);
    return node;
  }
  insertAdjacentHTML(position, html) {
    const nodes = parseFragment(html, this.ownerDocument);
    if (position === 'beforeend') nodes.forEach((node) => this.appendChild(node));
    else if (position === 'afterbegin') nodes.reverse().forEach((node) => this.prepend(node));
    else if (this.parentNode) {
      const anchor = position === 'beforebegin' ? this : this.nextElementSibling;
      nodes.forEach((node) => {
        node.parentNode = this.parentNode;
        const index = anchor ? this.parentNode.childNodes.indexOf(anchor) : this.parentNode.childNodes.length;
        this.parentNode.childNodes.splice(index, 0, node);
      });
    }
  }
  cloneNode(deep = false) {
    const copy = new Element(this.tagName.toLowerCase(), this.ownerDocument);
    copy.attributes = new Map(this.attributes);
    copy._checked = this._checked;
    copy._value = this._value;
    if (deep) {
      for (const child of this.childNodes) {
        copy.appendChild(child.nodeType === 3 ? new TextNode(child.textContent) : child.cloneNode(true));
      }
    }
    return copy;
  }

  get textContent() {
    return this.childNodes.map((node) => node.textContent).join('');
  }
  set textContent(value) {
    this.childNodes = [];
    if (value !== '' && value !== null && value !== undefined) {
      this.appendChild(new TextNode(String(value)));
    }
    if (this.tagName === 'TEXTAREA') this._value = String(value ?? '');
  }
  get innerHTML() { return this.childNodes.map(serializeNode).join(''); }
  set innerHTML(html) {
    this.childNodes = [];
    for (const node of parseFragment(html, this.ownerDocument)) this.appendChild(node);
  }
  get outerHTML() { return serializeNode(this); }

  descendants() {
    const out = [];
    const walk = (node) => {
      for (const child of node.childNodes) {
        if (child.nodeType === 1) { out.push(child); walk(child); }
      }
    };
    walk(this);
    return out;
  }
  querySelectorAll(selector) {
    return this.descendants().filter((el) => matchesSelector(el, selector, this));
  }
  querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
  matches(selector) { return matchesSelector(this, selector, this); }
  closest(selector) {
    let node = this;
    while (node && node.nodeType === 1) {
      if (matchesSelector(node, selector, node)) return node;
      node = node.parentElement;
    }
    return null;
  }

  addEventListener(type, handler) {
    if (!this._listeners.has(type)) this._listeners.set(type, []);
    this._listeners.get(type).push(handler);
  }
  removeEventListener(type, handler) {
    const list = this._listeners.get(type) || [];
    this._listeners.set(type, list.filter((fn) => fn !== handler));
  }
  dispatchEvent(event) {
    if (!event.target) event.target = this;
    const path = [];
    let node = this;
    while (node) { path.push(node); node = node.parentNode; }
    if (this.ownerDocument && !path.includes(this.ownerDocument)) path.push(this.ownerDocument);
    const stopsAt = event.bubbles ? path.length : 1;
    for (let i = 0; i < stopsAt; i += 1) {
      const current = path[i];
      event.currentTarget = current;
      const handlers = current._listeners?.get(event.type) || [];
      for (const handler of [...handlers]) {
        handler.call(current, event);
        if (event._immediate) break;
      }
      if (event._stopped) break;
    }
    event.currentTarget = null;
    return !event.defaultPrevented;
  }
  focus() {
    if (this.ownerDocument) this.ownerDocument.activeElement = this;
    this.dispatchEvent(new MiniEvent('focus', { bubbles: false }));
    this.dispatchEvent(new MiniEvent('focusin', { bubbles: true }));
  }
  blur() {
    if (this.ownerDocument?.activeElement === this) this.ownerDocument.activeElement = this.ownerDocument.body;
    this.dispatchEvent(new MiniEvent('blur', { bubbles: false }));
    this.dispatchEvent(new MiniEvent('focusout', { bubbles: true }));
  }
  click() {
    if (this.disabled) return;
    if (this.tagName === 'INPUT' && ['checkbox', 'radio'].includes(this.type)) {
      this.checked = this.type === 'radio' ? true : !this.checked;
    }
    const event = new MiniEvent('click', { bubbles: true });
    this.dispatchEvent(event);
    if (event.defaultPrevented) return;
    if (this.tagName === 'INPUT' && ['checkbox', 'radio'].includes(this.type)) {
      this.dispatchEvent(new MiniEvent('input', { bubbles: true }));
      this.dispatchEvent(new MiniEvent('change', { bubbles: true }));
    }
    const isSubmit = (this.tagName === 'BUTTON' && this.type === 'submit')
      || (this.tagName === 'INPUT' && this.type === 'submit');
    if (isSubmit && this.form) {
      this.form.dispatchEvent(new MiniEvent('submit', { bubbles: true }));
    }
  }
  select() { this.selectionStart = 0; this.selectionEnd = String(this.value).length; }
  setSelectionRange(start, end) { this.selectionStart = start; this.selectionEnd = end; }
  scrollIntoView() {}
  getBoundingClientRect() {
    return { x: 0, y: 0, top: 0, left: 0, right: 320, bottom: 0, width: 320, height: 0 };
  }
}

function serializeNode(node) {
  if (node.nodeType === 3) return escapeText(node.textContent);
  const tag = node.tagName.toLowerCase();
  const attrs = [...node.attributes.entries()]
    .map(([name, value]) => (BOOLEAN_ATTRS.has(name) && value === '' ? ` ${name}` : ` ${name}="${escapeAttr(value)}"`))
    .join('');
  if (VOID_TAGS.has(tag)) return `<${tag}${attrs}>`;
  return `<${tag}${attrs}>${node.childNodes.map(serializeNode).join('')}</${tag}>`;
}

class MiniDocument {
  constructor() {
    this.nodeType = 9;
    this._listeners = new Map();
    this.hidden = false;
    this.visibilityState = 'visible';
    this.documentElement = new Element('html', this);
    this.documentElement.setAttribute('lang', 'ar');
    this.documentElement.setAttribute('dir', 'rtl');
    this.head = new Element('head', this);
    this.body = new Element('body', this);
    this.documentElement.appendChild(this.head);
    this.documentElement.appendChild(this.body);
    this.head.innerHTML = '<meta name="theme-color" content="#f7f3ea">'
      + '<meta name="color-scheme" content="light dark">'
      + '<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">';
    this.body.innerHTML = '<a class="skip-link" href="#main-content">تخطي إلى المحتوى</a>'
      + '<div id="app"><main id="main-content" tabindex="-1"><h1>انجوبيا</h1>'
      + '<p role="status">جاري فتح انجوبيا…</p></main></div>'
      + '<div id="toast" role="status" aria-live="polite"></div>'
      + '<div id="status-announcer" class="sr-only" role="status" aria-live="polite" aria-atomic="true"></div>';
    this.activeElement = this.body;
  }
  createElement(tag) { return new Element(tag, this); }
  createTextNode(text) { return new TextNode(String(text)); }
  getElementById(id) {
    return this.documentElement.descendants().find((el) => el.id === id) || null;
  }
  querySelectorAll(selector) {
    return this.documentElement.descendants()
      .filter((el) => matchesSelector(el, selector, this.documentElement));
  }
  querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
  addEventListener(type, handler) {
    if (!this._listeners.has(type)) this._listeners.set(type, []);
    this._listeners.get(type).push(handler);
  }
  removeEventListener(type, handler) {
    const list = this._listeners.get(type) || [];
    this._listeners.set(type, list.filter((fn) => fn !== handler));
  }
  dispatchEvent(event) {
    if (!event.target) event.target = this;
    event.currentTarget = this;
    for (const handler of [...(this._listeners.get(event.type) || [])]) handler.call(this, event);
    event.currentTarget = null;
    return !event.defaultPrevented;
  }
}

class MiniFormData {
  constructor(form) {
    this._entries = [];
    if (!form) return;
    for (const control of form.querySelectorAll('input,select,textarea')) {
      if (!control.name || control.disabled) continue;
      if (['button', 'submit', 'reset', 'image'].includes(control.type)) continue;
      if (['checkbox', 'radio'].includes(control.type) && !control.checked) continue;
      if (control.type === 'file') {
        for (const file of control.files) this._entries.push([control.name, file]);
        continue;
      }
      this._entries.push([control.name, String(control.value ?? '')]);
    }
  }
  entries() { return this._entries[Symbol.iterator](); }
  [Symbol.iterator]() { return this._entries[Symbol.iterator](); }
  get(name) { return this._entries.find(([key]) => key === name)?.[1] ?? null; }
  getAll(name) { return this._entries.filter(([key]) => key === name).map(([, value]) => value); }
  has(name) { return this._entries.some(([key]) => key === name); }
  append(name, value) { this._entries.push([name, value]); }
  set(name, value) {
    this._entries = this._entries.filter(([key]) => key !== name);
    this._entries.push([name, value]);
  }
  delete(name) { this._entries = this._entries.filter(([key]) => key !== name); }
}

function accessibleName(el) {
  const labelledBy = el.getAttribute?.('aria-labelledby');
  if (labelledBy && el.ownerDocument) {
    const text = labelledBy.split(/\s+/)
      .map((id) => el.ownerDocument.getElementById(id)?.textContent || '')
      .join(' ').replace(/\s+/g, ' ').trim();
    if (text) return text;
  }
  const aria = el.getAttribute?.('aria-label');
  if (aria && aria.trim()) return aria.trim();
  if (['INPUT', 'SELECT', 'TEXTAREA'].includes(el.tagName)) {
    const label = el.labels?.[0];
    if (label) {
      const clone = label.cloneNode(true);
      clone.querySelectorAll('input,select,textarea,button,small').forEach((node) => node.remove());
      const text = clone.textContent.replace(/\s+/g, ' ').trim();
      if (text) return text;
    }
    if (el.getAttribute('title')) return el.getAttribute('title').trim();
    return '';
  }
  const text = el.textContent.replace(/\s+/g, ' ').trim();
  if (text) return text;
  const img = el.querySelector?.('img[alt]');
  if (img?.getAttribute('alt')?.trim()) return img.getAttribute('alt').trim();
  return (el.getAttribute?.('title') || '').trim();
}

module.exports = {
  MiniDocument, MiniEvent, MiniFormData, Element, accessibleName, parseFragment,
};
