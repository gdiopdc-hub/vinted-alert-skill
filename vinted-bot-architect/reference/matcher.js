"use strict";
/* Does a listing match a filter? Returns [true, "match"] or [false, reason in plain words]. */
const { get, has, need, truthy, pyStr, num, g } = require("./memory");

function esc(text) {
  return String(text).replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");
}

// ---------- Type of garment: key: [name shown, words that make it, words that rule it out] ----------
// Several languages (FR/EN/NL/ES/IT/DE): listings come from everywhere.
const TYPES = {
  jeans: ["Jeans", ["jean", "denim", "vaquero", "vaqueros", "tejano", "tejanos"],
    ["veste", "jacket", "blouson", "chemise", "shirt", "jas", "jupe", "skirt", "short", "robe", "dress",
      "jacke", "hemd", "kleid", "rock", "falda", "gonna", "corto", "bermuda", "pantaloncino", "chaqueta",
      "camisa", "vestido"]],
  tshirt: ["T-shirt", ["t-shirt", "tee-shirt", "tee", "camiseta", "maglietta"], ["polo", "robe", "dress", "jurk", "vestido", "vestito", "kleid"]],
  polo: ["Polo", ["polo", "polo shirt", "poloshirt", "polohemd", "polohemden"], ["pull", "sweater", "trui", "sweat", "hoodie", "veste", "jacket",
    "jumper", "polo neck", "roll neck", "cardigan", "col roule",
    "robe", "dress", "jurk", "vestido", "vestito", "kleid"]],
  sweat: ["Sweatshirt / hoodie", ["kapuzenjacke", "sweatjacke", "hoody", "sweat", "sweatshirt", "sweat-shirt", "hoodie", "capuche", "hood", "hooded",
    "sudadera", "felpa", "kapuzenpullover"],
  ["pantalon", "pantalones", "pantaloni", "hose", "pant", "pants", "jogging", "jogger", "short", "broek", "veste", "blouson", "jacket",
    "t-shirt", "tee-shirt", "tshirt", "debardeur", "tank top", "camiseta", "maglietta",
    "doudoune", "puffer", "parka", "manteau", "coat", "coupe vent", "windbreaker", "anorak", "k way",
    "robe", "dress", "jurk", "vestido", "vestito", "kleid", "raincoat", "rain coat", "overcoat",
    "windcheater", "impermeable", "jas", "winterjas", "regenjas", "windjack", "abrigo", "cappotto",
    "chaqueta", "giacca"]],          // "Sweat Jacke", "Hoodie Jacke": a zipped sweat, German
  jumper: ["Jumper / knitwear", ["pulli", "strickpullover", "strickpulli", "strickjacke", "rollkragenpullover", "pull", "pullover", "sweater", "trui", "knit", "knitwear", "tricot", "maille",
    "jumper", "cardigan", "cableknit", "quarter zip", "half zip", "demi zip", "1/4 zip",
    "halve rits", "maglione", "strik", "suter"],
  ["sweat", "sweatshirt", "hoodie", "capuche", "hood", "pantalon", "short"]],
  coat: ["Coat / puffer", ["daunenjacke", "mantel", "wintermantel", "winterjacke", "steppjacke", "manteau", "coat", "parka", "doudoune", "puffer", "trench", "jas", "winterjas",
    "abrigo", "cappotto", "duffle", "caban", "pea coat", "anorak", "down jacket",
    "plumifero", "plumas", "piumino"], []],
  jacket: ["Jacket", ["jacke", "windjacke", "regenjacke", "ubergangsjacke", "jeansjacke", "lederjacke", "veste", "blouson", "jacket", "harrington", "bomber", "coupe vent", "windbreaker",
    "windjack", "chaqueta", "giacca", "varsity", "teddy", "trucker"],
  ["doudoune", "manteau", "parka", "coat", "puffer", "cap", "hat", "casquette"]],
  suit: ["Suit / blazer", ["costume", "suit", "blazer", "pak", "kostuum", "tailleur", "smoking", "traje",
    "abito", "tuxedo", "veston"], ["jogging", "survetement"]],
  trousers: ["Trousers", ["hose", "stoffhose", "cargohose", "pantalon", "pants", "pant", "trousers", "chino", "broek", "pantalones", "pantaloni", "cargo"],
    ["jean", "denim", "jogging", "short", "survetement"]],
  tracksuit: ["Tracksuit / joggers", ["survetement", "jogging", "jogger", "tracksuit", "trainingspak",
    "trainingsbroek", "track pants", "trackpants", "sweatpants", "sweat pants",
    "track jacket"], []],
  shorts: ["Shorts", ["short", "bermuda", "korte broek"], []],
  shirt: ["Shirt", ["hemden", "oxfordhemd", "jeanshemd", "flanellhemd", "chemise", "shirt", "overshirt", "surchemise", "hemd", "overhemd", "camisa", "camicia",
    "blouse", "oxford", "button down"], ["polo", "sweat", "hoodie", "t shirt", "tshirt", "tee shirt", "tee", "robe", "dress", "jurk", "vestido", "vestito", "kleid"]],
  dress: ["Dress", ["robe", "dress", "jurk", "vestido", "vestito", "kleid"], []],
  skirt: ["Skirt", ["jupe", "skirt", "rok", "falda", "gonna"], []],
  fleece: ["Fleece", ["polaire", "fleece", "pile", "polar", "forro polar", "fleecejacke", "fleecepullover",
    "fleecevest", "sherpa", "synchilla", "snap t", "better sweater", "retro x"],
  ["doudoune", "puffer", "down jacket", "parka"]],
  gilet: ["Gilet / sleeveless", ["sans manche", "bodywarmer", "body warmer", "sleeveless", "smanicato", "smanicata",
    "chaleco", "vest", "down vest", "puffer vest", "weste", "steppweste", "mouwloos"],
  ["t-shirt", "tee", "tank", "debardeur", "robe", "dress", "jurk", "vestido"]],
  // zipped tops: half-zip, 1/4 zip, trucker collar, troyer, zipped cardigans and sweats (not jackets or hoodies)
  zip: ["Zip / half-zip", ["zip", "zippe", "zipper", "zipped", "quarter zip", "half zip", "1/4 zip", "1/2 zip",
    "demi zip", "col camionneur", "camionneur", "troyer", "halve rits", "rits",
    "cremallera", "reissverschluss"],
  ["veste", "jacket", "blouson", "doudoune", "manteau", "parka", "coupe vent", "windbreaker", "harrington",
    "bomber", "puffer", "capuche", "hood", "hoodie", "pantalon", "pants", "jogging", "short", "sac", "bag",
    "pochette", "trousse", "portefeuille", "robe", "dress", "jacke", "mantel", "hose", "kleid"]],
  bag: ["Bag", ["sac", "sac a dos", "backpack", "rucksack", "daypack", "zaino", "mochila", "bag", "banane",
    "waist bag", "bum bag", "sacoche", "tote"],
  ["sac de couchage", "sleeping bag", "housse"]],
  scarf: ["Scarf", ["echarpe", "scarf", "sciarpa", "bufanda", "schal", "sjaal", "foulard", "cheche"],
    ["bonnet", "gants", "gloves", "chapeau", "casquette"]],
};

