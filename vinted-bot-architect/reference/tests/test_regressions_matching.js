"use strict";
/* Regression tests: every matching bug found in the blind rounds (aveugle-moteur-1 to 7) stays fixed.
matcher.js and filters.js only, offline. Run from the project folder:  node --test tests/test_regressions_matching.js */
const { describe, test } = require("node:test");
const assert = require("node:assert/strict");

const { categories, clean } = require("../filters");
const { is_type, match } = require("../matcher");

function listing(title, brand = "", { price = 10, size = "M", size_label = "", condition = "" } = {}) {
  return { id: 1, title, brand, price, size, size_label, condition, url: "" };
}

function check(rows) {
  /* Each row is [title, type, expected, brand]. */
  const wrong = [];
  for (const row of rows) {
    const [title, key, want] = row;
    const brand = row.length > 3 ? row[3] : "";
    const got = brand ? is_type(title, key, brand) : is_type(title, key);
    if (got !== want) wrong.push(`is_type(${JSON.stringify(title)}, ${JSON.stringify(key)}, brand=${JSON.stringify(brand)}) = ${got}, expected ${want}`);
  }
  assert.deepEqual(wrong, []);
}

describe("TestRound1", () => {
  test("r1 shirt refuses t-shirt written apart", () => {
    /* type shirt accepted t-shirts written "t shirt" or "tee shirt", alerting them at the shirt price. */
    check([["Ralph Lauren t shirt", "shirt", false], ["Ralph Lauren tee shirt", "shirt", false],
           ["Ralph Lauren T-Shirt", "shirt", false], ["Ralph Lauren t shirt", "tshirt", true],
           ["Ralph Lauren chemise oxford", "shirt", true]]);
  });

  test("r1 polo refuses polo neck jumpers", () => {
    /* type polo accepted UK "polo neck" jumpers and knitted polo jumpers. */
    check([["Ralph Lauren polo neck jumper", "polo", false],
           ["Ralph Lauren knitted polo jumper", "polo", false],
           ["Lacoste roll neck", "polo", false],
           ["Lacoste polo L", "polo", true]]);
  });

  test("r1 jacket refuses trucker cap", () => {
    /* type jacket accepted a "trucker cap" because "trucker" is a jacket word. */
    check([["Levi's trucker cap denim", "jacket", false], ["Casquette trucker Levi's", "jacket", false],
           ["Levi's trucker jacket", "jacket", true]]);
  });

  test("r1 group false in quotes is understood", () => {
    /* "group": "false" written in quotes was ignored, so the filter stayed in its brand group. */
    for (const raw of ["false", "False", " no ", "0"]) {
      const [f, problem] = clean("a", { search: "ralph lauren vintage knit", brand: "Ralph Lauren", group: raw });
      assert.equal(problem, null);
      assert.equal(f.group, false, raw);
    }
    const [f] = clean("a", { search: "x", brand: "X", group: "true" });
    assert.equal(f.group, true);
  });

  test("r1 neuf condition word is understood", () => {
    /* The customer's word "neuf" was unknown and silently turned the whole filter off. */
    let [f, problem] = clean("rl", { search: "ralph lauren", brand: "Ralph Lauren", condition: ["très bon état", "neuf"] });
    assert.equal(problem, null);
    assert.deepEqual(new Set(f.condition), new Set(["very_good", "new_with_tags", "new"]));
    [f, problem] = clean("rl", { search: "ralph lauren", brand: "Ralph Lauren", condition: "Neuf" });
    assert.equal(problem, null);
    assert.deepEqual(new Set(f.condition), new Set(["new_with_tags", "new"]));
  });

  test("r1 category link is read", () => {
    /* Guard for the documented "category link" (round 1, C2): a copied Vinted link must give the number. */
    assert.deepEqual(categories("https://www.vinted.fr/catalog/1206-sweats"), [1206]);
    assert.deepEqual(categories("https://www.vinted.fr/catalog?catalog[]=1206&catalog[]=79"), [1206, 79]);
    assert.deepEqual(categories(["1206", 1206]), [1206]);
    assert.equal(categories("sweats"), null);
    const [f, problem] = clean("a", { search: "x", brand: "X", category: "https://www.vinted.fr/catalog/1206-sweats" });
    assert.equal(problem, null);
    assert.deepEqual(f.category, [1206]);
  });
});

