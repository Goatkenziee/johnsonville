"use client";
import dynamic from "next/dynamic";

/* Heavy, below-the-fold sections load as separate chunks (still server-rendered) so the hero stays light. */
export const Story = dynamic(() => import("./story"));
export const Conversation = dynamic(() => import("./conversation"));
export const Lineup = dynamic(() => import("./lineup"));
export const Styles = dynamic(() => import("./styles"));
export const Constellation = dynamic(() => import("./constellation"));
export const Numbers = dynamic(() => import("./numbers"));
