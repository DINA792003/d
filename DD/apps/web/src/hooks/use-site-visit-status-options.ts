"use client";

import * as React from "react";
import { SITE_VISIT_STATUS_VALUES } from "@dct-crm/shared";
import { objectManagerApi } from "@/lib/api";

const defaultOptions = [
  { value: "SCHEDULED", label: "Scheduled" },
  { value: "COMPLETED", label: "Completed" },
  { value: "CANCELLED", label: "Cancelled" },
  { value: "MISSED", label: "Missed" },
  { value: "RESCHEDULED", label: "Rescheduled" },
];

export function useSiteVisitStatusOptions() {
  const [options, setOptions] = React.useState(defaultOptions);
  const [error, setError] = React.useState("");
  React.useEffect(() => {
    let active = true;
    const load = async () => {
      try {
        const response = await objectManagerApi.getObject("SiteVisit");
        const fields: unknown = response.data?.data?.fields;
        if (!Array.isArray(fields)) throw new Error("Status metadata is unavailable.");
        const field = fields.find((item) => item?.name === "status");
        if (!field || field.fieldType !== "picklist") {
          if (active) { setOptions(defaultOptions); setError(""); }
          return;
        }
        const choices: unknown = field.picklistValues;
        if (!Array.isArray(choices) || choices.length !== SITE_VISIT_STATUS_VALUES.length
          || choices.some((item) => !item || typeof item.value !== "string" || typeof item.label !== "string"
            || !item.label.trim() || !(SITE_VISIT_STATUS_VALUES as readonly string[]).includes(item.value))
          || new Set(choices.map((item) => item.value)).size !== SITE_VISIT_STATUS_VALUES.length) {
          throw new Error("Status choices are incomplete or invalid.");
        }
        if (active) {
          setOptions(choices.map(({ value, label }) => ({ value, label })));
          setError("");
        }
      } catch (cause) {
        console.error("Unable to load Site Visit status choices:", cause);
        if (active) setError("Unable to load configured Site Visit status labels.");
      }
    };
    void load();
    window.addEventListener("focus", load);
    return () => { active = false; window.removeEventListener("focus", load); };
  }, []);
  const labels = React.useMemo(() => Object.fromEntries(options.map(({ value, label }) => [value, label])), [options]);
  return { options, labels, error };
}
