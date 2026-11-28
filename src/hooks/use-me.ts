"use client";
import { useQuery } from "@tanstack/react-query";
import { api, qk } from "@/lib/api/client";

/** Current user, wallet balance and provider availability. */
export function useMe() {
  return useQuery({ queryKey: qk.me, queryFn: api.me, staleTime: 30_000 });
}
