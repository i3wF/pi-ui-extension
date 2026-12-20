import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { readDeepSeekApiKey } from "../deepseek/panel.ts";

process.env.PI_CODING_AGENT_DIR = mkdtempSync(join(tmpdir(), "pi-ui-extension-test-agent-"));
import { createDefaultSidebarPanels, createToolViewScrollView, SESSION_PANEL_ID, TOOL_VIEW_PANEL_ID } from "./default-panels.ts";
import { renderLayoutFrame } from "@earendil-works/pi-tui/dist/layout.js";
import { ToolViewPanel } from "../tool-view/panel.ts";

function options(): Parameters<typeof createDefaultSidebarPanels>[0] {
  return {
    getContextUsage: () => undefined,
    getModel: () => "test-model",
    getThinkingLevel: () => "off",
    getToolViewMode: () => "compact",
    getToolUsage: () => undefined,
    onSelectToolViewMode() {},
    loadSessions: async () => [],
    onSelectSession() {},
    onRenameSession() {},
    onDeleteSession() {},
    onDeleteOthers() {},
    onOpenResources() {},
  };
}

test("registers sessions without removed standalone panels", () => {
  const ids = createDefaultSidebarPanels(options()).map((panel) => panel.id);
  assert.deepEqual(ids, [SESSION_PANEL_ID, "context", TOOL_VIEW_PANEL_ID, "deepseek-balance"]);
  assert.ok(!ids.includes("activity"));
  assert.ok(ids.includes("context"));
  const context = createDefaultSidebarPanels(options()).find(panel => panel.id === "context")!;
  const sessions = createDefaultSidebarPanels(options()).find(panel => panel.id === SESSION_PANEL_ID)!;
  assert.equal(sessions.layout?.maxSize, 9);
  assert.equal(context.layout?.minSize, 10);
  assert.ok(!ids.includes("resources"));
  assert.ok(!ids.includes("mcp"));
});


test("always registers Tool View", () => {
  const ids = createDefaultSidebarPanels(options()).map((panel) => panel.id);
  assert.ok(ids.includes(TOOL_VIEW_PANEL_ID));
});

test("DeepSeek key comes from Pi auth.json, not environment or command keys", () => {
  delete process.env.DEEPSEEK_API_KEY;
  assert.equal(readDeepSeekApiKey(), undefined, "missing auth entry yields no key");
  writeFileSync(join(process.env.PI_CODING_AGENT_DIR!, "auth.json"), JSON.stringify({
    deepseek: { type: "api_key", key: "test-deepseek-key" },
  }));
  assert.equal(readDeepSeekApiKey(), "test-deepseek-key");
  writeFileSync(join(process.env.PI_CODING_AGENT_DIR!, "auth.json"), JSON.stringify({
    deepseek: { type: "api_key", key: "!secret-tool get deepseek" },
  }));
  assert.equal(readDeepSeekApiKey(), undefined);
});

test("DeepSeek balance reloads explicitly, not on ambient sidebar refresh", (t) => {
  t.mock.method(globalThis, "fetch", () => Promise.reject(new Error("should not fetch")));
  const definition = createDefaultSidebarPanels(options()).find((panel) => panel.id === "deepseek-balance")!;
  const instance = definition.create({
    tui: { requestRender() {} } as any,
    theme: { fg: (_color: string, value: string) => value } as any,
    getDesiredWidth: () => 50,
  });
  assert.equal(instance.refresh, undefined);
  assert.equal(typeof instance.reload, "function");
  instance.dispose?.();
});

test("CTX refresh timer runs only during a live run and is cleared on dispose", (t) => {
  let phase: "idle" | "running" | "settled" = "idle";
  let renderRequests = 0;
  const timers: Array<{ callback: () => void; delay: number; unref(): void }> = [];
  const cleared: unknown[] = [];
  t.mock.method(globalThis, "setInterval", (callback: () => void, delay: number) => {
    const timer = { callback, delay, unref() {} };
    timers.push(timer);
    return timer as unknown as ReturnType<typeof setInterval>;
  });
  t.mock.method(globalThis, "clearInterval", (timer: unknown) => { cleared.push(timer); });

  const context = createDefaultSidebarPanels({
    ...options(),
    getActivity: () => ({ phase }) as any,
  }).find((panel) => panel.id === "context")!;
  const instance = context.create({
    tui: { requestRender() { renderRequests++; } } as any,
    theme: { fg: (_color: string, value: string) => value } as any,
    getDesiredWidth: () => 50,
  });
  try {
    assert.equal(timers.length, 0, "idle TUI must not run the timer");
    phase = "running";
    instance.refresh?.();
    assert.equal(timers.length, 1);
    assert.equal(timers[0]!.delay, 1_000);
    instance.refresh?.();
    assert.equal(timers.length, 1, "repeat refresh must not start duplicate intervals");
    timers[0]!.callback();
    assert.equal(renderRequests, 1);

    phase = "settled";
    instance.refresh?.();
    assert.deepEqual(cleared, [timers[0]], "settling a run stops periodic renders");
    phase = "running";
    instance.refresh?.();
    assert.equal(timers.length, 2, "subsequent runs restart the timer");
  } finally {
    instance.dispose?.();
  }
  assert.deepEqual(cleared, timers, "disposing the panel clears any active timer");
});


test("keeps Tool View anchored at the top when usage rows overflow", () => {
  const tui = { addInputListener: () => () => {}, requestRender() {} } as any;
  const theme = { fg: (_color: string, text: string) => text } as any;
  const panel = new ToolViewPanel(theme, {
    tui,
    getDesiredWidth: () => 60,
    getMode: () => "compact",
    getUsage: () => ({ counts: Array.from({ length: 30 }, (_, index) => ({
      name: `tool-${index}`,
      kind: "tool" as const,
      exchange: 0,
      session: index + 1,
    })) }),
    onSelect() {},
  });
  const scroll = createToolViewScrollView(panel, theme);
  scroll.updateLayout(8, 10, () => {});
  assert.equal(scroll.scrollbar, "hidden");

  scroll.updateLayout(10, 10, () => {});
  assert.equal(scroll.scrollbar, "hidden");

  scroll.updateLayout(40, 10, () => {});
  assert.equal(scroll.scrollTop, 0);
  assert.equal(scroll.isFollowingEnd, false);
  assert.equal(scroll.scrollbar, "always");
  panel.dispose();
});

test("keeps the Tool View bottom border visible when usage rows overflow", () => {
  const tui = { addInputListener: () => () => {}, requestRender() {} } as any;
  const theme = { fg: (_color: string, text: string) => text } as any;
  const panel = new ToolViewPanel(theme, {
    tui,
    getDesiredWidth: () => 30,
    getMode: () => "compact",
    getUsage: () => ({ counts: Array.from({ length: 20 }, (_, index) => ({
      name: `tool-${index}`,
      kind: "tool" as const,
      exchange: 0,
      session: index + 1,
    })) }),
    onSelect() {},
  });
  const scroll = createToolViewScrollView(panel, theme);
  const frame = renderLayoutFrame(scroll, 30, 8, () => {});
  assert.equal(frame.lines.at(-1), "╰────────────────────────────╯");
  panel.dispose();
});
