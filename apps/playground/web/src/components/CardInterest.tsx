import { useT } from "../hooks.ts";
import { favoriteFirst, interestName } from "../interests.ts";
import { interestInk, StudentSketch } from "./StudentSketch.tsx";

type Props = {
  interests: string[];
  onChoose: (interests: string[]) => void;
};

export function CardInterest({ interests, onChoose }: Props) {
  const t = useT();
  if (!interests.length) return null;
  // Keep keyboard traversal stable when a new favorite moves to the front of the saved list.
  const options = [...interests].sort((a, b) => interestName(a).localeCompare(interestName(b)));
  return (
    <label className="field card-interest" data-ink={interestInk(interests[0])}>
      {t("editor.favorite")}
      <select value={interests[0]} onChange={event => onChoose(favoriteFirst(interests, event.currentTarget.value))}>
        {options.map(value => <option key={value} value={value}>{interestName(value)}</option>)}
      </select>
      <StudentSketch interest={interests[0]} />
    </label>
  );
}
