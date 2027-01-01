# Nutrition Label Checker

Reads a photo of a US Nutrition Facts panel and checks the numbers against simple
rules: the 10:1 carbohydrate-to-fiber rule for grain products, a daily added-sugar
budget, and the share of daily calories per serving. It also shows protein density (grams of
protein per 100 calories), as information rather than a pass or fail, and checks a photo of the ingredient
list for the allergens you choose (see [Allergens](#allergens)), most reliably in the Mac version.

**Try it in your browser:** https://overhere01.github.io/nutrition-label-checker/ — photos are
read on your device and never uploaded. That version uses Tesseract in the browser, which misses
more values than the Mac version below, so check every value marked *check* or *low*.

## In plain terms

A nutrition label gives you a dozen or so numbers and leaves you to work out what they mean. This app is like a
friend who reads the label with you: you take a photo, and it does the reading and the arithmetic.

1. **It reads the photo.** The app finds the words and numbers on the label and works out which number belongs to
   which line, such as 20 g to carbohydrate and 3 g to fiber. If the photo is blurry, it sharpens it, reads it
   several times and compares the readings.
2. **It tells you how sure it is.** Each number is marked *high*, *check* or *low*. The app also looks for numbers
   that can't be right together, such as more fiber than total carbohydrate, which usually means a digit was
   misread. You can correct any number, and the results update.
3. **It compares the numbers with simple rules:**
   - **Is this a good whole-grain choice?** For foods like bread and cereal, it looks for at least 1 g of fiber for
     every 10 g of carbohydrate. Bread with 20 g of carbohydrate and 3 g of fiber passes; one with 13 g and 1 g
     doesn't. You tell the app whether the food is a grain product.
   - **How much of today's sugar is this?** It compares the added sugar with a daily limit you can change (25 g to
     start with) and counts what you've already logged today.
   - **How much of today's calories is this?** It shows the share of your daily target (2,000 to start with).
   - **How much protein do you get for the calories?** This one is for information, not a pass or fail.

It can also look through a photo of the ingredient list for allergens you choose, including their less obvious names:
whey, for example, is milk. It can miss some, so it never tells you a food is safe, and you should always read the
label yourself.

The checks are fixed rules, not an AI's opinion, so the same numbers and settings always give the same result. Your
photos aren't sent to an online service: they're read in your browser or, if you run the app yourself, on your own
computer. The rules are rough guides to a food, not a verdict on your diet or medical advice.

## Run the app

```bash
npm install
npm run app       # builds, then serves http://localhost:5173
```

Drop, paste or choose a label photo. It's read on this computer with Apple Vision (macOS with
the Xcode command line tools; Tesseract elsewhere, which is much weaker on real photos). Check
any value marked *check* or *low* against the label, fix it in the table, and the verdicts update.

It's a PWA: in Chrome or Edge use **Install app** (or the install icon in the address bar); in
Safari use File → Add to Dock. Once opened, it works without the server for typed-in values;
reading a photo needs `npm run app` running. Your sugar budget and calorie target are remembered.

### Saved foods and today's sugar

Under **Keep this food**, name a checked label to save it, or tap **I ate this** to add it to **Added
sugar today**. Values the reader was unsure of must be confirmed against the label first. A saved food opens
again without a photo, and **Ate it** adds one serving. To edit one, open it, change it and save it under the
same name. The daily total starts again each day.

Both are kept only in that browser: they don't sync between devices, and clearing its data deletes them.
Photos and allergen results aren't saved.

### On your phone

```bash
npm run app:phone
```

The terminal shows a setup address (e.g. `http://Your-Mac.local:5175/`) and a 6-digit pairing
code. On the phone, on the same Wi-Fi, open the setup address and follow its steps once: install
and trust the certificate, open the app, enter the code, then Add to Home Screen. After that,
just run `npm run app:phone` on the Mac whenever you want to use the phone.

- Photos are read only for paired devices; other devices on the Wi-Fi get the page but can't use
  the reader. To unpair every device, delete `.certs/device-key` and restart.
- The certificate authority made for this lives in `.certs/` (not in git) and is restricted to
  `.local` names and home-network addresses, so it can't vouch for real websites. To remove it
  from the phone: Settings → General → VPN & Device Management → the profile → Remove.
- If macOS asks whether node may accept incoming connections, choose Allow.

## Allergens

Tick your allergens under **Your allergens** (the nine FDA major allergens; the choice stays on
the device), then photograph the ingredient list. The app checks the list, from the word
"Ingredients" on plus any "Contains" or "May contain" line, for the allergens and their other
names ("whey" means milk), using the dictionary and matcher of the Food Allergen Scanner project.

- **Red, "Contains":** a plain match in the ingredients or a Contains line.
- **Amber, "Check carefully":** only in a "may contain", shared-equipment or facility statement, or a term that may
  not count (a likely misread such as "suybean", a highly refined oil, "dairy-free"), or part of the list was hard
  to read or touches the photo's edge.
- **Gray:** none of your allergens in the text read. It never says "safe". In the browser version
  this is amber, with a warning that its reader misses words.
- No ingredient list in the photo (a nutrition panel alone) says so instead of gray.

**It's a reading aid, not medical advice, and it doesn't replace advice from your doctor or
allergist.** If you have a food allergy, follow their advice, read every label yourself, and don't
rely on this app to decide what is safe to eat. "Text the app read" shows every line read, with
matches marked, so you can check the reading.

### How well it works (test results)

Tested on 55 real ingredient-list photos from Open Food Facts holding 173 allergens in all, judged
against each product's typed ingredient list (`eval/allergens/photos.ts`). A small test: real
results will vary. The page shows the same findings under **How well allergen checking works**.

