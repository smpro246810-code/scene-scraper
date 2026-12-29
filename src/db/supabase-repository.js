import { createClient } from "@supabase/supabase-js";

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
      name.replace(/\u00a0/g, " ").replace(/\s+/g, " ").trim().toLowerCase();
    const uniqueNames = [
      ...new Set(names.map((name) => normalize(name)).filter(Boolean)),
    ];
    if (!uniqueNames.length) return new Map();

    const { data, error } = await this.client
      .from("Performers")
      .select("id, Name");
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

  async saveScene(scene) {
    const existing = await this.findSceneByData18Id(scene["Data18 Scene Id"]);
    if (existing) {
      const { data, error } = await this.client
        .from("Scenes")
        .update(scene)
        .eq("id", existing.id)
        .select("id")
        .single();
      if (error) throw error;
      return { id: data.id, action: "update" };
    }

    const { data, error } = await this.client
      .from("Scenes")
      .insert(scene)
      .select("id")
      .single();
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
}
