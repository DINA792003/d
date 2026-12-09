"use client";

import * as React from "react";
import Link from "next/link";
import { ArrowDown, ArrowLeft, ArrowUp, Plus, Star, Trash2 } from "lucide-react";
import {
  PAYMENT_PLAN_MAX_MILESTONES,
  isPaymentPlanTotalExact,
  paymentPlanTotal,
  quotationScheduleAmounts,
  validatePaymentPlan,
} from "@dct-crm/shared";
import { paymentPlanApi } from "@/lib/api";
import { useAuth } from "@/contexts/auth-context";
import { useToast } from "@/hooks/use-toast";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";

interface Milestone {
  key: string;
  name: string;
  percentage: string;
  dueDays: string;
  description: string;
  raiseDemandEnabled: boolean;
  corpusFundAtHandover: boolean;
}

interface PlanRecord {
  id: string;
  name: string;
  description?: string | null;
  bookingAdvanceAmount?: number | null;
  corpusFundAmount?: number | null;
  corpusFundGstApplicable?: boolean;
  isActive: boolean;
  isDefault: boolean;
  availableInQuotations: boolean;
  quotationCount?: number;
  milestones: Array<{ name: string; percentage: number; dueDays: number | null; dueText?: string | null; description?: string | null; raiseDemandEnabled?: boolean; corpusFundAtHandover?: boolean }>;
}

interface PlanDraft {
  id?: string;
  name: string;
  description: string;
  bookingAdvanceAmount: string;
  corpusFundAmount: string;
  corpusFundGstApplicable: boolean;
  isActive: boolean;
  isDefault: boolean;
  availableInQuotations: boolean;
  milestones: Milestone[];
}

const SAMPLE_AMOUNT = 5000000;
const formatInr = (amount: number) =>
  new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", minimumFractionDigits: 0, maximumFractionDigits: 2 }).format(amount);

let milestoneCounter = 0;
const newMilestone = (partial: Partial<Milestone> = {}): Milestone => ({
  key: `m${++milestoneCounter}`,
  name: "",
  percentage: "",
  dueDays: "0",
  description: "",
  raiseDemandEnabled: false,
  corpusFundAtHandover: false,
  ...partial,
});

const emptyDraft = (): PlanDraft => ({
  name: "",
  description: "",
  bookingAdvanceAmount: "",
  corpusFundAmount: "",
  corpusFundGstApplicable: false,
  isActive: false,
  isDefault: false,
  availableInQuotations: true,
  milestones: [newMilestone()],
});

const draftFromPlan = (plan: PlanRecord): PlanDraft => ({
  id: plan.id,
  name: plan.name,
  description: plan.description ?? "",
  bookingAdvanceAmount: plan.bookingAdvanceAmount == null ? "" : String(plan.bookingAdvanceAmount),
  corpusFundAmount: plan.corpusFundAmount == null ? "" : String(plan.corpusFundAmount),
  corpusFundGstApplicable: plan.corpusFundGstApplicable === true,
  isActive: plan.isActive,
  isDefault: plan.isDefault,
  availableInQuotations: plan.availableInQuotations,
  milestones: plan.milestones.map((milestone) => newMilestone({
    name: milestone.name,
    percentage: String(milestone.percentage),
    dueDays: milestone.dueText || (milestone.dueDays == null ? "" : String(milestone.dueDays)),
    description: milestone.description ?? "",
    raiseDemandEnabled: milestone.raiseDemandEnabled === true,
    corpusFundAtHandover: milestone.corpusFundAtHandover === true,
  })),
});

const toPayload = (draft: PlanDraft) => ({
  name: draft.name.trim(),
  description: draft.description.trim() || null,
  bookingAdvanceAmount: draft.bookingAdvanceAmount.trim() === "" ? null : Number(draft.bookingAdvanceAmount),
  corpusFundAmount: draft.corpusFundAmount.trim() === "" ? null : Number(draft.corpusFundAmount),
  corpusFundGstApplicable: draft.corpusFundGstApplicable,
  isActive: draft.isActive,
  isDefault: draft.isDefault,
  availableInQuotations: draft.availableInQuotations,
  milestones: draft.milestones.map((milestone) => ({
    name: milestone.name.trim(),
    percentage: milestone.percentage.trim() === "" ? Number.NaN : Number(milestone.percentage),
    dueDays: milestone.dueDays.trim() === "" ? Number.NaN : Number.isNaN(Number(milestone.dueDays)) ? null : Number(milestone.dueDays),
    dueText: milestone.dueDays.trim() !== "" && Number.isNaN(Number(milestone.dueDays)) ? milestone.dueDays.trim() : null,
    description: milestone.description.trim() || null,
    raiseDemandEnabled: milestone.raiseDemandEnabled,
    corpusFundAtHandover: milestone.corpusFundAtHandover,
  })),
});

