import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { health, pair, readPhoto, type ReadResponse } from './app/api';
import { DEFAULT_SETTINGS, evaluate, GRAIN_EXAMPLES, trustOf, type Evaluation, type Settings } from './app/evaluate';
import { loadSettings, saveSettings } from './app/storage';
import { KeepFoodCard, SavedFoodsCard, TodayCard } from './app/FoodCards';
import { findFood, FOODS_KEY, logEntry, parseDay, parseFoods, putFood, sugarToday, TODAY_KEY, useStored, type SavedFood } from './app/foods';
import { loadProfile, saveProfile } from './allergens/profile';
import { useInstallPrompt } from './app/install';
import type { NutrientField, NutritionFacts } from './rules';
import './app/app.css';

/** The GitHub Pages build reads photos in the browser (src/app/browserReader.ts); the Mac build asks the local server. */
const IN_BROWSER = import.meta.env.VITE_READER === 'browser';
/** `lines`: also read the text as lines for the allergen check (the Mac server always does, with Vision). */
const readWithReader = IN_BROWSER
  ? async (file: Blob, lines: boolean) => (await import('./app/browserReader')).readPhotoInBrowser(file, { lines })
  : (file: Blob) => readPhoto(file);

/** Loaded on first use, so the allergen dictionary (about 300 KB) isn't in the page's first download. */
const AllergenChoices = lazy(async () => ({ default: (await import('./app/Allergens')).AllergenChoices }));
const AllergenResultCard = lazy(async () => ({ default: (await import('./app/Allergens')).AllergenResultCard }));

/** Rows of the values table, in label order. */
const ROWS: { field: NutrientField; label: string; unit: string; indent?: boolean }[] = [
  { field: 'servingSizeGrams', label: 'Serving size', unit: 'g' },
  { field: 'calories', label: 'Calories', unit: 'kcal' },
  { field: 'totalFatG', label: 'Total fat', unit: 'g' },
  { field: 'saturatedFatG', label: 'Saturated fat', unit: 'g', indent: true },
  { field: 'transFatG', label: 'Trans fat', unit: 'g', indent: true },
  { field: 'cholesterolMg', label: 'Cholesterol', unit: 'mg' },
  { field: 'sodiumMg', label: 'Sodium', unit: 'mg' },
  { field: 'totalCarbohydrateG', label: 'Total carbohydrate', unit: 'g' },
  { field: 'dietaryFiberG', label: 'Dietary fiber', unit: 'g', indent: true },
  { field: 'totalSugarsG', label: 'Total sugars', unit: 'g', indent: true },
  { field: 'addedSugarsG', label: 'Added sugars', unit: 'g', indent: true },
  { field: 'proteinG', label: 'Protein', unit: 'g' },
];

const SAMPLES = [
  { id: 'cereal-clean', label: 'Cereal' },
  { id: 'bread-skew', label: 'Bread, tilted' },
  { id: 'yogurt-blur', label: 'Yogurt, blurry' },
  { id: 'granola-low-light', label: 'Granola bar, dim' },
];

type Status = { kind: 'idle' } | { kind: 'reading' } | { kind: 'done'; read: ReadResponse } | { kind: 'error'; message: string };

