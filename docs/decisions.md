# Decisions and assumptions (milestone 1)

Written without a product brief, so each of these is a guess to confirm.

## Rules

- **10:1 grain check**: total carbohydrate ÷ dietary fiber ≤ 10 passes (10:1 exactly passes).
  The caller says whether the product is a grain product; there is no detection yet.
  Zero fiber with carbohydrate fails; zero carbohydrate is "not applicable".
- **Sugar budget**: default 25 g/day of added sugar (AHA, women). 36 g (AHA, men) and 50 g
  (FDA Daily Value) are options. When Added Sugars is missing (pre-2016 labels), Total Sugars
  is used as an upper bound and the result says so.
- **10 g per-meal flag**: raised when one meal has *more than* 10 g; exactly 10 g is not flagged.
  It is a flag, not a fail; the verdict fails only when the day's budget is exceeded.
- **Calorie share**: share of a 2,000 kcal day (configurable), plus the fat/carb/protein split by
  9/4/4 kcal/g and the share of calories from added sugar.
- **Protein density**: grams of protein per 100 calories, shown for information and never as a pass
  or fail, because nuts, beans and whole grains fall short of 10 g and are still nutritious. The 10 g
  benchmark is a rule of thumb, not an official standard; [Penn State Health](https://www.pennstatehealth.org/sites/default/files/Hershey%20Medical%20Center/Surgical-Weight-Loss/Finding-Foods-High-in-Protein.pdf)
  teaches a version of it. Not called "10:1", which would clash with the grain check.
- **Sanity checks** allow for FDA label rounding (about 0.5 g per gram value, 10 kcal for calories)
  and the 20% calorie tolerance. Fiber may count 0 to 4 kcal/g, so high-fiber foods don't trip the
  calorie check.

## Parser

- Labels are matched on letters only (spaces, digits and line breaks ignored) with a small edit
  distance, so "Calorles", "TotalFat" and "Carbo-\nhydrate" all match.
- "Less than 1g" is recorded as 0.5 g.
- A gram value with no unit that ends in 9 ("89") is read as "8g". When a %DV is printed, it decides
  between the two readings. With no %DV this guess can be wrong for a real 39 g, at low confidence.
- Confidence starts at 0.95 and is lowered for label misspellings, look-alike characters, missing or
  wrong units, disagreement with %DV, and failed sanity checks. The weights are hand-set, not
  calibrated on data yet.

## Synthetic panels

- Only the 2016 vertical standard layout is rendered (no tabular, linear, dual-column or pre-2016).
- Text uses system fonts (Helvetica/Arial on macOS). Output is byte-identical for a seed on one
  machine, but may differ on machines with other fonts.

## OCR end-to-end test

- Engine: tesseract.js with the `@tesseract.js-data/eng` model from npm, so it runs offline and is the
  same engine the browser app can use. Page mode "single block" (PSM 6) did best: 66/91 against 54/91
  for automatic layout. A 2× upscale and Otsu binarization made results slightly worse, so there is
  no preprocessing.
- Baseline on 2026-12-18: 67/91 fields. Clean, glare, skew and low light read 13/13; curve 11/13;
  blur 1/13; all degradations at once 3/13.
- The test fails if any wrong value has confidence ≥ 0.8, because the app would trust it.
- Calories a label can't print (anything not 0, a multiple of 5 up to 50, or a multiple of 10) are
  now a sanity error. This caught "110" misread as "1".

## Blur

- `readLabel` (src/ocr/pipeline.ts) estimates blur from edge sharpness. Below 1.2 px it does one OCR
  pass, as before. At or above, it OCRs three versions (grayscale original, unsharp mask at the
  estimated sigma ×2, Richardson-Lucy deconvolution, 10 iterations) and votes per field
  (src/parse/merge.ts). Agreement keeps confidence; a lone or disputed reading loses it.
- Measured on a 24-image blur set (4 panels × 3 severities × 2 seeds) and the 7 samples:

  | Setup | Blur set | Wrong at ≥0.8 | Samples |
  |---|---|---|---|
  | Single pass (before) | 71/312 (23%) | 4 | 67/91 |
  | Best single sharpening (unsharp) | 199/312 (64%) | 6 | 67/91 |
  | Vote of three, blurry images only | 197/312 (63%) | 0 | 80/91 |

  The vote was chosen for calibration: almost the same accuracy as the best single setting,
  and no confidently wrong values.
- Not helpful: 2× upscaling, Otsu binarization, the non-int Tesseract model.
- Known limits: the heaviest blur (sigma about 2.9 px on 20 px text) still reads only calories.
- Lost decimal points (fixed): blurred "1.5g" reads as "1 59". Fat is printed in 0.5 g steps below
  5 g, so on fat lines only, a whole number under 5 followed by a lone "5g"/"59" becomes X.5 g.
  Misspelled "Less than" ("Loss than", "Loss Ban") within 3 edits of "lessthan" now counts as less
  than. This took the blur set from 197/312 to 206/312 (66%) and wrong values from 14 to 5, all
  below 0.6 confidence. Blurry images cost three OCR passes plus deconvolution (about 1 s each
  in Node).
- The blur parameters were picked on the same synthetic set they are measured on; real photos
  may want different settings.

## OCR engine: Apple Vision (2026-12-18)

Benchmarked on the 7 samples and the 24-image blur set, same parser and scoring for every engine,
each inside the sharpen/vote pipeline:

| Engine | Samples (91) | Blur set (312) | Wrong at ≥0.8 | 31 images |
|---|---|---|---|---|
| Apple Vision (`VNRecognizeTextRequest`, accurate) | 86 (95%) | 239 (77%) | 0 | about 10 s |
| RapidOCR (PaddleOCR PP-OCRv4, ONNX) | 84 (92%) | 206 (66%) | 0 | about 20 s |
| Tesseract 5 (tesseract.js, LSTM) | 80 (88%) | 206 (66%) | 0 | about 33 s |

- Vision is now the default in `eval/ocr/` on macOS (a small Swift helper, `eval/ocr/vision/`,
  compiled on first use into node_modules/.cache with `xcrun swiftc`). Tesseract is the fallback
  elsewhere; `OCR_ENGINE=vision|tesseract` overrides. The end-to-end test has floors per engine.
- Vision only exists on Apple platforms. The browser app can't call it directly: it needs a
  native shell (iOS/macOS app, or Capacitor/Tauri with a Vision plugin) or a local service. If
  the app must run in any browser, RapidOCR's ONNX models (onnxruntime-web) were the best
  browser-capable option measured; Tesseract also runs in the browser.
- Not measured: PaddleOCR itself, docTR and EasyOCR (their weights weren't downloaded), and the
  local vision LLMs (stopped part way when Vision was chosen).

## Heavy blur (2026-12-18)

- Deconvolving at the full estimated blur over-sharpens and rings. On a heavy-blur tuning set
  (4 panels × severity 0.62/0.70/0.78 × 2 seeds) Richardson-Lucy at 0.7× the estimate read 43% of
  fields, against 24% at 1.0× and 9% at 1.2×; 30 iterations beat 10.
- Blurry images now get: unsharp mask, Richardson-Lucy (0.7×, 30 iterations), and that deconvolved
  image upscaled 2×. The original is no longer one of the votes. Still three OCR passes.
- Chosen on the tuning set (31% → 54%), then checked once on a held-out set with other seeds and
  severities (0.66/0.74/0.82): 55% → 74% of fields, wrong values 14 → 10, none at ≥0.8.
- With Vision: heaviest level of the blur set 38/104 → 64/104, whole blur set 239 → 267/312 (86%),
  samples 86 → 87/91. With Tesseract (not tuned for): blur set 206 → 212/312, samples 80 → 78/91.
- Cost: a blurry image takes about 1.2 s in Node (deconvolution at 30 iterations plus three
  Vision passes), up from about 0.7 s.

## Real photos: Open Food Facts (2026-12-18)

- `npm run fetch:off -- 80` downloads US products' nutrition-panel photos and per-serving values
  from Open Food Facts into eval/real/off/ (gitignored; images CC BY-SA, data ODbL, attribution in
  eval/real/off/attribution.json). The classic search API now needs an account, so it uses
  search.openfoodfacts.org for barcodes and the product API (paced at one request per 3 s; it
  rate-limits bursts) for values. Only values that fit FDA label rounding are kept as ground truth;
  "as prepared" values are ignored. 80 products kept of 296 checked.
- `npm run eval:real` scores the main set: 65 products with US/Canada barcodes and non-zero values.
  The other 15 are imports (their photo is often the foreign label) or water.
- **OFF values are often wrong.** Every product with a wrong value was checked against its photo
  (eval/real/audit.json). Of 56 "wrong" values, 35 were OFF's: other serving sizes (2 slices vs 1,
  per container vs per serving), other flavors, plain typos (Nutella at 0 g fat), and "less than"
  conventions. With the photo's value as truth:

  | | Raw OFF values | Audited |
  |---|---|---|
  | Fields correct, Vision | 76% (532/704) | 81% (562/692) |
  | Wrong at ≥0.8 confidence | 38 | 6 |
  | Fields correct, Tesseract | | 51% (351/692) |

- At confidence ≥0.9, 99% of Vision's reads are right (477 values).
- Fixed from this set: calories that OCR groups with the "Amount per serving" line above the label
  (calories 35 → 46 of 65).
- Two-column labels (per serving / per container, cereal / with milk; 7 of 65 photos) are detected
  from their headings. The first column is never larger than the second, so of two adjacent values
  the parser takes the smaller (OCR sometimes puts the second column first on a row); with only one
  value read, confidence drops by 0.3 because OCR often drops the first column's number entirely.
  Wrong at ≥0.8 confidence: 6 → 1; at ≥0.9, 450 of 450 reads right. The misses left on those
  labels are values Vision never returned, so the parser can't recover them.
- Still weak on real photos: two-column labels (per serving / with milk, per container) where the
  parser can take the second column (now flagged with low confidence, see above); sideways (tabular) layouts; serving size (64%); small or far
  panels. Missing values (107) outnumber wrong ones (23) about 5 to 1.
- Caveat: the audit only checked products with a wrong value. A field where OFF and the OCR made
  the same mistake would be scored correct, which is unlikely but not checked.

## Missing values (2026-12-18)

On the real photos, 86 of 107 missing values never reached the parser, but most of those were
recoverable from text the parser ignored. Changes:

- "Not a significant source of sat. fat, trans fat, cholest., fiber, ..." is the FDA short
  format's way to declare those nutrients as zero; each named one is now read as 0 (confidence
  0.9, less for OCR misspellings). A value read from the panel always wins over the sentence.