describe("TestRound2", () => {
  test("r2 neighbour garments ruled out", () => {
    /* Polo dresses passed as polos, t-shirt dresses as t-shirts, hooded jackets as sweats. */
    check([["Robe polo Lacoste", "polo", false], ["Robe t-shirt Lacoste", "tshirt", false],
           ["Robe chemise Lacoste", "shirt", false], ["Veste à capuche Lacoste", "sweat", false],
           ["Blouson à capuche Lacoste", "sweat", false], ["Veste à capuche Lacoste", "jacket", true]]);
  });

  test("r2 exclude checks the size label", () => {
    /* An excluded kids word was checked in the title only, so a "12 ans / 152 cm" size label passed. */
    const [f] = clean("rl", { search: "ralph lauren chemise", brand: "Ralph Lauren", exclude: ["ans", "enfant"] });
    const kid = listing("Chemise Ralph Lauren oxford bleue", "Ralph Lauren", { size: "12 ans", size_label: "12 ans / 152 cm" });
    assert.deepEqual(match(kid, f), [false, "excluded word 'ans'"]);
    const adult = listing("Chemise Ralph Lauren oxford bleue", "Ralph Lauren", { size: "M", size_label: "M" });
    assert.ok(match(adult, f)[0]);
  });

  test("r2 ralph lauren polo after brand is still a shirt", () => {
    /* A Ralph Lauren shirt whose title says "polo" after the brand was refused as "not a shirt". */
    check([["Chemise Ralph Lauren Polo homme", "shirt", true],
           ["Ralph Lauren Polo chemise oxford", "shirt", true],
           ["Chemise Ralph Lauren logo polo brodé", "shirt", true],
           ["Chemise Polo Ralph Lauren", "shirt", true]]);
  });
});

describe("TestRound3", () => {
  test("r3 gilet is not a jumper", () => {
    /* type jumper let UK gilets (body warmers) through as jumpers. */
    check([["Stone Island gilet", "jumper", false], ["Stone Island body warmer", "gilet", true],
           ["Stone Island cardigan", "jumper", true]]);
  });

  test("r3 jacket and coat together keep coat titles", () => {
    /* type jacket alone refuses titles that also say "coat"; the advised ["jacket", "coat"] must accept them. */
    const [f] = clean("c", { search: "carhartt", brand: "Carhartt WIP", type: ["jacket", "coat"] });
    for (const title of ["Carhartt WIP Detroit jacket chore coat style", "Carhartt WIP OG Active coat",
                         "Carhartt WIP Detroit jacket"]) {
      assert.ok(match(listing(title, "Carhartt WIP"), f)[0], title);
    }
  });
});

describe("TestRound4", () => {
  test("r4 sweat refuses hooded puffers coats and dresses", () => {
    /* type sweat accepted hooded puffers, parkas, coats, windbreakers and hooded dresses. */
    check([["Doudoune Nike à capuche", "sweat", false], ["Parka Nike à capuche", "sweat", false],
           ["Manteau Nike à capuche", "sweat", false], ["Coupe-vent Nike à capuche", "sweat", false],
           ["Robe sweat à capuche Nike", "sweat", false], ["Sweat à capuche Nike", "sweat", true],
           ["Hoodie Nike gris", "sweat", true]]);
  });
});

