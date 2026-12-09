"use client";

import * as React from "react";
import Link from "next/link";
import { CalendarDays, Users } from "lucide-react";
import { useActiveUsers } from "@/components/crm/use-active-users";
import { useAuth } from "@/contexts/auth-context";
import { profileApi } from "@/lib/api";

const cardClass = "relative isolate flex h-full min-h-[216px] min-w-0 flex-col overflow-hidden rounded-xl border border-sky-100 bg-white p-5 shadow-sm";

export function HomeSummaryKpi({ kind, value }: { kind: "leads" | "follow-ups"; value: number | null }) {
  const isLeads = kind === "leads";
  const Icon = isLeads ? Users : CalendarDays;
  return (
    <section className={cardClass}>
      <div aria-hidden="true" className={`pointer-events-none absolute -bottom-16 -right-10 h-28 w-48 -rotate-12 rounded-full ${isLeads ? "bg-blue-100/70" : "bg-violet-100/70"}`} />
      <div className={`relative flex h-11 w-11 items-center justify-center rounded-lg ${isLeads ? "bg-blue-100 text-blue-600" : "bg-violet-100 text-violet-600"}`}>
        <Icon className="h-6 w-6" aria-hidden="true" />
      </div>
      <h2 className="relative mt-4 text-sm font-semibold text-slate-900">{isLeads ? "Total Leads" : "Scheduled Follow-ups"}</h2>
      <p className="relative mt-2 text-3xl font-bold tracking-tight text-slate-950">{value === null ? "Unavailable" : value.toLocaleString()}</p>
      <p className="relative mt-2 text-sm text-slate-500">{isLeads ? "All lead records" : "Upcoming activities"}</p>
    </section>
  );
}

export function HomePresenceCards() {
  const { isSuperAdmin, hasEffectivePermission } = useAuth();
  const canReadProfiles = isSuperAdmin || hasEffectivePermission("PROFILE_READ");
  const { payload, status } = useActiveUsers();
  const [profiles, setProfiles] = React.useState<string[] | null>(null);
  const [profileError, setProfileError] = React.useState("");

  React.useEffect(() => {
    if (!canReadProfiles) return;
    let active = true;
    const loadProfiles = async () => {
      const names: string[] = [];
      let page = 1;
      let totalPages = 1;
      do {
        const response = await profileApi.list({ limit: 100, page });
        const data = response.data.data;
        if (!Array.isArray(data)) throw new Error("Invalid profile list response");
        names.push(...data.map((profile: { name: string }) => profile.name));
        totalPages = response.data.pagination?.totalPages ?? 1;
        page += 1;
      } while (page <= totalPages);
      if (active) {
        setProfiles([...new Set(names)].sort((a, b) => a.localeCompare(b)));
        setProfileError("");
      }
    };
    void loadProfiles().catch((error) => {
      console.error("Unable to load profiles for home summary", error);
      if (active) setProfileError("Unable to load profiles.");
    });
    return () => { active = false; };
  }, [canReadProfiles]);

  const counts = new Map(payload?.byProfile.map((row) => [row.profile, row.count]) ?? []);
  const profileNames = profiles ? [...new Set([...profiles, ...counts.keys()])] : [];
  const online = payload?.onlineCount ?? 0;
  const total = payload?.totalUsers ?? 0;
  const offline = Math.max(0, total - online);
  const onlinePercent = total > 0 ? online / total * 100 : 0;
  const offlinePercent = total > 0 ? offline / total * 100 : 0;
  const live = status === "live" && payload !== null;

  return (
    <>
      <section className={cardClass}>
        <div aria-hidden="true" className="pointer-events-none absolute -bottom-16 -right-10 h-28 w-48 -rotate-12 rounded-full bg-blue-100/70" />
        <div className="relative flex h-11 w-11 items-center justify-center rounded-lg bg-emerald-100 text-emerald-600">
          <Users className="h-6 w-6" aria-hidden="true" />
        </div>
        <h2 className="relative mt-3 text-sm font-semibold text-slate-900">Profile-wise Active Users</h2>
        <div role="region" aria-label="Profile active user counts" tabIndex={0} className="relative mt-2 max-h-24 flex-1 space-y-1.5 overflow-y-auto pr-4 text-xs">
          {!canReadProfiles ? <p className="text-slate-500">Profile access required.</p>
            : profileError ? <p role="alert" className="text-red-700">{profileError}</p>
              : !profiles || !payload ? <p className="text-slate-500">Loading profiles...</p>
                : profileNames.length === 0 ? <p className="text-slate-500">No profiles found.</p>
                  : profileNames.map((name) => {
                    const count = counts.get(name) ?? 0;
                    return <div key={name} className="flex items-center gap-2">
                      <span className={`h-2 w-2 shrink-0 rounded-full ${count > 0 ? "bg-green-500" : "bg-slate-400"}`} />
                      <span className="min-w-0 flex-1 truncate" title={name}>{name}</span>
                      <span className={count > 0 ? "font-semibold text-green-700" : "text-slate-600"}>{count}</span>
                    </div>;
                  })}
        </div>
      </section>
      <section className={cardClass}>
        <div aria-hidden="true" className="pointer-events-none absolute -bottom-16 -right-10 h-28 w-48 -rotate-12 rounded-full bg-blue-100/70" />
        <div className="relative flex items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-slate-900">Active Users</h2>
          <span className={`inline-flex items-center gap-1 text-xs font-semibold ${live ? "text-green-600" : "text-slate-500"}`}>
            <span className={`h-2 w-2 rounded-full ${live ? "bg-green-500" : "bg-slate-400"}`} />
            {live ? "Live" : "Reconnecting..."}
          </span>
        </div>
        {payload ? (
          <div className="relative mt-4 flex flex-1 flex-wrap items-center justify-center gap-3">
            <div className="relative flex h-24 w-24 shrink-0 items-center justify-center rounded-full" style={{ background: `conic-gradient(#22c55e ${onlinePercent}%, #cbd5e1 0)` }} role="img" aria-label={`${online} online and ${offline} offline out of ${total} users`}>
              <div className="flex h-16 w-16 flex-col items-center justify-center rounded-full bg-white">
                <span className="text-xl font-bold text-slate-900">{total.toLocaleString()}</span>
                <span className="text-xs text-slate-500">Total</span>
              </div>
            </div>
            <div className="space-y-2 text-xs text-slate-700">
              <p><span className="mr-1 inline-block h-2 w-2 rounded-sm bg-green-500" /> Online <strong>{online.toLocaleString()} ({onlinePercent.toFixed(1)}%)</strong></p>
              <p><span className="mr-1 inline-block h-2 w-2 rounded-sm bg-slate-300" /> Offline <strong>{offline.toLocaleString()} ({offlinePercent.toFixed(1)}%)</strong></p>
            </div>
          </div>
        ) : <p className="relative mt-4 flex-1 text-sm text-slate-500">Loading user status...</p>}
        <Link href="/setup/general/users/active-sessions" className="relative mt-2 text-right text-xs font-semibold text-blue-700 hover:underline">View active sessions →</Link>
      </section>
    </>
  );
}