- Spellings: "Cholest.", "Serv Size", "Amount p. serving 150", Canadian bilingual labels
  ("Fat / Lipides", "Carbohydrate / Glucides", "Trans / trans", "Saturated / saturés").
- Label matching prefers the longest alias unless its OCR errors outweigh the extra letters:
  "Total Carbohydrato 8g" was read as "Total Carb" + "ohydrato", and the "o" as a zero.
- Serving size printed away from its label: the first "(N g)" after a household measure
  ("3/4 cup cereal (55g)", "2 1bsp (37g)"), confidence 0.78. It also replaces a bare "19g" read
  after "Serv. size", which on Nutella was the added-sugars row.
- When a read finds fewer than 6 nutrients, the image is also OCR'd as nine overlapping
  half-size tiles zoomed 2×, merged by vote among the tiles that read each field, and used only to
  fill gaps. 3× zoom was no better and slower. On the real set it runs on 2 photos.
- Audit: two photos excluded (no panel in the photo; a Supplement Facts panel), one more OFF error.

| Real photos (Vision, audited) | Before | After |
|---|---|---|
| Fields correct | 81% (563/692, 65 photos) | 90% (600/670, 63 photos) |
| Missing | 107 | 45 |
| Wrong at ≥0.8 confidence | 1 | 1 |
| Photos read perfectly | 24/65 | 33/63 |