function PlanPreview({
  milestones,
  bookingAdvanceAmount,
  corpusFundAmount,
}: {
  milestones: Array<{ name: string; percentage: number }>;
  bookingAdvanceAmount?: number | null;
  corpusFundAmount?: number | null;
}) {
  const valid = milestones.filter((milestone) => Number.isFinite(milestone.percentage));
  const advance = bookingAdvanceAmount ?? 0;
  const remaining = Math.max(0, Math.round((SAMPLE_AMOUNT - advance) * 100) / 100);
  const amounts = quotationScheduleAmounts(remaining, valid.map((milestone) => milestone.percentage));
  const total = paymentPlanTotal(valid);
  const milestoneTotal = amounts.reduce((sum, amount) => sum + amount, 0);
  return (
    <div className="rounded-lg border bg-slate-50 p-3 text-sm">
      <p className="mb-2 text-xs font-medium text-slate-500">Non-Villa example total · {formatInr(SAMPLE_AMOUNT)}</p>
      <div className="mb-2 flex justify-between text-xs text-slate-600">
        <span>Booking Advance</span>
        <span>{formatInr(advance)}</span>
      </div>
      <div className="mb-2 flex justify-between text-xs text-slate-600">
        <span>Remaining for milestones</span>
        <span>{formatInr(remaining)}</span>
      </div>
      <ul className="space-y-1">
        {valid.map((milestone, index) => (
          <li key={index} className="flex justify-between gap-4">
            <span>{milestone.name || `Milestone ${index + 1}`} · {milestone.percentage}%</span>
            <span className="font-medium">{formatInr(amounts[index])}</span>
          </li>
        ))}
      </ul>
      <div className={`mt-2 flex justify-between border-t pt-2 font-semibold ${isPaymentPlanTotalExact(valid) ? "text-emerald-700" : "text-rose-600"}`}>
        <span>Milestones · {total}%</span>
        <span>{formatInr(milestoneTotal)}</span>
      </div>
      <div className="mt-1 flex justify-between font-semibold text-slate-900">
        <span>Total Payment Plan Amount</span>
        <span>{formatInr(advance + milestoneTotal)}</span>
      </div>
      <div className="mt-1 flex justify-between border-t pt-2 font-semibold text-slate-900">
        <span>Corpus Fund Amount</span>
        <span>{corpusFundAmount == null ? "Not set" : formatInr(corpusFundAmount)}</span>
      </div>
    </div>
  );
}