describe("TestRound5", () => {
  test("r5 sweat refuses foreign dresses and coats", () => {
    /* type sweat accepted raincoats, overcoats and dresses or coats written in other languages. */
    const rows = ["Hooded raincoat", "Hoodie raincoat yellow", "Hooded overcoat", "Hoodie jurk grijs", "Sweat jurk",
                  "Vestido sudadera con capucha", "Sudadera vestido", "Felpa vestito", "Hoodie Kleid", "Hoodie jas",
                  "Hooded winterjas", "Sudadera abrigo", "Felpa cappotto", "Hooded windjack", "Sweat chaqueta",
                  "Felpa giacca", "Hooded windcheater"];
    check([...rows.map((t) => [t, "sweat", false]),
           ["Sudadera con capucha Nike", "sweat", true], ["Felpa Nike", "sweat", true],
           ["Kapuzenpullover Nike", "sweat", true]]);
  });

  test("r5 brand names that look like garments", () => {
    /* K-Way, Robe di Kappa and Parka London sweats were refused because the brand name is a ruled-out word. */
    check([["Sweat K-Way", "sweat", true, "K-Way"], ["Sweat à capuche Kway", "sweat", true, "K-Way"],
           ["Sweat Robe di Kappa", "sweat", true, "Robe di Kappa"],
           ["Hoodie Parka London", "sweat", true, "Parka London"]]);
    const [f, problem] = clean("kw", { search: "k-way", brand: ["K-Way"], type: "Sweat" });   // one word, any case
    assert.equal(problem, null);
    assert.deepEqual(f.type, ["sweat"]);
    assert.ok(match(listing("Sweat K-Way", "K-Way"), f)[0]);
  });
});

describe("TestRound6", () => {
  test("r6 german type words", () => {
    /* The type lists barely knew German: Jacke, Daunenjacke, Strickpullover, Pulli, Hemden were refused. */
    check([["K-Way Jacke Le Vrai 3.0 Claude", "jacket", true, "K-Way"],
           ["K-Way Regenjacke Damen", "jacket", true, "K-Way"],
           ["K-Way Daunenjacke leicht", "coat", true, "K-Way"],
           ["Stone Island Strickpullover Wolle navy", "jumper", true],
           ["Stone Island Pulli Rundhals", "jumper", true],
           ["Polo Ralph Lauren Oxfordhemd Slim Fit", "shirt", true],
           ["Polo Ralph Lauren Hemden Custom Fit", "shirt", true]]);
  });

  test("r6 brand with several signs between words", () => {
    /* U.S. Polo Assn. and Pull & Bear were not taken out of the title, so their garment word decided the type. */
    check([["U.S. Polo Assn. t-shirt blanc", "tshirt", true, "U.S. Polo Assn."],
           ["U.S. Polo Assn. chemise oxford", "shirt", true, "U.S. Polo Assn."],
           ["U.S. Polo Assn. t-shirt blanc", "polo", false, "U.S. Polo Assn."],
           ["Polo Pull & Bear noir", "polo", true, "Pull & Bear"],
           ["Polo Pull and Bear noir", "polo", true, "Pull&Bear"],
           ["T-shirt Pull & Bear blanc", "jumper", false, "Pull & Bear"]]);
  });

  test("r6 brand as only garment word", () => {
    /* When the brand was the only garment word ("Pepe Jeans slim 32/32"), the listing was refused. */
    check([["Pepe Jeans slim 32/32", "jeans", true, "Pepe Jeans"],
           ["Tommy Jeans Scanton slim W32", "jeans", true, "Tommy Jeans"],
           ["Parka London Ashley", "coat", true, "Parka London"],
           ["Tommy Jeans sweat", "jeans", false, "Tommy Jeans"],
           ["Tommy Jeans sweat", "sweat", true, "Tommy Jeans"]]);
  });
});

