import fs from "node:fs";
import { fileURLToPath } from "node:url";

const CONFIG_PATH = fileURLToPath(
  new URL("../data/title-formatter-configurations.json", import.meta.url),
);

const ROMAN_RE = /^(?=[MDCLXVI])(M{0,4}(CM|CD|D?C{0,3})(XC|XL|L?X{0,3})(IX|IV|V?I{0,3}))$/i;
const ORDINAL_RE = /^(\d+)(ST|ND|RD|TH)$/i;

function normalizeConfig(rawConfig) {
  return {
    alwaysUppercase: new Set((rawConfig.always_uppercase ?? []).map((word) => word.toLowerCase())),
    smallWords: new Set((rawConfig.small_words ?? []).map((word) => word.toLowerCase())),
    exactWords: new Map((rawConfig.exact_words ?? []).map((word) => [word.toLowerCase(), word])),
  };
}

const config = normalizeConfig(JSON.parse(fs.readFileSync(CONFIG_PATH, "utf8")));

function removeInvalidChars(text) {
  return String(text ?? "")
    .replace(/\u00a0/g, " ")
    .replace(/:/g, " -")
    .replace(/\//g, "&")
    .replace(/[\\:*?"<>|]/g, "")
    .replace(/\s{2,}/g, " ")
    .trim();
}

function containsLettersAndDigits(word) {
  return /[A-Za-z]/.test(word) && /\d/.test(word);
}

function normalizeForLookup(word) {
  let base = word.replace(/(['’])s$/i, "");
  base = base.replace(/[^A-Za-z0-9]/g, "");
  return base.toLowerCase();
}

function processHyphenated(word) {
  return word
    .split("-")
    .map((part) => {
      const lookup = normalizeForLookup(part);

      if (ROMAN_RE.test(part)) return part.toUpperCase();
      if (config.alwaysUppercase.has(lookup)) return part.toUpperCase();
      if (containsLettersAndDigits(part)) {
        return part.replace(/[A-Za-z]+/g, (match) => match.toUpperCase());
      }
      if (config.smallWords.has(lookup)) return part.toLowerCase();
      return part ? part[0].toUpperCase() + part.slice(1).toLowerCase() : part;
    })
    .join("-");
}

function processWord(word) {
  if (!word) return word;

  const lower = word.toLowerCase();
  if (lower === "ft" || lower === "ft.") return "Ft.";

  if (config.exactWords.has(lower)) return config.exactWords.get(lower);
  if (ROMAN_RE.test(word)) return word.toUpperCase();
  if (!word.includes("-") && containsLettersAndDigits(word)) {
    return word.replace(/[A-Za-z]+/g, (match) => match.toUpperCase());
  }
  if (word.includes("-")) return processHyphenated(word);

  const possessive = word.match(/^([A-Za-z]+)(['’]s)$/);
  if (possessive) {
    const [, base, poss] = possessive;
    const lookup = normalizeForLookup(base);
    if (config.alwaysUppercase.has(lookup)) return base.toUpperCase() + poss.toLowerCase();
    if (config.smallWords.has(lookup)) return base.toLowerCase() + poss.toLowerCase();
    return base[0].toUpperCase() + base.slice(1) + poss;
  }

  const lookup = normalizeForLookup(word);
  if (config.alwaysUppercase.has(lookup)) return word.toUpperCase();
  if (config.smallWords.has(lookup)) return word.toLowerCase();
  return word[0].toUpperCase() + word.slice(1).toLowerCase();
}

export function toTitleCase(text) {
  if (!text) return "";

  let processed = String(text).replace(
    /\(([^)]+)\)/g,
    (_, inner) => `(${inner.split(/\s+/).map(processWord).join(" ")})`,
  );

  const words = processed.split(/\s+/).filter(Boolean);
  if (!words.length) return "";

  const ordinal = words[0].match(ORDINAL_RE);
  if (ordinal) {
    words[0] = `${ordinal[1]}${ordinal[2].toLowerCase()}`;
  } else {
    words[0] = processWord(words[0]);
  }

  for (let index = 1; index < words.length; index += 1) {
    words[index] = processWord(words[index]);
  }
  return words.join(" ");
}

export function formatTitle(rawTitle) {
  return toTitleCase(removeInvalidChars(rawTitle));
}