function _pattern(terms) {
  const parts = terms.map((t) => t.split(/[- ]/).map(esc).join("[- ]?"));
  return new RegExp("(?<![a-z0-9-])(?:" + parts.join("|") + ")(?:s|x)?(?![a-z0-9])");
}

const _PATTERNS = {};
for (const [k, [, inc, exc]] of Object.entries(TYPES)) _PATTERNS[k] = [_pattern(inc), exc.length ? _pattern(exc) : null];
// Products that are not one of the TYPES: a title naming one never falls back on the brand's garment word
const OTHER_PRODUCTS = _pattern(["top", "crop top", "body", "debardeur", "brassiere", "legging", "casquette", "cap", "hat",
  "bonnet", "chapeau", "beanie", "chaussures", "chaussure", "baskets", "basket", "sneakers",
  "shoes", "trainers", "sandales", "bottes", "boots", "schuhe", "ceinture", "belt",
  "chaussettes", "socks", "maillot", "swimsuit", "lunettes", "montre", "watch", "gants",
  "gloves", "parfum", "portefeuille", "wallet", "mutze", "tank top", "bikini"]);
const NOT_ITS_GARMENT = new Set(["robe di kappa", "pull bear", "pull and bear", "k way"]);   // the garment word never names what they sell
// French "gilet": a cardigan when the title says it is knitted, buttoned or "zippé". Alone (the English gilet), padded,
// sleeveless or from a suit, it isn't one.
const GILET = _pattern(["gilet"]);
const KNITTED = _pattern(["zippe", "torsade", "torsadee", "maille", "laine", "cachemire", "boutonne", "tricote"]);
const NOT_KNITTED = _pattern(["matelasse", "reversible", "cuir", "jean", "denim"]
  .concat(...["gilet", "coat", "fleece", "suit"].map((k) => TYPES[k][1])));