Synthetic (Vision): samples 87 → 89/91, blur set 267 → 273/312, none wrong at ≥0.8.
Most of the 45 still missing aren't printed on the label (Canadian labels have no added sugars,
the honey label omits saturated fat and fiber, drinks give serving size in mL), or OCR saw no
number (Coke Zero's "0"); one bread photo yields almost no text at all.

## 250 real photos, audited (2026-12-18)

The OFF set grew from 102 to 250 products (227 scorable after US-barcode and zero-value filters).
On the 166 new photos the raw score was 82% with 89 values wrong at ≥0.8 confidence; looking at the
photos, most of those were OFF's mistakes, not the reader's. 70 photos were checked by eye:
77 OFF values corrected, 18 "less than 1 g" values set to the X/2 convention, 3 more photos
excluded (a generated diet-app card, a torn bilingual pouch, a sideways strip). The audit now
holds 133 corrections and 5 exclusions.

Parser fixes from the photos the audit left wrong:
- Two-column labels whose serving is the second column (a pouch, a bowl): the serving-size
  measure is matched against the column headers ("Per 1/4 cup", "Per pouch") to pick the column;
  headers are found by lookahead so "Per Per sup" (OCR) still counts as two headers.
- "Calories 280 440 %DV" read 440 as %DV; no %DV is read after calories now.
- A number followed by "% <word>" ("25% less sugar") is a claim, not calories.
- A weak first read of a label (<0.8) is replaced by a later one that is clearly stronger
  (more than 0.1); a stronger first read is kept, so an old label's footer doesn't win.
- A value reached by skipping words is trusted less (−0.25).

| Real photos (Vision, audited, 227) | |
|---|---|
| Fields correct | 89% (2139/2415) |
| Wrong / missing | 74 / 202 |
| Wrong at ≥0.8 confidence | 6 (16 before these fixes) |
| Right at 0.9+ confidence | 100% (1676) |
| Photos read perfectly | 128/227 |

The 6 left are one-off layouts (a sideways bar footer, a curved shake bottle, glare on a bun
bag, a 160 read as 150), left as known limits rather than tuned for.

## OCR cache (2026-12-18)

`eval:ocr` and `eval:real` keep each OCR result in `eval/out/ocr-cache/`, keyed by the engine
(Vision: a hash of VisionOCR.swift; Tesseract: version and settings) and the exact pixels sent.
Parser changes then re-run without OCR; any change to the image filters changes the pixels, so
stale text can't be reused. `OCR_CACHE=0` turns it off. The unit tests never use it.

On the 227 real photos a cached re-run gave identical results and took 208 s instead of 450 s
(471 OCR calls, 1.8 MB of text). The rest is decoding and deblurring the photos before OCR; a
parse-only re-run from saved text would remove that too.

## The app (2026-12-18)

`npm run app` serves the page and a local API (`POST /api/read`) from one process on
127.0.0.1:5173. The API runs the same `readLabel` pipeline as `eval:real`, with Apple Vision, so
the app reads as well as the table above. It listens on loopback only, because it runs OCR on
whatever it's sent; photos are read in memory and never saved.

- The browser scales photos to a 2000 px long edge before upload (which also applies the camera's
  rotation), matching the eval.
- Each value shows a trust band from the eval's confidence bands: high (0.9+, right 100% of the
  time), check (0.6–0.9, ~96%), low (<0.6, ~57%).
