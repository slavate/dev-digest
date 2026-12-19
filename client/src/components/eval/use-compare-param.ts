"use client";

import { useCallback } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";

const ID = /^[A-Za-z0-9_-]{1,64}$/;

/** `?compare=<a>,<b>` → the two run ids, or null when absent or malformed (two different ids). */
export function parseComparePair(raw: string | null | undefined): [string, string] | null {
  const parts = raw?.split(",");
  if (parts?.length !== 2) return null;
  const [a, b] = parts as [string, string];
  return ID.test(a) && ID.test(b) && a !== b ? [a, b] : null;
}

/** The open Compare modal lives in the URL (AC-81); every other query param is kept. */
export function useCompareParam() {
  const router = useRouter();
  const pathname = usePathname();
  const search = useSearchParams();
  const pair = parseComparePair(search.get("compare"));

  const write = useCallback(
    (value: string | null) => {
      const params = new URLSearchParams(search.toString());
      if (value) params.set("compare", value);
      else params.delete("compare");
      // A literal comma keeps the URL as `?compare=<a>,<b>`.
      const query = params.toString().replace(/%2C/g, ",");
      router.replace(query ? `${pathname}?${query}` : pathname, { scroll: false });
    },
    [router, pathname, search],
  );

  const open = useCallback((a: string, b: string) => write(`${a},${b}`), [write]);
  const close = useCallback(() => write(null), [write]);
  return { pair, open, close };
}
