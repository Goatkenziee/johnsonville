"use client";
import { useQuery } from "@tanstack/react-query";
import { api, qk } from "@/lib/api/client";
import { RUNNING_PRODUCTION } from "./nav";

/**
 * Productions for the shell (tally, job tray, home). The Director API may not be live yet:
 * errors resolve to an empty list so the shell never breaks.
 */
export function useProductionsSafe() {
  return useQuery({
    queryKey: [...qk.productions, "shell"],
    queryFn: async () => {
      try {
        return (await api.productions()).items;
      } catch {
        return [];
      }
    },
    staleTime: 15_000,
    refetchInterval: 60_000,
  });
}

export function useRunningProductions() {
  const q = useProductionsSafe();
  const items = q.data ?? [];
  return {
    ...q,
    running: items.filter((p) => RUNNING_PRODUCTION.has(p.status)),
    onAir: items.filter((p) => p.streamStatus === "live"),
  };
}

/** Queued and running generations for the job tray. */
export function useDevelopingGenerations() {
  const q = useQuery({
    queryKey: qk.generations({ tray: true }),
    queryFn: () => api.listGenerations({ limit: 40 }),
    staleTime: 5_000,
  });
  const items = (q.data?.items ?? []).filter((g) => g.status === "queued" || g.status === "running");
  return { ...q, developing: items };
}
