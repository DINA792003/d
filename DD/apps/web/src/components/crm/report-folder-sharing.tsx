"use client";

import * as React from "react";
import { ChevronDown, ChevronRight, Search, User, Users, X } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { useToast } from "@/hooks/use-toast";

type PrincipalType = "USER" | "ROLE" | "ROLE_SUBORDINATES";
type Access = "VIEW" | "EDIT" | "MANAGE";
type Principal = { id: string; name: string; email?: string };
type Share = { id: string; principalType: string; principalId: string; name: string; email?: string; accessLevel: Access; protected: boolean; reason?: string };

const accessOptions: { value: Access; label: string }[] = [
  { value: "VIEW", label: "View" }, { value: "EDIT", label: "Edit" }, { value: "MANAGE", label: "Manage" },
];

function url(path: string, tenantId: string, params: Record<string, string> = {}) {
  const query = new URLSearchParams({ ...params, tenantId });
  return `/api/proxy/api${path}?${query.toString()}`;
}

async function request<T>(path: string, options?: RequestInit): Promise<T> {
  const response = await fetch(path, { ...options, cache: "no-store" });
  let body: { success?: boolean; data?: T; error?: string; message?: string };
  try {
    body = await response.json();
  } catch {
    throw new Error(`Request failed (${response.status})`);
  }
  if (!response.ok || !body.success) throw new Error(body.error || body.message || `Request failed (${response.status})`);
  return body.data as T;
}

