import { createClient } from "@supabase/supabase-js";

const SCENE_UPDATE_FIELDS = new Set([
  "Name",
  "Release Date",
  "Duration",
  "Female Tag Partners",
  "Male Tag Partners",
  "Network/Studio",
  "Site/Webserie",
  "Title",
  "Video Stills URLs",
  "TeleLabel",
  "Is VR Video?",
  "Trans Tag Partners",
  "Story",
  "Categories",
  "Scene Type",
]);

export class SupabaseRepository {
  constructor({ url, key }) {
    if (!url || !key) {
      throw new Error("SUPABASE_URL and SUPABASE_SECRET_KEY are required");
    }
    this.client = createClient(url, key, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
  }

  async getPerformerMatches(names) {
    const normalize = (name) =>
      name
        .replace(/\u00a0/g, " ")
        .replace(/\s+/g, " ")
        .trim()
        .toLowerCase();
    const uniqueNames = [...new Set(names.map((name) => normalize(name)).filter(Boolean))];
    if (!uniqueNames.length) return new Map();

    const { data, error } = await this.client.from("Performers").select("id, Name");
    if (error) throw error;

    const matches = new Map();
    for (const performer of data ?? []) {
      const key = normalize(performer.Name);
      if (uniqueNames.includes(key)) matches.set(key, performer);
    }
    return matches;
  }

  async findSceneByData18Id(data18SceneId) {
    const { data, error } = await this.client
      .from("Scenes")
      .select("id")
      .eq("Data18 Scene Id", data18SceneId)
      .limit(2);
    if (error) throw error;
    if ((data?.length ?? 0) > 1) {
      throw new Error(`Multiple Scenes rows found for Data18 Scene Id ${data18SceneId}`);
    }
    return data?.[0] ?? null;
  }

  async findSceneByData18Url(data18Url) {
    if (!data18Url) return null;
    const { data, error } = await this.client
      .from("Scenes")
      .select("id")
      .contains('"Data18/IAFD URL"', [data18Url])
      .limit(2);
    if (error) throw error;
    if ((data?.length ?? 0) > 1) {
      throw new Error(`Multiple Scenes rows found for Data18 URL ${data18Url}`);
    }
    return data?.[0] ?? null;
  }

  async saveScene(scene) {
    const data18Urls = scene["Data18/IAFD URL"] ?? [];
    const existing = data18Urls[0]
      ? await this.findSceneByData18Url(data18Urls[0])
      : await this.findSceneByData18Id(scene["Data18 Scene Id"]);
    if (existing) {
      const update = Object.fromEntries(
        [...SCENE_UPDATE_FIELDS].map((field) => [field, scene[field] ?? null]),
      );
      const { data, error } = await this.client
        .from("Scenes")
        .update(update)
        .eq("id", existing.id)
        .select("id")
        .single();
      if (error) throw error;
      return { id: data.id, action: "update" };
    }

    const { data, error } = await this.client.from("Scenes").insert(scene).select("id").single();
    if (error) throw error;
    return { id: data.id, action: "insert" };
  }

  async linkPerformers(sceneId, performerIds) {
    const uniqueIds = [...new Set(performerIds)];
    if (!uniqueIds.length) return;

    const rows = uniqueIds.map((performerId) => ({
      scene_id: sceneId,
      performer_id: performerId,
    }));
    const { error } = await this.client
      .from("ScenePerformers")
      .upsert(rows, { onConflict: "scene_id,performer_id", ignoreDuplicates: true });
    if (error) throw error;
  }

  async loadNetworkMappings() {
    const pageSize = 1000;
    const distributorRows = [];
    const studioRows = [];

    for (let offset = 0; ; offset += pageSize) {
      const result = await this.client
        .from("Distributor Options")
        .select('"ID", "Distributor"')
        .range(offset, offset + pageSize - 1);
      if (result.error) throw result.error;
      distributorRows.push(...(result.data ?? []));
      if (!result.data || result.data.length < pageSize) break;
    }

    for (let offset = 0; ; offset += pageSize) {
      const result = await this.client
        .from("Network Studio Options")
        .select('"ID", "Distributor", "Studio"')
        .range(offset, offset + pageSize - 1);
      if (result.error) throw result.error;
      studioRows.push(...(result.data ?? []));
      if (!result.data || result.data.length < pageSize) break;
    }

    const normalize = (value) =>
      String(value ?? "")
        .normalize("NFKC")
        .replace(/\u00a0/g, " ")
        .toLowerCase()
        .replace(/\s+/g, " ")
        .trim();

    const distributors = new Map();
    for (const row of distributorRows) {
      const name = String(row.Distributor ?? "").trim();
      if (name) distributors.set(normalize(name), name);
    }

    const childMap = new Map();
    for (const row of studioRows) {
      const childName = String(row.Studio ?? "").trim();
      const distributorName = String(row.Distributor ?? "").trim();
      if (!childName || !distributorName) continue;
      const key = normalize(childName);
      const mappings = childMap.get(key) ?? [];
      if (!mappings.some((item) => item.distributor === distributorName)) {
        mappings.push({ childName, distributor: distributorName });
      }
      childMap.set(key, mappings);
    }

    return { normalize, distributors, childMap };
  }

  mapNetworkAndSite(mapping, values) {
    const normalize = mapping.normalize;
    const groupName = values.groupName?.trim() || null;
    const networkName = values.networkName?.trim() || null;
    const studioName = values.studioName?.trim() || null;
    const siteName = values.siteName?.trim() || null;
    const webserieName = values.webserieName?.trim() || null;

    const resolveChildName = (value) => {
      if (!value) return null;
      const exact = [...mapping.childMap.values()]
        .flat()
        .find((item) => normalize(item.childName) === normalize(value));
      if (exact) return exact.childName;

      const candidates = [...mapping.childMap.values()].flat().filter((item) => {
        const childName = normalize(item.childName);
        const shortName = normalize(value);
        return childName === shortName || childName.endsWith(` ${shortName}`);
      });
      if (candidates.length === 1) return candidates[0].childName;
      return null;
    };
    const resolvedWebserieName = resolveChildName(webserieName);
    const resolvedSiteName = resolveChildName(siteName);

    const studioMappings = studioName ? (mapping.childMap.get(normalize(studioName)) ?? []) : [];
    const siteMappings =
      (resolvedSiteName ?? siteName)
        ? (mapping.childMap.get(normalize(resolvedSiteName ?? siteName)) ?? [])
        : [];
    const webserieMappings =
      (resolvedWebserieName ?? webserieName)
        ? (mapping.childMap.get(normalize(resolvedWebserieName ?? webserieName)) ?? [])
        : [];

    let networkStudio = null;
    if (groupName) {
      networkStudio = groupName;
    } else if (networkName) {
      networkStudio = networkName;
    } else if (studioName) {
      if (studioMappings.length === 1) {
        networkStudio = studioMappings[0].distributor;
      } else if (studioMappings.length === 0) {
        networkStudio = mapping.distributors.get(normalize(studioName)) ?? studioName;
      } else {
        networkStudio = studioName;
      }
    } else {
      const fallbackName =
        resolvedSiteName ?? resolvedWebserieName ?? siteName ?? webserieName ?? null;
      const fallbackMappings = siteMappings.length
        ? siteMappings
        : webserieMappings.length
          ? webserieMappings
          : [];
      if (fallbackMappings.length === 1) {
        networkStudio = fallbackMappings[0].distributor;
      } else if (fallbackName) {
        networkStudio = mapping.distributors.get(normalize(fallbackName)) ?? fallbackName;
      }
    }

    let siteWebserie = null;
    if (groupName && studioName) {
      siteWebserie = studioName;
    } else if (studioName && studioMappings.length === 1) {
      siteWebserie = studioName;
    } else if (studioName && studioMappings.length === 0) {
      siteWebserie = resolvedSiteName ?? resolvedWebserieName ?? siteName ?? webserieName ?? null;
    } else if (studioName) {
      siteWebserie = studioName;
    } else {
      if (resolvedSiteName && siteMappings.length === 1) {
        siteWebserie = resolvedSiteName;
      } else {
        siteWebserie = resolvedWebserieName ?? webserieName ?? null;
      }
    }

    return {
      "Network/Studio": networkStudio,
      "Site/Webserie": siteWebserie,
    };
  }
}
