import React, { act, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createEmptyMemory, StudentMemory } from '../src/shared/types';
import { RoadmapPage, toggleRoadmapMilestone } from '../src/pages/RoadmapPage';
import { ProjectsPage } from '../src/pages/ProjectsPage';

const mockSaveMemory = vi.fn();

vi.mock('../src/lib/api', async () => {
  const actual = await vi.importActual<typeof import('../src/lib/api')>('../src/lib/api');
  return {
    ...actual,
    saveMemory: (...args: unknown[]) => mockSaveMemory(...args),
  };
});

function buildSampleMemory(): StudentMemory {
  const mem = createEmptyMemory('guest-roadmap-test');
  mem.revision = 3;
  mem.profile.selectedCareer = 'AI Engineer';
  mem.roadmap = [
    {
      id: 'rm-1',
      title: 'Learn TypeScript',
      horizon: 'Short-Term',
      description: 'Master strict types and interfaces',
      prerequisites: [],
      skillsGained: ['TypeScript'],
      completed: false,
    },
    {
      id: 'rm-2',
      title: 'Build API Service',
      horizon: 'Medium-Term',
      description: 'Create REST endpoints with validation',
      prerequisites: ['rm-1'],
      skillsGained: ['Express', 'Zod'],
      completed: true,
    },
  ];
  return mem;
}

describe('RoadmapPage keyboard & semantic accessibility', () => {
  beforeEach(() => {
    mockSaveMemory.mockReset();
  });

  it('renders milestones as native focus-visible buttons deriving accessible name from visible content with completion state', () => {
    const memory = buildSampleMemory();
    const html = renderToStaticMarkup(<RoadmapPage memory={memory} onUpdate={() => {}} />);

    expect(html).not.toMatch(/<div[^>]*cursor-pointer/);

    const buttons = html.match(/<button\b[^>]*>[\s\S]*?<\/button>/g) ?? [];
    expect(buttons).toHaveLength(2);

    const incompleteButton = buttons.find((b) => b.includes('Learn TypeScript'));
    expect(incompleteButton).toBeDefined();
    expect(incompleteButton).toContain('type="button"');
    expect(incompleteButton).not.toContain('aria-label=');
    expect(incompleteButton).toContain('aria-pressed="false"');
    expect(incompleteButton).toContain('Learn TypeScript');
    expect(incompleteButton).toContain('Master strict types and interfaces');
    expect(incompleteButton).toContain('TypeScript');
    expect(incompleteButton).toContain('focus-visible:ring-2');
    expect(incompleteButton).toContain('focus-visible:outline-none');

    const completedButton = buttons.find((b) => b.includes('Build API Service'));
    expect(completedButton).toBeDefined();
    expect(completedButton).toContain('type="button"');
    expect(completedButton).not.toContain('aria-label=');
    expect(completedButton).toContain('aria-pressed="true"');
    expect(completedButton).toContain('Build API Service');
    expect(completedButton).toContain('Create REST endpoints with validation');
    expect(completedButton).toContain('Express');
    expect(completedButton).toContain('Zod');
    expect(completedButton).toContain('focus-visible:ring-2');
  });

  it('toggles milestone completion state and updates rendered aria-pressed while preserving visible accessible name', async () => {
    const memory = buildSampleMemory();
    const expectedNextRoadmap = memory.roadmap.map((m) =>
      m.id === 'rm-1' ? { ...m, completed: true } : m
    );
    const savedMemory: StudentMemory = {
      ...memory,
      revision: memory.revision + 1,
      roadmap: expectedNextRoadmap,
    };
    mockSaveMemory.mockResolvedValueOnce(savedMemory);

    const updated = await toggleRoadmapMilestone(memory, 'rm-1');
    expect(mockSaveMemory).toHaveBeenCalledTimes(1);
    expect(mockSaveMemory).toHaveBeenCalledWith({ roadmap: expectedNextRoadmap }, 3, memory.generation);
    expect(updated.roadmap.find((m) => m.id === 'rm-1')?.completed).toBe(true);
    expect(updated.roadmap.find((m) => m.id === 'rm-2')?.completed).toBe(true);

    const updatedHtml = renderToStaticMarkup(<RoadmapPage memory={updated} onUpdate={() => {}} />);
    const updatedButtons = updatedHtml.match(/<button\b[^>]*>[\s\S]*?<\/button>/g) ?? [];
    const toggledButton = updatedButtons.find((b) => b.includes('Learn TypeScript'));
    expect(toggledButton).toBeDefined();
    expect(toggledButton).not.toContain('aria-label=');
    expect(toggledButton).toContain('aria-pressed="true"');
    expect(toggledButton).toContain('Master strict types and interfaces');

    // Toggle back to incomplete (true -> false)
    const revertedRoadmap = updated.roadmap.map((m) =>
      m.id === 'rm-1' ? { ...m, completed: false } : m
    );
    mockSaveMemory.mockResolvedValueOnce({
      ...updated,
      revision: updated.revision + 1,
      roadmap: revertedRoadmap,
    });
    const reverted = await toggleRoadmapMilestone(updated, 'rm-1');
    expect(reverted.roadmap.find((m) => m.id === 'rm-1')?.completed).toBe(false);

    const revertedHtml = renderToStaticMarkup(<RoadmapPage memory={reverted} onUpdate={() => {}} />);
    const revertedButtons = revertedHtml.match(/<button\b[^>]*>[\s\S]*?<\/button>/g) ?? [];
    const revertedButton = revertedButtons.find((b) => b.includes('Learn TypeScript'));
    expect(revertedButton).toBeDefined();
    expect(revertedButton).not.toContain('aria-label=');
    expect(revertedButton).toContain('aria-pressed="false"');
  });

  it('renders an accessible name with the project title on the GitHub repository link', () => {
    const memory = createEmptyMemory('guest-projects-test');
    memory.projects = [
      {
        id: 'proj-1',
        title: 'Portfolio Tracker',
        difficulty: 'Intermediate',
        techStack: ['React', 'TypeScript'],
        objectives: ['Track portfolio holdings'],
        milestones: [],
        estimatedHours: 12,
        status: 'In Progress',
        githubUrl: 'https://github.com/student/portfolio-tracker',
      },
    ];

    const html = renderToStaticMarkup(<ProjectsPage memory={memory} onUpdate={() => {}} />);
    const linkMatch = html.match(/<a\b[^>]*>[\s\S]*?<\/a>/);
    expect(linkMatch).not.toBeNull();

    const anchorHtml = linkMatch![0];
    expect(anchorHtml).toContain('href="https://github.com/student/portfolio-tracker"');
    expect(anchorHtml).toContain('aria-label="Open GitHub repository for Portfolio Tracker"');
    expect(anchorHtml).toContain('aria-hidden="true"');
  });
});

function createDeferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function createInteractiveDomHarness() {
  type ListenerEntry = {
    type: string;
    listener: (event: any) => void;
    capture: boolean;
  };

  class MiniEvent {
    type: string;
    bubbles: boolean;
    cancelable: boolean;
    defaultPrevented = false;
    propagationStopped = false;
    immediatePropagationStopped = false;
    target: any = null;
    currentTarget: any = null;
    key?: string;
    code?: string;
    button = 0;

    constructor(type: string, init: Record<string, any> = {}) {
      this.type = type;
      this.bubbles = Boolean(init.bubbles ?? true);
      this.cancelable = Boolean(init.cancelable ?? true);
      Object.assign(this, init);
    }

    preventDefault() {
      if (this.cancelable) this.defaultPrevented = true;
    }

    stopPropagation() {
      this.propagationStopped = true;
    }

    stopImmediatePropagation() {
      this.immediatePropagationStopped = true;
      this.propagationStopped = true;
    }
  }

  class MiniNode {
    nodeType: number;
    nodeName: string;
    ownerDocument: any;
    parentNode: MiniNode | null = null;
    childNodes: MiniNode[] = [];
    listeners: ListenerEntry[] = [];

    constructor(nodeType: number, nodeName: string, ownerDocument: any) {
      this.nodeType = nodeType;
      this.nodeName = nodeName;
      this.ownerDocument = ownerDocument;
    }

    get firstChild(): MiniNode | null {
      return this.childNodes[0] ?? null;
    }

    get lastChild(): MiniNode | null {
      return this.childNodes[this.childNodes.length - 1] ?? null;
    }

    get nextSibling(): MiniNode | null {
      if (!this.parentNode) return null;
      const idx = this.parentNode.childNodes.indexOf(this);
      return idx >= 0 ? (this.parentNode.childNodes[idx + 1] ?? null) : null;
    }

    get previousSibling(): MiniNode | null {
      if (!this.parentNode) return null;
      const idx = this.parentNode.childNodes.indexOf(this);
      return idx > 0 ? (this.parentNode.childNodes[idx - 1] ?? null) : null;
    }

    get textContent(): string {
      return this.childNodes.map((child) => child.textContent).join('');
    }

    set textContent(value: string) {
      for (const child of this.childNodes) {
        child.parentNode = null;
      }
      this.childNodes = [];
      if (value) {
        this.appendChild(this.ownerDocument.createTextNode(String(value)));
      }
    }

    appendChild<T extends MiniNode>(node: T): T {
      return this.insertBefore(node, null);
    }

    insertBefore<T extends MiniNode>(node: T, refNode: MiniNode | null): T {
      if (node.nodeType === 11) {
        for (const child of [...node.childNodes]) {
          this.insertBefore(child, refNode);
        }
        return node;
      }
      if (node.parentNode) {
        node.parentNode.removeChild(node);
      }
      node.parentNode = this;
      if (!refNode) {
        this.childNodes.push(node);
      } else {
        const idx = this.childNodes.indexOf(refNode);
        if (idx === -1) {
          this.childNodes.push(node);
        } else {
          this.childNodes.splice(idx, 0, node);
        }
      }
      return node;
    }

    removeChild<T extends MiniNode>(node: T): T {
      const idx = this.childNodes.indexOf(node);
      if (idx !== -1) {
        this.childNodes.splice(idx, 1);
        node.parentNode = null;
        if (this.ownerDocument.activeElement === node) {
          this.ownerDocument.activeElement = this.ownerDocument.body;
        }
      }
      return node;
    }

    contains(other: MiniNode | null): boolean {
      let cur: MiniNode | null = other;
      while (cur) {
        if (cur === this) return true;
        cur = cur.parentNode;
      }
      return false;
    }

    addEventListener(type: string, listener: (event: any) => void, options?: boolean | { capture?: boolean }) {
      const capture = typeof options === 'boolean' ? options : Boolean(options?.capture);
      this.listeners.push({ type, listener, capture });
    }

    removeEventListener(type: string, listener: (event: any) => void, options?: boolean | { capture?: boolean }) {
      const capture = typeof options === 'boolean' ? options : Boolean(options?.capture);
      this.listeners = this.listeners.filter(
        (entry) => !(entry.type === type && entry.listener === listener && entry.capture === capture)
      );
    }

    dispatchEvent(event: MiniEvent): boolean {
      event.target = this;
      const path: MiniNode[] = [this];
      let cur: MiniNode | null = this.parentNode;
      while (cur) {
        path.unshift(cur);
        cur = cur.parentNode;
      }
      path.unshift(this.ownerDocument);

      for (const node of path) {
        if (event.propagationStopped) break;
        event.currentTarget = node;
        for (const entry of [...node.listeners]) {
          if (entry.capture && entry.type === event.type) {
            entry.listener.call(node, event);
            if (event.immediatePropagationStopped) break;
          }
        }
      }

      if (!event.propagationStopped) {
        const bubblePath = event.bubbles ? [...path].reverse() : [this];
        for (const node of bubblePath) {
          if (event.propagationStopped) break;
          event.currentTarget = node;
          for (const entry of [...node.listeners]) {
            if (!entry.capture && entry.type === event.type) {
              entry.listener.call(node, event);
              if (event.immediatePropagationStopped) break;
            }
          }
        }
      }
      return !event.defaultPrevented;
    }
  }

  class MiniCharacterData extends MiniNode {
    data: string;

    constructor(nodeType: number, nodeName: string, data: string, ownerDocument: any) {
      super(nodeType, nodeName, ownerDocument);
      this.data = data;
    }

    get nodeValue(): string {
      return this.data;
    }

    set nodeValue(value: string) {
      this.data = value;
    }

    get textContent(): string {
      return this.data;
    }

    set textContent(value: string) {
      this.data = value;
    }
  }

  class MiniElement extends MiniNode {
    tagName: string;
    namespaceURI: string | null;
    attributes = new Map<string, string>();
    style: Record<string, string> = {};
    type = '';

    constructor(tagName: string, ownerDocument: any, namespaceURI: string | null = null) {
      const normalized = namespaceURI ? tagName : tagName.toUpperCase();
      super(1, normalized, ownerDocument);
      this.tagName = normalized;
      this.namespaceURI = namespaceURI;
    }

    get children(): MiniElement[] {
      return this.childNodes.filter((child): child is MiniElement => child instanceof MiniElement);
    }

    get className(): string {
      return this.attributes.get('class') ?? '';
    }

    set className(value: string) {
      this.setAttribute('class', value);
    }

    get disabled(): boolean {
      return this.attributes.has('disabled');
    }

    set disabled(value: boolean) {
      if (value) {
        this.setAttribute('disabled', '');
      } else {
        this.removeAttribute('disabled');
      }
    }

    setAttribute(name: string, value: string) {
      const key = name.toLowerCase();
      this.attributes.set(key, String(value));
      // Mirror Chromium's native focus-loss rule: disabling the focused element drops focus to BODY.
      if (key === 'disabled' && this.ownerDocument.activeElement === this) {
        this.ownerDocument.activeElement = this.ownerDocument.body;
      }
    }

    removeAttribute(name: string) {
      this.attributes.delete(name.toLowerCase());
    }

    getAttribute(name: string): string | null {
      return this.attributes.get(name.toLowerCase()) ?? null;
    }

    hasAttribute(name: string): boolean {
      return this.attributes.has(name.toLowerCase());
    }

    focus() {
      if (this.disabled) return;
      if (this.ownerDocument.activeElement !== this) {
        const prev = this.ownerDocument.activeElement;
        this.ownerDocument.activeElement = this;
        if (prev && prev instanceof MiniElement) {
          prev.dispatchEvent(new MiniEvent('blur', { bubbles: false, cancelable: false }));
        }
        this.dispatchEvent(new MiniEvent('focus', { bubbles: false, cancelable: false }));
      }
    }

    blur() {
      if (this.ownerDocument.activeElement === this) {
        this.ownerDocument.activeElement = this.ownerDocument.body;
        this.dispatchEvent(new MiniEvent('blur', { bubbles: false, cancelable: false }));
      }
    }

    click() {
      if (this.tagName === 'BUTTON' && this.disabled) return;
      this.dispatchEvent(new MiniEvent('click', { bubbles: true, cancelable: true }));
    }

    querySelectorAll(selector: string): MiniElement[] {
      const targetTag = selector.toUpperCase();
      const results: MiniElement[] = [];
      const walk = (node: MiniNode) => {
        for (const child of node.childNodes) {
          if (child instanceof MiniElement) {
            if (child.tagName === targetTag || child.getAttribute('role') === selector.replace(/^\[role="(.+)"\]$/, '$1')) {
              results.push(child);
            }
            walk(child);
          }
        }
      };
      walk(this);
      return results;
    }
  }

  const doc: any = {
    nodeType: 9,
    nodeName: '#document',
    listeners: [] as ListenerEntry[],
    activeElement: null as any,
    body: null as any,
    documentElement: null as any,
    createElement(tag: string) {
      return new MiniElement(tag, doc);
    },
    createElementNS(ns: string, tag: string) {
      return new MiniElement(tag, doc, ns);
    },
    createTextNode(text: string) {
      return new MiniCharacterData(3, '#text', text, doc);
    },
    createComment(text: string) {
      return new MiniCharacterData(8, '#comment', text, doc);
    },
    createDocumentFragment() {
      return new MiniNode(11, '#document-fragment', doc);
    },
    addEventListener(type: string, listener: (event: any) => void, options?: boolean | { capture?: boolean }) {
      const capture = typeof options === 'boolean' ? options : Boolean(options?.capture);
      doc.listeners.push({ type, listener, capture });
    },
    removeEventListener(type: string, listener: (event: any) => void, options?: boolean | { capture?: boolean }) {
      const capture = typeof options === 'boolean' ? options : Boolean(options?.capture);
      doc.listeners = doc.listeners.filter(
        (entry: ListenerEntry) => !(entry.type === type && entry.listener === listener && entry.capture === capture)
      );
    },
  };

  doc.documentElement = new MiniElement('html', doc);
  doc.body = new MiniElement('body', doc);
  doc.documentElement.appendChild(doc.body);
  doc.activeElement = doc.body;

  const container = doc.createElement('div');
  doc.body.appendChild(container);

  const win: any = {
    document: doc,
    Node: MiniNode,
    Element: MiniElement,
    HTMLElement: MiniElement,
    HTMLIFrameElement: class HTMLIFrameElement {},
    Event: MiniEvent,
    KeyboardEvent: MiniEvent,
    MouseEvent: MiniEvent,
    addEventListener: doc.addEventListener,
    removeEventListener: doc.removeEventListener,
  };
  doc.defaultView = win;

  const pressKeyOnActiveElement = (key: 'Enter' | ' ') => {
    const active = doc.activeElement as MiniElement;
    const keydown = new MiniEvent('keydown', { key, code: key === 'Enter' ? 'Enter' : 'Space' });
    const notCanceled = active.dispatchEvent(keydown);
    if (key === 'Enter' && notCanceled && active.tagName === 'BUTTON' && !active.disabled) {
      active.click();
    }
    const keyup = new MiniEvent('keyup', { key, code: key === 'Enter' ? 'Enter' : 'Space' });
    active.dispatchEvent(keyup);
    if (key === ' ' && notCanceled && active.tagName === 'BUTTON' && !active.disabled) {
      active.click();
    }
  };

  return { doc, win, container, pressKeyOnActiveElement };
}

