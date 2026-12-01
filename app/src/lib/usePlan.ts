import type { PlanFeature } from '@invoice/shared';
import { useLiveQuery } from 'dexie-react-hooks';
import { useEffect, useState } from 'react';
import { hasFeature, keptPlan, onPlanChange, planNow, planUsage, type PlanNow } from './plan';

/** The store's plan as this phone has it (updates after each sync). */
export function usePlan(businessId: string): PlanNow | undefined {
  const [tick, setTick] = useState(0);
  useEffect(() => onPlanChange(() => setTick((n) => n + 1)), []);
  return useLiveQuery(async () => planNow(await keptPlan(businessId)), [businessId, tick]);
}

/** Whether the store's plan has the feature (true while the plan isn't known or limits are off). */
export function useFeature(businessId: string, feature: PlanFeature): boolean {
  const p = usePlan(businessId);
  return !p || hasFeature(p, feature);
}

/** Bills, items and customers used against the trial / Free plan. */
export function usePlanUsage(businessId: string, p: PlanNow | undefined) {
  return useLiveQuery(async () => (p ? planUsage(businessId, p) : undefined), [businessId, p]);
}