- Every value is editable, and the checks re-run as you type. Settings the label can't give
  (grain product or not, servings eaten, sugar budget, sugar already eaten, calorie target) are
  asked for; the grain question defaults to No, so the 10:1 check never runs on a non-grain food.
- Settings are not saved between visits yet.

## PWA (2026-12-18)

The app is installable and opens offline. Choices:
- A hand-written service worker (pwa/sw.template.js) filled in at build time by a small Vite
  plugin with the exact built files and a version hash, instead of a plugin dependency. The
  whole app is about 250 kB, so all of it is cached on install.
- Pages are network-first (a rebuild shows on the next visit); built files cache-first (their
  names change with their content); `/api/` is never cached, so photos and readings never land in
  the cache. Each rebuild gets a new cache and the old one is deleted.
- `npm run app` now builds and serves dist/, because the service worker needs stable files;
  `npm run app:dev` keeps Vite's live reload, without the service worker.
- Offline, or with the server stopped, the page says photos can't be read, disables the photo
  buttons, and keeps manual entry: the rules run in the browser. It re-checks the server when
  the window regains focus or the network returns.
- Only the person's daily targets (sugar budget, calorie target) are saved, in localStorage.
  "Grain product", servings and sugar eaten today describe one meal and start fresh.
- The server still listens on 127.0.0.1 only. A phone can't use it yet: it would need the server
  on the local network and HTTPS (service workers only run on HTTPS or localhost).

## Phone access (2026-12-18)

`npm run app:phone` adds two listeners on the Wi-Fi next to the Mac-only one (127.0.0.1:5173):
HTTPS on :5174 for the app and API, and plain HTTP on :5175 serving only a setup page and the
certificate to install.
- HTTPS because a phone runs the service worker (offline, Home Screen install) only on HTTPS.
  The certificate comes from a private authority made with openssl on first run, rather than
  mkcert, so nothing needs installing on the Mac and the Mac's own trust store is left alone.
- The authority is name-constrained to `.local`, `localhost` and private address ranges, and
  the constraint is critical: `openssl verify` rejects a certificate it signs for a public name
  ("permitted subtree violation"). Installing it on a phone therefore can't let anyone
  impersonate real websites, even if `.certs/ca.key` leaked.
