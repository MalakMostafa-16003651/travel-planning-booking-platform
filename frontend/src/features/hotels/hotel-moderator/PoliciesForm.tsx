"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { Plus, Trash2 } from "lucide-react";
import { NestedListPagination, useNestedListPage } from "@/components/data-table/nested-list-pagination";
import { Button } from "@/components/ui/button";
import { ErrorAlert } from "@/components/ui/error-alert";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { ApiError, apiClient } from "@/lib/api/client";
import type { CancellationTier } from "../hotel-detail/types";
import type { MyHotel } from "./types";

export interface PoliciesFormProps {
  hotel: MyHotel;
}

type CancellationTierDraft = Record<keyof CancellationTier, string>;
const emptyTier: CancellationTierDraft = { daysBeforeCheckIn: "", refundPercentage: "" };
const hotelTime = /^(?:[01]\d|2[0-3]):[0-5]\d$/;

export function PoliciesForm({ hotel }: PoliciesFormProps) {
  const router = useRouter();
  const [checkInTime, setCheckInTime] = useState(hotel.checkInTime);
  const [checkOutTime, setCheckOutTime] = useState(hotel.checkOutTime);
  const [tiers, setTiers] = useState<CancellationTierDraft[]>(() =>
    hotel.cancellationTiers.map(tier => ({
      daysBeforeCheckIn: String(tier.daysBeforeCheckIn),
      refundPercentage: String(tier.refundPercentage),
    })),
  );
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const { visible, pagination, showAppendedItem } = useNestedListPage(tiers);
  const firstTierIndex = (pagination.page - 1) * pagination.pageSize;
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState("");

  function updateTier(index: number, changes: Partial<CancellationTierDraft>) {
    setTiers(current => current.map((tier, i) => (i === index ? { ...tier, ...changes } : tier)));
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setSaved(false);

    const errors: Record<string, string> = {};
    if (!hotelTime.test(checkInTime)) errors["pf-checkin"] = "Enter a valid check-in time.";
    if (!hotelTime.test(checkOutTime)) errors["pf-checkout"] = "Enter a valid check-out time.";
    const seenDays = new Map<number, number>();
    const cancellationTiers = tiers.map((tier, index): CancellationTier => {
      const dayField = `pf-tier-days-${index}`;
      const daysBeforeCheckIn = Number(tier.daysBeforeCheckIn);
      const refundPercentage = Number(tier.refundPercentage);
      if (!tier.daysBeforeCheckIn.trim() || !Number.isInteger(daysBeforeCheckIn) || daysBeforeCheckIn < 0) {
        errors[dayField] = "Enter a whole number of days, at least zero.";
      } else {
        const previousIndex = seenDays.get(daysBeforeCheckIn);
        if (previousIndex === undefined) {
          seenDays.set(daysBeforeCheckIn, index);
        } else {
          const duplicate = "Use a different day threshold for each tier.";
          errors[dayField] = duplicate;
          errors[`pf-tier-days-${previousIndex}`] = duplicate;
        }
      }
      if (!tier.refundPercentage.trim() || !Number.isFinite(refundPercentage) || refundPercentage < 0 || refundPercentage > 100) {
        errors[`pf-tier-refund-${index}`] = "Enter a refund percentage from 0 to 100.";
      }
      return { daysBeforeCheckIn, refundPercentage };
    });
    setFieldErrors(errors);
    if (Object.keys(errors).length > 0) {
      const firstInvalidTier = tiers.findIndex((_, index) =>
        errors[`pf-tier-days-${index}`] || errors[`pf-tier-refund-${index}`],
      );
      if (firstInvalidTier >= 0) pagination.onPageChange(Math.floor(firstInvalidTier / pagination.pageSize) + 1);
      return;
    }

    setSaving(true);
    try {
      await apiClient(`/hotels/${hotel._id}/policies`, {
        method: "PUT",
        body: JSON.stringify({ checkInTime, checkOutTime, cancellationTiers }),
      });
      setSaved(true);
      router.refresh();
    } catch (cause) {
      setError(cause instanceof ApiError ? cause.message : "Could not save your policies.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <form onSubmit={submit} noValidate className="stack">
      {error && <ErrorAlert message={error} title="Could not save" />}
      <div className="grid gap-4 sm:grid-cols-2">
        <FormField id="pf-checkin" label="Check-in time" error={fieldErrors["pf-checkin"]}>
          <Input type="time" value={checkInTime} onChange={e => setCheckInTime(e.target.value)} required />
        </FormField>
        <FormField id="pf-checkout" label="Check-out time" error={fieldErrors["pf-checkout"]}>
          <Input type="time" value={checkOutTime} onChange={e => setCheckOutTime(e.target.value)} required />
        </FormField>
      </div>
      <div className="grid gap-2">
        <p className="m-0 text-sm font-semibold text-ink">Cancellation tiers</p>
        <p className="m-0 text-sm text-muted">Refund applies the tier with the highest threshold not exceeding days remaining before check-in.</p>
        {visible.map((tier, pageIndex) => {
          const index = firstTierIndex + pageIndex;
          return (
          <div key={index} className="flex flex-wrap items-end gap-3 rounded-control border border-border p-3">
            <FormField id={`pf-tier-days-${index}`} label="Days before check-in" error={fieldErrors[`pf-tier-days-${index}`]}>
              <Input type="number" min={0} value={tier.daysBeforeCheckIn} onChange={e => updateTier(index, { daysBeforeCheckIn: e.target.value })} required />
            </FormField>
            <FormField id={`pf-tier-refund-${index}`} label="Refund %" error={fieldErrors[`pf-tier-refund-${index}`]}>
              <Input type="number" min={0} max={100} step="any" value={tier.refundPercentage} onChange={e => updateTier(index, { refundPercentage: e.target.value })} required />
            </FormField>
            <button type="button" onClick={() => {
              setTiers(current => current.filter((_, i) => i !== index));
              setFieldErrors({});
            }} aria-label={`Remove tier ${index + 1}`} className="mb-2 text-muted hover:text-danger">
              <Trash2 size={18} aria-hidden="true" />
            </button>
          </div>
          );
        })}
        <NestedListPagination {...pagination} label="Cancellation tier pages" />
        <Button type="button" variant="secondary" onClick={() => {
          setTiers(current => [...current, emptyTier]);
          showAppendedItem();
        }}>
          <Plus size={16} aria-hidden="true" />Add tier
        </Button>
      </div>
      <div className="flex items-center gap-3">
        <Button type="submit" disabled={saving}>{saving ? "Saving…" : "Save policies"}</Button>
        {saved && <span role="status" className="text-sm text-success">Saved.</span>}
      </div>
    </form>
  );
}