export function App() {
  const [engine, setEngine] = useState<string | null>(null);
  const [serverDown, setServerDown] = useState(false);
  /** A phone that reached the Mac but hasn't entered the pairing code yet. */
  const [needsPairing, setNeedsPairing] = useState(false);
  const [photoUrl, setPhotoUrl] = useState<string | null>(null);
  const [status, setStatus] = useState<Status>({ kind: 'idle' });
  /** Values as shown: read from the photo, then edited. Kept as text so a half-typed "1." survives. */
  const [values, setValues] = useState<Partial<Record<NutrientField, string>>>({});
  const [settings, setSettings] = useState<Settings>(loadSettings);
  const [allergens, setAllergens] = useState(loadProfile);
  const [foods, updateFoods] = useStored(FOODS_KEY, parseFoods);
  const [today, updateToday, refreshToday] = useStored(TODAY_KEY, parseDay);
  const [todayMessage, setTodayMessage] = useState('');
  /** The food being checked: `key` changes with each new one, `loggedId` is its entry in today's log once eaten. */
  const [food, setFood] = useState<{ key: number; saved: SavedFood | null; loggedId: string | null }>({ key: 0, saved: null, loggedId: null });
  const results = useRef<HTMLElement>(null);
  const install = useInstallPrompt();

  useEffect(() => saveSettings(settings), [settings]);
  useEffect(() => saveProfile(allergens), [allergens]);
  // The browser reader only reads ingredient lines when there are allergens to check (it takes a few seconds).
  const wantLines = useRef(false);
  wantLines.current = allergens.length > 0;

  /** Asks the local server whether it can read photos; again whenever the network or the window comes back. */
  const checkServer = useCallback(() => {
    if (IN_BROWSER) return; // no server: the browser is the reader
    health()
      .then((h) => {
        setServerDown(false);
        setNeedsPairing(!h.paired);
        if (h.paired) setEngine(h.engine);
      })
      .catch(() => setServerDown(true));
  }, []);
  useEffect(() => {
    checkServer();
    const onVisible = () => document.visibilityState === 'visible' && checkServer();
    window.addEventListener('online', checkServer);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.removeEventListener('online', checkServer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [checkServer]);

  // A page left open past midnight starts the new day's log.
  useEffect(() => {
    const onDay = () => today.day !== new Date().toDateString() && refreshToday();
    const timer = setInterval(onDay, 60_000);
    document.addEventListener('visibilitychange', onDay);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onDay);
    };
  }, [today.day, refreshToday]);

  /** Starts on another food. The answers saved with an opened food don't carry over to the next one. */
  const startFood = useCallback(
    (next: SavedFood | null) => {
      if (next || food.saved)
        setSettings((s) => ({ ...s, isGrainProduct: next?.isGrainProduct ?? DEFAULT_SETTINGS.isGrainProduct, servingsEaten: DEFAULT_SETTINGS.servingsEaten }));
      setValues(next ? valuesOf(next.facts) : {});
      setFood((f) => ({ key: f.key + 1, saved: next, loggedId: null }));
    },
    [food.saved],
  );

  const read = useCallback(async (file: Blob) => {
    startFood(null);
    setPhotoUrl((old) => {
      if (old) URL.revokeObjectURL(old);
      return URL.createObjectURL(file);
    });
    setStatus({ kind: 'reading' });
    try {
      const result = await readWithReader(file, wantLines.current);
      setValues(valuesOf(result.facts));
      setStatus({ kind: 'done', read: result });
    } catch (err) {
      const unreachable = !IN_BROWSER && err instanceof TypeError; // fetch could not connect at all
      if (unreachable) setServerDown(true);
      setStatus({
        kind: 'error',
        message: unreachable
          ? 'The photo reader on your Mac can\u2019t be reached, so this photo wasn\u2019t read. You can still type the values in.'
          : (err as Error).message,
      });
    }
  }, [startFood]);

  // Paste a photo from the clipboard anywhere on the page.
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const file = [...(e.clipboardData?.files ?? [])].find((f) => f.type.startsWith('image/'));
      if (file) void read(file);
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [read]);

  const facts = useMemo<NutritionFacts>(() => {
    const f: NutritionFacts = {};
    for (const r of ROWS) {
      const n = parseNumber(values[r.field]);
      if (n !== undefined) f[r.field] = n;
    }
    return f;
  }, [values]);
  const logged = today.entries.some((e) => e.id === food.loggedId);
  const evaluation = useMemo(
    () => evaluate(facts, { ...settings, sugarEatenTodayG: sugarToday(today, food.loggedId) }),
    [facts, settings, today, food.loggedId],
  );
  const result = status.kind === 'done' ? status.read : null;
  const showResults = result !== null || Object.keys(values).length > 0;

  const openFood = (saved: SavedFood) => {
    if (photoUrl) URL.revokeObjectURL(photoUrl);
    setPhotoUrl(null);
    setStatus({ kind: 'idle' });
    startFood(saved);
    results.current?.focus();
  };
  const saveFood = (name: string) => {
    const existed = findFood(foods, name) !== undefined;
    const kept = updateFoods((all) => putFood(all, { name, facts, isGrainProduct: settings.isGrainProduct }));
    return kept ? `${name} ${existed ? 'updated' : 'saved'}.` : NOT_KEPT;
  };
  /** Adds a meal to today and returns what to tell the person. */
  const eat = (name: string, eaten: NutritionFacts, servings: number, isCurrent: boolean) => {
    const entry = logEntry(name, eaten, servings);
    if (!entry) return `${name} has no sugar value to count. Open it and type one in.`;
    const kept = updateToday((log) => ({ ...log, entries: [...log.entries, entry] }));
    if (isCurrent) setFood((f) => ({ ...f, loggedId: entry.id }));
    setTodayMessage('');
    return kept ? `${name} added to today.` : NOT_KEPT;
  };

  return (
    <div className="page">
      <header className="masthead">
        <div className="title-row">
          <h1>Nutrition Label Checker</h1>
          {install && (
            <button type="button" className="secondary" onClick={install}>
              Install app
            </button>
          )}
        </div>
        <p className="lede">
          Photograph a US Nutrition Facts label to check it against the 10:1 grain rule, your sugar budget and your calories,
          and see its protein density, or the ingredient list to check it for your allergens.
        </p>
        <p className="engine" aria-live="polite">
          {IN_BROWSER ? (
            <>
              Photos are read in your browser and never leave this device. The first photo downloads the reader (about
              7&nbsp;MB, once). This reader is less accurate than the Mac version, so check every value against the label.
            </>
          ) : serverDown ? (
            <span className="bad-text">
              Can't reach the photo reader, so photos can't be read right now. Typing values in still works. To read
              photos, run <code>npm run app</code> on your Mac.
            </span>
          ) : needsPairing ? (
            'Connected to your Mac. Pair this device to read photos.'
          ) : engine ? (
            <>Photos are read on this computer with {engine === 'vision' ? 'Apple Vision' : 'Tesseract'}.</>
          ) : (
            'Connecting…'
          )}
        </p>
      </header>

      <main className="layout">
        <section className="column" aria-label="Photo and settings">
          {needsPairing && !serverDown && <PairCard onPaired={checkServer} />}
          <PhotoInput photoUrl={photoUrl} reading={status.kind === 'reading'} disabled={serverDown || needsPairing} onFile={read} />
          {status.kind === 'error' && (
            <p className="callout" role="alert">
              {status.message}
            </p>
          )}
          {result && <ReadSummary read={result} />}
          <TodayCard
            key={today.day}
            log={today}
            budgetG={Math.max(1, settings.dailySugarBudgetG)}
            message={todayMessage}
            onRemove={(id) => {
              updateToday((log) => ({ ...log, entries: log.entries.filter((e) => e.id !== id) }));
              setTodayMessage('');
            }}
            onOther={(otherSugarG) => setTodayMessage(updateToday((log) => ({ ...log, otherSugarG })) ? '' : NOT_KEPT)}
          />
          <SavedFoodsCard
            foods={foods}
            disabled={status.kind === 'reading'}
            onOpen={openFood}
            onEat={(f) => setTodayMessage(eat(f.name, f.facts, 1, false))}
            onDelete={(f) => updateFoods((all) => all.filter((x) => x.name !== f.name))}
          />
          <Suspense fallback={null}>
            <AllergenChoices chosen={allergens} onChange={setAllergens} weakReader={IN_BROWSER} />
          </Suspense>
          <SettingsPanel key={food.saved ? food.key : 'new'} settings={settings} onChange={setSettings} />
        </section>

        <section className="column" aria-label="Results" ref={results} tabIndex={-1}>
          {result && (
            <Suspense fallback={null}>
              <AllergenResultCard lines={result.lines} parts={result.parts ?? []} chosen={allergens} weakReader={IN_BROWSER} />
            </Suspense>
          )}
          {showResults ? (
            <>
              <Verdicts evaluation={evaluation} settings={settings} logged={logged} />
              <ValuesTable values={values} read={result} onChange={(field, text) => setValues((v) => ({ ...v, [field]: text }))} />
              {!(result?.ingredientsOnly && Object.keys(facts).length === 0) && status.kind !== 'reading' && (
                <KeepFoodCard
                  key={food.key}
                  initialName={food.saved?.name ?? ''}
                  facts={facts}
                  servings={settings.servingsEaten}
                  foods={foods}
                  unsure={unsureValues(result, facts)}
                  onSave={saveFood}
                  onEat={(name) => eat(name, facts, settings.servingsEaten, true)}
                />
              )}
            </>
          ) : (
            <EmptyResults reading={status.kind === 'reading'} onManual={() => setValues({ calories: '' })} />
          )}
        </section>
      </main>

      <footer className="footer">
        Values marked <span className="trust trust-check">check</span> or <span className="trust trust-low">low</span> may be misread, so compare them with the label. Not medical advice.
      </footer>
    </div>
  );
}

