
import { readStoredCredential, type Theme } from "@earendil-works/pi-coding-agent";
import {
  truncateToWidth,
  type Component,
  type TUI,
} from "@earendil-works/pi-tui";

import {
  panelBottom,
  panelContent,
  panelTop,
} from "../sidebar/panel.ts";

type BalanceInfo = {
  currency?: string;
  total_balance?: number;
  granted_balance?: number;
  topped_up_balance?: number;
};

type BalanceResponse = {
  is_available?: boolean;
  balance_infos?: BalanceInfo[];
};

type BalanceState =
  | { status: "loading" }
  | { status: "missing-key" }
  | { status: "error"; message: string }
  | {
      status: "ready";
      available: boolean;
      balances: BalanceInfo[];
    };

const REQUEST_TIMEOUT = 15_000;

/** Read the DeepSeek API key saved by Pi in auth.json; nothing is cached or logged. */
export function readDeepSeekApiKey(): string | undefined {
  const credential = readStoredCredential("deepseek");
  if (credential?.type !== "api_key" || typeof credential.key !== "string") {
    return undefined;
  }

  // shortcut: auth.json "!command" keys are not resolved; plain keys only.
  const key = credential.key.trim();
  return key && !key.startsWith("!") ? key : undefined;
}

function formatAmount(value: unknown): string {
  if (value === null || value === undefined || value === "") {
    return "?";
  }

  const amount = Number(value);

  if (!Number.isFinite(amount)) {
    return "?";
  }

  return amount.toFixed(2);
}

export class DeepSeekBalancePanel implements Component {
  private state: BalanceState = { status: "loading" };
  private disposed = false;
  private loading = false;

  constructor(
    private readonly tui: TUI,
    private readonly theme: Theme,
    private readonly getDesiredWidth: () => number,
    private readonly readApiKey: () => string | undefined = readDeepSeekApiKey,
  ) {}

  start(): void {
    void this.refresh();
  }

  async refresh(): Promise<void> {
    if (this.disposed || this.loading) return;

    const apiKey = this.readApiKey();
    if (!apiKey) {
      this.state = { status: "missing-key" };
      this.tui.requestRender();
      return;
    }

    this.loading = true;
    this.state = { status: "loading" };
    this.tui.requestRender();

    const controller = new AbortController();
    const timeout = setTimeout(
      () => controller.abort(),
      REQUEST_TIMEOUT,
    );

    try {
      const response = await fetch(
        "https://api.deepseek.com/user/balance",
        {
          method: "GET",
          headers: {
            Authorization: `Bearer ${apiKey}`,
            Accept: "application/json",
          },
          signal: controller.signal,
        },
      );

      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
      }

      const data = await response.json() as BalanceResponse;

      this.state = {
        status: "ready",
        available: data.is_available === true,
        balances: Array.isArray(data.balance_infos)
          ? data.balance_infos
          : [],
      };
    } catch (error) {
      this.state = {
        status: "error",
        message:
          error instanceof Error && error.name === "AbortError"
            ? "Request timed out"
            : error instanceof Error
              ? error.message
              : "Unknown error",
      };
    } finally {
      clearTimeout(timeout);
      this.loading = false;

      if (!this.disposed) {
        this.tui.requestRender();
      }
    }
  }

  render(width: number): string[] {
    const renderWidth = Math.max(
      1,
      Math.min(width, this.getDesiredWidth()),
    );

    const contentWidth = Math.max(1, renderWidth - 4);

    const row = (
      value: string,
      color: "dim" | "accent" | "success" | "warning" | "error" = "dim",
    ) => panelContent(this.theme, value, color, contentWidth);

    const lines: string[] = [
      panelTop(this.theme, "DEEPSEEK", renderWidth),
    ];

    switch (this.state.status) {
      case "loading":
        lines.push(row("Checking balance...", "accent"));
        break;

      case "missing-key":
        lines.push(row("API KEY NOT SET", "warning"));
        lines.push(row("Run /login for DeepSeek"));
        break;

      case "error":
        lines.push(row("BALANCE UNAVAILABLE", "error"));
        lines.push(row(this.state.message));
        break;

      case "ready":
        if (!this.state.available) {
          lines.push(row("Balance unavailable", "warning"));
        }

        if (this.state.balances.length === 0) {
          lines.push(row("No balance entries", "dim"));
        }

        for (const balance of this.state.balances) {
          lines.push(
            row(balance.currency ?? "Unknown currency", "accent"),
            row(`Total: ${formatAmount(balance.total_balance)}`, "success"),
            row(`Granted: ${formatAmount(balance.granted_balance)}`),
            row(`Topped up: ${formatAmount(balance.topped_up_balance)}`),
          );
        }
        break;
    }

    lines.push(row("Refresh: after each prompt", "dim"));
    lines.push(panelBottom(this.theme, renderWidth));

    return lines.map((line) =>
      truncateToWidth(line, renderWidth, ""),
    );
  }

  invalidate(): void {}

  dispose(): void {
    if (this.disposed) return;
      this.disposed = true;
  }
}
