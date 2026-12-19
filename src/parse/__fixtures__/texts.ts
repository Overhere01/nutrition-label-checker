/** A clean 2016-format label, typed the way it reads top to bottom. */
export const cleanCereal = `Nutrition Facts
8 servings per container
Serving size 2/3 cup (55g)

Amount per serving
Calories 230

% Daily Value*
Total Fat 8g 10%
  Saturated Fat 1g 5%
  Trans Fat 0g
Cholesterol 0mg 0%
Sodium 160mg 7%
Total Carbohydrate 37g 13%
  Dietary Fiber 4g 14%
  Total Sugars 12g
    Includes 10g Added Sugars 20%
Protein 3g

Vitamin D 2mcg 10%
Calcium 260mg 20%
Iron 8mg 45%
Potassium 240mg 6%

* The % Daily Value (DV) tells you how much a nutrient in a serving of food
contributes to a daily diet. 2,000 calories a day is used for general nutrition advice.`;

/** A pre-2016 label: servings after the label, "Sugars", calories from fat, and a footer table that repeats fat and sodium. */
export const oldFormatCrackers = `Nutrition Facts
Serving Size 5 crackers (16g)
Servings Per Container About 15
Amount Per Serving
Calories 70 Calories from Fat 20
% Daily Value*
Total Fat 2.5g 4%
Saturated Fat 0g 0%
Polyunsaturated Fat 1g
Monounsaturated Fat 0.5g
Trans Fat 0g
Cholesterol 0mg 0%
Sodium 140mg 6%
Total Carbohydrate 11g 4%
Dietary Fiber less than 1g 3%
Sugars 2g
Protein 1g
*Percent Daily Values are based on a 2,000 calorie diet.
Calories: 2,000 2,500
Total Fat Less than 65g 80g
Sat Fat Less than 20g 25g
Sodium Less than 2,400mg 2,400mg
Total Carbohydrate 300g 375g
Dietary Fiber 25g 30g`;

/**
 * The clean cereal label as OCR might return it from a curved, glary photo:
 * two-column split, lost spaces, misspellings, O for 0, l for 1, "rng" for "mg",
 * "9" for "g", stray symbols and broken lines.
 */
export const messyCereal = `Nutritlon Facts
8 servlngs per contalner
Servinq size 2/3 cup (559)
Amount per serving
Calorles
230
% Daily Value*
TotalFat 8g 10%
Saturated Fat lg 5%
Trans Fat Og
Cholesteroi Orng 0%
Sod1um 160rng 7%
Total Carbohydrate 37 9 13%
Dietary Fiber 4g ' 14%
Total Sugars 12g
lncludes l0g Added Sugars 20%
Proteln 3g
Vitamin D 2mcg 10%`;