function PhotoInput({ photoUrl, reading, disabled, onFile }: { photoUrl: string | null; reading: boolean; disabled: boolean; onFile: (f: Blob) => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const [sampleFailed, setSampleFailed] = useState(false);
  useEffect(() => setSampleFailed(false), [photoUrl]); // any new photo, pasted ones included
  const openSample = async (id: string) => {
    setSampleFailed(false);
    let sample: Blob;
    try {
      const response = await fetch(`${import.meta.env.BASE_URL}samples/${id}.png`);
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      sample = await response.blob();
    } catch {
      setSampleFailed(true);
      return;
    }
    onFile(sample);
  };
  const pick = (files: FileList | null) => {
    const f = files?.[0];
    if (f) onFile(f);
  };
  const openPicker = (camera: boolean) => {
    // With `capture`, phones open the camera and skip the photo library.
    if (camera) input.current?.setAttribute('capture', 'environment');
    else input.current?.removeAttribute('capture');
    input.current?.click();
  };
  return (
    <div className="card">
      <div
        className={`drop${over ? ' drop-over' : ''}${photoUrl ? ' drop-filled' : ''}`}
        onDragOver={(e) => {
          e.preventDefault();
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setOver(false);
          pick(e.dataTransfer.files);
        }}
      >
        {photoUrl ? (
          <img src={photoUrl} alt="The label photo being read" className="photo" />
        ) : (
          <p className="drop-hint">Drop a label photo here, paste one, or choose a file.</p>
        )}
        {reading && (
          <div className="reading" role="status">
            <span className="spinner" aria-hidden="true" /> Reading the label…
          </div>
        )}
      </div>
      <div className="row">
        <button type="button" className="primary" onClick={() => openPicker(false)} disabled={reading || disabled}>
          {photoUrl ? 'Choose another photo' : 'Choose a photo'}
        </button>
        <button type="button" className="secondary touch-only" onClick={() => openPicker(true)} disabled={reading || disabled}>
          Take a photo
        </button>
        <input
          ref={input}
          type="file"
          accept="image/*"
          hidden
          onChange={(e) => {
            pick(e.target.files);
            e.target.value = '';
          }}
        />
      </div>
      <div className="samples">
        <span>Or try a test panel:</span>
        {SAMPLES.map((s) => (
          <button
            key={s.id}
            type="button"
            className="link"
            disabled={reading || disabled}
            onClick={() => void openSample(s.id)}
          >
            {s.label}
          </button>
        ))}
      </div>
      {sampleFailed && (
        <p className="callout" role="alert">
          That sample couldn’t be loaded. Each sample needs a connection the first time you open it.
        </p>
      )}
    </div>
  );
}

function PairCard({ onPaired }: { onPaired: () => void }) {
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <form
      className="card pair"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setError(null);
        try {
          await pair(code);
          onPaired();
        } catch (err) {
          setError((err as Error).message);
        } finally {
          setBusy(false);
        }
      }}
    >
      <h2>Pair this device with your Mac</h2>
      <p className="help">Enter the 6-digit code shown in the terminal where <code>npm run app:phone</code> is running. You only do this once.</p>
      <div className="row">
        <input
          className="code"
          inputMode="numeric"
          autoComplete="one-time-code"
          pattern="[0-9]{6}"
          maxLength={6}
          aria-label="Pairing code"
          value={code}
          onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
        />
        <button type="submit" className="primary" disabled={busy || code.length !== 6}>
          Pair
        </button>
      </div>
      {error && (
        <p className="callout" role="alert">
          {error}
        </p>
      )}
    </form>
  );
}

