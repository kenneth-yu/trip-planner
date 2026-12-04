import { cache } from "react";
import { personalView } from "@/domain/people/personal";

export const personalOf = cache(personalView);