function flat_title(title) {
  /* No accents, lowercase. */
  return pyStr(truthy(title) ? title : "").normalize("NFD").replace(/\p{Mn}/gu, "").toLowerCase();
}

function type_title(title) {
  /* No accents, lowercase; brand names and sleeve words that look like a garment are taken out. */
  let t = flat_title(title);
  t = t.replace(/(?<![a-z0-9])(?:polo (?:by )?ralph lauren|ralph lauren polo|u\.? ?s\.? polo(?: assn\.?)?|polo sport|polo jeans(?: co)?|polo bear|(?:logo|petit|big|grand) polo|polo (?:player|pony|logo)s?)(?![a-z0-9])/g, " ");
  t = t.replace(/short[- ]?sleeves?|manches? courtes?|korte mouwen/g, " ");
  return t;
}

function without_brand(title, brand) {
  /* The listing's own brand taken out of its title: K-Way, Robe di Kappa, Parka London are brands, not garments. */
  const words = type_title(brand).split(/[^a-z0-9]+/).filter(Boolean).map(esc);
  const t = type_title(title);
  const sep = "(?:[^a-z0-9]+(?:and|et|und)[^a-z0-9]+|[^a-z0-9]*)";     // U.S. Polo Assn., Pull & Bear, Pull and Bear
  return words.length ? t.replace(new RegExp("(?<![a-z0-9])" + words.join(sep) + "(?![a-z0-9])", "g"), " ") : t;
}

function is_type(title, key, brand = "") {
  /* Is this title a garment of that type? (one of its words, none of the words ruling it out) */
  if (!has(_PATTERNS, key)) return true;
  const [inc, exc] = _PATTERNS[key];
  let t = truthy(brand) ? without_brand(title, brand) : type_title(title);
  if (!Object.values(_PATTERNS).some(([p]) => p.test(t)) && !OTHER_PRODUCTS.test(t)) {      // no garment word left
    if (/ralph lauren polo(?![a-z0-9])/.test(flat_title(title))) {
      t = "polo";               // "Ralph Lauren polo man": the polo is the garment
    } else if (truthy(brand) && !NOT_ITS_GARMENT.has(type_title(brand).split(/[^a-z0-9]+/).join(" ").trim())) {
      t = type_title(title);    // only the brand's ("Pepe Jeans slim 32"): the brand is the word
    }
  }
  if (key === "jumper" && GILET.test(t) && KNITTED.test(t) && !NOT_KNITTED.test(t)) t += " cardigan";
  return inc.test(t) && !(exc && exc.test(t));
}

