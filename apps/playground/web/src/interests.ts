import { t } from "./i18n.ts";
import { store } from "./store.ts";

// The same codes are saved in both languages. A family's own interest keeps its spelling.
export const interestName = (interest: string) => t(`interest.${interest}`) || interest;

// The profile already keeps interests in priority order. The first also illustrates the card.
export function favoriteFirst(interests: string[], favorite?: string) {
  if (!favorite || interests.indexOf(favorite) <= 0) return interests;
  return [favorite, ...interests.filter(interest => interest !== favorite)];
}

export const editorLikes = store({ interests: [] as string[] });