- The server certificate (397 days, within Apple's limit) names the Mac's Bonjour name and its
  current Wi-Fi address. It's re-issued automatically when the address changes; the authority
  stays, so the phone never needs a second install.
- Pairing: other devices get the page, but photo reading (`/api/read`) needs a device key. A
  device gets it by entering the 6-digit code printed in the Mac's terminal. The code is
  single-use, changes after 5 wrong tries, and is never shown over the network. The key (32
  random bytes) is saved in `.certs/device-key` and the phone's localStorage, so pairing survives
  restarts. Requests from the Mac itself (loopback) need no key.
- Verified from the Mac through its Wi-Fi address (so the server saw a non-loopback device):
  certificate valid by name and address with the authority, refused without it; photos refused
  before pairing; wrong code refused; right code accepted once; paired photo read correctly.
  Not verified on an actual phone.

## Browser-only version on GitHub Pages (2026-12-18)

`npm run build:pages` (vite build --mode pages) makes a version with no server: photos are read in
the browser by the same readLabel pipeline, with Tesseract compiled to WebAssembly in place of
Apple Vision. A GitHub Actions workflow deploys it to Pages on every push to main.
- Nothing leaves the visitor's device, and the page fetches nothing from other sites: Tesseract's
  worker, engine and English model are copied into the build (pwa/tesseract.ts) instead of loading
  from a CDN. Checked in the browser: every request, including the reader's worker, went to the
  site itself.
- The first photo downloads about 7 MB (one of three engine builds, by browser support, plus the
  model); the service worker keeps them, so reading works offline afterwards.
- All paths are relative, so the same service worker and manifest work at / (Mac server) and
  under /nutrition-label-checker/ (Pages).
- Accuracy: the synthetic cereal panel read 12/12 correctly. A blurry real bread photo read 9/12
  values in 14 s, with three wrong (calories 701 for 70, carbohydrate 145 for 14, fat 0 for 0.5);
  every wrong value was marked low and the two marked high were right, and the consistency check
  flagged two problems. The page says the reader is less accurate and asks to check every value.
- The read pipeline (blur estimate, sharpening, deconvolution, tiling, parsing) runs in a worker
  (src/app/readerWorker.ts), so the page stays responsive. The worker hands each OCR pass back to
  the page, which passes it to Tesseract's own worker; that avoids starting a worker from a worker,
  which not every browser supports. On the blurry bread photo the longest freeze went from
  1,980 ms to 8 ms (10 long tasks, 2.9 s blocked → none), with identical values and time.

## Allergens, Mac version (2026-12-19)

The Mac version checks a photo of the ingredient list for the user's allergens, reusing the Food Allergen
Scanner project's work: its synonym dictionary (`src/allergens/allergen_synonyms.json`, 1,639 terms mapped to
the nine FDA major allergens, 276 overrides, ODbL) and a TypeScript port of its reference matcher
(`src/allergens/matcher.ts`). The browser-only version first left the feature out, because its reader is
much weaker; it has it now (see "Allergens in the browser version" below).

- **Same answers as the reference.** `eval/allergens/parity.ts` runs matcher.py and the port on all 4,051
  products of that project's text test set plus the 43 texts in its test_matcher.py: 4,094/4,094 identical.
  On that set the matcher finds 96-100% of allergens per allergen with 95-98% precision (that project's
  README; agreement with Open Food Facts, which shares the taxonomy).
- **Reading.** The server makes one more Apple Vision pass on the photo and returns Vision's own text lines
  with confidence and position; the check runs in the page, so the allergen choice never leaves the device.
  The Vision helper's nutrition text is unchanged (identical on 30 real photos), but its source changed, so
  the OCR cache re-reads once.
- **What is checked.** As in the allergen app: from the "Ingredients" heading on, plus earlier "Contains" or
  "May contain" lines; red for a plain match, amber for may-contain wording, flagged terms (misreads, refined
  oils, dairy and "-free" claims) or reading problems; gray only when nothing was found, and never "safe".
- **Two changes from the allergen app, both from real photos:**
  - Text outside the ingredient list is checked too, as amber ("found outside the ingredient list"). On a
    tilted chocolate photo, row-merged lines put "ALMONDS…, SOY LECITHIN" before "INGREDIENTS", the
    heading rule dropped them, and the result was gray. Vision's own lines (instead of the rows the nutrition
    reader builds) fixed that photo; the amber rule makes sure no read text is ever dropped.
  - Lines at confidence 0.5 count as hard to read (the allergen app: below 0.5). Vision's line confidences
    are coarse (0.3, 0.5, 1.0), and a 0.5 line held "W.oat" for "Wheat".
  - A photo with no ingredient list and no allergen words says "No ingredient list found" instead of gray.