// ---------- Condition : Vinted's words for each condition, in several languages ----------
const CONDITIONS = {
  new_with_tags: ["neuf avec etiquette", "new with tags", "nieuw met prijskaartje", "nuevo con etiquetas",
    "nuovo con cartellino", "neu mit etikett"],
  new: ["neuf sans etiquette", "new without tags", "nieuw zonder prijskaartje", "nuevo sin etiquetas",
    "nuovo senza cartellino", "neu ohne etikett"],
  very_good: ["tres bon etat", "very good", "zeer goed", "muy bueno", "ottime condizioni", "sehr gut"],
  good: ["bon etat", "good", "goed", "bueno", "buone condizioni", "gut"],
  satisfactory: ["satisfaisant", "satisfactory", "redelijk", "satisfactorio", "discrete", "zufriedenstellend"],
};

const NEW_ANY = new Set(["neuf", "neuve", "nieuw", "nuevo", "nueva", "nuovo", "nuova", "neu"]);   // "new", tags or not: both keys

function condition_key(text) {
  /* "Très bon état" -> "very_good"; a word we don't know -> null. */
  const words = plain(text).replaceAll("_", " ");
  for (const [k, names] of Object.entries(CONDITIONS)) {
    if (words === k.replaceAll("_", " ") || names.includes(words)) return k;
  }
  return null;
}

const LETTERS = { "ł": "l", "ø": "o", "đ": "d", "ı": "i", "æ": "ae", "œ": "oe" };    // often typed without the sign
const FOLD = { "ß": "ss", "ẞ": "ss", "ς": "σ", "\u0345": "ι" };                    // capitals and small letters, every language

function casefold(text) {
  return text.toLowerCase().replace(/[ßẞς\u0345]/g, (c) => FOLD[c]);
}