function ReadSummary({ read }: { read: ReadResponse }) {
  const found = ROWS.filter((r) => read.facts[r.field] !== undefined).length;
  const toCheck = ROWS.filter((r) => {
    const f = read.fields[r.field];
    return f !== undefined && trustOf(f.confidence) !== 'high';
  }).length;
  // Enlarging and turning are one-off steps, not extra readings.
  const readings = read.passes.filter((p) => p !== 'upscaled' && p !== 'rotated').length;
  const how = read.passes.includes('tiles') ? 'the label looked small in the photo' : 'the photo looked blurry';
  return (
    <p className="summary">
      Read {found} of {ROWS.length} values in {(read.ms / 1000).toFixed(1)} s{toCheck > 0 && <>, {toCheck} worth checking</>}.
      {read.passes.includes('rotated') && <> The photo was turned because the label was sideways.</>}
      {read.ingredientsOnly ? (
        <> This looks like an ingredient list, so it wasn&rsquo;t searched for a nutrition panel.</>
      ) : (
        readings > 1 && <> It was read several ways because {how}.</>
      )}
    </p>
  );
}

function SettingsPanel({ settings, onChange }: { settings: Settings; onChange: (s: Settings) => void }) {
  const set = <K extends keyof Settings>(key: K, value: Settings[K]) => onChange({ ...settings, [key]: value });
  return (
    <div className="card">
      <h2>About this food and meal</h2>
      <fieldset className="choice">
        <legend>Is this a grain product?</legend>
        <p className="help">For example {GRAIN_EXAMPLES}. The 10:1 check only applies to these.</p>
        <label>
          <input type="radio" name="grain" checked={settings.isGrainProduct} onChange={() => set('isGrainProduct', true)} /> Yes
        </label>
        <label>
          <input type="radio" name="grain" checked={!settings.isGrainProduct} onChange={() => set('isGrainProduct', false)} /> No
        </label>
      </fieldset>
      <div className="fields">
        <NumberSetting label="Servings in this meal" value={settings.servingsEaten} step={0.5} onChange={(v) => set('servingsEaten', v)} />
        <NumberSetting
          label="Daily added-sugar budget"
          unit="g"
          value={settings.dailySugarBudgetG}
          help="25 g and 36 g are the AHA limits for women and men; 50 g is the FDA Daily Value."
          onChange={(v) => set('dailySugarBudgetG', v)}
        />
        <NumberSetting label="Daily calorie target" unit="kcal" value={settings.dailyCalories} step={50} onChange={(v) => set('dailyCalories', v)} />
      </div>
    </div>
  );
}