- **Real ingredient photos** (`eval/allergens/photos.ts`: 34 Open Food Facts products from that project's
  test split, ingredient photo vs the same product's typed ingredient text, all nine allergens): 82 of 88
  allergens in the typed text were also found in the photo (93%). The 6 misses: 4 on a photo where the
  ingredient text is unreadable (the result says no list was found), "W.oat" for "Wheat", and "soybeon" for
  "soybean" (that result was amber for other allergens). No photo was gray while missing an allergen.
  27 allergens were found only in the photo, mostly facility statements the typed text leaves out.
- **Matcher fix, ported from the reference (same day).** Two flaws found on these photos were fixed in
  matcher.py and its Swift port, then here: a phrase no longer spans a comma, semicolon, colon or bracket
  unless the dictionary term has punctuation there ("Soy, Milk" was "soy milk", missing milk), and allergens
  named after "contains none of", "does not contain", "free of/from" or "made without" are amber
  (`negated_claim_review`, with a note in the app) instead of red. Parity: 4,111/4,111 texts (the test set
  plus test_matcher.py's 60 texts), and 68/68 texts read from the photos. On the photos, the spice mix's
  facility line now finds milk, and the Candy Necklace's "contains none of the following" is amber, not
  red for eight allergens. Still open in the reference: a negation list split by semicolons ("free of
  milk; eggs") loses its scope at the semicolon.

## Browser reader accuracy (2026-12-19)

Measured with `OCR_ENGINE=tesseract npm run eval:real` on the 227 audited real photos (same model and
settings as the browser reader). `CONCURRENCY=n` now reads n photos at once, each with its own engine, so
a full Tesseract run takes about 7 minutes. Each engine's reading options live in `src/ocr/engines.ts`,
used by the evals, the browser reader and the server, so all three measure and run the same thing.

| Tesseract, real photos | Correct | Wrong | Missing |
|---|---|---|---|
| Before | 1,435 (59%) | 322 | 658 |
| + turn sideways photos | 1,487 (62%) | 331 | 597 |
| + enlarge photos under 1,400 px | 1,503 (62%) | 317 | 595 |
| + two parser fixes | 1,505 (62%) | 315 | 595 |

- **Turning** (`tryRotations`): when the first read finds fewer than 6 values, one plain pass with the
  photo turned a quarter each way; if one reads at least 2 more values, the photo is read turned. Vision
  finds rotated text itself, Tesseract returns noise. 7 photos were turned, reading 52 of 81 values.
- **Enlarging** (`minLongEdge`): Tesseract reads small text poorly ("0g" as "9"). Enlarging to 2,000 px
  read a little more (1,511, 293 wrong) but grew 140 sharp photos about 4× in pixels, so about 4× the
  reading time in the browser; 1,400 px kept two-thirds of the gain. In the browser a small sideways photo
  read in 5.4 s, a sideways one 3.9 s.
- **Parser** (shared, so Vision was re-measured: unchanged at 2,139/2,415, 74 wrong, 6 wrong at ≥0.8):
  calories no label can print lose a last digit that is a table line ("160|" read as 1601 → 160); and a
  last "3" or "8" with no unit is read as the "g" when the printed %DV agrees ("223 8%" → 22 g).
- Still the main losses: wrong digits in noisy reads and whole photos Tesseract can't read (8 photos
  with nothing read). The page keeps asking people to check every value.

## Allergens in the browser version (2026-12-19)

The browser-only version now checks ingredient lists too. Measured first, with
`OCR_ENGINE=tesseract npx tsx eval/allergens/photos.ts run` on the same 34 Open Food Facts ingredient photos
as the Mac version (Tesseract lines come from `src/ocr/tesseractLines.ts`: lowest word confidence per line,
bounds as fractions of the photo).

| 34 ingredient photos | Vision (Mac) | Tesseract (browser) |
|---|---|---|
| Allergens in the typed text found in the photo | 82/88 (93%) | 58/88 (66%) |
| Someone allergic to just that one allergen, when missed, sees | check 2, no list 4 | check 11, no list 19 |
| Misses shown as gray "none found" | 0 | 0 |
| Allergen absent: gray "none found" (a usable answer) | 54 of 218 | 0 of 218 |

- The check is safe with the weaker reader for the reason the Mac version is: missing text, low confidence
  or no "Ingredients" heading turns the result amber or "no list", never gray. Tesseract hardly ever gives
  gray at all, so in practice it spots allergens and otherwise sends people to the label.
- Its layout mode stays single-block: automatic layout found 56%, sparse text 64%. Enlarging the photo to
  2,000 px found 59 instead of 58, not worth the time.
- The page says how it measured ("about 2 in 3 of the allergens") next to the choices and under every
  result, and a gray result becomes amber: "None of your allergens found, but this reader often misses words".
- The lines are read in one extra Tesseract pass, only when allergens are chosen; a bagel ingredient photo
  took 9 s in all (most of it the nutrition reader looking for a panel that wasn't there). Choosing allergens
  after a photo was read says to choose the photo again rather than re-reading it unasked.
- The dictionary (about 300 KB) loads with the allergen section, after the page, not with it.
- Not done: turning a sideways ingredient photo (the nutrition reader's turning decides by nutrition values);
  two allergen-free products whose "free from" statements Tesseract misread came out red, a false alarm.
- Why Tesseract misses (its 30 misses): 15 on 7 photos it read as noise (curved, shiny or busy packaging,
  or a nutrition panel beside the list taking over the single block); 10 on 5 photos with the list read but
  a word garbled, a line dropped or the heading lost; 5 on 2 photos Vision missed too. The page lists all of
  this under "How well allergen checking works", and says it doesn't replace a doctor's or allergist's advice.

## Browser reader on noisy ingredient photos (2026-12-19)

Most of Tesseract's allergen misses were photos it read as noise although the text is clear (a chocolate
list on green, a sardine can with three columns, white text on an orange bag under a nutrition panel).
`eval/allergens/variants.ts` reads each photo several ways, caches the lines, and scores each way and
ways of combining them. Tuned on the first 34 photos, then checked on 21 newly downloaded ones.

| Tesseract, allergens found | 34 tuning photos (88) | 21 new photos (85) |
|---|---|---|
| Whole photo (before) | 58 | 56 |
| Contrast stretch / sharpen / Sauvola threshold alone | 54 / 55 / 49 | - |
| Best reading of several, chosen by ingredient words | 58-61 | - |
| Whole photo + each half, merged | 67 | 66 |
| Whole photo + four halves, merged | 69 | 68 |

- Whole-photo clean-ups don't help on balance: a threshold fixed the chocolate photo (uneven light on a
  speckled background) but broke others. Turning found nothing (none of these photos is sideways).
- What helps is reading parts: Tesseract's single-block mode garbles columns and side-by-side panels, and a
  half often holds one column. Merging is per allergen (`checkReadings`): found in any reading counts,
  red if any reading has it plainly. "None found" and "no list", the heading and reading warnings come
  from the whole photo only, because a part can cut the list off: on its own a top-half reading showed 5
  missed allergens as "none found". Merged, no missed allergen was shown gray.
- Left and right halves (3 readings, the halves at 55% width each) keep most of the gain of four halves
  (5 readings) at about two-thirds of the time; a sardine photo read in 5.4 s in all in the browser.
- On all 55 photos: Tesseract 114 → 133 of 173 (77%), reported-but-not-in-the-typed-list 25 → 31 of 322;
  Vision 160 (92%), 36. Still missed: 23 on 9 photos no part of which reads; 7 garbled; 10 Vision misses too.
- Choosing a reading by counting ingredient words used a vocabulary from the allergen project's dev split
  (only for the experiment; nothing from it is in the app).

## Ingredient photos skip the panel fallbacks (2026-12-20)

On ingredient photos the nutrition reader ran every fallback looking for a panel that isn't there: the
blurry passes (one at twice the size), turning, then nine zoomed tiles. `eval/real/cost.ts` counts the work
(OCR passes and megapixels sent to the engine; Tesseract's time grows with pixels). Before: 11.9 reads and
27.3 MP per ingredient photo, against 4.7 and 9.0 per nutrition photo; a bagel ingredient photo took 9 s in
the browser, a cashew bag 33 s.

- After the first reading (the first blurry pass for a blurry photo), `looksLikeIngredientsOnly` checks the
  text: "Ingredients" (up to 2 misread letters) or three common ingredient words, and none of the panel's own
  words (Nutrition Facts, Serving size, Calories, Total Fat, Daily Value, ... up to 1-2 misread letters; not
  "protein" or "sodium", which ingredient lists use). With fewer than 2 nutrient values read, the reader stops.
- Ingredient photos: 5.3 reads and 13.8 MP each (from 11.9 and 27.3); 29 of 55 stop early. The bagel photo
  reads in 1.8 s. The rest are photos that also show a panel (12, which keep the fallbacks on purpose) or that
  read as noise, where nothing says what they are.
- Nutrition photos: not one of the 227 took a different path, with Tesseract or Vision, so accuracy is
  unchanged (1,505 and 2,139 values correct).
- The page says "This looks like an ingredient list, so it wasn't searched for a nutrition panel."

## Cheaper zoomed tiles for Tesseract (2026-12-20)

The tile fallback (a panel small in the frame) reads nine overlapping half-size tiles zoomed 2× up to
2,400 px: about 27 MP of reading per photo that needs it. The layout is now an option (`tiles` in
`ReadLabelOptions`), measured with `READ_OPTIONS` on the 227 nutrition photos and `eval/real/cost.ts`.

| Tesseract tiles | Values correct | Wrong | Wrong at ≥0.8 | MP per nutrition photo | MP per ingredient photo |
|---|---|---|---|---|---|
| 3×3, 2× up to 2,400 px (before) | 1,505 | 315 | 32 | 9.0 | 13.8 |
| **3×3, 1.5× up to 2,000 px** | **1,508** | **305** | **29** | **7.4** | **10.8** |
| 2×2 of 60%, 2× | 1,481 | 292 | 29 | 7.7 | 11.3 |
| 2×2 of 60%, 1.5× | 1,480 | 294 | 29 | 6.6 | 9.4 |
| 3×3, no zoom | 1,487 | 303 | 27 | 6.2 | 8.7 |

- 1.5× keeps the nine tiles and cuts each tile's pixels by 44%; it reads slightly more right and fewer wrong,
  so it is the browser version's layout now. Fewer tiles miss panels that fall between them; no zoom leaves
  small text too small.
- Vision with the same tiles: 2,139 correct either way, 76 wrong instead of 74 (none at ≥0.8). Vision is fast
  and gains nothing, so the Mac version keeps 2×.
- Timed in Node on the cashew ingredient photo (a blurry photo showing part of a panel): 26.7 s → 23.2 s, the
  nine tile readings 7.2 s → 4.8 s. The largest single cost there is not the tiles but the blurry pass read at
  twice the size (3,000×4,000 px, 8.8 s), plus about 5 s of deconvolution.


## Saved foods and today's sugar (2026-12-30)

- **What is kept** (localStorage, `src/app/foods.ts`): each food's name, corrected values and grain answer; for
  today, each meal's name, servings and grams of sugar. Verdicts are worked out again, so they follow the current
  targets. A log entry has its own grams, so editing a food doesn't change what was eaten.
- **Not kept:** photos (the page says they never leave the device), and allergen results: recipes change, so an
  old "none found" could be dangerous.
- "Added sugar already eaten today" is no longer a setting: it is the log's total plus "Other added sugar today".
  A meal just logged is left out of "already eaten" while its label is on screen, so it isn't counted twice.
- Values marked check or low have to be confirmed or corrected before saving or logging, because a saved mistake
  repeats. This can't catch a misread the reader was sure of.
- A new photo clears the old values while it is read, so they can't be saved under the new food's name.
- Changes start from what is stored, not what the page last showed, so two open tabs don't undo each other.

## A serving size whose "g" is read twice (2026-12-30)

- The browser version read the sample granola bar's "(35g)" as "(359g)" and showed 359 g as high (95%). The rule
  for "g" read as "9" only covered a missing unit, "(359)".
- A size of three or more digits ending in "9g" is now questioned when the size without the 9 still holds the
  label's fat, carbohydrate, protein and calories. For a small item (bar, slice, cookie, tbsp, ...) the 9 is
  dropped; anything else, such as a 249 g cup, keeps its value. Both are marked to check.
- Old and new parser compared on all 5,753 cached readings: one changed, "1 Bar (459g)" to 45 g. None of the
  readings behind the 227 real photos changed, so accuracy stays at 1,508 (Tesseract) and 2,139 (Vision) of 2,415.

## Allergen words read one letter wrong (2026-12-30)

On a real creamer bottle Apple Vision read "SOYBEAN" as "SUYBEAN" at full confidence, so the app said "Contains
Milk" and nothing about soy. The matcher only undoes a few fixed confusions (rn/m, 0/o, ...).

- Words one letter from a common allergen word now show that allergen as amber: "suybean" (may be "soybean"
  misread: check the label). Never red, and only when no reading names the allergen properly.
- It sits in `check.ts` and `misreads.ts`, not `matcher.ts`, which must keep giving matcher.py's answers
  (`parity.ts`: 4,111 of 4,111 still match).
- A short word list, not the whole dictionary: rare terms are one letter from everyday words (plaice/place,
  dairy/daily, krill/grill, perch/peach). The exceptions came from the dev half of the allergen project's typed
  lists and the system word list.
- 55 ingredient photos: Vision 160 -> 161 of 173, reported-but-not-listed 36 -> 37 (that one is really on the
  package: "ALMONOS" for "ALMONDS"). Tesseract is unchanged at 133 and 31.
- The same photos through the Mac app itself, whose browser shrinks them first (Vision reads slightly
  differently): 156 -> 158 of 173, reported-but-not-listed 34 -> 35 of 322, gray when absent 89 of 322. The page
  quotes these. Before, someone allergic only to soy saw gray "none found" for the creamer; now no listed
  allergen is gray on any of the 55.
- 2,027 typed lists held out (test half): 5 warnings, each a misspelled allergen, none an everyday word.
- Limits: words under five letters (milk, eggs, soy, fish) and words with two wrong letters are still missed.

## "On equipment that also processes..." is a may-contain statement (2026-12-30)

A walnut bag "processed on equipment that also processes ... milk, soy, wheat" showed "Contains milk". The matcher
knows "on shared equipment" but not this wording, so `check.ts` puts the known phrase in front of it ("equipment"
or "facility" + "that/which (also) processes, makes, handles..."); `matcher.ts` stays the same as matcher.py.

- Every changed result was read: 7 on 2 of the 55 photos and 19 in the 4,051 typed lists, all named in such a
  statement, none an ingredient.
- A "Contains" after the statement stays plain even when the period between them wasn't read.
- These allergens now read "May contain milk" on the page instead of "Milk, check carefully".
- Browser version: a half can cut the statement's start off ("processes milk, soy"), and red from any reading won.
  Now, when the whole photo names an allergen only in a warning, a half's copy of that same line (same height, at
  least half its words) doesn't count for it. The allergen anywhere else in the half still does. On the 55 photos
  17 results went from "Contains" to "may contain", each read and each in such a statement; none disappeared.