export function ReportFolderSharing({ folder, onClose }: { folder: { id: string; tenantId: string; name: string }; onClose: () => void }) {
  const { toast } = useToast();
  const [type, setType] = React.useState<PrincipalType>("USER");
  const [access, setAccess] = React.useState<Access>("VIEW");
  const [query, setQuery] = React.useState("");
  const [selected, setSelected] = React.useState<Principal[]>([]);
  const [results, setResults] = React.useState<Principal[]>([]);
  const [searching, setSearching] = React.useState(false);
  const [searchError, setSearchError] = React.useState("");
  const [shares, setShares] = React.useState<Share[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState("");
  const [filter, setFilter] = React.useState("");
  const [expanded, setExpanded] = React.useState(true);
  const [saving, setSaving] = React.useState(false);

  const sharesUrl = url(`/report-folders/${encodeURIComponent(folder.id)}/shares`, folder.tenantId);
  const refresh = React.useCallback(async (signal?: AbortSignal) => {
    const data = await request<Share[]>(sharesUrl, { signal });
    setShares(data);
  }, [sharesUrl]);

  React.useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError("");
    void refresh(controller.signal).catch((err: unknown) => {
      if (!controller.signal.aborted) setError(err instanceof Error ? err.message : "Unable to load folder access");
    }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [refresh]);

  React.useEffect(() => {
    if (!query.trim()) { setResults([]); setSearching(false); setSearchError(""); return; }
    setResults([]);
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      setSearching(true);
      setSearchError("");
      const searchUrl = url("/principals/search", folder.tenantId, {
        folderId: folder.id, type: type === "USER" ? "USER" : "ROLE", q: query.trim(),
      });
      void request<Principal[]>(searchUrl, { signal: controller.signal }).then((data) => { if (!controller.signal.aborted) setResults(data); }).catch((err: unknown) => {
        if (!controller.signal.aborted) setSearchError(err instanceof Error ? err.message : "Search failed");
      }).finally(() => { if (!controller.signal.aborted) setSearching(false); });
    }, 300);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [folder.id, folder.tenantId, query, type]);

  const change = async (path: string, method: string, payload: unknown, success: string) => {
    setSaving(true);
    setError("");
    try {
      await request(path, { method, ...(payload === undefined ? {} : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) }) });
      await refresh();
      toast({ title: success });
      return true;
    } catch (err) {
      const message = err instanceof Error ? err.message : "Unable to update sharing";
      setError(message);
      toast({ title: "Unable to update sharing", description: message, variant: "destructive" });
      return false;
    } finally {
      setSaving(false);
    }
  };

  const add = async () => {
    if (!selected.length || saving) return;
    if (await change(sharesUrl, "POST", { principalType: type, principalIds: selected.map((item) => item.id), accessLevel: access }, "Folder shared")) {
      setSelected([]); setQuery(""); setResults([]);
    }
  };
  const shareUrl = (id: string) => url(`/report-folders/${encodeURIComponent(folder.id)}/shares/${encodeURIComponent(id)}`, folder.tenantId);
  const visibleShares = shares.filter((share) => `${share.name} ${share.email || ""} ${share.principalType}`.toLowerCase().includes(filter.toLowerCase()));
  const inputStyle = "h-9 w-full rounded-md border border-slate-400 bg-white px-3 text-sm text-slate-800 outline-none focus:border-[#a73030] focus:ring-1 focus:ring-[#a73030]";

  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent overlayClassName="bg-black/50" className="flex max-h-[90vh] max-w-[620px] flex-col gap-0 overflow-hidden rounded-2xl bg-white p-0">
        <div className="border-b border-slate-300 px-5 py-5 text-center">
          <DialogTitle className="text-xl font-semibold text-[#123560]">Share folder</DialogTitle>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4">
          <DialogDescription className="mb-4 text-xs text-slate-600">These sharing settings apply to all subfolders in this folder.</DialogDescription>
          <label htmlFor="folder-share-type" className="mb-1 block text-xs font-medium text-slate-800">Share With</label>
          <select id="folder-share-type" value={type} onChange={(event) => {
            setType(event.target.value as PrincipalType); setSelected([]); setQuery(""); setResults([]); setSearchError("");
          }} className={inputStyle}>
            <option value="USER">Users</option>
            <option value="ROLE">Roles</option>
            <option value="ROLE_SUBORDINATES">Role and Internal Subordinates</option>
            <option value="GROUP" disabled>Public Groups (not available)</option>
          </select>
          <div className="mt-4 grid grid-cols-[minmax(0,1fr)_145px] gap-2">
            <div className="relative">
              <label htmlFor="folder-share-names" className="mb-1 block text-xs font-medium text-slate-800">Names</label>
              <div className="relative">
                <input id="folder-share-names" value={query} onChange={(event) => setQuery(event.target.value)} placeholder={type === "USER" ? "Search Users..." : "Search Roles..."} className={`${inputStyle} pr-9`} autoComplete="off" />
                <Search className="pointer-events-none absolute right-3 top-2.5 h-4 w-4 text-slate-500" />
              </div>
              {query.trim() && <div className="absolute z-10 mt-1 max-h-40 w-full overflow-y-auto rounded-md border border-slate-200 bg-white shadow-lg" aria-live="polite">
                {searching ? <p className="px-3 py-2 text-sm text-slate-500">Searching...</p> : searchError ? <p role="alert" className="px-3 py-2 text-sm text-red-700">{searchError}</p> : results.length === 0 ? <p className="px-3 py-2 text-sm text-slate-500">No results found.</p> : results.map((item) => (
                  <button type="button" key={item.id} disabled={selected.some((choice) => choice.id === item.id)} onClick={() => { setSelected((current) => [...current, item]); setQuery(""); setResults([]); }} className="block w-full px-3 py-2 text-left text-sm hover:bg-sky-50 disabled:opacity-50">
                    <span className="block font-medium">{item.name}</span>{item.email && <span className="block text-xs text-slate-500">{item.email}</span>}
                  </button>
                ))}
              </div>}
            </div>
            <div>
              <label htmlFor="folder-share-access" className="mb-1 block text-xs font-medium text-slate-800">Access</label>
              <select id="folder-share-access" value={access} onChange={(event) => setAccess(event.target.value as Access)} className={inputStyle}>{accessOptions.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}</select>
            </div>
          </div>
          {selected.length > 0 && <div className="mt-2 flex flex-wrap gap-1">{selected.map((item) => <span key={item.id} className="inline-flex items-center gap-1 rounded-full bg-sky-50 px-2 py-1 text-xs text-sky-900">{item.name}<button type="button" aria-label={`Remove ${item.name} from selection`} onClick={() => setSelected((current) => current.filter((choice) => choice.id !== item.id))}><X className="h-3 w-3" /></button></span>)}</div>}
          <button type="button" disabled={!selected.length || saving} onClick={() => void add()} className="my-5 rounded-full border border-slate-400 px-4 py-1 text-sm font-semibold text-[#c33c3c] hover:bg-red-50 disabled:opacity-50">{saving ? "Saving..." : "Share"}</button>
          <button type="button" aria-expanded={expanded} onClick={() => setExpanded(!expanded)} className="flex w-full items-center gap-2 rounded-md bg-slate-100 px-2 py-1.5 text-left text-sm font-semibold text-[#123560]">
            {expanded ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}Who Can Access
          </button>
          {expanded && <div className="mt-2">
            <div className="relative"><Search className="absolute left-3 top-2.5 h-4 w-4 text-slate-500" /><input value={filter} onChange={(event) => setFilter(event.target.value)} aria-label="Filter folder access" className={`${inputStyle} pl-9`} /></div>
            {error && <p role="alert" className="mt-2 text-sm text-red-700">{error}</p>}
            <div className="mt-2 max-h-64 overflow-y-auto border-t border-slate-300">
              {loading ? <p className="py-4 text-center text-sm text-slate-500">Loading access...</p> : visibleShares.length === 0 ? <p className="py-4 text-center text-sm text-slate-500">No access entries found.</p> : visibleShares.map((share) => (
                <div key={share.id} className="flex items-center gap-3 border-b border-slate-300 px-2 py-2">
                  <span className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-white ${share.principalType === "USER" ? "bg-slate-500" : "bg-green-500"}`}>{share.principalType === "USER" ? <User className="h-4 w-4" /> : <Users className="h-4 w-4" />}</span>
                  <div className="min-w-0 flex-1 text-xs text-[#123560]"><p className="truncate font-semibold">{share.name}</p>{share.email && <p className="truncate">{share.email}</p>}<p className="text-slate-500">{share.principalType === "USER" ? "Users" : share.principalType === "ROLE_SUBORDINATES" ? "Role and Internal Subordinates" : share.principalType === "GROUP" ? "Public Groups" : share.principalType === "ROLE" ? "Roles" : "Public"}{share.reason ? ` · ${share.reason}` : ""}</p></div>
                  <select aria-label={`Access for ${share.name}`} value={share.accessLevel} disabled={saving || share.protected} onChange={(event) => void change(shareUrl(share.id), "PATCH", { accessLevel: event.target.value }, "Access updated")} className="rounded-md border border-slate-400 bg-white px-2 py-1 text-xs disabled:opacity-60">{accessOptions.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}</select>
                  <button type="button" disabled={saving || share.protected} aria-label={`Remove access for ${share.name}`} onClick={() => void change(shareUrl(share.id), "DELETE", undefined, "Access removed")} className="p-1 text-[#123560] disabled:opacity-30"><X className="h-4 w-4" /></button>
                </div>
              ))}
            </div>
          </div>}
        </div>
        <div className="flex justify-end border-t border-slate-300 px-4 py-3"><button type="button" onClick={onClose} className="rounded-full bg-[#d83d3d] px-5 py-2 text-sm font-semibold text-white hover:bg-[#bd3030]">Done</button></div>
      </DialogContent>
    </Dialog>
  );
}