| | Mac version (Apple Vision) | Browser version (Tesseract) |
|---|---|---|
| Allergens found | 160 of 173 (92%) | 133 of 173 (77%) |
| A missed allergen shown as "none found" | 0 | 0 |
| "None found" when the allergen is absent | 82 of 322 checks | 6 of 322 |
| Allergen reported that the typed list lacks | 36 of 322 | 31 of 322 |

- Each miss came with "check carefully" or "no ingredient list found", in both versions. That is a
  result of 55 photos, not a promise.
- The browser version rarely gives "none found", so it can point out allergens but can't rule them
  out. The page says so, and shows its "none found" in amber with a warning.
- **The browser version reads the whole photo, then each half on its own.** Tesseract reads a
  photo as one block of text, so columns or a nutrition panel beside the list garble it; a half
  often holds one column cleanly. This raised allergens found from 114 (66%) to 133 (77%). It was
  tuned on 34 of the photos and checked on the other 21, where it raised 56 of 85 to 66. Contrast,
  sharpening, thresholding and turning the photo did not help (docs/decisions.md).
- **Why the browser version still misses allergens.** Tesseract was built for flat, evenly lit
  scanned pages; Apple Vision for photos. Of its 40 misses:
  - 23 (9 photos): no part of the list could be read, even half by half. Curved, shiny or busy
    packaging.
  - 7 (5 photos): the list was read, but an allergen word came out garbled ("THAN HDAON RATE") or
    a line was dropped.
  - 10 (5 photos): Apple Vision missed them too: text too small or blurry, or the list on the
    package differed from the typed one.
- Reported allergens the typed list lacks are often really there (a "may contain" line the typed
  list left out); sometimes they come from a "free from" statement or a misread.
- Sideways ingredient photos are not turned yet.
- Labels change, and words such as "natural flavors" or "spices" can hide allergens no reader can see.
- The browser version reads the ingredient list (three readings) only when you have chosen
  allergens, which adds a few seconds.

For the best reading, fill the frame with the ingredient list, flat and upright, in even light
without glare.

## Layout

- `server/`: the local server for the app; serves the build and `POST /api/read`, which turns a photo into fields.
- `pwa/`: the service worker template and the Vite plugin that fills in the files to cache.
- `public/manifest.webmanifest`, `public/icons/`: install metadata; `npm run icons` redraws the icons.
- `src/app/`: the app's API client, styles and the glue between the values and the rules.

- `src/allergens/`: the allergen dictionary (`allergen_synonyms.json`), the matcher (a port of the
  Food Allergen Scanner's reference matcher) and the check behind the red/amber/gray result.
- `src/rules/`: the rules engine. Pure functions, no I/O.
- `src/image/`: image filters for OCR (sharpening, deconvolution, blur estimate). Pure, browser-safe.
- `src/ocr/`: `readLabel`, the image → fields pipeline; sharpens and votes when the image is blurry.
- `src/parse/`: turns OCR text from a label into fields, each with a confidence score.
- `eval/generate/`: renders synthetic Nutrition Facts panels from known values to PNG,
  with seeded degradations, for testing the OCR + parser pipeline.
- `eval/ocr/`: runs OCR on the synthetic panels, parses the text and scores each field against
  the ground truth. Apple Vision on macOS (needs the Xcode command line tools); Tesseract
  (tesseract.js, offline) elsewhere. `OCR_ENGINE=vision|tesseract` picks one.
- `public/samples/`: a few generated panels with their ground-truth JSON.
- `docs/decisions.md`: assumptions and thresholds, and why.

## Commands

```bash
npm install
npm test          # unit tests + OCR end-to-end test (Vitest, ~3 s)
npm run test:unit # unit tests only
npm run eval:ocr  # OCR accuracy report per sample and field; full run in eval/out/
npm run fetch:off -- 80  # download real label photos + values from Open Food Facts (eval/real/off/, gitignored)
npm run eval:real # score the pipeline on those photos, using the hand audit in eval/real/audit.json
                  # (OCR_ENGINE=tesseract for the browser reader; CONCURRENCY=12 reads 12 photos at once)
                  # (both evals reuse OCR results from eval/out/ocr-cache/; OCR_CACHE=0 for fresh OCR)
npx tsx eval/allergens/parity.ts <food-allergen-scanner>  # the allergen matcher gives matcher.py's output
npx tsx eval/allergens/photos.ts run  # allergens found in real ingredient photos vs their typed text
                                      # (OCR_ENGINE=tesseract for the browser version's reader)
npm run typecheck # strict TypeScript
npm run samples   # regenerate public/samples/
npm run app:dev   # the app with live reload (no service worker)
npm run dev       # Vite dev server, page only (no photo reading)
npm run preview:pages  # the browser-only GitHub Pages build, at http://localhost:4173/nutrition-label-checker/
```

## Data and license

The code is under the MIT license (LICENSE). `eval/real/audit.json` holds corrections to
nutrition values from [Open Food Facts](https://world.openfoodfacts.org), whose data is under the
[Open Database License](https://opendatacommons.org/licenses/odbl/1-0/); the label photos it refers
to (CC BY-SA) are not in this repository: `npm run fetch:off` downloads them. The panels in
`public/samples/` are synthetic, drawn by `eval/generate/`.

`src/allergens/allergen_synonyms.json` is derived from Open Food Facts' ingredient and allergen
taxonomies and is under the Open Database License (see `src/allergens/DATA-LICENSE.md`), not MIT.

Not medical advice. Values read from a photo can be wrong; the app shows how sure it is about each.
