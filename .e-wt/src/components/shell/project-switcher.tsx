"use client";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { Check, ChevronsUpDown } from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui";
import { api, qk } from "@/lib/api/client";
import { useCurrentProject } from "./project-context";

/** Project switcher. Hidden when the projects API isn't available. */
export function ProjectSwitcher() {
  const { projectId, setProjectId } = useCurrentProject();
  const q = useQuery({ queryKey: qk.projects, queryFn: api.projects, retry: false, staleTime: 60_000 });
  if (q.isError || !q.data) return null;
  const projects = q.data;
  const current = projects.find((p) => p.id === projectId) ?? null;

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          className="flex h-[34px] max-w-[240px] items-center gap-2 rounded-md pl-1 pr-2.5 text-[13.5px] font-semibold hover:bg-surface"
          aria-label={`Project: ${current?.name ?? "All work"}. Switch project`}
        >
          {current?.coverUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={current.coverUrl} alt="" className="hidden h-[22px] w-[38px] flex-none rounded-[2px] object-cover sm:block" />
          ) : (
            <span aria-hidden className="hidden h-[22px] w-[38px] flex-none rounded-[2px] bg-surface-2 sm:block" />
          )}
          <span className="truncate">{current?.name ?? "All work"}</span>
          <ChevronsUpDown className="size-[15px] flex-none text-subtle" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-64">
        <DropdownMenuLabel>Projects</DropdownMenuLabel>
        <DropdownMenuItem onSelect={() => setProjectId(null)}>
          <span className="flex-1">All work</span>
          {current ? null : <Check className="text-grade" />}
        </DropdownMenuItem>
        {projects.map((p) => (
          <DropdownMenuItem key={p.id} onSelect={() => setProjectId(p.id)}>
            <span className="flex-1 truncate">{p.name}</span>
            <span className="t-data text-xs text-subtle">{p.assetCount}</span>
            {p.id === current?.id ? <Check className="text-grade" /> : null}
          </DropdownMenuItem>
        ))}
        <DropdownMenuSeparator />
        <DropdownMenuItem asChild>
          <Link href="/app/library?newProject=1">New project</Link>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
