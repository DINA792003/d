"use client";

import * as React from "react";
import { Zap } from "lucide-react";
import { Switch } from "@/components/ui/switch";
import { useAuth } from "@/contexts/auth-context";
import { userApi } from "@/lib/api";

export function HomeWorkMode() {
  const { user, tenant, hasPermission } = useAuth();
  const [available, setAvailable] = React.useState<boolean | null>(null);
  const [error, setError] = React.useState("");
  const [saving, setSaving] = React.useState(false);
  const requestId = React.useRef(0);
  const savingRef = React.useRef(false);

  const load = React.useCallback(async () => {
    if (!user?.id || savingRef.current) return;
    const id = ++requestId.current;
    try {
      const response = await userApi.getOwnWorkMode();
      const value = response.data.data?.workMode;
      if (typeof value !== "boolean") throw new Error("Invalid WorkMode response");
      if (id === requestId.current) {
        setAvailable(value);
        setError("");
      }
    } catch (cause) {
      console.error("Unable to load WorkMode:", cause);
      if (id === requestId.current) setError("Unable to load WorkMode.");
    }
  }, [user?.id]);

  React.useEffect(() => {
    savingRef.current = false;
    setSaving(false);
    setAvailable(null);
    setError("");
    void load();
    const timer = window.setInterval(() => void load(), 30000);
    window.addEventListener("focus", load);
    return () => {
      requestId.current += 1;
      window.clearInterval(timer);
      window.removeEventListener("focus", load);
    };
  }, [load, tenant?.id]);

  const update = async (value: boolean) => {
    if (!user?.id || savingRef.current) return;
    savingRef.current = true;
    setSaving(true);
    const id = ++requestId.current;
    try {
      const response = await userApi.setWorkMode(user.id, value);
      if (typeof response.data.data?.workMode !== "boolean") throw new Error("Invalid WorkMode update response");
      if (id === requestId.current) {
        setAvailable(response.data.data.workMode);
        setError("");
      }
    } catch (cause) {
      console.error("Unable to update WorkMode:", cause);
      if (id === requestId.current) setError("Unable to update WorkMode.");
    } finally {
      if (id === requestId.current) {
        savingRef.current = false;
        setSaving(false);
      }
    }
  };

  if (!user) return null;
  return (
    <div className="flex shrink-0 items-center gap-1.5 rounded-lg border border-sky-200 bg-white px-2 py-1">
      <Zap className="h-4 w-4 text-blue-600" aria-hidden="true" />
      <div className="text-xs">
        <p className="font-semibold text-slate-700">WorkMode</p>
        <p className="text-slate-500">{available === null ? "Loading" : available ? "Available" : "Unavailable"}</p>
      </div>
      <Switch
        aria-label="WorkMode"
        title={available === null ? "WorkMode status unavailable" : available ? "WorkMode: Available" : "WorkMode: Unavailable"}
        checked={available === true}
        disabled={available === null || saving || Boolean(error) || !hasPermission("User", "edit")}
        onCheckedChange={(value) => void update(value)}
      />
      {error && <button type="button" className="text-xs text-red-700 underline" onClick={() => void load()} aria-label={`${error} Retry`}>Retry</button>}
      {error && <span role="alert" className="sr-only">{error}</span>}
    </div>
  );
}
