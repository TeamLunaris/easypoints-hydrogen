// Client-side test seams: the `EasyPointsProvider` wrapper factory (shared by every hook test) and
// a `fetch` stand-in for the cart-points handler.

import { afterEach, beforeEach, vi } from "vite-plus/test";

import { EasyPointsProvider } from "../client/context";

import type { EasyPointsContext } from "../client/context";
import type { ReactNode } from "react";

/** A `renderHook` wrapper that mounts `EasyPointsProvider` with the given context value. */
export function createWrapper(value: EasyPointsContext) {
  return ({ children }: { children: ReactNode }) => (
    <EasyPointsProvider {...value}>{children}</EasyPointsProvider>
  );
}

interface SentRequest {
  url: string;
  method: string;
  /** The posted form fields. */
  fields: Record<string, string>;
  signal: AbortSignal | undefined;
}

/** The stubbed `fetch`: what was sent, and a way to answer it. */
export interface CartPointsFetch {
  requests: SentRequest[];
  /** Answers the oldest unanswered request with a JSON body, or `"network"` to reject it. */
  respond: (body: unknown, status?: number) => Promise<void>;
}

/** Stubs `fetch` for every test in the file; each request stays open until `respond` answers it. */
export function setupCartPointsFetch(): CartPointsFetch {
  const stub: CartPointsFetch = { requests: [], respond: async () => {} };
  let waiting: { resolve: (r: Response) => void; reject: (e: Error) => void }[] = [];

  beforeEach(() => {
    stub.requests.length = 0;
    waiting = [];

    vi.stubGlobal(
      "fetch",
      vi.fn((url: string, init: RequestInit) => {
        const fields = Object.fromEntries(init.body as FormData) as Record<string, string>;
        const signal = init.signal ?? undefined;
        stub.requests.push({ url, method: init.method ?? "GET", fields, signal });

        return new Promise<Response>((resolve, reject) => {
          const entry = { resolve, reject };
          waiting.push(entry);
          signal?.addEventListener("abort", () => {
            waiting = waiting.filter((w) => w !== entry);
            reject(new DOMException("", "AbortError"));
          });
        });
      }),
    );
  });

  afterEach(() => vi.unstubAllGlobals());

  stub.respond = async (body, status = 200) => {
    const next = waiting.shift();
    if (!next) throw new Error("No request is waiting for a response");

    if (body === "network") next.reject(new TypeError("Failed to fetch"));
    else next.resolve(new Response(JSON.stringify(body), { status }));

    await new Promise((resolve) => setTimeout(resolve, 0));
  };

  return stub;
}