export default function PaymentPlansPage() {
  const { toast } = useToast();
  const { isAdmin, isSuperAdmin } = useAuth();
  const [plans, setPlans] = React.useState<PlanRecord[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [draft, setDraft] = React.useState<PlanDraft | null>(null);
  const [saving, setSaving] = React.useState(false);
  const [formError, setFormError] = React.useState("");

  const load = React.useCallback(async () => {
    try {
      setLoading(true);
      const response = await paymentPlanApi.list();
      setPlans(Array.isArray(response.data.data) ? response.data.data : []);
    } catch (error: any) {
      toast({ title: "Unable to load payment plans", description: error?.response?.data?.error || "Try again.", variant: "destructive" as any });
    } finally {
      setLoading(false);
    }
  }, [toast]);

  React.useEffect(() => { void load(); }, [load]);

  const updateMilestone = (key: string, patch: Partial<Milestone>) =>
    setDraft((current) => current && ({
      ...current,
      milestones: current.milestones.map((milestone) => milestone.key === key ? { ...milestone, ...patch } : milestone),
    }));

  const moveMilestone = (index: number, direction: -1 | 1) =>
    setDraft((current) => {
      if (!current) return current;
      const target = index + direction;
      if (target < 0 || target >= current.milestones.length) return current;
      const milestones = [...current.milestones];
      [milestones[index], milestones[target]] = [milestones[target], milestones[index]];
      return { ...current, milestones };
    });

  const save = async () => {
    if (!draft) return;
    const payload = toPayload(draft);
    const errors = validatePaymentPlan(payload);
    if (errors.length > 0) {
      setFormError(errors[0]);
      return;
    }
    try {
      setSaving(true);
      setFormError("");
      if (draft.id) await paymentPlanApi.update(draft.id, payload);
      else await paymentPlanApi.create(payload);
      toast({ title: draft.id ? "Payment plan updated" : "Payment plan created" });
      setDraft(null);
      await load();
    } catch (error: any) {
      setFormError(error?.response?.data?.error || "Unable to save the payment plan.");
    } finally {
      setSaving(false);
    }
  };

  const saveFlags = async (plan: PlanRecord, patch: Partial<Pick<PlanRecord, "isActive" | "isDefault" | "availableInQuotations">>) => {
    const next = { ...plan, ...patch };
    if (!next.isActive || !next.availableInQuotations) next.isDefault = false;
    try {
      await paymentPlanApi.update(plan.id, {
        name: next.name,
        description: next.description ?? null,
        bookingAdvanceAmount: next.bookingAdvanceAmount ?? null,
        corpusFundAmount: next.corpusFundAmount ?? null,
        corpusFundGstApplicable: next.corpusFundGstApplicable === true,
        isActive: next.isActive,
        isDefault: next.isDefault,
        availableInQuotations: next.availableInQuotations,
        milestones: next.milestones.map(({ name, percentage, dueDays, dueText, description, raiseDemandEnabled, corpusFundAtHandover }) => ({ name, percentage, dueDays, dueText: dueText ?? null, description: description ?? null, raiseDemandEnabled: raiseDemandEnabled === true, corpusFundAtHandover: corpusFundAtHandover === true })),
      });
      await load();
    } catch (error: any) {
      toast({ title: "Unable to update plan", description: error?.response?.data?.error || "Try again.", variant: "destructive" as any });
    }
  };

  const remove = async (plan: PlanRecord) => {
    if (!window.confirm(`Delete payment plan "${plan.name}"?`)) return;
    try {
      await paymentPlanApi.remove(plan.id);
      toast({ title: "Payment plan deleted" });
      await load();
    } catch (error: any) {
      toast({ title: "Unable to delete plan", description: error?.response?.data?.error || "Try again.", variant: "destructive" as any });
    }
  };

  if (!isAdmin && !isSuperAdmin) {
    return <p className="p-6 text-sm text-slate-600">Administrator access is required to manage payment plans.</p>;
  }

  const draftPayload = draft ? toPayload(draft) : null;

  return (
    <div className="space-y-6">
      <div className="border-b border-sky-100 pb-6">
        <Link href="/setup" className="inline-flex items-center gap-2 text-sm text-[#1479a8] hover:text-blue-600">
          <ArrowLeft className="h-4 w-4" /> Back to Setup
        </Link>
        <div className="mt-5 flex items-start justify-between gap-4">
          <div>
            <h1 className="text-xl font-bold tracking-tight text-[#075d91]">Payment Plans</h1>
              <p className="mt-2 max-w-2xl text-[#1479a8]">Milestone percentages must total 100%. For new Villa quotations, percentages apply to the Villa cost before GST and the Booking Advance is deducted from the first milestone. Other property types use the remaining balance.</p>
          </div>
          <Button onClick={() => { setFormError(""); setDraft(emptyDraft()); }}><Plus className="mr-2 h-4 w-4" />New plan</Button>
        </div>
      </div>

      {loading ? <p className="text-sm text-slate-500">Loading payment plans...</p> : plans.length === 0 ? (
        <div className="rounded-xl border border-dashed p-8 text-center text-sm text-slate-500">
          No payment plans yet. Create one to make it available in the Quotation Builder.
        </div>
      ) : (
        <div className="grid gap-4 lg:grid-cols-2">
          {plans.map((plan) => (
            <div key={plan.id} className="space-y-3 rounded-xl border bg-white p-4 shadow-sm">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h2 className="font-semibold text-slate-900">{plan.name}</h2>
                  {plan.description && <p className="mt-1 text-xs text-slate-500">{plan.description}</p>}
                </div>
                <div className="flex shrink-0 gap-1">
                  {plan.isDefault && <Badge>Default</Badge>}
                  <Badge variant={plan.isActive ? "secondary" : "outline"}>{plan.isActive ? "Active" : "Inactive"}</Badge>
                </div>
              </div>
              <PlanPreview milestones={plan.milestones} bookingAdvanceAmount={plan.bookingAdvanceAmount} corpusFundAmount={plan.corpusFundAmount} />
              <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-sm">
                <label className="flex items-center gap-2">
                  <Switch checked={plan.isActive} onCheckedChange={(checked) => void saveFlags(plan, { isActive: checked })} aria-label={`Activate ${plan.name}`} />
                  Active
                </label>
                <label className="flex items-center gap-2">
                  <Switch checked={plan.availableInQuotations} onCheckedChange={(checked) => void saveFlags(plan, { availableInQuotations: checked })} aria-label={`Offer ${plan.name} in quotations`} />
                  In quotations
                </label>
                <div className="ml-auto flex gap-2">
                  {!plan.isDefault && plan.isActive && plan.availableInQuotations && (
                    <Button size="sm" variant="outline" onClick={() => void saveFlags(plan, { isDefault: true })}><Star className="mr-1 h-3 w-3" />Make default</Button>
                  )}
                  <Button size="sm" variant="outline" onClick={() => { setFormError(""); setDraft(draftFromPlan(plan)); }}>Edit</Button>
                  <Button size="sm" variant="outline" onClick={() => void remove(plan)} aria-label={`Delete ${plan.name}`}><Trash2 className="h-4 w-4" /></Button>
                </div>
              </div>
              {(plan.quotationCount ?? 0) > 0 && <p className="text-xs text-slate-500">Used by {plan.quotationCount} quotation{plan.quotationCount === 1 ? "" : "s"}; those keep their original plan details.</p>}
            </div>
          ))}
        </div>
      )}

      <Dialog open={Boolean(draft)} onOpenChange={(open) => { if (!open) setDraft(null); }}>
        <DialogContent className="max-h-[90vh] max-w-3xl overflow-y-auto">
          <DialogHeader><DialogTitle>{draft?.id ? "Edit payment plan" : "New payment plan"}</DialogTitle></DialogHeader>
          {draft && draftPayload && (
            <div className="space-y-4">
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1">
                  <Label htmlFor="plan-name">Plan name *</Label>
                  <Input id="plan-name" value={draft.name} maxLength={120} onChange={(event) => setDraft({ ...draft, name: event.target.value })} />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="plan-description">Description</Label>
                  <Input id="plan-description" value={draft.description} maxLength={500} onChange={(event) => setDraft({ ...draft, description: event.target.value })} />
                </div>
              </div>

              <div className="space-y-1">
                <Label htmlFor="plan-booking-advance">Booking Advance Amount (Token Advance Amount)</Label>
                <Input
                  id="plan-booking-advance"
                  type="number"
                  min="0"
                  step="0.01"
                  inputMode="decimal"
                  value={draft.bookingAdvanceAmount}
                  onChange={(event) => setDraft({ ...draft, bookingAdvanceAmount: event.target.value })}
                  placeholder="Enter amount in ₹"
                />
                <p className="text-xs text-slate-500">Leave blank to use the selected Unit&apos;s Booking Advance.</p>
              </div>

              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <Label>Milestones</Label>
                  <Button type="button" size="sm" variant="outline" disabled={draft.milestones.length >= PAYMENT_PLAN_MAX_MILESTONES} onClick={() => setDraft({ ...draft, milestones: [...draft.milestones, newMilestone()] })}>
                    <Plus className="mr-1 h-3 w-3" />Add milestone
                  </Button>
                </div>
                {draft.milestones.map((milestone, index) => (
                  <div key={milestone.key} className="grid gap-2 rounded-lg border p-2 sm:grid-cols-[1fr_90px_1fr_auto]">
                    <Input aria-label={`Milestone ${index + 1} name`} placeholder="Milestone name" value={milestone.name} maxLength={120} onChange={(event) => updateMilestone(milestone.key, { name: event.target.value })} />
                    <Input aria-label={`Milestone ${index + 1} percentage`} placeholder="%" inputMode="decimal" value={milestone.percentage} onChange={(event) => updateMilestone(milestone.key, { percentage: event.target.value })} />
                    <Input aria-label={`Milestone ${index + 1} due days or text`} placeholder="Days or due text" maxLength={300} value={milestone.dueDays} onChange={(event) => updateMilestone(milestone.key, { dueDays: event.target.value })} />
                    <div className="flex gap-1">
                      <Button type="button" size="icon" variant="ghost" aria-label="Move up" disabled={index === 0} onClick={() => moveMilestone(index, -1)}><ArrowUp className="h-4 w-4" /></Button>
                      <Button type="button" size="icon" variant="ghost" aria-label="Move down" disabled={index === draft.milestones.length - 1} onClick={() => moveMilestone(index, 1)}><ArrowDown className="h-4 w-4" /></Button>
                      <Button type="button" size="icon" variant="ghost" aria-label="Remove milestone" disabled={draft.milestones.length === 1} onClick={() => setDraft({ ...draft, milestones: draft.milestones.filter((item) => item.key !== milestone.key) })}><Trash2 className="h-4 w-4" /></Button>
                    </div>
                    <Textarea className="min-h-[40px] sm:col-span-4" aria-label={`Milestone ${index + 1} condition`} placeholder="Payment description or condition (optional)" maxLength={300} value={milestone.description} onChange={(event) => updateMilestone(milestone.key, { description: event.target.value })} />
                    <label className="flex items-center gap-2 text-sm sm:col-span-4">
                      <Switch checked={milestone.raiseDemandEnabled} onCheckedChange={(checked) => updateMilestone(milestone.key, { raiseDemandEnabled: checked })} aria-label={`Demand Raise for milestone ${index + 1}`} />
                      Demand Raise
                    </label>
                  </div>
                ))}
                <p className="text-xs text-slate-500">Enter days for a calculated due date, or text such as “7 days from the date of demand raise”. Text does not calculate a due date.</p>
              </div>

              <div className="space-y-1">
                <Label htmlFor="plan-corpus-fund">Corpus Fund Amount</Label>
                <Input
                  id="plan-corpus-fund"
                  type="number"
                  min="0"
                  step="0.01"
                  inputMode="decimal"
                  value={draft.corpusFundAmount}
                  onChange={(event) => setDraft({ ...draft, corpusFundAmount: event.target.value })}
                  placeholder="Enter amount in ₹"
                />
                <p className="text-xs text-slate-500">Existing plan reference amount. Villa quotations use the selected Unit&apos;s Corpus Fund instead.</p>
              </div>
              <p className="text-xs text-slate-500">New Villa quotations include the Unit&apos;s Corpus Fund separately, without GST or a due date. Existing quotations are unchanged.</p>

              <PlanPreview milestones={draftPayload.milestones} bookingAdvanceAmount={draftPayload.bookingAdvanceAmount} corpusFundAmount={draftPayload.corpusFundAmount} />

              <div className="flex flex-wrap gap-6 text-sm">
                <label className="flex items-center gap-2"><Switch checked={draft.isActive} onCheckedChange={(checked) => setDraft({ ...draft, isActive: checked, isDefault: checked ? draft.isDefault : false })} />Active</label>
                <label className="flex items-center gap-2"><Switch checked={draft.availableInQuotations} onCheckedChange={(checked) => setDraft({ ...draft, availableInQuotations: checked, isDefault: checked ? draft.isDefault : false })} />Available in quotations</label>
                <label className="flex items-center gap-2"><Switch checked={draft.isDefault} disabled={!draft.isActive || !draft.availableInQuotations} onCheckedChange={(checked) => setDraft({ ...draft, isDefault: checked })} />Default plan</label>
              </div>
              {formError && <p role="alert" className="text-sm text-rose-600">{formError}</p>}
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setDraft(null)}>Cancel</Button>
            <Button disabled={saving} onClick={() => void save()}>{saving ? "Saving..." : "Save plan"}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
