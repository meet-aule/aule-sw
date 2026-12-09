import styles from "../../Playground.module.css";
import { words } from "../../first-steps.ts";
import { DEFAULT_MASCOT, MASCOTS } from "../../mascots.ts";

type Props = { language?: string; selected?: string; choose?(id: string): void };

export function MascotChoices({ language, selected = DEFAULT_MASCOT, choose }: Props) {
  return (
    <>
      <legend className={styles.petsTitle} id="pets-title" lang={language}>{words("pets_title", language)}</legend>
      <div className="pets-row">
        {MASCOTS.map(id => (
          <label className="pet" key={id}>
            <input type="radio" name="pet" value={id} checked={id === selected} onChange={() => choose?.(id)} />
            <span className="pet-tile">
              <span className="pet-face face-box">
                <wobnimo-mascot id={`pet-${id}`} character={id === DEFAULT_MASCOT || id === "axolotl" ? "mochi" : id} state="idle" floor="0" aria-hidden="true" />
              </span>
              <span className="pet-name" id={`pet-name-${id}`} lang={language}>{words(`pet_${id}`, language)}</span>
            </span>
          </label>
        ))}
      </div>
    </>
  );
}