function NumberSetting(props: { label: string; value: number; unit?: string; step?: number; help?: string; onChange: (v: number) => void }) {
  const [text, setText] = useState(String(props.value));
  return (
    <label className="setting">
      <span className="setting-label">{props.label}</span>
      <span className="with-unit">
        <input
          type="number"
          inputMode="decimal"
          min={0}
          step={props.step ?? 1}
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            const n = parseNumber(e.target.value);
            if (n !== undefined) props.onChange(n);
          }}
        />
        {props.unit && <span className="unit">{props.unit}</span>}
      </span>
      {props.help && <span className="help">{props.help}</span>}
    </label>
  );
}

function Verdicts({ evaluation, settings, logged }: { evaluation: Evaluation; settings: Settings; logged: boolean }) {
  const { grain, sugar, calories, issues } = evaluation;
  const pct = (x: number | null) => (x === null ? '—' : `${Math.round(x * 100)}%`);
  const grainHeadline =
    grain.verdict === 'pass'
      ? 'Passes'
      : grain.verdict === 'fail'
        ? 'Fails'
        : grain.verdict === 'unknown'
          ? 'Needs carbs and fiber'
          : settings.isGrainProduct
            ? 'Does not apply'
            : 'Not a grain product';
  const sugarDetail =
    sugar.mealSugarG === null
      ? sugar.reason
      : [
          sugar.remainingG !== null &&
            (sugar.remainingG >= 0 ? `${round1(sugar.remainingG)} g left today ${logged ? 'with this meal counted' : 'after this meal'}.` : `${round1(-sugar.remainingG)} g over today's budget.`),
          sugar.perMealFlag && 'More than 10 g in one meal.',
          sugar.basis === 'total_sugars' && 'Added sugars aren\u2019t listed, so total sugars are used, which overstates them.',
        ]
          .filter(Boolean)
          .join(' ');
  return (
    <div className="verdicts">
      <Verdict
        title="10:1 grain check"
        tone={grain.verdict === 'pass' ? 'good' : grain.verdict === 'fail' ? 'bad' : 'neutral'}
        headline={grainHeadline}
        detail={
          grain.ratio !== null
            ? `${grain.ratio.toFixed(1)} g of carbohydrate per gram of fiber; 10 or less passes.`
            : !settings.isGrainProduct
              ? 'If it is bread, cereal, pasta or another grain food, answer Yes under About this food.'
              : grain.reason
        }
      />
      <Verdict
        title="Sugar budget"
        tone={sugar.verdict === 'fail' ? 'bad' : sugar.perMealFlag ? 'warn' : sugar.verdict === 'pass' ? 'good' : 'neutral'}
        headline={sugar.mealSugarG === null ? 'No sugar values' : `${round1(sugar.mealSugarG)} g, ${pct(sugar.budgetShare)} of ${settings.dailySugarBudgetG} g`}
        detail={sugarDetail}
      />
      <Verdict
        title="Calories"
        tone="neutral"
        headline={calories.calories === null ? 'No calories value' : `${round1(calories.calories)} kcal, ${pct(calories.dailyShare)} of your day`}
        detail={
          calories.addedSugarCalorieShare !== null && calories.addedSugarCalorieShare > 0
            ? `${pct(calories.addedSugarCalorieShare)} of these calories come from added sugar.`
            : calories.macroShares
              ? undefined
              : 'Fat, carbohydrate and protein are all needed to split the calories.'
        }
      >
        {calories.macroShares && <MacroBar shares={calories.macroShares} />}
      </Verdict>
      <Verdict
        title="Protein density"
        tone="neutral"
        headline={
          calories.proteinPer100Calories !== null
            ? `${round1(calories.proteinPer100Calories)} g per 100 calories`
            : calories.calories === 0
              ? 'No calories to compare'
              : 'Needs protein and calories'
        }
        detail={
          calories.proteinPer100Calories !== null
            ? '10 g or more is a common rule of thumb for a high-protein food. Nuts, beans and whole grains are usually lower and still nutritious.'
            : calories.calories === 0
              ? undefined
              : 'Type in the missing value under Values per serving.'
        }
      />
      <Verdict
        title="Do the numbers add up?"
        tone={issues.some((i) => i.severity === 'error') ? 'bad' : issues.length > 0 ? 'warn' : 'good'}
        headline={issues.length === 0 ? 'Yes' : `${issues.length} thing${issues.length > 1 ? 's' : ''} to check`}
        detail={issues.length === 0 ? 'The values are consistent with each other.' : undefined}
      >
        {issues.length > 0 && (
          <ul className="issues">
            {issues.map((i) => (
              <li key={i.code}>{i.message}</li>
            ))}
          </ul>
        )}
      </Verdict>
    </div>
  );
}

