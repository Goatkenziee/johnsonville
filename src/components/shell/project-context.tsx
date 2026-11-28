"use client";
import * as React from "react";

const KEY = "cp.project";

interface ProjectCtx {
  /** Current project id, or null for "All work". */
  projectId: string | null;
  setProjectId: (id: string | null) => void;
}

const Ctx = React.createContext<ProjectCtx>({ projectId: null, setProjectId: () => {} });

function read(): string | null {
  try {
    return window.localStorage.getItem(KEY);
  } catch {
    return null;
  }
}

const listeners = new Set<() => void>();
function subscribe(cb: () => void) {
  listeners.add(cb);
  window.addEventListener("storage", cb);
  return () => {
    listeners.delete(cb);
    window.removeEventListener("storage", cb);
  };
}

export function ProjectProvider({ children }: { children: React.ReactNode }) {
  const projectId = React.useSyncExternalStore(subscribe, read, () => null);
  const setProjectId = React.useCallback((id: string | null) => {
    try {
      if (id) window.localStorage.setItem(KEY, id);
      else window.localStorage.removeItem(KEY);
    } catch {
      /* private mode */
    }
    for (const l of listeners) l();
  }, []);
  const value = React.useMemo(() => ({ projectId, setProjectId }), [projectId, setProjectId]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

/** The project chosen in the top bar switcher (null = all work). Composers can file new takes into it. */
export function useCurrentProject() {
  return React.useContext(Ctx);
}