describe('RoadmapPage async save focus retention and repeat activation guard', () => {
  const originalGlobals = {
    window: globalThis.window,
    document: globalThis.document,
    Node: globalThis.Node,
    Element: globalThis.Element,
    HTMLElement: globalThis.HTMLElement,
    HTMLIFrameElement: globalThis.HTMLIFrameElement,
    Event: globalThis.Event,
    IS_REACT_ACT_ENVIRONMENT: (globalThis as any).IS_REACT_ACT_ENVIRONMENT,
  };

  let root: ReturnType<typeof createRoot> | null = null;

  const mountRoadmapHarness = async (initialMemory: StudentMemory) => {
    const dom = createInteractiveDomHarness();
    Object.assign(globalThis, {
      window: dom.win,
      document: dom.doc,
      Node: dom.win.Node,
      Element: dom.win.Element,
      HTMLElement: dom.win.HTMLElement,
      HTMLIFrameElement: dom.win.HTMLIFrameElement,
      Event: dom.win.Event,
    });

    const Harness = () => {
      const [memory, setMemory] = useState(initialMemory);
      return <RoadmapPage memory={memory} onUpdate={setMemory} />;
    };

    root = createRoot(dom.container);
    await act(async () => {
      root!.render(<Harness />);
    });

    return dom;
  };

  beforeEach(() => {
    mockSaveMemory.mockReset();
    (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  });

  afterEach(async () => {
    if (root) {
      await act(async () => {
        root!.unmount();
      });
      root = null;
    }
    Object.assign(globalThis, originalGlobals);
  });

  it('retains focus on the milestone button during and after Enter activation while blocking repeat saves and exposing busy/disabled semantics', async () => {
    const deferred = createDeferred<StudentMemory>();
    mockSaveMemory.mockReturnValueOnce(deferred.promise);

    const initialMemory = buildSampleMemory();
    const updatedMemory: StudentMemory = {
      ...initialMemory,
      revision: initialMemory.revision + 1,
      roadmap: initialMemory.roadmap.map((m) => (m.id === 'rm-1' ? { ...m, completed: true } : m)),
    };

    const { doc, container, pressKeyOnActiveElement } = await mountRoadmapHarness(initialMemory);

    const buttons = container.querySelectorAll('button');
    expect(buttons).toHaveLength(2);
    const firstButton = buttons[0];
    const secondButton = buttons[1];

    expect(firstButton.disabled).toBe(false);
    expect(firstButton.hasAttribute('aria-disabled')).toBe(false);
    expect(firstButton.hasAttribute('aria-busy')).toBe(false);

    firstButton.focus();
    expect(doc.activeElement).toBe(firstButton);

    // Same-tick double Enter must also only initiate one save
    await act(async () => {
      pressKeyOnActiveElement('Enter');
      pressKeyOnActiveElement('Enter');
    });

    // Save is now pending: focus must stay on the activated button (not fall to BODY)
    expect(mockSaveMemory).toHaveBeenCalledTimes(1);
    expect(doc.activeElement).toBe(firstButton);
    expect(doc.activeElement.tagName).toBe('BUTTON');
    expect(firstButton.disabled).toBe(false);
    expect(firstButton.hasAttribute('disabled')).toBe(false);
    expect(firstButton.getAttribute('aria-disabled')).toBe('true');
    expect(firstButton.getAttribute('aria-busy')).toBe('true');
    expect(firstButton.className).toContain('focus-visible:ring-2');
    expect(firstButton.className).toContain('focus-visible:outline-none');
    expect(firstButton.hasAttribute('aria-label')).toBe(false);
    expect(firstButton.hasAttribute('role')).toBe(false);
    expect(firstButton.hasAttribute('tabindex')).toBe(false);

    // Other milestone button communicates aria-disabled without unnecessary aria-busy
    expect(secondButton.disabled).toBe(false);
    expect(secondButton.getAttribute('aria-disabled')).toBe('true');
    expect(secondButton.hasAttribute('aria-busy')).toBe(false);

    const statusDuringSave = container.querySelectorAll('[role="status"]');
    expect(statusDuringSave[0]?.textContent).toBe('Saving milestone...');

    // Repeat Enter, Space, and clicks during pending save must all be blocked
    await act(async () => {
      pressKeyOnActiveElement('Enter');
      pressKeyOnActiveElement(' ');
      firstButton.click();
      secondButton.click();
    });
    expect(mockSaveMemory).toHaveBeenCalledTimes(1);
    expect(doc.activeElement).toBe(firstButton);

    // Resolve pending save and confirm focus & completion state remain intact
    await act(async () => {
      deferred.resolve(updatedMemory);
    });

    expect(doc.activeElement).toBe(firstButton);
    expect(firstButton.getAttribute('aria-pressed')).toBe('true');
    expect(firstButton.hasAttribute('aria-disabled')).toBe(false);
    expect(firstButton.hasAttribute('aria-busy')).toBe(false);
    expect(secondButton.hasAttribute('aria-disabled')).toBe(false);
    const statusAfterSave = container.querySelectorAll('[role="status"]');
    expect(statusAfterSave[0]?.textContent).toBe('Milestone progress saved.');
  });

  it('retains focus on the milestone button during Space activation, blocks repeat activation, and recovers cleanly after a save error', async () => {
    const firstAttempt = createDeferred<StudentMemory>();
    const initialMemory = buildSampleMemory();
    const savedMemory: StudentMemory = {
      ...initialMemory,
      revision: initialMemory.revision + 1,
      roadmap: initialMemory.roadmap.map((m) => (m.id === 'rm-1' ? { ...m, completed: true } : m)),
    };
    mockSaveMemory.mockReturnValueOnce(firstAttempt.promise).mockResolvedValueOnce(savedMemory);

    const { doc, container, pressKeyOnActiveElement } = await mountRoadmapHarness(initialMemory);

    const firstButton = container.querySelectorAll('button')[0];
    firstButton.focus();
    expect(doc.activeElement).toBe(firstButton);

    await act(async () => {
      pressKeyOnActiveElement(' ');
    });

    expect(mockSaveMemory).toHaveBeenCalledTimes(1);
    expect(doc.activeElement).toBe(firstButton);
    expect(firstButton.disabled).toBe(false);
    expect(firstButton.getAttribute('aria-disabled')).toBe('true');
    expect(firstButton.getAttribute('aria-busy')).toBe('true');

    await act(async () => {
      pressKeyOnActiveElement(' ');
      pressKeyOnActiveElement('Enter');
      firstButton.click();
    });
    expect(mockSaveMemory).toHaveBeenCalledTimes(1);

    await act(async () => {
      firstAttempt.reject(new Error('Save timed out'));
    });

    expect(doc.activeElement).toBe(firstButton);
    expect(firstButton.hasAttribute('aria-disabled')).toBe(false);
    expect(firstButton.hasAttribute('aria-busy')).toBe(false);
    expect(firstButton.getAttribute('aria-pressed')).toBe('false');
    expect(container.querySelectorAll('[role="alert"]')[0]?.textContent).toBe('Save timed out');

    // Subsequent Space activation works once pending save finishes
    await act(async () => {
      pressKeyOnActiveElement(' ');
    });

    expect(mockSaveMemory).toHaveBeenCalledTimes(2);
    expect(doc.activeElement).toBe(firstButton);
    expect(firstButton.getAttribute('aria-pressed')).toBe('true');
  });
});
