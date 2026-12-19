"use client";

import { useCallback } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import type { EvalPeriod } from "@devdigest/shared";
import { parsePeriod } from "@/lib/eval";

/** The period lives in the URL (AC-75); an invalid value reads as 30. Other params (`compare`) are kept. */
export function usePeriodParam() {
  const router = useRouter();
  const pathname = usePathname();
  const search = useSearchParams();
  const period = parsePeriod(search.get("period"));

  const setPeriod = useCallback(
    (next: EvalPeriod) => {
      const params = new URLSearchParams(search.toString());
      params.set("period", next);
      // A literal comma keeps `?compare=<a>,<b>` as the Compare flow writes it.
      router.replace(`${pathname}?${params.toString().replace(/%2C/g, ",")}`, { scroll: false });
    },
    [router, pathname, search],
  );
  return { period, setPeriod };
}
