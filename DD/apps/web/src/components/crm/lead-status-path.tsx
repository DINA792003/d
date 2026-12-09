"use client";

import * as React from "react";
import { CheckCircle2 } from "lucide-react";

type StatusField = {
  fieldType: string;
  picklistValues?: { value: string; label: string; isActive?: boolean }[];
};

export function LeadStatusPath({ status, field }: { status: string; field?: StatusField }) {
  if (!field || field.fieldType !== "picklist" || !Array.isArray(field.picklistValues)) {
    return <p role="alert" className="text-sm text-destructive">Lead Status configuration is unavailable. Refresh the page or check field access.</p>;
  }
  const steps = field.picklistValues.filter((option) => option.isActive !== false);
  const current = steps.find((step) => step.value.toUpperCase() === status.toUpperCase());
  if (!current) {
    return <p role="alert" className="text-sm text-destructive">Current Lead status ({status}) is not an active Lead Status option.</p>;
  }

  return (
    <ol
      aria-label={`Lead status: ${current.label}`}
      title="Status updates automatically."
      className="flex min-w-[850px] cursor-default gap-1"
    >
      {steps.map((step, index) => {
        const isCurrent = status.toUpperCase() === step.value.toUpperCase();
        return (
          <li
            key={step.value}
            aria-current={isCurrent ? "step" : undefined}
            className={`pointer-events-none flex min-h-11 flex-1 cursor-default select-none items-center justify-center gap-2 px-3 text-center text-xs font-semibold ${
              isCurrent ? "bg-[#197ca7] text-white" : "bg-[#edf1f6] text-slate-600"
            }`}
            style={{
              clipPath: index === 0
                ? "polygon(0 0, calc(100% - 12px) 0, 100% 50%, calc(100% - 12px) 100%, 0 100%)"
                : "polygon(0 0, calc(100% - 12px) 0, 100% 50%, calc(100% - 12px) 100%, 0 100%, 12px 50%)",
            }}
          >
            {isCurrent && <CheckCircle2 aria-hidden="true" className="h-4 w-4 shrink-0" />}
            <span className="whitespace-nowrap">{step.label}</span>
          </li>
        );
      })}
    </ol>
  );
}
