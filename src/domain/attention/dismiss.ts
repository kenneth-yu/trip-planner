import type { CheckKind } from "../checks/checks";
import type { TipKind } from "../smarts/kinds";
import type { SleepWarningKind } from "../timeline/sleep-plan";

export interface Dismiss {
  label: string;
  hidden: string;
}

export const HIDDEN_FOR_EVERYONE = "Hidden for everyone on this trip.";
export const HIDDEN_FOR_YOU = "Hidden for you.";

const trip = (label: string): Dismiss => ({ label, hidden: HIDDEN_FOR_EVERYONE });
const personal: Dismiss = { label: "Got it", hidden: HIDDEN_FOR_YOU };

export const CHECK_DISMISS: Record<CheckKind, Dismiss> = {
  overlapping_stays: trip("Both are right"),
  likely_duplicate_stay: trip("They're different"),
  stay_after_leaving: trip("That's right"),
  nowhere_to_sleep: trip("I have somewhere"),
  airport_switch: trip("That's planned"),
  city_change_no_transport: trip("Already sorted"),
  records_disagree: trip("Decide later"),
  late_arrival: trip("I told them"),
  plan_outside_places: trip("That's right"),
  tight_connection: trip("I'll make it"),
  busy_overlap: trip("Both are right"),
  unsure_place: trip("That's right"),
  stay_city_unknown: trip("I know where it is"),
  wrong_time: trip("That's right"),
  risky_connection: trip("I'll make it"),
  no_base_gap: trip("I have a plan for it"),
};

export const TIP_DISMISS: Record<TipKind, Dismiss> = {
  airport: personal,
  bags: personal,
  sleep: personal,
  arrival: personal,
  border: personal,
  same_room: personal,
};

export const SLEEP_DISMISS: Record<SleepWarningKind, Dismiss> = {
  arrive_overnight: personal,
  arrive_early: personal,
  leave_very_early: personal,
  late_check_out: personal,
  on_plane: personal,
  lands_same_day: personal,
  lands_day_before: personal,
};