function Verdict(props: { title: string; tone: 'good' | 'bad' | 'warn' | 'neutral'; headline: string; detail?: string | undefined; children?: ReactNode }) {
  const icon = { good: '✓', bad: '✗', warn: '!', neutral: '•' }[props.tone];
  return (
    <article className={`verdict tone-${props.tone}`}>
      <h3>{props.title}</h3>
      <p className="headline">
        <span className="icon" aria-hidden="true">
          {icon}
        </span>
        {props.headline}
      </p>
      {props.detail && <p className="detail">{props.detail}</p>}
      {props.children}
    </article>
  );
}

function MacroBar({ shares }: { shares: { fat: number; carbohydrate: number; protein: number } }) {
  const parts = [
    { key: 'fat', label: 'Fat', value: shares.fat },
    { key: 'carb', label: 'Carbs', value: shares.carbohydrate },
    { key: 'protein', label: 'Protein', value: shares.protein },
  ];
  return (
    <div className="macros">
      <div className="macro-bar" role="img" aria-label={parts.map((p) => `${p.label} ${Math.round(p.value * 100)}%`).join(', ')}>
        {parts.map((p) => (
          <span key={p.key} className={`macro macro-${p.key}`} style={{ width: `${p.value * 100}%` }} />
        ))}
      </div>
      <p className="macro-legend">
        {parts.map((p) => (
          <span key={p.key}>
            <span className={`swatch macro-${p.key}`} aria-hidden="true" /> {p.label} {Math.round(p.value * 100)}%
          </span>
        ))}
      </p>
    </div>
  );
}

