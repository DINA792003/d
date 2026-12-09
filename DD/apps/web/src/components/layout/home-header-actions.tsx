"use client";

import * as React from "react";
import { createPortal } from "react-dom";

const HomeHeaderActionsContext = React.createContext<{
  target: HTMLDivElement | null;
  setTarget: React.Dispatch<React.SetStateAction<HTMLDivElement | null>>;
} | null>(null);

export function HomeHeaderActionsProvider({ children }: { children: React.ReactNode }) {
  const [target, setTarget] = React.useState<HTMLDivElement | null>(null);
  return (
    <HomeHeaderActionsContext.Provider value={{ target, setTarget }}>
      {children}
    </HomeHeaderActionsContext.Provider>
  );
}

export function HomeHeaderActionsSlot() {
  const context = React.useContext(HomeHeaderActionsContext);
  return <div ref={context?.setTarget} className="contents" />;
}

export function HomeHeaderActions({ children }: { children: React.ReactNode }) {
  const context = React.useContext(HomeHeaderActionsContext);
  if (!context) return <div className="flex items-center gap-1.5">{children}</div>;
  return context.target ? createPortal(children, context.target) : null;
}
