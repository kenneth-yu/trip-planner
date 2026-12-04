import { itemToFormValues, type ItemFormValues } from "@/domain/import/item-form";
import type { ProposedItem } from "@/domain/import/proposal";
import type { KeptCodes } from "@/domain/visibility/project";

export function proposalToFormValues(proposed: ProposedItem, entryId: string, tripId: string, travelers: { id: string; name: string }[], kept?: KeptCodes): ItemFormValues {
  const { problems, ...rest } = proposed;
  return itemToFormValues(
    {
      ...rest,
      id: entryId,
      tripId,
      visibility: "everyone",
      visibleToUserIds: [],
      showAsBusy: false,
      booked: true,
      flags: problems,
      deadlines: [],
      createdBy: null,
      updatedBy: null,
      createdAt: "",
      updatedAt: "",
    },
    travelers.filter((t) => proposed.travelerIds.includes(t.id)),
    kept,
  );
}