function plain(text) {
  /* Lowercase, no accents, curly apostrophes made straight. */
  text = pyStr(truthy(text) ? text : "").replace(/[‘’ʼ´`]/g, "'");
  text = text.replace(/[-‐‑‒–—]/g, " ").split(/\s+/).filter(Boolean).join(" ");     // 501-jeans, zip-up: a dash is a space
  text = casefold(text.replace(/[®™©]/g, "").normalize("NFKD")).replace(/[łøđıæœ]/g, (c) => LETTERS[c]);
  return text.replace(/\p{Mn}/gu, "");        // Greek letters stay: they are words too
}

function squash(text) {
  /* Letters and digits only, so Arc'teryx, ARC-TERYX and arcteryx are the same brand. */
  return plain(text).replace(/[^\p{L}\p{N}]/gu, "");
}

function size_key(size) {
  /* 42,5 = 42.5, EU 43 = 43, 43.0 = 43, 62 cm = 62, m = M: the same size however it is written. */
  let key = pyStr(size === null || size === undefined ? "" : size).trim().toUpperCase().replace(/(?<=\d),(?=\d)/g, ".");
  key = key.replace(/\s*[-‐‑‒–—]\s*/g, "-");
  key = key.replace(/(?<=\d)\s*CM$/, "");
  key = key.replace(/^(EU|FR|T)\.?\s*(?=\d)/, "");
  key = key.replace(/(?<=[A-Z])\s+(?=\d)|(?<=\d)\s+(?=[A-Z])/g, "");      // UK 8 = UK8, 6 mois = 6mois
  return key.replace(/(?<=\d)\.0$/, "");
}

function sizes_of(listing) {
  /* Every size a label holds: "M / 38 / 10" is M, 38 and 10; "3 mois / 60 cm" is 3 MOIS and 60; "S/M" is S and M. */
  const found = new Set();
  for (const value of [get(listing, "size", null), get(listing, "size_label", null)]) {
    const label = value === null || value === undefined ? "" : pyStr(value);
    const parts = label.split(/\s+\/\s+|\s*\|\s*|(?<=[A-Za-z])\/(?=[A-Za-z])|(?<=[A-Za-z])\s+[-–—]\s+|[()]/);
    let keys = new Set([label, ...parts].filter((p) => p.trim()).map(size_key));
    const waists = [...keys].filter((k) => /^W\d{2}$/.test(k));
    if (waists.length) keys = new Set([...waists, ...waists.map((k) => k.slice(1))]);   // Vinted writes "W30 | FR 40": waist 30, never 40
    for (const k of keys) found.add(k);
    for (const part of parts) {                       // jeans: W33 L32, W33/L32, 33x32 = waist 33
      const waist = /^(?:\s*W?(\d{2})\s*[/xX]?\s*L(\d{2})\s*|\s*W?(\d{2})\s*[xX/]\s*(\d{2})\s*)$/i.exec(part);
      if (waist) {
        const a = waist[1] || waist[3], b = waist[4];
        if (b && Number(a) >= 35 && Number(b) === Number(a) + 1) {
          found.add(a);                               // shoes 42/43: both
          found.add(b);
        } else {
          found.add(a);
          found.add("W" + a);
        }
      }
    }
  }
  return found;
}

function has_phrase(phrase, text) {
  const words = plain(phrase);
  return Boolean(words) && new RegExp("(?<![\\p{L}\\p{N}_])" + esc(words) + "(?![\\p{L}\\p{N}_])", "u").test(text);
}

function match(listing, f) {
  /* Never trust Vinted's search alone: it returns loosely related items. Every check runs locally. */
  const price = need(listing, "price");
  let brands = get(f, "brand", null);
  brands = typeof brands === "string" ? [brands] : truthy(brands) ? brands : [];
  if (brands.length) {
    const names = new Set(brands.map(squash));
    names.delete("");
    if (!names.has(squash(get(listing, "brand", null)))) {
      return [false, `wrong brand (${truthy(get(listing, "brand")) ? pyStr(listing.brand) : "none"})`];
    }
  }
  const types = truthy(get(f, "type")) ? f.type : [];
  if (types.length && !types.some((t) => is_type(get(listing, "title", null), t, truthy(get(listing, "brand")) ? listing.brand : ""))) {
    return [false, `not a ${types.filter((t) => has(TYPES, t)).map((t) => TYPES[t][0].toLowerCase()).join(" / ")}`];
  }
  const wanted = truthy(get(f, "condition")) ? f.condition : [];
  if (wanted.length && truthy(get(listing, "condition"))) {
    const got = condition_key(listing.condition);
    if (got !== null && !wanted.includes(got)) {            // a condition we can't read never loses a deal
      return [false, `condition ${pyStr(listing.condition)} not wanted`];
    }
  }
  const title = plain(get(listing, "title", null));
  const keywords = truthy(get(f, "keywords")) ? f.keywords : [];
  if (keywords.length && !keywords.some((k) => has_phrase(k, title))) return [false, `not a ${keywords.join(" / ")}`];
  const label = plain(truthy(get(listing, "size_label")) ? listing.size_label : "");
  for (const word of get(f, "exclude", [])) {
    if (has_phrase(word, title) || has_phrase(word, label)) return [false, `excluded word '${word}'`];   // "12 ans" in the size too
  }
  if (get(f, "max_price", null) !== null && num(price) > num(f.max_price)) {
    return [false, `too expensive (${g(price)} > ${g(f.max_price)})`];
  }
  if (get(f, "min_price", null) !== null && num(price) < num(f.min_price)) {
    return [false, `below your minimum price (${g(price)} < ${g(f.min_price)})`];
  }
  if (truthy(get(f, "sizes"))) {
    const wanted_sizes = new Set(f.sizes.map(size_key));
    if (![...sizes_of(listing)].some((s) => wanted_sizes.has(s))) {
      return [false, `size ${truthy(get(listing, "size")) ? pyStr(listing.size) : "?"} not wanted`];
    }
  }
  return [true, "match"];
}

module.exports = {
  TYPES, OTHER_PRODUCTS, NOT_ITS_GARMENT, flat_title, type_title, without_brand, is_type,
  CONDITIONS, NEW_ANY, condition_key, plain, squash, size_key, sizes_of, has_phrase, match,
};
