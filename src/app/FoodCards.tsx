import { useState } from 'react';
import type { NutritionFacts } from '../rules';
import { findFood, sugarToday, type DayLog, type SavedFood } from './foods';

const round1 = (n: number) => Math.round(n * 10) / 10;
const servingsText = (n: number) => `${n} serving${n === 1 ? '' : 's'}`;

/** Today's added sugar against the budget, and what it is made of. */
export function TodayCard(props: { log: DayLog; budgetG: number; message: string; onRemove: (id: string) => void; onOther: (grams: number) => void }) {
  const total = sugarToday(props.log);
  const left = round1(props.budgetG - total);
  const [other, setOther] = useState(String(props.log.otherSugarG));
  return (
    <section className="card" aria-labelledby="today-title">
      <h2 id="today-title">Added sugar today</h2>
      <div aria-live="polite" aria-atomic="true">
        <p className="headline">
          {round1(total)} of {props.budgetG} g
        </p>
        <p className={left < 0 ? 'detail bad-text' : 'detail'}>{left < 0 ? `${-left} g over today\u2019s budget` : `${left} g left`}</p>
      </div>
      <div className="sugar-bar" aria-hidden="true">
        <span className={left < 0 ? 'over' : undefined} style={{ width: `${Math.min(100, (total / props.budgetG) * 100)}%` }} />
      </div>
      {props.log.entries.length > 0 && (
        <ul className="food-list">
          {props.log.entries.map((e) => (
            <li key={e.id}>
              <span className="food-name">
                {e.name}
                <span className="help">
                  {round1(e.sugarG)} g, {servingsText(e.servings)}
                  {e.fromTotalSugars && ' (total sugars, so this may be too high)'}
                </span>
              </span>
              <button type="button" className="link" aria-label={`Remove ${e.name} from today`} onClick={() => props.onRemove(e.id)}>
                Remove
              </button>
            </li>
          ))}
        </ul>
      )}
      <label className="setting">
        <span className="setting-label">Other added sugar today, typed in</span>
        <span className="with-unit">
          <input
            type="number"
            inputMode="decimal"
            min={0}
            step="any"
            value={other}
            onChange={(e) => {
              setOther(e.target.value);
              const n = Number(e.target.value); // an emptied field is 0
              if (Number.isFinite(n) && n >= 0) props.onOther(n);
            }}
          />
          <span className="unit">g</span>
        </span>
      </label>
      <p className="detail" aria-live="polite">
        {props.message}
      </p>
    </section>
  );
}

export function SavedFoodsCard(props: { foods: SavedFood[]; disabled: boolean; onOpen: (f: SavedFood) => void; onEat: (f: SavedFood) => void; onDelete: (f: SavedFood) => void }) {
  if (props.foods.length === 0) return null;
  return (
    <section className="card" aria-labelledby="foods-title">
      <h2 id="foods-title">Saved foods</h2>
      <p className="help">&ldquo;Ate it&rdquo; adds one serving to today. Kept only in this browser: clearing its data deletes them.</p>
      <ul className="food-list scroll">
        {props.foods.map((f) => {
          const sugar = f.facts.addedSugarsG ?? f.facts.totalSugarsG;
          return (
            <li key={f.name}>
              <span className="food-name">
                {f.name}
                <span className="help">
                  {sugar === undefined ? 'No sugar value' : `${sugar} g ${f.facts.addedSugarsG === undefined ? 'total' : 'added'} sugar`}
                  {f.facts.calories !== undefined && `, ${f.facts.calories} kcal`}
                </span>
              </span>
              <button type="button" className="link" aria-label={`Ate it: add one serving of ${f.name} to today`} onClick={() => props.onEat(f)}>
                Ate it
              </button>
              <button type="button" className="link" aria-label={`Open ${f.name}`} disabled={props.disabled} onClick={() => props.onOpen(f)}>
                Open
              </button>
              <button
                type="button"
                className="link"
                aria-label={`Delete ${f.name}`}
                onClick={() => window.confirm(`Delete \u201c${f.name}\u201d from your saved foods?`) && props.onDelete(f)}
              >
                Delete
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** Saves the food being checked, or adds it to today. Values the reader was unsure about must be confirmed first. */
export function KeepFoodCard(props: {
  initialName: string;
  facts: NutritionFacts;
  servings: number;
  foods: SavedFood[];
  /** Values still as read from the photo that the reader was unsure about, such as "Calories 190 kcal". */
  unsure: string[];
  /** Both return what to tell the person. */
  onSave: (name: string) => string;
  onEat: (name: string) => string;
}) {
  const [name, setName] = useState(props.initialName);
  const [confirmed, setConfirmed] = useState(false);
  const [error, setError] = useState<{ on: 'name' | 'check' | 'other'; text: string } | null>(null);
  const [message, setMessage] = useState('');

  const run = (action: 'save' | 'eat') => {
    setMessage('');
    const problem =
      props.unsure.length > 0 && !confirmed
        ? ({ on: 'check', text: 'Compare these values with the label first, and tick the box.' } as const)
        : name.trim() === ''
          ? ({ on: 'name', text: 'Enter a name first.' } as const)
          : Object.keys(props.facts).length === 0
            ? ({ on: 'other', text: 'Type in at least one value first.' } as const)
            : action === 'eat' && props.facts.addedSugarsG === undefined && props.facts.totalSugarsG === undefined
              ? ({ on: 'other', text: 'Type in the added sugars first, so they can be counted.' } as const)
              : action === 'eat' && props.servings <= 0
                ? ({ on: 'other', text: 'Set the servings in this meal above 0 first.' } as const)
                : null;
    setError(problem);
    if (!problem) setMessage(action === 'save' ? props.onSave(name.trim()) : props.onEat(name.trim()));
  };

  return (
    <section className="card" aria-labelledby="keep-title">
      <h2 id="keep-title">Keep this food</h2>
      {props.unsure.length > 0 && (
        <label className="confirm">
          <input
            type="checkbox"
            checked={confirmed}
            aria-describedby="keep-error"
            onChange={(e) => {
              setConfirmed(e.target.checked);
              setError(null);
            }}
          />
          <span>
            These match the label: {props.unsure.join(', ')}
          </span>
        </label>
      )}
      <label className="setting">
        <span className="setting-label">Food name</span>
        <input
          type="text"
          maxLength={60}
          placeholder="Such as granola bar"
          value={name}
          aria-invalid={error?.on === 'name'}
          aria-describedby="keep-error"
          onChange={(e) => {
            setName(e.target.value);
            setError(null);
          }}
        />
      </label>
      <p id="keep-error" className="detail bad-text" aria-live="polite">
        {error?.text}
      </p>
      <div className="row">
        <button type="button" className="secondary" onClick={() => run('save')}>
          {findFood(props.foods, name) ? 'Update saved food' : 'Save food'}
        </button>
        <button type="button" className="secondary" onClick={() => run('eat')}>
          I ate this ({servingsText(props.servings)})
        </button>
      </div>
      <p className="detail" aria-live="polite">
        {message}
      </p>
    </section>
  );
}