function ValuesTable(props: { values: Partial<Record<NutrientField, string>>; read: ReadResponse | null; onChange: (field: NutrientField, text: string) => void }) {
  return (
    <div className="card">
      <h2>Values per serving</h2>
      <p className="help">Fix anything misread and type in what's missing. The checks update as you type.</p>
      <table className="values">
        <thead>
          <tr>
            <th scope="col">Nutrient</th>
            <th scope="col">Amount</th>
            <th scope="col">From the photo</th>
          </tr>
        </thead>
        <tbody>
          {ROWS.map((r) => {
            const parsed = props.read?.fields[r.field];
            const text = props.values[r.field] ?? '';
            const edited = parsed ? parseNumber(text) !== parsed.value : props.read !== null && text !== '';
            return (
              <tr key={r.field}>
                <th scope="row" className={r.indent ? 'indent' : undefined}>
                  <label htmlFor={`v-${r.field}`}>{r.label}</label>
                </th>
                <td>
                  <span className="with-unit">
                    <input
                      id={`v-${r.field}`}
                      type="number"
                      inputMode="decimal"
                      min={0}
                      step="any"
                      value={text}
                      placeholder="—"
                      onChange={(e) => props.onChange(r.field, e.target.value)}
                    />
                    <span className="unit">{r.unit}</span>
                  </span>
                </td>
                <td>
                  {edited ? (
                    <span className="trust trust-edited">you entered</span>
                  ) : parsed ? (
                    <span className={`trust trust-${trustOf(parsed.confidence)}`} title={parsed.notes.join('\n') || 'Read cleanly.'}>
                      {trustOf(parsed.confidence)} · {Math.round(parsed.confidence * 100)}%
                    </span>
                  ) : props.read ? (
                    <span className="trust trust-missing">not found</span>
                  ) : null}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function EmptyResults({ reading, onManual }: { reading: boolean; onManual: () => void }) {
  return (
    <div className="card empty">
      <h2>{reading ? 'Reading…' : 'Results appear here'}</h2>
      <p>The app reads each value from the photo, shows how sure it is, and runs the checks. You can correct anything before relying on the result.</p>
      {!reading && (
        <button type="button" className="link" onClick={onManual}>
          Or type the values in yourself
        </button>
      )}
    </div>
  );
}

const NOT_KEPT = 'This browser won\u2019t store it, so it lasts only until you close the page.';

function valuesOf(facts: NutritionFacts): Partial<Record<NutrientField, string>> {
  return Object.fromEntries(ROWS.map((r) => [r.field, numberText(facts[r.field])]));
}

/** Values still as the photo reader gave them that it wasn't sure of. Correcting one takes it off the list. */
function unsureValues(read: ReadResponse | null, facts: NutritionFacts): string[] {
  return ROWS.filter((r) => {
    const parsed = read?.fields[r.field];
    return parsed && trustOf(parsed.confidence) !== 'high' && facts[r.field] === parsed.value;
  }).map((r) => `${r.label} ${facts[r.field]} ${r.unit}`);
}

function numberText(n: number | undefined): string {
  return n === undefined ? '' : String(n);
}

function parseNumber(text: string | undefined): number | undefined {
  if (text === undefined || text.trim() === '') return undefined;
  const n = Number(text);
  return Number.isFinite(n) && n >= 0 ? n : undefined;
}

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}
