import fs from "node:fs";
import path from "node:path";

export function normalizeCastName(value) {
  return String(value ?? "")
    .normalize("NFKC")
    .replace(/\u00a0/g, " ")
    .replace(/[.!,'"`]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

function readNameList(filePath) {
  const absolutePath = path.resolve(filePath);
  const rows = JSON.parse(fs.readFileSync(absolutePath, "utf8"));
  return new Map(
    rows
      .filter((row) => typeof row?.name === "string")
      .map((row) => [normalizeCastName(row.name), row.name.trim()]),
  );
}

export function createCastClassifier({
  maleListPath = "data/male-pornstars.json",
  transListPath = "data/ts-pornstars.json",
} = {}) {
  const maleNames = readNameList(maleListPath);
  const transNames = readNameList(transListPath);

  return function classifyCast({
    castNames,
    femaleCount,
    maleCount,
    mainPerformerName,
  }) {
    const names = [...new Set((castNames ?? []).map((name) => name.trim()).filter(Boolean))];
    const mainKey = normalizeCastName(mainPerformerName);
    const withoutMain = names.filter((name) => normalizeCastName(name) !== mainKey);
    const female = [];
    const male = [];
    const trans = [];
    const unknown = [];

    if (femaleCount !== null || (maleCount ?? 0) > 0) {
      const explicitFemale = femaleCount === null
        ? []
        : withoutMain.slice(0, femaleCount);
      const explicitMale = maleCount
        ? withoutMain.slice(femaleCount ?? 0, (femaleCount ?? 0) + maleCount)
        : [];

      for (const name of explicitFemale) {
        const key = normalizeCastName(name);
        if (maleNames.has(key)) male.push(maleNames.get(key));
        else if (transNames.has(key)) trans.push(transNames.get(key));
        else female.push(name);
      }
      for (const name of explicitMale) {
        const key = normalizeCastName(name);
        if (maleNames.has(key)) male.push(maleNames.get(key));
        else if (transNames.has(key)) trans.push(transNames.get(key));
        else male.push(name);
      }

      for (const name of withoutMain) {
        const key = normalizeCastName(name);
        if (explicitFemale.includes(name) || explicitMale.includes(name)) continue;
        if (transNames.has(key)) trans.push(transNames.get(key));
        else if (maleNames.has(key)) male.push(maleNames.get(key));
      }
    } else {
      for (const name of withoutMain) {
        const key = normalizeCastName(name);
        if (maleNames.has(key)) {
          male.push(maleNames.get(key));
        } else if (transNames.has(key)) {
          trans.push(transNames.get(key));
        } else {
          female.push(name);
        }
      }
    }

    return {
      femaleTagPartners: [...new Set(female)],
      maleTagPartners: [...new Set(male)],
      transTagPartners: [...new Set(trans)],
      ambiguousCastNames: unknown,
    };
  };
}