describe("TestRound7", () => {
  test("r7 spanish garment words", () => {
    /* Spanish words were unknown: "Vaqueros" refused as jeans, skirts and shorts accepted, "Plumífero" refused. */
    check([["Vaqueros Levi's 501 W30 L32", "jeans", true], ["Tejanos Levi's 501", "jeans", true],
           ["Falda vaquera Levi's denim", "jeans", false],
           ["Pantalón corto vaquero Levi's denim", "jeans", false],
           ["Plumífero The North Face Nuptse 700", "coat", true]]);
  });

  test("r7 brand fallback never makes another product a garment", () => {
    /* The brand fallback made a Pull&Bear top a jumper, a U.S. Polo Assn. cap a polo, Pepe Jeans shoes jeans. */
    check([["Top Pull&Bear taille S", "jumper", false, "Pull & Bear"],
           ["Crop top Pull&Bear", "jumper", false, "Pull & Bear"],
           ["Baskets Pull&Bear 40", "jumper", false, "Pull & Bear"],
           ["Casquette U.S. Polo Assn.", "polo", false, "U.S. Polo Assn."],
           ["Robe di Kappa vintage 90s", "dress", false, "Robe di Kappa"],
           ["Chaussures Pepe Jeans 40", "jeans", false, "Pepe Jeans"],
           ["Pepe Jeans slim 32/32", "jeans", true, "Pepe Jeans"],
           ["Parka London Ashley", "coat", true, "Parka London"]]);
    const [f] = clean("pull", { search: "pull", keywords: ["pull"], type: ["jumper"] });
    assert.equal(match(listing("Top Pull&Bear taille S", "Pull & Bear"), f)[0], false);
  });

  test("r7 german words in other types rule outs", () => {
    /* A "Jeans Jacke" passed a jeans filter, and a "Sweat Jacke" (zipped sweat) was refused as a sweat. */
    check([["Levi's Jeans Jacke blau", "jeans", false], ["Jeans Hemd", "jeans", false],
           ["Jeans Kleid", "jeans", false], ["Jeans Rock", "jeans", false],
           ["Zip Jacke Herren", "zip", false], ["Sweat Jacke Adidas Gr. L", "sweat", true],
           ["Hoodie Jacke", "sweat", true], ["Levi's 501 Jeans blau", "jeans", true]]);
  });
});

describe("TestFinalRound", () => {
  test("rfinal hooded tshirt is not a sweat", () => {
    /* A hooded t-shirt or tank top was accepted as a sweatshirt (and could ring). */
    assert.equal(is_type("T-shirt à capuche Nike", "sweat"), false);
    assert.equal(is_type("Débardeur à capuche", "sweat"), false);
    assert.equal(is_type("Sweat à capuche Nike", "sweat"), true);
  });
});

describe("TestRealListings", () => {
  /* The five titles the bot sorted wrong among 729 real listings (2026-12-20). */
  const RL = "Ralph Lauren", PRL = "Polo Ralph Lauren";

  test("real french gilet is a cardigan when it is knitted or zipped", () => {
    check([["Gilet Ralph Lauren Zippé bleu marine", "jumper", true, RL],
           ["Gilet Torsadé cableknit Bleu marine ralph lauren - XL", "jumper", true, RL],
           ["Gilet zippé col teddy Polo Ralph Lauren bleu chiné", "jumper", true, PRL],
           ["Gilet en laine Lacoste", "jumper", true, "Lacoste"]]);
  });

  test("real other gilets stay out of the jumpers", () => {
    check(["Stone Island gilet", "Barbour zip gilet", "Gilet sans manches zippé", "Gilet matelassé zippé", "Gilet doudoune zippé",
           "Gilet de costume en laine", "Gilet polaire zippé", "Gilet zippé à capuche", "Gilet en jean boutonné"].map((t) => [t, "jumper", false]));
  });

  test("real ralph lauren polo is a polo when nothing else is named", () => {
    check([["Ralph Lauren polo man", "polo", true, PRL], ["Ralph Lauren polo man", "polo", true],
           ["Ralph Lauren Polohemd", "polo", true, PRL], ["Ralph Lauren Polohemd", "shirt", false, PRL],
           ["Ralph Lauren polo man", "shirt", false, PRL], ["Casquette Ralph Lauren Polo", "polo", false, RL],
           ["Ralph Lauren Polo chemise oxford", "polo", false, RL], ["Ralph Lauren Polo pull", "polo", false, RL],
           ["Polo Ralph Lauren", "polo", false, PRL],          // the brand alone: can't be told
           ["Ralph Lauren sweat logo polo player", "polo", false, RL]]);
  });
});
