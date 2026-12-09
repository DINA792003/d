"use client";

import * as React from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { ArrowLeft, Check, Save, Search, Trash2, UserRound, Users, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { useToast } from "@/hooks/use-toast";
import { companyApi, permissionApi, profileApi, profileSecurityApi } from "@/lib/api";
import { useAuth } from "@/contexts/auth-context";

type Scope = "OWN" | "TEAM" | "ALL";
type ObjectPermission = { objectId: string; canCreate: boolean; canRead: boolean; canUpdate: boolean; canDelete: boolean; viewAll: boolean; modifyAll: boolean };
type FieldPermission = { fieldId: string; canRead: boolean; canEdit: boolean };
type SecurityData = { profile: any; objects: any[]; objectPermissions: ObjectPermission[]; fieldPermissions: FieldPermission[]; permissions: any[]; permissionSets: Array<{ id: string; name: string; description?: string | null }>; permissionSetIds: string[]; recordAccess: Record<string, Scope>; sidebarAccess: string[] | null; sidebarItems: Array<{ id: string; label: string; href: string }> };

const modules = ["Lead", "Opportunity", "SiteVisit", "Quotation", "Booking", "Payment", "Project", "Unit", "Report", "Dashboard", "User", "Role"];
export default function SetupProfilesPage() {
  const searchParams = useSearchParams();
  const { toast } = useToast();
  const { isSuperAdmin, isAdmin, hasEffectivePermission } = useAuth();
  const [companies, setCompanies] = React.useState<Array<{ id: string; name: string; slug: string }>>([]);
  const [profileTenantId, setProfileTenantId] = React.useState("");
  const [profiles, setProfiles] = React.useState<any[]>([]);
  const profileLoadId = React.useRef(0);
  const [selected, setSelected] = React.useState<any>(null);
  const [security, setSecurity] = React.useState<SecurityData | null>(null);
  const [viewMode, setViewMode] = React.useState<"list" | "detail" | "edit" | "assigned-users">("list");
  const [search, setSearch] = React.useState("");
  const [loading, setLoading] = React.useState(true);
  const [loadingSecurity, setLoadingSecurity] = React.useState(false);
  const [saving, setSaving] = React.useState(false);
  const [tab, setTab] = React.useState("user-permissions");
  const [createOpen, setCreateOpen] = React.useState(false);
  const [createName, setCreateName] = React.useState("");
  const [createDescription, setCreateDescription] = React.useState("");
  const [createAdmin, setCreateAdmin] = React.useState(false);
  const [creating, setCreating] = React.useState(false);
  const [deleteDialogOpen, setDeleteDialogOpen] = React.useState(false);
  const [deleting, setDeleting] = React.useState(false);
  const [assignedUsersProfile, setAssignedUsersProfile] = React.useState<any>(null);
  const [assignedUsers, setAssignedUsers] = React.useState<any[]>([]);
  const [assignedUsersSearch, setAssignedUsersSearch] = React.useState("");
  const [assignedUserLetter, setAssignedUserLetter] = React.useState("All");
  const [assignedUsersError, setAssignedUsersError] = React.useState("");
  const [loadingAssignedUsers, setLoadingAssignedUsers] = React.useState(false);
  const assignedUsersLoadId = React.useRef(0);
  const requestedTenantId = searchParams.get("tenantId") || "";

  React.useEffect(() => {
    if (!isSuperAdmin) return;
    let active = true;
    companyApi.list({ limit: 100 })
      .then((response) => {
        const availableCompanies = (response.data.data || [])
          .filter((company: { id?: string; name?: string; slug?: string }) =>
            company.id && company.name && company.slug !== "platform",
          );
        if (active) {
          setCompanies(availableCompanies);
          setProfileTenantId((currentTenantId) =>
            availableCompanies.some((company: { id: string }) => company.id === requestedTenantId)
              ? requestedTenantId
              : availableCompanies.some((company: { id: string }) => company.id === currentTenantId)
              ? currentTenantId
              : availableCompanies[0]?.id || "",
          );
        }
      })
      .catch((error: any) => {
        if (active) {
          toast({ title: "Unable to load companies", description: error?.response?.data?.error || error.message, variant: "destructive" as any });
        }
      });
    return () => {
      active = false;
    };
  }, [isSuperAdmin, requestedTenantId, toast]);

  const loadProfiles = React.useCallback(async () => {
    const loadId = ++profileLoadId.current;
    if (isSuperAdmin && !profileTenantId) {
      setProfiles([]);
      setSelected(null);
      setSecurity(null);
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const response = await profileApi.list({
        limit: 100,
        ...(isSuperAdmin ? { tenantId: profileTenantId } : {}),
      });
      const data = response.data.data || [];
      if (loadId === profileLoadId.current) {
        setProfiles(data);
        setSelected((current: any) =>
          current ? data.find((item: any) => item.id === current.id) || null : null,
        );
      }
    } catch (error: any) {
      if (loadId === profileLoadId.current) {
        toast({ title: "Unable to load profiles", description: error?.response?.data?.error || error.message, variant: "destructive" as any });
      }
    } finally {
      if (loadId === profileLoadId.current) setLoading(false);
    }
  }, [isSuperAdmin, profileTenantId, toast]);

  React.useEffect(() => { void loadProfiles(); }, [loadProfiles]);

  React.useEffect(() => {
    if (!selected) {
      setSecurity(null);
      return;
    }
    let active = true;
    setLoadingSecurity(true);
    profileSecurityApi.get(selected.id, isSuperAdmin ? profileTenantId : undefined)
      .then((response) => {
        if (active) setSecurity(response.data.data);
      })
      .catch((error: any) => {
        if (active) {
          toast({ title: "Unable to load profile security", description: error?.response?.data?.error || error.message, variant: "destructive" as any });
        }
      })
      .finally(() => {
        if (active) setLoadingSecurity(false);
      });
    return () => {
      active = false;
    };
  }, [isSuperAdmin, profileTenantId, selected, toast]);

  const getPermissionNameForObject = (objectName: string, permissionKey: keyof ObjectPermission) => {
    const normalized = objectName.replace(/([a-z])([A-Z])/g, "$1_$2").toUpperCase();
    const map: Record<string, string> = {
      canCreate: `${normalized}_CREATE`,
      canRead: `${normalized}_READ`,
      canUpdate: `${normalized}_UPDATE`,
      canDelete: `${normalized}_DELETE`,
      viewAll: `${normalized}_VIEW_ALL`,
      modifyAll: `${normalized}_MODIFY_ALL`,
    };
    return map[permissionKey as string] || "";
  };

  const filterPermissionIdsForObjectPermissions = (permissions: any[], objectPermissions: ObjectPermission[], objects: any[]) => {
    const disabledPermissionNames = new Set<string>();
    for (const objectPermission of objectPermissions) {
      const object = objects.find((item) => item.id === objectPermission.objectId);
      if (!object) continue;
      const actionMap: Record<string, string> = {
        canCreate: getPermissionNameForObject(object.name, "canCreate"),
        canRead: getPermissionNameForObject(object.name, "canRead"),
        canUpdate: getPermissionNameForObject(object.name, "canUpdate"),
        canDelete: getPermissionNameForObject(object.name, "canDelete"),
        viewAll: getPermissionNameForObject(object.name, "viewAll"),
        modifyAll: getPermissionNameForObject(object.name, "modifyAll"),
      };
      for (const [key, permissionName] of Object.entries(actionMap)) {
        if (!permissionName) continue;
        if (!objectPermission[key as keyof ObjectPermission]) disabledPermissionNames.add(permissionName);
      }
    }

    return permissions.filter((permission) => !disabledPermissionNames.has(permission.name));
  };

  const updateObject = (objectId: string, patch: Partial<ObjectPermission>) => {
    setSecurity((current) => {
      if (!current) return current;
      const existing = current.objectPermissions.find((item) => item.objectId === objectId) || { objectId, canCreate: false, canRead: false, canUpdate: false, canDelete: false, viewAll: false, modifyAll: false };
      const next = { ...existing, ...patch };
      const filteredPermissions = filterPermissionIdsForObjectPermissions(current.permissions, [...current.objectPermissions.filter((item) => item.objectId !== objectId), next], current.objects);
      return { ...current, objectPermissions: [...current.objectPermissions.filter((item) => item.objectId !== objectId), next], permissions: filteredPermissions };
    });
  };

  const toggleSystemPermission = (permissionId: string) => {
    setSecurity((current) => {
      if (!current) return current;
      const exists = current.permissions.some((permission) => permission.id === permissionId);
      return { ...current, permissions: exists ? current.permissions.filter((permission) => permission.id !== permissionId) : [...current.permissions, allPermissions.find((permission) => permission.id === permissionId)].filter(Boolean) };
    });
  };

  const [allPermissions, setAllPermissions] = React.useState<any[]>([]);
  React.useEffect(() => { permissionApi.list({ limit: 500 }).then((response) => setAllPermissions(response.data.data || [])).catch(() => undefined); }, []);

  const save = async () => {
    if (!selected || !security) return;
    setSaving(true);
    try {
      const permissionIdsToKeep = filterPermissionIdsForObjectPermissions(security.permissions, security.objectPermissions, security.objects).map((permission) => permission.id);
      await profileSecurityApi.update(selected.id, {
        objectPermissions: security.objectPermissions,
        fieldPermissions: security.fieldPermissions,
        recordAccess: security.recordAccess,
        sidebarAccess: security.sidebarAccess ?? security.sidebarItems.map(({ id }) => id),
        permissionSetIds: security.permissionSetIds,
        permissionIds: permissionIdsToKeep,
      }, isSuperAdmin ? profileTenantId : undefined);
      toast({ title: "Profile saved", description: `${selected.name} security settings were updated.` });
      setViewMode("detail");
    } catch (error: any) {
      toast({ title: "Save failed", description: error?.response?.data?.error || error.message, variant: "destructive" as any });
    } finally { setSaving(false); }
  };

  const createProfile = async () => {
    if (!createName.trim()) {
      toast({ title: "Profile name required", description: "Enter a profile name before creating it.", variant: "destructive" as any });
      return;
    }
    if (isSuperAdmin && !profileTenantId) {
      toast({ title: "Company required", description: "Select a company before creating a profile.", variant: "destructive" as any });
      return;
    }
    setCreating(true);
    try {
      const response = await profileApi.create({
        name: createName.trim(),
        description: createDescription.trim(),
        ...(isSuperAdmin ? { isAdmin: createAdmin } : {}),
        ...(isSuperAdmin ? { tenantId: profileTenantId } : {}),
      });
      const created = response.data.data;
      setCreateOpen(false);
      setCreateName("");
      setCreateDescription("");
      setCreateAdmin(false);
      await loadProfiles();
      setSelected(created);
      setTab("user-permissions");
      setViewMode("detail");
      toast({ title: "Profile created", description: `${created.name} is now available in Setup Profiles.` });
    } catch (error: any) {
      toast({ title: "Unable to create profile", description: error?.response?.data?.error || error.message, variant: "destructive" as any });
    } finally { setCreating(false); }
  };

  const handleDeleteProfile = async () => {
    if (!selected) return;
    setDeleting(true);
    try {
      await profileApi.delete(selected.id, isSuperAdmin ? profileTenantId : undefined);
      const deletedName = selected.name;
      setDeleteDialogOpen(false);
      setSelected(null);
      setSecurity(null);
      setViewMode("list");
      await loadProfiles();
      toast({ title: "Profile deleted", description: `${deletedName} was deleted successfully.` });
    } catch (error: any) {
      toast({ title: "Unable to delete profile", description: error?.response?.data?.error || error.message, variant: "destructive" as any });
    } finally {
      setDeleting(false);
    }
  };

  const filteredProfiles = profiles.filter((profile) => `${profile.name} ${profile.description || ""}`.toLowerCase().includes(search.toLowerCase()));
  const systemPermissions = allPermissions.filter((permission) => ["SYSTEM", "USER", "ROLE", "PROFILE", "PERMISSION_SET", "REPORT", "DASHBOARD", "DATA", "TELEPHONY", "MIS_APPROVAL", "MIS_CANCELLATION", "FINANCE_APPROVAL"].includes(permission.module));
  const getDeleteBlockedReason = (profile: any) => {
    const userCount = profile?._count?.users || 0;
    return !isAdmin && !hasEffectivePermission("PROFILE_DELETE")
      ? "You do not have permission to delete profiles."
      : userCount > 0
        ? `Reassign ${userCount} assigned user${userCount === 1 ? "" : "s"} before deleting this profile.`
        : profile?.isDefault
          ? "Default profiles cannot be deleted."
          : profile?.isGlobal && !isSuperAdmin
            ? "Only a Super Admin can delete a shared profile."
            : null;
  };
  const deleteBlockedReason = getDeleteBlockedReason(selected);

  const cancelEdit = async () => {
    if (!selected) return;
    setLoadingSecurity(true);
    try {
      const response = await profileSecurityApi.get(selected.id, isSuperAdmin ? profileTenantId : undefined);
      setSecurity(response.data.data);
      setViewMode("detail");
    } catch (error: any) {
      toast({ title: "Unable to discard profile changes", description: error?.response?.data?.error || error.message, variant: "destructive" as any });
    } finally {
      setLoadingSecurity(false);
    }
  };

  const openProfile = (profile: any) => {
    setSelected(profile);
    setSecurity(null);
    setTab("user-permissions");
    setViewMode("detail");
  };

  const openAssignedUsers = async (profile: any) => {
    const loadId = ++assignedUsersLoadId.current;
    if (selected?.id !== profile.id) {
      setSelected(profile);
      setSecurity(null);
    }
    setAssignedUsersProfile(profile);
    setAssignedUsers([]);
    setAssignedUsersSearch("");
    setAssignedUserLetter("All");
    setAssignedUsersError("");
    setViewMode("assigned-users");
    setLoadingAssignedUsers(true);
    try {
      const response = await profileApi.get(profile.id, isSuperAdmin ? profileTenantId : undefined);
      if (loadId === assignedUsersLoadId.current) setAssignedUsers(response.data.data?.users || []);
    } catch (error: any) {
      if (loadId === assignedUsersLoadId.current) {
        const message = error?.response?.data?.error || error.message;
        setAssignedUsersError(message);
        toast({ title: "Unable to load assigned users", description: message, variant: "destructive" as any });
      }
    } finally {
      if (loadId === assignedUsersLoadId.current) setLoadingAssignedUsers(false);
    }
  };

  const requestDeleteProfile = (profile: any) => {
    const reason = getDeleteBlockedReason(profile);
    if (reason) {
      toast({ title: "Unable to delete profile", description: reason, variant: "destructive" as any });
      return;
    }
    setSelected(profile);
    setDeleteDialogOpen(true);
  };

  const visibleAssignedUsers = assignedUsers.filter((user) =>
    `${user.firstName || ""} ${user.lastName || ""} ${user.email || ""}`.toLowerCase().includes(assignedUsersSearch.toLowerCase())
    && (assignedUserLetter === "All"
      || (assignedUserLetter === "Other"
        ? !/^[a-z]/i.test(user.firstName || user.lastName || "")
        : (user.firstName || user.lastName || "").toLowerCase().startsWith(assignedUserLetter.toLowerCase()))),
  );

  const profileTabs = [
    { id: "user-permissions", label: "User Permissions" },
    { id: "objects", label: "Object Permissions" },
    { id: "fields", label: "Field Permissions" },
    { id: "sidebar", label: "Tabs" },
    { id: "records", label: "Record Access" },
    { id: "permission-sets", label: "Permission Sets" },
  ];

  const companySelector = isSuperAdmin && <div className="max-w-md space-y-2"><Label htmlFor="profile-company">Company</Label><select id="profile-company" className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm" value={profileTenantId} onChange={(event) => { setSelected(null); setSecurity(null); setProfiles([]); setViewMode("list"); setLoading(true); setProfileTenantId(event.target.value); }}><option value="">Select a company</option>{companies.map((company) => <option key={company.id} value={company.id}>{company.name}</option>)}</select></div>;

  const profileSummary = selected && <Card className="overflow-hidden border-[#c9c9c9] shadow-sm">
    <CardContent className="grid gap-x-8 gap-y-4 p-4 sm:grid-cols-2 lg:grid-cols-4">
      <div><Label>Profile Name</Label><p className="mt-1 font-medium">{selected.name}</p></div>
      <div><Label>Profile Type</Label><p className="mt-2"><Badge className="bg-[#2e8540] text-white hover:bg-[#2e8540]">{selected.isDefault ? "Standard" : "Custom"}</Badge></p></div>
      <div><button type="button" aria-label={`View ${selected._count?.users || 0} assigned users`} onClick={() => void openAssignedUsers(selected)} className="flex flex-col items-start text-left"><span className="text-sm font-medium text-[#181818]">Assigned Users</span><span className="mt-1 inline-flex items-center gap-2 text-[#1474b8] hover:underline"><Users className="h-4 w-4" />{selected._count?.users || 0}</span></button></div>
      <div><Label>Profile Administrator</Label><p className="mt-1">{selected.isAdmin ? "Yes" : "No"}</p></div>
      <div className="sm:col-span-2 lg:col-span-4"><Label>Description</Label><p className="mt-1 text-sm text-muted-foreground">{selected.description || "--"}</p></div>
    </CardContent>
  </Card>;

  const profileInformation = selected && <Card className="border-[#c9c9c9] shadow-sm">
    <CardHeader className="space-y-1 pb-0">
      <CardTitle className="text-base">Profile Information</CardTitle>
      <p className="text-sm text-muted-foreground">{viewMode === "edit" ? "Edit the permissions assigned to this profile." : "See the permissions enabled for this profile."}</p>
      {viewMode === "detail" && deleteBlockedReason && <p className="text-sm text-amber-700">{deleteBlockedReason}</p>}
      <div role="tablist" aria-label="Profile permissions" className="flex overflow-x-auto border-b border-[#aeb4bd] pt-3">
        {profileTabs.map(({ id, label }) => <button key={id} id={`profile-tab-${id}`} type="button" role="tab" aria-selected={tab === id} aria-controls="profile-tabpanel" onClick={() => setTab(id)} className={`shrink-0 border-b-[3px] px-3 py-3 text-sm ${tab === id ? "border-[#ed7068] font-semibold text-[#181818]" : "border-transparent text-[#444] hover:bg-gray-50"}`}>{label}</button>)}
      </div>
    </CardHeader>
    <CardContent id="profile-tabpanel" role="tabpanel" aria-labelledby={`profile-tab-${tab}`} className="pt-3">
      {loadingSecurity ? <p className="py-10 text-sm text-muted-foreground">Loading profile security...</p> : !security ? <p className="py-10 text-sm text-muted-foreground">Loading profile security...</p> : <ProfileEditor readOnly={viewMode === "detail"} tab={tab} security={security} modules={modules} systemPermissions={systemPermissions} updateObject={updateObject} toggleSystemPermission={toggleSystemPermission} setSecurity={setSecurity} />}
    </CardContent>
  </Card>;

  const assignedUsersPage = <div className="space-y-4">
    <div className="flex items-start justify-between gap-4">
      <div>
        <p className="text-sm text-muted-foreground">Setup / Profiles / {assignedUsersProfile?.name}</p>
        <h1 className="text-2xl font-normal">{assignedUsersProfile?.name || "Assigned Users"}</h1>
        <p className="mt-2 text-sm text-muted-foreground">Users assigned to this profile.</p>
      </div>
      <Button variant="outline" onClick={() => setViewMode("detail")}><ArrowLeft className="mr-2 h-4 w-4" />Back to Profile</Button>
    </div>
    {companySelector}
    <div className="flex flex-wrap justify-end gap-1 border-b border-[#aeb4bd] pb-2 text-sm">
      {["All", ..."ABCDEFGHIJKLMNOPQRSTUVWXYZ", "Other"].map((letter) => <button key={letter} type="button" aria-pressed={assignedUserLetter === letter} onClick={() => setAssignedUserLetter(letter)} className={`px-1.5 ${assignedUserLetter === letter ? "font-semibold text-[#1474b8] underline" : "text-[#444] hover:text-[#1474b8]"}`}>{letter}</button>)}
    </div>
    <Card className="overflow-hidden border-t-4 border-t-[#8189a2] border-[#d1d1d1] shadow-sm">
      <CardHeader className="flex flex-row items-center justify-between gap-3 py-3">
        <CardTitle className="text-base">Users</CardTitle>
        <span className="text-sm text-muted-foreground">{assignedUsersProfile?._count?.users ?? assignedUsers.length} users</span>
      </CardHeader>
      <CardContent className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm text-muted-foreground">Users assigned to {assignedUsersProfile?.name}</p>
          <ProfileSearchBox value={assignedUsersSearch} onChange={setAssignedUsersSearch} label="Search assigned users" placeholder="Search this list..." />
        </div>
        <div className="overflow-x-auto border border-[#d1d1d1]">
          <table className="min-w-full border-collapse text-left text-sm">
            <thead><tr><th className="bg-[#f3f3f3] px-3 py-2">Full Name</th><th className="bg-[#f3f3f3] px-3 py-2">Alias</th><th className="bg-[#f3f3f3] px-3 py-2">Username</th><th className="bg-[#f3f3f3] px-3 py-2">Role</th><th className="bg-[#f3f3f3] px-3 py-2">Active</th><th className="bg-[#f3f3f3] px-3 py-2">Profile</th></tr></thead>
            <tbody>{visibleAssignedUsers.map((user) => {
              const roles = (user.roles || []).map((assignment: any) => assignment.role?.name).filter(Boolean).join(", ");
              return <tr key={user.id} className="border-t border-[#e1e1e1] hover:bg-[#eaf5fc]">
                <td className="px-3 py-2 font-medium">{[user.firstName, user.lastName].filter(Boolean).join(" ") || "--"}</td>
                <td className="px-3 py-2">{(user.email || "").split("@")[0].slice(0, 8) || "--"}</td>
                <td className="px-3 py-2">{user.email}</td>
                <td className="px-3 py-2">{roles || "--"}</td>
                <td className="px-3 py-2">{user.isActive ? <Check className="h-4 w-4 text-[#2e8540]" aria-label="Active" /> : <X className="h-4 w-4 text-gray-400" aria-label="Inactive" />}</td>
                <td className="px-3 py-2">{assignedUsersProfile?.name}</td>
              </tr>;
            })}</tbody>
          </table>
          {loadingAssignedUsers ? <p className="p-6 text-center text-sm text-muted-foreground">Loading assigned users...</p> : assignedUsersError ? <p className="p-6 text-center text-sm text-destructive">{assignedUsersError}</p> : visibleAssignedUsers.length === 0 ? <p className="p-6 text-center text-sm text-muted-foreground">{assignedUsersSearch || assignedUserLetter !== "All" ? "No users match the selected filter." : "No users are assigned to this profile."}</p> : null}
        </div>
      </CardContent>
    </Card>
  </div>;

  return <div className="space-y-4 text-[#181818]">
    {viewMode === "list" ? <>
      <div className="flex items-start justify-between gap-4">
        <div><h1 className="text-2xl font-normal">User Profiles</h1><p className="mt-2 text-sm text-muted-foreground">Below is a list of the profiles for your organization. Click a profile name to view more detailed information.</p></div>
        <Link href={isSuperAdmin && profileTenantId ? `/setup?tenantId=${encodeURIComponent(profileTenantId)}` : "/setup"} className="text-sm text-[#1474b8] hover:underline">Setup</Link>
      </div>
      {companySelector}
      <Card className="overflow-hidden border-t-4 border-t-[#8189a2] border-[#d1d1d1] shadow-sm">
        <CardHeader className="flex flex-row items-center justify-between gap-3 py-3">
          <CardTitle className="text-base">Profile</CardTitle>
          <Button variant="outline" onClick={() => setCreateOpen(true)}>New</Button>
        </CardHeader>
        <CardContent className="space-y-3">
          <ProfileSearchBox value={search} onChange={setSearch} label="Search profiles" placeholder="Search profiles..." />
          <div className="overflow-x-auto border border-[#d1d1d1]">
            <table className="min-w-full border-collapse text-left text-sm">
              <thead><tr><th className="bg-[#f3f3f3] px-3 py-2">Action</th><th className="bg-[#f3f3f3] px-3 py-2">Name</th><th className="bg-[#f3f3f3] px-3 py-2">Assigned Users</th><th className="bg-[#f3f3f3] px-3 py-2">Custom</th></tr></thead>
              <tbody>{filteredProfiles.map((profile) => {
                const blockedReason = getDeleteBlockedReason(profile);
                return <tr key={profile.id} className="border-t border-[#e1e1e1] hover:bg-[#eaf5fc]">
                  <td className="px-3 py-2"><button type="button" disabled={deleting} title={blockedReason || "Delete profile"} onClick={() => requestDeleteProfile(profile)} className="text-[#1474b8] hover:underline disabled:cursor-not-allowed disabled:text-muted-foreground disabled:no-underline">Del</button></td>
                  <td className="px-3 py-2"><button type="button" onClick={() => openProfile(profile)} className="font-medium text-[#181818] underline decoration-[#181818] underline-offset-2 hover:text-[#1474b8]">{profile.name}</button></td>
                  <td className="px-3 py-2"><button type="button" onClick={() => void openAssignedUsers(profile)} className="text-[#1474b8] hover:underline">{profile._count?.users || 0}</button></td>
                  <td className="px-3 py-2">{profile.isDefault ? <X className="h-4 w-4 text-gray-400" aria-label="Standard profile" /> : <Check className="h-4 w-4 text-[#2e8540]" aria-label="Custom profile" />}</td>
                </tr>;
              })}</tbody>
            </table>
            {loading ? <p className="p-6 text-center text-sm text-muted-foreground">Loading profiles...</p> : filteredProfiles.length === 0 ? <p className="p-6 text-center text-sm text-muted-foreground">{search ? "No profiles match your search." : "No profiles are available."}</p> : null}
          </div>
        </CardContent>
      </Card>
    </> : viewMode === "assigned-users" ? assignedUsersPage : <>
      <div className="flex min-h-[68px] items-center justify-between gap-4 rounded-md border border-[#c9c9c9] bg-[#f3f3f3] px-4 py-3 shadow-sm">
        <div className="flex items-center gap-3">
          <span className="flex h-12 w-12 items-center justify-center rounded bg-[#ed7068] text-white"><UserRound className="h-6 w-6" /></span>
          <div><p className="text-xs font-medium uppercase tracking-wide text-[#1474b8]">Setup / Profiles / {selected?.name}</p><h1 className="text-xl font-semibold leading-6">{viewMode === "edit" ? "Edit Profile" : "Profiles"}</h1></div>
        </div>
        <div className="flex flex-wrap items-center justify-end gap-2">
          {viewMode === "detail" ? <>
            <Button variant="outline" onClick={() => { setSelected(null); setSecurity(null); setViewMode("list"); }}><ArrowLeft className="mr-2 h-4 w-4" />Profiles</Button>
            <Button onClick={() => setViewMode("edit")}>Edit</Button>
          </> : <>
            <Button variant="outline" onClick={() => void cancelEdit()} disabled={loadingSecurity || saving}>Cancel</Button>
            <Button onClick={save} disabled={!security || saving || loadingSecurity}><Save className="mr-2 h-4 w-4" />{saving ? "Saving..." : "Save"}</Button>
          </>}
        </div>
      </div>
      {companySelector}
      {profileSummary}
      {profileInformation}
    </>}
    <Dialog open={createOpen} onOpenChange={setCreateOpen}><DialogContent><DialogHeader><DialogTitle>Create Setup Profile</DialogTitle></DialogHeader><div className="grid gap-4 py-3"><div><Label htmlFor="setup-profile-name">Profile name</Label><Input id="setup-profile-name" value={createName} onChange={(event) => setCreateName(event.target.value)} placeholder="Sales Executive" /></div><div><Label htmlFor="setup-profile-description">Description</Label><Input id="setup-profile-description" value={createDescription} onChange={(event) => setCreateDescription(event.target.value)} placeholder="Own leads and site visits" /></div>{isSuperAdmin && <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={createAdmin} onChange={(event) => setCreateAdmin(event.target.checked)} /> Profile administrator</label>}</div><DialogFooter><Button variant="outline" onClick={() => setCreateOpen(false)}>Cancel</Button><Button onClick={createProfile} disabled={creating || (isSuperAdmin && !profileTenantId)}>{creating ? "Creating..." : "Create Profile"}</Button></DialogFooter></DialogContent></Dialog>
    <AlertDialog open={deleteDialogOpen} onOpenChange={(open) => { if (!deleting) setDeleteDialogOpen(open); }}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Delete profile?</AlertDialogTitle>
          <AlertDialogDescription>
            This will permanently delete <strong>{selected?.name}</strong>. This action cannot be undone.
            Profiles assigned to users cannot be deleted; reassign those users first.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={deleting}>Cancel</AlertDialogCancel>
          <AlertDialogAction
            onClick={(event) => { event.preventDefault(); void handleDeleteProfile(); }}
            disabled={deleting}
            className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
          >
            {deleting ? "Deleting..." : "Delete profile"}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  </div>;
}

function ProfileEditor({ readOnly, tab, security, modules, systemPermissions, updateObject, toggleSystemPermission, setSecurity }: { readOnly: boolean; tab: string; security: SecurityData; modules: string[]; systemPermissions: any[]; updateObject: (id: string, patch: Partial<ObjectPermission>) => void; toggleSystemPermission: (id: string) => void; setSecurity: React.Dispatch<React.SetStateAction<SecurityData | null>> }) {
  const sidebarAccess = security.sidebarAccess ?? security.sidebarItems.map(({ id }) => id);
  const [objectSearch, setObjectSearch] = React.useState("");
  const [fieldSearch, setFieldSearch] = React.useState("");
  const [permissionSearch, setPermissionSearch] = React.useState("");
  const [selectedObjectId, setSelectedObjectId] = React.useState(security.objects[0]?.id || "");
  React.useEffect(() => {
    if (!security.objects.some((object) => object.id === selectedObjectId)) {
      setSelectedObjectId(security.objects[0]?.id || "");
    }
  }, [security.objects, selectedObjectId]);
  const selectedObject = security.objects.find((object) => object.id === selectedObjectId) || security.objects[0];
  const visibleObjects = security.objects.filter((object) => `${object.label} ${object.name}`.toLowerCase().includes(objectSearch.toLowerCase()));
  const objectPermissionFor = (objectId: string): ObjectPermission => security.objectPermissions.find((item) => item.objectId === objectId) || { objectId, canCreate: false, canRead: false, canUpdate: false, canDelete: false, viewAll: false, modifyAll: false };
  const visiblePermissions = systemPermissions.filter((permission) => `${permission.label} ${permission.name} ${permission.description || ""}`.toLowerCase().includes(permissionSearch.toLowerCase()));
  const visibleFields = (selectedObject?.fields || []).filter((field: any) => `${field.label} ${field.name}`.toLowerCase().includes(fieldSearch.toLowerCase()));
  const fieldPermissionById = new Map(security.fieldPermissions.map((item) => [item.fieldId, item]));
  const visibleReadCount = visibleFields.filter((field: any) => fieldPermissionById.get(field.id)?.canRead).length;
  const visibleEditCount = visibleFields.filter((field: any) => fieldPermissionById.get(field.id)?.canEdit).length;
  // Salesforce rule: edit access includes read access; no read access means no edit access.
  const applyFieldAccess = (fieldIds: string[], key: "canRead" | "canEdit", value: boolean) => setSecurity((current) => {
    if (!current) return current;
    const ids = new Set(fieldIds);
    const existing = new Map(current.fieldPermissions.map((item) => [item.fieldId, item]));
    const changed = fieldIds.map((fieldId) => {
      const next: FieldPermission = { ...(existing.get(fieldId) || { fieldId, canRead: false, canEdit: false }), [key]: value };
      if (key === "canEdit" && value) next.canRead = true;
      if (key === "canRead" && !value) next.canEdit = false;
      return next;
    });
    return { ...current, fieldPermissions: [...current.fieldPermissions.filter((item) => !ids.has(item.fieldId)), ...changed] };
  });

  const tableClass = "min-w-full border-collapse text-left text-sm";
  const headerClass = "border-b border-[#c6c6c6] bg-[#f3f3f3] px-3 py-2 font-semibold text-[#444]";
  const cellClass = "border-b border-[#dedede] px-3 py-2";
  if (tab === "objects") return <div className="space-y-3">
    <div className="flex flex-wrap items-center justify-between gap-3"><p className="text-sm text-muted-foreground">{visibleObjects.length} {visibleObjects.length === 1 ? "object" : "objects"}</p><ProfileSearchBox value={objectSearch} onChange={setObjectSearch} label="Search object permissions" placeholder="Search this list..." /></div>
    <div className="overflow-x-auto rounded-md border border-[#c9c9c9]"><table className={tableClass}>
      <thead><tr><th className={headerClass}>Object</th><th className={headerClass}>API Name</th>{OBJECT_ACCESS_COLUMNS.map(([label, key]) => <th key={key} className={`${headerClass} text-center`}><FieldAccessHeaderCheckbox label={label} checkedCount={visibleObjects.filter((object) => Boolean(objectPermissionFor(object.id)[key])).length} total={visibleObjects.length} disabled={readOnly} onChange={(checked) => visibleObjects.forEach((object) => updateObject(object.id, objectAccessPatch(key, checked)))} /></th>)}</tr></thead>
      <tbody>{visibleObjects.map((object) => {
        const permission = security.objectPermissions.find((item) => item.objectId === object.id) || { objectId: object.id, canCreate: false, canRead: false, canUpdate: false, canDelete: false, viewAll: false, modifyAll: false };
        const actions: Array<[string, keyof ObjectPermission]> = [["Read", "canRead"], ["Create", "canCreate"], ["Edit", "canUpdate"], ["Delete", "canDelete"], ["View All Records", "viewAll"], ["Modify All Records", "modifyAll"]];
        return <tr key={object.id} className="hover:bg-[#f8f8f8]"><td className={`${cellClass} font-medium`}>{object.label}</td><td className={`${cellClass} text-muted-foreground`}>{object.name}</td>{actions.map(([label, key]) => <td key={key} className={`${cellClass} text-center`}><input type="checkbox" aria-label={`${label} permission for ${object.label}`} checked={permission[key]} disabled={readOnly} onChange={(event) => updateObject(object.id, objectAccessPatch(key, event.target.checked))} /></td>)}</tr>;
      })}</tbody>
    </table>{visibleObjects.length === 0 && <p className="p-6 text-center text-sm text-muted-foreground">No objects match your search.</p>}</div>
  </div>;

  if (tab === "fields") return <div className="space-y-3">
    <p className="text-sm text-muted-foreground">Only fields with configurable access are listed. Changes apply when you save the profile.</p>
    <div className="flex flex-wrap items-center justify-between gap-3">
      <select aria-label="Select object for field permissions" value={selectedObject?.id || ""} onChange={(event) => { setSelectedObjectId(event.target.value); setFieldSearch(""); }} className="h-9 min-w-56 rounded-md border border-input bg-background px-3 text-sm">
        {security.objects.map((object) => <option key={object.id} value={object.id}>{object.label} ({object.name})</option>)}
      </select>
      <span className="text-sm text-muted-foreground">{visibleFields.length} {visibleFields.length === 1 ? "field" : "fields"}</span>
      <ProfileSearchBox value={fieldSearch} onChange={setFieldSearch} label="Search field permissions" placeholder="Search this list..." />
    </div>
    <div className="overflow-x-auto rounded-md border border-[#c9c9c9]"><table className={tableClass}>
      <thead><tr><th className={headerClass}>Field Name</th><th className={headerClass}>Field API Name</th><th className={`${headerClass} text-center`}><FieldAccessHeaderCheckbox label="Read Access" checkedCount={visibleReadCount} total={visibleFields.length} disabled={readOnly} onChange={(checked) => applyFieldAccess(visibleFields.map((field: any) => field.id), "canRead", checked)} /></th><th className={`${headerClass} text-center`}><FieldAccessHeaderCheckbox label="Edit Access" checkedCount={visibleEditCount} total={visibleFields.length} disabled={readOnly} onChange={(checked) => applyFieldAccess(visibleFields.map((field: any) => field.id), "canEdit", checked)} /></th></tr></thead>
      <tbody>{visibleFields.map((field: any) => {
        const permission = fieldPermissionById.get(field.id);
        return <tr key={field.id} className="hover:bg-[#f8f8f8]"><td className={`${cellClass} font-medium`}>{field.label}</td><td className={`${cellClass} text-muted-foreground`}>{field.name}</td><td className={`${cellClass} text-center`}><input type="checkbox" aria-label={`Read access for ${field.label}`} checked={permission?.canRead || false} disabled={readOnly} onChange={(event) => applyFieldAccess([field.id], "canRead", event.target.checked)} /></td><td className={`${cellClass} text-center`}><input type="checkbox" aria-label={`Edit access for ${field.label}`} checked={permission?.canEdit || false} disabled={readOnly} onChange={(event) => applyFieldAccess([field.id], "canEdit", event.target.checked)} /></td></tr>;
      })}</tbody>
    </table>{visibleFields.length === 0 && <p className="p-6 text-center text-sm text-muted-foreground">No fields match your search.</p>}</div>
  </div>;

  if (tab === "user-permissions") {
    const permissions = visiblePermissions;
    return <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3"><p className="text-sm text-muted-foreground">{permissions.length} {permissions.length === 1 ? "item" : "items"}</p><ProfileSearchBox value={permissionSearch} onChange={setPermissionSearch} label="Search user permissions" placeholder="Search this list..." /></div>
      <div className="overflow-x-auto rounded-md border border-[#c9c9c9]"><table className={tableClass}>
        <thead><tr><th className={headerClass}>Label</th><th className={headerClass}>API Name</th><th className={headerClass}>Description</th><th className={headerClass}>Enabled</th></tr></thead>
        <tbody>{permissions.map((permission) => <tr key={permission.id} className="hover:bg-[#f8f8f8]"><td className={`${cellClass} font-medium`}>{permission.label}</td><td className={`${cellClass} text-muted-foreground`}>{permission.name}</td><td className={cellClass}>{permission.description || `${permission.module} / ${permission.action}`}</td><td className={`${cellClass} text-center`}><input type="checkbox" aria-label={`${permission.label} permission`} checked={security.permissions.some((item) => item.id === permission.id)} disabled={readOnly} onChange={() => toggleSystemPermission(permission.id)} /></td></tr>)}</tbody>
      </table>{permissions.length === 0 && <p className="p-6 text-center text-sm text-muted-foreground">No permissions match your search.</p>}</div>
    </div>;
  }

  if (tab === "records") return <div className="overflow-x-auto rounded-md border border-[#c9c9c9]"><table className={tableClass}>
    <thead><tr><th className={headerClass}>Module</th><th className={headerClass}>Record Access</th></tr></thead>
    <tbody>{modules.map((module) => <tr key={module}><td className={`${cellClass} font-medium`}>{module}</td><td className={cellClass}><select aria-label={`${module} record access`} value={security.recordAccess[module] || "OWN"} disabled={readOnly} onChange={(event) => setSecurity((current) => current ? { ...current, recordAccess: { ...current.recordAccess, [module]: event.target.value as Scope } } : current)} className="h-9 rounded-md border bg-background px-3 text-sm"><option value="OWN">Own records</option><option value="TEAM">Team records</option><option value="ALL">All records</option></select></td></tr>)}</tbody>
  </table></div>;

  if (tab === "permission-sets") return <div className="space-y-3">
    <p className="text-sm text-muted-foreground">All active users assigned to this profile inherit the selected Permission Sets.</p>
    <div className="overflow-x-auto rounded-md border border-[#c9c9c9]"><table className={tableClass}>
      <thead><tr><th className={headerClass}>Permission Set</th><th className={headerClass}>Description</th><th className={headerClass}>Assigned</th></tr></thead>
      <tbody>{security.permissionSets.map((permissionSet) => <tr key={permissionSet.id} className="hover:bg-[#f8f8f8]"><td className={`${cellClass} font-medium`}>{permissionSet.name}</td><td className={cellClass}>{permissionSet.description || "--"}</td><td className={`${cellClass} text-center`}><input type="checkbox" checked={security.permissionSetIds.includes(permissionSet.id)} disabled={readOnly} aria-label={`Assign ${permissionSet.name} to this profile`} onChange={(event) => setSecurity((current) => {
        if (!current) return current;
        const permissionSetIds = event.target.checked ? [...new Set([...current.permissionSetIds, permissionSet.id])] : current.permissionSetIds.filter((id) => id !== permissionSet.id);
        return { ...current, permissionSetIds };
      })} /></td></tr>)}</tbody>
    </table>{security.permissionSets.length === 0 && <p className="p-6 text-center text-sm text-muted-foreground">No active Permission Sets are available for this company. Create one in Permission Sets first.</p>}</div>
  </div>;

  return <div className="overflow-x-auto rounded-md border border-[#c9c9c9]"><table className={tableClass}>
    <thead><tr><th className={headerClass}>Tab Label</th><th className={headerClass}>API Name</th><th className={headerClass}>Available</th><th className={headerClass}>Visible</th></tr></thead>
    <tbody>{security.sidebarItems.map((item) => {
      const available = !item.id.startsWith("object:") || security.objects.some((object) => `object:${object.name}` === item.id && object.isAvailableInNavigation);
      const required = item.id === "home" || (security.profile.isAdmin && item.id === "setup");
      return <tr key={item.id} className="hover:bg-[#f8f8f8]"><td className={`${cellClass} font-medium`}>{item.label}</td><td className={`${cellClass} text-muted-foreground`}>{item.id.startsWith("object:") ? item.id.slice("object:".length) : `standard-${item.id}`}</td><td className={cellClass}>{available ? "Yes" : "No"}</td><td className={cellClass}><input type="checkbox" checked={sidebarAccess.includes(item.id)} disabled={required || readOnly} aria-label={`Visible tab: ${item.label}`} onChange={(event) => setSecurity((current) => {
        if (!current) return current;
        const currentAccess = current.sidebarAccess ?? current.sidebarItems.map(({ id }) => id);
        const nextAccess = event.target.checked ? [...currentAccess, item.id] : currentAccess.filter((id) => id !== item.id);
        return { ...current, sidebarAccess: nextAccess };
      })} />{required && <span className="ml-2 text-xs text-muted-foreground">Required</span>}</td></tr>;
    })}</tbody>
  </table></div>;
}

type ObjectAccessKey = Exclude<keyof ObjectPermission, "objectId">;
const OBJECT_ACCESS_COLUMNS: Array<[string, ObjectAccessKey]> = [["Read", "canRead"], ["Create", "canCreate"], ["Edit", "canUpdate"], ["Delete", "canDelete"], ["View All Records", "viewAll"], ["Modify All Records", "modifyAll"]];
const OBJECT_ACCESS_REQUIRES: Record<ObjectAccessKey, ObjectAccessKey[]> = {
  canRead: [],
  canCreate: ["canRead"],
  canUpdate: ["canRead"],
  canDelete: ["canRead", "canUpdate"],
  viewAll: ["canRead"],
  modifyAll: ["canRead", "canUpdate", "canDelete", "viewAll"],
};

// Salesforce rules: ticking a permission also ticks what it needs; unticking one clears what needs it.
function objectAccessPatch(key: keyof ObjectPermission, value: boolean): Partial<ObjectPermission> {
  if (key === "objectId") return {};
  const patch: Partial<ObjectPermission> = { [key]: value };
  if (value) {
    for (const required of OBJECT_ACCESS_REQUIRES[key]) patch[required] = true;
  } else {
    for (const [other, requires] of Object.entries(OBJECT_ACCESS_REQUIRES) as Array<[ObjectAccessKey, ObjectAccessKey[]]>) {
      if (requires.includes(key)) patch[other] = false;
    }
  }
  return patch;
}

function FieldAccessHeaderCheckbox({ label, checkedCount, total, disabled, onChange }: { label: string; checkedCount: number; total: number; disabled: boolean; onChange: (checked: boolean) => void }) {
  const ref = React.useRef<HTMLInputElement>(null);
  React.useEffect(() => {
    if (ref.current) ref.current.indeterminate = checkedCount > 0 && checkedCount < total;
  }, [checkedCount, total]);
  return <label className="inline-flex cursor-pointer items-center justify-center gap-2"><input ref={ref} type="checkbox" aria-label={`${label} for all listed rows`} checked={total > 0 && checkedCount === total} disabled={disabled || total === 0} onChange={(event) => onChange(event.target.checked)} />{label}</label>;
}

function ProfileSearchBox({ value, onChange, label, placeholder }: { value: string; onChange: (value: string) => void; label: string; placeholder: string }) {
  return <div className="relative w-full sm:max-w-xs"><Search className="absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" /><Input value={value} onChange={(event) => onChange(event.target.value)} aria-label={label} placeholder={placeholder} className="h-9 pl-9" /></div>;
}
